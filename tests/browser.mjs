import { chromium } from 'playwright'
import path from 'node:path'
export async function openExtension() {
  const dir = path.resolve('dist')
  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    viewport: { width: 1280, height: 1020 },
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  })
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'))
  const base = new URL(worker.url()).href.replace(/background.js$/, '')
  const opts = ctx.pages().find((p) => p.url() === base + 'options.html') || (await ctx.newPage())
  await opts.goto(base + 'options.html')
  await opts.waitForSelector('#base')
  return { ctx, worker, base, opts }
}
export const url = 'https://www.bilibili.com/video/BV1WjmDznEj5/'
export function status(worker, tabUrl = url) {
  return worker.evaluate(async (u) => {
    const tab = (await chrome.tabs.query({ url: 'https://www.bilibili.com/*' })).find((t) =>
      t.url.includes(new URL(u).pathname.slice(0, -1)),
    )
    if (!tab)
      throw Error(
        'video missing ' + JSON.stringify((await chrome.tabs.query({})).map((t) => t.url)),
      )
    return chrome.tabs.sendMessage(tab.id, { type: 'status' })
  }, tabUrl)
}
export const config = {
  base: 'https://model.invalid/v1',
  key: 'fixture-not-a-key',
  model: 'mock',
  modes: { ad: 'ask', self: 'off', interaction: 'off', intro: 'off' },
  lead: 5,
  days: 30,
}
