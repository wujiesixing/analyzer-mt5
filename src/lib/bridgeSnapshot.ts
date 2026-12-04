import type { ReportMetadata } from '../types/trading.ts'
import { isRecord } from './workspaceValidation.ts'
import { translate } from '../i18n.ts'

const tableFields = {
  orders: {
    text: ['Ticket', 'Position ID', 'Time', 'Symbol', 'Type', 'State', 'Magic', 'Comment'],
    numbers: ['Time MSC', 'Volume', 'Price'],
  },
  deals: {
    text: ['Ticket', 'Order', 'Position ID', 'Time', 'Symbol', 'Type', 'Entry', 'Magic', 'Comment'],
    numbers: ['Time MSC', 'Volume', 'Price', 'Profit', 'Commission', 'Swap', 'Fee'],
  },
  positions: {
    text: ['Ticket', 'Position ID', 'Time', 'Symbol', 'Type', 'Magic', 'Comment'],
    numbers: ['Time MSC', 'Volume', 'Price', 'Market Price', 'Profit', 'Swap'],
  },
} as const

const bridgeFormat = 'mt5-analyzer-bridge'

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function tableRows(name: keyof typeof tableFields, value: unknown): unknown[][] {
  const failure = () => new Error(translate('本机桥接返回的交易数据不完整，请重新读取。'))
  if (!isRecord(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) {
    throw failure()
  }
  const { columns, rows } = value
  if (!columns.every((column) => typeof column === 'string') ||
      new Set(columns).size !== columns.length) {
    throw failure()
  }
  const { text, numbers } = tableFields[name]
  const textIndices = text.map((field) => columns.indexOf(field))
  const numberIndices = numbers.map((field) => columns.indexOf(field))
  if ([...textIndices, ...numberIndices].includes(-1)) throw failure()
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== columns.length ||
        !textIndices.every((index) => typeof row[index] === 'string') ||
        !numberIndices.every((index) => finite(row[index]))) {
      throw failure()
    }
  }
  return [[name], columns, ...rows]
}

export function readBridgeSnapshot(value: unknown) {
  if (!isRecord(value) || value.format !== bridgeFormat) {
    throw new Error(translate('本机桥接的响应格式不正确。'))
  }
  if (value.version !== 1) {
    throw new Error(translate('请更新本机桥接脚本，使版本与网页匹配。'))
  }
  const { account, capturedAt, tables } = value
  if (!isRecord(account) || typeof account.login !== 'string' ||
      !/^[1-9]\d*$/.test(account.login) ||
      typeof account.server !== 'string' || !account.server.trim() ||
      typeof account.company !== 'string' ||
      typeof account.currency !== 'string' || !account.currency.trim() ||
      !finite(account.balance) || !finite(account.equity) || !finite(account.profit) ||
      typeof capturedAt !== 'string' || !capturedAt.trim() || !isRecord(tables)) {
    throw new Error(translate('本机桥接返回的账户信息不完整，请重新读取。'))
  }
  const metadata: ReportMetadata = {
    account: account.login,
    accountId: account.login,
    server: account.server.trim(),
    company: account.company,
    currency: account.currency.trim().toUpperCase(),
    balance: account.balance,
    equity: account.equity,
    floating: account.profit,
    date: capturedAt,
  }
  return {
    metadata,
    rows: [
      ...tableRows('orders', tables.orders),
      ...tableRows('deals', tables.deals),
      ...tableRows('positions', tables.positions),
    ],
  }
}
