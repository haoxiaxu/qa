/**
 * 「一句话」到计划参数的确定性解析。
 *
 * 这里刻意不接大模型：自然语言先落成一组可审计的字段，再由 qa-run 生成
 * plan.json，人工看过计划才执行。解析规则只做「收敛」，不做「猜测」：
 *   - 识别到的版本/用例编号/读写模式/范围，全部显式写进 plan；
 *   - 没识别到的，不静默瞎猜；必须给默认值的，写进 warnings 让人看见。
 *
 * 后续若要接 AI，只需把 AI 产出的结构化结果走同一份字段校验，
 * 不要让模型直接决定 BASE_URL、写操作或发布结论。
 */
import { CASE_ID_ANYWHERE } from './case-id.mjs'
import { DEFAULT_VERSION, ENV_KEYS, findModule, findVersion, versionProfile } from '../../config/project.mjs'

const WRITE_HINT = /写用例|写操作|写入测试|执行写|提交申请|发起申请|报名|点赞|收藏|评论/
const READ_HINT = /只读|不写|read\s*only/i
const FULL_HINT = /全量|全回归|发布回归|113\s*条/
const TAG_RE = /@[A-Za-z][A-Za-z0-9_-]*/g
const RANGE_RE = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*)-(\d{2})[~～](\d{2})\b/g

function unique(values) {
  return [...new Set(values)]
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

/** 把 MKT-01~04 这类简写展开成 MKT-01..MKT-04；展开失败就保留原编号。 */
function expandRanges(text, ids) {
  for (const match of text.matchAll(RANGE_RE)) {
    const prefix = match[1]
    const from = Number(match[2])
    const to = Number(match[3])
    if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to - from > 30) continue
    for (let i = from; i <= to; i++) ids.push(`${prefix}-${pad2(i)}`)
  }
}

export function parseIntent(text) {
  const raw = String(text || '').trim()
  if (!raw) return { error: '一句话为空，无法生成计划' }

  const warnings = []
  const ids = []
  for (const match of raw.matchAll(CASE_ID_ANYWHERE)) ids.push(match[1])
  expandRanges(raw, ids)

  const matchedVersion = findVersion(raw)
  const version = matchedVersion?.version || DEFAULT_VERSION
  const versionSource = matchedVersion ? 'text' : 'default'
  if (!matchedVersion) warnings.push(`未在句子中识别版本，默认按 ${DEFAULT_VERSION} 生成计划；执行前请确认`)
  if (matchedVersion?.normalizedFrom && !raw.toLowerCase().includes(`${matchedVersion.normalizedFrom.toLowerCase()}-r`)) {
    warnings.push(`识别到 ${matchedVersion.normalizedFrom}，按门禁现有清单归一为 ${matchedVersion.version}`)
  }

  let env = matchedVersion?.env || versionProfile(DEFAULT_VERSION)?.env || 'default'
  for (const flag of Object.keys(ENV_KEYS).filter((k) => k !== 'default')) {
    if (new RegExp(`环境\\s*${flag}|env\\s*${flag}|${flag}\\s*环境`, 'i').test(raw)) env = flag
  }

  const writeHint = WRITE_HINT.test(raw)
  const readHint = READ_HINT.test(raw)
  let mode = writeHint ? 'write' : 'read'
  if (writeHint && readHint) {
    mode = 'read'
    warnings.push('句子同时出现「写」与「只读」，按更保守的只读生成；要写请显式 --mode write')
  } else if (!writeHint && !readHint) {
    warnings.push('未识别读写模式，默认只读（排除 @write）')
  }

  const tags = unique([...raw.matchAll(TAG_RE)].map((m) => m[0]))
  const uniqueIds = unique(ids)
  let grep = uniqueIds.join('|')

  const matchedModule = findModule(raw)
  if (!grep) {
    if (matchedModule) grep = matchedModule.grep
    else if (tags.length) grep = tags.join('|')
    else {
      const quoted = raw.match(/[“"「]([^”"」]{2,40})[”"」]/)
      if (quoted) grep = quoted[1]
    }
  }

  const fullHint = FULL_HINT.test(raw)
  if (!grep && !fullHint) {
    warnings.push('未从原话识别出用例编号或模块名；若没有显式 --grep/--project，计划阶段会要求补充范围')
  }
  if (uniqueIds.length && tags.length) {
    warnings.push(`同时识别到用例编号与标签 ${tags.join('、')}，按编号生成范围；标签未参与 grep`)
  }

  const scope = fullHint ? 'full' : 'targeted'
  if (fullHint && uniqueIds.length) {
    warnings.push('句子要求全量，同时点名了用例编号；按全量生成，编号仅作为检索线索')
  }
  if (scope === 'targeted') warnings.push('点测结论只能用于本次验证，不能作为发布依据')

  if (versionSource === 'default') warnings.push('若默认版本不对，请用 --version 显式覆盖')

  return {
    version,
    versionSource,
    versionDefaulted: !matchedVersion,
    modeDefaulted: !writeHint && !readHint,
    env,
    project: matchedModule?.project || '',
    mode,
    scope,
    grep,
    ids: uniqueIds,
    tags,
    warnings
  }
}
