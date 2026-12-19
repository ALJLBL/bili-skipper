import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { openExtension, config, url, status } from './browser.mjs'
const { ctx, worker, opts, base } = await openExtension()
const errors = []
ctx.on('weberror', (e) => errors.push(e.error().message))
const p = await ctx.newPage()
p.setDefaultTimeout(4500)
const report = () => status(worker)
const configSet = (s) => worker.evaluate((settings) => chrome.storage.local.set({ settings }), s)
const choose = async (k, value) =>
  opts.locator('input[name="' + k + '"][value="' + value + '"]').check()
const count = () => worker.evaluate(() => globalThis.calls)
const button = (name) => p.getByRole('button', { name, exact: true })
async function until(match) {
  for (let i = 0; i < 70; i++) {
    const r = await report()
    if (match(r)) return r
    await p.waitForTimeout(100)
  }
  throw Error('unexpected: ' + JSON.stringify(await report()))
}
async function time(t) {
  await p.evaluate((t) => {
    const v = document.querySelector('video')
    v.pause()
    v.currentTime = t
  }, t)
  await p.waitForFunction(() => !document.querySelector('video').seeking)
}
async function play() {
  await p.evaluate(() => document.querySelector('video').play())
}
try {
  await mkdir('test-results', { recursive: true })
  // Only simulated responses and a disposable profile. No actual provider receives any input.
  await worker.evaluate(() => {
    chrome.permissions.contains = async () => true
    globalThis.calls = 0
    globalThis.mockStatus = 200
    globalThis.fetch = async (raw, init) => {
      const u = new URL(raw)
      const ok = (x) => Response.json(x)
      if (u.pathname === '/x/web-interface/view')
        return ok({
          code: 0,
          data: { pages: [1, 2, 3, 4, 5].map((page) => ({ page, cid: page, duration: 416 })) },
        })
      if (u.pathname.endsWith('/v2')) {
        const cid = u.searchParams.get('cid')
        const subtitles =
          cid === '2'
            ? []
            : [
                { lan: 'zh-CN', subtitle_url: '//i0.hdslb.com/manual' },
                { lan: 'ai-zh', subtitle_url: '//aisubtitle.hdslb.com/' + cid },
              ]
        return ok({ code: 0, data: { subtitle: { subtitles } } })
      }
      if (u.pathname === '/5')
        return ok({
          body: Array.from({ length: 416 }, (_, i) => ({
            from: i,
            to: i + 1,
            content: '测试片段 ' + i,
          })),
        })
      if (u.hostname.endsWith('.hdslb.com'))
        return ok({
          body:
            u.pathname === '/3'
              ? []
              : [
                  { from: 0, to: 10, content: '开场' },
                  { from: 140, to: 151, content: '品牌合作' },
                  { from: 151, to: 168, content: '优惠信息' },
                  { from: 168, to: 201, content: '正文' },
                ],
        })
      if (u.hostname !== 'model.invalid' || u.pathname !== '/v1/chat/completions')
        throw Error('unexpected URL')
      const payload = JSON.parse(init.body)
      if (payload.messages.length === 1) return ok({ choices: [{ message: { content: 'OK' } }] })
      globalThis.calls++
      if (globalThis.mockStatus !== 200) return new Response('', { status: globalThis.mockStatus })
      if (JSON.parse(payload.messages[1].content)[0][0] !== 1) {
        await new Promise((r) => setTimeout(r, 800))
        return ok({ choices: [{ message: { content: '{"segments":[]}' } }] })
      }
      return ok({
        choices: [
          {
            message: { content: JSON.stringify({ segments: [{ kind: 'ad', first: 2, last: 3 }] }) },
          },
        ],
      })
    }
  })
  await opts.evaluate(() => {
    chrome.permissions.request = async () => true
  })
  await opts.selectOption('#provider', 'qwen')
  await opts.selectOption('#region', 'ap-southeast-1')
  await opts.fill('#workspace', 'ws-sample')
  assert.equal(
    await opts.inputValue('#base'),
    'https://ws-sample.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',
  )
  await opts.selectOption('#provider', 'custom')
  await opts.fill('#base', config.base)
  await opts.fill('#model', config.model)
  await opts.fill('#key', config.key)
  await opts.click('#test')
  await opts.waitForFunction(
    () => document.querySelector('output').textContent.includes('连接成功'),
    null,
    { timeout: 3500 },
  )
  for (const [k, v] of Object.entries(config.modes)) await choose(k, v)
  await opts.click('#save')
  await opts.waitForFunction(
    () => document.querySelector('output').textContent.includes('已保存'),
    null,
    { timeout: 3000 },
  )
  await opts.setViewportSize({width:1280,height:1480})
  await opts.screenshot({ path: 'test-results/options.png', fullPage: true })
  await opts.fill('#base', 'https://different.invalid')
  assert.equal(await opts.inputValue('#key'), '')
  console.log('PASS setup, test, save, host change clears key')
  await p.route('https://www.bilibili.com/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><style>
  body{margin:0;background:#112331;font:20px system-ui;color:#fff} .bpx-player-container,.bpx-player-video-area{width:960px;height:540px;position:relative}
  .bpx-player-video-area{background:linear-gradient(130deg,#314458,#142635)}
  .bpx-player-progress{background:#667887;position:absolute;bottom:30px;height:5px;left:20px;right:20px}
  video{width:100%;height:100%} </style><div class="bpx-player-container"><div class="bpx-player-video-area"><video muted></video><div class="bpx-player-progress"></div></div></div>`,
    }),
  )
  await p.goto(url)
  // An in-memory silent 416 s WAV gives the real HTML media element a seekable timeline.
  await p.evaluate(async () => {
    const n = 416 * 8000,
      buf = new Uint8Array(44 + n),
      d = new DataView(buf.buffer)
    const str = (i, s) => buf.set(new TextEncoder().encode(s), i)
    const int = (i, x) => d.setUint32(i, x, true)
    str(0, 'RIFF')
    int(4, n + 36)
    str(8, 'WAVEfmt ')
    int(16, 16)
    int(20, 65537)
    int(24, 8000)
    int(28, 8000)
    int(32, 524289)
    str(36, 'data')
    int(40, n)
    buf.fill(128, 44)
    const v = document.querySelector('video')
    await new Promise((resolve) => {
      v.onloadedmetadata = resolve
      v.src = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))
    })
  })
  const r = await until((x) => x.result?.segments.length)
  assert.equal(r.result.track, 'AI 中文字幕')
  assert.equal(await count(), 1)
  const region = p.locator('#bs-regions i')
  await region.waitFor()
  const bounds = await region.boundingBox()
  assert.ok(Math.abs(bounds.width - (920 * 28) / 416) < 1)
  assert.ok(Math.abs(bounds.x - 20 - (920 * 140) / 416) < 1)
  await time(135)
  await button('到点跳过').waitFor()
  await p.screenshot({
    path: 'test-results/player.png',
    clip: { x: 0, y: 0, width: 960, height: 540 },
  })
  await time(137)
  await button('到点跳过').click()
  await button('取消预约').waitFor()
  await p.waitForTimeout(500)
  assert.equal(await p.locator('video').evaluate((v) => v.currentTime), 137)
  await p.evaluate(() => (document.querySelector('video').playbackRate = 2))
  await play()
  await p.waitForFunction(() => document.querySelector('video').currentTime >= 168)
  await time(151)
  await button('跳过剩余').waitFor()
  await button('继续观看').click()
  await time(100)
  const auto = { ...config, modes: { ...config.modes, ad: 'auto' } }
  await configSet(auto)
  await until((x) => x.result?.modes.ad === 'auto')
  assert.equal(await count(), 1)
  await time(139)
  await button('本次不跳过').click()
  await play()
  await p.waitForTimeout(900)
  const after = await p.locator('video').evaluate((v) => v.currentTime)
  assert.ok(after > 140 && after < 150)
  await time(100)
  await p.waitForTimeout(400)
  await time(139)
  await button('本次不跳过').waitFor()
  await play()
  await p.waitForFunction(() => document.querySelector('video').currentTime >= 168)
  console.log('PASS green range, reservation, pause, 2x, replay, cache, cancel and auto skip')
  await p.evaluate(() => history.pushState({}, '', '?p=2'))
  await until((x) => x.state.includes('没有可用'))
  assert.equal(await region.count(), 0)
  await p.evaluate(() => history.pushState({}, '', '?p=3'))
  await until((x) => x.result?.track === '中文字幕')
  assert.equal(await count(), 2)
  await worker.evaluate(() => (globalThis.mockStatus = 429))
  await p.evaluate(() => history.pushState({}, '', '?p=4'))
  await until((x) => x.state.includes('429'))
  assert.equal(await region.count(), 0)
  await worker.evaluate(() => (globalThis.mockStatus = 200))
  await configSet({ ...auto, model: 'another' })
  await until((x) => x.result?.source === '实时分析')
  assert.equal(await count(), 4)
  const stored = await worker.evaluate(() => chrome.storage.local.get(null))
  assert.ok(!JSON.stringify(stored).includes('优惠信息'))
  console.log(
    'PASS SPA navigation, no track, manual fallback, throttling, model change, no persisted transcript',
  )
  await p.evaluate(() => history.pushState({}, '', '?p=5'))
  const partial = await until((x) => x.state.includes('分段分析'))
  assert.equal(partial.result.segments[0].from, 1)
  await until((x) => x.result?.source === '实时分析')
  assert.equal(await count(), 6)
  console.log('PASS incremental results for long subtitles')
  await worker.evaluate(() => {
    globalThis.mockStatus = 401
  })
  await configSet({ ...auto, model: 'denied' })
  await until((x) => x.state.includes('401'))
  assert.equal(await region.count(), 0)
  await worker.evaluate(() => {
    chrome.permissions.contains = async () => false
  })
  await configSet({ ...auto, model: 'revoked' })
  await until((x) => x.state.includes('尚未授权'))
  await configSet({ ...auto, modes: { ...auto.modes, ad: 'off' } })
  await until((x) => x.state.includes('均已关闭'))
  assert.equal(await count(), 7)
  console.log('PASS invalid key, missing site permission, disabled categories')
  const popup = await ctx.newPage()
  await popup.goto(base + 'popup.html')
  assert.equal(await popup.locator('#settings').count(), 1)
  await popup.close()
  opts.on('dialog', (dialog) => dialog.accept())
  await opts.click('#forget')
  await until((x) => x.state.includes('先在设置'))
  assert.equal(
    await worker.evaluate(async () => (await chrome.storage.local.get('settings')).settings.key),
    '',
  )
  assert.deepEqual(errors, [])
  console.log('PASS popup loads, delete key, no uncaught page errors')
} finally {
  await ctx.close()
}
