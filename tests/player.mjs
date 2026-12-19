// Real anonymous player with synthetic labels. Does not call a model or read login data.
import { openExtension, config, url, status } from './browser.mjs'
import assert from 'node:assert/strict'
const { ctx, worker } = await openExtension()
try {
  await worker.evaluate((settings) => {
    chrome.permissions.contains = async () => true
    globalThis.fetch = async (raw) => {
      const u = new URL(raw)
      if (u.hostname === 'model.invalid')
        return Response.json({
          choices: [{ message: { content: '{"segments":[{"kind":"ad","first":1,"last":1}]}' } }],
        })
      if (u.hostname === 'aisubtitle.hdslb.com')
        return Response.json({ body: [{ from: 140, to: 168, content: '模拟口播' }] })
      if (u.pathname.endsWith('/view'))
        return Response.json({
          code: 0,
          data: { pages: [{ cid: 44504190607, page: 1, duration: 416 }] },
        })
      return Response.json({
        code: 0,
        data: {
          subtitle: {
            subtitles: [{ lan: 'ai-zh', subtitle_url: 'https://aisubtitle.hdslb.com/mock' }],
          },
        },
      })
    }
    return chrome.storage.local.set({ settings })
  }, config)
  const p = await ctx.newPage()
  p.setDefaultTimeout(13000)
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await p.waitForSelector('#bs-regions i', { state: 'attached' })
  console.log('real page injected', (await status(worker)).state)
  await p.waitForFunction(
    () => document.querySelector('.bpx-player-video-area video')?.duration > 168,
  )
  const v = p.locator('.bpx-player-video-area video').first()
  const to = async (t) =>
    v.evaluate((v, t) => {
      v.pause()
      v.currentTime = t
    }, t)
  await to(134)
  await p.waitForFunction(() => {
    const v = document.querySelector('.bpx-player-video-area video')
    return !v.seeking && v.readyState >= 2
  })
  await p.waitForTimeout(400)
  await v.evaluate(async (v) => {
    window.timing = {}
    const watch = () => {
      const t = v.currentTime
      if (
        !window.timing.shown &&
        document.querySelector('#bs-notice')?.shadowRoot?.querySelector('button')
      )
        window.timing.shown = t
      if (t < 168) {
        window.timing.before = t
        requestAnimationFrame(watch)
      }
    }
    requestAnimationFrame(watch)
    v.playbackRate = 1
    await v.play()
  })
  const btn = p.locator('#bs-notice button.primary')
  await btn.waitFor()
  const metrics = await p.evaluate(() => {
    const bar = document.querySelector('.bpx-player-progress'),
      mark = document.querySelector('#bs-regions i')
    return {
      width: bar.clientWidth,
      green: mark.offsetWidth,
      top: getComputedStyle(mark).backgroundColor,
    }
  })
  console.log(metrics)
  assert.ok(Math.abs(metrics.width * (28 / 416) - metrics.green) < 2)
  await p.waitForFunction(
    () => document.querySelector('.bpx-player-video-area video').currentTime >= 137,
  )
  await btn.click({ timeout: 3000 })
  await p.locator('#bs-notice button').filter({ hasText: '取消预约' }).waitFor()
  await v.evaluate((v) => v.play())
  await p.waitForFunction(
    () => document.querySelector('.bpx-player-video-area video').currentTime >= 168,
  )
  const landed = await v.evaluate((v) => {
    v.pause()
    return v.currentTime
  })
  assert.ok(landed < 169)
  console.log('real player seek landed', landed)
  const timing = await p.evaluate(() => window.timing)
  console.log('foreground timing', timing)
  assert.ok(timing.shown >= 135 && timing.shown <= 135.5)
  assert.ok(Math.abs(timing.before - 140) < 0.5)
  await to(80)
  await p.waitForTimeout(450)
  await p
    .locator('.bpx-player-container')
    .first()
    .evaluate((el) => el.requestFullscreen())
  await to(136)
  await btn.waitFor()
  assert.equal(
    await p.evaluate(() =>
      document.fullscreenElement?.contains(document.querySelector('#bs-notice')),
    ),
    true,
  )
  console.log('PASS fullscreen and native controls')
} finally {
  await ctx.close()
}
