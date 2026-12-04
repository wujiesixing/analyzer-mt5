<script setup lang="ts">
import { translate } from "../../i18n.ts"

import { computed } from 'vue'
import { RotateCcw } from 'lucide-vue-next'
import AppSelect from '../AppSelect.vue'
import { useTradeWorkspace } from '../../composables/useTradeWorkspace.ts'
import { weekdays } from '../../config/trading.ts'

const { filters, filterFacets, resetFilters } = useTradeWorkspace()

const symbolOptions = computed(() =>
  filterFacets.value.symbols.map((s) => ({ value: s, label: s })),
)
const strategyOptions = computed(() =>
  filterFacets.value.strategies.map((s) => ({ value: s, label: s === '未分配' ? translate(s) : s })),
)
const directionOptions = computed(() => [
  { value: '', label: translate('全部方向') },
  ...filterFacets.value.directions.map((d) => ({
    value: d,
    label: translate(d === 'buy' ? '多单' : '空单'),
  })),
])
const weekdayOptions = computed(() => [
  { value: '', label: translate('全部') },
  ...filterFacets.value.weekdays.map((d) => ({
    value: d,
    label: translate(weekdays[d]),
  })),
])
</script>

<template>
  <div class="filters panel">
    <label
      >{{ translate('开始日期') }}<input type="date" class="control-input" v-model="filters.from"
    /></label>
    <label
      >{{ translate('结束日期') }}<input type="date" class="control-input" v-model="filters.to"
    /></label>
    <AppSelect
      :label="translate('交易品种')"
      v-model="filters.symbols"
      :options="symbolOptions"
      multiple
      :placeholder="translate('全部品种')"
    />
    <AppSelect
      :label="translate('策略')"
      v-model="filters.strategies"
      :options="strategyOptions"
      multiple
      searchable
      :search-placeholder="translate('检索策略')"
      :empty-text="translate('没有匹配的策略')"
      :placeholder="translate('全部策略')"
    />
    <AppSelect
      :label="translate('交易方向')"
      v-model="filters.direction"
      :options="directionOptions"
      :placeholder="translate('全部方向')"
    />
    <AppSelect
      :label="translate('星期')"
      v-model="filters.weekday"
      :options="weekdayOptions"
      :placeholder="translate('全部')"
    />
    <button
      class="icon-button reset"
      :title="translate('清除筛选')"
      :aria-label="translate('清除筛选')"
      @click="resetFilters"
    >
      <RotateCcw :size="18" />
    </button>
  </div>
</template>
