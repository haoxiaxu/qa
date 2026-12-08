/**
 * 端到端测试链路的状态机与哈希校验（纯函数部分）。
 *
 * 设计原则：
 *   1. 状态与审批都落盘，不依赖对话上下文。进程崩了、换会话了，`qa:resume` 仍能接着跑。
 *   2. 审批绑定 `planHash`（测什么、在哪测、跑不跑写操作）和 `evidenceHash`
 *      （放行时看到的是哪份结果）。改了计划或换了结果，旧审批自动失效。
 *   3. 纯函数不碰子进程，便于 `flow-unit.mjs` 直接单测。
 *
 * 状态主链路：
 *   PLANNED → PREFLIGHT → RUNNING → EVIDENCE → SYNCED
 *           → GATE → AWAITING_APPROVAL → RESUMED → ARCHIVED
 * 分支：EVIDENCE 后先回写结果（SYNCED），日常批次直接 ARCHIVED；
 *       发布批次继续 GATE，停 AWAITING_APPROVAL（pendingGate=release）；
 *       PREFLIGHT 后可因写操作先停在 AWAITING_APPROVAL（pendingGate=write）；
 *       任一步失败可进 BLOCKED。
 *
 * 为什么 SYNCED 必须单独存在：
 *   「跑完」和「结果落盘」是两件事。改造前只有 ARCHIVED 会写 results.json，
 *   而 ARCHIVED 又要求 release 审批，于是普通点测跑完、结果仍是旧的。
 *   把回写提成显式状态后，日常批次不审批也能留下真实结果，发布批次则在
 *   同一份结果上做门禁与审批，两者不会各写一份。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ENV_KEYS, versionProfile } from '../../config/project.mjs'

export const FLOW_VERSION = 1

export const STATES = {
  PLANNED: 'PLANNED',
  PREFLIGHT: 'PREFLIGHT',
  RUNNING: 'RUNNING',
  EVIDENCE: 'EVIDENCE',
  SYNCED: 'SYNCED',
  GATE: 'GATE',
  AWAITING_APPROVAL: 'AWAITING_APPROVAL',
  RESUMED: 'RESUMED',
  ARCHIVED: 'ARCHIVED',
  BLOCKED: 'BLOCKED',
  REJECTED: 'REJECTED'
}

const TRANSITIONS = {
  PLANNED: ['PREFLIGHT', 'BLOCKED'],
  PREFLIGHT: ['RUNNING', 'AWAITING_APPROVAL', 'BLOCKED'],
  RUNNING: ['EVIDENCE', 'BLOCKED'],
  // EVIDENCE→GATE 保留：历史批次停在 EVIDENCE 时，resume 仍走旧链路
  EVIDENCE: ['SYNCED', 'GATE', 'BLOCKED'],
  // SYNCED→ARCHIVED：日常批次；SYNCED→GATE：发布批次
  SYNCED: ['GATE', 'ARCHIVED', 'BLOCKED'],
  GATE: ['AWAITING_APPROVAL', 'BLOCKED'],
  AWAITING_APPROVAL: ['RESUMED', 'REJECTED'],
  RESUMED: ['RUNNING', 'ARCHIVED', 'BLOCKED'],
  BLOCKED: ['ARCHIVED'],
  REJECTED: ['ARCHIVED'],
  ARCHIVED: []
}

/** 状态迁移是否合法。非法迁移直接报错，避免脚本把流程走出「倒流」。 */
export function canTransition(from, to) {
  return Boolean(TRANSITIONS[from]?.includes(to))
}

export function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw new Error(`[flow] 非法状态迁移：${from} → ${to}`)
  }
}

/** 批次号：YYYYMMDD-HHMMSS（UTC），与 run-batch / release-gate 的目录约定一致 */
export function nowRunId(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
}

export function isValidRunId(id) {
  return /^\d{8}-\d{6}$/.test(String(id || ''))
}

/**
 * 审批人只允许写「角色码」，不允许写个人姓名。
 * 这里把规则收敛成「角色前缀 + 分隔符 + 标识」：
 *   QA-值班 / QA-duty / REL-manager / DEV-oncall / OPS-2 / PM-lead
 */
export const APPROVER_ROLE_PREFIXES = ['QA', 'REL', 'DEV', 'OPS', 'PM']

const APPROVER_ROLE_RE = /^(QA|REL|DEV|OPS|PM)-[A-Za-z0-9\u4e00-\u9fa5][A-Za-z0-9\u4e00-\u9fa5._-]{0,15}$/

export const DEFAULT_APPROVER_ROLE = 'QA-值班'

export function isApproverRole(value) {
  return APPROVER_ROLE_RE.test(String(value || '').trim())
}

/**
 * 解析审批人：显式参数 → 环境变量 APPROVER_ROLE → 默认角色。
 * 非法值抛错，错误信息直接给出正确写法，避免「填了姓名 → 记录落盘 → 事后才发现」。
 */
export function resolveApprover(explicit, env = process.env) {
  const value = String(explicit ?? '').trim() || String(env.APPROVER_ROLE || '').trim() || DEFAULT_APPROVER_ROLE
  if (!isApproverRole(value)) {
    throw new Error(
      `审批人只接受角色码，收到「${value}」。` +
        `请用 <角色前缀>-<标识>，例如 QA-值班 / QA-duty / REL-manager / DEV-oncall / OPS-2（前缀限 ${APPROVER_ROLE_PREFIXES.join(' / ')}），` +
        '不要填写个人姓名。'
    )
  }
  return value
}

