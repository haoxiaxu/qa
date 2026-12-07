/**
 * 用例编号侧车映射：`config/case-ids.json` 把「模块前缀 + 标题」固定到一个编号。
 *
 * 为什么不用在清单里逐条写 id：
 *   169 条用例逐条加 `id` 会把清单变成编号表，新增/改标题都要动两处；
 *   侧车把「编号稳定性」从清单结构里解耦，清单仍然只描述业务。
 *
 * 规则：
 *   - 显式 `e.id` 仍最优先（临时特例用）；
 *   - 其次查侧车映射；
 *   - 映射里没有的新标题，取该模块当前最大号 +1，绝不回收空号；
 *   - 侧车文件不存在时退回旧的「按出现顺序编号」，保证首次 clone 可用。
 *
 * 编号一旦 freeze 就不要再手改；改标题用 `ids:rename` 保留原号，
 * 否则「换标题」会被当成「删旧建新」，历史结果与台账都会对不上。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isValidCaseId } from './case-id.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const IDS_FILE = path.join(ROOT, 'config', 'case-ids.json')

export function keyOf(prefix, title) {
  return `${prefix}|${String(title || '').trim()}`
}

export function loadIdDoc() {
  if (!fs.existsSync(IDS_FILE)) return { version: 1, ids: {} }
  const doc = JSON.parse(fs.readFileSync(IDS_FILE, 'utf8'))
  return { version: doc.version || 1, ids: doc.ids || {} }
}

export function saveIdDoc(doc) {
  const ordered = Object.fromEntries(Object.entries(doc.ids).sort(([a], [b]) => a.localeCompare(b, 'zh')))
  fs.writeFileSync(
    IDS_FILE,
    `${JSON.stringify({ version: doc.version || 1, comment: '用例编号侧车映射：PREFIX|标题 → 编号。新增用 ids:freeze，改标题用 ids:rename，不要手改编号。', ids: ordered }, null, 2)}\n`,
    'utf8'
  )
}

/** 从已用编号里推出每个前缀的下一个可用号（不回收空号） */
export function nextSeqFactory(usedIds) {
  const max = new Map()
  for (const id of usedIds) {
    const m = /^([A-Z]{2,10})-(\d{2,3})$/.exec(id)
    if (!m) continue
    max.set(m[1], Math.max(max.get(m[1]) || 0, Number(m[2])))
  }
  return (prefix) => {
    const n = (max.get(prefix) || 0) + 1
    max.set(prefix, n)
    return `${prefix}-${String(n).padStart(3, '0')}`
  }
}

/**
 * 校验侧车：编号合法/唯一/前缀一致；目录与映射是否对齐。
 * @param {{prefix:string,title:string}[]} entries 清单展开顺序（未分配编号）
 */
export function validateIds(doc, entries) {
  const problems = []
  const warnings = []
  const seen = new Map()
  for (const [key, id] of Object.entries(doc.ids)) {
    const [prefix] = key.split('|')
    if (!isValidCaseId(id)) problems.push(`${key}: 编号不合法（${id}）`)
    if (!id.startsWith(`${prefix}-`)) problems.push(`${key}: 编号前缀与模块 ${prefix} 不一致（${id}）`)
    if (seen.has(id)) problems.push(`${id}: 编号重复（${seen.get(id)} 与 ${key}）`)
    seen.set(id, key)
  }

  const catalogKeys = new Set(entries.map((e) => keyOf(e.prefix, e.title)))
  for (const key of Object.keys(doc.ids)) {
    if (!catalogKeys.has(key)) {
      warnings.push(`映射里的标题已不在清单：${key} → ${doc.ids[key]}（改标题请用 ids:rename，确认删除用 ids:freeze --prune）`)
    }
  }
  for (const e of entries) {
    const key = keyOf(e.prefix, e.title)
    if (!doc.ids[key]) {
      warnings.push(`清单标题没有固定编号：${key}（运行 npm run ids:freeze 固化）`)
    }
  }
  return { problems, warnings }
}
