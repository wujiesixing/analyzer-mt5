import type { AccountReport, SavedWorkspace } from '../types/trading.ts'
import { isRecord, parseSavedWorkspace } from './workspaceValidation.ts'
import { translate } from '../i18n.ts'

export interface AccountIdentity {
  login: string
  server: string
}

export interface LocalAccount {
  id: string
  identity?: AccountIdentity
  workspace: SavedWorkspace
}

// Preserve the ID used by saved workspaces before the demo data was removed.
export const defaultAccountId = 'demo'

export function identityOf(report: AccountReport | null): AccountIdentity | undefined {
  const login = report?.accountId?.trim()
  if (login) return { login, server: report?.server?.trim() || '' }
}

export function mt5AccountId({ login, server }: AccountIdentity) {
  // Account numbers are scoped to their broker server.
  return 'mt5:' + JSON.stringify([server.trim().toLowerCase(), login.trim()])
}

export function accountLabel({ workspace, identity }: LocalAccount) {
  const name = workspace.account === 'MT5 主账户' ? translate(workspace.account) : workspace.account
  if (!identity) return name || translate('本地账户')
  const login = `MT5 #${identity.login}`
  const details = `${login} · ${identity.server || translate('服务器未知')}`
  return name && name !== login
    ? translate('{name}（{details}）', { name, details })
    : details
}

export function readAccount(value: unknown): LocalAccount | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null
  const workspace = parseSavedWorkspace(value.workspace)
  if (!workspace) return null
  let identity: AccountIdentity | undefined
  if (value.identity !== undefined) {
    const input = value.identity
    if (
      !isRecord(input) || typeof input.login !== 'string' || !input.login.trim() ||
      typeof input.server !== 'string'
    ) return null
    identity = { login: input.login, server: input.server }
    if (value.id !== mt5AccountId(identity)) return null
  } else if (value.id !== defaultAccountId && !value.id.startsWith('file:')) {
    return null
  }
  return {
    id: value.id,
    identity,
    workspace,
  }
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function transactionComplete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
}

export function createLocalAccountStorage(factory = globalThis.indexedDB) {
  if (!factory) return null
  let connecting: Promise<IDBDatabase> | undefined
  function open() {
    connecting ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('trade-lens-local', 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('accounts', { keyPath: 'id' })
        request.result.createObjectStore('settings')
      }
      request.onsuccess = () => {
        const database = request.result
        database.onversionchange = () => {
          database.close()
          connecting = undefined
        }
        resolve(database)
      }
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error(translate('本地数据库被另一个页面占用。')))
    })
    return connecting
  }

  async function load() {
    const database = await open()
    const transaction = database.transaction(['accounts', 'settings'])
    const settings = transaction.objectStore('settings')
    const [rows, activeId] = await Promise.all([
      requestResult(transaction.objectStore('accounts').getAll()),
      requestResult(settings.get('activeAccount')),
    ])
    return {
      accounts: rows.map(readAccount).filter((row): row is LocalAccount => row !== null),
      activeId: typeof activeId === 'string' ? activeId : undefined,
    }
  }

  async function save(accounts: LocalAccount[], activeId?: string) {
    // Vue proxies cannot be passed through IndexedDB's structured clone algorithm.
    const records = accounts.map((account) => JSON.parse(JSON.stringify(account)) as LocalAccount)
    const database = await open()
    const transaction = database.transaction(['accounts', 'settings'], 'readwrite')
    const complete = transactionComplete(transaction)
    const accountStore = transaction.objectStore('accounts')
    try {
      for (const account of records) accountStore.put(account)
      if (activeId !== undefined)
        transaction.objectStore('settings').put(activeId, 'activeAccount')
    } catch (e) {
      transaction.abort()
      await complete.catch(() => {})
      throw e
    }
    await complete
  }

  return { load, save }
}
