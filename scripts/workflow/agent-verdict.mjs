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
  const reload = actions.filter((a) => a.ok && a.seq < check.seq && a.name === 'reload')
    .sort((a, b) => b.seq - a.seq)[0]
  if (!reload || reload.pageId !== check.pageId) return false
  // 刷新前最后一次状态修改必须成功：点击失败后再刷新，只是证明了「页面能刷新」。
  const lastChange = actions.filter((a) => a.seq < reload.seq && changesState.has(a.name))
    .sort((a, b) => b.seq - a.seq)[0]
  if (lastChange && lastChange.ok !== true) return false
  // 刷新之后再修改数据，检查读到的就不是刷新后的持久化结果。
  const afterReloadChange = actions.filter((a) => a.seq > reload.seq && a.seq < check.seq && changesState.has(a.name))[0]
  return !afterReloadChange
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const timeOf = (value) => {
  const ms = Date.parse(String(value || ''))
  return Number.isFinite(ms) ? ms : null
}

/** 写接口路径白名单：精确匹配或以 `*` 结尾的前缀匹配（与 browser-tools 同一口径）。 */
export function writePathAllowed(pathname, writePaths = []) {
  if (!writePaths.length) return false
  const value = String(pathname || '')
  if (!value) return false
  return writePaths.some((entry) => entry.endsWith('*') ? value.startsWith(entry.slice(0, -1)) : value === entry)
}

/** 从网络事件中取 URL pathname；没有 url/path 的旧证据不猜路径。 */
function pathOf(item) {
  if (item?.path) return String(item.path)
  try { return new URL(String(item?.url || '')).pathname } catch { return '' }
}

/**
 * 持久化证据分级。只有「写请求成功响应（且路径属于已批准的写接口）+ 刷新后重新读取」
 * 才算服务端持久化已确认。
 *
 * 不能把任意一个成功的 POST 当成业务写操作：没有写路径白名单、或响应路径不在白名单内，
 * 一律只能算 ordering-only。只有操作顺序与页面刷新时保留 INCONCLUSIVE，不能宣称服务端已持久化。
 */
export function persistenceEvidenceOf(check, actions = [], requests = [], { writePaths = [] } = {}) {
  const reload = actions.filter((a) => a.ok && a.seq < check.seq && a.name === 'reload' && a.pageId === check.pageId)
    .sort((a, b) => b.seq - a.seq)[0]
  const lastChange = actions.filter((a) => changesState.has(a.name) && a.seq < (reload?.seq ?? Infinity))
    .sort((a, b) => b.seq - a.seq)[0]
  const changeAt = timeOf(lastChange?.at)
  const reloadAt = timeOf(reload?.at)
  const write = (requests || [])
    .filter((item) => item && item.kind === 'response' && WRITE_METHODS.has(String(item.method || '').toUpperCase())
      && !SAFE_METHODS.has(String(item.method || '').toUpperCase())
      && Number(item.status) >= 200 && Number(item.status) < 300
      && writePathAllowed(pathOf(item), writePaths))
    .map((item) => ({ ...item, ms: timeOf(item.at) }))
    .filter((item) => item.ms !== null && changeAt !== null && item.ms >= changeAt
      && (reload ? reloadAt !== null && item.ms <= reloadAt : true))
    .sort((a, b) => b.ms - a.ms)[0]
  if (!write) return 'ordering-only'
  return reload && reload.seq < check.seq ? 'read-after-write-confirmed' : 'write-response-ok'
}

