import test from 'node:test'
import assert from 'node:assert/strict'
import {
  action,
  identity,
  rank,
  normalize,
  decode,
  merge,
  endpoint,
  fresh,
  chunks,
  messages,
  active,
} from '../src/core.ts'

const s = { from: 140, to: 168, kind: 'ad' }
const rows = normalize(
  [
    { from: 150, to: 168, content: '推广结束' },
    { from: 140, to: 150, content: '品牌合作' },
    null,
    { from: 1, to: 0, content: 'bad' },
  ],
  416,
)
test('video identity ignores tracking and handles localized pages and P', () => {
  assert.equal(
    identity('https://www.bilibili.com/ja/video/BV1WjmDznEj5/?p=3&share=abc').tag,
    'BV1WjmDznEj5-3',
  )
  assert.equal(identity('https://www.bilibili.com/video/av123').tag, 'av123-1')
  assert.equal(identity('https://www.bilibili.com/video/../'), null)
})
test('Chinese AI, manual and unavailable subtitles', () => {
  assert.ok(rank({ lan: 'ai-zh' }) < rank({ lan: 'zh-Hans' }))
  assert.equal(rank({ lan: 'en-US' }), 99)
  assert.equal(rank({ lan: 'ai-ja' }), 99)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].from, 140)
})
test('model output uses cue IDs, not generated times', () => {
  const good = JSON.stringify({ segments: [{ kind: 'ad', first: 1, last: 2 }] })
  assert.deepEqual(decode(good, rows, ['ad']), [s])
  assert.deepEqual(decode('{"segments":[]}', rows, ['ad']), [])
  assert.throws(() => decode(good, rows, ['self']))
  for (const bad of [
    'not JSON',
    '{}',
    '{"segments":[null]}',
    good.replace('"last":2', '"last":55'),
    good.replace('"first":1', '"first":3'),
  ])
    assert.throws(() => decode(bad, rows, ['ad']))
})
test('no fixture answers in classification prompt; selected modes only', () => {
  const enabled = active({ modes: { ad: 'ask', self: 'auto', intro: 'off', interaction: 'off' } })
  assert.deepEqual(enabled, ['ad', 'self'])
  const m = messages(rows, enabled)
  assert.doesNotMatch(m[0].content, /140|168|interaction|intro/)
  assert.equal(JSON.parse(m[1].content)[0][0], 1)
})
test('batch coverage and overlap, merge and conservative conflict', () => {
  const cues = Array.from({ length: 1500 }, (_, id) => ({ id, text: '字'.repeat(30) }))
  const batches = chunks(cues)
  assert.ok(batches.length > 1)
  assert.ok(batches[0].at(-1).id >= batches[1][0].id)
  assert.equal(new Set(batches.flat()).size, 1500)
  assert.deepEqual(merge([s, s]), [s])
  assert.equal(merge([s, { ...s, kind: 'self' }])[0].ask, true)
})
test('prompt at 135, reserve at 137, skip only from 140, expire at 168', () => {
  const f = (t, c) => action(s, t, 5, 'ask', c)
  assert.equal(f(134.99), 'none')
  assert.equal(f(135), 'ask')
  assert.equal(f(137, 'skip'), 'reserved')
  assert.equal(f(139.99, 'skip'), 'reserved')
  assert.equal(f(140, 'skip'), 'jump')
  assert.equal(f(140), 'inside')
  assert.equal(f(168, 'skip'), 'none')
})
test('automatic mode, disabled type, replays, custom lead and cancellation', () => {
  assert.equal(action(s, 130, 10, 'auto'), 'auto')
  assert.equal(action(s, 140, 0, 'auto'), 'jump')
  assert.equal(action(s, 151, 5, 'auto', 'manual'), 'inside')
  assert.equal(action(s, 151, 5, 'auto', 'watch'), 'none')
  assert.equal(action(s, 151, 5, 'off'), 'none')
  assert.equal(action({ ...s, ask: true }, 140, 5, 'auto'), 'inside')
})
test('cache expiration exact boundary', () => {
  assert.equal(fresh(100, 30, 30 * 86400000 + 99), true)
  assert.equal(fresh(100, 30, 30 * 86400000 + 100), false)
  assert.equal(fresh(100, 1, 86400100), false)
})
test('HTTPS endpoint canonicalization, invalid hosts and accidental credentials', () => {
  assert.deepEqual(endpoint('https://test.example/v1/chat/completions/'), {
    base: 'https://test.example/v1',
    permission: 'https://test.example/*',
  })
  for (const u of [
    'file:///test',
    'http://bad',
    'https://key@example.com',
    'https://example.com/?key=secret',
    '',
  ])
    assert.throws(() => endpoint(u))
})
