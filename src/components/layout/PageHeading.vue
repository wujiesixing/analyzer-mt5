<script setup lang="ts">
import { Upload, Cable, RefreshCw } from 'lucide-vue-next'
import { useTradeWorkspace } from '../../composables/useTradeWorkspace.ts'
import { titles } from '../../config/navigation.ts'
import { language, translate } from '../../i18n.ts'

const {
  page, trades, report, openImport, openMt5, busy, canRefreshMt5,
  autoRefreshMt5, connectedInTab, refreshingMt5, refreshMt5, lastRefresh, activeRefreshError,
} = useTradeWorkspace()
</script>

<template>
  <div class="page-heading">
    <div>
      <h1>{{ translate(titles[page][0]) }}</h1>
      <p>{{ translate(titles[page][1]) }}</p>
    </div>
    <div v-if="page !== 'dashboard' || trades.length || report" class="heading-actions">
      <button v-if="canRefreshMt5" class="button" :disabled="busy" @click="refreshMt5()">
        <RefreshCw :size="15" />{{ translate('刷新 MT5 数据') }}
      </button>
      <button class="button" :disabled="busy" @click="openImport">
        <Upload :size="16" />{{ translate('导入报告') }}
      </button>
      <button class="button primary" :disabled="busy" @click="openMt5">
        <Cable :size="16" />{{ translate('连接 MT5') }}
      </button>
    </div>
  </div>
  <div v-if="canRefreshMt5 && (connectedInTab || refreshingMt5 || activeRefreshError)" class="mt5-refresh-panel">
    <label v-if="connectedInTab">
      <input v-model="autoRefreshMt5" type="checkbox" />
      {{ translate('每分钟自动刷新') }}
    </label>
    <span v-if="refreshingMt5" role="status">{{ translate('正在刷新 MT5 数据…') }}</span>
    <span v-else-if="connectedInTab && lastRefresh && !activeRefreshError" role="status">
      {{ translate('上次刷新 {time}', { time: lastRefresh.toLocaleTimeString(language === 'zh' ? 'zh-CN' : 'en') }) }}
    </span>
    <p v-if="activeRefreshError" class="error" role="alert">
      {{ activeRefreshError }}
      <span v-if="connectedInTab && autoRefreshMt5">{{ translate('自动刷新已暂停。') }}</span>
    </p>
  </div>
</template>
