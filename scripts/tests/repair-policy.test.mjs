import test from 'node:test'
import assert from 'node:assert/strict'
import { validateRepairChanges, verifyRepairReport } from '../lib/repair-policy.mjs'
const entry=(hash,content='')=>({hash,content})
test('保留业务预期，只允许已有页面/等待文件变更',()=>{
  const before={'src/pages/a.ts':entry('a','locator("old")')},after={'src/pages/a.ts':entry('b','locator("new")')}
  assert.deepEqual(validateRepairChanges(before,after).errors,[])
  assert.ok(validateRepairChanges({'specs/a.spec.ts':entry('a')},{'specs/a.spec.ts':entry('b')}).errors.length)
  assert.ok(validateRepairChanges({},after).errors.length)
})
test('删除断言、新增跳过、吞错、强制点击会拒绝',()=>{
  const file='src/pages/a.ts',old='expect(x).toBeVisible();'
  for(const content of ['',old+'test.skip(true)',old+'x.catch(()=>{})',old+'click({force:true})']){
    assert.ok(validateRepairChanges({[file]:entry('a',old)},{[file]:entry('b',content)}).errors.length)
  }
})
const report=(status='passed',outcome='expected',extra=[])=>({suites:[{specs:[{title:'AI-001 sample',ok:true,tests:[{status:outcome,results:[{status},...extra]}]}]}]})
test('修复后必须覆盖原失败集合并且真实通过',()=>{
  assert.deepEqual(verifyRepairReport(report(),['AI-001']),[])
  assert.ok(verifyRepairReport(report(),['AI-002']).length)
  assert.ok(verifyRepairReport(report('skipped','skipped'),['AI-001']).length)
  assert.ok(verifyRepairReport(report('failed'),['AI-001']).length)
  assert.ok(verifyRepairReport(report('passed','expected',[{status:'passed'}]),['AI-001']).length)
})
