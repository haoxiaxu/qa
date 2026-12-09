import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { repairBaseline, validateRepairChanges, reportCases, verifyRepairReport, digest } from '../lib/repair-policy.mjs'
import { verifyCaseBinding } from '../lib/case-binding.mjs'
import { runQaAgent } from '../lib/qa-ai.mjs'
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')
const args=process.argv.slice(2),command=args[0]
const option=(name)=>{const i=args.indexOf('--'+name);return i<0?'':args[i+1]||''}
const read=(p)=>JSON.parse(fs.readFileSync(p,'utf8'))
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n')
function runDirectory(id){if(!/^\d{8}-\d{6}$/.test(id))throw new Error('批次号不合法');return path.join(ROOT,'reports/runs',id)}
function evidence(dir){return Object.fromEntries(['results.json','manifest.json','plan.json'].map(name=>[name,digest(fs.readFileSync(path.join(dir,name)))]))}
if(command==='prepare'){
  const runId=option('run'),runDir=runDirectory(runId),plan=read(path.join(runDir,'plan.json'))
  verifyCaseBinding(plan.caseTable)
  const report=read(path.join(runDir,'results.json'))
  const failedIds=[...reportCases(report)].filter(([,v])=>!v.passed).map(([id])=>id)
  if(!failedIds.length)throw new Error('该批次没有需要修复的失败用例')
  const dir=path.join(ROOT,'reports/agents',`${Date.now()}-heal`);fs.mkdirSync(dir,{recursive:true})
  for(const name of ['results.json','manifest.json','plan.json'])fs.copyFileSync(path.join(runDir,name),path.join(dir,'original-'+name))
  const task={schemaVersion:1,stage:'healer',runId,runDir,failedIds,caseTable:plan.caseTable,baseUrl:plan.baseUrl,version:plan.version,originalEvidence:evidence(runDir),baseline:repairBaseline(ROOT)}
  write(path.join(dir,'task.json'),task)
  fs.writeFileSync(path.join(dir,'request.md'),`请使用 playwright_test_healer，先读 agents/README.md、agents/policies/healer.md 和本目录 task.json。\n失败编号：${failedIds.join(', ')}\n只能修复页面定位/等待。修复后通过 qa:run 建立独立新批次，并运行：\nnode scripts/agents/healer.mjs verify --batch ${JSON.stringify(dir)} --run <修复后批次>\n`)
  console.log(fs.readFileSync(path.join(dir,'request.md'),'utf8'))
  if (args.includes('--execute')) await runQaAgent({ role: 'healer', taskDir: dir })
}else if(command==='verify'){
  const dir=path.resolve(ROOT,option('batch')),relative=path.relative(path.join(ROOT,'reports/agents'),dir)
  if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('修复任务必须位于 reports/agents')
  const task=read(path.join(dir,'task.json'))
  if(task.stage!=='healer'||!task.failedIds?.length)throw new Error('不是有效的 Healer 任务')
  const errors=[]
  if(option('run')===task.runId)errors.push('修复前后必须使用不同批次')
  const original=evidence(task.runDir)
  if(JSON.stringify(original)!==JSON.stringify(task.originalEvidence))errors.push('修复前证据被修改')
  const changed=validateRepairChanges(task.baseline,repairBaseline(ROOT));errors.push(...changed.errors)
  try{verifyCaseBinding(task.caseTable);verifyCaseBinding(task.caseTable,{target:true})}catch(e){errors.push(e.message)}
  const newDir=runDirectory(option('run')),plan=read(path.join(newDir,'plan.json')),run=read(path.join(newDir,'run.json'))
  if(plan.baseUrl!==task.baseUrl||plan.version!==task.version||plan.caseTable?.definitionHash!==task.caseTable.definitionHash)errors.push('修复后环境/用例定义与修复前不一致')
  if(run.resultsSync?.table!=='ok'||run.resultsSync?.results!=='ok')errors.push('修复后批次尚未完成原表回写')
  errors.push(...verifyRepairReport(read(path.join(newDir,'results.json')),task.failedIds))
  const result={at:new Date().toISOString(),originalRun:task.runId,repairedRun:option('run'),accepted:errors.length===0,changed:changed.changed,errors}
  write(path.join(dir,'repair-verification.json'),result)
  console.log(JSON.stringify(result,null,2));if(errors.length)process.exitCode=1
}else throw new Error('命令：prepare --run <失败批次>；verify --batch <修复任务目录> --run <新批次>')
