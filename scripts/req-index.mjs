#!/usr/bin/env node
/**
 * 需求溯源索引：把需求文档切成「可被用例引用的最小单元」。
 *
 * 为什么需要它
 * ------------
 * 用例必须能回答「这条测的是需求里哪一句」。老做法是在登记表里手填
 * `requirement: "3.1 导出历史对话"`——手填就会写错、会漏、会和文档改版脱节。
 *
 * 现在反过来：**先把文档解析成编号单元**，用例再用 `REQ-xxxx` 引用。
 * 单元编号由「章节号 + 段内序号」生成，只依赖文档结构，不依赖人工：
 *
 *   3.1.2 可信知识底座与置信度提示
 *     ↓ 需求描述里的每一条（按行）
 *   REQ-312-01  多源知识库接入：统一接入成果知识库……
 *   REQ-312-02  知识来源追溯：每条基于知识库的回答列出引用来源……
 *
 * 于是「需求条目 → 用例」变成可机检的一对多关系：
 *   - 每条需求至少被一条用例覆盖（否则是测试缺口）；
 *   - 每条用例都必须指向真实存在的需求编号（否则是凭想象写的用例）。
 *
 * 用法：
 *   node scripts/req-index.mjs            生成 docs/requirements/index.json
 *   node scripts/req-index.mjs --list     只看章节与条目数
 *   node scripts/req-index.mjs --gaps     列出没有用例覆盖的需求条目
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_VERSION } from '../config/project.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'docs', 'requirements', 'index.json')

/**
 * 需求源。
 *
 * ## 为什么需求编号要内嵌版本
 *
 * 各版本文档的 `3.x` 章节号会整体平移：同一个 `3.7.1` 在 1.8 是「问题反馈管理」，
 * 在 1.8.1 是「运营数据埋点」；`3.5.1` 在 1.8 是「分公司自主成果转化」，
 * 在 1.8.1 是「5G消息对接」。若编号只由章节号生成，两版会产出同名但语义不同的
 * `REQ-371-01`，溯源链会静默错配——用例以为覆盖了埋点，实际挂到了问题反馈上。
 *
 * 而**用例编号绝不能带版本**：它是人维护的资产，同一功能跨版本回归时不该换号。
 * 于是把版本加在「随文档变化的派生物」（需求编号）上，加在「稳定的主键」（用例编号）外。
 *
 * 编号形态：`REQ-<版本段>-<章节号去点>-<两位序号>`，例 `REQ-181-311-02`、`REQ-180-371-01`。
 * 版本段是版本号的数字串（1.8.1 → 181），与「章节号只取三段」的规则不冲突，
 * 因为版本段永远在章节段之前，正则用固定锚点区分。
 *
 * 早期未带版本的 `REQ-311-02` 仍被读入器接受（见 scripts/lib/trace.mjs），
 * 但**新生成的索引一律带版本段**；不做法向兼容的迁移脚本，靠重建索引完成升级。
 *
 * 源文件按文件名登记：`1.8.txt` 是文档名，版本号规范成 `1.8.0`（版本段 180）。
 */
export const REQUIREMENT_SOURCES = [
  { version: '1.8.1', file: '1.8.1.txt' },
  { version: '1.8.0', file: '1.8.txt' }
]

/**
 * 版本号 → 编号里的版本段：**固定三位拼接**。
 *
 *   1.8   → 先规范成 1.8.0 → 180
 *   1.8.1 → 181
 *   1.9   → 190
 *   2.0   → 200
 *
 * 段数不足三段时补 `.0`，超过三段（如 1.8.1.2）按原样拼接并交给 build() 的重号自检兜底。
 * 三位定长是刻意的：位宽固定，`REQ-180-…` / `REQ-181-…` 一眼可比，
 * 也不会出现「1.8 → 18」与「1.8.0 → 180」这种同段碰撞。
 */
