import { action, categories, clock, identity } from './core'
import type { Choice, Result, Segment } from './core'
import styles from './notice.css'

let tag = '',
  turn = 0,
  state = '正在读取字幕…',
  result: Result | undefined
let video: HTMLVideoElement | null = null
let choices = new Map<Segment, Choice>()
let display = '',
  drawn = ''
let lastURL = ''
const mount = document.createElement('div')
mount.id = 'bs-notice'
const root = mount.attachShadow({ mode: 'open' })
const sheet = document.createElement('style')
sheet.textContent = styles
const box = document.createElement('section')
box.setAttribute('role', 'status')
root.append(sheet, box)
const line = document.createElement('div')
line.id = 'bs-regions'
line.style.cssText =
  'position:absolute;inset:0;z-index:9;pointer-events:none;overflow:hidden;border-radius:3px'
line.setAttribute('aria-hidden', 'true')
function hide() {
  if (display) {
    display = ''
    box.replaceChildren()
  }
}
function reset() {
  hide()
  choices.clear()
  mount.remove()
  line.remove()
  drawn = ''
  result = undefined
}
function detach() {
  video?.removeEventListener('seeking', seek)
  video?.removeEventListener('timeupdate', tick)
  video = null
}
function seek() {
  if (!video) return
  const t = video.currentTime
  for (const s of result?.segments || []) {
    // An explicit seek into a green part always allows a replay.
    if (t >= s.from && t < s.to) choices.set(s, 'manual')
    else if (t < s.from - (result?.lead || 0)) choices.delete(s)
  }
  hide()
}
function attach() {
  const v = document.querySelector<HTMLVideoElement>(
    '.bpx-player-video-wrap video, .bpx-player-video-area video, #bilibili-player video, .bilibili-player-video video',
  )
  if (video !== v) {
    detach()
    video = v
    v?.addEventListener('seeking', seek)
    v?.addEventListener('timeupdate', tick)
    hide()
  }
  if (!v || !result?.segments.length) {
    line.remove()
    mount.remove()
    return
  }
  const player =
    v.closest('.bpx-player-container,.bilibili-player-video,#bilibili-player') || v.parentElement!
  const area = player.querySelector('.bpx-player-video-area') || player
  if (mount.parentElement !== area) area.append(mount)
  const bar = player.querySelector<HTMLElement>(
    '.bpx-player-progress, .bilibili-player-video-progress-slider, .bpx-player-progress-wrap',
  )
  if (!bar) return
  if (line.parentElement !== bar) {
    if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative'
    bar.append(line)
  }
  const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : result.duration
  if (drawn !== String(duration)) {
    drawn = String(duration)
    line.replaceChildren(
      ...result.segments.map((s) => {
        const span = document.createElement('i')
        span.style.cssText =
          'position:absolute;top:0;bottom:0;min-width:2px;background:#24d884;box-shadow:inset 0 0 0 1px #00784455;left:' +
          (100 * s.from) / duration +
          '%;width:' +
          (100 * (s.to - s.from)) / duration +
          '%'
        return span
      }),
    )
  }
}
function show(data: Result, partial = false) {
  const previous = choices
  choices = new Map()
  const byStart = new Map(result?.segments.map((s) => [s.from, s]))
  result = data
  drawn = ''
  state = partial
    ? '正在分段分析…'
    : result.segments.length
      ? '识别到 ' + result.segments.length + ' 个片段'
      : '未发现所选片段'
  hide()
  attach()
  const t = video?.currentTime ?? 0
  for (const s of result.segments) {
    const old = byStart.get(s.from)
    if (old && old.to === s.to && old.kind === s.kind) choices.set(s, previous.get(old))
    else if (t >= s.from && t < s.to) choices.set(s, 'manual')
  }
  tick()
}
async function load(force = false) {
  const key = ++turn
  reset()
  state = '正在读取字幕并分析…'
  try {
    const reply = await chrome.runtime.sendMessage({
      type: 'analyze',
      href: location.href,
      force,
      key,
    })
    if (key !== turn || identity(location.href)?.tag !== tag) return
    if (reply?.error) {
      state = reply.error
      return
    }
    show(reply.data)
  } catch {
    if (key === turn) state = '分析中断，请重新分析'
  }
}
function jump(s: Segment) {
  if (!video || !result || video.currentTime < s.from || video.currentTime >= s.to) return
  choices.set(s, 'watch')
  hide()
  video.currentTime = Math.min(s.to, video.duration || result.duration)
}
function tick() {
  if (!video || !result || !video.isConnected || video.seeking || !result.segments.length) return
  if (lastURL !== location.href) {
    check()
    return
  }
  const t = video.currentTime
  const s = result.segments.find((x) => t >= x.from - result!.lead && t < x.to)
  if (!s) return hide()
  const kind = action(s, t, result.lead, result.modes[s.kind], choices.get(s))
  if (kind === 'none') return hide()
  if (kind === 'jump') return jump(s)
  const left = Math.ceil(s.from - t)
  const token = [s.from, kind].join('/')
  const title =
    kind === 'reserved'
      ? '已预约跳过'
      : kind === 'auto'
        ? '将自动跳过'
        : kind === 'inside'
          ? '当前片段'
          : '即将进入'
  const note = kind === 'inside' ? '剩余 ' + Math.ceil(s.to - t) + ' 秒' : left + ' 秒后开始'
  if (token === display) {
    const el = box.querySelector('small')!
    if (el.textContent !== note) el.textContent = note
    return
  }
  display = token
  const label = document.createElement('strong'),
    detail = document.createElement('div'),
    counter = document.createElement('small')
  label.textContent = title + ' · ' + (s.ask ? '重叠片段' : categories[s.kind])
  detail.textContent = clock(s.from) + ' – ' + clock(s.to) + '　'
  counter.textContent = note
  detail.append(counter)
  const row = document.createElement('footer')
  function button(caption: string, primary: boolean, callback: () => void) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = caption
    if (primary) b.className = 'primary'
    b.onclick = (e) => {
      e.stopPropagation()
      callback()
      tick()
    }
    row.append(b)
  }
  button(
    kind === 'reserved' ? '取消预约' : kind === 'auto' ? '本次不跳过' : '继续观看',
    false,
    () => choices.set(s, 'watch'),
  )
  if (kind === 'ask' || kind === 'inside')
    button(kind === 'ask' ? '到点跳过' : '跳过剩余', true, () => {
      if (!video) return
      if (video.currentTime < s.from) choices.set(s, 'skip')
      else jump(s)
    })
  box.replaceChildren(label, detail, row)
}
for (const name of ['click', 'dblclick', 'keydown', 'keyup', 'pointerdown', 'mousedown'])
  mount.addEventListener(name, (e) => e.stopPropagation())
function check() {
  if (!chrome.runtime?.id) {
    reset()
    detach()
    clearInterval(watcher)
    return
  }
  lastURL = location.href
  const next = identity(lastURL)?.tag || ''
  if (next !== tag) {
    tag = next
    detach()
    if (next) void load()
    else {
      turn++
      reset()
    }
  }
  if (tag) {
    attach()
    tick()
  }
}
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === 'partial' && msg.key === turn && identity(location.href)?.tag === tag)
    show(msg.data, true)
  if (msg.type === 'refresh' || msg.type === 'retry') void load(msg.type === 'retry')
  if (msg.type === 'status' || msg.type === 'retry') reply({ state, result })
})
const watcher = setInterval(check, 350)
check()
function frame() {
  if (!chrome.runtime?.id) return
  if (result?.segments.length && video && !video.paused) {
    tick()
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
