import {
  computed,
  ref,
  watch,
  provide,
  inject,
  onScopeDispose,
  getCurrentScope,
} from 'vue'
import type { InjectionKey } from 'vue'
import type {
  ImportResult,
  TradeFilters,
  WorkspaceState,
  WorkspaceOptions,
  PageId,
  RuleType,
  CorrelationKey,
  CorrelationView,
  CorrelationOptions,
  OpeningOverlapOptions,
} from '../types/trading.ts'
import { defaultCorrelationOptions } from '../lib/analytics.ts'
import { defaultOpeningOverlapOptions } from '../lib/openingOverlap.ts'
import {
  parseSavedWorkspace,
  isCurrency,
  isRecord,
} from '../lib/workspaceValidation.ts'
import {
  importFile,
  importMt5Snapshot,
  exportExcel,
  resolveAnalyticsInitial,
  syncReportInitial,
} from '../lib/importer.ts'
import { getPairingCode, LocalMt5Error, readLocalMt5, refreshLocalMt5 } from '../lib/localMt5.ts'
import type { Mt5Login } from '../lib/localMt5.ts'
import type { LocalAccount } from '../lib/localAccounts.ts'
import {
  accountLabel,
  identityOf,
  mt5AccountId,
  readAccount,
} from '../lib/localAccounts.ts'
import {
  browserLocalStorage,
  fromLegacyWorkspace,
  normalizeWorkspace,
  useAccountLibrary,
} from './useAccountLibrary.ts'
import { useTradeAnalytics } from './useTradeAnalytics.ts'
import { useChartOptions } from './useChartOptions.ts'
import { translate } from '../i18n.ts'

export type TradeWorkspace = ReturnType<typeof createTradeWorkspace>
const workspaceKey: InjectionKey<TradeWorkspace> = Symbol('trade-workspace')
const autoRefreshKey = 'mt5-analyzer-auto-refresh'
const liveAccountKey = 'mt5-analyzer-live-account'

