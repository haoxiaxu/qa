/**
 * 一次性迁移脚本：把 case-registry.json 与 specs 对齐（S3 追溯收口）。
 *
 * 背景：check-traceability 长期 exit 1，原因是两个方向的漂移同时存在：
 *   1. 脚本有、登记表无 51 条 —— 1.8.0 三页面重写（AIA-A* / AIA-B* / MKT-* / PRM-*）
 *      与 1.8.1 增量（DELTA-*）的编号从未回填登记表；
 *   2. 登记表有、脚本无 20 条 —— 20 条 RG-* 是 20 轮回归计划里的规划编号，
 *      实现时全部改用 AIA-* 命名，RG-* 从未落地，纯幽灵条目。
 *
 * 处理口径：
 *   - 51 条从 specs 的 test 标题回填，字段按登记表现有 schema 补齐；
 *     「已并入 AIA-*」的旧编号（AI-01.. 等 1.8.0 早期编号）保留不动，它们在 1.8.0 批次仍有效。
 *   - 20 条 RG-* 移入 archivedCases（保留溯源，不再参与集合一致性检查），
 *     而不是直接删除——删掉以后没人知道曾经规划过、也没人知道它们被谁替代。
 *
 * 幂等：重复执行不会重复写入。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY = path.join(ROOT, 'docs', 'case-registry.json')

const GHOST_IDS = [
  'RG-02', 'RG-03', 'RG-07', 'RG-07b', 'RG-08', 'RG-09', 'RG-10', 'RG-12', 'RG-13', 'RG-14',
  'RG-16', 'RG-17', 'RG-18', 'RG-18b', 'RG-18c', 'RG-21', 'RG-23', 'RG-24', 'RG-25', 'RG-50'
]

/** 新增 51 条的登记信息：module/purpose/requirement/precondition/steps/expected 由用例标题与 spec 注释归纳 */
const NEW_CASES = [
  // ===== AIA-A*：1.8.0 AI 助手 · 接口层（specs/api/r180-trimary.spec.ts）=====
  { id: 'AIA-A01', module: 'AI助手·接口·指标清单', requirement: '3.1.2 指标清单',
    purpose: '验证指标清单覆盖需求点名的六类指标，接口可返回全量指标定义',
    steps: '1) GET 指标清单接口；2) 读取指标数组；3) 逐项比对指标标识',
    expected: '六类指标全部在清单内，无遗漏、无重名',
    note: '1.8.0 三页面重写后新增；对应旧规划编号 RG-08/RG-13' },
  { id: 'AIA-A02', module: 'AI助手·接口·固定指标查询', requirement: '3.1.2 固定指标查询结构',
    purpose: '逐指标验证可查询并返回 fixed_metric 结构（参数化：每个指标一条）',
    steps: '1) 按指标 + 周期发起固定指标查询；2) 校验响应结构',
    expected: '返回结构含数字卡/趋势图/明细表三段，字段类型正确',
    note: '参数化用例，同一编号出现多次属预期（16 次）' },
  { id: 'AIA-A03', module: 'AI助手·接口·固定指标查询', requirement: '3.1.2 统计周期',
    purpose: '验证四种周期回显与入参一致（需求点名按月/按季/按年）',
    steps: '1) 逐周期发起查询；2) 读取响应周期字段',
    expected: '回显周期与入参完全一致，无默认值覆盖' },
  { id: 'AIA-A04', module: 'AI助手·接口·固定指标查询', requirement: '3.1.2 指标周期约束',
    purpose: '验证 INDEX12 只接受全量周期，其余周期应被拒绝',
    steps: '1) 用非全量周期查询 INDEX12；2) 校验响应',
    expected: '非全量周期被明确拒绝，不返回错误口径数据' },
  { id: 'AIA-A05', module: 'AI助手·接口·自由提问', requirement: '3.1.3 自然语言问数',
    purpose: '验证自由提问能识别查询指标（需求 L19）',
    steps: '1) 提交含指标名的自然语言问题；2) 校验解析结果',
    expected: '解析出的指标与问题意图一致' },
  { id: 'AIA-A06', module: 'AI助手·接口·自由提问', requirement: '3.1.3 组织维度识别',
    purpose: '验证自由提问能识别组织维度（需求 L19）',
    steps: '1) 提交含组织名的自然语言问题；2) 校验解析结果',
    expected: '解析出的组织维度与问题意图一致' },
  { id: 'AIA-A07', module: 'AI助手·接口·自由提问', requirement: '3.1.3 统计周期识别',
    purpose: '验证自由提问能识别统计周期（需求 L19）',
    steps: '1) 提交含时间表述的自然语言问题；2) 校验解析结果',
    expected: '解析出的周期与问题意图一致' },
  { id: 'AIA-A08', module: 'AI助手·接口·结果结构', requirement: '3.1.2 明细表',
    purpose: '验证结果含明细表结构（需求 L24）',
    steps: '1) 发起查询；2) 校验明细表字段',
    expected: '明细表含表头与数据行，字段数一致' },
  { id: 'AIA-A09', module: 'AI助手·接口·结果结构', requirement: '3.1.2 趋势图',
    purpose: '验证结果含趋势图数据（需求 L23）',
    steps: '1) 发起查询；2) 校验趋势图数据点',
    expected: '趋势图数据点数量与周期跨度匹配' },
  { id: 'AIA-A10', module: 'AI助手·接口·结果结构', requirement: '3.1.2 数字卡',
    purpose: '验证数字卡含同比/环比（需求 L22）',
    steps: '1) 发起查询；2) 校验数字卡字段',
    expected: '主指标值、同比、环比三字段齐全且为数值' },
  { id: 'AIA-A11', module: 'AI助手·接口·追问建议', requirement: '3.1.5 追问建议',
    purpose: '验证固定指标结果带追问建议（需求 L25）',
    steps: '1) 发起固定指标查询；2) 读取追问建议数组',
    expected: '追问建议非空，每条可直接带入下一轮' },
  { id: 'AIA-A12', module: 'AI助手·接口·组织排名', requirement: '3.1.2 组织排名',
    purpose: '验证组织排名以表格返回（需求 L35）',
    steps: '1) 发起组织排名查询；2) 校验返回结构',
    expected: '以表格结构返回，排名连续不跳号' },
  { id: 'AIA-A13', module: 'AI助手·接口·导出', requirement: '3.1.4 导出',
    purpose: '验证明细表可导出 Excel（需求 L24）',
    steps: '1) 发起导出；2) 校验响应为表格文件',
    expected: '返回可被 Excel 打开的文件，表头与明细表一致' },
  { id: 'AIA-A14', module: 'AI助手·接口·推荐', requirement: '3.1.6 推荐结果',
    purpose: '验证推荐型提问返回成果卡片流（需求 L39–L40）',
    steps: '1) 提交推荐型问题；2) 校验卡片数组',
    expected: '返回卡片流而非空结果，卡片字段完整' },
  { id: 'AIA-A15', module: 'AI助手·接口·能力卡', requirement: '3.1.2 能力卡清单',
    purpose: '验证能力卡按调用量排序、标记常用、带预置提示词（需求 L45）',
    steps: '1) 取能力卡清单；2) 校验排序、常用标记、提示词',
    expected: '按调用量降序，常用标记唯一，每卡带预置提示词' },
  { id: 'AIA-A16', module: 'AI助手·接口·能力卡', requirement: '3.1.2 能力卡清单',
    purpose: '验证能力卡恰为三项智能体（需求 L44–L45）',
    steps: '1) 取能力卡清单；2) 计数并比对名称',
    expected: '恰为三项，与需求点名的查重/数据分析/文生图一致' },

  // ===== AIA-B*：1.8.0 AI 助手 · 界面层（specs/ui/r180-ai.spec.ts）=====
  { id: 'AIA-B01', module: 'AI助手·界面·入口', requirement: '3.1.2 双查询模式',
    purpose: '验证固定指标 / 自由提问双模式入口同时可见可切换',
    steps: '1) 打开 AI 助手页；2) 校验两个模式入口',
    expected: '两个入口均可见，切换后输入区随之变化' },
  { id: 'AIA-B02', module: 'AI助手·界面·表单', requirement: '3.1.2 固定指标表单',
    purpose: '验证固定指标表单含指标下拉/周期/查询时间/查询数据',
    steps: '1) 切到固定指标模式；2) 逐控件校验',
    expected: '四类控件齐全，默认值合理' },
  { id: 'AIA-B03', module: 'AI助手·界面·结果', requirement: '3.1.2 数字卡',
    purpose: '验证数字卡展示主指标值 + 同比 + 环比',
    steps: '1) 发起查询；2) 校验数字卡三个数值位',
    expected: '三个数值位均有值，单位正确' },
  { id: 'AIA-B04', module: 'AI助手·界面·结果', requirement: '3.1.2 趋势图',
    purpose: '验证趋势图折线/柱状随指标适配',
    steps: '1) 发起查询；2) 校验图表类型与数据点',
    expected: '图表类型随指标自动适配，无空图' },
  { id: 'AIA-B05', module: 'AI助手·界面·结果', requirement: '3.1.2 明细表',
    purpose: '验证明细表表体可见、可翻页、可导出',
    steps: '1) 发起查询；2) 校验表体与操作入口',
    expected: '表体有数据，分页与导出入口可用' },
  { id: 'AIA-B06', module: 'AI助手·界面·追问', requirement: '3.1.5 追问建议',
    purpose: '验证追问建议按钮点击后可带入下一轮',
    steps: '1) 读取追问按钮文案；2) 点击',
    expected: '点击后问题被带入输入区或直接发起下一轮' },
  { id: 'AIA-B07', module: 'AI助手·界面·渲染', requirement: '3.1.2 结果可读性',
    purpose: '验证 Markdown 渲染无裸露标记',
    steps: '1) 发起会返回 Markdown 的问题；2) 取回复正文',
    expected: '正文不含 ** __ # - 等未渲染标记' },
  { id: 'AIA-B08', module: 'AI助手·界面·标签', requirement: '3.1.2 能力标签',
    purpose: '验证能力标签文案与需求一致',
    steps: '1) 打开 AI 助手页；2) 读取标签文案',
    expected: '标签文案与需求逐字一致' },
  { id: 'AIA-B09', module: 'AI助手·界面·下钻', requirement: '3.1.2 组织排名下钻',
    purpose: '验证组织排名可下钻到下一级组织',
    steps: '1) 发起组织排名查询；2) 点击某组织',
    expected: '下钻后维度切换为该组织，数据随之刷新' },
  { id: 'AIA-B10', module: 'AI助手·界面·推荐卡', requirement: '3.1.6 推荐卡片字段',
    purpose: '验证推荐卡片含封面/名称/简介/标签/组织/收藏数',
    steps: '1) 发起推荐型问题；2) 逐字段校验',
    expected: '六类字段齐全，收藏数为数值' },
  { id: 'AIA-B11', module: 'AI助手·界面·推荐卡', requirement: '3.1.6 卡片跳转',
    purpose: '验证点击推荐卡片进入成果详情',
    steps: '1) 点击卡片；2) 校验跳转目标',
    expected: '跳转到该成果详情页，成果 ID 一致' },
  { id: 'AIA-B12', module: 'AI助手·界面·推荐卡', requirement: '3.1.6 卡片分页',
    purpose: '验证卡片排序与分页：默认 4 条 / 查看更多',
    steps: '1) 发起推荐型问题；2) 计数并点击查看更多',
    expected: '默认 4 条，查看更多后数量增加且不重复' },
  { id: 'AIA-B13', module: 'AI助手·界面·引导', requirement: '3.1.2 首页引导',
    purpose: '验证首页引导语逐字一致',
    steps: '1) 打开 AI 助手页；2) 读取引导语',
    expected: '引导语与需求逐字一致' },
  { id: 'AIA-B14', module: 'AI助手·界面·能力卡', requirement: '3.1.2 能力卡',
    purpose: '验证能力卡顺序、常用标记、点击带入预置词',
    steps: '1) 读取能力卡；2) 点击卡片',
    expected: '顺序与接口一致，常用标记唯一，点击带入预置提示词' },
  { id: 'AIA-B15', module: 'AI助手·界面·消息', requirement: '3.1.2 消息操作',
    purpose: '验证用户消息悬停显示日期与操作',
    steps: '1) 悬停用户消息；2) 校验浮层',
    expected: '浮层展示日期与操作按钮' },
  { id: 'AIA-B16', module: 'AI助手·界面·标签', requirement: '3.1.2 能力标签',
    purpose: '验证能力标签随能力展示（不同能力不同标签）',
    steps: '1) 切换能力；2) 读取标签',
    expected: '标签随当前能力变化，不串台' },
  { id: 'AIA-B17', module: 'AI助手·界面·摘要', requirement: '3.1.2 对话摘要',
    purpose: '验证对话摘要抽屉展示产物/资源与技能用量',
    steps: '1) 打开摘要抽屉；2) 校验区块',
    expected: '产物/资源与技能用量两区块均有内容' },

  // ===== DELTA-*：1.8.1 增量（specs/api/r181-delta.spec.ts）=====
  { id: 'DELTA-01', module: '1.8.1增量·报表契约', requirement: '1.8.1 §3.5 报表契约接口',
    purpose: '验证报表契约接口结构与指标字典可读',
    steps: '1) GET 报表契约接口；2) GET 指标字典接口',
    expected: '两接口结构完整，字段可读无 null 表名' },
  { id: 'DELTA-02', module: '1.8.1增量·指标溯源', requirement: '1.8.1 §3.5 指标溯源',
    purpose: '验证每条指标可追溯到事实表且指标编号唯一',
    steps: '1) 取指标字典；2) 逐条校验事实表与编号',
    expected: '全部指标有事实表出处，编号唯一无重复' },
  { id: 'DELTA-03', module: '1.8.1增量·交付状态', requirement: '1.8.1 §3.5 交付状态',
    purpose: '验证交付状态与覆盖接口结构可用',
    steps: '1) GET 交付状态接口；2) GET 覆盖接口',
    expected: '两接口返回成功且结构稳定' },
  { id: 'DELTA-04', module: '1.8.1增量·推荐结构', requirement: '1.8.1 §3.5 推荐型提问',
    purpose: '验证推荐型提问返回富化卡片结构',
    steps: '1) 提交推荐型问题；2) 校验卡片字段',
    expected: '卡片为富化结构，含 1.8.1 新增字段' },
  { id: 'DELTA-05', module: '1.8.1增量·事实表链路', requirement: '1.8.1 §3.5 事实表写入',
    purpose: '验证事实表写入链路在用且关键字段非空',
    steps: '1) 查事实表最近写入记录；2) 校验关键字段',
    expected: '存在近期写入记录，关键字段无空值' },

  // ===== MKT-*：1.8.0 成果集市界面（specs/ui/r180-market.spec.ts）=====
  { id: 'MKT-01', module: '成果集市·意向分流', requirement: '3.2 L56 我要应用',
    purpose: '验证普通成果点击【我要应用】弹出意向确认弹窗',
    steps: '1) 打开普通成果详情；2) 点击【我要应用】',
    expected: '弹窗含标题、成果引入申请/储备商机正文、取消与确定' },
  { id: 'MKT-02', module: '成果集市·跨地市分流', requirement: '3.2 L56 跨地市二选一',
    purpose: '验证分公司自主成果弹「是否跨地市转化」二选一',
    steps: '1) 打开分公司自主成果详情；2) 点击【我要应用】',
    expected: '弹窗含 radiogroup 与「是/否」两选项，选项说明各自去向' },
  { id: 'MKT-03', module: '成果集市·跨地市分流', requirement: '3.2 L58 跨地市转化',
    purpose: '验证选「是 · 跨地市转化」进入分公司自主成果转化模块',
    steps: '1) 打开弹窗；2) 选「是」；3) 点确定',
    expected: '创建商机成功（code=0），落地路由属分公司自主成果转化模块',
    note: '写操作，需 ALLOW_WRITE=1 单独批次；对应旧规划编号 RG-40' },
  { id: 'MKT-04', module: '成果集市·跨地市分流', requirement: '3.2 L58 本地转化',
    purpose: '验证选「否 · 同地市/本地转化」进入商机管理模块',
    steps: '1) 打开弹窗；2) 选「否」；3) 点确定',
    expected: '创建商机成功（code=0），落地路由属商机管理模块',
    note: '写操作，需 ALLOW_WRITE=1 单独批次；对应旧规划编号 RG-41' },
  { id: 'MKT-05', module: '成果集市·意向分流', requirement: '3.2 L56 普通成果',
    purpose: '验证普通成果不弹跨地市二选一',
    steps: '1) 打开普通成果详情；2) 点击【我要应用】',
    expected: '弹窗无 radiogroup，不出现跨地市转化文案' },
  { id: 'MKT-06', module: '成果集市·意向分流', requirement: '3.2 L58 查看报价',
    purpose: '验证服务方式「查看报价」走同一确认环节',
    steps: '1) 点击【查看报价】；2) 校验弹窗',
    expected: '与【我要应用】共用同一确认弹窗' },
  { id: 'MKT-07', module: '成果集市·商机邮件', requirement: '3.2 商机确认邮件链接',
    purpose: '验证商机确认邮件详情链接按选择分流到两模块',
    steps: '1) 分别以是/否创建商机；2) 取邮件详情链接',
    expected: '「是」指向分公司自主成果转化，「否」指向商机管理',
    note: '对应旧规划编号 RG-50' },
  { id: 'MKT-08', module: '成果集市·意向分流', requirement: '3.2 L56 取消',
    purpose: '验证取消弹窗不产生商机、不跳转',
    steps: '1) 打开弹窗；2) 点取消',
    expected: '无商机创建请求，页面停留在详情页' },

  // ===== PRM-*：1.8.0 成果推广界面（specs/ui/r180-promotion.spec.ts）=====
  { id: 'PRM-01', module: '成果推广·列表', requirement: '3.3 推广页列表',
    purpose: '验证成果推广页可达，活动列表与统计区渲染',
    steps: '1) 打开推广页；2) 校验列表与统计区',
    expected: '页面可达，列表有数据，统计区数字可见' },
  { id: 'PRM-02', module: '成果推广·列表', requirement: '3.3 列表搜索',
    purpose: '验证活动列表搜索与重置可用',
    steps: '1) 输入关键词搜索；2) 点重置',
    expected: '搜索结果收敛到关键词，重置后恢复全量' },
  { id: 'PRM-03', module: '成果推广·详情', requirement: '3.3 活动详情',
    purpose: '验证活动详情可打开，正文与关联成果渲染',
    steps: '1) 从列表进入详情；2) 校验正文与关联成果区',
    expected: '详情正文非空，关联成果区有卡片' },
  { id: 'PRM-04', module: '成果推广·详情', requirement: '3.3 关联成果',
    purpose: '验证活动详情关联成果可见',
    steps: '1) 进入详情；2) 校验关联成果元素',
    expected: '关联成果可见且可点击' },
  { id: 'PRM-05', module: '成果推广·接口', requirement: '3.3 活动列表接口',
    purpose: '验证活动列表接口返回成功',
    steps: '1) GET 活动列表接口；2) 校验响应',
    expected: 'status=200 且 code=0，data 非空' }
]

