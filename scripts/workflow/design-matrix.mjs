/**
 * 设计维度矩阵：规则 × 11 个测试维度。
 *
 * 解决的问题不是「用例覆盖了哪条需求」，而是「这条规则应该测的角度有没有被覆盖」。
 * 输出只有三种最终状态：
 *   HAS_SCENARIO     已有场景（场景必须同时绑定该规则与该维度）
 *   NOT_APPLICABLE   不适用，必须带可追溯理由
 *   GAP              存在缺口，或适用性无法确定
 *
 * 判定只用规则自身可观察的字段（condition/expected/sourceQuote/status/sideEffects）
 * 与场景声明；不假设规则具备不存在的属性，也不把模型说的「不适用」当成程序结论。
 * 默认 Advisory：只生成矩阵与审核附件，不阻断工作流；--strict 才在 GAP 时失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DESIGN_DIMENSIONS, DIMENSION_KEYS, LEGACY_DIMENSION_MAP, normalizeDimensions } from '../../config/design-dimensions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tasksRoot = () => path.resolve(String(process.env.QA_TASK_ROOT || '').trim() || path.join(ROOT, 'reports/workflows'))
const text = (value) => String(value ?? '').trim()

/** 维度适用性信号。命中任一即视为适用；全部不命中必须给出「文本中没有该语义」的理由。 */
const SIGNALS = {
  boundary: /(\d|数量|条数|个数|字符|长度|最多|最少|上限|下限|范围|金额|日期|时间|排序|升序|降序|大于|小于|不超过|至少|至多|≥|≤|>=|<=|>|<)/i,
  exception: /(失败|错误|异常|非法|为空|空值|超时|网络|中断|不存在|无权限|拒绝|重复请求)/,
  permission: /(权限|角色|管理员|普通账号|未登录|越权|归属|本部门|本分公司|本人|仅.{0,6}可见|数据范围)/,
  state: /(状态|流转|审核|发布|下架|上架|撤回|撤销|启用|禁用|关闭|完成|待审|草稿|进行中|已结束)/,
  persistence: /(保存|持久|刷新|重新进入|重新打开|重新查询|落库|存储|不丢失|仍然存在|仍在)/,
  idempotency: /(幂等|重复提交|重复点击|再次提交|多次点击|连续点击|重复创建)/,
  pagination: /(分页|翻页|页码|每页|加载更多|下一页|上一页|总条数|总数)/,
  consistency: /(一致|同步|汇总|统计|合计|总计|对账|相等|相同|匹配)/,
  concurrency: /(并发|同时|多人|并行|抢占|加锁|锁)/,
  compatibility: /(兼容|浏览器|分辨率|版本|旧数据|迁移|降级|升级|历史数据)/
}

const WRITE_WORDS = /(保存|提交|创建|新增|编辑|修改|删除|收藏|取消收藏|上传|发布|下架|审核|确认|申请|撤回|导入|导出)/

function ruleText(rule) {
  return [rule?.condition, rule?.expected, rule?.sourceQuote, rule?.reason].map(text).filter(Boolean).join(' ')
}

function scenariosOfRule(rule, scenarios) {
  const id = text(rule?.id)
  if (!id) return []
  return scenarios.filter((scene) => {
    if ((scene?.rules || []).map(String).includes(id)) return true
    return (scene?.checks || []).some((check) => text(check?.ruleId) === id)
  })
}

function dimensionsOfScenario(scene) {
  const declared = normalizeDimensions(scene?.dimensions)
  const legacy = LEGACY_DIMENSION_MAP[text(scene?.dimension)]
  return [...new Set([...declared, ...(legacy ? [legacy] : [])])]
}

/**
 * 规则显式声明「某维度不适用」的唯一入口。
 * 关键词没命中只代表「文本没提到」，不能由程序替业务断言不适用；
 * 只有规则自己写明 applicable:false / notApplicableDimensions 时才落 NOT_APPLICABLE。
 */
function declaredInapplicable(rule, dimension) {
  const direct = rule?.dimensionApplicability?.[dimension]
  if (direct === false) {
    return { applicable: false, reason: text(rule?.dimensionReasons?.[dimension]) || '规则显式声明该维度不适用' }
  }
  if (direct && typeof direct === 'object' && direct.applicable === false) {
    return { applicable: false, reason: text(direct.reason) || text(rule?.dimensionReasons?.[dimension]) || '规则显式声明该维度不适用' }
  }
  if (Array.isArray(rule?.notApplicableDimensions) && rule.notApplicableDimensions.map(String).includes(dimension)) {
    return { applicable: false, reason: text(rule?.dimensionReasons?.[dimension]) || '规则显式声明该维度不适用' }
  }
  return null
}

/**
 * 单条规则的维度适用性。
 * 返回 {applicable, reason}；无法判断时 applicable 仍为 true 且 reason 以「待确认」开头，
 * 由上层落成 GAP，绝不落成 NOT_APPLICABLE。
 */