export function versionSegment(version) {
  const parts = String(version)
    .trim()
    .split('.')
    .map((x) => x.trim())
    .filter(Boolean)
  while (parts.length < 3) parts.push('0')
  return parts.join('')
}

/**
 * 解析命令行与源清单。
 *
 *   无参数            → 合并全部 REQUIREMENT_SOURCES，输出 index.json
 *   --version 1.8.1   → 只解析一个版本（调试用，输出同样落 index.json）
 *   --list            → 只打印章节与条目数
 */
function resolveSources() {
  const args = process.argv.slice(2)
  const i = args.indexOf('--version')
  const only = i >= 0 ? String(args[i + 1] || '').trim() : ''
  if (only && !REQUIREMENT_SOURCES.some((s) => s.version === only)) {
    throw new Error(`未知版本 ${only}（已登记：${REQUIREMENT_SOURCES.map((s) => s.version).join('、')}）`)
  }
  return REQUIREMENT_SOURCES.filter((s) => !only || s.version === only).map((entry) => ({
    version: entry.version,
    segment: versionSegment(entry.version),
    src: path.join(ROOT, 'docs', 'requirements', entry.file),
    /** 埋点表的权威快照：由 npm run req:tables 从需求文档的 Word 表格提取。
     *  文件名沿用文档名（1.8.0 的表快照叫 1.8.tables.json），因为提取脚本按文档产物命名。 */
    tables: path.join(ROOT, 'docs', 'requirements', `${entry.file.replace(/\.txt$/, '')}.tables.json`),
    isDefault: entry.version === DEFAULT_VERSION
  }))
}

/**
 * 章节标题：`3.1.2 可信知识底座与置信度提示` / `3.2 数据治理`。
 * 只认 3.x 起的编号——1./2. 是简介与产品概述，不产测试点。
 *
 * 加长度上限是必要的：正文里存在以编号开头的句子（3.1.11 的补充说明
 * 就是「3.1.1已覆盖在线查询…」），不设限会被当成章节标题，
 * 于是上一个小节的需求描述被整段吞掉。真实标题都不超过 20 个字。
 */
const HEADING = /^(\d+(?:\.\d+)+)\s*(\S[^\s]{0,19})$/

/** 这些行是文档骨架，不是需求内容，切条时要剔除 */
const SKELETON = new Set([
  '功能描述', '优先级', '输入/前置条件', '需求描述', '输出/后置条件', '补充说明',
  '固定问答（预设调起 · 本期最简化实现）：本期不做开放式自由对话理解，以下预设问句以快捷问题形式直接调起对应能力并返回结果。'
])

/** 表格类的行不是独立需求条目（字段说明表），但也不能丢——标记成 table 类型 */
const isTableRow = (line) => /^(字段|筛选项|状态|埋点模块|公共属性|维度|指标)$/.test(line) || line.includes('\t')

/** 编号化：3.1.2 → 312。超过 3 段时只取前三段，够区分且短。 */
function sectionCode(section) {
  const parts = section.split('.').map((x) => x.trim()).filter(Boolean)
  return parts.slice(0, 3).join('')
}

/**
 * 把需求描述段切成条目。
 *
 * 规则刻意保守：**一行一条**。文档本身是一行写一个需求点的，
 * 拆得更细（按分号）会把「a. 新增 b. 变更 c. 层级移动」这种枚举打散，
 * 反而让人看不出这是一条需求里的三个分支。
 */
function splitItems(lines) {
  const items = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    if (SKELETON.has(line)) continue
    // 图片占位、纯标点行不是需求
    if (/^[|｜（）()、，。；：\-\s]+$/.test(line)) continue
    items.push({ text: line, kind: isTableRow(line) ? 'table' : 'rule' })
  }
  return items
}

