<script setup lang="ts">
import { translate } from "../i18n.ts"

import { computed, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { useTradeWorkspace } from '../composables/useTradeWorkspace.ts'
import { mt5AccountId } from '../lib/localAccounts.ts'
import type { AccountIdentity } from '../lib/localAccounts.ts'
import { getPairingCode, readTerminalAccounts, savePairingCode } from '../lib/localMt5.ts'
import type { Mt5Login } from '../lib/localMt5.ts'
import { isRecord } from '../lib/workspaceValidation.ts'
import AppSelect from './AppSelect.vue'

const { mt5Open, mt5Error, mt5LoginNeedsPassword, busy, loadMt5, accountOptions } = useTradeWorkspace()
const downloadBase = import.meta.env.BASE_URL + 'bridge-downloads/'
const downloadOptions = [
  { platform: 'windows', label: 'Windows 64 位' },
  { platform: 'mac', label: 'macOS（Wine 试用）' },
  { platform: 'linux', label: 'Linux（Wine 试用）' },
] as const
const desktopDownloads = ref<{ label: string; file: string }[]>([])
const bridgeScript = computed(() => (desktopDownloads.value.length ? downloadBase : import.meta.env.BASE_URL) + 'trade_bridge.py')
const pageAddress = globalThis.location?.origin && new URL(import.meta.env.BASE_URL, globalThis.location.origin).href

watch(mt5Open, async (open) => {
  if (!open) return
  try {
    const response = await fetch(downloadBase + 'manifest.json', { cache: 'no-cache' })
    if (!response.ok) return
    const manifest: unknown = await response.json()
    if (!isRecord(manifest)) return
    const { windows, mac, linux, version } = manifest
    if (typeof windows !== 'string' || !/^TradeBridge-Windows-x64(?:-\d+\.\d+(?:\.\d+)?)?\.exe$/.test(windows) ||
      mac !== 'TradeBridge-macOS-Wine.zip' || linux !== 'TradeBridge-Linux-Wine.tar.gz') return
    if (version !== undefined && (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version) ||
      windows !== `TradeBridge-Windows-x64-${version}.exe`)) return
    const files = { windows, mac, linux }
    desktopDownloads.value = downloadOptions.map(({ platform, label }) => ({ label, file: files[platform] }))
  } catch {}
})

const pairingCode = ref(getPairingCode())
const detectedAccounts = ref<AccountIdentity[]>([])
const gettingAccounts = ref(false)
const accountListRead = ref<{ navigatorAvailable: boolean }>()
const selection = ref('')
const login = ref('')
const server = ref('')
const password = ref('')
const manualSelection = 'manual'
const manualEntry = computed(() => selection.value === manualSelection)
const waiting = computed(() => busy.value || gettingAccounts.value)
const accountStatus = computed(() => {
  if (!accountListRead.value) return ''
  return accountListRead.value.navigatorAvailable
    ? translate('已获取 {count} 个终端账户。', { count: detectedAccounts.value.length })
    : translate('可以在 MT5 中展开导航器的「账户」，再获取账户列表。')
})

const choices = computed(() => {
  const options = new Map(detectedAccounts.value.map((identity) => [
    mt5AccountId(identity),
    { identity, label: 'MT5 #' + identity.login + ' · ' + identity.server },
  ]))
  for (const option of accountOptions.value) {
    if (option.identity?.server) {
      const identity = options.get(option.id)?.identity ?? option.identity
      options.set(option.id, { identity, label: option.label })
    }
  }
  return options
})
const selectedAccount = computed(() => choices.value.get(selection.value)?.identity)
const loginOptions = computed(() => [
  { value: '', label: translate('当前登录账户') },
  ...[...choices.value].map(([value, option]) => ({ value, label: option.label })),
  { value: manualSelection, label: translate('手动输入其他账户') },
])
const showPassword = computed(() => manualEntry.value || (!!selectedAccount.value && mt5LoginNeedsPassword.value))

watch(selection, () => {
  password.value = ''
  mt5Error.value = ''
  mt5LoginNeedsPassword.value = false
})

watch(pairingCode, () => {
  detectedAccounts.value = []
  accountListRead.value = undefined
  mt5Error.value = ''
  mt5LoginNeedsPassword.value = false
  password.value = ''
  if (!manualEntry.value && !selectedAccount.value) selection.value = ''
})

