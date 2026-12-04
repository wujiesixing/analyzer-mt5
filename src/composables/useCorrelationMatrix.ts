import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import type { Ref } from 'vue'
import type { Trade, WorkspaceState } from '../types/trading.ts'
import type { OpeningTrade } from '../lib/openingOverlap.ts'
import { tradeCorrelation, type TradeCorrelationRequest, type TradeCorrelationResult } from '../lib/tradeCorrelation.ts'

export function useCorrelationMatrix(
  { page, corrBy, corrView, corrSettings, openingSettings }: Pick<WorkspaceState, 'page' | 'corrBy' | 'corrView' | 'corrSettings' | 'openingSettings'>,
  trades: Readonly<Ref<Trade[]>>,
  openPositions: Readonly<Ref<Trade[]>>,
) {
  const corrMatrix = shallowRef<TradeCorrelationResult | null>(null)
  const corrPending = ref(false)
  const pnl = computed(() => trades.value.map((trade) => {
    const { time, net, strategy, symbol } = toRaw(trade)
    return { time, net, strategy, symbol }
  }))
  const openings = computed(() => {
    const row = (trade: Trade, stillOpen: boolean): OpeningTrade => {
      const { time, openTime, openingTimeKnown, direction, strategy, symbol } = toRaw(trade)
      return { time, openTime, openingTimeKnown, direction, strategy, symbol, stillOpen }
    }
    return [
      ...trades.value.map((trade) => row(trade, false)),
      ...openPositions.value.map((trade) => row(trade, true)),
    ]
  })
  const request = computed<TradeCorrelationRequest | null>(() => {
    if (page.value !== 'correlation') return null
    const grouping = corrBy.value
    if (corrView.value === 'opening') {
      return { view: 'opening', trades: openings.value, grouping, options: { ...openingSettings.value } }
    }
    return { view: 'pnl', trades: pnl.value, grouping, options: { ...corrSettings.value } }
  })

  watch(request, (input, _, onCleanup) => {
    if (!input?.trades.length || typeof Worker === 'undefined') {
      corrMatrix.value = input ? tradeCorrelation(input) : null
      corrPending.value = false
      return
    }

    corrPending.value = true
    let worker: Worker | undefined
    onCleanup(() => worker?.terminate())

    const finish = (matrix?: TradeCorrelationResult) => {
      if (request.value !== input) return
      worker?.terminate()
      corrMatrix.value = matrix ?? tradeCorrelation(input)
      corrPending.value = false
    }

    try {
      worker = new Worker(new URL('../lib/correlation.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<TradeCorrelationResult>) => finish(event.data)
      worker.onerror = () => finish()
      worker.postMessage(input)
    } catch {
      finish()
    }
  }, { immediate: true })

  return { corrMatrix, corrPending }
}
