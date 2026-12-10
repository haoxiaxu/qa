/**
 * 失败现场收集：给 healer 的是证据，不是文件路径。
 *
 * 旧实现只把错误摘要和页对象全文发给模型，却在提示词里要求它「依据页面文本或源码」判断；
 * 直连模式下模型读不到磁盘上的文件，于是只能按错误文案猜。
 *
 * 这里从现有取证里提取（不新建取证体系）：
 *   - reports/local/workflow-<taskId>-<runId>/evidence/<caseId>/99-failure.json
 *   - 99-failure-body.txt / 99-page.html / 99-network.json（src/fixtures/evidence-auto.ts 产出）
 *   - 执行结果里的附件路径（normalizeReport 的 evidence 字段）
 *
 * DOM 只取失败操作附近的一段：整页源码动辄 800KB，全量塞进请求既慢又会淹没关键片段。
 */
import fs from 'node:fs'
import path from 'node:path'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'

const clip = (value, max) => {
  const text = String(value || '').replace(/\u001b\[[0-9;]*m/g, '').trim()
  return text.length > max ? `${text.slice(0, max)}…（已截断）` : text
}

/** 在整页源码里定位错误提到的选择器/文案，截取前后一段；找不到就退到 body 开头。 */
function domNear(html, error) {
  if (!html) return ''
  const needles = [
    ...[...String(error || '').matchAll(/['"]([.#][\w-]{3,})['"]/g)].map((match) => match[1]),
    ...[...String(error || '').matchAll(/locator\(['"]([^'"]{3,60})['"]\)/g)].map((match) => match[1])
  ].slice(0, 3)
  for (const needle of needles) {
    const at = html.indexOf(needle)
    if (at >= 0) return html.slice(Math.max(0, at - 1800), at + 2600)
  }
  const body = html.indexOf('<body')
  const start = body >= 0 ? body : 0
  return html.slice(start, start + 5000)
}

function readText(file, max) {
  try { return clip(fs.readFileSync(file, 'utf8'), max) } catch { return '' }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

/** 每个失败用例一条证据；缺哪些现场也一并带出去，让模型能写 unknown + missing。 */
export function collectRepairEvidence({ task, run, cases, failed }) {
  const evidenceRoot = path.join(ROOT, 'reports/local', `workflow-${task.id}-${run.runId}`, 'evidence')
  return (failed || []).map((id) => {
    const testCase = (cases || []).find((item) => item.id === id) || { id }
    const result = run.results?.cases?.[id] || {}
    const caseDir = path.join(evidenceRoot, id)
    const failure = readJson(path.join(caseDir, '99-failure.json')) || {}
    const error = String(result.error || failure.errorSummary || '')
    const pageText = readText(path.join(caseDir, '99-failure-body.txt'), 3000)
    const html = readText(path.join(caseDir, '99-page.html'), 800_000)
    const dom = domNear(html, error)
    const network = readJson(path.join(caseDir, '99-network.json'))
    const attachments = Array.isArray(result.evidence) ? result.evidence : []
    const missing = []
    if (!error) missing.push('错误摘要')
    if (!pageText) missing.push('页面可见文本')
    if (!dom) missing.push('失败操作附近 DOM')
    if (!network) missing.push('相关网络请求')
    if (!attachments.length) missing.push('Playwright 附件/trace')
    return {
      caseId: id, title: testCase.title || '', assertType: testCase.assert?.type || '',
      error: clip(error, 2500), url: String(failure.url || result.url || ''),
      pageText, dom, network: Array.isArray(network) ? network.slice(-20) : network,
      attachments, missing
    }
  })
}