export function applicabilityOf(rule, dimension) {
  if (!DIMENSION_KEYS.includes(dimension)) throw new Error(`未知测试维度：${dimension}`)
  const basis = text([rule?.condition, rule?.expected, rule?.sourceQuote].filter(Boolean).join(' '))
  if (!basis) return { applicable: true, reason: '待确认：规则缺少可判断的文本' }
  // 未确认规则不能由程序断言「不适用」：模型给的口径还不是验收口径。
  if (rule?.status && rule.status !== 'confirmed') {
    return { applicable: true, reason: `待确认：规则状态为 ${rule.status}，维度适用性需人工确认` }
  }
  if (dimension === 'normal') return { applicable: true, reason: '每条规则都需要正常路径' }
  const declared = declaredInapplicable(rule, dimension)
  if (declared) return declared
  const body = ruleText(rule)
  if (dimension === 'persistence' || dimension === 'idempotency') {
    if (rule?.sideEffects === 'write') return { applicable: true, reason: '规则声明为写操作' }
    if (rule?.sideEffects === 'read' && !WRITE_WORDS.test(body)) {
      return { applicable: false, reason: '规则声明为只读，且文本未出现写操作语义' }
    }
    if (SIGNALS[dimension].test(body) || (dimension === 'persistence' && WRITE_WORDS.test(body))) {
      return { applicable: true, reason: '规则文本包含写操作/持久化语义' }
    }
    return { applicable: true, reason: '待确认：规则文本未出现写操作或持久化语义，请人工确认是否需要覆盖' }
  }
  if (dimension === 'permission' && (rule?.identity || rule?.businessRole)) {
    return { applicable: true, reason: '规则声明了执行身份或业务角色' }
  }
  if (SIGNALS[dimension]?.test(body)) return { applicable: true, reason: '规则文本包含该维度的业务语义' }
  // 没有关键词 ≠ 不适用：并发、兼容这类维度经常由系统属性决定，不能靠文本缺席判死。
  return { applicable: true,
    reason: `待确认：规则文本未出现${DESIGN_DIMENSIONS.find((d) => d.key === dimension)?.label || dimension}语义，请人工确认是否需要覆盖` }
}

export function buildDesignMatrix({ rules = [], plan = null } = {}) {
  const list = Array.isArray(rules) ? rules.filter((rule) => rule && text(rule.id)) : []
  const scenarios = Array.isArray(plan?.scenarios) ? plan.scenarios : []
  const cells = []
  for (const rule of list) {
    const scenes = scenariosOfRule(rule, scenarios)
    for (const dimension of DESIGN_DIMENSIONS) {
      const applicability = applicabilityOf(rule, dimension.key)
      const matched = scenes.filter((scene) => dimensionsOfScenario(scene).includes(dimension.key)).map((scene) => text(scene.id)).filter(Boolean)
      let status
      let reason
      if (!applicability.applicable) {
        status = 'NOT_APPLICABLE'
        reason = applicability.reason
      } else if (matched.length) {
        status = 'HAS_SCENARIO'
        reason = `已有场景：${matched.join('、')}`
      } else {
        status = 'GAP'
        reason = applicability.reason.startsWith('待确认')
          ? applicability.reason
          : `应覆盖${dimension.label}，但没有绑定该维度的场景（${applicability.reason}）`
      }
      cells.push({ ruleId: text(rule.id), dimension: dimension.key, dimensionId: dimension.id,
        dimensionLabel: dimension.label, status, reason, scenarioIds: matched })
    }
  }
  const count = (status) => cells.filter((cell) => cell.status === status).length
  const gaps = cells.filter((cell) => cell.status === 'GAP')
    .map((cell) => ({ ruleId: cell.ruleId, dimension: cell.dimension, dimensionLabel: cell.dimensionLabel, reason: cell.reason }))
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    advisory: true,
    ruleCount: list.length,
    dimensions: DESIGN_DIMENSIONS.map((item) => ({ ...item })),
    cells,
    gaps,
    summary: { total: cells.length, hasScenario: count('HAS_SCENARIO'),
      notApplicable: count('NOT_APPLICABLE'), gap: count('GAP') }
  }
}

function readJson(file, fallback) {
  if (!file || !fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function taskDirOf(id) {
  if (!/^[\w-]+$/.test(id || '')) throw new Error('任务编号非法')
  const dir = path.join(tasksRoot(), id)
  if (!fs.existsSync(path.join(dir, 'task.json'))) throw new Error(`找不到任务 ${id}`)
  return dir
}

export function main(argv = process.argv.slice(2)) {
  const options = {}
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--strict') options.strict = true
    else if (flag === '--json') options.json = true
    else if (['--task', '--rules', '--plan', '--out'].includes(flag)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      options[flag.slice(2)] = argv[++i]
    } else throw new Error(`未知参数：${flag}`)
  }
  let dir = ''
  if (options.task) dir = taskDirOf(options.task)
  const rulesFile = options.rules || (dir ? path.join(dir, 'rules.json') : '')
  const planFile = options.plan || (dir ? path.join(dir, 'plan.json') : '')
  const rulesDoc = readJson(rulesFile, { rules: [] })
  const plan = readJson(planFile, null)
  const matrix = buildDesignMatrix({ rules: rulesDoc.rules || [], plan })
  const out = options.out || (dir ? path.join(dir, 'design-matrix.json') : '')
  if (out) {
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, `${JSON.stringify(matrix, null, 2)}\n`)
  }
  const summary = { matrix: out || '(stdout)', ...matrix.summary, gaps: matrix.gaps.length }
  if (options.json || !out) console.log(JSON.stringify(matrix, null, 2))
  else console.log(JSON.stringify(summary))
  if (matrix.summary.gap > 0) {
    for (const gap of matrix.gaps.slice(0, 20)) console.error(`GAP ${gap.ruleId}/${gap.dimensionLabel}：${gap.reason}`)
    if (matrix.gaps.length > 20) console.error(`……另有 ${matrix.gaps.length - 20} 个缺口，见 ${out || 'stdout'}`)
    if (options.strict) {
      console.error(`设计维度矩阵存在 ${matrix.summary.gap} 个覆盖缺口（strict 模式）`)
      process.exitCode = 1
    }
  }
  return matrix
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