function close() {
  if (waiting.value) return
  password.value = ''
  mt5Open.value = false
}

function rememberPairingCode() {
  const token = pairingCode.value.trim()
  savePairingCode(token)
  return token
}

async function getAccounts() {
  if (waiting.value || !pairingCode.value.trim()) return
  gettingAccounts.value = true
  accountListRead.value = undefined
  mt5Error.value = ''
  try {
    const result = await readTerminalAccounts(rememberPairingCode())
    detectedAccounts.value = result.accounts
    if (!manualEntry.value && !selectedAccount.value) selection.value = ''
    accountListRead.value = result
  } catch (error) {
    mt5Error.value = error instanceof Error ? error.message : translate('无法获取终端账户。')
  } finally {
    gettingAccounts.value = false
  }
}

function loginAndRead() {
  if (waiting.value) return
  const identity = manualEntry.value
    ? { login: login.value.trim(), server: server.value.trim() }
    : selectedAccount.value
  if (selection.value && !identity) return
  const account: Mt5Login | undefined = identity && { ...identity }
  if (account && password.value) account.password = password.value
  password.value = ''
  void loadMt5(rememberPairingCode(), account)
}
</script>

<template>
  <div v-if="mt5Open" class="modal-overlay" @click.self="close">
    <section class="modal mt5-dialog" role="dialog" aria-modal="true" aria-labelledby="mt5-dialog-title" data-select-boundary>
      <button class="modal-close icon-button" :disabled="waiting" :aria-label="translate('关闭本机 MT5')" @click="close">
        <X :size="20" />
      </button>
      <h2 id="mt5-dialog-title">{{ translate('连接本机 MT5') }}</h2>
      <p>{{ translate('启动本机桥接并选择 MT5。将桥接显示的配对码填入网页。') }}</p>
      <p v-if="pageAddress">{{ translate('桥接允许连接的网页地址填') }} <code>{{ pageAddress }}</code></p>
      <div class="mt5-downloads" :aria-label="translate('下载本机桥接')">
        <a v-for="download in desktopDownloads" :key="download.file" :href="downloadBase + download.file" download>
          {{ translate(download.label) }}
        </a>
        <a :href="bridgeScript" download>{{ translate('Python 脚本') }}</a>
      </div>

      <div class="mt5-pairing-row">
        <label>
          {{ translate('配对码') }}
          <input v-model="pairingCode" type="password" autocomplete="off" :disabled="waiting" />
        </label>
        <button class="button" :disabled="waiting || !pairingCode.trim()" @click="getAccounts">
          {{ translate('获取终端账户') }}
        </button>
      </div>
      <p v-if="accountStatus" role="status">{{ accountStatus }}</p>

      <form class="mt5-login-form" @submit.prevent="loginAndRead">
        <AppSelect :label="translate('选择登录账户')" :model-value="selection" :options="loginOptions"
          :disabled="waiting" :searchable="loginOptions.length > 6" @update:model-value="selection = String($event)" />
        <div v-if="manualEntry" class="mt5-login-identity">
          <label>
            {{ translate('账号') }}
            <input v-model.trim="login" inputmode="numeric" pattern="[0-9]+" maxlength="19" autocomplete="off" required :disabled="waiting" />
          </label>
          <label>
            {{ translate('服务器') }}
            <input v-model.trim="server" maxlength="255" autocomplete="off" required :disabled="waiting" />
          </label>
        </div>
        <label v-if="showPassword">
          {{ translate('投资者密码') }}
          <input v-model="password" type="password" maxlength="1024" autocomplete="off" :required="mt5LoginNeedsPassword" :disabled="waiting" />
        </label>
        <p v-if="manualEntry && !mt5LoginNeedsPassword">{{ translate('终端已保存密码时可留空。') }}</p>
        <button class="button primary" type="submit" :disabled="waiting || !pairingCode.trim()">
          {{ selection ? translate('登录并读取') : translate('读取当前登录账户') }}
        </button>
      </form>
      <p v-if="gettingAccounts" role="status">{{ translate('正在获取终端账户…') }}</p>
      <p v-if="busy" role="status">{{ translate('正在等待本机 MT5 返回交易历史…') }}</p>
      <p v-if="mt5Error" class="error" role="alert">{{ mt5Error }}</p>
    </section>
  </div>
</template>