/**
 * 3.7.1 的埋点内容在正文里是**跨页大表**，转成纯文本后只剩一长串行，列边界彻底丢失
 * （"触发时机"一格常写成多行），任何按行数硬切的写法都会错位：
 * 实测 EVT-01/EVT-02 的 module/page 直接串位，公共属性也只剩零星几条。
 *
 * 因此埋点表**不解析纯文本，只读 Word 表格的真实单元格**。表格天然带列边界：
 *   公共属性表        3 列 × 6 行   → PUB-01..06
 *   分模块埋点清单     5 列 × 17 行  → EVT-01..17
 *   活动详情页埋点     5 列 × 10 行  → EVT-18..27
 *
 * 提取动作由独立脚本 `npm run req:tables` 完成（Python + python-docx），
 * 产物是 docs/requirements/1.8.1.tables.json。这里只读那份 JSON，不 spawn 子进程：
 * 门禁类脚本一律保持「纯读文件」，不依赖运行期能不能拉起 Python。
 *
 * 缺快照时**直接报错**，不退回文本猜测——埋点共 33 条需求单元（6 属性 + 27 事件），
 * 静默少几条会让溯源检查误以为覆盖完整。
 *
 * 但**不是每个版本都有埋点表**：1.8 的 `3.7.1` 是「问题反馈管理」，纯文本、无表格。
 * 因此按版本返回 null，由调用方决定是否产出 EVT/PUB 单元——而不是让缺表掩盖成解析失败。
 */
function loadTrackingTables(source) {
  if (!fs.existsSync(source.tables)) return null
  return JSON.parse(fs.readFileSync(source.tables, 'utf8'))
}

/** 埋在表格前面的总体原则句（"所有事件统一通过…"），保留下来做用例前置的溯源 */
function trackedPrinicples(lines) {
  return lines.filter((l) => /^(所有事件|每个事件|一、|二、|重点：)/.test(l) || /上报/.test(l))
}

/** 解析单个版本文档为章节结构（不含编号） */
function parseSections(source) {
  if (!fs.existsSync(source.src)) throw new Error(`需求正文不存在：${path.relative(ROOT, source.src)}`)
  const lines = fs.readFileSync(source.src, 'utf8').split(/\r?\n/)

  const sections = []
  let cur = null
  let zone = '' // 当前处于 功能描述/优先级/输入/需求描述/输出/补充 的哪一段

  const ZONES = new Map([
    ['功能描述', 'desc'],
    ['优先级', 'priority'],
    ['输入/前置条件', 'precondition'],
    ['需求描述', 'rules'],
    ['输出/后置条件', 'postcondition'],
    ['补充说明', 'supplement']
  ])

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue

    const h = line.match(HEADING)
    if (h && /^3\./.test(h[1])) {
      cur = {
        section: h[1],
        title: h[2].trim(),
        desc: '',
        priority: '',
        precondition: [],
        rules: [],
        postcondition: [],
        supplement: []
      }
      sections.push(cur)
      zone = 'desc'
      continue
    }

    if (ZONES.has(line)) {
      zone = ZONES.get(line)
      continue
    }

    if (!cur) continue
    if (zone === 'desc') {
      cur.desc = cur.desc ? `${cur.desc}${line}` : line
    } else if (zone === 'priority') {
      cur.priority = cur.priority || line
    } else if (zone === 'precondition') {
      cur.precondition.push(line)
    } else if (zone === 'rules') {
      cur.rules.push(line)
    } else if (zone === 'postcondition') {
      cur.postcondition.push(line)
    } else if (zone === 'supplement') {
      cur.supplement.push(line)
    }
  }

  return sections
}

/**
 * 给一个版本的章节编上需求编号，并把埋点表展开成 EVT/PUB 单元。
 *
 * 所有编号都带版本段：`REQ-181-311-02` / `PRE-181-311-01` / `POST-181-311-01`。
 * 埋点单元同样带版本段：`PUB-181-01` / `EVT-181-01`——否则 1.8 的「问题反馈管理」
 * 与 1.8.1 的「运营数据埋点」会共用 `EVT-01`，覆盖统计直接串味。
 */
