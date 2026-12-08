/** Install official Playwright definitions, then append repository-specific contracts. */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')
const args=process.argv.slice(2)
const outputIndex=args.indexOf('--output')
const outputRoot=outputIndex<0?ROOT:path.resolve(ROOT,args[outputIndex+1]||'')
const outputRelative=path.relative(ROOT,outputRoot)
if(outputRelative.startsWith('..')||path.isAbsolute(outputRelative))throw new Error('--output 必须在工程目录内')
fs.mkdirSync(outputRoot,{recursive:true})
const stage=args.includes('--with-healer')?'all':'generation'
const backup=path.join(ROOT,'reports/agents/install',new Date().toISOString().replace(/[:.]/g,'-'))
const destination=path.join(outputRoot,'.codex/agents')
const names=['playwright_test_planner','playwright_test_generator','playwright_test_healer']
for(const name of names){const f=path.join(destination,name+'.toml');if(fs.existsSync(f)){fs.mkdirSync(backup,{recursive:true});fs.copyFileSync(f,path.join(backup,name+'.toml'))}}
const result=spawnSync(process.execPath,[path.join(ROOT,'node_modules/playwright/cli.js'),'init-agents','--loop=codex','--config',path.join(ROOT,'playwright.agents.config.ts'),'--project','agents'],{cwd:outputRoot,stdio:'inherit',windowsHide:true,env:{...process.env,PW_STATIC:'1'}})
if(result.status!==0)process.exit(result.status??1)
for(const name of names){
  const file=path.join(destination,name+'.toml')
  if(name.endsWith('_healer')&&stage!=='all'){
    // Generation stage does not activate healer. Preserve its generated definition for the later stage.
    fs.mkdirSync(backup,{recursive:true});fs.renameSync(file,path.join(backup,name+'.generated.toml'));continue
  }
  const role=name.replace('playwright_test_','')
  let content=fs.readFileSync(file,'utf8')
  const policy=fs.readFileSync(path.join(ROOT,'agents/policies',role+'.md'),'utf8')
  const marker='developer_instructions = """'
  if(!content.includes(marker))throw new Error('Playwright agent TOML 格式发生变化，请更新安装器')
  content=content.replace(marker,marker+'\n'+policy.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'\n\n')
  // Use the installed CLI and absolute config, independent of the agent's current directory.
  content=content.replace(/^command = .*$/m,`command = ${JSON.stringify(process.execPath)}`)
  content=content.replace(/^args = .*$/m,`args = ${JSON.stringify([path.join(ROOT,'node_modules/playwright/cli.js'),'run-test-mcp-server','--config',path.join(ROOT,'playwright.agents.config.ts')])}`)
  content+=`\nenv = { DOTENV_CONFIG_PATH = ${JSON.stringify(path.join(ROOT,'.env'))} }\n`
  fs.writeFileSync(file,content,'utf8')
}
console.log(`已安装 ${stage==='all'?'Planner / Generator / Healer':'Planner / Generator'}。用 agents:plan 创建上下文包；新增定义需要重新载入项目。`)
