import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateFormVerdict,
  checkControls,
  checkPageContent,
  classifyFormPage,
  compareFormBackfill,
  matchFieldLabels,
  normalizeLabel,
  renderFormMarkdown
} from '../site/lib/wp4c-form.mjs'

const cfg = {
  path: '/patentManage/edit/:id',
  pathPattern: '/patentManage/edit/',
  formMode: 'el-form',
  fields: [
    { label: '提案编号', required: true },
    { label: '专利名称', required: false }
  ],
  controls: { inputs: 2, selects: 1, dates: 0, uploads: 0, textareas: 0 },
  requireSelectOptions: true,
  detailApi: { method: 'POST', path: '/api/sys/outcomemanage/patent/detail' },
  compare: [
    { label: '专利名称', detailKey: 'patentName' }
  ]
}

function okObs(overrides = {}) {
  return {
    menuBootstrap: { outcome: 'success' },
    open: { ok: true, finalUrl: 'http://x/patentManage/edit/1', formPresent: true, textLength: 500 },
    labels: { missing: [], requiredMissing: [], fields: [] },
    controls: { failures: [] },
    selectOptions: { required: true, attempted: true, loaded: true, checked: 1, optionCount: 3 },
    detail: { observed: true, httpStatus: 200, code: 0, idMatch: true },
    backfill: { compared: 1, mismatches: [] },
    jsErrors: [],
    safety: { writeCount: 0 },
    ...overrides
  }
}

test('normalizeLabel：去掉必填星号、冒号与空白', () => {
  assert.equal(normalizeLabel(' 投入成本 (万元)* '), '投入成本(万元)')
})

test('matchFieldLabels：标签缺失与必填标识缺失分别暴露', () => {
  const result = matchFieldLabels(cfg.fields, [
    { text: '提案编号', required: false },
    { text: '专利名称', required: false }
  ])
  assert.deepEqual(result.missing, [])
  assert.deepEqual(result.requiredMissing, ['提案编号'])
  assert.equal(result.fields[0].match, false)
})

test('matchFieldLabels：完全缺字段时不把空集合当通过', () => {
  const result = matchFieldLabels(cfg.fields, [])
  assert.deepEqual(result.missing, ['提案编号', '专利名称'])
})

test('checkControls：低于下限才失败，多出来的控件不算问题', () => {
  const less = checkControls({ inputs: 3 }, { inputs: 2 })
  assert.equal(less.failures.length, 1)
  const more = checkControls({ inputs: 2 }, { inputs: 5 })
  assert.equal(more.failures.length, 0)
})

test('compareFormBackfill：equals 不接受部分匹配，body 模式按正文包含', () => {
  const equals = compareFormBackfill({ patentName: '一种方法' }, { 专利名称: '一种方法（改）' }, cfg.compare)
  assert.equal(equals.mismatches.length, 1)
  const contains = compareFormBackfill({ patentName: '一种方法' }, { 专利名称: '一种方法（改）' }, [{ label: '专利名称', detailKey: 'patentName', mode: 'contains' }])
  assert.equal(contains.mismatches.length, 0)
  const body = compareFormBackfill({ baseInfo: { outcomeName: '成果A' } }, {}, [{ label: '成果名称', detailKey: 'baseInfo.outcomeName', mode: 'body' }], '详情 成果A 其他')
  assert.equal(body.mismatches.length, 0)
})

test('checkPageContent：占位页文本不足与核心内容缺失都失败', () => {
  const result = checkPageContent({ expectedTexts: ['成果属性'], minTextLength: 300, tables: 2 }, {
    bodyText: 'ddddd', textLength: 5, tables: 0, buttons: []
  })
  assert.equal(result.ok, false)
  assert.deepEqual(result.missingTexts, ['成果属性'])
  assert.equal(result.tooShort, true)
})

test('classifyFormPage：完整证据 PASS', () => {
  const verdict = classifyFormPage(cfg, okObs())
  assert.equal(verdict.status, 'PASS')
  assert.equal(verdict.reasonCode, 'form-verified')
})

