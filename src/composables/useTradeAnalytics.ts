import { computed, watch } from 'vue'
import { language, translate } from '../i18n.ts'
import type { WorkspaceState, KpiItem, Trade, TradeFilters } from '../types/trading.ts'
import { metrics, monthlyPnlHeatmap } from '../lib/analytics.ts'
import { isExternalCashFlow } from '../lib/balanceLedger.ts'
import {
  balanceSeriesInRange,
  computeTimeWeightedReturn,
  equitySeriesFromBalanceCurve,
  equitySeriesFromTrades,
  monthlyTwrMatrix,
  round2,
  formatNum,
} from '../lib/twr.ts'

export function useTradeAnalytics(state: WorkspaceState) {
  const {
    trades,
    rules,
    filters,
    page,
    initial,
    currency,
    search,
    currentPage,
    report,
  } = state
  // 按保存顺序用开仓备注前缀匹配策略（MT5 历史导出无 Magic）。
  function classify<T extends Trade>(trade: T): T {
    const rule = rules.value.find((rule) => {
      if ((rule.type || 'comment') === 'comment') {
        const prefixes = rule.magics?.length ? rule.magics : [rule.magic]
        return prefixes.some((prefix) => prefix !== '' && (trade.comment || '').startsWith(prefix))
      }
      return trade.magic !== '' && rule.magic === trade.magic
    })
    return { ...trade, strategy: rule?.name || trade.strategy }
  }
  const resolved = computed(() => trades.value.map(classify))
  const resolvedOpen = computed(() => (report.value?.openPositions ?? []).map(classify))
  const strategies = computed(() =>
    [...new Set(resolved.value.map((t) => t.strategy))].sort(),
  )
  const symbols = computed(() =>
    [...new Set(trades.value.map((t) => t.symbol))].sort(),
  )

  const weekdaysByDay = computed(() => {
    const values = new Map<string, number>()
    for (const trade of trades.value) {
      const day = trade.time.slice(0, 10)
      if (!values.has(day)) values.set(day, new Date(day).getUTCDay())
    }
    return values
  })
  const filterScope = computed(() => {
    const { symbols, strategies, direction, weekday } = filters.value
    const symbolsSet = new Set(symbols)
    const strategiesSet = new Set(strategies)
    const selectedWeekday = weekday === '' ? undefined : Number(weekday)
    return {
      symbol: (trade: Trade) => !symbolsSet.size || symbolsSet.has(trade.symbol),
      strategy: (trade: Trade) => !strategiesSet.size || strategiesSet.has(trade.strategy),
      direction: (trade: Trade) => direction === '' || trade.direction === direction,
      weekday: (value: number) => selectedWeekday === undefined || value === selectedWeekday,
    }
  })

  const inRange = (day: string, from: string, to: string) => (!from || day >= from) && (!to || day <= to)
  function matchesScope(trade: Trade, day: string, scope: typeof filterScope.value) {
    return scope.symbol(trade) && scope.strategy(trade) && scope.direction(trade) &&
      scope.weekday(weekdaysByDay.value.get(day)!)
  }

  const filtered = computed(() => {
    const { from, to } = filters.value
    const scope = filterScope.value
    return resolved.value.filter((trade) => {
      const day = trade.time.slice(0, 10)
      return inRange(day, from, to) && matchesScope(trade, day, scope)
    })
  })

  /** 不含日期条件的交易跨度，供绩效图下方的区间滑块定位。 */
  const analysisDateSpan = computed(() => {
    let min = ''
    let max = ''
    const scope = filterScope.value
    for (const trade of resolved.value) {
      const day = trade.time.slice(0, 10)
      if (!matchesScope(trade, day, scope)) continue
      if (!min || day < min) min = day
      if (!max || day > max) max = day
    }
    return { min, max }
  })

  /** 各筛选项可选值：按「其它已选条件」联动，不含自身。 */
  const filterFacets = computed(() => {
    const { from, to } = filters.value
    const scope = filterScope.value
    const weekdays = weekdaysByDay.value
    const symbols = new Set<string>()
    const strategies = new Set<string>()
    const directions = new Set<Trade['direction']>()
    const days = new Set<number>()
    for (const trade of resolved.value) {
      const day = trade.time.slice(0, 10)
      if (!inRange(day, from, to)) continue
      const weekday = weekdays.get(day)!
      const symbolMatches = scope.symbol(trade)
      const strategyMatches = scope.strategy(trade)
      const directionMatches = scope.direction(trade)
      const weekdayMatches = scope.weekday(weekday)
      if (strategyMatches && directionMatches && weekdayMatches) symbols.add(trade.symbol)
      if (symbolMatches && directionMatches && weekdayMatches) strategies.add(trade.strategy)
      if (symbolMatches && strategyMatches && weekdayMatches) directions.add(trade.direction)
      if (symbolMatches && strategyMatches && directionMatches) days.add(weekday)
    }
    const ordered = <T extends string | number>(values: Set<T>) =>
      [...values].sort((a, b) => String(a).localeCompare(String(b), 'zh'))
    return {
      symbols: ordered(symbols),
      strategies: ordered(strategies),
      directions: ordered(directions),
      weekdays: ordered(days),
    }
  })

  // 其它条件变化后，清掉当前不可达的已选项，保持多选/单选一致。
  watch(
    filterFacets,
    (facets) => {
      const f = filters.value
      const next: TradeFilters = { ...f }
      let changed = false
      const symbolsNext = f.symbols.filter((s) => facets.symbols.includes(s))
      if (symbolsNext.length !== f.symbols.length) {
        next.symbols = symbolsNext
        changed = true
      }
      const strategiesNext = f.strategies.filter((s) =>
        facets.strategies.includes(s),
      )
      if (strategiesNext.length !== f.strategies.length) {
        next.strategies = strategiesNext
        changed = true
      }
      if (f.direction && !facets.directions.includes(f.direction)) {
        next.direction = ''
        changed = true
      }
      if (
        f.weekday !== '' &&
        !facets.weekdays.includes(Number(f.weekday))
      ) {
        next.weekday = ''
        changed = true
      }
      if (changed) filters.value = next
    },
    { flush: 'post' },
  )
  const usesFilters = computed(() => page.value === 'analysis' || page.value === 'trades')
  const activeTrades = computed(() => usesFilters.value ? filtered.value : resolved.value)

  /** 品种/策略/方向/星期任一生效时，不能再走全账户账本曲线。 */
  const hasTradeScopeFilters = computed(() => {
    const f = filters.value
    return (
      f.symbols.length > 0 ||
      f.strategies.length > 0 ||
      Boolean(f.direction) ||
      f.weekday !== ''
    )
  })

  const usesAccountLedger = computed(() => Boolean(report.value?.balanceCurve?.length) &&
    (!usesFilters.value || !hasTradeScopeFilters.value))

  /**
   * TWR 输入序列：
   * - 总览或未做交易范围筛选：优先账本净值（可剔除出入金）
   * - 绩效分析/明细且筛了品种策略等：改用当前筛选交易累计，保证与下方 KPI/图表同步
   */
  const equitySeries = computed(() => {
    const accountReport = report.value
    if (usesAccountLedger.value && accountReport?.balanceCurve?.length) {
      const points = equitySeriesFromBalanceCurve(accountReport.balanceCurve, accountReport.balanceSource
        ? [] : accountReport.cashflows.map((entry) => ({ ...entry, external: isExternalCashFlow(entry) })))
      const opening = accountReport.periodStart ?? (points[0].cashFlow ? points[0].equity - points[0].cashFlow : initial.value)
      const { from, to } = usesFilters.value ? filters.value : { from: '', to: '' }
      return balanceSeriesInRange(points, opening, from, to)
    }
    return equitySeriesFromTrades(activeTrades.value, initial.value)
  })
  const twrResult = computed(() =>
    computeTimeWeightedReturn(equitySeries.value),
  )
  const stats = computed(() => {
    const opening = equitySeries.value[0]?.equity
    return metrics(
      activeTrades.value,
      opening && opening > 0 ? opening : initial.value,
      usesAccountLedger.value ? twrResult.value.periods : undefined,
    )
  })
  const twrMonthMatrix = computed(() =>
    monthlyTwrMatrix(equitySeries.value),
  )
  const pnlHeatmap = computed(() =>
    monthlyPnlHeatmap(activeTrades.value, twrMonthMatrix.value),
  )
  const growthPct = computed(() => round2(twrResult.value.totalReturn * 100))
  const avgMonthlyGrowth = computed(() => {
    const periods = twrResult.value.periods
    const monthIndex = (time: string) => Number(time.slice(0, 4)) * 12 + Number(time.slice(5, 7))
    if (periods.length < 2) return 0
    const months = monthIndex(periods.at(-1)!.timestamp) - monthIndex(periods[0].timestamp) + 1
    return months > 0 ? round2(Math.expm1(Math.log1p(twrResult.value.totalReturn) / months) * 100) : 0
  })

  const moneyFormatter = computed(() => {
    const iso = /^[A-Z]{3}$/.test(currency.value)
    const locale = language.value === 'zh' ? 'zh-CN' : 'en-US'
    const formatter = (maximumFractionDigits: number) => new Intl.NumberFormat(locale, {
      ...(iso ? { style: 'currency', currency: currency.value } : {}),
      maximumFractionDigits,
      minimumFractionDigits: 0,
    })
    const standard = formatter(2)
    const fractional = formatter(8)
    return (value: number) => {
      const format = value !== 0 && Math.abs(value) < 0.01 ? fractional : standard
      return format.format(value) + (iso ? '' : ' ' + currency.value)
    }
  })
  const money = (v: number | undefined) =>
    moneyFormatter.value(v !== undefined && Number.isFinite(v) ? v : 0)
  const signed = (v: number) => (v > 0 ? '+' : '') + money(v)
  const fmt = (v: number | undefined) =>
    v === undefined ? '—' : Number.isFinite(v) ? formatNum(v) : '∞'
  const pct = (v: number) => `${formatNum(v)}%`

  const kpis = computed<KpiItem[]>(() => [
    {
      label: translate('总交易数'),
      value: stats.value.count.toLocaleString(),
      detail: translate('多单 {long} / 空单 {short}', {
        long: activeTrades.value.filter((t) => t.direction === 'buy').length,
        short: activeTrades.value.filter((t) => t.direction === 'sell').length,
      }),
      color: 'blue',
    },
    {
      label: translate('胜率'),
      value: pct(stats.value.winRate),
      detail: translate('{wins} 盈 / {losses} 亏 / {flat} 平', {
        wins: stats.value.wins, losses: stats.value.losses, flat: stats.value.breakEven,
      }),
      color: 'blue',
    },
    {
      label: translate('已平仓净利润'),
      value: signed(stats.value.net),
      detail: translate('时间加权收益 {value}', { value: pct(growthPct.value) }),
      color: stats.value.net >= 0 ? 'green' : 'red',
    },
    {
      label: translate('盈利因子'),
      value: fmt(stats.value.factor),
      detail: translate('总盈利 / 总亏损'),
      color: 'amber',
    },
    {
      label: translate('最大回撤'),
      value: money(stats.value.dd),
      detail: translate('恢复因子 {value}', { value: fmt(stats.value.recovery) }),
      color: 'red',
    },
    {
      label: translate('夏普比率'),
      value: fmt(stats.value.sharpe),
      detail: translate(usesAccountLedger.value ? '余额账本日收益率 · 年化 √252' : '已平仓日收益率 · 年化 √252'),
      color: 'amber',
    },
    {
      label: translate('平均盈利 / 亏损'),
      value: signed(stats.value.avgWin),
      second: '−' + money(stats.value.avgLoss),
      color: 'blue',
    },
    {
      label: translate('单笔期望'),
      value: signed(stats.value.expectancy),
      detail: translate('每笔净盈亏均值'),
      color: stats.value.expectancy >= 0 ? 'green' : 'red',
    },
  ])
  const orderedTrades = computed(() => [...filtered.value].sort((a, b) => b.time.localeCompare(a.time)))
  const tableTrades = computed(() => {
    const keyword = search.value.toLowerCase()
    return keyword ? orderedTrades.value.filter((t) =>
      `${t.id} ${t.symbol} ${t.strategy} ${t.comment}`.toLowerCase().includes(keyword),
    ) : orderedTrades.value
  })
  const pageCount = computed(() =>
    Math.max(1, Math.ceil(tableTrades.value.length / 20)),
  )
  const rows = computed(() =>
    tableTrades.value.slice(
      (currentPage.value - 1) * 20,
      currentPage.value * 20,
    ),
  )
  const tradesByStrategy = computed(() => {
    const groups = new Map<string, Trade[]>()
    for (const trade of resolved.value) {
      const group = groups.get(trade.strategy)
      if (group) group.push(trade)
      else groups.set(trade.strategy, [trade])
    }
    return groups
  })
  const strategyStats = computed(() => strategies.value.map((name) => ({
    name,
    ...metrics(tradesByStrategy.value.get(name)!, initial.value),
  })))

  return {
    resolved,
    resolvedOpen,
    strategies,
    symbols,
    filterFacets,
    filtered,
    analysisDateSpan,
    activeTrades,
    stats,
    usesAccountLedger,
    equitySeries,
    twrResult,
    twrMonthMatrix,
    pnlHeatmap,
    growthPct,
    avgMonthlyGrowth,
    money,
    signed,
    fmt,
    pct,
    formatNum,
    kpis,
    tableTrades,
    pageCount,
    rows,
    strategyStats,
  }
}
