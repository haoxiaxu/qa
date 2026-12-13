/**
 * Agent 验证契约 → Script 草稿（U8）。
 *
 * 只做有限映射：验证契约的 kind 必须有 ui.expect 谓词实现，targetHint 必须已经是
 * 已注册 ref（不允许把自然语言直接当 ref，也不允许猜 CSS/XPath）；任一条映射不了，
 * 整条用例不产出草稿，只记录 unmappedTargets。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeCaseModel } from '../../src/domain/case-model.mjs'
import { PAGE_REF } from '../../config/expects.mjs'
import { UI_ACTION_NAMES, UI_REFS } from '../../config/ui-contract.mjs'
import { taskDirOf, modelsOf } from './mode-router.mjs'

export const CONTRACT_TO_SCRIPT_VERSION = '1'

const PREDICATES = {
  visible: { pred: 'visible' },
  hidden: { pred: 'hidden' },
  textEquals: { pred: 'textEquals' },
  textContains: { pred: 'textContains' },
  valueEquals: { pred: 'valueEquals' },
  count: { pred: 'count' },
  urlEquals: { pred: 'urlEquals' },
  urlContains: { pred: 'urlContains' },
  attributeEquals: { pred: 'attrEquals' }
}

function text(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function checkOfVerification(verification) {
  const rule = PREDICATES[verification?.kind]
  if (!rule) return { check: null, reason: `验证类型 ${verification?.kind || '(无)'} 没有 Script 谓词` }
  if (verification.requiresReload) return { check: null, reason: 'requiresReload 需要刷新步骤，当前映射不支持' }
  const url = ['urlEquals', 'urlContains'].includes(verification.kind)
  const ref = url ? PAGE_REF : text(verification.targetHint)
  if (!url && !UI_REFS.includes(ref)) {
    return { check: null, reason: `targetHint「${ref || '(空)'}」不是已注册 ref（不能把自然语言直接当 ref）` }
  }
  const check = { ref, pred: rule.pred }
  if (verification.kind === 'attributeEquals') {
    check.value = { name: text(verification.attribute), value: verification.value }
  } else if (!['visible', 'hidden'].includes(verification.kind)) {
    check.value = verification.value
  }
  return { check, reason: '' }
}

function actionOfStep(step) {
  const action = text(step.action)
  if (UI_ACTION_NAMES.includes(action)) return action
  const byText = text(step.text)
  return UI_ACTION_NAMES.includes(byText) ? byText : ''
}

/**
 * 单条 Agent 用例转换。成功返回 { caseId, draft, normalized, unmappedTargets: [] }；
 * 失败返回 { caseId, draft: null, unmappedTargets: [...] }，并保留原因。
 */
export function convertAgentCase(testCase) {
  const unmapped = []
  if (testCase.executionMode !== 'agent') {
    return { caseId: testCase.id, draft: null, unmappedTargets: [{ reason: '只有 agent 用例需要转 Script' }] }
  }
  if (testCase.tier !== 'ui') {
    return { caseId: testCase.id, draft: null, unmappedTargets: [{ reason: '首版只支持 ui 端层的 Agent 用例' }] }
  }

  const steps = (testCase.steps || []).map((step) => {
    const action = actionOfStep(step)
    if (!action) unmapped.push({ stepId: step.id, text: step.text, reason: '没有对应的已注册 ui.expect 前置动作' })
    return { id: step.id, text: step.text, ...(action ? { action } : {}) }
  })
  const expected = (testCase.expected || []).map((item) => {
    const mapped = checkOfVerification(item.verification)
    if (!mapped.check) unmapped.push({ expectedId: item.id, reason: mapped.reason })
    return { id: item.id, text: item.text, ...(mapped.check ? { check: mapped.check } : {}) }
  })
  if (unmapped.length) return { caseId: testCase.id, draft: null, unmappedTargets: unmapped }

  const draft = {
    schemaVersion: 3,
    id: testCase.id,
    module: testCase.module,
    title: testCase.title,
    reqs: testCase.reqs || [],
    tier: 'ui',
    prio: testCase.prio,
    dimension: testCase.dimension,
    executionMode: 'script',
    sideEffects: testCase.sideEffects || 'read',
    identity: testCase.identity || 'admin',
    needsReview: true,
    preconditions: testCase.preconditions || [],
    inputs: testCase.inputs || [],
    steps,
    expected,
    assert: {
      type: 'ui.expect',
      setup: steps.map((step) => ({ action: step.action })),
      checks: expected.map((item) => item.check)
    }
  }

  try {
    const normalized = normalizeCaseModel(draft)
    return { caseId: testCase.id, draft, normalized, unmappedTargets: [] }
  } catch (error) {
    return { caseId: testCase.id, draft: null, unmappedTargets: [{ reason: `草稿未通过 normalizeCaseModel：${error.message}` }] }
  }
}

export function convertCases(cases, { caseId } = {}) {
  const selected = caseId ? cases.filter((item) => item.id === caseId) : cases
  const results = selected.map((testCase) => convertAgentCase(testCase))
  const drafts = results.filter((item) => item.draft)
  const unmapped = results.filter((item) => !item.draft)
  return {
    version: CONTRACT_TO_SCRIPT_VERSION,
    generatedAt: new Date().toISOString(),
    drafts,
    unmappedTargets: unmapped.flatMap((item) => (item.unmappedTargets || []).map((entry) => ({ caseId: item.caseId, ...entry }))),
    summary: { cases: selected.length, converted: drafts.length, unmapped: selected.length - drafts.length }
  }
}

export function main(argv = process.argv.slice(2)) {
  const options = {}
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--json') options.json = true
    else if (['--task', '--out', '--case'].includes(flag)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      options[flag.slice(2)] = argv[++i]
    } else throw new Error(`未知参数：${flag}`)
  }
  const dir = taskDirOf(options.task)
  const result = convertCases(modelsOf(dir), { caseId: options.case })
  const out = options.out || path.join(dir, 'script-drafts.json')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify({ out, ...result.summary }))
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
