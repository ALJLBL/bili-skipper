import {
  active,
  checkSettings,
  chunks,
  decode,
  endpoint,
  fresh,
  identity,
  merge,
  messages,
  normalize,
  rank,
} from './core'
import type { Settings, Segment, Result } from './core'

const local = chrome.storage.local
const ready = local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
type Subscriber = (data: Result) => Promise<void>
type Job = { work: Promise<Segment[]>; listeners: Set<Subscriber> }
const pending = new Map<string, Job>()
let generation = 0
const api = 'https://api.bilibili.com'
const prefix = 'result:'
const notify = async () => {
  const tabs = await chrome.tabs.query({
    url: ['https://www.bilibili.com/video/*', 'https://www.bilibili.com/*/video/*'],
  })
  await Promise.all(
    tabs.map((t) =>
      t.id ? chrome.tabs.sendMessage(t.id, { type: 'refresh' }).catch(() => {}) : null,
    ),
  )
}
chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') chrome.runtime.openOptionsPage()
})
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) {
    generation++
    pending.clear()
    void notify()
  }
})
async function request(url: string, options: RequestInit = {}, model = false) {
  const timeout = AbortSignal.timeout(model ? 27500 : 12000)
  const label = model ? '模型服务' : 'B 站'
  try {
    const r = await fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      ...options,
      signal: timeout,
    })
    if (!r.ok) {
      const reason = model
        ? (
            {
              401: '请检查 API 密钥',
              403: '访问被拒绝',
              429: '请求受限，请稍后重试',
              404: '请检查地址和模型名称',
              402: '请检查账户余额',
            } as Record<number, string>
          )[r.status]
        : ''
      throw Error(label + '请求失败 (' + r.status + ') ' + (reason || ''))
    }
    return await r.json()
  } catch (e) {
    if (timeout.aborted) throw Error(label + '请求超时，请稍后重试')
    if (e instanceof Error && e.message.startsWith(label + '请求失败')) throw e
    throw Error(label + '连接失败或响应无效，请检查网络和权限')
  }
}
async function bili(path: string) {
  const r = await request(api + path, { credentials: 'include' })
  if (r.code !== 0 || !r.data)
    throw Error(
      r.code === -101 ? '需要登录 B 站才能读取字幕' : 'B 站接口暂不可用（' + Number(r.code) + '）',
    )
  return r.data
}
async function subtitles(id: string, page: number) {
  const q = id.startsWith('av') ? 'aid=' + id.slice(2) : 'bvid=' + id
  const data = await bili('/x/web-interface/view?' + q)
  const part = data.pages?.find((p: any) => p.page === page)
  if (!part?.cid) throw Error('找不到当前分 P，请刷新页面')
  const duration = Number(part.duration || data.duration)
  if (!Number.isFinite(duration) || duration <= 0) throw Error('无法获取视频时长')
  const query = '?' + q + '&cid=' + Number(part.cid)
  const info = await bili('/x/player/wbi/v2' + query).catch(() => bili('/x/player/v2' + query))
  const tracks = [
    ...(info.subtitle?.subtitles || []),
    ...(page === 1 ? data.subtitle?.list || [] : []),
  ]
    .filter((t) => rank(t) < 99 && t.subtitle_url)
    .sort((a, b) => rank(a) - rank(b))
  const attempted = new Set<string>()
  for (const track of tracks) {
    try {
      const u = new URL(track.subtitle_url, 'https://www.bilibili.com/')
      if (
        !/\.(hdslb|bilibili)\.com$/.test(u.hostname) ||
        u.port ||
        u.username ||
        u.password ||
        attempted.has(u.href)
      )
        continue
      u.protocol = 'https:'
      attempted.add(u.href)
      const rows = normalize((await request(u.href)).body, duration)
      if (rows.length)
        return {
          rows,
          track: rank(track) < 2 ? 'AI 中文字幕' : '中文字幕',
          cid: part.cid,
          duration,
        }
    } catch {
      /* A broken AI track may still have a usable manual alternative. */
    }
  }
  if (info.need_login_subtitle) throw Error('需要登录 B 站才能读取字幕，登录后请重试')
  throw Error(tracks.length ? '中文字幕读取失败或为空，请重试' : '没有可用的中文字幕')
}
async function complete(s: Settings, input: { role: string; content: string }[], test = false) {
  const { permission, base } = endpoint(s.base)
  if (!(await chrome.permissions.contains({ origins: [permission] })))
    throw Error('尚未授权模型域名，请重新保存设置')
  const preset =
    base === 'https://api.deepseek.com' && s.model === 'deepseek-flash'
      ? { thinking: { type: 'disabled' } }
      : base === 'https://dashscope.aliyuncs.com/compatible-mode/v1' && s.model === 'qwen-plus'
        ? { enable_thinking: false }
        : {}
  const r = await request(
    base + '/chat/completions',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + s.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: s.model,
        messages: input,
        stream: false,
        ...preset,
        ...(test ? { max_tokens: 128 } : {}),
      }),
    },
    true,
  )
  const answer = r?.choices?.[0]?.message?.content
  if (typeof answer !== 'string' || !answer.trim() || r.choices[0].finish_reason === 'length')
    throw Error('模型未返回完整文本，请检查模型或更换非推理模型')
  return answer
}
async function digest(value: unknown) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(raw), (n) => n.toString(16).padStart(2, '0')).join('')
}
async function purge(days = 0) {
  const all = (await local.get(null)) as Record<string, { at: number }>
  const keys = Object.keys(all)
    .filter((k) => k.startsWith(prefix))
    .sort((a, b) => all[b].at - all[a].at)
  await local.remove(keys.filter((k, i) => !fresh(all[k].at, days) || i >= 300))
}
async function analyze(href: string, force: boolean, progress: Subscriber): Promise<Result> {
  const video = identity(href)
  if (!video) throw Error('请打开 B 站普通视频页')
  const version = generation
  const { settings } = await local.get('settings')
  if (!(settings as Settings)?.key) throw Error('请先在设置中配置模型和识别范围')
  const config = checkSettings(settings as Settings)
  const enabled = active(config)
  if (!enabled.length) throw Error('所有类型均已关闭')
  const { rows, track, cid, duration } = await subtitles(video.id, video.page)
  const { modes, lead, days } = config
  const key = prefix + (await digest([1, video.tag, cid, rows, config.base, config.model, enabled]))
  const previous = (await local.get(key))[key] as { at: number; segments: Segment[] } | undefined
  if (version !== generation) throw Error('设置已更改，请重试')
  if (!force && previous && fresh(previous.at, days))
    return { modes, lead, track, duration, segments: previous.segments, source: '本机缓存' }
  let job = pending.get(key)
  if (!job) {
    const listeners = new Set<Subscriber>()
    const work = (async () => {
      const parts: Segment[] = []
      const batches = chunks(rows)
      for (const [i, batch] of batches.entries()) {
        if (version !== generation) throw Error('配置已更新，请重试')
        const raw = await complete(config, messages(batch, enabled))
        parts.push(...decode(raw, batch, enabled))
        const next = batches[i + 1]
        if (next && version === generation) {
          // Hold back boundary segments until both overlapping windows are known.
          const stable = merge(parts).filter((s) => s.to < next[0].from)
          const data = {
            modes,
            lead,
            track,
            duration,
            segments: stable,
            source: '分段分析 ' + (i + 1) + '/' + batches.length,
          }
          await Promise.allSettled([...listeners].map((fn) => fn(data)))
        }
      }
      const segments = merge(parts)
      if (version === generation) {
        try {
          await local.set({ [key]: { at: Date.now(), segments } })
          await purge(days)
        } catch {
          /* Keep playback working when cache quota is exhausted. */
        }
      }
      return segments
    })()
    job = { work, listeners }
    pending.set(key, job)
    const done = () => {
      if (pending.get(key) === job) pending.delete(key)
    }
    void work.then(done, done)
  }
  job.listeners.add(progress)
  return { modes, lead, track, duration, segments: await job.work, source: '实时分析' }
}
async function dispatch(msg: any, who: chrome.runtime.MessageSender) {
  await ready
  if (who.id !== chrome.runtime.id) throw Error('来源无效')
  if (
    msg.type === 'analyze' &&
    who.tab &&
    who.frameId === 0 &&
    who.url?.startsWith('https://www.bilibili.com/')
  ) {
    // Chrome's sender URL can predate an in-page navigation.
    if (typeof msg.href !== 'string' || !msg.href.startsWith('https://www.bilibili.com/'))
      throw Error('视频地址无效')
    return analyze(msg.href, !!msg.force, async (data) => {
      await chrome.tabs.sendMessage(
        who.tab!.id!,
        { type: 'partial', key: msg.key, data },
        { documentId: who.documentId },
      )
    })
  }
  if (who.url !== chrome.runtime.getURL('options.html')) throw Error('仅允许在设置页操作')
  switch (msg.type) {
    case 'test':
      return complete(
        checkSettings(msg.settings),
        [{ role: 'user', content: 'Reply with OK only.' }],
        true,
      ).then(() => true)
    case 'clear':
      generation++
      pending.clear()
      await purge()
      return true
    case 'delete': {
      const old = (await local.get('settings')).settings as Settings | undefined
      if (old) await local.set({ settings: { ...old, key: '' } })
      return true
    }
    case 'save': {
      const s = checkSettings(msg.settings)
      if (!(await chrome.permissions.contains({ origins: [endpoint(s.base).permission] })))
        throw Error('请授权该模型域名')
      await local.set({ settings: s })
      await purge(s.days)
      return true
    }
    default:
      throw Error('未知设置操作')
  }
}
chrome.runtime.onMessage.addListener((msg, who, reply) => {
  dispatch(msg, who).then(
    (data) => reply({ data }),
    (err) => reply({ error: err instanceof Error ? err.message : '请求失败' }),
  )
  return true
})
