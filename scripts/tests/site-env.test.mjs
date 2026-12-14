import test from 'node:test'
import assert from 'node:assert/strict'
import { countMenu } from '../site/env-check.mjs'

test('菜单数组直接计数', () => {
  assert.equal(countMenu([{ id: 1 }, { id: 2 }]), 2)
})

test('菜单包在 data.data 里也能计数', () => {
  assert.equal(countMenu({ data: [{ id: 1 }, { id: 2 }, { id: 3 }] }), 3)
})

test('普通用户零菜单记 0，不是 null', () => {
  assert.equal(countMenu(null), 0)
  assert.equal(countMenu(undefined), 0)
  assert.equal(countMenu([]), 0)
  assert.equal(countMenu({ data: [] }), 0)
})

test('常见列表字段可以计数', () => {
  assert.equal(countMenu({ list: [1, 2, 3, 4] }), 4)
  assert.equal(countMenu({ records: [1, 2] }), 2)
  assert.equal(countMenu({ menuList: [1] }), 1)
})

test('无法识别的结构返回 null，交给门禁报错', () => {
  assert.equal(countMenu({ total: 9 }), null)
  assert.equal(countMenu('not-json'), null)
})