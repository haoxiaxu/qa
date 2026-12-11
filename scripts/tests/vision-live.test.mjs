/**
 * 第四阶段遗留：实时 Vision 接入验收。
 *
 * 证明四件事：开关默认关、能力/密钥不满足不发起调用、有视觉模型时真的发起带图片的
 * chat/completions 请求、失败退化为 unresolved 且审计不含任何凭据。
 * 全部用注入的 fetch 替身，不触网、不需要密钥。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { visionSettings, liveVisionDecision, createVisionAnalyze } from '../workflow/evidence/vision-client.mjs'
import { buildEvidence } from '../workflow/evidence/extractor.mjs'
import { directEvidenceExtraction } from '../workflow/engine.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'vision-'))

const analysis = { ocrText: ['技术合作', '服务合作'], visualDescription: '两个单选项',
  elements: [{ kind: 'option', text: '技术合作' }], relationships: [] }

function responseOf(payload) {
  return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }) }
}
function failingResponse(status, body) {
  return { ok: false, status, text: async () => body }
}

const document = () => ({
  images: [{ name: 'a.png', relationId: 'rId1', path: 'images/a.png' }],
  blocks: [
    { id: 'B0001', text: '弹窗如上图', imageRefs: [{ relationId: 'rId1', name: 'a.png', target: 'media/a.png' }] }
  ]
})

test('V1 实时 Vision 默认关闭，录制态仍是唯一默认路径', () => {
  const settings = visionSettings({ DEEPSEEK_BASE_URL: 'https://api.example.com', QA_VISION_MODEL: 'gpt-4o',
    QA_VISION_API_KEY: 'secret' })
  assert.equal(settings.enabled, false)
  assert.equal(liveVisionDecision(settings).live, false)
  assert.match(liveVisionDecision(settings).reason, /未开启/)
})

test('V2 缺少模型/密钥/能力时不发起调用，且给出准确原因', () => {
  const on = { QA_VISION_LIVE: '1', DEEPSEEK_BASE_URL: 'https://api.example.com', QA_VISION_API_KEY: 'secret' }
  assert.match(liveVisionDecision(visionSettings(on)).reason, /QA_VISION_MODEL/)
  const noKey = { ...on, QA_VISION_MODEL: 'gpt-4o', QA_VISION_API_KEY: '', DEEPSEEK_API_KEY: '' }
  assert.match(liveVisionDecision(visionSettings(noKey)).reason, /API_KEY/)
  const textOnly = { ...on, QA_VISION_MODEL: 'deepseek-flash' }
  assert.match(liveVisionDecision(visionSettings(textOnly)).reason, /纯文本模型/)
  const declared = { ...textOnly, QA_VISION_MODEL: 'custom-vl', QA_VISION_IMAGE_INPUT: '0' }
  assert.match(liveVisionDecision(visionSettings(declared)).reason, /显式声明不支持/)
})

test('V3 实时解析真的发起图片请求，且证据进入 analyzed', async () => {
  const settings = visionSettings({ QA_VISION_LIVE: '1', DEEPSEEK_BASE_URL: 'https://api.example.com',
    QA_VISION_MODEL: 'gpt-4o', QA_VISION_API_KEY: 'secret' })
  assert.equal(liveVisionDecision(settings).live, true)
  let request = null
  const client = createVisionAnalyze({ settings,
    auditFile: path.join(temp, 'vision-calls.json'),
    fetchImpl: async (url, options) => { request = { url, options }; return responseOf(analysis) } })
  const evidence = await buildEvidence({ document: document(), analyses: {}, analyze: client.analyze,
    capability: settings.capability, provider: settings.provider, model: settings.model,
    imageFiles: { rId1: { buffer: Buffer.from('PNG-fixture'), path: '/tmp/a.png', name: 'a.png' } } })
  const item = evidence.items[0]
  assert.equal(item.status, 'analyzed')
  assert.deepEqual(item.ocrText, ['技术合作', '服务合作'])
  assert.equal(request.url, 'https://api.example.com/chat/completions')
  assert.equal(request.options.body.includes('data:image/png;base64,'), true)
  assert.equal(request.options.body.includes('"model":"gpt-4o"'), true)
  const audit = fs.readFileSync(path.join(temp, 'vision-calls.json'), 'utf8')
  assert.equal(audit.includes('secret'), false, '审计文件不得含密钥')
  assert.equal(audit.includes('Bearer'), false)
  assert.match(audit, /COMPLETED/)
})

test('V4 实时解析失败退化为 unresolved，不编造内容，审计留原因', async () => {
  const settings = visionSettings({ QA_VISION_LIVE: '1', DEEPSEEK_BASE_URL: 'https://api.example.com',
    QA_VISION_MODEL: 'gpt-4o', QA_VISION_API_KEY: 'secret' })
  const client = createVisionAnalyze({ settings, auditFile: path.join(temp, 'vision-fail.json'),
    fetchImpl: async () => failingResponse(502, 'gateway down') })
  const evidence = await buildEvidence({ document: document(), analyses: {}, analyze: client.analyze,
    capability: settings.capability,
    imageFiles: { rId1: { buffer: Buffer.from('PNG-fixture'), path: '/tmp/a.png', name: 'a.png' } } })
  const item = evidence.items[0]
  assert.equal(item.status, 'unresolved')
  assert.match(item.reason, /502/)
  assert.deepEqual(item.ocrText, [])
  const audit = JSON.parse(fs.readFileSync(path.join(temp, 'vision-fail.json'), 'utf8'))
  assert.equal(audit.calls.length, 2, '重试上限 2 次')
  assert.ok(audit.calls.every((call) => call.status === 'FAILED'))
})

test('V5 工作流证据阶段接入实时 Vision：无录制结果时也能 analyzed', async () => {
  const dir = path.join(temp, 'task-live')
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'images/a.png'), Buffer.from('PNG-fixture'))
  const originalFetch = globalThis.fetch
  const saved = {}
  for (const key of ['QA_VISION_LIVE', 'QA_VISION_MODEL', 'QA_VISION_API_KEY', 'QA_VISION_BASE_URL', 'DEEPSEEK_BASE_URL']) {
    saved[key] = process.env[key]
  }
  let calls = 0
  try {
    process.env.QA_VISION_LIVE = '1'
    process.env.QA_VISION_MODEL = 'gpt-4o'
    process.env.QA_VISION_API_KEY = 'secret'
    process.env.DEEPSEEK_BASE_URL = 'https://api.example.com'
    delete process.env.QA_VISION_BASE_URL
    globalThis.fetch = async () => { calls += 1; return responseOf(analysis) }
    const { evidence } = await directEvidenceExtraction({ dir, document: document(), documentHash: 'doc-hash' })
    assert.equal(evidence.vision.live, true)
    assert.equal(evidence.vision.audit, 'vision-calls.json')
    assert.equal(evidence.items[0].status, 'analyzed')
    assert.equal(calls, 1)
    assert.equal(fs.existsSync(path.join(dir, 'vision-calls.json')), true)
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('V6 实时 Vision 关闭时不调用网络，图片保持 unresolved', async () => {
  const dir = path.join(temp, 'task-recorded')
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'images/a.png'), Buffer.from('PNG-fixture'))
  const originalFetch = globalThis.fetch
  const previous = process.env.QA_VISION_LIVE
  let calls = 0
  try {
    delete process.env.QA_VISION_LIVE
    globalThis.fetch = async () => { calls += 1; throw new Error('不应发起网络调用') }
    const { evidence } = await directEvidenceExtraction({ dir, document: document(), documentHash: 'doc-hash' })
    assert.equal(evidence.vision.live, false)
    assert.equal(evidence.items[0].status, 'unresolved')
    assert.equal(calls, 0)
  } finally {
    globalThis.fetch = originalFetch
    if (previous === undefined) delete process.env.QA_VISION_LIVE
    else process.env.QA_VISION_LIVE = previous
  }
})
