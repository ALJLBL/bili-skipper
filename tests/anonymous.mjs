// Real public page. Isolated anonymous profile; never use an actual API key here.
import { openExtension, config, url, status } from './browser.mjs'
const { ctx, worker } = await openExtension()
try {
  await worker.evaluate((s) => chrome.storage.local.set({ settings: s }), config)
  const p = await ctx.newPage()
  await p.goto(url, { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('.bpx-player-progress', { state: 'attached' })
  for (let i = 0; i < 30; i++) {
    await p.waitForTimeout(500)
    const value = await status(worker)
    if (!value.state.endsWith('…')) {
      console.log(
        '实际匿名页',
        value.state,
        await p.locator('.bpx-player-progress').count(),
        '条进度条',
      )
      if (!/登录|字幕|授权/.test(value.state)) process.exitCode = 1
      break
    }
    if (i === 29) throw Error('timeout')
  }
} finally {
  await ctx.close()
}
