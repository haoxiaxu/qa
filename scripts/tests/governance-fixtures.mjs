/**
 * 第五阶段测试夹具：两版需求 + 规则 + 场景 + 用例 + 证据。
 *
 * 夹具刻意覆盖 5A 要求的十种变化，且每条变化都能用一句原文差异解释：
 *   - 业务条件变化（新增「不再」）
 *   - 预期结果阈值变化（2 秒 → 5 秒）
 *   - 仅格式变化（空格/标点）
 *   - 章节移动
 *   - 编号变化但正文不变
 *   - 图片证据内容变化
 *   - 两条需求合并 / 一条需求拆分
 *   - 删除 / 新增
 *   - 仅顺序调整
 *
 * 它不冒充真实产品需求：所有文本都是为了验证判定规则而写的最小样本。
 */
import { createVersion } from '../workflow/requirement-versions.mjs'
import { digest } from '../workflow/model.mjs'

/** 夹具用的人工审批凭据字段：格式合法的 64 位摘要，模拟已核验的批准记录。 */
export function fixtureApproval(tag = 'fixture-181') {
  return {
    approvalHash: digest(`approval:${tag}`),
    approvalRevision: 1,
    approvalAt: '2026-12-01T00:00:00.000Z',
    approvedTableHash: digest(`approved-table:${tag}`),
    approvalRuntimeHash: digest(`runtime:${tag}`),
    approvalProjectHash: digest(`project:${tag}`),
    approvalInputsHash: digest(`inputs:${tag}`),
    approvalVerified: true,
    approvalProblems: []
  }
}

const req = (id, section, text, { module = '成果集市', prefix = 'MARKET', priority = '中' } = {}) => ({
  id, section, module, prefix, priority, text, kind: 'rule', version: ''
})

const scenario = (rules, caseIds) => ({
  id: `SCN-${String(rules[0]).slice(-2)}`, title: `场景 ${rules.join('+')}`, rules,
  reqs: [], dimension: 'positive', steps: ['打开页面'], expected: ['结果正确'], observed: ['夹具'],
  caseIds
})

const testCase = (id, reqs, { action = 'click.cancel', ref = 'dialog.root' } = {}) => ({
  id, module: '成果集市', title: `用例 ${id}`, reqs, tier: 'ui', prio: 'P1', dimension: 'positive',
  fingerprint: `${id}|fixture`,
  preconditions: ['已登录'],
  steps: [{ id: 'S1', text: '打开详情', action: 'open.detail' }, { id: 'S2', text: '执行动作', action, args: { target: id } }],
  expected: [
    { id: 'E1', text: '对话框可见', check: { ref, pred: 'visible' } },
    { id: 'E2', text: '页面地址正确', check: { ref: '@page', pred: 'urlContains', value: `/detail/${id}` } }
  ],
  assert: { type: 'ui.expect' }
})

export const V1_REQUIREMENTS = [
  req('REQ-181-321-01', '3.2.1', '点击我要应用后弹出确认框。', { priority: '高' }),
  req('REQ-181-321-02', '3.2.1', '创建成功后跳转到成果详情页，展示「意向已提交」提示 2 秒。'),
  req('REQ-181-321-03', '3.2.1', '输入/前置条件 | 点击悬浮框AI助手'),
  req('REQ-181-321-04', '3.2.1', '成果列表支持按入库时间倒序排列。'),
  req('REQ-181-321-05', '3.2.1', '成果集市首页展示推荐成果。'),
  req('REQ-181-321-06', '3.2.1', '技术类成果意向需要填写技术领域与成熟度。'),
  req('REQ-181-321-07', '3.2.1', '服务类成果意向需要填写服务区域与服务能力。'),
  req('REQ-181-321-08', '3.2.1', '成果发布后需要审核，审核通过后展示在集市，未通过时通知发布人。'),
  req('REQ-181-321-09', '3.2.1', '活动报名支持批量导入。'),
  req('REQ-181-321-10', '3.2.1', '意向确认弹窗的按钮顺序如上图。'),
  req('REQ-181-321-11', '3.2.1', '支持按成果名称搜索。'),
  req('REQ-181-321-12', '3.2.1', '支持按成果简介搜索。')
]

export const V1_BLOCKS = [
  ['B0001', '点击我要应用后弹出确认框。'],
  ['B0002', '创建成功后跳转到成果详情页，展示「意向已提交」提示 2 秒。'],
  ['B0003', '输入/前置条件 | 点击悬浮框AI助手'],
  ['B0004', '成果列表支持按入库时间倒序排列。'],
  ['B0005', '成果集市首页展示推荐成果。'],
  ['B0006', '技术类成果意向需要填写技术领域与成熟度。'],
  ['B0007', '服务类成果意向需要填写服务区域与服务能力。'],
  ['B0008', '成果发布后需要审核，审核通过后展示在集市，未通过时通知发布人。'],
  ['B0009', '活动报名支持批量导入。'],
  ['B0010', '意向确认弹窗的按钮顺序如上图。'],
  ['B0011', '支持按成果名称搜索。'],
  ['B0012', '支持按成果简介搜索。']
]

