/**
 * 用例数据源：测试用例表（xlsx）→ 运行时用例对象。
 *
 * ## 为什么数据源是 xlsx 而不是 config/case-catalog.mjs
 *
 * 需求交付的链路是：
 *
 *   需求文档 → [LLM] → 用例表草稿 → 人工审阅 → **本模块** → gen-specs → Playwright → 结果回填同一张表
 *
 * 链路里唯一被人工签署过的东西是**那张表**。如果代码再维护一份等价清单，
 * 就会出现「表里审过、代码里没改」的第二事实源——这正是评审里「表与脚本对不上」的根因
 * （历史上 Python 字面量表 201 条 vs 清单 99 条，99 条从没进过表且无人发现）。
 * 所以表就是事实源，config/case-catalog.mjs 降级为「首次 bootstrap 的种子」
 * （scripts/case-catalog-export.mjs 从旧清单导出成表）。
 *
 * ## 本模块只做三件事
 *   1. 把表里的行读成用例（read_xlsx.py 负责 openpyxl 那一段）；
 *   2. `$CORPUS.xxx` → 语料真实值（表里存引用，不存业务字面量）；
 *   3. 结构补全：参数组、范围外标记、编号校验的输入形状。
 *
 * 语义校验（assert 是否注册、端层是否一致、需求编号是否存在）**不在这里做**：
 * 门禁脚本 check-oracle / check-catalog 会统一检查，这里重复一份只会两处口径打架。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveCaseData } from '../../src/data/references.mjs'
import { normalizeCaseModel, projectCaseModel, sameValue } from '../../src/domain/case-model.mjs'
import { validateAssertion } from '../../config/assert-contract.mjs'
import { MODULES, MODULE_PREFIXES } from '../../config/modules.mjs'
import { runPythonJson } from './python.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DOCS = path.join(ROOT, 'docs')
const READER = path.join(ROOT, 'scripts', 'case-table', 'read_xlsx.py')

/** 表里约定的语料引用前缀：`$CORPUS.marketKeyword` */
export const CORPUS_PREFIX = '$CORPUS.'

/**
 * 取「当前生效的用例表」。
 *
 * 优先级：
 *   1. 环境变量 CASE_TABLE（CI/临时验证指定某一份，可复现历史批次）；
 *   2. 版本目录下的 `docs/测试用例表-<版本>-*.xlsx` 里**最新一份**（按日期文件名排序）。
 * 只有一份表时就是它，不需要任何配置。
 */
export function tablePath(version = '1.8.1') {
  const explicit = String(process.env.CASE_TABLE || '').trim()
  if (explicit) {
    const p = path.isAbsolute(explicit) ? explicit : path.join(ROOT, explicit)
    if (!fs.existsSync(p)) throw new Error(`CASE_TABLE 指向的用例表不存在：${p}`)
    return p
  }
  const dir = path.join(DOCS)
  if (!fs.existsSync(dir)) throw new Error(`缺少 docs 目录：${dir}`)
  const files = fs
    .readdirSync(dir)
    .filter((n) => n.startsWith(`测试用例表-${version}-`) && n.endsWith('.xlsx') && !n.startsWith('~$'))
    .sort()
  if (!files.length) {
    throw new Error(
      `找不到用例表 docs/测试用例表-${version}-*.xlsx。\n` +
        '  新版本：先 `npm run table:build`（从 config/case-catalog.mjs 种子生成），审阅后再改表；\n' +
        '  临时验证别的表：设环境变量 CASE_TABLE=<路径>。'
    )
  }
  return path.join(dir, files[files.length - 1])
}

/** 递归把 `$CORPUS.xxx` 替换成语料值；未知引用直接报错（静默保留会让断言拿字符串去比） */
export function resolveCorpus(value, where = '') {
  return resolveCaseData(value, where)
}

/** 模块名（表里是中文）→ 前缀；表里直接写前缀也认 */
function prefixOfModule(moduleName, id) {
  const byName = MODULE_PREFIXES.find((p) => MODULES[p].name === moduleName)
  if (byName) return byName
  const byId = MODULE_PREFIXES.find((p) => id.startsWith(`${p}-`))
  return byId || ''
}

let cache = null

/**
 * 读取用例表并展开成用例列表。
 *
 * @param {{ file?: string, version?: string, refresh?: boolean }} [opts]
 * @returns {{ file: string, version: string, cases: object[], problems: string[], rows: object[] }}
 */
