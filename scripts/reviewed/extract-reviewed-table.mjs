/**
 * 从审核表源数据（config/three-page-cases）抽取指定审核编号的用例表三列。
 *
 * 为什么需要：spec 已经改成「只写编号、断言在清单里」，而清单里的 table（步骤/输入/预期）
 * 是给用例表看的原始事实。把「清单」和「审核表源数据」对齐由这个脚本保证：
 *   node scripts/reviewed/extract-reviewed-table.mjs PROMOTION-001 PR-02
 * 输出 JSON，供 config/case-catalog.mjs 粘贴使用（避免手抄，手抄就会出现两份事实源）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { THREE_PAGE_CASES } from '../../config/three-page-cases/index.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const wanted = process.argv.slice(2).filter((a) => a !== '--json')

const mapFile = path.join(ROOT, 'config', 'reviewed-id-map.json')
const map = JSON.parse(fs.readFileSync(mapFile, 'utf8')).map || {}

const byAutoId = new Map(THREE_PAGE_CASES.map((c) => [c.id, c]))
const out = {}
for (const autoId of wanted) {
  const sourceId = Object.keys(map).find((k) => map[k] === autoId)
  const c = sourceId ? byAutoId.get(sourceId) : null
  out[autoId] = c
    ? { sourceId, title: c.title, steps: c.steps, inputs: c.inputs, expected: c.expected, pre: c.pre, note: c.note }
    : { error: `审核表源数据里找不到自动化编号 ${autoId}` }
}
console.log(JSON.stringify(out, null, 2))
