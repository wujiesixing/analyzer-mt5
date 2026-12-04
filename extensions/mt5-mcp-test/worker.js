import { connectMcp, findHistoryTool, readHistory } from './mcp.js'

const siteOrigin = 'https://wujiesixing.github.io'
const sitePath = '/analyzer-mt5/'

function isSite(sender) {
  if (!sender.url || sender.frameId !== 0) return false
  const url = new URL(sender.url)
  return url.origin === siteOrigin && url.pathname.startsWith(sitePath)
}

async function handle(message, sender) {
  if (sender.id !== chrome.runtime.id) return { ok: false, code: 'FORBIDDEN' }

  if (message?.type === 'openSettings' && isSite(sender)) {
    await chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') })
    return { ok: true }
  }
  if (message?.type === 'configure' && sender.url === chrome.runtime.getURL('settings.html')) {
    const token = typeof message.token === 'string' ? message.token.trim() : ''
    if (!/^[a-z0-9+/_=-]{8,256}$/i.test(token)) {
      return { ok: false, code: 'TOKEN_FORMAT', message: '请输入 MT5 内置 MCP 的 API 密钥。' }
    }
    const send = await connectMcp(token)
    const tool = await findHistoryTool(send)
    await chrome.storage.session.set({ mt5ApiKey: token })
    return { ok: true, tool: tool.name }
  }
  if (message?.type !== 'syncHistory' || !isSite(sender)) {
    return { ok: false, code: 'FORBIDDEN' }
  }

  const { mt5ApiKey } = await chrome.storage.session.get('mt5ApiKey')
  if (typeof mt5ApiKey !== 'string') {
    return { ok: false, code: 'KEY_REQUIRED', message: '请先在扩展里配置本机 MCP 密钥。' }
  }
  const send = await connectMcp(mt5ApiKey)
  const tool = await findHistoryTool(send)
  const { counts, history } = await readHistory(send, tool)
  // The website receives counts only. The records stay in extension session storage.
  await chrome.storage.session.set({ mt5History: history })
  return { ok: true, counts }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message, sender).then(reply, (error) => {
    reply({
      ok: false,
      code: error.code || 'FAILED',
      message: error.code ? error.message : '本机 MCP 请求失败。',
    })
  })
  return true
})
