import test from 'node:test'
import assert from 'node:assert/strict'
import {
  evaluateCountAtLeast, evaluateSumEquals, evaluateFieldEqualsEach,
  compareCollections, describeDiffs, normalizeCell, toNumberCell
} from '../../config/collection-compare.mjs'
import { ORACLE_TYPES, validateOracleSpec } from '../../config/oracles.mjs'
import { validateCollectionSource } from '../../config/collection-sources.mjs'

test('U7 四种断言已在注册表登记且字段校验可执行', () => {
  for (const type of ['ui.countAtLeast', 'ui.collectionEqualsApi', 'ui.sumEquals', 'ui.fieldEqualsEach']) {
    assert.ok(ORACLE_TYPES[type], `${type} 未注册`)
    assert.equal(ORACLE_TYPES[type].tier, 'ui')
  }
  assert.deepEqual(validateOracleSpec({ type: 'ui.sumEquals', page: 'market', table: ['金额'], column: '金额', expected: 3 }), [])
  assert.ok(validateOracleSpec({ type: 'ui.sumEquals', page: 'market', table: ['金额'], column: '金额' }).length)
  assert.ok(validateOracleSpec({ type: 'ui.collectionEqualsApi', page: 'market', table: ['名称'], key: {} }).length)
})

test('countAtLeast：达到下限通过，不足时保留实际条数', () => {
  assert.deepEqual(evaluateCountAtLeast([['A'], ['B']], 2), { ok: true, actual: 2 })
  assert.deepEqual(evaluateCountAtLeast([['A'], ['B']], 3), { ok: false, actual: 2 })
})

test('sumEquals：千分位/空值跳过/小数与 tolerance', () => {
  const rows = [['A', '1,024.50'], ['B', '--'], ['C', '24.50']]
  const exact = evaluateSumEquals(rows, 1, 1049, 0)
  assert.equal(exact.ok, true)
  assert.equal(exact.sum, 1049)
  assert.equal(exact.nulls, 1)
  assert.equal(evaluateSumEquals(rows, 1, 1049.01, 0.02).ok, true)
  const off = evaluateSumEquals(rows, 1, 1000, 0)
  assert.equal(off.ok, false)
  assert.equal(off.diff, 49)
})

test('sumEquals：非数值单元格单独报出，全空值没有可求和数据', () => {
  const invalid = evaluateSumEquals([['10'], ['1.2万'], ['20']], 0, 30, 0)
  assert.equal(invalid.ok, false)
  assert.deepEqual(invalid.invalid, [{ row: 2, raw: '1.2万' }])
  const empty = evaluateSumEquals([['--'], ['暂无']], 0, 0, 0)
  assert.equal(empty.ok, false)
  assert.equal(empty.numbers, 0)
  assert.equal(empty.nulls, 2)
})

test('fieldEqualsEach：逐行校验并输出不符行号；oneOf 可用', () => {
  const rows = [['A', '启用'], ['B', '停用'], ['C', '启用']]
  const bad = evaluateFieldEqualsEach(rows, 1, { expected: '启用', hasExpected: true })
  assert.equal(bad.ok, false)
  assert.deepEqual(bad.mismatches, [{ row: 2, actual: '停用' }])
  const oneOf = evaluateFieldEqualsEach(rows, 1, { oneOf: ['启用', '停用'], hasOneOf: true })
  assert.equal(oneOf.ok, true)
})

test('标准化：空占位为 null，数值可识别千分位与百分号', () => {
  assert.equal(normalizeCell('  --  '), null)
  assert.equal(normalizeCell(' 已 启用 '), '已 启用')
  assert.equal(toNumberCell('1,024'), 1024)
  assert.equal(toNumberCell('88.5%'), 88.5)
  assert.equal(toNumberCell('1.2万'), null)
})

test('collectionEqualsApi：页面集合与 API 集合一致时无差异', () => {
  const result = compareCollections({
    pageRows: [['A', '10'], ['B', '1,024']],
    pageKeyIndex: 0,
    pageFields: [{ page: '收藏数', api: 'collectionCount', index: 1 }],
    apiRows: [{ outcomeName: 'A', collectionCount: 10 }, { outcomeName: 'B', collectionCount: 1024 }],
    apiKey: 'outcomeName'
  })
  assert.deepEqual(result.diffs, [])
})

test('collectionEqualsApi：字段差异、页面缺 API 行、exact 下 API 多行都输出差异', () => {
  const base = {
    pageRows: [['A', '11'], ['B', '2']],
    pageKeyIndex: 0,
    pageFields: [{ api: 'collectionCount', index: 1 }],
    apiRows: [{ outcomeName: 'A', collectionCount: 10 }, { outcomeName: 'C', collectionCount: 2 }],
    apiKey: 'outcomeName'
  }
  const diffs = compareCollections(base).diffs
  assert.deepEqual(diffs, [
    { key: 'A', field: 'collectionCount', page: '11', api: '10', issue: 'FIELD_MISMATCH' },
    { key: 'B', field: 'outcomeName', page: 'B', api: null, issue: 'MISSING_IN_API' }
  ])
  const exact = compareCollections({ ...base, exact: true }).diffs
  assert.ok(exact.some((diff) => diff.key === 'C' && diff.issue === 'MISSING_IN_PAGE'))
  assert.match(describeDiffs(diffs), /A\.collectionCount: 页面「11」≠ API「10」/)
})

test('collectionEqualsApi：重复集合键与空键都有明确差异', () => {
  const dup = compareCollections({
    pageRows: [['A', '1']], pageKeyIndex: 0, pageFields: [{ api: 'count', index: 1 }],
    apiRows: [{ name: 'A', count: 1 }, { name: 'A', count: 1 }], apiKey: 'name'
  }).diffs
  assert.ok(dup.some((diff) => diff.issue === 'DUPLICATE_KEY'))
  const empty = compareCollections({
    pageRows: [['', '1']], pageKeyIndex: 0, pageFields: [{ api: 'count', index: 1 }],
    apiRows: [], apiKey: 'name'
  }).diffs
  assert.equal(empty[0].key, '(空键)')
})

test('受控 API 来源：未登记来源与未声明参数都被拒绝', () => {
  assert.ok(validateCollectionSource('http://evil.example/api', {}).length)
  assert.ok(validateCollectionSource('market.search', { url: 'x' }).length)
  assert.deepEqual(validateCollectionSource('market.search', { keywords: ['成果'] }), [])
})