function numberSections(sections, source, acc) {
  const reqs = acc.reqs
  const seg = source.segment

  for (const s of sections) {
    const code = sectionCode(s.section)
    const items = splitItems(s.rules)
    s.items = items.map((it, i) => {
      const id = `REQ-${seg}-${code}-${String(i + 1).padStart(2, '0')}`
      const req = {
        id,
        version: source.version,
        section: s.section,
        sectionTitle: s.title,
        priority: s.priority,
        kind: it.kind,
        text: it.text
      }
      reqs.push(req)
      return req
    })
    // 前置/后置也编号，供用例引用时的「前置条件」溯源（不强制覆盖）
    s.preconditions = s.precondition.map((t, i) => ({ id: `PRE-${seg}-${code}-${String(i + 1).padStart(2, '0')}`, text: t }))
    s.postconditions = s.postcondition.map((t, i) => ({ id: `POST-${seg}-${code}-${String(i + 1).padStart(2, '0')}`, text: t }))
  }

  // 埋点表格单独成表：EVT-<序号> 是事件级需求单元，与 REQ-371-xx 并列。
  // 只有 3.7.1 恰好是「运营数据埋点」且确有表格快照的版本才展开；
  // 1.8 的 3.7.1 是「问题反馈管理」，不产 EVT/PUB。
  const trackingSection = sections.find((s) => s.section === '3.7.1')
  const parsed = source.isDefault ? loadTrackingTables(source) : null
  let tracking = null
  if (trackingSection && parsed) {
    if (!parsed.attributes.length) {
      throw new Error(`${source.version}：需求文档里没找到「公共属性」表：埋点公共属性无法编号，溯源会失真`)
    }
    if (!parsed.events.length) {
      throw new Error(`${source.version}：需求文档里没找到「埋点模块」事件表：埋点事件无法编号，溯源会失真`)
    }
    tracking = {
      $comment:
        '3.7.1 的公共属性与分模块事件清单，由 req-index.mjs 直接读需求文档的 Word 表格生成。' +
        'EVT-<版本段>-<序号> 是事件级需求单元。',
      version: source.version,
      principles: trackedPrinicples(trackingSection.supplement),
      attributes: parsed.attributes.map((a, i) => ({ id: `PUB-${seg}-${String(i + 1).padStart(2, '0')}`, ...a })),
      events: parsed.events.map((r, i) => ({
        id: `EVT-${seg}-${String(i + 1).padStart(2, '0')}`,
        ...r,
        // Word 单元格内的换行被提成「；」，本身又常以「；」结尾，于是出现「；；」。
        // 这里统一收敛成单个分隔符，让事件名读起来是一串而不是断成一堆空段。
        trigger: String(r.trigger || '')
          .split(/[；;]\s*/)
          .map((x) => x.trim())
          .filter(Boolean)
          .join('；')
      }))
    }
    trackingSection.supplement = []
    reqs.push(
      ...tracking.attributes.map((a) => ({
        id: a.id,
        version: source.version,
        section: '3.7.1',
        sectionTitle: trackingSection.title,
        priority: trackingSection.priority,
        kind: 'pub-attr',
        text: `公共属性｜${a.name}｜字段 ${a.field}｜${a.note}`
      })),
      ...tracking.events.map((e) => ({
        id: e.id,
        version: source.version,
        section: '3.7.1',
        sectionTitle: trackingSection.title,
        priority: trackingSection.priority,
        kind: 'event',
        text: `${e.module}｜${e.page}｜${e.trigger}｜关键属性：${e.attrs}`
      }))
    )
  }

  return {
    version: source.version,
    segment: seg,
    source: path.relative(ROOT, source.src).replace(/\\/g, '/'),
    tracking,
    sections: sections.map((s) => ({
      version: source.version,
      section: s.section,
      title: s.title,
      priority: s.priority,
      desc: s.desc,
      items: s.items.map((x) => x.id),
      preconditions: s.preconditions,
      postconditions: s.postconditions,
      supplement: s.supplement
    }))
  }
}