function pickTitleTags() {
  const RE = /test\(\s*[`'"]([^`'"]*)[`'"]/g
  const tags = {}
  const files = [
    'specs/api/r180-trimary.spec.ts',
    'specs/api/r181-delta.spec.ts',
    'specs/ui/r180-ai.spec.ts',
    'specs/ui/r180-market.spec.ts',
    'specs/ui/r180-promotion.spec.ts'
  ]
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
    for (const m of src.matchAll(RE)) {
      const t = m[1]
      const id = (t.match(/^([A-Z][A-Z0-9]{0,7}-\d{2}[a-z]?)\b/) || [])[1]
      if (!id) continue
      const found = [...t.matchAll(/@(P[0-2]|write|tier1|delta|smoke|r180ui|r180|181|track|api)/g)].map((x) => x[1])
      tags[id] = [...new Set([...(tags[id] || []), ...found])]
    }
  }
  return tags
}

const PRIORITY_CN = { P0: '高', P1: '中', P2: '低' }

function main() {
  const registry = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'))
  const tagMap = pickTitleTags()
  const now = new Date().toISOString().slice(0, 10)

  registry.archivedCases = registry.archivedCases || []
  const liveIds = new Set(registry.cases.map((c) => c.id))
  const archivedIds = new Set(registry.archivedCases.map((c) => c.id))

  // 1) 幽灵条目归档
  const moved = []
  for (const id of GHOST_IDS) {
    if (!liveIds.has(id) || archivedIds.has(id)) continue
    const idx = registry.cases.findIndex((c) => c.id === id)
    const [c] = registry.cases.splice(idx, 1)
    // 建立与替代编号的映射：1.8.0 重写后同语义的 AIA-* 编号
    const replacement =
      c.requirement && /3\.1\.2|3\.1\.3|3\.1\.4|3\.1\.5|3\.1\.9/.test(c.requirement) ? 'AIA-A*/AIA-B*' : ''
    registry.archivedCases.push({
      ...c,
      archivedAt: now,
      archivedReason: '20 轮回归规划编号，实现时改用 AIA-* 命名后从未在 specs 落地，属幽灵条目',
      replacedBy: replacement || '未实现（1.8.0 三页面重写未纳入）'
    })
    moved.push(id)
  }

  // 2) 缺失条目补登记
  const added = []
  for (const nc of NEW_CASES) {
    if (liveIds.has(nc.id)) continue
    const tg = tagMap[nc.id] || []
    const prio = tg.find((t) => /^P[0-2]$/.test(t)) || 'P1'
    const isWrite = tg.includes('write')
    const version = tg.includes('181') || nc.id.startsWith('DELTA-') ? '1.8.1' : '1.8.0'
    registry.cases.push({
      id: nc.id,
      module: nc.module,
      requirement: nc.requirement,
      purpose: nc.purpose,
      precondition:
        `1) 测试环境可访问（BASE_URL）；2) ${isWrite ? '置 ALLOW_WRITE=1 并单独批次执行' : 'admin 已登录并持有有效 token'}；` +
        `3) 目标版本 ${version}；写操作类用例需专用账号，避免污染业务数据`,
      steps: nc.steps,
      input: '无参数' + (nc.id === 'AIA-A02' ? '（指标由用例参数化展开）' : ''),
      expected: nc.expected,
      actual: '待本轮回归执行后填写',
      priority: PRIORITY_CN[prio] || '中',
      execution: '已实现待执行',
      result: '未执行',
      defect: '无',
      note: `${nc.note ? nc.note + '；' : ''}标签 ${tg.map((t) => '@' + t).join(' ')}；${now} 由 check-traceability 收口时回填`,
      tags: tg
    })
    liveIds.add(nc.id)
    added.push(nc.id)
  }

  // 3) 计数与来源同步
  registry.count = registry.cases.length
  registry.source =
    'scripts/case-table/cases_part1.py + cases_part2.py（1.8.1 起以 specs/*.spec.ts 为准，登记表由 check-traceability 校验一致性）'
  registry.updatedAt = now

  fs.writeFileSync(REGISTRY, JSON.stringify(registry, null, 2) + '\n', 'utf8')
  console.log(`归档幽灵条目 ${moved.length} 条：${moved.join(', ')}`)
  console.log(`补登记 ${added.length} 条：${added.join(', ')}`)
  console.log(`登记表当前：${registry.count} 条（归档 ${registry.archivedCases.length} 条）`)
}

main()