export function createTradeWorkspace({
  storage = browserLocalStorage(),
  confirm = (message) => globalThis.confirm?.(message) ?? false,
  print = () => globalThis.print?.(),
}: WorkspaceOptions = {}) {
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  const page = ref<PageId>('dashboard'),
    mobile = ref(false),
    uploadOpen = ref(false),
    mt5Open = ref(false),
    busy = ref(false),
    error = ref(''),
    mt5Error = ref(''),
    mt5LoginNeedsPassword = ref(false),
    notice = ref(''),
    search = ref(''),
    currentPage = ref(1),
    drawdown = ref(false),
    splitStrategies = ref(false),
    performanceMode = ref<'growth' | 'balance'>('growth'),
    corrBy = ref<CorrelationKey>('strategySymbol'),
    corrView = ref<CorrelationView>('pnl'),
    corrSettings = ref<CorrelationOptions>({ ...defaultCorrelationOptions }),
    openingSettings = ref<OpeningOverlapOptions>({ ...defaultOpeningOverlapOptions })
  const library = useAccountLibrary(storage, notify)
  const sourceMode = library.field('sourceMode'),
    report = library.field('report'),
    trades = library.field('trades'),
    isDemo = library.field('isDemo'),
    initial = library.field('initial'),
    currency = library.field('currency'),
    rules = library.field('rules'),
    account = library.field('account')
  const ruleType = ref<RuleType>('comment')
  const activeIdentity = computed(() => library.active.value.identity)
  const canRefreshMt5 = computed(() => Boolean(activeIdentity.value?.server))
  const autoRefreshMt5 = ref(false)
  const liveAccount = ref('')
  const connectedInTab = computed(() => liveAccount.value === library.activeId.value)
  const refreshingMt5 = ref(false)
  const lastRefresh = ref<Date>()
  const refreshError = ref<{ accountId: string; message: string }>()
  const activeRefreshError = computed(() => refreshError.value?.accountId === library.activeId.value
    ? refreshError.value.message : '')
  try { autoRefreshMt5.value = storage?.getItem(autoRefreshKey) === 'true' } catch {}
  try { liveAccount.value = globalThis.sessionStorage?.getItem(liveAccountKey) ?? '' } catch {}
  watch(autoRefreshMt5, (enabled) => {
    try { storage?.setItem(autoRefreshKey, String(enabled)) } catch {}
  })
  if (getCurrentScope()) {
    const timer = typeof document === 'undefined' ? undefined : setInterval(() => {
      if (autoRefreshMt5.value && connectedInTab.value && !activeRefreshError.value &&
          document.visibilityState === 'visible' && !mt5Open.value && !uploadOpen.value && getPairingCode()) {
        void refreshMt5(true)
      }
    }, 60000)
    onScopeDispose(() => {
      clearTimeout(noticeTimer)
      clearInterval(timer)
    })
  }
  const accountOptions = computed(() => [...library.accounts.values()].map((item) => ({
    id: item.id,
    label: accountLabel(item),
    name: item.workspace.account === 'MT5 主账户' ? translate('本地账户') : item.workspace.account,
    identity: item.identity,
  })))
  const archivedAccounts = computed(() => [...library.accounts.values()]
    .filter((item) => item.identity && item.workspace.rules.length)
    .map((item) => ({
      id: item.id,
      label: accountLabel(item),
      rules: item.workspace.rules,
      current: item.id === library.activeId.value,
    })))
  const ruleName = ref(''),
    ruleMagic = ref(''),
    ruleMagics = ref<string[]>([]),
    editingRuleName = ref('')
  const filters = ref<TradeFilters>({
    from: '',
    to: '',
    symbols: [],
    strategies: [],
    direction: '',
    weekday: '',
  })

  const state: WorkspaceState = {
    sourceMode,
    report,
    ruleType,
    trades,
    isDemo,
    initial,
    currency,
    rules,
    account,
    page,
    mobile,
    uploadOpen,
    busy,
    error,
    notice,
    search,
    currentPage,
    drawdown,
    splitStrategies,
    performanceMode,
    corrBy,
    corrView,
    corrSettings,
    openingSettings,
    ruleName,
    ruleMagic,
    filters,
  }
  const analytics = useTradeAnalytics(state)
  const charts = useChartOptions({ ...state, ...analytics })
  watch(
    [filters, search],
    () => {
      currentPage.value = 1
    },
    { deep: true },
  )
  function printReport() {
    print()
  }
  function notify(message: string) {
    notice.value = message
    clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => (notice.value = ''), 5000)
  }
  function resetFilters() {
    filters.value = {
      from: '',
      to: '',
      symbols: [],
      strategies: [],
      direction: '',
      weekday: '',
    }
  }
  function resetAccountView() {
    ruleType.value = 'comment'
    cancelEditRule()
    resetFilters()
    search.value = ''
    currentPage.value = 1
  }
  function switchAccount(id: string) {
    if (busy.value || !library.select(id)) return
    resetAccountView()
    mobile.value = false
  }
  function accountFromImport(result: ImportResult, label: string): LocalAccount {
    const report = syncReportInitial(result.report)
    const reportIdentity = identityOf(report)
    const identity = reportIdentity?.server ? reportIdentity : undefined
    const id = identity ? mt5AccountId(identity) : 'file:' + crypto.randomUUID()
    const previous = library.accounts.get(id)?.workspace
    return {
      id,
      identity,
      workspace: {
        trades: [...result.trades].sort((a, b) => a.time.localeCompare(b.time)),
        report,
        sourceMode: result.dealMode ? 'deals' : 'positions',
        isDemo: false,
        account: previous?.account || (reportIdentity ? `MT5 #${reportIdentity.login}` : report.expert || label),
        initial: resolveAnalyticsInitial(report),
        currency: previous?.currency ?? (isCurrency(report.currency) ? report.currency : 'USD'),
        rules: previous?.rules ?? [],
      },
    }
  }
  async function saveImportedAccount(result: ImportResult, label: string) {
    const imported = accountFromImport(result, label)
    await library.put([imported], imported.id)
    resetAccountView()
    return imported
  }
  function setLiveAccount(id: string) {
    liveAccount.value = id
    lastRefresh.value = id ? new Date() : undefined
    refreshError.value = undefined
    try {
      if (id) globalThis.sessionStorage?.setItem(liveAccountKey, id)
      else globalThis.sessionStorage?.removeItem(liveAccountKey)
    } catch {}
  }

  async function loadFile(file: Blob | null | undefined) {
    if (!file || busy.value || !library.ready.value) return
    busy.value = true
    error.value = ''
    try {
      const result = await importFile(file)
      const name = file instanceof File ? file.name.replace(/\.[^.]+$/, '') : translate('已导入账户')
      const imported = await saveImportedAccount(result, name)
      if (imported.id === liveAccount.value) setLiveAccount('')
      uploadOpen.value = false
      const summary = translate('已导入 {count} 笔交易 · {account}', { count: result.trades.length, account: accountLabel(imported) })
      notify(summary + (result.skipped ? translate('；跳过 {count} 行无效数据', { count: result.skipped }) : ''))
    } catch (e) {
      error.value = e instanceof Error ? e.message : translate('文件读取失败')
    } finally {
      busy.value = false
    }
  }
  async function loadMt5(token: string, login?: Mt5Login) {
    if (busy.value || !library.ready.value) return
    busy.value = true
    mt5Error.value = ''
    try {
      const result = importMt5Snapshot(await readLocalMt5(token, login))
      const identity = identityOf(result.report)
      if (!identity || (login && mt5AccountId(identity) !== mt5AccountId(login))) {
        throw new Error(translate('本机 MT5 返回的账户与请求不一致。'))
      }
      const imported = await saveImportedAccount(result, translate('本机 MT5'))
      if (imported.identity) setLiveAccount(imported.id)
      mt5Open.value = false
      mt5LoginNeedsPassword.value = false
      notify(translate('已读取 {account} 的交易历史。', { account: accountLabel(imported) }))
    } catch (e) {
      mt5Error.value = e instanceof Error ? e.message : translate('读取本机 MT5 失败。')
      if (e instanceof LocalMt5Error && e.code === 'mt5_password_required') {
        mt5LoginNeedsPassword.value = true
      }
    } finally {
      busy.value = false
    }
  }
  async function refreshMt5(automatic = false) {
    const identity = activeIdentity.value
    if (busy.value || !library.ready.value || !identity?.server) return
    const token = getPairingCode()
    if (!token) {
      openMt5()
      return
    }
    const id = library.activeId.value
    busy.value = refreshingMt5.value = true
    try {
      const result = importMt5Snapshot(await refreshLocalMt5(token, identity))
      const refreshed = accountFromImport(result, translate('本机 MT5'))
      if (refreshed.id !== id) throw new Error(translate('本机 MT5 返回的账户与请求不一致。'))
      await library.put([refreshed])
      setLiveAccount(id)
      if (!automatic) notify(translate('已刷新 {account} 的交易历史。', { account: accountLabel(refreshed) }))
    } catch (e) {
      refreshError.value = { accountId: id, message: e instanceof Error ? e.message : translate('刷新失败。') }
    } finally {
      busy.value = refreshingMt5.value = false
    }
  }
  function ruleRemarks(r: { magic: string; magics?: string[] }) {
    return r.magics?.length ? [...r.magics] : r.magic ? [r.magic] : []
  }
  function addRule() {
    const name = ruleName.value.trim()
    const selected = [
      ...new Set(
        (ruleMagics.value.length
          ? ruleMagics.value
          : ruleMagic.value
            ? [ruleMagic.value]
            : []
        )
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ]
    if (!name || !selected.length) return
    ruleType.value = 'comment'
    const prev = editingRuleName.value
    rules.value = [
      ...rules.value.filter((r) => r.name !== name && (!prev || r.name !== prev)),
      { name, magic: selected[0], magics: selected, type: 'comment' },
    ]
    ruleName.value = ''
    ruleMagic.value = ''
    ruleMagics.value = []
    editingRuleName.value = ''
    notify(translate(prev ? '策略规则已更新' : '策略规则已保存'))
  }
  function startEditRule(r: { name: string; magic: string; magics?: string[] }) {
    editingRuleName.value = r.name
    ruleName.value = r.name
    ruleMagic.value = ''
    ruleMagics.value = ruleRemarks(r)
  }
  function cancelEditRule() {
    editingRuleName.value = ''
    ruleName.value = ''
    ruleMagic.value = ''
    ruleMagics.value = []
  }
  function removeRule(name: string) {
    rules.value = rules.value.filter((r) => r.name !== name)
    if (editingRuleName.value === name) cancelEditRule()
  }
  function ruleLabel(r: { magic: string; magics?: string[] }) {
    const list = ruleRemarks(r)
    if (list.length <= 1) return translate('备注 {value}', { value: list[0] || '—' })
    return translate('备注 {count} 条', { count: list.length })
  }
  /** 已被其他规则占用的备注（编辑中的规则除外，便于回显勾选） */
  function claimedComments(exceptName = '') {
    const set = new Set<string>()
    for (const r of rules.value) {
      if (exceptName && r.name === exceptName) continue
      for (const m of ruleRemarks(r)) set.add(m)
    }
    return set
  }
  function downloadBackup() {
    const blob = new Blob(
      [JSON.stringify({ version: 2, account: library.active.value }, null, 2)],
      { type: 'application/json' },
    )
    const url = URL.createObjectURL(blob),
      a = document.createElement('a')
    a.href = url
    a.download = 'mt5-analyzer-backup.json'
    a.click()
    URL.revokeObjectURL(url)
    notify(translate('已导出账户备份'))
  }
  async function restore(event: Event) {
    const input = event.target
    if (!(input instanceof HTMLInputElement) || !input.files?.[0] || busy.value) return
    busy.value = true
    try {
      const value: unknown = JSON.parse(await input.files[0].text())
      if (isRecord(value) && value.version === 2) {
        const restored = readAccount(value.account)
        if (!restored) throw new Error(translate('备份格式无效'))
        restored.workspace = normalizeWorkspace(restored.workspace)
        await library.put([restored], restored.id)
        if (restored.id === liveAccount.value) setLiveAccount('')
      } else {
        const legacy = parseSavedWorkspace(value)
        if (!legacy) throw new Error(translate('备份格式无效'))
        const { account, archived } = fromLegacyWorkspace(legacy, 'file:' + crypto.randomUUID())
        const newArchives = archived.filter((item) => !library.accounts.has(item.id))
        await library.put([...newArchives, account], account.id)
        if (account.id === liveAccount.value) setLiveAccount('')
      }
      resetAccountView()
      notify(translate('备份已恢复'))
    } catch (e) {
      notify(e instanceof Error ? e.message : translate('无法读取备份'))
    } finally {
      busy.value = false
      input.value = ''
    }
  }
  async function clearData() {
    if (busy.value || !confirm(translate('清除当前账户的浏览器交易记录？策略规则会保留。建议先备份。')))
      return
    busy.value = true
    const current = library.active.value
    try {
      await library.put([{
        ...current,
        workspace: { ...current.workspace, trades: [], report: null, isDemo: false },
      }])
      if (current.id === liveAccount.value) setLiveAccount('')
      resetAccountView()
      notify(translate('已清除当前账户的交易数据。'))
    } catch {
      notify(translate('未能清除浏览器数据。'))
    } finally {
      busy.value = false
    }
  }
  async function removeAccountRules(id: string) {
    const saved = library.accounts.get(id)
    if (busy.value || !saved || !confirm(translate('删除 {account} 的全部策略规则？', { account: accountLabel(saved) }))) return
    busy.value = true
    try {
      await library.put([{ ...saved, workspace: { ...saved.workspace, rules: [] } }])
      if (library.activeId.value === id) cancelEditRule()
      notify(translate('已删除该账户的策略规则。'))
    } catch {
      notify(translate('未能保存规则变更。'))
    } finally {
      busy.value = false
    }
  }
  function navigateTo(id: PageId) {
    page.value = id
    mobile.value = false
  }
  function openImport() {
    if (busy.value) return
    uploadOpen.value = true
    error.value = ''
  }
  function openMt5() {
    if (busy.value) return
    mt5Error.value = ''
    mt5LoginNeedsPassword.value = false
    mt5Open.value = true
  }
  function viewStrategy(name: string) {
    resetFilters()
    filters.value.strategies = [name]
    page.value = 'analysis'
  }
  return {
    ...state,
    ...analytics,
    ...charts,
    printReport,
    notify,
    resetFilters,
    loadFile,
    loadMt5,
    refreshMt5,
    canRefreshMt5,
    autoRefreshMt5,
    connectedInTab,
    refreshingMt5,
    lastRefresh,
    activeRefreshError,
    openMt5,
    mt5Open,
    mt5Error,
    mt5LoginNeedsPassword,
    addRule,
    downloadBackup,
    restore,
    clearData,
    navigateTo,
    openImport,
    viewStrategy,
    exportExcel,
    ruleMagics,
    editingRuleName,
    ruleLabel,
    ruleRemarks,
    startEditRule,
    cancelEditRule,
    removeRule,
    claimedComments,
    accountsReady: library.ready,
    activeAccountId: library.activeId,
    activeIdentity,
    accountOptions,
    archivedAccounts,
    switchAccount,
    removeAccountRules,
  }
}

export function provideTradeWorkspace(workspace = createTradeWorkspace()) {
  provide(workspaceKey, workspace)
  return workspace
}

/** 根组件只创建一次工作空间；子组件注入同一组 refs，避免每页重复初始化。 */
export function useTradeWorkspace(): TradeWorkspace {
  const workspace = inject(workspaceKey)
  if (!workspace)
    throw new Error('Trade workspace must be provided by the application root')
  return workspace
}