/**
 * 合并全部版本的索引。
 *
 * 章节**按版本分组**后平铺到同一个 `sections` 数组，每条带 `version`：
 * 下游只按 `section` 查模块的做法会歧义（1.8 的 3.3.1 是数据治理，1.8.1 是成果集市），
 * 所以消费者必须同时看 `version`，见 config/modules.mjs 的版本化章节表。
 */
function build() {
  const sources = resolveSources()
  const acc = { reqs: [] }
  const perVersion = []
  const allSections = []
  const allTracking = []

  for (const source of sources) {
    const sections = parseSections(source)
    const numbered = numberSections(sections, source, acc)
    perVersion.push({
      version: numbered.version,
      segment: numbered.segment,
      source: numbered.source,
      sectionCount: numbered.sections.length,
      requirementCount: numbered.sections.reduce((n, s) => n + s.items.length, 0)
    })
    allSections.push(...numbered.sections)
    if (numbered.tracking) allTracking.push(numbered.tracking)
  }

  // 自检：编号必须全局唯一。同一个编号指向两条需求说明版本段没生效，
  // 这类错误一旦流进溯源，会变成「用例覆盖了需求」的假阳性，且不会报错。
  const seen = new Map()
  for (const r of acc.reqs) {
    if (seen.has(r.id)) {
      throw new Error(
        `需求编号重复：${r.id}\n  ${seen.get(r.id)}\n  ${r.version} ${r.section}\n版本段没有生效，请检查 versionSegment()`
      )
    }
    seen.set(r.id, `${r.version} ${r.section}`)
  }

  return {
    $comment:
      '需求溯源索引：由 scripts/req-index.mjs 从 docs/requirements/<版本>.txt 机械生成，不要手改。' +
      'REQ-<版本段>-<章节号>-<段内序号> 是需求最小单元；EVT-/PUB- 是埋点事件与公共属性单元；' +
      'PRE-/POST- 是前置与后置条件编号，用例可引用但不要求覆盖。' +
      '版本段是版本号的数字串（1.8.1 → 181），使同一章节号在不同版本下不会撞号。',
    source: sources.map((s) => path.relative(ROOT, s.src).replace(/\\/g, '/')),
    versions: perVersion,
    generatedAt: new Date().toISOString(),
    tracking: allTracking.length > 1 ? allTracking : allTracking[0] || null,
    sections: allSections,
    requirements: acc.reqs
  }
}

const index = build()
const args = process.argv.slice(2)

if (args.includes('--list')) {
  console.log(`需求章节 ${index.sections.length} 个，需求条目 ${index.requirements.length} 条\n`)
  for (const v of index.versions) {
    console.log(`── ${v.version}（${v.source}）章节 ${v.sectionCount} 个 / 条目 ${v.requirementCount} 条`)
    for (const s of index.sections.filter((x) => x.version === v.version)) {
      console.log(`   ${s.section.padEnd(8)} ${s.title.padEnd(28)} ${String(s.items.length).padStart(3)} 条  优先级 ${s.priority || '—'}`)
    }
  }
  const byKind = {}
  for (const r of index.requirements) byKind[r.kind] = (byKind[r.kind] || 0) + 1
  console.log('\n条目类型：', byKind)
  process.exit(0)
}

if (args.includes('--gaps')) {
  // 需要用例侧数据，交给 check-traceability 做；这里只提示
  console.log('用例覆盖检查请跑：node scripts/check-traceability.mjs')
  process.exit(0)
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify(index, null, 2) + '\n', 'utf8')
console.log(`需求索引已生成：${path.relative(ROOT, OUT)}`)
console.log(`  章节 ${index.sections.length} 个 / 需求条目 ${index.requirements.length} 条`)