export function loadCaseFile(opts = {}) {
  const file = opts.file ? (path.isAbsolute(opts.file) ? opts.file : path.join(ROOT, opts.file)) : tablePath(opts.version)
  const stat = fs.statSync(file)
  const stamp = `${stat.mtimeMs}:${stat.size}`
  if (cache && cache.absFile === file && cache.stamp === stamp && !opts.refresh) return cache

  const doc = runPythonJson(READER, ['--file', file])

  /** 参数组按月聚合：`(id, param)` 唯一定位一行；非参数化用例 param 为空 */
  const byId = new Map()
  const problems = [...doc.problems]
  const rows = doc.cases

  for (const row of rows) {
    const prefix = prefixOfModule(row.module, row.id)
    if (!prefix) {
      problems.push(`${row.id}：所属模块「${row.module}」不在 config/modules.mjs 里（可选：${MODULE_PREFIXES.map((p) => MODULES[p].name).join('、')}）`)
      continue
    }

    const source = row.model ? JSON.parse(row.model) : { ...row, schemaVersion: 1,
      preconditions: row.preconditions ? row.preconditions.split('；') : [], inputs: row.inputs ? row.inputs.split('；') : [] }
    const model = normalizeCaseModel(source, { legacy: true })
    if (row.model) {
      const projected = projectCaseModel(model)
      const fields = { id: '用例编号', title: '用例标题', module: '所属模块', tier: '端层', prio: '优先级', preconditions: '前置条件', inputs: '输入数据', steps: '测试步骤', expected: '预期结果', dimension: '测试维度', ...(model.schemaVersion === 3 ? {executionMode: '执行模式', sideEffectsText: '写操作', verificationText: '验证方式'} : {}) }
      for (const [key, col] of Object.entries(fields)) {
        const actual = key === 'tier' ? ({api:'接口',ui:'界面',track:'埋点',visual:'视觉'})[row.tier] : String(row[key] || '').replace(/\r\n/g, '\n')
        if (actual !== projected[col]) problems.push(`${row.id}：${col} 与模型定义不一致，请从模型重新投影`)
      }
      if (!sameValue(row.reqs, model.reqs) || !sameValue(row.assert ?? null, model.assert ?? null)) problems.push(`${row.id}：需求/断言与模型定义不一致`)
    }
    const paramData = row.paramData ? JSON.parse(row.paramData) : {}
    if (!paramData || typeof paramData !== 'object' || Array.isArray(paramData)) throw new Error(`${row.id}: 参数数据必须是 JSON 对象`)
    if (row.param && !Object.keys(paramData).length) problems.push(`${row.id}：参数组 ${row.param} 缺少参数数据`)
    const assertSpec = model.assert ? resolveCaseData(model.assert, `${row.id} 断言定义`, paramData) : null
    if (assertSpec) problems.push(...validateAssertion(assertSpec).map((p) => `${row.id}: ${p}`))

    if (!byId.has(row.id)) {
      const module = MODULES[prefix]
      byId.set(row.id, {
        id: row.id,
        prefix,
        module: module.name,
        title: row.title,
        reqs: row.reqs,
        tier: row.tier,
        prio: row.prio,
        schemaVersion: model.schemaVersion,
        executionMode: model.executionMode || 'script', sideEffects: model.sideEffects, identity: model.identity,
        manualReason: model.manualReason,
        dimension: model.dimension,
        fingerprint: model.fingerprint || (row.notes.match(/(?:REQ-\d{3}-\d{3,5}-\d{2}|REQ-\d+-\d+|EVT-\d{3}-\d{2}|EVT-\d+|PUB-\d{3}-\d{2}|PUB-\d+)\|[a-z]+\|[A-Za-z0-9_]+/) || [])[0] || '',
        model,
        preconditions: model.preconditions, steps: model.steps, inputs: model.inputs, expected: model.expected,
        ...(assertSpec ? { assert: assertSpec } : {}),
        // 范围外：表里「需求出处」为空 = 不冒充本版需求覆盖，spec 里输出 @out-of-scope
        ...(row.reqs.length ? {} : { outOfScope: { source: '用例表：需求出处留空', reason: '该用例在表里没有登记本版需求编号（多为历史版本继承的功能回归）' } }),
        /** 参数组的 args：非参数化用例为空对象 */
        paramGroups: [],
        row
      })
    }
    const rec = byId.get(row.id)
    // 标题以首行为准；参数行只登记数据组，不覆盖标题
    if (row.param && !rec.paramGroups.some((g) => g.key === row.param)) rec.paramGroups.push({ key: row.param, args: paramData, assert: assertSpec })

    // 同一编号的断言必须一致，否则「表里有几行就有几种验法」
    if (assertSpec && rec.assert && !row.param && !sameValue(assertSpec, rec.assert)) {
      problems.push(`${row.id}：同一编号不同行的断言定义不一致（第 ${rec.row.row} 行 vs 第 ${row.row} 行）`)
    }
  }

  const cases = []
  for (const rec of byId.values()) {
    const out = { ...rec }
    delete out.row
    if (rec.paramGroups.length) {
      out.params = rec.paramGroups.map((g) => ({ key: g.key, label: g.key, args: g.args, assert: g.assert }))
      out.instances = out.params.length
      out.paramKeys = out.params.map((p) => p.key)
    } else {
      out.instances = 1
    }
    cases.push(out)
  }

  // 顺序按表里的行序（审阅者的阅读顺序 = 报告顺序），不在这里重排
  const order = new Map(rows.map((r, i) => [r.id, i]))
  cases.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))

  if (problems.length) throw new Error(`用例表校验失败：\n${problems.join('\n')}`)
  cache = { stamp, file: path.relative(ROOT, file).replace(/\\/g, '/'), absFile: file, version: opts.version || '1.8.1', cases, problems, rows }
  return cache
}

/** 按编号取一条用例；找不到时给出可执行修法，而不是返回 undefined 让 spec 崩在别处 */
export function caseFromTable(id, opts = {}) {
  const hit = loadCaseFile(opts).cases.find((c) => c.id === id)
  if (!hit) {
    throw new Error(
      `用例表里没有 ${id}（当前表：${loadCaseFile(opts).file}）。` +
        '修法：在表里补这一行并重新生成 spec（npm run specs:gen -- --append），不要手写编号。'
    )
  }
  if (!hit.assert && hit.executionMode === 'script') {
    throw new Error(
      `用例表第 ${id} 行的「断言定义」为空（只跑链路、不验语义）。` +
        '修法：在该行断言定义列填 {"type":"<已注册类型>",...}，再跑 npm run check:oracle。'
    )
  }
  if (hit.params) {
    const param = hit.params.find((p) => p.key === opts.param)
    if (!param) throw new Error(`${id}: 必须指定有效参数组（${hit.paramKeys.join('、')}）`)
    return { ...hit, assert: param.assert, parameter: param.key }
  }
  return hit
}

/** 清缓存（改了表之后在同一进程里复读用） */
export function resetCaseFileCache() {
  cache = null
}