export const V2_REQUIREMENTS = [
  req('REQ-181-321-01', '3.2.1', '点击我要应用后直接创建意向，不再弹出确认框。', { priority: '高' }),
  req('REQ-181-321-02', '3.2.1', '创建成功后跳转到成果列表页，展示「意向已提交」提示 5 秒。'),
  req('REQ-181-321-03', '3.2.1', '输入/前置条件| 点击悬浮框 AI 助手。'),
  req('REQ-181-321-04', '3.2.2', '成果列表支持按入库时间倒序排列。'),
  req('REQ-190-321-15', '3.2.1', '成果集市首页展示推荐成果。'),
  req('REQ-190-321-16', '3.2.1', '技术类成果意向需要填写技术领域与成熟度；服务类成果意向需要填写服务区域与服务能力。'),
  req('REQ-190-321-17', '3.2.1', '成果发布后需要审核，审核通过后展示在集市。'),
  req('REQ-190-321-18', '3.2.1', '审核未通过时通知发布人。'),
  req('REQ-181-321-10', '3.2.1', '意向确认弹窗的按钮顺序如上图。'),
  req('REQ-181-321-12', '3.2.1', '支持按成果简介搜索。'),
  req('REQ-181-321-11', '3.2.1', '支持按成果名称搜索。'),
  req('REQ-190-321-19', '3.2.1', '新增：成果支持按技术领域筛选。')
]

export const V2_BLOCKS = [
  ['B0001', '点击我要应用后直接创建意向，不再弹出确认框。'],
  ['B0002', '创建成功后跳转到成果列表页，展示「意向已提交」提示 5 秒。'],
  ['B0003', '输入/前置条件| 点击悬浮框 AI 助手。'],
  ['B0021', '成果列表支持按入库时间倒序排列。'],
  ['B0005', '成果集市首页展示推荐成果。'],
  ['B0006', '技术类成果意向需要填写技术领域与成熟度；服务类成果意向需要填写服务区域与服务能力。'],
  ['B0008', '成果发布后需要审核，审核通过后展示在集市。'],
  ['B0022', '审核未通过时通知发布人。'],
  ['B0010', '意向确认弹窗的按钮顺序如上图。'],
  ['B0012', '支持按成果简介搜索。'],
  ['B0011', '支持按成果名称搜索。'],
  ['B0013', '新增：成果支持按技术领域筛选。']
]

const blockList = (pairs, imageBlock = '') => pairs.map(([id, text]) => ({
  id, section: '3.2.1', kind: 'table-row', text,
  imageRefs: id === imageBlock ? [{ relationId: 'rId7', name: 'dialog.png', target: 'media/dialog.png', analyzed: true }] : [],
  imageAnalyzed: id === imageBlock, unresolvedImageRef: false
}))

const evidence = (ocr) => ({
  schemaVersion: 1,
  items: [{ evidenceId: 'EVIDENCE-001', blockId: 'B0010', type: 'image', relationId: 'rId7',
    sourceFile: 'dialog.png', status: 'analyzed', ocrText: ocr, visualDescription: '弹窗包含确认与取消按钮',
    elements: [{ text: '确认' }, { text: '取消' }], confidence: 0.92 }]
})

const rules = (requirementIds) => ({
  schemaVersion: 1,
  rules: requirementIds.map((id, index) => ({
    id: `RULE-${String(index + 1).padStart(2, '0')}`, requirementId: id, sourceBlock: `B${String(index + 1).padStart(4, '0')}`,
    sourceQuote: '夹具原文', condition: `条件 ${index + 1}`, expected: `预期 ${index + 1}`,
    basis: 'requirement', status: 'confirmed', imageDependent: false,
    evidenceRefs: id === 'REQ-181-321-10' ? [{ evidenceId: 'EVIDENCE-001', claim: '按钮顺序' }] : []
  }))
})

export function v1Input() {
  return {
    version: '1.8.1', versionId: '1.8.1', label: '', documentFormat: 'docx',
    sourceDocumentHash: 'hash-181', sourceCommit: 'commit-181', createdAt: '2026-12-01T00:00:00.000Z',
    taskId: 'fixture-181', taskState: 'APPROVED', modules: ['MARKET'], complete: true,
    ...fixtureApproval('fixture-181'),
    document: { blocks: blockList(V1_BLOCKS, 'B0010') },
    index: { schemaVersion: 1, version: '1.8.1', requirements: V1_REQUIREMENTS.map((item, index) => ({ ...item, blockId: V1_BLOCKS[index][0] })), exclusions: [], notes: [] },
    rules: rules(V1_REQUIREMENTS.map((item) => item.id)),
    evidence: evidence(['按钮顺序：确认 取消'])
  }
}

