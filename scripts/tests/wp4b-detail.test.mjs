import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateDetailVerdict,
  classifyDetailPage,
  compareAttachments,
  comparePageFields,
  extractAttachments,
  renderDetailMarkdown
} from '../site/lib/wp4b-detail.mjs'

const cfg = {
  path: '/newsSection/detail',
  detailApi: { method: 'GET', path: '/api/news/portalDetail' },
  fields: [{ key: 'newsTitle', label: '资讯标题', detailKey: 'newsTitle' }]
}

function okObs(overrides = {}) {
  return {
    menuBootstrap: { outcome: 'success' },
    entry: { mode: 'row', observed: true, clicked: true, parentPath: '/newsSection' },
    navigation: { matched: true, idMatch: true, titleMatch: true, finalUrl: 'http://x/newsSection/detail?newsId=1' },
    api: { observed: true, httpStatus: 200, code: 0, idMatch: true },
    fields: { applicable: true, compared: 1, mismatches: [], missingFields: [] },
    attachments: { applicable: false },
    tabs: { applicable: false },
    back: { applicable: true, returned: true },
    safety: { writeCount: 0 },
    ...overrides
  }
}

test('comparePageFields：包含匹配通过，字段缺失失败', () => {
  const data = { newsTitle: '测试资讯', publishTime: '2026-12-15 10:00:00' }
  const matched = comparePageFields(data, { newsTitle: '测试资讯标题' }, [
    { key: 'newsTitle', label: '标题', detailKey: 'newsTitle' }
  ])
  assert.equal(matched.mismatches.length, 0)
  assert.equal(matched.compared, 1)

  const missing = comparePageFields(data, { newsTitle: '' }, [
    { key: 'newsTitle', label: '标题', detailKey: 'newsTitle' }
  ])
  assert.equal(missing.missingFields.length, 1)
})

test('comparePageFields：equals 模式不接受部分匹配', () => {
  const data = { code: 'A-001' }
  const result = comparePageFields(data, { code: 'A-001 附件' }, [
    { key: 'code', label: '编号', detailKey: 'code', match: 'equals' }
  ])
  assert.equal(result.mismatches.length, 1)
})

test('extractAttachments：按文件名去重并保留下载地址', () => {
  const data = {
    fileInfoList: [
      { fileName: 'a.pdf', downLoadUrl: 'http://x/a.pdf', fileSize: 10 },
      { fileName: 'a.pdf', downLoadUrl: 'http://x/a.pdf' },
      { fileName: 'b.docx', downLoadUrl: 'http://x/b.docx' }
    ]
  }
  const list = extractAttachments(data, ['fileInfoList'])
  assert.equal(list.length, 2)
  assert.equal(list[1].name, 'b.docx')
})

test('compareAttachments：缺失和多余都能识别', () => {
  const expected = [{ name: 'a.pdf' }, { name: 'b.docx' }]
  const result = compareAttachments(expected, ['a.pdf', 'c.xlsx'], ['http://x/a.pdf'])
  assert.equal(result.matched, false)
  assert.deepEqual(result.missing.map((item) => item.name), ['b.docx'])
  assert.deepEqual(result.extra, ['c.xlsx'])
})

test('classifyDetailPage：完整证据 PASS', () => {
  const verdict = classifyDetailPage(cfg, okObs())
  assert.equal(verdict.status, 'PASS')
  assert.equal(verdict.reasonCode, 'detail-verified')
})

test('classifyDetailPage：字段不一致 FAIL，不因接口成功放过', () => {
  const verdict = classifyDetailPage(cfg, okObs({
    fields: {
      applicable: true,
      compared: 1,
      mismatches: [{ label: '资讯标题', expected: 'A', actual: 'B' }],
      missingFields: []
    }
  }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'detail-field-mismatch')
})

test('classifyDetailPage：菜单初始化失败 BLOCKED', () => {
  const verdict = classifyDetailPage(cfg, okObs({ menuBootstrap: { outcome: 'failed', error: '500' } }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'menu-bootstrap-failed')
})

test('classifyDetailPage：无父级入口在字段证据通过后仍 BLOCKED', () => {
  const verdict = classifyDetailPage(cfg, okObs({
    entry: { mode: 'direct-no-entry', observed: true, clicked: false, reasonCode: 'no-parent-entry', reasons: ['源码无入口'] }
  }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'no-parent-entry')
})

test('classifyDetailPage：写请求 FAIL', () => {
  const verdict = classifyDetailPage(cfg, okObs({ safety: { writeCount: 1 } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'unexpected-write-request')
})

test('aggregateDetailVerdict：FAIL 优先于 BLOCKED', () => {
  const aggregate = aggregateDetailVerdict([
    { routeId: 'a', status: 'PASS' },
    { routeId: 'b', status: 'BLOCKED' },
    { routeId: 'c', status: 'FAIL' }
  ])
  assert.equal(aggregate.status, 'FAIL')
  assert.deepEqual(aggregate.failedPages, ['c'])
})

test('renderDetailMarkdown：包含字段表和结论', () => {
  const md = renderDetailMarkdown({
    name: '资讯详情',
    routeId: 'web.NewsSectionDetail',
    status: 'PASS',
    reasonCode: 'detail-verified',
    path: '/newsSection/detail',
    durationMs: 10,
    entry: { mode: 'card', parentPath: '/newsSection' },
    navigation: { finalUrl: 'http://x/newsSection/detail?newsId=1' },
    api: { method: 'GET', url: 'http://x/api/news/portalDetail/1', httpStatus: 200, code: 0 },
    reasons: [],
    fields: {
      applicable: true,
      fields: [{ label: '资讯标题', expected: 'A', actual: 'A', match: true }]
    },
    attachments: { applicable: false },
    tabs: { applicable: false },
    facets: { api: { status: 'PASS', reasons: [] } },
    screenshots: ['shots/a.png']
  })
  assert.match(md, /资讯标题/)
  assert.match(md, /PASS/)
})