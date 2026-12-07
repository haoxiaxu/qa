/**
 * 用例编号侧车维护：冻结 / 校验 / 改名保留编号。
 *
 * 用法：
 *   node scripts/case-ids.mjs --freeze            # 把当前清单固化成 config/case-ids.json
 *   node scripts/case-ids.mjs --freeze --prune    # 同时删掉「标题已不在清单」的旧映射
 *   node scripts/case-ids.mjs --check             # 只校验，不改文件
 *   node scripts/case-ids.mjs --rename --module AI --from "旧标题" --to "新标题"
 *   node scripts/case-ids.mjs --rename ... --force  # 新标题已有编号时强制覆盖
 */
import { CATALOG } from '../config/case-catalog.mjs'
import { MODULE_PREFIXES } from '../config/modules.mjs'
import { IDS_FILE, keyOf, loadIdDoc, nextSeqFactory, saveIdDoc, validateIds } from './lib/case-ids.mjs'

function catalogEntries() {
  const out = []
  for (const prefix of MODULE_PREFIXES) {
    ;(CATALOG[prefix] || []).forEach((e, i) => out.push({ prefix, title: e.title, seq: i + 1, explicit: e.id }))
  }
  return out
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--freeze') out.freeze = true
    else if (k === '--check') out.check = true
    else if (k === '--rename') out.rename = true
    else if (k === '--prune') out.prune = true
    else if (k === '--force') out.force = true
    else if (k === '--module') out.module = argv[++i]
    else if (k === '--from') out.from = argv[++i]
    else if (k === '--to') out.to = argv[++i]
    else if (k === '--help' || k === '-h') out.help = true
    else throw new Error(`未知参数：${k}`)
  }
  return out
}

function freeze(prune) {
  const doc = loadIdDoc()
  const initial = Object.keys(doc.ids).length === 0
  const used = new Set(Object.values(doc.ids))
  const nextId = nextSeqFactory(used)
  const entries = catalogEntries()
  let added = 0
  let kept = 0
  for (const e of entries) {
    const key = keyOf(e.prefix, e.title)
    const existing = doc.ids[key]
    let id = existing || e.explicit
    if (!id) {
      id = initial ? `${e.prefix}-${String(e.seq).padStart(3, '0')}` : nextId(e.prefix)
      added += 1
    } else {
      kept += 1
    }
    if (!existing && used.has(id)) throw new Error(`编号冲突：${key} 想用 ${id}，但已被其他标题占用`)
    doc.ids[key] = id
    used.add(id)
  }

  let pruned = 0
  if (prune) {
    const alive = new Set(entries.map((e) => keyOf(e.prefix, e.title)))
    for (const key of Object.keys(doc.ids)) {
      if (!alive.has(key)) {
        delete doc.ids[key]
        pruned += 1
      }
    }
  }
  saveIdDoc(doc)
  console.log(
    `编号已冻结：新增 ${added}，沿用 ${kept}${pruned ? `，清理 ${pruned}` : ''}，共 ${Object.keys(doc.ids).length} 条 → ${IDS_FILE}`
  )
  if (!initial && added) console.log('  新标题使用「模块最大号 +1」，没有回收旧空号。')
}

function check() {
  const doc = loadIdDoc()
  const { problems, warnings } = validateIds(doc, catalogEntries())
  for (const w of warnings) console.warn(`  ! ${w}`)
  for (const p of problems) console.error(`  ✗ ${p}`)
  if (problems.length) return 1
  console.log(`编号侧车校验通过：${Object.keys(doc.ids).length} 条映射${warnings.length ? `，${warnings.length} 条提示` : ''}`)
  return 0
}

function rename({ module, from, to, force }) {
  if (!module || !from || !to) throw new Error('--rename 需要 --module、--from、--to')
  const doc = loadIdDoc()
  const oldKey = keyOf(module, from)
  const newKey = keyOf(module, to)
  if (!doc.ids[oldKey]) throw new Error(`映射里找不到：${oldKey}`)
  if (doc.ids[newKey] && !force) throw new Error(`新标题已有编号：${newKey} → ${doc.ids[newKey]}（确认覆盖加 --force）`)
  const id = doc.ids[oldKey]
  delete doc.ids[oldKey]
  doc.ids[newKey] = id
  saveIdDoc(doc)
  console.log(`编号保留：${id}  ${from} → ${to}`)
  console.log('  记得同步改 config/case-catalog.mjs 里的标题，再跑 npm run catalog:check')
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help || (!args.freeze && !args.check && !args.rename)) {
    console.log(
      '用法: node scripts/case-ids.mjs --freeze [--prune] | --check | --rename --module AI --from "旧" --to "新" [--force]'
    )
    return 0
  }
  if (args.freeze) freeze(args.prune)
  if (args.rename) rename(args)
  if (args.check) return check()
  return 0
}

try {
  process.exit(main())
} catch (err) {
  console.error(`编号维护失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
