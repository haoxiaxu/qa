import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { resolvePython } from '../lib/python.mjs'
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')
fs.mkdirSync(path.join(ROOT,'.tmp-verify'),{recursive:true})
const temp=fs.mkdtempSync(path.join(ROOT,'.tmp-verify/agents-'))
const run=(file,args=[])=>spawnSync(process.execPath,[file,...args],{cwd:ROOT,encoding:'utf8',windowsHide:true})
test('官方 Planner/Generator 安装后再启用 Healer，定义包含项目契约和有效 MCP 配置',()=>{
  let result=run('scripts/agents/install.mjs',['--output',temp]);assert.equal(result.status,0,result.stderr)
  const dir=path.join(temp,'.codex/agents')
  assert.ok(fs.existsSync(path.join(dir,'playwright_test_planner.toml')))
  assert.ok(fs.existsSync(path.join(dir,'playwright_test_generator.toml')))
  assert.equal(fs.existsSync(path.join(dir,'playwright_test_healer.toml')),false)
  result=run('scripts/agents/install.mjs',['--output',temp,'--with-healer']);assert.equal(result.status,0,result.stderr)
  const python=resolvePython()
  for(const name of ['planner','generator','healer']){
    const file=path.join(dir,`playwright_test_${name}.toml`)
    const parsed=spawnSync(python.cmd,[...python.pre,'-c','import tomllib,json,sys;print(json.dumps(tomllib.load(open(sys.argv[1],"rb"))))',file],{encoding:'utf8',windowsHide:true})
    assert.equal(parsed.status,0,parsed.stderr)
    const agent=JSON.parse(parsed.stdout),server=agent.mcp_servers['playwright-test']
    assert.match(agent.developer_instructions,/Repository.*contract/)
    assert.ok(server.args.includes(path.join(ROOT,'playwright.agents.config.ts')))
    assert.equal(server.env.DOTENV_CONFIG_PATH,path.join(ROOT,'.env'))
    assert.ok(server.enabled_tools.length)
  }
})
test('Planner 任务包冻结需求和用例，缺观察证据不允许进入生成',()=>{
  const index=JSON.parse(fs.readFileSync(path.join(ROOT,'docs/requirements/index.json')))
  const req=(index.requirements.find(r=>r.section==='3.3.1')||index.requirements[0]).id
  const result=run('scripts/agents/workflow.mjs',['plan','--req',req]);assert.equal(result.status,0,result.stderr)
  const dir=result.stdout.split(/\r?\n/)[0].replace('上下文包：','')
  const task=JSON.parse(fs.readFileSync(path.join(dir,'task.json')))
  assert.equal(task.stage,'planner');assert.ok(task.requirements.length);assert.ok(fs.existsSync(task.caseTable.snapshot))
  const plan={schemaVersion:1,scenarios:[{reqs:[req],dimension:'positive',title:'取消确认',steps:['打开','取消'],expected:['关闭'],observed:[]}]}
  fs.writeFileSync(path.join(dir,'plan.json'),JSON.stringify(plan))
  let generated=run('scripts/agents/workflow.mjs',['generate','--batch',dir]);assert.notEqual(generated.status,0)
  plan.scenarios[0].observed=['/achievementfair/detail/fixture，弹窗有取消按钮']
  fs.writeFileSync(path.join(dir,'plan.json'),JSON.stringify(plan))
  generated=run('scripts/agents/workflow.mjs',['generate','--batch',dir]);assert.equal(generated.status,0,generated.stderr)
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'task.json'))).stage,'generator')
})
