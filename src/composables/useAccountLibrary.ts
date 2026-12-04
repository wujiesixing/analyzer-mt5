import { computed, reactive, ref } from 'vue'
import type { SavedWorkspace, StorageAdapter } from '../types/trading.ts'
import type { LocalAccount } from '../lib/localAccounts.ts'
import {
  createLocalAccountStorage,
  defaultAccountId,
  identityOf,
  mt5AccountId,
} from '../lib/localAccounts.ts'
import { resolveAnalyticsInitial, syncReportInitial } from '../lib/importer.ts'
import { parseSavedWorkspace } from '../lib/workspaceValidation.ts'
import { translate } from '../i18n.ts'

const storageKey = 'mt5-analyzer-v1'
const legacyKeys = ['trade-lens-v1', storageKey]

function newDefaultAccount(): LocalAccount {
  return {
    id: defaultAccountId,
    workspace: {
      trades: [],
      initial: 50000,
      currency: 'USD',
      rules: [],
      account: 'MT5 主账户',
      isDemo: false,
      sourceMode: 'positions',
      report: null,
    },
  }
}

export function normalizeWorkspace({
  accountRules: _legacyRules,
  ...workspace
}: SavedWorkspace): SavedWorkspace {
  if (workspace.isDemo) {
    workspace.trades = []
    workspace.isDemo = false
  }
  if (!workspace.report) return workspace
  const report = syncReportInitial(workspace.report)
  return { ...workspace, report, initial: resolveAnalyticsInitial(report, workspace.initial) }
}

export function fromLegacyWorkspace(workspace: SavedWorkspace, fileId: string) {
  const identity = workspace.isDemo ? undefined : identityOf(workspace.report)
  const account: LocalAccount = {
    id: workspace.isDemo ? defaultAccountId : identity ? mt5AccountId(identity) : fileId,
    identity,
    workspace: normalizeWorkspace(workspace),
  }
  const archived: LocalAccount[] = []
  for (const [login, rules] of Object.entries(workspace.accountRules ?? {})) {
    if (login === identity?.login || !rules.length) continue
    const archivedIdentity = { login, server: '' }
    archived.push({
      id: mt5AccountId(archivedIdentity),
      identity: archivedIdentity,
      workspace: {
        trades: [],
        initial: 50000,
        currency: 'USD',
        rules,
        account: `MT5 #${login}`,
        isDemo: false,
        sourceMode: 'positions',
        report: null,
      },
    })
  }
  return { account, archived }
}

export function browserLocalStorage(): StorageAdapter | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function useAccountLibrary(
  storage: StorageAdapter | null | undefined,
  onStorageError: (message: string) => void,
) {
  let database = createLocalAccountStorage()
  const legacySources: Array<{
    key: string
    workspace: SavedWorkspace
    account: LocalAccount
    archived: LocalAccount[]
  }> = []
  const migrated = new Map<string, LocalAccount>()
  for (const key of legacyKeys) {
    try {
      const workspace = parseSavedWorkspace(JSON.parse(storage?.getItem(key) ?? 'null'))
      if (!workspace) continue
      const fileId = key === storageKey ? 'file:legacy:mt5-analyzer' : 'file:legacy'
      const { account, archived } = fromLegacyWorkspace(workspace, fileId)
      for (const entry of archived) {
        if (!migrated.has(entry.id)) migrated.set(entry.id, entry)
      }
      migrated.set(account.id, account)
      legacySources.push({ key, workspace, account, archived })
    } catch {}
  }
  const latestLegacy = legacySources.at(-1)
  const defaultAccount = newDefaultAccount()
  const accounts = reactive(new Map<string, LocalAccount>([
    [defaultAccount.id, defaultAccount],
    ...migrated,
  ]))
  const activeId = ref(latestLegacy?.account.id ?? defaultAccountId)
  const active = computed(() => accounts.get(activeId.value) ?? defaultAccount)
  const ready = ref(!database)

  function saveLegacy() {
    const archived = Object.fromEntries(
      [...accounts.values()]
        .filter((account) => account.identity && account.workspace.rules.length)
        .map((account) => [account.identity!.login, account.workspace.rules]),
    )
    storage?.setItem(storageKey, JSON.stringify({ ...active.value.workspace, accountRules: archived }))
  }

  function reportStorageError() {
    onStorageError(translate('未能写入浏览器存储，请检查可用空间。'))
  }

  async function init() {
    if (!database) {
      if (latestLegacy && (
        latestLegacy.workspace.isDemo ||
        latestLegacy.workspace.initial !== latestLegacy.account.workspace.initial ||
        latestLegacy.workspace.report?.initial !== latestLegacy.account.workspace.report?.initial
      )) {
        try { saveLegacy() } catch { reportStorageError() }
      }
      return
    }
    try {
      const stored = await database.load()
      const storedIds = new Set<string>()
      for (const account of stored.accounts) {
        storedIds.add(account.id)
        account.workspace = normalizeWorkspace(account.workspace)
        accounts.set(account.id, account)
      }
      if (stored.activeId && accounts.has(stored.activeId)) activeId.value = stored.activeId
      const pending = new Map([...migrated].filter(([id]) => !storedIds.has(id)))
      if (pending.size) {
        await database.save([...pending.values()], activeId.value)
        // Discard a legacy copy only if all of its records were committed.
        // Keep conflicting snapshots available as a recovery source.
        for (const { key, account, archived } of legacySources) {
          if ([account, ...archived].every((entry) => pending.get(entry.id) === entry)) {
            try { storage?.removeItem?.(key) } catch {}
          }
        }
      }
    } catch {
      database = null
      onStorageError(translate('无法打开本地账号库。当前仍可手动导入，请在关闭网页前备份。'))
    } finally {
      ready.value = true
    }
  }

  async function put(next: LocalAccount[], selectedId?: string) {
    if (database) await database.save(next, selectedId)
    for (const account of next) accounts.set(account.id, account)
    if (selectedId !== undefined) activeId.value = selectedId
    if (!database) saveLegacy()
  }

  function select(id: string) {
    if (id === activeId.value || !accounts.has(id)) return false
    activeId.value = id
    if (database) void database.save([], id).catch(reportStorageError)
    else {
      try { saveLegacy() } catch { reportStorageError() }
    }
    return true
  }

  function field<K extends Exclude<keyof SavedWorkspace, 'accountRules'>>(key: K) {
    return computed<SavedWorkspace[K]>({
      get: () => active.value.workspace[key],
      set: (value) => {
        if (active.value.workspace[key] === value) return
        active.value.workspace[key] = value
        if (database) void database.save([active.value]).catch(reportStorageError)
        else {
          try { saveLegacy() } catch { reportStorageError() }
        }
      },
    })
  }

  void init()
  return { accounts, activeId, active, ready, put, select, field }
}
