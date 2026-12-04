import { isRecord } from './workspaceValidation.ts'
import type { AccountIdentity } from './localAccounts.ts'
import { translate } from '../i18n.ts'

export interface Mt5Login extends AccountIdentity {
  password?: string
}

export class LocalMt5Error extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
  }
}

const bridgeUrl = 'http://127.0.0.1:8765/v1/'
const pairingKey = 'mt5-local-bridge-pairing'
const errors: Record<string, string> = {
  invalid_account: '请输入有效的 MT5 账号和券商服务器。',
  terminal_unavailable: '无法连接指定的 MT5 终端。请检查终端是否可启动。',
  terminal_mismatch: '连接到的 MT5 与桥接指定的终端不一致。',
  mt5_password_required: '请输入该账户的投资者密码后重试。',
  login_failed: 'MT5 登录失败。请核对服务器和投资者密码。',
  account_mismatch: '本机 MT5 返回的账户与请求不一致。',
  not_connected: 'MT5 还未登录或连接已断开。请登录后再读取。',
  history_failed: 'MT5 未能完整返回历史或持仓。请重新读取。',
  account_changed: '读取时 MT5 的账户或连接发生变化。请重新读取。',
  refresh_account_mismatch: '当前终端账户已变化。请先登录所选账户，再刷新。',
  pairing_invalid: '本机桥接配对码不正确。请复制桥接显示的配对码。',
  origin_forbidden: '当前网页来源未配置到本机桥接。',
  unsupported_route: '请更新本机桥接后重试。',
  invalid_request: '本机桥接请求失败，请检查连接后重试。',
  bridge_failed: '本机桥接请求失败，请检查连接后重试。',
}

export function getPairingCode() {
  try { return globalThis.sessionStorage?.getItem(pairingKey) ?? '' } catch { return '' }
}

export function savePairingCode(token: string) {
  try { globalThis.sessionStorage?.setItem(pairingKey, token) } catch {}
}

async function requestBridge(route: 'snapshot' | 'accounts' | 'refresh', token: string, payload: object) {
  if (!token.trim()) throw new Error(translate('请输入本机桥接显示的配对码。'))
  const options: RequestInit & { targetAddressSpace: 'loopback' } = {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    targetAddressSpace: 'loopback',
    headers: { Authorization: 'Bearer ' + token.trim(), 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60000),
  }
  let response: Response
  try {
    response = await fetch(bridgeUrl + route, options)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new Error(translate('等待本机 MT5 响应超时，请检查终端后重试。'))
    }
    const message = route === 'accounts'
      ? '无法获取终端账户。请打开新版桥接，确认网页地址和浏览器的本机网络权限。'
      : route === 'refresh'
        ? '刷新连接失败。请确认新版桥接已启动，并允许网页访问本机网络。'
        : '连接本机桥接失败。请确认桥接已启动、配置了当前网页地址，并批准浏览器的本机网络访问。'
    throw new Error(translate(message))
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const code = isRecord(body) && typeof body.code === 'string' ? body.code : undefined
    const message = code && Object.hasOwn(errors, code) ? errors[code] : '本机桥接请求失败，请检查连接后重试。'
    throw new LocalMt5Error(translate(message), code)
  }
  return body
}

function isAccountIdentity(value: unknown): value is AccountIdentity {
  return isRecord(value) && typeof value.login === 'string' && /^[1-9][0-9]{0,18}$/.test(value.login) &&
    typeof value.server === 'string' && !!value.server.trim()
}

export async function readTerminalAccounts(token: string) {
  const body = await requestBridge('accounts', token, {})
  if (
    !isRecord(body) || !Array.isArray(body.accounts) || !body.accounts.every(isAccountIdentity) ||
    typeof body.navigatorAvailable !== 'boolean'
  ) throw new Error(translate('本机桥接返回的账户列表不完整。'))
  return { accounts: body.accounts, navigatorAvailable: body.navigatorAvailable }
}

export function readLocalMt5(token: string, login?: Mt5Login) {
  return requestBridge('snapshot', token, login ?? {})
}

export function refreshLocalMt5(token: string, { login, server }: AccountIdentity) {
  return requestBridge('refresh', token, { login, server })
}