test('classifyFormPage：登录重定向 FAIL', () => {
  const verdict = classifyFormPage(cfg, okObs({ open: { ok: false, loginRedirect: true, finalUrl: 'http://x/login' } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'login-redirect')
})

test('classifyFormPage：表单缺失 FAIL', () => {
  const verdict = classifyFormPage(cfg, okObs({ open: { ok: true, formPresent: false, finalUrl: 'http://x/patentManage/edit/1', textLength: 500 } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'form-missing')
})

test('classifyFormPage：字段缺失 FAIL，不因页面打开就放过', () => {
  const verdict = classifyFormPage(cfg, okObs({ labels: { missing: ['专利名称'], requiredMissing: [], fields: [] } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'field-label-missing')
})

test('classifyFormPage：必填标识缺失 FAIL', () => {
  const verdict = classifyFormPage(cfg, okObs({ labels: { missing: [], requiredMissing: ['提案编号'], fields: [] } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'required-marker-missing')
})

test('classifyFormPage：下拉被守卫拦截 BLOCKED，而不是产品缺陷', () => {
  const verdict = classifyFormPage(cfg, okObs({
    selectOptions: { required: true, attempted: true, loaded: false, checked: 1, blocked: true, blockedUrls: ['http://x/api/x'] }
  }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'select-option-blocked')
})

test('classifyFormPage：下拉无选项且无拦截 FAIL', () => {
  const verdict = classifyFormPage(cfg, okObs({
    selectOptions: { required: true, attempted: true, loaded: false, checked: 1, blocked: false }
  }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'select-options-empty')
})

test('classifyFormPage：详情接口业务失败 FAIL', () => {
  const verdict = classifyFormPage(cfg, okObs({ detail: { observed: true, httpStatus: 200, code: 500, msg: 'err', idMatch: true } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'detail-api-biz')
})

test('classifyFormPage：回填不一致 FAIL 并带具体差异', () => {
  const verdict = classifyFormPage(cfg, okObs({
    backfill: { compared: 1, mismatches: [{ label: '专利名称', expected: 'A', actual: 'B' }] }
  }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'form-backfill-mismatch')
  assert.match(verdict.reasons.join('；'), /专利名称/)
})

test('classifyFormPage：写请求 FAIL', () => {
  const verdict = classifyFormPage(cfg, okObs({ safety: { writeCount: 1 } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'unexpected-write-request')
})

test('classifyFormPage：自定义页核心内容缺失 FAIL', () => {
  const custom = { ...cfg, formMode: 'custom', detailApi: undefined, expectedTexts: ['成果属性'], minTextLength: 300, tables: 2 }
  const verdict = classifyFormPage(custom, okObs({
    content: { ok: false, missingTexts: ['成果属性'], tableFailures: [], missingButtons: [], textLength: 5, minTextLength: 300, tooShort: true }
  }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'page-content-missing')
})

test('aggregateFormVerdict：FAIL 优先于 BLOCKED', () => {
  const aggregate = aggregateFormVerdict([
    { routeId: 'a', status: 'PASS' },
    { routeId: 'b', status: 'BLOCKED' },
    { routeId: 'c', status: 'FAIL' }
  ])
  assert.equal(aggregate.status, 'FAIL')
  assert.deepEqual(aggregate.failedPages, ['c'])
})

test('renderFormMarkdown：输出字段与回填表', () => {
  const md = renderFormMarkdown({
    name: '编辑专利',
    routeId: 'platform.PatentEdit',
    status: 'PASS',
    reasonCode: 'form-verified',
    path: '/patentManage/edit/:id',
    formMode: 'el-form',
    durationMs: 10,
    entry: { mode: 'row', parentPath: '/patentManage' },
    open: { finalUrl: 'http://x/patentManage/edit/1' },
    labels: { fields: [{ label: '提案编号', required: true, present: true, requiredMarker: true, match: true }] },
    controls: { actual: { inputs: 2, selects: 1, dates: 0, uploads: 0 } },
    detail: { method: 'POST', url: 'http://x/api/detail', httpStatus: 200, code: 0 },
    backfill: { fields: [{ label: '专利名称', expected: 'A', actual: 'A', match: true }] },
    safety: { writeCount: 0 },
    reasons: [],
    screenshots: []
  })
  assert.match(md, /编辑专利/)
  assert.match(md, /提案编号/)
  assert.match(md, /回填比对/)
})