export function agentVerdict(testCase, { checks = [], review = null, finished = false, error = '', actions = [], evidenceExists = null, requests = [], writePaths = [] } = {}) {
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
    // 持久化不是「刷新后还在」就算数：只有写接口路径已批准、写响应成功、刷新后重新读取，才算服务端已持久化。
    // 只有操作顺序 + 刷新时保持 INCONCLUSIVE，不当作服务端持久化已确认，也不据此判产品 FAIL。
    const point = records[0] ? { seq: records[0].seq, pageId: records[0].pageId } : { seq: 0, pageId: null }
    const persistence = reloadRequired ? persistenceEvidenceOf(point, actions, requests, { writePaths }) : null
    const persistenceConfirmed = !reloadRequired || persistence === 'read-after-write-confirmed'
    const evidenceReady = typeof evidenceExists !== 'function' ? true
      : records.every((check) => typeof check.evidence === 'string' && check.evidence.length > 0 && evidenceExists(check.evidence))
    const valid = Boolean(contract) && stepsAdequate && row?.adequate === true && idsValid && contractMatched && afterReload && evidenceReady
      && records.every((check) => check.observed === true && typeof check.passed === 'boolean')
    const conclusive = valid && persistenceConfirmed
    const reason = !contract ? '缺少已审核的验证契约'
      : !afterReload ? '持久化预期缺少刷新后的检查'
      : !stepsAdequate ? '复核未确认步骤已实际覆盖'
      : !records.length ? row?.reason || '缺少有效的预期检查映射'
        : !idsValid ? '复核未完整且唯一地映射该预期的全部检查'
        : !contractMatched ? '检查与已审核验证契约不一致（验证类型或预期值被改动）'
          : !evidenceReady ? '缺少实际的检查截图证据'
            : !persistenceConfirmed ? '持久化预期缺少写请求与刷新后读取的完整证据（仅操作顺序）'
              : row?.adequate !== true ? row?.reason || '复核未确认检查足以覆盖预期'
                : !valid ? '检查没有真实观测值或判定' : ''
    return { expectedId: item.id, result: !conclusive ? 'INCONCLUSIVE' : records.some((check) => !check.passed) ? 'FAIL' : 'PASS',
      checkIds: records.map((check) => check.toolCallId), reason,
      ...(reloadRequired ? { persistenceEvidence: persistence, persistenceVerified: persistence === 'read-after-write-confirmed' } : {}) }
  })
  // 归因与测试结果分开：FAIL 只说明断言真实不符，是否产品缺陷由 triage:apply 决定。
  for (const row of verdicts) {
    if (row.result !== 'FAIL') continue
    const records = checks.filter((check) => check.expectedId === row.expectedId && check.observed === true && check.passed === false)
      .sort((a, b) => (b.seq || 0) - (a.seq || 0))
    const failed = records[0]
    row.mismatch = { expectedId: row.expectedId, expected: failed?.value ?? null,
      actual: failed && failed.actual !== undefined ? failed.actual : null }
  }
  const blocked = actions.some((action) => action.name === 'requestBlocked')
  const hasValidFailedCheck = verdicts.some((row) => row.result === 'FAIL')
  const allExpectedVerified = verdicts.length > 0 && verdicts.every((row) => row.result === 'PASS')
  const result = blocked ? 'INCONCLUSIVE'
    : hasValidFailedCheck ? 'FAIL'
      : allExpectedVerified && stepsAdequate && finished && !error ? 'PASS' : 'INCONCLUSIVE'
  const failures = checks.filter((check) => check.observed && check.passed === false && verdicts.some((v) => v.expectedId === check.expectedId && v.result === 'FAIL'))
    .map((check) => `${check.expectedId}: ${check.predicate || '检查'} 预期=${JSON.stringify(check.value)} 实际=${JSON.stringify(check.actual)}`).join('；')
  const reasons = verdicts.filter((v) => v.reason).map((v) => `${v.expectedId}：${v.reason}`).join('；')
  const verdict = { result, expected: verdicts, error: error || (result === 'INCONCLUSIVE' ? reasons || '执行或验证证据不足，详见逐条预期检查' : result === 'FAIL' ? failures : ''),
    // FAIL 只说明「断言与预期真实不符」，不预置产品缺陷归因；分类必须等 triage:apply。
    failureCategory: result === 'INCONCLUSIVE'
      ? blocked ? 'POLICY' : actions.some((action) => action.ok === false) ? 'AUTOMATION' : 'VERIFICATION' : null }
  if (result === 'FAIL') {
    verdict.attribution = { status: 'PENDING', classification: null, source: null, updatedAt: null }
    const mismatches = verdicts.filter((row) => row.mismatch).map((row) => row.mismatch)
    if (mismatches.length) verdict.mismatches = mismatches
  }
  return verdict
}
