import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { loadIndex, currentCases } from '../ai/lib.mjs'
import { tablePath } from '../lib/case-source.mjs'
import { UI_REFS, UI_ACTION_NAMES } from '../../config/ui-contract.mjs'
import { ORACLE_TYPES } from '../../config/oracles.mjs'
import { EXPECT_PREDICATES } from '../../config/expects.mjs'
import { referenceProviders, CASE_ENV_KEYS } from '../../src/data/references.mjs'
import { bindCaseTable, verifyCaseBinding } from '../lib/case-binding.mjs'
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')
const args=process.argv.slice(2),command=args[0]
const option=(name)=>{const i=args.indexOf('--'+name);return i<0?'':args[i+1]||''}
const read=(p)=>JSON.parse(fs.readFileSync(p,'utf8'))
function fail(message){throw new Error(message)}
function inside(p){const absolute=path.resolve(ROOT,p),relative=path.relative(ROOT,absolute);if(relative.startsWith('..')||path.isAbsolute(relative))fail('任务目录必须位于工程内');return absolute}
function request(dir,role,task){
  fs.writeFileSync(path.join(dir,'task.json'),JSON.stringify(task,null,2)+'\n')
  fs.writeFileSync(path.join(dir,'request.md'),`请使用 playwright_test_${role} 智能体。\n\n先阅读 agents/README.md 和本目录 task.json，然后遵守 agents/policies/${role}.md。\n工作目录：${ROOT}\n任务目录：${dir}\n`)
  console.log(`上下文包：${dir}\n请在 Codex 中执行：${fs.readFileSync(path.join(dir,'request.md'),'utf8')}`)
  if(args.includes('--execute')){
    const executable=process.env.CODEX_BIN||(process.platform==='win32'?'codex.exe':'codex')
    const r=spawnSync(executable,['exec','--cd',ROOT,'--output-last-message',path.join(dir,`${role}-response.txt`),'-'],{cwd:ROOT,input:fs.readFileSync(path.join(dir,'request.md'),'utf8'),stdio:['pipe','inherit','inherit'],windowsHide:true})
    if(r.error)throw r.error
    if(r.status!==0)process.exit(r.status??1)
  }
}
if(command==='plan'){
  const ids=option('req').split(',').filter(Boolean)
  if(!ids.length)fail('用法：npm run agents:plan -- --req REQ-331-01[,REQ-...] [--execute]')
  const index=loadIndex(),requirements=index.requirements.filter(r=>ids.includes(r.id))
  if(requirements.length!==new Set(ids).size)fail('存在未知需求编号')
  const dir=path.join(ROOT,'reports/agents',`${Date.now()}-plan`);fs.mkdirSync(dir,{recursive:true})
  const cases=currentCases().filter(c=>c.reqs.some(r=>ids.includes(r)))
  const providers=referenceProviders()
  const task={schemaVersion:1,stage:'planner',requirements,cases:cases.map(c=>({id:c.id,title:c.title,dimension:c.dimension,assertType:c.assert?.type})),sourceTable:tablePath(),caseTable:bindCaseTable('1.8.1',dir),
    contract:{refs:UI_REFS,actions:UI_ACTION_NAMES,oracles:ORACLE_TYPES,predicates:EXPECT_PREDICATES,dataKeys:{CORPUS:Object.keys(providers.CORPUS),PARAM:Object.keys(providers.PARAM),SAMPLE:Object.keys(providers.SAMPLE),ENV:CASE_ENV_KEYS}},allowWrite:false}
  request(dir,'planner',task)
}else if(command==='generate'){
  const dir=inside(option('batch')||fail('缺少 --batch <Planner任务目录>'))
  const task=read(path.join(dir,'task.json'))
  if(!['planner','generator'].includes(task.stage))fail('任务阶段不允许生成')
  verifyCaseBinding(task.caseTable)
  verifyCaseBinding(task.caseTable,{target:true})
  const plan=read(path.join(dir,'plan.json')),known=new Set(task.requirements.map(r=>r.id))
  if(plan.schemaVersion!==1||!Array.isArray(plan.scenarios)||!plan.scenarios.length)fail('Planner 未提供有效 plan.json')
  for(const s of plan.scenarios){
    if(typeof s.title!=='string'||!s.title.trim())fail('场景缺少标题')
    if(!Array.isArray(s.reqs)||!s.reqs.length||s.reqs.some(id=>!known.has(id)))fail('规划场景使用未知需求')
    if(!Array.isArray(s.steps)||!s.steps.length||!Array.isArray(s.expected)||!s.expected.length||!Array.isArray(s.observed)||!s.observed.length)fail('场景缺少步骤、预期或真实观察证据')
    if([...s.steps,...s.expected,...s.observed].some(x=>typeof x!=='string'||!x.trim()))fail('规划步骤、预期和观察必须为非空字符串')
    if(!['positive','boundary','exception','permission','idempotent','consistency','tracking','visual'].includes(s.dimension))fail('场景缺少显式测试维度')
  }
  for(const req of known)if(!plan.scenarios.some(s=>s.reqs.includes(req)))fail(`规划遗漏需求 ${req}`)
  fs.copyFileSync(path.join(ROOT,'agents/policies/generator.md'),path.join(dir,'prompt.md'))
  request(dir,'generator',{...task,stage:'generator',plan,requirements:task.requirements})
}else fail('命令：plan --req <需求编号>；generate --batch <任务目录>')
