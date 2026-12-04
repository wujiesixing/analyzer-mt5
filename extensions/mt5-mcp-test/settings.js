const form = document.getElementById('settings')
const input = document.getElementById('token')
const status = document.getElementById('status')
const button = form.querySelector('button')

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const token = input.value
  input.value = ''
  status.dataset.state = 'testing'
  status.textContent = '正在连接本机 MT5…'
  button.disabled = true
  try {
    const result = await chrome.runtime.sendMessage({ type: 'configure', token })
    status.dataset.state = result.ok ? 'connected' : result.code
    status.textContent = result.ok
      ? '已连接 MT5。返回分析页面点「同步 MT5 历史」。'
      : result.message || '连接失败。'
  } catch {
    status.dataset.state = 'FAILED'
    status.textContent = '扩展连接失败，请重试。'
  } finally {
    button.disabled = false
  }
})
