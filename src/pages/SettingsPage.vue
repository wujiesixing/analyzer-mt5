<script setup lang="ts">
import { translate } from "../i18n.ts"

import { computed } from 'vue'
import { Upload, Download, Trash2 } from 'lucide-vue-next'
import AppSelect from '../components/AppSelect.vue'
import { useTradeWorkspace } from '../composables/useTradeWorkspace.ts'
import { isCurrency } from '../lib/workspaceValidation.ts'

const {
  trades,
  initial,
  currency,
  account,
  money,
  downloadBackup,
  restore,
  clearData,
  archivedAccounts,
  removeAccountRules,
  ruleLabel,
  busy,
  report,
} = useTradeWorkspace()

const currencyOptions = computed(() =>
  [...new Set(['USD', 'EUR', 'CNY', 'GBP', 'JPY', currency.value, report.value?.currency])]
    .filter(isCurrency)
    .map((value) => ({ value, label: value })),
)
const accountName = computed({
  get: () => account.value === 'MT5 主账户' ? translate(account.value) : account.value,
  set: (name) => { account.value = name },
})
</script>

<template>
  <section class="panel form-panel">
    <h2>{{ translate('账户设置') }}</h2>
    <p>
      {{ translate('起始资金由导入报告自动推算：成交账本期间起始大于 0 时用之，否则取首笔入金后的结余；仍无法推算时才使用默认值。不可手动修改。币种切换仅改变显示，不换算汇率；备份恢复会带回当时保存的起始资金。') }}
    </p>
    <div class="settings-grid">
      <label
        >{{ translate('账户名称') }}<input
          class="control-input"
          v-model="accountName"
          maxlength="40"
          :disabled="busy"
      /></label>
      <label
        >{{ translate('起始资金') }}<input
          type="text"
          readonly
          class="control-input readonly-field"
          :value="money(initial)"
      /></label>
      <AppSelect
        :label="translate('账户币种')"
        v-model="currency"
        :options="currencyOptions"
        :disabled="busy"
      />
    </div>
  </section>
  <section class="panel form-panel">
    <h2>{{ translate('备份与恢复') }}</h2>
    <p>
      {{ translate('{count} 笔交易保存在当前浏览器中。备份包含当前账户的交易、策略规则和账户参数。', { count: trades.length }) }}
    </p>
    <div class="inline-form">
      <button class="button" :disabled="busy" @click="downloadBackup">
        <Download :size="16" />{{ translate('导出备份') }}</button
      ><label class="button restore"
        ><Upload :size="16" />{{ translate('恢复备份') }}<input
          hidden
          type="file"
          accept=".json"
          :disabled="busy"
          @change="restore" /></label
      ><button class="button danger" :disabled="busy" @click="clearData">
        <Trash2 :size="16" />{{ translate('清除当前账户数据') }}
      </button>
    </div>

    <div class="archived-rules">
      <h3>{{ translate('已保存的账号规则') }}</h3>
      <p class="archived-rules-desc">
        {{ translate('按券商服务器和 MT5 账号归档，更新同一账户的历史时会复用。') }}
      </p>
      <div v-if="archivedAccounts.length" class="table-wrap archived-rules-table">
        <table>
          <thead>
            <tr>
              <th>{{ translate('账号') }}</th>
              <th>{{ translate('规则数') }}</th>
              <th>{{ translate('规则明细') }}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in archivedAccounts" :key="a.id">
              <td>
                <div class="archived-account-cell">
                  <b>{{ a.label }}</b>
                  <span v-if="a.current" class="tag">{{ translate('当前') }}</span>
                </div>
              </td>
              <td>{{ a.rules.length }}</td>
              <td class="archived-rules-detail">
                <div class="rule-remarks-wrap">
                  <span
                    v-for="r in a.rules"
                    :key="a.id + r.name + r.magic"
                    class="tag"
                    >{{ r.name }} · {{ ruleLabel(r) }}</span
                  >
                </div>
              </td>
              <td class="archived-rules-actions">
                <button
                  type="button"
                  class="button danger"
                  :title="translate('删除该账号规则')"
                  :aria-label="translate('删除该账号规则')"
                  :disabled="busy"
                  @click="removeAccountRules(a.id)"
                >
                  <Trash2 :size="14" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="archived-rules-empty">
        {{ translate('暂无已归档规则。可在「策略管理」为当前账户添加规则。') }}
      </p>
    </div>
  </section>
  <details class="panel form-panel methodology">
    <summary>{{ translate('统计口径') }}</summary>
    <p>
      {{ translate('净盈亏由利润、手续费、库存费和费用相加得到。最大回撤按已平仓盈亏累计曲线计算。夏普用日收益率均值除以总体标准差，按 √252 年化。') }}
    </p>
    <p>
      {{ translate('日期区间收益按期初余额计算，出入金从收益中剔除。账户净值来自报告快照。按品种或策略筛选时，曲线按所选已平仓交易累计。') }}
    </p>
  </details>
</template>
