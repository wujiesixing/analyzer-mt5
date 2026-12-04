<script setup lang="ts">
import { translate } from "../i18n.ts"

import { computed, useId } from 'vue'
import Chart from '../components/Chart.vue'
import AppSelect from '../components/AppSelect.vue'
import { useTradeWorkspace } from '../composables/useTradeWorkspace.ts'
import { correlationSampleMinimums, openingWindowChoices } from '../types/trading.ts'

const { corrBy, corrView, corrSettings, openingSettings, corrOption, corrLayout, corrPending, openingCoverage } = useTradeWorkspace()
const viewLabel = useId()
const oppositeLabel = useId()
const opening = computed(() => corrView.value === 'opening')
const title = computed(() => opening.value ? '开仓重合度' : corrSettings.value.method === 'direction' ? '盈亏方向一致率' : '净盈亏相关系数')

const views = [
  { value: 'pnl', label: '净盈亏' },
  { value: 'opening', label: '开仓重合度' },
] as const
const methods = computed(() => [
  { value: 'spearman', label: 'Spearman' },
  { value: 'pearson', label: 'Pearson' },
  { value: 'direction', label: translate('盈亏方向') },
])
const oppositeChoices = [
  { value: true, label: '开启' },
  { value: false, label: '关闭' },
] as const
const groups = computed(() => [
  { value: 'strategySymbol', label: translate('策略与品种') },
  { value: 'strategy', label: translate('策略') },
  { value: 'symbol', label: translate('品种') },
])
const periods = computed(() => [
  { value: 'day', label: translate('按日') },
  { value: 'week', label: translate('按自然周') },
  { value: 'month', label: translate('按自然月') },
])
const windows = computed(() => openingWindowChoices.map((value) => ({
  value,
  label: value === 1440 ? translate('1 天') : value === 60 ? translate('1 小时') : translate('{count} 分钟', { count: value }),
})))
const minimums = computed(() => correlationSampleMinimums.map((value) => ({
  value,
  label: value === 12 ? translate('{count}（探索）', { count: value }) : String(value),
})))

function changeGroup(value: unknown) {
  if (value === 'strategySymbol' || value === 'strategy' || value === 'symbol') corrBy.value = value
}
function changeMethod(value: unknown) {
  if (value === 'spearman' || value === 'pearson' || value === 'direction') corrSettings.value.method = value
}
function changePeriod(value: unknown) {
  if (value === 'day' || value === 'week' || value === 'month') corrSettings.value.period = value
}
function changeWindow(value: unknown) {
  const window = openingWindowChoices.find((minutes) => minutes === value)
  if (window !== undefined) openingSettings.value.windowMinutes = window
}
function changeMinimum(value: unknown) {
  const count = correlationSampleMinimums.find((minimum) => minimum === value)
  if (count === undefined) return
  if (opening.value) openingSettings.value.minimumWindows = count
  else corrSettings.value.minimumSamples = count
}
</script>

<template>
  <section class="panel corr-panel">
    <div class="panel-title">
      <h2>{{ translate(title) }}</h2>
      <span v-if="!corrPending && corrLayout.n" class="subtle">{{ translate('{count} 个分组', { count: corrLayout.n }) }}</span>
    </div>
    <div class="corr-meta">
      <div class="corr-control">
        <span :id="viewLabel" class="app-select-label">{{ translate('分析指标') }}</span>
        <div class="segmented" role="group" :aria-labelledby="viewLabel">
          <button
            v-for="view in views"
            :key="view.value"
            type="button"
            :class="{ active: corrView === view.value }"
            :aria-pressed="corrView === view.value"
            @click="corrView = view.value"
          >{{ translate(view.label) }}</button>
        </div>
      </div>
      <AppSelect
        v-if="!opening"
        :model-value="corrSettings.method"
        :options="methods"
        :label="translate('比较方式')"
        @update:model-value="changeMethod"
      />
      <AppSelect
        class="corr-group-select"
        :model-value="corrBy"
        :options="groups"
        :label="translate('相关性分组')"
        @update:model-value="changeGroup"
      />
      <AppSelect
        v-if="!opening"
        :model-value="corrSettings.period"
        :options="periods"
        :label="translate('统计周期')"
        @update:model-value="changePeriod"
      />
      <AppSelect
        v-else
        :model-value="openingSettings.windowMinutes"
        :options="windows"
        :label="translate('开仓时间窗口')"
        @update:model-value="changeWindow"
      />
      <AppSelect
        :model-value="opening ? openingSettings.minimumWindows : corrSettings.minimumSamples"
        :options="minimums"
        :label="translate(opening ? '每组最少活跃窗口' : '最少共同周期')"
        @update:model-value="changeMinimum"
      />
      <div v-if="opening" class="corr-control">
        <span :id="oppositeLabel" class="app-select-label">{{ translate('计入反向持仓') }}</span>
        <div class="segmented" role="group" :aria-labelledby="oppositeLabel">
          <button
            v-for="choice in oppositeChoices"
            :key="choice.label"
            type="button"
            :class="{ active: openingSettings.includeOppositeDirections === choice.value }"
            :aria-pressed="openingSettings.includeOppositeDirections === choice.value"
            @click="openingSettings.includeOppositeDirections = choice.value"
          >{{ translate(choice.label) }}</button>
        </div>
      </div>
    </div>
    <p v-if="opening && !corrPending && openingCoverage?.total" class="corr-coverage subtle">
      {{ translate('开仓时间可用 {known} / {total} 条记录', openingCoverage) }}
      <template v-if="openingCoverage.known < openingCoverage.total">{{ translate('仅使用可确认的开仓时间。') }}</template>
    </p>
    <div v-if="corrPending" class="empty" role="status">{{ translate('正在计算相关性…') }}</div>
    <div v-else-if="opening && openingCoverage?.total && !openingCoverage.known" class="empty">
      {{ translate('请导入含明确开仓时间的报告，或从本机 MT5 读取成交。') }}
    </div>
    <div v-else-if="corrLayout.n" class="corr-scroll">
      <div
        class="corr-canvas"
        :style="{
          width: corrLayout.width + 'px',
          height: corrLayout.height + 'px',
        }"
      >
        <Chart
          :option="corrOption"
          :height="corrLayout.height"
          :width="corrLayout.width"
        />
      </div>
    </div>
    <div v-else class="empty">{{ translate('导入交易后查看相关性。') }}</div>
  </section>
  <p v-if="opening" class="footnote">
    {{ translate('按报告时间划分固定窗口。在两组开仓日期范围的交集内，用匹配窗口数除以至少一组开仓的窗口数。每组每个窗口计一次。') }}
    {{ translate(openingSettings.includeOppositeDirections
      ? '两组在同一窗口有开仓即匹配。'
      : '同一窗口内，两组至少有一个相同的开仓方向才匹配。') }}
  </p>
  <p v-else class="footnote">
    {{ translate('按平仓日期汇总。两组同一周期均有平仓交易才配对。') }}
    {{ translate(corrSettings.method === 'direction'
      ? '盈亏方向一致率是同盈或同亏的比例。任一组净盈亏为零的周期跳过。'
      : corrSettings.method === 'spearman'
        ? 'Spearman 衡量净盈亏排名的同向或反向程度。并列取平均名次。'
        : 'Pearson 衡量净盈亏金额之间的线性关系。') }}
    <template v-if="corrSettings.period === 'week'">{{ translate('自然周从周一开始。') }}</template>
  </p>
</template>