export function v2Input() {
  return {
    version: '1.9.0', versionId: '1.9.0', label: '', documentFormat: 'docx',
    sourceDocumentHash: 'hash-190', sourceCommit: 'commit-190', createdAt: '2026-12-10T00:00:00.000Z',
    taskId: 'fixture-190', taskState: 'DESIGN_REVIEW', modules: ['MARKET'], complete: true,
    document: { blocks: blockList(V2_BLOCKS, 'B0010') },
    index: { schemaVersion: 1, version: '1.9.0', requirements: V2_REQUIREMENTS.map((item, index) => ({ ...item, blockId: V2_BLOCKS[index][0] })), exclusions: [], notes: [] },
    rules: rules(['REQ-181-321-01', 'REQ-181-321-02', 'REQ-181-321-03', 'REQ-181-321-04',
      'REQ-190-321-15', 'REQ-190-321-16', 'REQ-190-321-17', 'REQ-190-321-18',
      'REQ-181-321-10', 'REQ-181-321-11', 'REQ-181-321-12', 'REQ-190-321-19']),
    evidence: evidence(['按钮顺序：取消 确认'])
  }
}

export function buildFixture(root) {
  const v1 = createVersion(v1Input(), { root })
  const v2 = createVersion(v2Input(), { root })

  const caseSpecs = [
    ['AI-001', ['REQ-181-321-01'], 'click.confirm'],
    ['AI-002', ['REQ-181-321-02'], 'click.cancel'],
    ['AI-003', ['REQ-181-321-03'], 'click.cancel'],
    ['AI-004', ['REQ-181-321-04'], 'click.cancel'],
    ['AI-005', ['REQ-181-321-05'], 'click.cancel'],
    ['AI-006', ['REQ-190-321-16'], 'click.cancel'],
    ['AI-007', ['REQ-190-321-17'], 'click.cancel'],
    ['AI-008', ['REQ-190-321-18'], 'click.cancel'],
    ['AI-009', ['REQ-181-321-10'], 'click.cancel'],
    ['AI-010', ['REQ-181-321-11'], 'click.cancel'],
    ['AI-011', ['REQ-181-321-12'], 'click.cancel'],
    ['AI-012', ['REQ-190-321-19'], 'click.cancel']
  ]
  const cases = caseSpecs.map(([id, reqs, action], index) => testCase(id, reqs, { action,
    ref: index % 3 === 0 ? 'dialog.message' : 'dialog.root' }))
  const scenarios = cases.map((testCaseItem, index) => ({
    ...scenario([`RULE-${String(index + 1).padStart(2, '0')}`], [testCaseItem.id]),
    reqs: testCaseItem.reqs
  }))
  const plan = { schemaVersion: 1, scenarios }
  const coverageMap = { schemaVersion: 1, cases: Object.fromEntries(cases.map((testCaseItem, index) => [testCaseItem.id, {
    scenarioId: scenarios[index].id, assertType: 'ui.expect',
    expected: { E1: { check: 'ui.expect', ref: 'dialog.root', pred: 'visible' }, E2: { check: 'ui.expect', ref: '@page', pred: 'urlContains' } }
  }])) }
  const catalog = {
    pages: ['OutcomeDetail', 'IntentDialog'],
    refs: [{ ref: 'dialog.root', page: 'IntentDialog' }, { ref: 'dialog.message', page: 'IntentDialog' }],
    actions: [{ action: 'open.detail', page: 'OutcomeDetail', refs: [] },
      { action: 'click.cancel', page: 'IntentDialog', refs: ['dialog.root'] },
      { action: 'click.confirm', page: 'IntentDialog', refs: ['dialog.root'] }]
  }
  return { v1, v2, cases, plan, coverageMap, catalog, gaps: [] }
}

/** 人工标注的真实业务变化：只用于指标分母，不参与检测。 */
export const GROUND_TRUTH = [
  { requirementId: 'REQ-181-321-01', type: 'MODIFIED', businessChange: 'yes' },
  { requirementId: 'REQ-181-321-02', type: 'MODIFIED', businessChange: 'yes' },
  { requirementId: 'REQ-181-321-09', type: 'DELETED', businessChange: 'yes' },
  { requirementId: 'REQ-190-321-19', type: 'ADDED', businessChange: 'yes' }
]
