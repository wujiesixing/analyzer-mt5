<script setup lang="ts">
import { translate } from "../i18n.ts"

import {
  Upload,
  Download,
  ShieldCheck,
  FileSpreadsheet,
  X,
} from 'lucide-vue-next'
import { useTradeWorkspace } from '../composables/useTradeWorkspace.ts'
const {
  exportExcel,
  uploadOpen,
  busy,
  error,
  loadFile,
  activeIdentity,
  rules,
} = useTradeWorkspace()
import { ref } from 'vue'
import type { Trade } from '../types/trading.ts'
const fileInput = ref<HTMLInputElement | null>(null)
async function handleFile(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  await loadFile(input.files?.[0])
  // 重置选择器，允许修正文件后再次选择同一个文件名。
  input.value = ''
}
function handleDrop(event: DragEvent) {
  if (!busy.value) void loadFile(event.dataTransfer?.files[0])
}
function downloadTemplate() {
  const sample: Trade = {
    id: '100001',
    time: '2025-01-02T12:00:00',
    openTime: '2025-01-02T09:30:00',
    openingTimeKnown: true,
    symbol: 'EURUSD',
    direction: 'buy',
    volume: 0.1,
    profit: 10,
    commission: -1,
    swap: 0,
    net: 9,
    magic: '',
    strategy: translate('示例策略'),
    comment: translate('示例策略'),
  }
  exportExcel([sample], translate('MT5导入模板.xlsx'))
}
</script>

<template>
  <div
    v-if="uploadOpen"
    class="modal-overlay"
    @click.self="!busy && (uploadOpen = false)"
  >
    <section
      class="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-title"
    >
      <button
        class="modal-close icon-button"
        :aria-label="translate('关闭导入')"
        @click="uploadOpen = false"
      >
        <X :size="20" /></button
      ><span class="modal-icon"><FileSpreadsheet :size="30" /></span>
      <h2 id="import-title">{{ translate('导入 MT5 历史数据') }}</h2>
      <p>
        {{ translate('支持 MT5 完整交易历史 Excel/HTML（持仓、订单、成交、未平仓及结果），以及策略测试报告 ReportTester。测试报告按开仓成交还原持仓，用开仓备注归类。能识别券商服务器和账号时，同一账户会更新交易历史并保留策略规则。') }}
      </p>
      <p v-if="activeIdentity" class="import-account-hint">
        {{ translate('当前账号') }} <b>MT5 #{{ activeIdentity.login }}</b>
        <template v-if="rules.length">
          · {{ translate('已存 {count} 条规则', { count: rules.length }) }}
        </template>
      </p>
      <div class="drop-zone" @dragover.prevent @drop.prevent="handleDrop">
        <Upload :size="28" /><b>{{
          busy ? translate('正在解析数据…') : translate('拖放 Excel 或 HTML 文件到此处')
        }}</b
        ><span>{{ translate('.xlsx、.xls、.csv、.html 或 .htm · 仅在本地解析') }}</span
        ><button
          class="button primary"
          :disabled="busy"
          @click="fileInput?.click()"
        >
          {{ translate('选择文件') }}</button
        ><input
          ref="fileInput"
          hidden
          type="file"
          accept=".xlsx,.xls,.csv,.html,.htm"
          @change="handleFile"
        />
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="import-info">
        <ShieldCheck :size="17" /><span
          >{{ translate('文件只在浏览器内解析。未识别到券商服务器或账号时，会另存为独立账户。') }}</span
        >
      </div>
      <div class="modal-bottom">
        <span>{{ translate('支持 MT5 多分区中文报告') }}</span
        ><button @click="downloadTemplate">
          {{ translate('下载示例模板') }}<Download :size="14" />
        </button>
      </div>
    </section>
  </div>
</template>
