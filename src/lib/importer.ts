import * as XLSX from 'xlsx'
import type {
  Trade,
  LedgerRecord,
  AccountReport,
  ReportMetadata,
  ImportResult,
} from '../types/trading.ts'
import { readBridgeSnapshot } from './bridgeSnapshot.ts'
import { language, translate } from '../i18n.ts'
import { balanceChange, buildBalanceLedger, compareDeals, isExternalCashFlow, roundLedgerAmount } from './balanceLedger.ts'
import { confirmedOpeningTime } from './openingOverlap.ts'

const openingTimeHeaders = ['开仓时间', '开价时间', 'open time', 'opening time']
const aliases = {
  time: ['time', '时间', ...openingTimeHeaders],
  closeTime: ['close time', 'closing time', '平仓时间'],
  id: ['ticket', 'position', '持仓', '单号', 'deal', '成交'],
  orderId: ['order', '订单'],
  positionId: ['position id', '持仓编号'],
  timeMsc: ['time msc'],
  symbol: ['symbol', '品种', '交易品种'],
  direction: ['type', '类型', '方向'],
  volume: ['volume', '交易量', '手数'],
  profit: ['profit', '利润', '盈利', '盈亏'],
  commission: ['commission', '手续费', '佣金'],
  swap: ['swap', '库存费', '隔夜利息'],
  fee: ['fee', '费用'],
  magic: ['magic', 'magic number', '魔术号'],
  comment: ['comment', '注释', '备注'],
  entry: ['entry', '趋势', '进出', '进入'],
  balance: ['balance', '结余', '余额'],
  price: ['price', '价位', '开仓价'],
  closePrice: ['close price', '平仓价'],
  marketPrice: ['market price', '市场价位'],
  stopLoss: ['s / l', 's/l', '止损'],
  takeProfit: ['t / p', 't/p', '止盈'],
  status: ['state', 'status', '状态'],
}
type ColumnKey = keyof typeof aliases
type Columns = Partial<Record<ColumnKey, number>>
type SectionKind = 'closed' | 'open' | 'deals' | 'orders' | 'other'
interface Section {
  kind: SectionKind
  columns: Columns
  identifiesOpeningTime: boolean
  rows: unknown[][]
}
const norm = (x: unknown) =>
  String(x ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
export function number(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN
  let s = String(v ?? '')
    .trim()
    .replace(/[\s$€¥£]/g, '')
    .replace(/−/g, '-')
  if (!s) return 0
  if (s.includes(',')) {
    if (/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) && !/^[+-]?0,/.test(s)) {
      s = s.replace(/,/g, '')
    } else if (/^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(s)) {
      s = s.replace(/\./g, '').replace(',', '.')
    }
  }
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) ? Number(s) : NaN
}
export function dateValue(v: unknown): string | null {
  const pad = (n: number) => String(n).padStart(2, '0')
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}T${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}`
  }
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v)
    return d
      ? `${d.y}-${pad(d.m)}-${pad(d.d)}T${pad(d.H)}:${pad(d.M)}:${pad(d.S)}`
      : null
  }
  const s = String(v ?? '')
    .trim()
    .replace(/^(\d{4})\.(\d{2})\.(\d{2})/, '$1-$2-$3')
    .replace(' ', 'T')
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(s)
  if (!match) return null
  const time = `${match[1]}T${match[2] ?? '00:00'}:${match[3] ?? '00'}`
  const utc = new Date(time + 'Z')
  return Number.isFinite(utc.getTime()) && utc.toISOString().slice(0, 19) === time ? time : null
}
function hasTimeOfDay(value: unknown) {
  if (value instanceof Date) return Boolean(value.getHours() || value.getMinutes() || value.getSeconds())
  if (typeof value === 'number') return !Number.isInteger(value)
  return typeof value === 'string' && /[T ]\d{2}:\d{2}/.test(value)
}

function columnsFor(row: unknown[]): Columns {
  const columns: Columns = {},
    times: number[] = [],
    prices: number[] = []
  row.forEach((v, i) => {
    for (const [key, names] of Object.entries(aliases) as [
      ColumnKey,
      string[],
    ][]) {
      if (names.includes(norm(v))) {
        if (columns[key] === undefined) columns[key] = i
        if (key === 'time') times.push(i)
        if (key === 'price') prices.push(i)
      }
    }
  })
  // MT5 历史持仓有两组时间与价位：第一组开仓，最后一组平仓。
  if (times.length > 1) columns.closeTime = times.at(-1)
  if (columns.time === undefined && columns.closeTime !== undefined)
    columns.time = columns.closeTime
  if (prices.length > 1) columns.closePrice = prices.at(-1)
  return columns
}
function metadataFor(rows: unknown[][]): ReportMetadata {
  const textFields: Record<
    string,
    'account' | 'company' | 'date' | 'currency' | 'expert' | 'server'
  > = {
    账户: 'account',
    account: 'account',
    公司: 'company',
    company: 'company',
    日期: 'date',
    date: 'date',
    货币: 'currency',
    currency: 'currency',
    服务器: 'server',
    server: 'server',
    专家: 'expert',
    expert: 'expert',
  }
  const numericFields: Record<
    string,
    | 'balance'
    | 'equity'
    | 'floating'
    | 'net'
    | 'grossProfit'
    | 'grossLoss'
    | 'count'
    | 'factor'
    | 'sharpe'
    | 'initialDeposit'
  > = {
    结余: 'balance',
    balance: 'balance',
    净值: 'equity',
    equity: 'equity',
    '浮动 p/l': 'floating',
    'floating p/l': 'floating',
    总净盈利: 'net',
    'total net profit': 'net',
    毛利: 'grossProfit',
    'gross profit': 'grossProfit',
    毛损: 'grossLoss',
    'gross loss': 'grossLoss',
    交易总计: 'count',
    'total trades': 'count',
    盈利因子: 'factor',
    'profit factor': 'factor',
    夏普比率: 'sharpe',
    'sharpe ratio': 'sharpe',
    初始入金: 'initialDeposit',
    'initial deposit': 'initialDeposit',
  }
  const result: ReportMetadata = {}
  // 汇总使用合并单元格，标签后跳过空格，读取第一个非空值。
  for (const row of rows)
    for (let i = 0; i < row.length; i++) {
      const label = norm(row[i])
      if (!/[:：]$/.test(label)) continue
      const name = label.replace(/[:：]$/, '')
      const value = row.slice(i + 1).find((v) => String(v ?? '').trim() !== '')
      if (value === undefined) continue
      if (textFields[name]) result[textFields[name]] = String(value)
      else if ((name === '期间' || name === 'period') && !result.date)
        result.date = String(value)
      else if (numericFields[name]) {
        const parsed = number(value)
        if (Number.isFinite(parsed)) result[numericFields[name]] = parsed
      } else if (
        ['盈利交易 (% 全部)', 'profit trades (% of total)'].includes(name)
      ) {
        const match = String(value).match(/(\d+)\s*\(([\d.]+)%\)/)
        if (match) {
          result.winningTrades = Number(match[1])
          result.winRate = Number(match[2])
        }
      }
    }
  const accountText = result.account?.trim()
  const match = accountText?.match(/^(\d+)\s*\(([A-Z]{3}),\s*([^,)]+)/)
  if (match) {
    result.accountId = match[1]
    result.currency = match[2]
    result.server = match[3].trim()
  } else if (accountText && /^\d+$/.test(accountText)) {
    result.accountId = accountText
  }
  return result
}
function isTrade(record: LedgerRecord): record is LedgerRecord & Trade {
  return (
    record.symbol !== '' &&
    (record.direction === 'buy' || record.direction === 'sell')
  )
}
const ENTRY_IN = new Set(['in', '入', '入场'])
const ENTRY_OUT = new Set(['out', 'out by', '出', '出场', '平仓'])
const ENTRY_INOUT = new Set(['in/out', '进出'])
const CASH_DIRECTIONS = new Set([
  'balance', 'credit', 'charge', 'correction', 'bonus', 'commission',
  'deposit', 'withdrawal', 'interest', 'dividend', 'dividend_franked', 'tax',
  'buy_canceled', 'sell_canceled', '结余', '余额', '信用', '入金', '出金', '手续费',
])
const VOLUME_EPS = 1e-8
interface OpenLot {
  deal: LedgerRecord
  positionStart: LedgerRecord
  remaining: number
  closedVolume: number
  profit: number
  commission: number
  swap: number
  fee: number
  closeTime: string
  closeTimeMsc?: number
  closeValue: number
  pricedVolume: number
}
function entryKind(entry: string) {
  if (ENTRY_IN.has(entry)) return 'in' as const
  if (ENTRY_OUT.has(entry)) return 'out' as const
  if (ENTRY_INOUT.has(entry)) return 'inout' as const
  return null
}
function share(amount: number, used: number, total: number) {
  return total > 0 ? (amount * used) / total : 0
}
function scaledDeal(
  deal: LedgerRecord,
  volume: number,
  profit: number,
  commission: number,
  swap: number,
  fee: number,
): LedgerRecord {
  return {
    ...deal,
    id: deal.positionId ? deal.id : deal.orderId || deal.id,
    volume: roundLedgerAmount(volume),
    profit: roundLedgerAmount(profit),
    commission: roundLedgerAmount(commission),
    swap: roundLedgerAmount(swap),
    fee: roundLedgerAmount(fee),
    net: roundLedgerAmount(profit + commission + swap + fee),
    comment: deal.comment,
    strategy: deal.comment || '未分配',
  }
}
/**
 * 策略测试报告没有历史持仓。按时间把开仓成交与反向平仓成交配成一笔持仓：
 * 同一持仓的部分平仓合并。只保留所有入场成交共有的开仓备注和 Magic。
 */
function pairDealPositions(deals: LedgerRecord[], ordersById: ReadonlyMap<string, LedgerRecord>) {
  const queues = new Map<string, OpenLot[]>()
  const finished: OpenLot[] = []
  const closed: LedgerRecord[] = []
  const open: LedgerRecord[] = []
  const resolvedMetadata = new Set<LedgerRecord>()
  let hasUnmatchedClose = false
  const queueFor = (deal: LedgerRecord, direction: string) => {
    const instrument = deal.positionId ? 'position:' + deal.positionId : 'symbol:' + deal.symbol
    const key = instrument + '\0' + direction
    let queue = queues.get(key)
    if (!queue) {
      queue = []
      queues.set(key, queue)
    }
    return queue
  }
  const enqueue = (deal: LedgerRecord, volume: number) => {
    if (volume <= VOLUME_EPS) return
    const queue = queueFor(deal, deal.direction)
    const order = ordersById.get(deal.orderId)
    queue.push({
      deal: order ? { ...deal, comment: deal.comment || order.comment, magic: deal.magic || order.magic } : deal,
      positionStart: queue[0]?.positionStart ?? deal,
      remaining: volume,
      closedVolume: 0,
      profit: 0,
      commission: 0,
      swap: 0,
      fee: 0,
      closeTime: deal.time,
      closeValue: 0,
      pricedVolume: 0,
    })
  }
  const opposite = (deal: LedgerRecord) => deal.direction === 'buy' ? 'sell' : 'buy'
  const addUnmatchedClose = (deal: LedgerRecord, volume?: number) => {
    const ratio = volume !== undefined && deal.volume > VOLUME_EPS ? volume / deal.volume : 1
    const record = scaledDeal({
      ...deal,
      direction: opposite(deal),
      openTime: '',
      openingTimeKnown: false,
      openPrice: null,
      closePrice: deal.openPrice,
      comment: '',
      magic: '',
    }, volume ?? 0, deal.profit * ratio, deal.commission * ratio, deal.swap * ratio, (deal.fee || 0) * ratio)
    hasUnmatchedClose = true
    resolvedMetadata.add(record)
    closed.push(record)
  }
  const closeAgainst = (exit: LedgerRecord, volume: number, realizedVolume = exit.volume) => {
    const queue = queueFor(exit, opposite(exit))
    let left = volume
    while (left > VOLUME_EPS && queue.length) {
      const lot = queue[0]
      const used = Math.min(lot.remaining, left)
      lot.profit += share(exit.profit, used, realizedVolume)
      lot.commission += share(exit.commission, used, exit.volume)
      lot.swap += share(exit.swap, used, realizedVolume)
      lot.fee += share(exit.fee || 0, used, exit.volume)
      lot.closedVolume += used
      lot.remaining -= used
      lot.closeTime = exit.time
      lot.closeTimeMsc = exit.timeMsc
      if (exit.openPrice !== null && exit.openPrice !== undefined) {
        lot.closeValue += exit.openPrice * used
        lot.pricedVolume += used
      }
      left -= used
      if (lot.remaining <= VOLUME_EPS) {
        lot.remaining = 0
        finished.push(lot)
        queue.shift()
      }
    }
    return left
  }
  const sorted = deals.filter(isTrade).sort(compareDeals)
  for (const deal of sorted) {
    const kind = entryKind(deal.entry)
    if (kind === 'in') enqueue(deal, deal.volume)
    else if (kind === 'out') {
      const left = closeAgainst(deal, deal.volume)
      if (left > VOLUME_EPS || deal.volume <= VOLUME_EPS) addUnmatchedClose(deal, left)
    } else if (kind === 'inout') {
      // MT5 reversals realize profit and swap on the closing portion only.
      const realized = Math.min(deal.volume, queueFor(deal, opposite(deal))
        .reduce((volume, lot) => volume + lot.remaining, 0))
      if (realized <= VOLUME_EPS) {
        // The reversal volume includes a new opening and cannot supply the closing volume on its own.
        addUnmatchedClose(deal)
        continue
      }
      const left = closeAgainst(deal, deal.volume, realized)
      if (left > VOLUME_EPS) {
        const ratio = deal.volume > 0 ? left / deal.volume : 1
        enqueue(
          {
            ...deal,
            volume: left,
            profit: 0,
            commission: deal.commission * ratio,
            swap: 0,
            fee: (deal.fee || 0) * ratio,
            entry: 'in',
          },
          left,
        )
      }
    }
  }
  for (const queue of queues.values())
    for (const lot of queue) {
      if (lot.closedVolume > VOLUME_EPS) finished.push(lot)
      if (lot.remaining > VOLUME_EPS) {
        const ratio =
          lot.deal.volume > 0 ? lot.remaining / lot.deal.volume : 1
        open.push(
          scaledDeal(
            { ...lot.deal, entry: 'in', closePrice: null },
            lot.remaining,
            lot.deal.profit * ratio,
            lot.deal.commission * ratio,
            lot.deal.swap * ratio,
            (lot.deal.fee || 0) * ratio,
          ),
        )
      }
    }
  const completedPositions = new Map<LedgerRecord, LedgerRecord[]>()
  for (const lot of finished) {
    if (lot.closedVolume <= VOLUME_EPS) continue
    const fully = lot.remaining <= VOLUME_EPS
    const ratio =
      fully || !(lot.deal.volume > 0) ? 1 : lot.closedVolume / lot.deal.volume
    const record = scaledDeal({
      ...lot.deal,
      time: lot.closeTime,
      timeMsc: lot.closeTimeMsc,
      closePrice: lot.pricedVolume > 0 ? lot.closeValue / lot.pricedVolume : null,
      entry: 'out',
      balance: null,
    }, fully ? lot.deal.volume : lot.closedVolume,
    lot.deal.profit * ratio + lot.profit,
    lot.deal.commission * ratio + lot.commission,
    lot.deal.swap * ratio + lot.swap,
    (lot.deal.fee || 0) * ratio + lot.fee)
    if (!record.positionId) {
      closed.push(record)
      continue
    }
    const lots = completedPositions.get(lot.positionStart) ?? []
    lots.push(record)
    completedPositions.set(lot.positionStart, lots)
  }
  for (const lots of completedPositions.values()) {
    const first = lots.reduce((earliest, lot) => lot.openTime < earliest.openTime ? lot : earliest)
    const last = lots.reduce((latest, lot) => compareDeals(lot, latest) > 0 ? lot : latest)
    const comment = lots.every((lot) => lot.comment === first.comment) ? first.comment : ''
    const magic = lots.every((lot) => lot.magic === first.magic) ? first.magic : ''
    const total = (key: 'volume' | 'profit' | 'commission' | 'swap' | 'fee') =>
      lots.reduce((sum, lot) => sum + (lot[key] ?? 0), 0)
    const weightedPrice = (key: 'openPrice' | 'closePrice') => {
      let amount = 0
      let volume = 0
      for (const lot of lots) {
        const price = lot[key]
        if (price === undefined || price === null) continue
        amount += price * lot.volume
        volume += lot.volume
      }
      return volume > VOLUME_EPS ? amount / volume : null
    }
    const merged = scaledDeal({
      ...first, time: last.time, timeMsc: last.timeMsc, comment, magic,
      openPrice: weightedPrice('openPrice'), closePrice: weightedPrice('closePrice'),
    }, total('volume'), total('profit'), total('commission'), total('swap'), total('fee'))
    resolvedMetadata.add(merged)
    closed.push(merged)
  }
  return { closed, open, resolvedMetadata, hasUnmatchedClose }
}
export function parseRows(rows: unknown[][], snapshot?: ReportMetadata): ImportResult {
  const sections: Section[] = []
  let section: Section | null = null
  for (const row of rows) {
    const columns = columnsFor(row)
    if (
      columns.symbol !== undefined &&
      columns.direction !== undefined &&
      columns.time !== undefined
    ) {
      const kind =
        columns.entry !== undefined
          ? 'deals'
          : columns.marketPrice !== undefined && columns.profit !== undefined
            ? 'open'
            : columns.status !== undefined
              ? 'orders'
              : columns.profit !== undefined
                ? 'closed'
                : 'other'
      const identifiesOpeningTime = kind === 'open' || kind === 'deals' ||
        (columns.closeTime !== undefined && columns.closeTime !== columns.time) ||
        openingTimeHeaders.includes(norm(row[columns.time]))
      section = { kind, columns, identifiesOpeningTime, rows: [] }
      sections.push(section)
      continue
    }
    // 分区标题终止当前表格，避免把没有盈利列的订单或未平仓误读成历史持仓。
    if (
      row.filter((v) => String(v ?? '').trim()).length === 1 &&
      [
        '持仓',
        '订单',
        '成交',
        '工作订单',
        '结果',
        'positions',
        'orders',
        'deals',
        'working orders',
        'results',
      ].includes(norm(row.find((v) => String(v ?? '').trim())))
    ) {
      section = null
      continue
    }
    if (section) section.rows.push(row)
  }
  let skipped = 0
  const records: Record<Exclude<SectionKind, 'other'>, LedgerRecord[]> = {
    closed: [],
    open: [],
    deals: [],
    orders: [],
  }
  for (const s of sections) {
    if (s.kind === 'other') continue
    for (const row of s.rows) {
      const get = (key: ColumnKey): unknown =>
        s.columns[key] === undefined ? undefined : row[s.columns[key]]
      const rawDirection = norm(get('direction')),
        symbol = String(get('symbol') ?? '').trim()
      const isTrade =
        symbol &&
        ['buy', 'sell', '买入', '卖出', '买', '卖'].includes(rawDirection)
      const isCash = s.kind === 'deals' &&
        (CASH_DIRECTIONS.has(rawDirection) || rawDirection.startsWith('commission_'))
      if (!isTrade && !isCash) continue
      const rawOpenTime = get('time')
      const openTime = dateValue(rawOpenTime),
        time = dateValue(get('closeTime') || rawOpenTime)
      const openingUnknown = s.kind === 'closed' && String(rawOpenTime ?? '').trim() === ''
      const volume =
        s.kind === 'orders'
          ? number(String(get('volume') ?? '').split('/')[0])
          : number(get('volume'))
      const profit = number(get('profit')),
        commission = number(get('commission')),
        swap = number(get('swap')),
        fee = number(get('fee'))
      if (
        !time ||
        (!openTime && !openingUnknown) ||
        ![volume, profit, commission, swap, fee].every(Number.isFinite)
      ) {
        skipped++
        continue
      }
      const comment = String(get('comment') ?? '').trim()
      const price = get('price'),
        closePrice = get('closePrice')
      const positionId = String(get('positionId') ?? '').trim()
      const timeMsc = get('timeMsc')
      records[s.kind].push({
        id: String(
          get('id') ?? get('orderId') ?? `row-${records[s.kind].length}`,
        ),
        orderId: String(get('orderId') ?? ''),
        ...(positionId ? { positionId } : {}),
        ...(typeof timeMsc === 'number' ? { timeMsc } : {}),
        time,
        openTime: openTime ?? '',
        openingTimeKnown: Boolean(openTime && s.identifiesOpeningTime && hasTimeOfDay(rawOpenTime)),
        symbol,
        direction: isCash
          ? rawDirection
          : ['buy', '买入', '买'].includes(rawDirection)
            ? 'buy'
            : 'sell',
        volume,
        profit,
        commission,
        swap,
        fee,
        net: roundLedgerAmount(profit + commission + swap + fee),
        magic: String(get('magic') ?? '').trim(),
        strategy: comment || '未分配',
        comment,
        openPrice: price === undefined || price === '' ? null : number(price),
        closePrice:
          closePrice === undefined || closePrice === ''
            ? null
            : number(closePrice),
        marketPrice:
          get('marketPrice') === undefined ? null : number(get('marketPrice')),
        entry: norm(get('entry')),
        balance:
          get('balance') === undefined || get('balance') === ''
            ? null
            : number(get('balance')),
      })
    }
  }
  // 历史持仓号对应开仓成交的订单号；退出订单号不同，不能拿止损/止盈备注识别 EA。
  const openingByOrder = new Map<string, LedgerRecord>(),
    ordersById = new Map(records.orders.map((t) => [t.id, t]))
  for (const d of records.deals.filter((d) => entryKind(d.entry) === 'in'))
    if (!openingByOrder.has(d.orderId)) openingByOrder.set(d.orderId, d)
  // 本机 MT5 接口和策略测试报告没有历史持仓表，以成交还原已平仓记录。
  const openingCostsByPosition = new Map<string, number>()
  const openingsByPosition = new Map<string, LedgerRecord>()
  const paired = !records.closed.length ? pairDealPositions(records.deals, ordersById) : undefined
  if (paired) {
    records.closed.push(...paired.closed)
    if (snapshot) {
      for (const lot of paired.open) {
        if (!lot.positionId) continue
        openingCostsByPosition.set(lot.positionId, (openingCostsByPosition.get(lot.positionId) ?? 0) + lot.net)
        if (!openingsByPosition.has(lot.positionId)) openingsByPosition.set(lot.positionId, lot)
      }
    } else {
      records.open.push(...paired.open)
    }
  }
  for (const t of [...records.closed, ...records.open]) {
    // Keep inferred exits unassigned and retain only the common metadata for merged positions.
    const source = paired?.resolvedMetadata.has(t) ? undefined :
      openingByOrder.get(t.id) ?? ordersById.get(t.id) ??
      (snapshot ? ordersById.get(t.orderId) ?? openingsByPosition.get(t.positionId ?? '') : undefined)
    if (!t.comment && source?.comment) {
      t.comment = source.comment
      t.strategy = source.comment
    }
    if (!t.magic && source?.magic) t.magic = source.magic
    const openingDeal = t.id ? openingByOrder.get(t.id) : undefined
    if (!paired && !t.openingTimeKnown && openingDeal?.openingTimeKnown &&
        openingDeal.symbol === t.symbol && openingDeal.direction === t.direction && openingDeal.time <= t.time) {
      t.openTime = openingDeal.time
      t.openingTimeKnown = true
    }
    if (t.openTime && t.time !== t.openTime)
      t.durationMinutes =
        (Date.parse(t.time + 'Z') - Date.parse(t.openTime + 'Z')) / 60000
  }
  // 有历史持仓时只统计持仓，成交仅用于补充策略和余额，避免重复计数与手续费。
  const dealMode = !records.closed.length || paired?.hasUnmatchedClose === true
  const trades = records.closed.filter(isTrade).sort(compareDeals)
  if (!trades.length && !snapshot)
    throw new Error(
      translate('未找到已平仓交易。支持 MT5 历史报告、策略测试报告，或下载模板整理后导入。'),
    )
  const report: AccountReport = {
    ...(snapshot ?? metadataFor(rows)),
    cashflows: [],
    cashflowNet: 0,
    openPositions: [],
    openingCosts: 0,
    closedNet: 0,
    closedProfit: 0,
    closedCommission: 0,
    closedSwap: 0,
    hasMagic: false,
    strategyMatched: 0,
  }
  const ledger = buildBalanceLedger(records.deals, snapshot?.balance)
  if (ledger) Object.assign(report, ledger)
  report.cashflows = records.deals.filter((t) => !isTrade(t)).sort(compareDeals)
  report.cashflowNet = roundLedgerAmount(report.cashflows.reduce((a, t) => a + t.net, 0))
  report.openPositions = records.open.filter(isTrade).map((t) => ({
    ...t,
    // 由成交还原的未平仓，净额已按剩余手数分摊；历史报告里的未平仓仍按开仓成交整笔费用。
    openingCost:
      snapshot && t.positionId
        ? openingCostsByPosition.get(t.positionId) ?? 0
        : t.entry === 'in' ? t.net : openingByOrder.get(t.id)?.net || 0,
  }))
  report.openingCosts = roundLedgerAmount(
    report.openPositions.reduce((a, t) => a + t.openingCost, 0),
  )
  report.closedNet = roundLedgerAmount(trades.reduce((a, t) => a + t.net, 0))
  report.closedProfit = roundLedgerAmount(trades.reduce((a, t) => a + t.profit, 0))
  report.closedCommission = roundLedgerAmount(trades.reduce((a, t) => a + t.commission, 0))
  report.closedSwap = roundLedgerAmount(trades.reduce((a, t) => a + t.swap, 0))
  report.hasMagic = trades.some((t) => t.magic !== '')
  report.strategyMatched = trades.filter((t) => t.comment).length
  const initial = resolveAnalyticsInitial(report, 0)
  if (initial > 0) report.initial = initial
  return { trades, dealMode, skipped, report }
}

/**
 * 从报告推导分析用起始资金。兼容旧存档：report.initial 曾为 0 且 workspace 误存 50000。
 */
export function resolveAnalyticsInitial(
  report: AccountReport | null | undefined,
  fallback = 50000,
): number {
  if (!report) return fallback
  if (report.initial !== undefined && report.initial > 0)
    return report.initial
  if (report.periodStart !== undefined && report.periodStart > 0)
    return report.periodStart
  const funded = report.balanceCurve?.find((point) => point.balance > 0 && (point.cashFlow ?? 0) > 0)?.balance
  if (funded !== undefined && funded > 0) return funded
  const legacyBalance = !report.balanceSource ? report.balanceCurve?.[0]?.balance : undefined
  if (legacyBalance !== undefined && legacyBalance > 0) return legacyBalance
  if (report.initialDeposit !== undefined && report.initialDeposit > 0) return report.initialDeposit
  const deposit = report.cashflows.find((c) => c.net > 0 && isExternalCashFlow(c))?.net
  if (deposit !== undefined && deposit > 0) return deposit
  if (report.balance !== undefined && Number.isFinite(report.balance)) {
    const inferred = roundLedgerAmount(
      report.balance -
        report.closedNet -
        report.cashflows.reduce((sum, entry) => sum + balanceChange(entry), 0) -
        report.openingCosts,
    )
    if (inferred > 0) return inferred
  }
  return fallback
}

/** 写回 report.initial，便于快照展示与后续保存。 */
export function syncReportInitial(report: AccountReport): AccountReport {
  const resolved = resolveAnalyticsInitial(report, 0)
  if (resolved > 0 && (report.initial === undefined || report.initial <= 0))
    return { ...report, initial: resolved }
  return report
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCodePoint(parseInt(code, 16)),
    )
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
}

/**
 * MT5 HTML 报告使用 hidden 单元格和 colspan 保存导出格式。
 * 只保留可见单元格即可恢复与 Excel 导入相同的逻辑列顺序。
 */
function htmlRows(text: string): unknown[][] {
  const rows: unknown[][] = []
  const rowPattern = /<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi
  const cellPattern = /<(td|th)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi
  for (const rowMatch of text.matchAll(rowPattern)) {
    const row: string[] = []
    for (const cellMatch of rowMatch[1].matchAll(cellPattern)) {
      if (/\bclass\s*=\s*["'][^"']*\bhidden\b/i.test(cellMatch[2]))
        continue
      const value = decodeHtmlEntities(
        cellMatch[3]
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]*>/g, ''),
      ).trim()
      row.push(value)
    }
    if (row.length) rows.push(row)
  }
  return rows
}

const htmlSniffBytes = 8192

function textEncoding(bytes: ArrayBuffer): 'utf-8' | 'utf-16le' | 'utf-16be' {
  const prefix = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2))
  if (prefix[0] === 0xff && prefix[1] === 0xfe) return 'utf-16le'
  if (prefix[0] === 0xfe && prefix[1] === 0xff) return 'utf-16be'
  return 'utf-8'
}

/** 只解码开头，避免把整个 Excel 再变成一份字符串。 */
function looksLikeHtml(bytes: ArrayBuffer): boolean {
  const sample = new Uint8Array(
    bytes,
    0,
    Math.min(bytes.byteLength, htmlSniffBytes),
  )
  const trimmed = new TextDecoder(textEncoding(bytes))
    .decode(sample)
    .trimStart()
    .toLowerCase()
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<body') ||
    trimmed.startsWith('<table')
  )
}

export function importMt5Snapshot(value: unknown): ImportResult {
  const { rows, metadata } = readBridgeSnapshot(value)
  const result = parseRows(rows, metadata)
  if (result.skipped) throw new Error(translate('本机 MT5 返回了不完整的交易记录，请重新读取。'))
  return { ...result, sheet: translate('本机 MT5') }
}

export async function importFile(
  file: Pick<Blob, 'arrayBuffer'>,
): Promise<ImportResult> {
  const bytes = await file.arrayBuffer()
  if (looksLikeHtml(bytes)) {
    const text = new TextDecoder(textEncoding(bytes)).decode(bytes)
    return {
      ...parseRows(htmlRows(text)),
      sheet: 'HTML',
    }
  }
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true })
  const errors: string[] = []
  for (const name of wb.SheetNames)
    try {
      return {
        ...parseRows(
          XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], {
            header: 1,
            defval: '',
          }),
        ),
        sheet: name,
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : translate('文件解析失败'))
    }
  throw new Error(errors[0] || translate('无法识别文件内容'))
}
export function exportExcel(trades: readonly Trade[], name = translate('交易明细.xlsx')) {
  const wb = XLSX.utils.book_new()
  const headers = language.value === 'zh'
    ? ['开仓时间', '平仓时间', '订单', '品种', '类型', '手数', '利润', '手续费', '库存费', '费用', 'Magic', '备注', '开仓价', '平仓价']
    : ['Open Time', 'Close Time', 'Order', 'Symbol', 'Type', 'Volume', 'Profit', 'Commission', 'Swap', 'Fee', 'Magic', 'Comment', 'Price', 'Close Price']
  const rows = trades.map((t) => [
    confirmedOpeningTime(t)?.replace('T', ' ') ?? '',
    t.time.replace('T', ' '),
    t.id, t.symbol, t.direction, t.volume || '', t.profit, t.commission, t.swap, t.fee || 0,
    t.magic, t.strategy, t.openPrice ?? '', t.closePrice ?? '',
  ])
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([headers, ...rows]),
    translate('历史交易'),
  )
  XLSX.writeFile(wb, name)
}
