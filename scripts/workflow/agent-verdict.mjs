/** Model prose never supplies a result. Only runtime checks accepted by the independent relevance review count. */
export function agentVerdict(testCase, { checks = [], review = null, finished = false, error = '', actions = [] } = {}) {
  const expected = testCase.expected || []
  const rows = Array.isArray(review?.expected) ? review.expected : []
  const verdicts = expected.map((item) => {
    const matches = rows.filter((row) => row.expectedId === item.id)
    const row = matches.length === 1 ? matches[0] : null
    const records = row && Array.isArray(row.checkIds) ? checks.filter((check) => row.checkIds.includes(check.toolCallId) && check.expectedId === item.id) : []
    const idsValid = row?.checkIds?.length > 0 && new Set(row.checkIds).size === row.checkIds.length && records.length === row.checkIds.length
    const reloadRequired = /刷新|重新加载|reload|persist/i.test(item.text)
    const afterReload = !reloadRequired || records.some((check) => actions.some((action) => action.name === 'reload' && action.ok && action.seq < check.seq))
    const valid = row?.adequate === true && idsValid && afterReload && records.every((record) => record.observed === true && typeof record.passed === 'boolean')
    return { expectedId: item.id, result: !valid ? 'INCONCLUSIVE' : records.some((record) => !record.passed) ? 'FAIL' : 'PASS',
      checkIds: records.map((record) => record.toolCallId), reason: !afterReload ? '持久化预期缺少刷新后的检查' : row?.reason || (!valid ? '缺少有效的预期检查映射' : '') }
  })
  const blocked = actions.some((action) => action.name === 'requestBlocked')
  const result = blocked || review?.stepsAdequate !== true ? 'INCONCLUSIVE' : verdicts.some((row) => row.result === 'FAIL') ? 'FAIL'
    : finished && !error && review?.stepsAdequate === true && verdicts.length > 0 && verdicts.every((row) => row.result === 'PASS') ? 'PASS' : 'INCONCLUSIVE'
  const failures = checks.filter((check) => check.observed && check.passed === false).map((check) => `${check.expectedId}: ${check.predicate || '检查'} 预期=${JSON.stringify(check.value)} 实际=${JSON.stringify(check.actual)}`).join('；')
  return { result, expected: verdicts, error: error || (result === 'INCONCLUSIVE' ? '执行或验证证据不足，详见逐条预期检查' : result === 'FAIL' ? failures : ''),
    failureCategory: result === 'FAIL' ? 'PRODUCT' : result === 'INCONCLUSIVE'
      ? blocked ? 'POLICY' : actions.some((action) => action.ok === false) ? 'AUTOMATION' : 'VERIFICATION' : null }
}
