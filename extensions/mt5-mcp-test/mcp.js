const endpoint = 'http://127.0.0.1:22346/mcp'
const protocol = '2025-06-18'
const maxResponseBytes = 4 * 1024 * 1024
const historyTools = [
  'get_trading_history_orders',
  'get_trading_history_deals',
  'get_trading_history_positions',
]

function requestError(message, code) {
  return Object.assign(new Error(message), { code })
}

async function readReply(response, id) {
  const reader = response.body?.getReader()
  if (!reader) throw requestError('MT5 没有返回 MCP 响应。', 'NO_RESPONSE')

  const decoder = new TextDecoder()
  const streaming = response.headers.get('content-type')?.includes('text/event-stream')
  let buffer = ''
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        break
      }
      bytes += value.byteLength
      if (bytes > maxResponseBytes) {
        throw requestError('历史响应过大，可以缩小日期范围。', 'RESPONSE_LIMIT')
      }
      buffer += decoder.decode(value, { stream: true })
      if (!streaming) continue

      let boundary
      while ((boundary = buffer.match(/\r?\n\r?\n/))) {
        const data = buffer
          .slice(0, boundary.index)
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n')
        buffer = buffer.slice(boundary.index + boundary[0].length)
        if (!data) continue
        const message = JSON.parse(data)
        if (message.id === id) return message
      }
    }
    return JSON.parse(buffer)
  } finally {
    void reader.cancel().catch(() => {})
  }
}

export async function connectMcp(token) {
  let requestId = 0
  let sessionId
  let version

  async function send(method, params) {
    const isNotification = method === 'notifications/initialized'
    const id = isNotification ? undefined : ++requestId
    const headers = {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    }
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    if (version) headers['MCP-Protocol-Version'] = version
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    }).catch((error) => {
      if (error.name === 'TimeoutError') {
        throw requestError('MT5 本机请求超时。', 'TIMEOUT')
      }
      throw requestError('无法连接本机 MCP。请确认 MT5 正在运行并启用了内置服务。', 'NETWORK')
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      if (response.status === 401) {
        throw requestError('MT5 返回 HTTP 401。请粘贴已保存的上方 MCP 密钥。', 'HTTP_401')
      }
      if (response.status === 403) {
        throw requestError('MT5 拒绝了扩展请求（HTTP 403）。', 'HTTP_403')
      }
      throw requestError(`MT5 返回 HTTP ${response.status}。`, `HTTP_${response.status}`)
    }
    sessionId = response.headers.get('mcp-session-id') || sessionId
    if (isNotification) {
      void response.body?.cancel().catch(() => {})
      return
    }
    const message = await readReply(response, id)
    if (message.id !== id || message.error || message.result === undefined) {
      throw requestError('MT5 拒绝了这次 MCP 调用。', 'RPC_ERROR')
    }
    return message.result
  }

  const initialized = await send('initialize', {
    protocolVersion: protocol,
    capabilities: {},
    clientInfo: { name: 'Trade Lens MT5 local test', version: '0.1.0' },
  })
  version = initialized.protocolVersion
  if (typeof version !== 'string') {
    throw requestError('MT5 未返回 MCP 协议版本。', 'PROTOCOL')
  }
  await send('notifications/initialized')
  return send
}

export async function findHistoryTool(send) {
  const tools = []
  let cursor
  do {
    const page = await send('tools/list', cursor ? { cursor } : {})
    if (!Array.isArray(page.tools)) break
    tools.push(...page.tools)
    cursor = page.nextCursor
  } while (cursor && tools.length < 500)

  const tool = historyTools
    .map((name) => tools.find((entry) => entry.name === name))
    .find(Boolean)
  if (!tool) {
    throw requestError('这个 MT5 版本没有返回历史读取工具。', 'NO_HISTORY_TOOL')
  }
  return tool
}

function utcDate(date) {
  return date.toISOString().slice(0, 10)
}

function historyArguments(schema, days) {
  const end = new Date()
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000)
  const args = {}
  for (const [name, property] of Object.entries(schema?.properties ?? {})) {
    const key = name.replaceAll('_', '').toLowerCase()
    if (['days', 'daysback', 'lookbackdays'].includes(key) && property.type === 'integer') {
      args[name] = days
      continue
    }
    let date
    if (['from', 'fromdate', 'datefrom', 'start', 'startdate', 'starttime', 'timefrom', 'fromtime'].includes(key)) {
      date = start
    } else if (['to', 'todate', 'dateto', 'end', 'enddate', 'endtime', 'timeto', 'totime'].includes(key)) {
      date = end
    }
    if (!date) continue
    if (property.type === 'integer' || property.type === 'number') {
      args[name] = Math.floor(date.getTime() / 1000)
    } else if (property.type === 'string') {
      args[name] = property.format === 'date' || key.includes('date') ? utcDate(date) : date.toISOString()
    }
  }
  if (schema?.required?.some((name) => args[name] === undefined)) {
    throw requestError('这个 MT5 版本的历史工具参数需要适配。', 'HISTORY_SCHEMA')
  }
  return args
}

function countData(value, group, counts) {
  if (Array.isArray(value)) {
    if (group && !Object.hasOwn(counts, group)) counts[group] = value.length
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    const name = key.toLowerCase()
    if (['deals', 'orders', 'positions'].includes(name)) countData(child, name, counts)
    else if (['data', 'result', 'history', 'tradedata'].includes(name)) countData(child, group, counts)
  }
}

export async function readHistory(send, tool, days = 30) {
  const args = historyArguments(tool.inputSchema, days)
  const result = await send('tools/call', { name: tool.name, arguments: args })
  if (result.isError || (!Array.isArray(result.content) && result.structuredContent === undefined)) {
    throw requestError('MT5 没有返回可用的历史数据。', 'HISTORY_ERROR')
  }
  const counts = {}
  const group = tool.name.endsWith('_positions') ? 'positions' : tool.name.endsWith('_deals') ? 'deals' : 'orders'
  countData(result.structuredContent, group, counts)
  for (const content of result.content ?? []) {
    if (content.type !== 'text') continue
    try {
      countData(JSON.parse(content.text), group, counts)
    } catch {}
  }
  return { history: result, counts }
}
