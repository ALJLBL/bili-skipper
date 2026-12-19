import { clock, categories } from './core'
import type { Result } from './core'
const get = (id: string) => document.getElementById(id)!
const retry = get('retry') as HTMLButtonElement
get('settings').onclick = () => chrome.runtime.openOptionsPage()
let timer: number
async function update(force = false) {
  clearTimeout(timer)
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    const { state, result }: { state: string; result?: Result } = await chrome.tabs.sendMessage(
      tab.id!,
      { type: force ? 'retry' : 'status' },
    )
    get('status').textContent = state
    get('detail').textContent = result ? result.track + '　/　' + result.source : ''
    get('list').replaceChildren(
      ...(result?.segments || []).map((s) => {
        const item = document.createElement('div'),
          name = document.createElement('b'),
          time = document.createElement('span')
        item.className = 'item'
        name.textContent = s.ask ? '重叠片段' : categories[s.kind]
        time.textContent = clock(s.from) + ' – ' + clock(s.to)
        item.append(name, time)
        return item
      }),
    )
    retry.disabled = state.endsWith('…') || state.includes('先在设置') || state.includes('均已关闭')
    if (state.endsWith('…')) timer = window.setTimeout(() => update(), 600)
  } catch {
    get('status').textContent = '请打开 B 站视频页'
    get('detail').textContent = '如果刚安装或更新了扩展，请刷新视频页。'
    retry.disabled = true
  }
}
retry.onclick = () => void update(true)
void update()
