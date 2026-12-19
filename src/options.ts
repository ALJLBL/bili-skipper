import { categories, checkSettings, endpoint, kinds } from './core'
import type { Mode, Modes, Settings } from './core'
const field = (id: string) => document.getElementById(id) as HTMLInputElement
const form = document.querySelector('form')!
const key = field('key'),
  base = field('base'),
  info = field('info'),
  model = field('model'),
  provider = field('provider')
const defaults: Record<string, string[]> = {
  deepseek: ['https://api.deepseek.com', 'deepseek-flash'],
  qwen: ['https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen-plus'],
  custom: ['', ''],
}
const examples = {
  ad: '品牌赞助、口播、优惠码',
  self: '自营商品、课程、直播带货',
  interaction: '点赞、投币、收藏、关注',
  intro: '有字幕的固定开场与结束语',
}
function status(text: string, error = false) {
  info.textContent = text
  info.className = error ? 'bad' : ''
}
for (const k of kinds) {
  const mode = document.createElement('div')
  mode.className = 'mode'
  const label = document.createElement('b'),
    sub = document.createElement('small')
  label.textContent = categories[k]
  sub.textContent = examples[k]
  label.append(sub)
  const group = document.createElement('div')
  group.className = 'switch'
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', categories[k])
  for (const [value, title] of [
    ['off', '不识别'],
    ['ask', '弹窗询问'],
    ['auto', '自动跳过'],
  ]) {
    const input = document.createElement('input'),
      choice = document.createElement('label'),
      span = document.createElement('span')
    input.type = 'radio'
    input.name = k
    input.required = true
    input.value = value
    choice.className = 'choice'
    span.textContent = title
    choice.append(input, span)
    group.append(choice)
  }
  mode.append(label, group)
  field('modes').append(mode)
}
let bound = ''
function origin() {
  try {
    return new URL(endpoint(base.value).base).origin
  } catch {
    return ''
  }
}
function change() {
  const host = origin()
  if (bound && bound !== host && key.value) {
    key.value = ''
    status('接口主机已更改，请重新输入该服务的密钥。')
  }
  bound = host
  field('domain').textContent = host ? '接收字幕的服务　' + host : '填写 HTTPS 接口地址'
}
function preset() {
  const d = defaults[provider.value]
  base.value = d[0]
  model.value = d[1]
  field('aliyun').hidden = provider.value !== 'qwen'
  if (provider.value === 'qwen') updateQwen()
  else change()
}
const region = field('region'),
  workspace = field('workspace')
function updateQwen() {
  const id = workspace.value.trim().toLowerCase()
  const legacy: Record<string, string> = {
    'cn-beijing': 'dashscope',
    'ap-southeast-1': 'dashscope-intl',
  }
  const host = id
    ? /^[a-z0-9-]+$/.test(id)
      ? id + '.' + region.value + '.maas'
      : ''
    : legacy[region.value]
  base.value = host ? 'https://' + host + '.aliyuncs.com/compatible-mode/v1' : ''
  change()
  if (!host) field('domain').textContent = '请填写有效的业务空间 ID 或手动输入完整地址。'
}
region.onchange = workspace.oninput = updateQwen
base.oninput = change
provider.onchange = preset
field('reveal').onclick = () => {
  key.type = key.type === 'password' ? 'text' : 'password'
  field('reveal').textContent = key.type === 'password' ? '显示' : '隐藏'
}
function settings(test: boolean) {
  const data = new FormData(form)
  const modes = {} as Modes
  for (const k of kinds) modes[k] = (data.get(k) || (test ? 'off' : '')) as Mode
  return checkSettings({
    model: model.value.trim(),
    key: key.value.trim(),
    base: base.value,
    modes,
    lead: field('lead').valueAsNumber,
    days: field('days').valueAsNumber,
  })
}
async function send(type: string, config?: Settings) {
  const r = await chrome.runtime.sendMessage({ type, settings: config })
  if (!r || r.error) throw Error(r?.error || '扩展未响应，请重试')
}
async function run(type: string) {
  const test = type === 'test'
  try {
    if (type === 'clear' || type === 'delete') {
      if (
        !confirm(
          type === 'clear' ? '清除所有视频的本机分析缓存？' : '删除本机 API 密钥并停止自动分析？',
        )
      )
        return
      await send(type)
      if (type === 'delete') {
        key.value = ''
        status('密钥已删除，自动分析已停止。')
      } else status('已清除缓存。')
      return
    }
    const config = settings(test)
    const allowed = await chrome.permissions.request({
      origins: [endpoint(config.base).permission],
    })
    if (!allowed) throw Error('未授权模型域名，未发送请求。')
    status(test ? '正在测试连接…' : '正在保存…')
    field('test').disabled = field('save').disabled = true
    await send(type, config)
    status(test ? '连接成功，请保存设置。' : '已保存，打开的视频页将自动更新。')
  } catch (e) {
    status(e instanceof Error ? e.message : '操作失败', true)
  } finally {
    field('test').disabled = field('save').disabled = false
  }
}
form.onsubmit = (e) => {
  e.preventDefault()
  void run('save')
}
field('test').onclick = () => void run('test')
field('clear').onclick = () => void run('clear')
field('forget').onclick = () => void run('delete')
form.oninput = () => status('有未保存的更改')
chrome.storage.local.get('settings').then((data) => {
  const s = data.settings as Settings
  if (!s) {
    preset()
    return
  }
  provider.value = Object.keys(defaults).find((k) => defaults[k][0] === s.base) || 'custom'
  const address = new URL(s.base).hostname
  const scoped = address.match(/^([a-z0-9-]+)\.([a-z0-9-]+)\.maas\.aliyuncs\.com$/)
  if (scoped || address === 'dashscope-intl.aliyuncs.com') {
    provider.value = 'qwen'
    workspace.value = scoped?.[1] || ''
    region.value = scoped?.[2] || 'ap-southeast-1'
  }
  field('aliyun').hidden = provider.value !== 'qwen'
  model.value = s.model
  base.value = s.base
  key.value = s.key
  change()
  field('lead').value = String(s.lead)
  field('days').value = String(s.days)
  for (const k of kinds) {
    const el = form.querySelector<HTMLInputElement>(
      'input[name="' + k + '"][value="' + s.modes[k] + '"]',
    )
    if (el) el.checked = true
  }
  status(s.key ? '设置已保存' : '请输入密钥后保存。')
})
