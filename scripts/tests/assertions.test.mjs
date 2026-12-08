import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldContainText } from '../../src/capabilities/assert-strength.ts'
test('正文包含需求片段时通过，缺少片段时仍然失败',()=>{
  shouldContainText('您即将发起成果引入申请，并生成储备商机','成果引入申请','正文包含必需片段')
  assert.throws(()=>shouldContainText('只有浏览提示','成果引入申请','缺失片段必须失败'))
})