/**
 * 判读鉴权探活结果（纯函数，便于单测）。
 *
 * 为什么需要：原来 preflight 只检查 token「有没有」，不检查「有效没」。
 * Token 过期/吊销时前置全绿，随后整批用例 401，报告读起来像产品全崩。
 * 这里把「HTTP 状态 + 业务码」收敛成 ok/不 ok 与一句人话。
 */
export function judgeAuthProbe({ status, body, text } = {}) {
  if (!status) return { ok: false, detail: `鉴权探活无有效响应：${String(text || '').slice(0, 120) || '空响应'}` }
  if (status === 401) return { ok: false, detail: 'token 无效或已过期（HTTP 401）' }
  if (status === 403) return { ok: false, detail: 'token 有效但账号无权限（HTTP 403）' }
  if (status === 404) return { ok: false, detail: '探活接口不存在（HTTP 404），检查 AUTH_PROBE_PATH' }
  if (status !== 200) return { ok: false, detail: `探活接口 HTTP ${status}` }
  const code = body?.code
  if (code === 0) {
    const data = body?.data ?? {}
    const account = data.account || data.userName || data.name || data.userId
    return { ok: true, detail: account ? `鉴权通过（${account}）` : '鉴权通过' }
  }
  return { ok: false, detail: `业务码 ${code ?? '缺失'}（${body?.msg ?? body?.message ?? '无 msg'}）` }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])])
    )
  }
  return value
}

export function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex')
}

/**
 * 计划哈希：只覆盖「会改变执行内容」的字段。
 * intent（一句话原文）、createdAt、runId 不参与，否则同一计划换个批次号就审批失效。
 */
export function planHash(plan) {
  const fields = [
    'planVersion',
    'version',
    'env',
    'baseUrl',
    'mode',
    'scope',
    'grep',
    'grepInvert',
    'project',
    'workers',
    'profile',
    'playwrightArgs',
    'writeCases',
    'caseTable'
  ]
  const picked = {}
  for (const key of fields) {
    const value = plan[key]
    if (value === undefined || value === null || value === '') continue
    picked[key] = Array.isArray(value) ? [...value].sort() : value
  }
  return sha256(JSON.stringify(canonical(picked)))
}

/** 证据哈希：审批时看到的是哪一份 manifest/results/gate，换文件即失效 */
export function evidenceHash(runDir) {
  const files = ['manifest.json', 'results.json', 'gate.json']
  const existing = files.filter((f) => fs.existsSync(path.join(runDir, f)))
  if (!existing.length) return ''
  const parts = existing.map((f) => `${f}:${sha256(fs.readFileSync(path.join(runDir, f)))}`)
  return sha256(parts.join('\n'))
}

export function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

/** 原子写：先写临时文件再 rename，避免半截 JSON 让 resume 读到空文件 */
export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}

export function appendEvent(runDir, event) {
  fs.mkdirSync(runDir, { recursive: true })
  fs.appendFileSync(path.join(runDir, 'events.jsonl'), `${JSON.stringify(event)}\n`, 'utf8')
}

/**
 * 环境档位：版本 → 默认环境，环境 → `.env` 里的地址键。
 * 显式 `--env` 优先；对应键缺失时回退 BASE_URL，但记录 fallback，审查页会标出来。
 */
export function resolveTarget(version, envFlag, env = process.env) {
  const profile = versionProfile(version)
  if (!profile) throw new Error(`[flow] 未知版本：${version}（请先在 config/project.mjs 登记）`)
  const targetEnv = String(envFlag || profile.env)
  const key = ENV_KEYS[targetEnv]
  if (!key) throw new Error(`[flow] 未知环境档位：${targetEnv}（可选 ${Object.keys(ENV_KEYS).join(' / ')}）`)
  const fromKey = String(env[key] || '').trim()
  const fallbackUrl = String(env.BASE_URL || '').trim()
  if (fromKey) return { env: targetEnv, baseUrl: fromKey, source: key, fallback: false }
  if (targetEnv === 'default') throw new Error('[flow] BASE_URL 未设置，无法确定被测环境')
  if (!fallbackUrl) throw new Error(`[flow] .env 缺少 ${key}，且 BASE_URL 也未设置`)
  return { env: targetEnv, baseUrl: fallbackUrl, source: 'BASE_URL', fallback: true }
}

/**
 * 审批是否有效。纯函数：调用方传入当前计划哈希与证据哈希。
 * @returns {{ok: boolean, reason?: string}}
 */
export function canApprove(run, gate, hashes) {
  if (!['write', 'release'].includes(gate)) return { ok: false, reason: `未知审批门：${gate}` }
  if (run.state !== STATES.AWAITING_APPROVAL) {
    return { ok: false, reason: `当前状态是 ${run.state}，不在等待审批` }
  }
  if (run.pendingGate !== gate) {
    return { ok: false, reason: `当前等待的是 ${run.pendingGate || '(无)'}，不是 ${gate}` }
  }
  if (run.approvals?.[gate]) return { ok: false, reason: `${gate} 已审批过，不能重复审批` }
  if (run.planHash !== hashes.planHash) {
    return { ok: false, reason: '计划已变更，审批失效：请重新生成计划并重新审批' }
  }
  if (gate === 'release') {
    if (!run.evidenceHash) return { ok: false, reason: '缺少证据哈希，无法确认审批针对的是哪份结果' }
    if (run.evidenceHash !== hashes.evidenceHash) {
      return { ok: false, reason: '结果/证据已变更，审批失效：请重新跑批次后再审批' }
    }
  }
  if (gate === 'write' && run.stages?.run) {
    return { ok: false, reason: '写操作审批必须在执行前完成，本批次已经跑过' }
  }
  return { ok: true }
}

