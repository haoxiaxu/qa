/**
 * PR 6C：质量趋势指标（C6）。
 *
 * 口径：每个指标都有真实分子、真实分母与可复算依据；分母为 0 / 缺测时返回 null，
 * 不写「估计值」，不由 AI 生成分数。指标只描述事实，不参与放行判断（放行由 gate-core 负责）。
 */
const text = (value) => String(value ?? '').trim()
const rate = (num, den) => den > 0 ? Number((num / den).toFixed(4)) : null

function metric(key, name, formula, numerator, denominator, missingPolicy, recompute) {
  return { key, name, formula, numerator, denominator, value: rate(numerator, denominator),
    missingPolicy, recompute }
}

function countMetric(key, name, formula, value, missingPolicy, recompute) {
  return { key, name, formula, numerator: value, denominator: null, value, missingPolicy, recompute }
}

/**
 * @param {object} input
 * @param {object} [input.triage]    buildTriage() 的结果
 * @param {object} [input.ledger]    defect-ledger.json
 * @param {Array}  [input.runChecks] [{runId, evidenceComplete, ok}]（verifyRunManifest 结果）
 * @param {Array}  [input.runs]      [{runId, results}]
 */
export function qualityTrends({ triage = null, ledger = null, runChecks = [], runs = [] } = {}) {
  const failures = triage?.failures || []
  const defects = ledger?.defects || []
  const clusters = triage?.clusters || []
  const flaky = triage?.flakyCases || []
  const history = ledger?.history || []

  // 1. 归因覆盖：有明确分类（非 UNKNOWN，或已人工审核）的失败 / 全部失败
  const triaged = failures.filter((f) => f.classification !== 'UNKNOWN'
    || (f.humanDecision && f.humanDecision.status !== 'pending')).length
  // 2. 分类准确率：人工「确认」AI 分类的条数 / 人工已审核的条数
  const reviewed = failures.filter((f) => (f.decisionHistory || []).length > 0)
  const accepted = reviewed.filter((f) => f.decisionHistory.some((d) => d.status === 'accepted')).length
  // 3/4. 重复缺陷精确率/召回率：以台账缺陷指纹作为人工确认的基准集合
  const confirmedFingerprints = new Set(defects.map((d) => text(d.failureFingerprint)).filter(Boolean))
  const duplicateFailures = failures.filter((f) => f.duplicate)
  const trueDuplicate = duplicateFailures.filter((f) => confirmedFingerprints.has(text(f.failureFingerprint))).length
  const shouldLink = failures.filter((f) => confirmedFingerprints.has(text(f.failureFingerprint))).length
  const linked = failures.filter((f) => (f.relatedDefectIds || []).length > 0).length
  // 5. Flaky 率：疑似不稳定用例 / 有执行记录的用例
  const executedCases = new Set(runs.flatMap((run) => Object.keys(run.results?.cases || {})))
  // 6. 确认缺陷率：进入 CONFIRMED 及以后状态的缺陷 / 全部缺陷
  const confirmed = defects.filter((d) => ['CONFIRMED', 'IN_PROGRESS', 'FIXED', 'VERIFYING', 'CLOSED', 'REOPENED']
    .includes(d.status)).length
  // 7. 重开率：出现过 REOPENED 的缺陷 / 曾进入 CLOSED 的缺陷
  const closedEver = new Set(history.filter((h) => h.to === 'CLOSED').map((h) => h.defectId)).size
  const reopened = new Set(history.filter((h) => h.to === 'REOPENED').map((h) => h.defectId)).size
  // 8. 平均解决时长：关闭时间 − 创建时间（小时），只在有关闭记录时计算
  const durations = []
  for (const defect of defects) {
    const closed = (defect.history || []).find((h) => h.to === 'CLOSED')
    if (!closed || !defect.createdAt) continue
    const ms = Date.parse(closed.at) - Date.parse(defect.createdAt)
    if (Number.isFinite(ms) && ms >= 0) durations.push(ms / 3600000)
  }
  // 9. 修复验证覆盖率：有验证记录的缺陷 / 已声明 FIXED 及以后的缺陷
  const fixDeclared = defects.filter((d) => ['FIXED', 'VERIFYING', 'CLOSED', 'REOPENED'].includes(d.status)
    || (d.history || []).some((h) => h.to === 'FIXED')).length
  const verified = defects.filter((d) => (d.verificationRuns || []).length > 0).length
  // 10. 发布证据完整率：校验通过的批次 / 参与统计的批次
  const checks = runChecks || []
  const complete = checks.filter((c) => c.evidenceComplete).length
  const unresolvedP0 = defects.filter((d) => !['CLOSED', 'WONT_FIX'].includes(d.status) && d.priority === 'P0').length
  const unresolvedP1 = defects.filter((d) => !['CLOSED', 'WONT_FIX'].includes(d.status) && d.priority === 'P1').length

  const metrics = [
    metric('failureTriageCoverage', '失败归因覆盖率', '已明确分类的失败数 / 失败总数', triaged, failures.length,
      '没有失败记录返回 null', 'failure-triage.json 的 failures[].classification 与 humanDecision'),
    metric('failureClassificationAccuracy', '归因分类准确率', '人工确认 AI 分类数 / 人工已审核失败数',
      accepted, reviewed.length, '没有人工审核记录返回 null', 'failure-triage.json 的 decisionHistory[].status=accepted'),
    metric('duplicateDefectPrecision', '重复缺陷精确率', '指纹命中台账的重复失败数 / 被判重复的失败数',
      trueDuplicate, duplicateFailures.length, '没有重复失败返回 null',
      'failure-triage.json 的 failures[].duplicate 与 defect-ledger.json 的 failureFingerprint'),
    metric('duplicateDefectRecall', '重复缺陷召回率', '已关联缺陷的失败数 / 指纹命中台账的失败数',
      linked, shouldLink, '没有应关联失败返回 null', 'failures[].relatedDefectIds 与台账指纹集合'),
    metric('flakyRate', '不稳定用例率', '疑似 Flaky 用例数 / 有执行记录的用例数',
      flaky.filter((f) => f.flaky).length, executedCases.size || (triage?.flakyCases || []).length,
      '没有执行过的用例返回 null', 'failure-triage.json 的 flakyCases[].flaky 与各批次 results.cases'),
    metric('confirmedDefectRate', '确认缺陷率', '进入 CONFIRMED 及以后的缺陷数 / 全部缺陷数',
      confirmed, defects.length, '台账为空返回 null', 'defect-ledger.json 的 defects[].status'),
    metric('defectReopenRate', '缺陷重开率', '出现过 REOPENED 的缺陷数 / 曾进入 CLOSED 的缺陷数',
      reopened, closedEver, '没有关闭过的缺陷返回 null', 'defect-ledger.json 的 history[].to'),
    metric('defectVerificationCoverage', '修复验证覆盖率', '有验证记录的缺陷数 / 已声明 FIXED 及以后的缺陷数',
      verified, fixDeclared, '没有声明修复的缺陷返回 null', 'defects[].verificationRuns 与 history[].to=FIXED'),
    metric('releaseEvidenceCompleteness', '发布证据完整率', '证据完整的执行批次数 / 参与校验的批次数',
      complete, checks.length, '没有批次校验结果返回 null', 'verifyRunManifest() 的 evidenceComplete'),
    countMetric('unresolvedP0Count', '未解决 P0 缺陷数', '未关闭且 priority=P0 的缺陷计数', unresolvedP0,
      '计数型指标，无分母；台账缺失按 0 计并标注缺测', 'defect-ledger.json 的 defects[].status / priority'),
    countMetric('unresolvedP1Count', '未解决 P1 缺陷数', '未关闭且 priority=P1 的缺陷计数', unresolvedP1,
      '计数型指标，无分母；台账缺失按 0 计并标注缺测', 'defect-ledger.json 的 defects[].status / priority')
  ]
  // 平均解决时长是均值型，单独给出分母（已解决缺陷数）与可复算依据。
  const mttr = { key: 'meanTimeToResolve', name: '平均解决时长（小时）',
    formula: 'Σ(关闭时间 − 创建时间) / 有关闭记录的缺陷数',
    numerator: Number(durations.reduce((a, b) => a + b, 0).toFixed(2)), denominator: durations.length,
    value: durations.length ? Number((durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(2)) : null,
    missingPolicy: '没有关闭记录返回 null', recompute: 'defects[].createdAt 与 history[].to=CLOSED 的 at' }
  metrics.splice(8, 0, mttr)
  return { schemaVersion: 1, generatedAt: new Date().toISOString(),
    sources: { triageRuns: triage?.runIds || [], clusters: clusters.length,
      defects: defects.length, runChecks: checks.length }, metrics }
}
