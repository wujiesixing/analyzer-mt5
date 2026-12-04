const syncPanel = document.createElement('aside')
syncPanel.id = 'trade-lens-mt5-test'
syncPanel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647'
const panel = syncPanel.attachShadow({ mode: 'open' })
const style = document.createElement('style')
style.textContent = `
  section { padding: 12px; max-width: 270px; color: #eff3fc; background: #192232; border: 1px solid #52647f; border-radius: 8px; font: 14px system-ui, sans-serif; box-shadow: 0 6px 24px #0005; }
  button { background: #aacaed; color: #101827; border: 0; border-radius: 5px; padding: 7px 10px; font: inherit; font-weight: 600; cursor: pointer; }
  button + button { margin-left: 8px; }
  button:disabled { opacity: 0.65; cursor: default; }
  p { margin: 8px 0 0; line-height: 1.4; }
  p:empty { margin: 0; }
`
const content = document.createElement('section')
content.setAttribute('aria-label', 'MT5 本机同步测试')
const sync = document.createElement('button')
sync.textContent = '同步 MT5 历史'
const settings = document.createElement('button')
settings.textContent = '连接设置'
const status = document.createElement('p')
status.setAttribute('role', 'status')
content.append(sync, settings, status)
panel.append(style, content)
document.body.append(syncPanel)

settings.addEventListener('click', (event) => {
  if (event.isTrusted) void chrome.runtime.sendMessage({ type: 'openSettings' })
})

sync.addEventListener('click', async (event) => {
  if (!event.isTrusted) return
  sync.disabled = true
  status.dataset.state = 'syncing'
  status.textContent = '正在读取本机历史…'
  try {
    const result = await chrome.runtime.sendMessage({ type: 'syncHistory' })
    status.dataset.state = result.ok ? 'synced' : result.code
    if (result.ok) {
      const labels = { deals: '成交', orders: '订单', positions: '持仓记录' }
      const counts = Object.entries(result.counts).map(([name, number]) => `${number} 条${labels[name]}`)
      status.textContent = counts.length
        ? `已读取 ${counts.join('，')}，保存在本机扩展中。`
        : 'MT5 已返回历史响应，数据已保存到本机扩展。'
    } else {
      status.textContent = result.message || '同步失败。'
    }
  } catch {
    status.dataset.state = 'FAILED'
    status.textContent = '扩展连接失败，请重新加载网页。'
  } finally {
    sync.disabled = false
  }
})
