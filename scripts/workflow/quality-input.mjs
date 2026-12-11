/**
 * PR 6C：发布门禁的质量输入装配（C5）。
 *
 * 只把事实整理成 evaluateGate 的 `quality` 入参，不另做一套发布判断。
 * 数据来源：缺陷台账、执行清单校验结论、归因报告、各批次结果与可选的人工输入文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import { read } from './model.mjs'
import { verifyRunManifest, RUN_MANIFEST_FILE } from './run-manifest.mjs'
import { qualityRoot } from './defect-ledger.mjs'

const text = (value) => String(value ?? '').trim()
const loadIf = (file, fallback) => fs.existsSync(file) ? read(file) : fallback

/**
 * @param {object} input
 * @param {string} [input.qualityDir] 覆盖质量治理根（默认 docs/quality-governance / QA_QUALITY_ROOT）
 * @param {string} [input.qualityFile] 可选人工输入（回归/规则/验证口径）
 */
export function buildQualityInput({ qualityDir = '', taskDir = '', runDir = '', results = null,
  ledger = null, triage = null, qualityFile = '' } = {}) {
  const dir = qualityDir || qualityRoot()
  const ledgerDoc = ledger || loadIf(path.join(dir, 'defect-ledger.json'), { defects: [], waivers: [], history: [] })
  const triageDoc = triage || loadIf(path.join(dir, 'failure-triage.json'), null)
  const manual = qualityFile ? loadIf(qualityFile, {}) : loadIf(path.join(dir, 'quality-input.json'), {})
  const waivers = new Set((ledgerDoc.waivers || []).filter((w) => text(w.role) && text(w.reason)).map((w) => w.defectId))
  const unresolved = (ledgerDoc.defects || []).filter((d) => !['CLOSED', 'WONT_FIX'].includes(d.status))
  const unresolvedP0 = unresolved.filter((d) => d.priority === 'P0' && !waivers.has(d.defectId)).map((d) => d.defectId)
  const unresolvedP1 = unresolved.filter((d) => d.priority === 'P1' && !waivers.has(d.defectId)).map((d) => d.defectId)
  const p1Approved = new Set((manual.p1Approvals || []).filter((x) => text(x.role) && text(x.reason)).map((x) => x.defectId))

  let verification = { pending: [], failed: [], waived: [] }
  for (const defect of ledgerDoc.defects || []) {
    if (['FIXED', 'VERIFYING'].includes(defect.status)) verification.pending.push(defect.defectId)
    const last = (defect.verificationRuns || []).at(-1)
    if (last?.result === 'FAILED') verification.failed.push(defect.defectId)
  }

  let evidence = { complete: null, problems: [] }
  let runCheck = null
  if (taskDir && runDir) {
    runCheck = verifyRunManifest({ dir: taskDir, runDir })
    evidence = { complete: runCheck.evidenceComplete, problems: runCheck.problems }
  }

  const cases = results?.cases || {}
  const notRun = Object.entries(cases).filter(([, c]) => c?.result === 'NOT_RUN').map(([id]) => id)
  const blocked = Object.entries(cases).filter(([, c]) => c?.result === 'BLOCKED').map(([id]) => id)
  const skip = Object.entries(cases).filter(([, c]) => c?.result === 'SKIP').map(([id]) => id)
  const flakyIds = (triageDoc?.flakyCases || []).filter((x) => x.flaky).map((x) => x.caseId)
  const flaky = [...new Set([...flakyIds, ...((manual.flakyCaseIds || []))])]

  const manifest = taskDir && runDir
    ? loadIf(path.join(taskDir, runDir, RUN_MANIFEST_FILE), null) : null
  const linkage = manifest?.linkage || {}
  const planApproved = manual.regression?.planApproved
    ?? (linkage.hasApprovedPlan !== undefined ? Boolean(linkage.hasApprovedPlan) : null)
  // 无回归计划时该字段是 null（不是 false）：不能把 Boolean(null) 当成「计划与执行不一致」，
  // 否则没有回归计划的全量执行会被误判阻断。null 一律保留为「缺测」。
  const planMatchesRun = manual.regression?.planMatchesRun
    ?? (typeof linkage.planSelectedMatchesExecutionSet === 'boolean'
      ? linkage.planSelectedMatchesExecutionSet : null)
  const requiredExecuted = manual.regression?.requiredExecuted
    ?? (linkage.notRunCaseIds ? linkage.notRunCaseIds.length === 0 : null)
  const ruleSummary = manual.rules || loadIf(taskDir ? path.join(taskDir, 'summary.json') : '', {})?.rules?.summary || {}

  return {
    defects: { unresolvedP0, unresolvedP1, waivers: [...waivers], p1Approved: [...p1Approved],
      waivedP0: unresolved.filter((d) => d.priority === 'P0' && waivers.has(d.defectId)).map((d) => d.defectId) },
    regression: { bound: Boolean(manifest?.regressionPlanId || manual.regression?.bound),
      planApproved, planMatchesRun, requiredExecuted,
      notRun: notRun.length, blocked: blocked.length, skip: skip.length, flaky: flaky.length,
      notRunCaseIds: notRun, blockedCaseIds: blocked, flakyCaseIds: flaky,
      unexpectedCaseIds: linkage.unexpectedCaseIds || [], excludedButExecuted: linkage.excludedButExecuted || [] },
    evidence,
    verification,
    rules: { PASS: Number(ruleSummary.PASS || 0), FAIL: Number(ruleSummary.FAIL || 0),
      GAP: Number(ruleSummary.GAP || 0), pendingConfirm: Number(ruleSummary['待确认'] || 0),
      acceptedGaps: Number(manual.rules?.acceptedGaps || 0) },
    runCheck
  }
}
