import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { caseIdOfTitle } from './case-id.mjs'
export const digest = (data) => createHash('sha256').update(data).digest('hex')
const ignored = new Set(['node_modules','.git','.codex','.tmp-verify','_tmp','reports','test-results','logs','log4j2','archive','__pycache__','.runtime','.venv','.npm-cache','.playwright-mcp'])
// 根目录的运行日志不属于源码，也不受任何阶段控制：沙箱/宿主会持续往里追加。
// 不排除它，任何一个阶段跑过一次都会被判成「AI 修改了本阶段不允许的文件」。
const ignoredFiles = new Set(['debug.log'])
export function repairBaseline(root) {
  const files={}
  function walk(dir){
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      if(ignored.has(e.name)||e.name.startsWith('.env'))continue
      if(ignoredFiles.has(e.name))continue
      const absolute=path.join(dir,e.name),relative=path.relative(root,absolute).replace(/\\/g,'/')
      // xlsx 回写/取数属于报告后处理，不参与用例执行，改它不该顶掉审核锚点
      if(relative.startsWith('scripts/case-table/'))continue
      if(e.isDirectory()){walk(absolute);continue}
      if(e.isSymbolicLink())throw new Error(`修复基线不接受链接：${relative}`)
      if(/\.xlsx$/.test(relative)||/^docs\/(results-|maintainability-report)/.test(relative))continue
      const content=fs.readFileSync(absolute)
      files[relative]={hash:digest(content),...(allowedRepairPath(relative)?{content:content.toString('utf8')}: {})}
    }
  }
  walk(root);return files
}
export const allowedRepairPath=(p)=>/^src\/pages\/[^/]+\.ts$/.test(p)||p==='src/fixtures/wait.ts'
const strip=(s)=>s.replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'')
export function validateRepairChanges(before,after){
  const errors=[],changed=[]
  for(const file of new Set([...Object.keys(before),...Object.keys(after)])){
    if(before[file]?.hash===after[file]?.hash)continue
    changed.push(file)
    if(!allowedRepairPath(file)||!before[file]||!after[file]){errors.push(`禁止修改/增删：${file}`);continue}
    const old=strip(before[file].content||''),current=strip(after[file].content||'')
    for(const pattern of [/\b(?:test|info|testInfo)\.(?:skip|fixme|fail|only)\s*\(/g,/force\s*:\s*true/g,/timeout\s*:\s*0\b/g,/\bcatch\b/g]){
      if([...current.matchAll(pattern)].length>[...old.matchAll(pattern)].length)errors.push(`${file} 新增跳过、吞错或强制绕过逻辑`)
    }
    const assertions=/\b(?:expect|must[A-Z]\w*|should[A-Z]\w*)\s*\(|\.to[A-Z]\w*\s*\(/g
    if([...current.matchAll(assertions)].length<[...old.matchAll(assertions)].length)errors.push(`${file} 删除了页面断言`)
  }
  if(!changed.length)errors.push('没有修复变更，不能声称完成修复')
  return {errors,changed}
}
export function reportCases(report){
  const found=new Map()
  function visit(suite){for(const spec of suite.specs||[]){
    const id=caseIdOfTitle(spec.title);if(!id)continue
    const tests=spec.tests||[]
    const passed=Boolean(spec.ok)&&tests.length>0&&tests.every(t=>t.status==='expected'&&(t.results||[]).length===1&&t.results[0].status==='passed')
    const prev=found.get(id);found.set(id,{passed:passed&&(prev?.passed??true),title:spec.title})
  }for(const child of suite.suites||[])visit(child)}
  for(const suite of report.suites||[])visit(suite)
  return found
}
export function verifyRepairReport(report,requiredIds){
  const cases=reportCases(report),errors=[]
  if(report.errors?.length)errors.push('修复后报告包含运行错误')
  for(const id of requiredIds)if(!cases.get(id)?.passed)errors.push(`${id} 未在修复后真实通过（跳过、预期失败和重试不算修复通过）`)
  return errors
}
