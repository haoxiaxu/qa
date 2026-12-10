import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeCaseModel, projectCaseModel } from '../../src/domain/case-model.mjs'
import { runPythonJson, resolvePython } from '../lib/python.mjs'
import { spawnSync } from 'node:child_process'
import { loadCaseFile, tablePath, caseFromTable } from '../lib/case-source.mjs'
import { bindCaseTable, verifyCaseBinding, definitionHash } from '../lib/case-binding.mjs'
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')

/**
 * 本文件验证的是**旧表工具链**（ai:merge → bindCaseTable → backfill_xlsx → read_xlsx）。
 *
 * 1.8 三页面改造（9273d95）把仓库的用例表换成了按任务生成的 review.xlsx，
 * 不再随仓库提供 `docs/测试用例表-1.8.1-*.xlsx`。以前这里整组 skip，等于这条链路没有夹具。
 * 现在用 `scripts/tests/case-table-fixture.py` 现造一张**只有结构、没有业务内容**的临时表：
 * 用例仍由本测试通过 merge_xlsx 写进去，夹具不自带数据、也不与断言互相背书。
 */
fs.mkdirSync(path.join(ROOT,'.tmp-verify'),{recursive:true})
const tmp=fs.mkdtempSync(path.join(ROOT,'.tmp-verify/case-contract-'))
const p=resolvePython()
assert.ok(p, '需要带 openpyxl 的 Python 才能跑旧表工具链')
// openpyxl/zipfile 写 xlsx 会落中间文件；Windows 上拿不到可写 TEMP 时它们会堆到当前目录，
// 于是仓库根会攒出 openpyxl.xxxxxx / 随机名文件。显式把 TEMP 指到系统临时目录；
// 不再指向测试目录——某些宿主会拦截工作区内的大批量删除，python 清理中间文件时被判失败。
const pyEnv={...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',TEMP:os.tmpdir(),TMP:os.tmpdir(),TMPDIR:os.tmpdir()}
const py=(script,args=[])=>spawnSync(p.cmd,[...p.pre,path.join(ROOT,script),...args],{cwd:ROOT,encoding:'utf8',env:pyEnv})

// 仓库里有真实表就用真实表，没有就用自建夹具——两条路径跑的是同一组断言。
let source=''
try{source=tablePath()}catch{
  source=path.join(tmp,'fixture-source.xlsx')
  const made=py('scripts/tests/case-table-fixture.py',['create',source])
  assert.equal(made.status,0,made.stderr)
}

const target=path.join(tmp,'original.xlsx')
const model=normalizeCaseModel({schemaVersion:2,id:'MARKET-900',module:'成果集市',title:'结构化取消验证',reqs:['REQ-331-01'],tier:'ui',prio:'P1',dimension:'positive',fingerprint:'REQ-331-01|positive|roundtrip',preconditions:['已登录'],inputs:[],
  steps:[{id:'S1',text:'打开确认弹窗',action:'open.applyDialog'},{id:'S2',text:'取消',action:'click.cancel'}],expected:[{id:'E1',text:'弹窗关闭',check:{ref:'dialog.root',pred:'hidden'}},{id:'E2',text:'停留详情页',check:{ref:'@page',pred:'urlContains',value:'/achievementfair/detail/'}}],assert:{type:'ui.expect'}})
const rows=path.join(tmp,'rows.json')
fs.writeFileSync(rows,JSON.stringify([projectCaseModel(model)]))
const setup=py('scripts/ai/merge_xlsx.py',['--source',source,'--target',target,'--rows',rows]);assert.equal(setup.status,0,setup.stderr)
const old=process.env.CASE_TABLE
process.env.CASE_TABLE=target
const runDir=path.join(tmp,'run');fs.mkdirSync(runDir)
const binding=bindCaseTable('1.8.1',runDir)
if(old===undefined)delete process.env.CASE_TABLE;else process.env.CASE_TABLE=old
const results=path.join(tmp,'results.json')
fs.writeFileSync(results,JSON.stringify({cases:{'MARKET-900':{result:'PASS',runId:'20261208-000001',durationMs:12,evidence:['trace.zip']}}}))
const backfill=()=>py('scripts/case-table/backfill_xlsx.py',['--xlsx',target,'--results',results,'--run','20261208-000001','--expected-definition',binding.definitionHash,'--snapshot',binding.snapshot])

test('新用例经过模型→xlsx→运行时保留步骤与断言关联',()=>{
  const c=loadCaseFile({file:target,refresh:true}).cases.find(c=>c.id==='MARKET-900')
  assert.equal(c.schemaVersion,2);assert.equal(c.steps[1].action,'click.cancel');assert.equal(c.assert.checks[0].pred,'hidden')
})
test('结果准确回写绑定原表，重试不重复历史',()=>{
  const first=backfill();assert.equal(first.status,0,first.stderr)
  assert.equal(verifyCaseBinding(binding,{target:true}),target)
  assert.equal(definitionHash(target),binding.definitionHash)
  const second=backfill();assert.equal(second.status,0,second.stderr)
  const saved=runPythonJson('scripts/tests/workbook-fixture.py',[target,'inspect'])
  const row=saved.rows.find(r=>r.用例编号==='MARKET-900')
  assert.equal(row.执行状态,'PASS');assert.equal(row.执行批次,'20261208-000001')
  assert.equal(saved.history.filter(r=>r[0]==='20261208-000001'&&r[1]==='MARKET-900').length,1)
  assert.notEqual(fs.readFileSync(binding.snapshot).toString('base64'),fs.readFileSync(target).toString('base64'))
})
test('工作簿锁冲突会失败，不覆盖其他写入者',()=>{
  fs.writeFileSync(target+'.qa.lock','other')
  try {assert.notEqual(backfill().status,0)}finally{fs.unlinkSync(target+'.qa.lock')}
})
test('原表文字被修改后，导入和回写均拒绝，保留修改',()=>{
  assert.equal(py('scripts/tests/workbook-fixture.py',[target,'edit','MARKET-900','预期结果','人工已修改预期']).status,0)
  assert.throws(()=>loadCaseFile({file:target,refresh:true}),/不一致/)
  assert.throws(()=>verifyCaseBinding(binding,{target:true}),/定义已变化/)
  assert.notEqual(backfill().status,0)
  const saved=runPythonJson('scripts/tests/workbook-fixture.py',[target,'inspect'])
  assert.equal(saved.rows.find(r=>r.用例编号==='MARKET-900').预期结果,'人工已修改预期')
})
test('残留锁（持有进程已退出）自动清理，连续两次回写都成功',()=>{
  // 独立目录：不碰前面用例已经写过状态、改过文字的那张表
  const dir=fs.mkdtempSync(path.join(ROOT,'.tmp-verify/case-stale-'))
  const x=path.join(dir,'stale.xlsx')
  // 夹具表只有结构，先通过 merge 写入一行，回写才有对象可更新
  const one=path.join(dir,'one.json')
  fs.writeFileSync(one,JSON.stringify([{...projectCaseModel(model),用例编号:'MARKET-001'}]))
  const merged=py('scripts/ai/merge_xlsx.py',['--source',source,'--target',x,'--rows',one])
  assert.equal(merged.status,0,merged.stderr)
  fs.writeFileSync(x+'.qa.lock','999999') // 不存在的 PID，等价于上次进程被中断
  const res=path.join(dir,'r.json')
  fs.writeFileSync(res,JSON.stringify({cases:{'MARKET-001':{result:'PASS',runId:'R-S',durationMs:1}}}))
  const run=()=>py('scripts/case-table/backfill_xlsx.py',['--xlsx',x,'--results',res,'--run','R-S'])
  const first=run();assert.equal(first.status,0,first.stderr)
  // 第二次必须也过：即便本机 unlink 被安全软件拦掉、锁文件删不掉，也要能识别成残留并继续
  const second=run();assert.equal(second.status,0,second.stderr)
  const saved=runPythonJson('scripts/tests/workbook-fixture.py',[x,'inspect'])
  assert.equal(saved.rows.find(r=>r.用例编号==='MARKET-001').执行状态,'PASS')
})
test('参数组读取真实参数值，不生成同内容的空参数实例',()=>{
  const make=(key,n)=>({...projectCaseModel(normalizeCaseModel({schemaVersion:2,id:'AI-900',module:'AI 助手',title:'参数化卡片数量',reqs:['REQ-311-01'],tier:'ui',prio:'P1',dimension:'boundary',fingerprint:'REQ-311-01|boundary|param',preconditions:[],inputs:[],steps:[{id:'S1',text:'发送推荐提问'}],expected:[{id:'E1',text:'卡片数量匹配',verifies:'ui.cardCount'}],assert:{type:'ui.cardCount',prompt:'$CORPUS.marketKeyword',exactCards:'$DATA.count'}})),参数组:key,参数数据:JSON.stringify({count:n})})
  const rowsFile=path.join(tmp,'params.json');fs.writeFileSync(rowsFile,JSON.stringify([make('one',1),make('two',2)]))
  const file=path.join(tmp,'params.xlsx');const r=py('scripts/ai/merge_xlsx.py',['--source',source,'--target',file,'--rows',rowsFile]);assert.equal(r.status,0,r.stderr)
  assert.equal(caseFromTable('AI-900',{file,param:'one',refresh:true}).assert.exactCards,1)
  assert.equal(caseFromTable('AI-900',{file,param:'two',refresh:true}).assert.exactCards,2)
  assert.throws(()=>caseFromTable('AI-900',{file}),/参数组/)
})
