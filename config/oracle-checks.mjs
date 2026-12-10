/**
 * 具名断言解释器的**子检查能力注册表**。
 *
 * 规划阶段允许模型把一个具名解释器拆成若干「子检查」（`ui.intentRoute.route`、
 * `ui.intentRoute.pageAnchor`），用来表达「同一场景里只验证分流路径，不验证记录类型」。
 * 但子检查名不是自由文本：它必须是解释器**真的会断言**的能力项，否则规则表上写着
 * 「已验证 createdType」，实际解释器根本没比对这个字段——这就是「未验证的能力被标记为可执行」。
 *
 * 口径：
 *   1. 裸 `assert.type` 永远合法（等于「整个解释器」）；
 *   2. `<assert.type>.<子检查>` 必须在下面登记过；
 *   3. 未登记的子检查一律拒绝，要求规划阶段先落缺口，而不是造一个看起来更细的名字。
 *
 * 新增子检查时同时更新对应解释器（src/capabilities/oracles/<tier>/<name>.ts），
 * 否则注册表比实现更「丰富」，又变成一份自证清单。
 */
export const ORACLE_SUBCHECKS = Object.freeze({
  // 分流：路径命中 → pathname 变化 → 目标页锚点 → 创建出的商机类型/记录号
  'ui.intentRoute': Object.freeze(['route', 'pageAnchor', 'moduleAnchor', 'createdType', 'recordId']),
  // 意向弹窗：结构与默认值，取消后的回退状态
  'ui.intentDialog': Object.freeze(['structure', 'defaults', 'cancelState']),
  // 取消意向：停留详情、无新记录
  'ui.intentCancel': Object.freeze(['stayDetail', 'noRecord']),
  // 意向主流程：入口、弹窗、落地
  'ui.intent': Object.freeze(['entry', 'dialog', 'landing'])
})

/** 检查标识是否属于该断言类型的有效能力。返回 {ok, reason}。 */
export function checkBelongsToOracle(checkId, assertType) {
  const value = String(checkId || '').trim()
  const type = String(assertType || '').trim()
  if (!value) return { ok: false, reason: '检查标识为空' }
  if (!type) return { ok: false, reason: '用例没有 assert.type，无法校验检查标识' }
  if (value === type) return { ok: true }
  const prefix = `${type}.`
  if (!value.startsWith(prefix)) return { ok: false, reason: `检查 ${value} 不属于断言 ${type}` }
  const sub = value.slice(prefix.length)
  const allowed = ORACLE_SUBCHECKS[type]
  if (!allowed) return { ok: false, reason: `${type} 没有登记子检查能力，只能用 ${type} 本身` }
  if (!allowed.includes(sub)) return { ok: false, reason: `${type} 未登记子检查 ${sub}（已登记：${allowed.join('、')}）` }
  return { ok: true }
}
