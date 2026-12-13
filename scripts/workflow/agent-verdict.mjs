/**
 * 结果只由程序计算：模型叙述、复核意见都不能直接产生 PASS。
 *
 * 与上一版的差别是「判定确定化」：
 *   1. 每条预期必须有已审核的 verification 契约，检查的类型与预期值都必须等于契约；
 *      执行期模型自己填的预期值一律视为无效证据（否则「未收藏 == 未收藏」会恒真）。
 *   2. 是否需要刷新后验证只看契约的 requiresReload，不再从预期文本里猜。
 *   3. FAIL 只在「已验证映射 + 契约一致 + 真实浏览器检查不符」时成立；
 *      其余不足一律 INCONCLUSIVE，不把「没证明」当成「没通过」。
 */
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// 在提交之前刷新、刷新另一个页签或刷新后又修改数据，都不能证明修改已持久化。
const changesState = new Set(['click', 'doubleClick', 'select', 'fill', 'press', 'drag', 'navigate'])
function afterValidReload(check, actions) {
  const last = actions.filter((a) => a.ok && a.seq < check.seq && (a.name === 'reload' || changesState.has(a.name)))
    .sort((a, b) => b.seq - a.seq)[0]
  return last?.name === 'reload' && last.pageId === check.pageId
}

export function agentVerdict(testCase, { checks = [], review = null, finished = false, error = '', actions = [], evidenceExists = null } = {}) {
  const expected = testCase.expected || []
  const rows = Array.isArray(review?.expected) ? review.expected : []
  // 步骤覆盖是全局前提：步骤没走完/走错，单条检查即便读到值也不能定性。
  const stepsAdequate = review?.stepsAdequate === true
  const verdicts = expected.map((item) => {
    const contract = item.verification || null
    const matches = rows.filter((row) => row?.expectedId === item.id)
    const row = matches.length === 1 ? matches[0] : null
    const ids = Array.isArray(row?.checkIds) ? row.checkIds : []
    const records = checks.filter((check) => check.expectedId === item.id)
    const idsValid = ids.length > 0 && new Set(ids).size === ids.length && records.length === ids.length
      && ids.every((id) => typeof id === 'string' && id && records.filter((record) => record.toolCallId === id).length === 1)
    const contractMatched = Boolean(contract) && records.every((check) => check.predicate === contract.kind
      && sameValue(check.value, contract.value)
      && (contract.kind !== 'attributeEquals' || check.attribute === contract.attribute))
    const reloadRequired = contract?.requiresReload === true
    const afterReload = !reloadRequired || records.every((check) => afterValidReload(check, actions))
    const evidenceReady = typeof evidenceExists !== 'function' ? true
      : records.every((check) => typeof check.evidence === 'string' && check.evidence.length > 0 && evidenceExists(check.evidence))
    const valid = Boolean(contract) && stepsAdequate && row?.adequate === true && idsValid && contractMatched && afterReload && evidenceReady
      && records.every((check) => check.observed === true && typeof check.passed === 'boolean')
    const reason = !contract ? '缺少已审核的验证契约'
      : !afterReload ? '持久化预期缺少刷新后的检查'
      : !stepsAdequate ? '复核未确认步骤已实际覆盖'
      : !records.length ? row?.reason || '缺少有效的预期检查映射'
        : !idsValid ? '复核未完整且唯一地映射该预期的全部检查'
        : !contractMatched ? '检查与已审核验证契约不一致（验证类型或预期值被改动）'
          : !evidenceReady ? '缺少实际的检查截图证据'
            : row?.adequate !== true ? row?.reason || '复核未确认检查足以覆盖预期'
              : !valid ? '检查没有真实观测值或判定' : ''
    return { expectedId: item.id, result: !valid ? 'INCONCLUSIVE' : records.some((check) => !check.passed) ? 'FAIL' : 'PASS',
      checkIds: records.map((check) => check.toolCallId), reason }
  })
  const blocked = actions.some((action) => action.name === 'requestBlocked')
  const hasValidFailedCheck = verdicts.some((row) => row.result === 'FAIL')
  const allExpectedVerified = verdicts.length > 0 && verdicts.every((row) => row.result === 'PASS')
  const result = blocked ? 'INCONCLUSIVE'
    : hasValidFailedCheck ? 'FAIL'
      : allExpectedVerified && stepsAdequate && finished && !error ? 'PASS' : 'INCONCLUSIVE'
  const failures = checks.filter((check) => check.observed && check.passed === false && verdicts.some((v) => v.expectedId === check.expectedId && v.result === 'FAIL'))
    .map((check) => `${check.expectedId}: ${check.predicate || '检查'} 预期=${JSON.stringify(check.value)} 实际=${JSON.stringify(check.actual)}`).join('；')
  const reasons = verdicts.filter((v) => v.reason).map((v) => `${v.expectedId}：${v.reason}`).join('；')
  return { result, expected: verdicts, error: error || (result === 'INCONCLUSIVE' ? reasons || '执行或验证证据不足，详见逐条预期检查' : result === 'FAIL' ? failures : ''),
    failureCategory: result === 'FAIL' ? 'PRODUCT' : result === 'INCONCLUSIVE'
      ? blocked ? 'POLICY' : actions.some((action) => action.ok === false) ? 'AUTOMATION' : 'VERIFICATION' : null }
}
