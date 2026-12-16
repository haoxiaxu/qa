/**
 * 需求版本快照：把「某一次被认可的需求基线」冻结成不可覆盖的历史版本。
 *
 * 为什么不能只留当前文档：
 *   - 需求变更报告要回答「旧需求原文是什么」，没有旧快照就只能靠 git diff 猜；
 *   - 规则/证据/索引必须与需求同版本，否则追溯链会出现「规则是新的、需求是旧的」；
 *   - 同一份文档重复导入（qa:start 重跑、审批重签）不能造出新版本，否则历史会被
 *     「看起来一样」的副本淹没，真正变更反而找不到。
 *
 * 三种哈希分开：
 *   sourceDocumentHash  文档字节哈希（同一份 docx 重命名/重存会变）
 *   contentHash         内容级哈希（只取原文文本与章节，重排版不变）
 *   files               每个产物文件的内容哈希（用于发现版本目录被手改）
 *
 * 快照只读：createVersion 永不覆盖既有版本；verifyVersion 发现目录被改写时直接报错。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { read, write, digest } from './model.mjs'
import { stripFormat } from './change-text.mjs'
import { PROJECT_CONFIG } from '../../config/project-settings.mjs'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** 治理产物根目录：默认放 docs 下随代码入库；reports/ 在本仓库是忽略目录，放进去会丢历史。 */
export function governanceRoot(root) {
  return root || process.env.QA_GOVERNANCE_ROOT
    || path.join(PROJECT_ROOT, 'docs', 'requirement-governance')
}
export function versionsRoot(root) {
  return path.join(governanceRoot(root), 'versions')
}
export function changesRoot(root) {
  return path.join(governanceRoot(root), 'changes')
}
export function assetsRoot(root) {
  return path.join(governanceRoot(root), 'assets')
}
export function regressionsRoot(root) {
  return path.join(governanceRoot(root), 'regressions')
}

/** 版本号规范：`1.8.1`；同一版本文档多次修订用 `--label rev2` 区分，不允许覆盖。 */
export function versionIdOf(version, label = '') {
  const base = String(version || '').trim()
  if (!/^\d+\.\d+(?:\.\d+)?$/.test(base)) throw new Error(`版本号不合法：${base || '(空)'}`)
  const suffix = String(label || '').trim()
  if (!suffix) return base
  if (!/^[A-Za-z0-9._-]+$/.test(suffix)) throw new Error(`版本标签只允许字母、数字、点、下划线、连字符：${suffix}`)
  return `${base}+${suffix}`
}

/** 内容级哈希：只纳入原文文本、章节与顺序，重排版/改图片文件名不会变。 */
export function contentHashOf(document, requirements = []) {
  // 只取章节 + 正文：编号与块号是定位符，改名/重排不应改变「内容级哈希」，
  // 否则需求编号变化会被误判成内容变化，正好违反 A1 的第 4 条要求。
  const blocks = (document?.blocks || []).map((block) => [block.section || '', stripFormat(block.text)])
  const reqs = (requirements || []).map((req) => [req.section || '', stripFormat(req.text)])
  return createHash('sha256').update(JSON.stringify({ blocks, reqs })).digest('hex')
}

/** 每条需求的独立内容指纹：需求编号变了也能靠它找回旧需求。 */
export function requirementContentHash(requirement) {
  return createHash('sha256').update(JSON.stringify({
    text: stripFormat(requirement?.text), section: String(requirement?.section || ''),
    module: String(requirement?.module || '')
  })).digest('hex')
}

/** 证据内容指纹：证据编号会因插入图片而整体后移，必须按内容比较。 */
export function evidenceSnapshotHash(item) {
  return createHash('sha256').update(JSON.stringify({
    blockId: String(item?.blockId || ''),
    type: String(item?.type || ''),
    relationId: String(item?.relationId || ''),
    sourceFile: String(item?.sourceFile || ''),
    status: String(item?.status || ''),
    ocrText: item?.ocrText || [],
    visualDescription: String(item?.visualDescription || ''),
    elements: (item?.elements || []).map((element) => (typeof element === 'string' ? element : element?.text || '')),
    relationships: item?.relationships || []
  })).digest('hex')
}

const trimBlock = (block) => ({
  id: block.id, section: block.section || '', kind: block.kind || '', text: block.text || '',
  imageRefs: (block.imageRefs || []).map((ref) => ({ relationId: ref.relationId || '', name: ref.name || '',
    target: ref.target || '', analyzed: ref.analyzed === true || ref.vision === true || ref.ocr === true })),
  imageAnalyzed: block.imageAnalyzed === true,
  unresolvedImageRef: Boolean(block.unresolvedImageRef)
})

const trimRequirement = (req) => ({
  id: req.id, version: req.version || '', section: req.section || '', sectionTitle: req.sectionTitle || '',
  module: req.module || '', prefix: req.prefix || '', text: req.text || '',
  priority: req.priority || '中', kind: req.kind || '', blockId: req.blockId || '',
  context: (req.context || []).map((ctx) => ({ blockId: ctx.blockId || '', label: ctx.label || '', text: ctx.text || '' })),
  contentHash: requirementContentHash(req)
})

const trimRule = (rule) => ({
  id: rule.id, requirementId: rule.requirementId || '', sourceBlock: rule.sourceBlock || '',
  sourceQuote: rule.sourceQuote || '', condition: rule.condition || '', expected: rule.expected || '',
  basis: rule.basis || '', status: rule.status || '', imageDependent: rule.imageDependent === true,
  reason: rule.reason || '',
  evidenceRefs: (rule.evidenceRefs || []).map((ref) => ({ evidenceId: ref.evidenceId || '', claim: ref.claim || '' }))
})

const HASH64 = /^[0-9a-f]{64}$/

/**
 * 人工审批凭据：把 task.approval 压缩成可校验的哈希/修订/时间摘要，绝不把
 * 审批记录里的模型定义、密钥或任何用户敏感信息写进需求快照。
 *
 * 校验项与 engine 批准及执行前的同一组约束一致：
 *   - task.approval 存在，含 tableHash / revision / at / runtimeHash / projectHash；
 *   - approved.xlsx 存在，且实际文件哈希 === approval.tableHash；
 *   - approval.inputs 列出的审批输入文件全部存在且哈希未变；
 *   - approval.targetHash 仍等于当前任务的版本/模块/地址组合；
 *   - approval.projectHash 仍等于当前项目配置。
 * 任何一项不成立时只把 approvalVerified 标成 false 并给出 problems，
 * 不阻止生成诊断快照；正式基线完整性由 baselineCompleteness() 依据该凭据拒绝。
 */
export function approvalCredentialOf(taskDir, task = {}) {
  const dir = path.resolve(taskDir)
  const approval = task?.approval
  const empty = {
    approvalHash: '', approvalRevision: null, approvalAt: '', approvedTableHash: '',
    approvalRuntimeHash: '', approvalProjectHash: '', approvalInputsHash: '',
    approvalVerified: false, approvalProblems: []
  }
  if (!approval || typeof approval !== 'object') {
    return { ...empty, approvalProblems: ['任务没有人工审批记录（task.approval 为空）'] }
  }
  const problems = []
  const tableHash = typeof approval.tableHash === 'string' ? approval.tableHash.trim() : ''
  if (!tableHash) problems.push('审批记录缺少 tableHash')
  const approvedFile = path.join(dir, 'approved.xlsx')
  if (!fs.existsSync(approvedFile)) {
    problems.push('approved.xlsx 不存在，审批表无法验证')
  } else if (tableHash) {
    const actual = digest(fs.readFileSync(approvedFile))
    if (actual !== tableHash) problems.push(`approved.xlsx 哈希与审批记录不一致（记录 ${tableHash}，实际 ${actual}）`)
  }
  const inputs = approval.inputs && typeof approval.inputs === 'object' && !Array.isArray(approval.inputs)
    ? approval.inputs : null
  const inputEntries = inputs ? Object.entries(inputs) : []
  if (!inputEntries.length) problems.push('审批记录缺少输入文件哈希（approval.inputs）')
  for (const [file, expected] of inputEntries) {
    const resolved = path.resolve(dir, file)
    const relative = path.relative(dir, resolved)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      problems.push(`审批输入路径越界：${file}`)
      continue
    }
    if (!fs.existsSync(resolved)) { problems.push(`审批输入文件缺失：${file}`); continue }
    if (digest(fs.readFileSync(resolved)) !== expected) problems.push(`审批输入文件在审批后被改动：${file}`)
  }
  const targetHash = approval.targetHash ? String(approval.targetHash) : ''
  if (!targetHash) problems.push('审批记录缺少 targetHash')
  else if (targetHash !== digest({ version: task.version, modules: task.modules, baseUrl: task.baseUrl })) {
    problems.push('审批后的测试版本、范围或环境已变化（targetHash 不一致）')
  }
  const projectHash = approval.projectHash ? String(approval.projectHash) : ''
  if (!projectHash) problems.push('审批记录缺少 projectHash')
  else if (projectHash !== digest(PROJECT_CONFIG)) problems.push('审批后的项目配置已变化（projectHash 不一致）')
  const runtimeHash = approval.runtimeHash ? String(approval.runtimeHash) : ''
  if (!runtimeHash) problems.push('审批记录缺少 runtimeHash')
  const revision = Number(approval.revision)
  if (!Number.isFinite(revision) || revision < 1) problems.push('审批记录缺少有效 revision')
  if (!approval.at) problems.push('审批记录缺少审批时间 at')
  return {
    approvalHash: digest(approval),
    approvalRevision: Number.isFinite(revision) ? revision : null,
    approvalAt: String(approval.at || ''),
    approvedTableHash: tableHash,
    approvalRuntimeHash: runtimeHash,
    approvalProjectHash: projectHash,
    approvalInputsHash: inputs ? digest(inputs) : '',
    approvalVerified: problems.length === 0,
    approvalProblems: problems
  }
}

/**
 * 从任务目录生成快照输入。任务目录是唯一已经产生过 index/rules/evidence 的地方，
 * 从这里冻结可以保证「需求 + 规则 + 证据」三者同版本，不需要再解析一次 docx。
 */
export function snapshotFromTask(taskDir, { version, label = '', sourceCommit = '', createdAt = '', document: providedDocument = null } = {}) {
  const dir = path.resolve(taskDir)
  const taskFile = path.join(dir, 'task.json')
  if (!fs.existsSync(taskFile)) throw new Error(`不是工作流任务目录（缺 task.json）：${dir}`)
  const task = read(taskFile)
  const documentFile = path.join(dir, 'document.json')
  // 没有 document.json 的历史任务（人工用例设计稿）允许由调用方先解析 docx 再传进来；
  // 这里不偷偷调用解析器，避免快照行为依赖模型/视觉能力。
  if (!fs.existsSync(documentFile) && !providedDocument) throw new Error(`任务缺少 document.json：${dir}`)
  const document = providedDocument || read(documentFile)
  const indexFile = path.join(dir, 'index.json')
  const index = fs.existsSync(indexFile) ? read(indexFile) : { requirements: [], exclusions: [], notes: [] }
  const rulesFile = path.join(dir, 'rules.json')
  const rules = fs.existsSync(rulesFile) ? read(rulesFile) : { rules: [] }
  const evidenceFile = path.join(dir, 'evidence.json')
  const evidence = fs.existsSync(evidenceFile) ? read(evidenceFile) : { items: [] }
  const sourceName = task.sourceName || (task.sourceFile ? path.basename(task.sourceFile) : '')
  const sourcePath = task.sourceFile && fs.existsSync(path.join(dir, task.sourceFile))
    ? path.join(dir, task.sourceFile) : null
  const sourceDocumentHash = task.sourceHash || (sourcePath ? digest(fs.readFileSync(sourcePath)) : '')
  const approval = approvalCredentialOf(dir, task)
  return {
    versionId: versionIdOf(version || task.version, label),
    version: version || task.version,
    label,
    documentFormat: path.extname(sourceName || sourcePath || '').replace(/^\./, '').toLowerCase() || 'unknown',
    sourceDocumentHash,
    sourceFile: sourceName,
    sourceCommit,
    createdAt: createdAt || new Date().toISOString(),
    taskId: task.id, taskState: task.state || '', modules: task.modules || [],
    // 审批凭据摘要：只记录哈希/修订/时间，不复制 task.approval 里的模型与业务内容。
    ...approval,
    document, index, rules, evidence,
    complete: Boolean(index.requirements?.length)
  }
}

/** 组装可写盘的一版全部文件；manifest 里只放元数据，正文按文件分开。 */
export function buildVersionPayload(input) {
  const document = { schemaVersion: 1, blocks: (input.document?.blocks || []).map(trimBlock) }
  const requirements = (input.index?.requirements || []).map(trimRequirement)
  const index = {
    schemaVersion: input.index?.schemaVersion || 1,
    version: input.version,
    requirements,
    exclusions: (input.index?.exclusions || []).map((item) => ({
      blockId: item.blockId, text: item.text || '', reason: item.reason || '', decision: item.decision || ''
    })),
    notes: input.index?.notes || []
  }
  const rules = { schemaVersion: input.rules?.schemaVersion || 1, rules: (input.rules?.rules || []).map(trimRule) }
  const evidenceItems = (input.evidence?.items || []).map((item) => ({
    evidenceId: item.evidenceId || '', blockId: item.blockId || '', type: item.type || '',
    relationId: item.relationId || '', sourceFile: item.sourceFile || '', status: item.status || '',
    ocrText: item.ocrText || [], visualDescription: item.visualDescription || '',
    confidence: typeof item.confidence === 'number' ? item.confidence : null,
    elements: (item.elements || []).map((element) => (typeof element === 'string' ? element : element?.text || '')),
    unresolvedReason: item.reason || '', contentHash: evidenceSnapshotHash(item)
  }))
  const evidence = {
    schemaVersion: 1, items: evidenceItems,
    capability: input.evidence?.capability || null,
    documentHash: input.evidence?.documentHash || ''
  }
  const files = {
    'document.json': digest(document),
    'index.json': digest(index),
    'rules.json': digest(rules),
    'evidence.json': digest(evidence)
  }
  const manifest = {
    schemaVersion: 1,
    versionId: input.versionId,
    version: input.version,
    label: input.label || '',
    documentFormat: input.documentFormat || 'unknown',
    sourceDocumentHash: input.sourceDocumentHash || '',
    sourceFile: input.sourceFile || '',
    sourceCommit: input.sourceCommit || '',
    contentHash: contentHashOf(document, requirements),
    createdAt: input.createdAt || new Date().toISOString(),
    taskId: input.taskId || '',
    taskState: input.taskState || '',
    modules: input.modules || [],
    // 人工审批凭据摘要（兼容旧快照：旧 manifest 没有这些字段时按缺失处理，读取不报错）。
    approvalHash: input.approvalHash || '',
    approvalRevision: input.approvalRevision !== null && Number.isFinite(Number(input.approvalRevision))
      ? Number(input.approvalRevision) : null,
    approvalAt: input.approvalAt || '',
    approvedTableHash: input.approvedTableHash || '',
    approvalRuntimeHash: input.approvalRuntimeHash || '',
    approvalProjectHash: input.approvalProjectHash || '',
    approvalInputsHash: input.approvalInputsHash || '',
    approvalVerified: typeof input.approvalVerified === 'boolean'
      ? input.approvalVerified
      : Boolean(input.approvalHash) && !(Array.isArray(input.approvalProblems) && input.approvalProblems.length),
    approvalProblems: Array.isArray(input.approvalProblems) ? input.approvalProblems : [],
    requirementIds: requirements.map((req) => req.id),
    blockIds: document.blocks.map((block) => block.id),
    rulesVersion: digest(rules),
    evidenceVersion: digest(evidence),
    complete: Boolean(input.complete && requirements.length),
    files
  }
  return { manifest, document, index, rules, evidence }
}

/**
 * 建立版本。同内容重复导入返回既有版本；内容不同但版本号相同直接拒绝。
 * 这是「不覆盖历史版本」和「重复导入不重复建版本」的唯一入口。
 */
export function createVersion(input, { root } = {}) {
  const payload = buildVersionPayload(input)
  const target = path.join(versionsRoot(root), payload.manifest.versionId)
  if (fs.existsSync(target)) {
    const existing = read(path.join(target, 'manifest.json'))
    const same = existing.sourceDocumentHash === payload.manifest.sourceDocumentHash
      && existing.contentHash === payload.manifest.contentHash
      && existing.files?.['rules.json'] === payload.manifest.files['rules.json']
      && existing.files?.['evidence.json'] === payload.manifest.files['evidence.json']
      // 审批凭据变化（例如同一内容从「未审批」变成「已审批」）不是同一个基线版本，
      // 不允许静默复用旧快照让它继续缺少审批凭据。
      && (existing.approvalHash || '') === (payload.manifest.approvalHash || '')
      && Boolean(existing.approvalVerified) === Boolean(payload.manifest.approvalVerified)
    if (same) return { created: false, manifest: existing, dir: target }
    throw new Error(`版本 ${payload.manifest.versionId} 已存在且内容不同：需求版本不可覆盖。`
      + `请用 --label 建立新快照（如 --label rev2），或确认是否真的修改了历史基线。`)
  }
  fs.mkdirSync(target, { recursive: true })
  // manifest 最后写：中途失败时目录不是「看起来完整」的版本。
  write(path.join(target, 'document.json'), payload.document)
  write(path.join(target, 'index.json'), payload.index)
  write(path.join(target, 'rules.json'), payload.rules)
  write(path.join(target, 'evidence.json'), payload.evidence)
  write(path.join(target, 'manifest.json'), payload.manifest)
  return { created: true, manifest: payload.manifest, dir: target }
}

export function readVersion(versionId, { root } = {}) {
  const dir = path.join(versionsRoot(root), String(versionId))
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) throw new Error(`需求版本不存在：${versionId}`)
  return {
    manifest: read(path.join(dir, 'manifest.json')),
    document: read(path.join(dir, 'document.json')),
    index: read(path.join(dir, 'index.json')),
    rules: read(path.join(dir, 'rules.json')),
    evidence: read(path.join(dir, 'evidence.json')),
    dir
  }
}

/**
 * 版本目录完整性校验：手改任何一个文件都必须能被发现。
 * 判据与 snapshotIntegrity 完全一致（同一函数），这里只负责「不合格就抛错」。
 * 注意：通过只代表**快照没被篡改**，不代表这份基线业务上够用；
 * 后者要看 baselineCompleteness()。
 */
export function verifyVersion(versionId, { root } = {}) {
  const { complete, problems, notFound } = snapshotIntegrity(versionId, { root })
  // 版本根本不存在时沿用原来的消息，不要包一层「校验失败」把原因埋掉。
  if (notFound) throw new Error(problems[0])
  if (!complete) throw new Error(`需求版本 ${versionId} 校验失败：\n${problems.join('\n')}`)
  return true
}

/**
 * 快照完整性：只看文件在不在、哈希对不对。手改任何一个文件都必须能被发现。
 * 与 verifyVersion 同一套判据，但不抛错，便于和「业务基线完整性」一起报告。
 */
export function snapshotIntegrity(versionId, { root } = {}) {
  const dir = path.join(versionsRoot(root), String(versionId))
  const manifestFile = path.join(dir, 'manifest.json')
  if (!fs.existsSync(manifestFile)) {
    return { versionId, snapshot: null, complete: false, notFound: true,
      problems: [`需求版本不存在：${versionId}`] }
  }
  const manifest = read(manifestFile) || {}
  const problems = []
  // 先只做存在性与哈希检查，不要提前 readVersion：那会把四个文件一次性读进来，
  // 文件缺失时直接抛 ENOENT，下面「xxx 缺失」这条永远报不出来。
  let missing = 0
  for (const name of ['document.json', 'index.json', 'rules.json', 'evidence.json']) {
    const file = path.join(dir, name)
    if (!fs.existsSync(file)) { problems.push(`${name} 缺失`); missing += 1; continue }
    const actual = digest(read(file))
    if (actual !== manifest.files?.[name]) {
      problems.push(`${name} 被改动（记录 ${manifest.files?.[name] || '缺失'}，实际 ${actual}）`)
    }
  }
  // 有文件缺失时读不出完整快照，只报告缺失本身，不再去算内容哈希。
  if (missing) return { versionId, snapshot: null, complete: false, problems }
  const snapshot = readVersion(versionId, { root })
  const content = contentHashOf(snapshot.document, snapshot.index?.requirements || [])
  if (content !== manifest.contentHash) {
    problems.push(`内容哈希不一致（记录 ${manifest.contentHash}，实际 ${content}）`)
  }
  return { versionId, snapshot, complete: !problems.length, problems }
}

/**
 * 这些状态下审批尚未完成或已被撤回（engine 进入 REVISING 时会把 approval 置空）。
 * 正式基线不能只看状态名，但也不能无视这些状态明确否定审批的事实。
 */
export const APPROVAL_REVOKED_STATES = Object.freeze([
  'IMPORTED', 'SCOPED', 'RULED', 'PLANNED', 'AWAITING_REVIEW', 'REVISING', 'DESIGN_REVIEW', 'AWAITING_DESIGN'
])

function approvalCredentialStatus(manifest) {
  const taskState = String(manifest?.taskState || '')
  const problems = []
  if (!manifest?.approvalHash) {
    problems.push(`快照未记录人工审批凭据${taskState ? `（来源任务状态 ${taskState}）` : ''}，属于历史快照或未经人工审批`)
    return { approved: false, problems }
  }
  if (APPROVAL_REVOKED_STATES.includes(taskState)) {
    problems.push(`来源任务状态为 ${taskState}，该状态下审批尚未完成或已撤回`)
  }
  if (!HASH64.test(String(manifest.approvalHash || ''))) problems.push('approvalHash 缺失或不是有效的 SHA-256 摘要')
  if (!HASH64.test(String(manifest.approvedTableHash || ''))) {
    problems.push('approvedTableHash 缺失或不是有效的 SHA-256 摘要（无法证明 approved.xlsx 已被审批绑定）')
  }
  if (!Number.isFinite(Number(manifest.approvalRevision)) || Number(manifest.approvalRevision) < 1) {
    problems.push('approvalRevision 缺失或无效')
  }
  if (!manifest.approvalAt) problems.push('approvalAt 缺失（无法确认审批时间）')
  if (!manifest.approvalRuntimeHash) problems.push('approvalRuntimeHash 缺失（未绑定审批时的执行代码）')
  if (!manifest.approvalProjectHash) problems.push('approvalProjectHash 缺失（未绑定审批时的项目配置）')
  if (manifest.approvalVerified === false) {
    const details = Array.isArray(manifest.approvalProblems) && manifest.approvalProblems.length
      ? `：${manifest.approvalProblems.join('；')}` : ''
    problems.push(`审批凭据校验未通过${details}`)
  }
  return { approved: problems.length === 0, problems }
}

/**
 * 图片证据完整性：按 document.blocks[].imageRefs 的 (blockId, relationId) 对照 evidence.json。
 * 只做完整性核对，不重写视觉解析器，也不改变已有 evidence 条目的判定。
 */
function imageEvidenceIntegrity(document, evidence) {
  const blocks = Array.isArray(document?.blocks) ? document.blocks : []
  const blockIds = new Set(blocks.map((block) => String(block?.id ?? '')))
  const gaps = []
  const expectedRefs = []
  const docRefCounts = new Map()
  const relationMissing = []
  for (const block of blocks) {
    const blockId = String(block?.id ?? '')
    for (const ref of Array.isArray(block?.imageRefs) ? block.imageRefs : []) {
      const relationId = String(ref?.relationId || '').trim()
      if (!relationId) {
        relationMissing.push({ source: 'document', blockId })
        continue
      }
      const key = `${blockId}\u0000${relationId}`
      const occurrences = (docRefCounts.get(key) || 0) + 1
      docRefCounts.set(key, occurrences)
      if (occurrences > 1) continue
      expectedRefs.push({ blockId, relationId, name: String(ref?.name || '') })
    }
  }
  const pairCounts = new Map()
  const evidenceIds = new Map()
  const unknownBlocks = []
  for (const item of evidence) {
    const evidenceId = String(item?.evidenceId || '').trim()
    if (evidenceId) evidenceIds.set(evidenceId, (evidenceIds.get(evidenceId) || 0) + 1)
    const blockId = String(item?.blockId || '').trim()
    const relationId = String(item?.relationId || '').trim()
    if (!blockIds.has(blockId)) unknownBlocks.push({ evidenceId, blockId })
    const isImage = item?.type === 'image' || Boolean(relationId)
    if (isImage && !relationId) relationMissing.push({ source: 'evidence', evidenceId, blockId })
    if (relationId) {
      const key = `${blockId}\u0000${relationId}`
      pairCounts.set(key, (pairCounts.get(key) || 0) + 1)
    }
  }
  const duplicateIds = [...evidenceIds.entries()].filter(([, count]) => count > 1)
    .map(([evidenceId, count]) => ({ evidenceId, count }))
  const duplicateRelations = [...pairCounts.entries()].filter(([, count]) => count > 1)
    .map(([key, count]) => {
      const [blockId, relationId] = key.split('\u0000')
      return { blockId, relationId, count }
    })
  // relationId 重复要两侧都查：原文块里同一引用出现多次，或证据侧不同 evidenceId
  // 指向同一 (blockId, relationId)。同键合并，次数取两侧较大值，不重复罗列。
  const relationDupByKey = new Map()
  for (const [key, count] of docRefCounts) {
    if (count <= 1) continue
    const [blockId, relationId] = key.split('\u0000')
    relationDupByKey.set(key, { blockId, relationId, count })
  }
  for (const item of duplicateRelations) {
    const key = `${item.blockId}\u0000${item.relationId}`
    const existing = relationDupByKey.get(key)
    if (!existing || item.count > existing.count) relationDupByKey.set(key, item)
  }
  const relationDupList = [...relationDupByKey.values()]
  const missingRefs = expectedRefs.filter((ref) => !pairCounts.has(`${ref.blockId}\u0000${ref.relationId}`))

  if (missingRefs.length) {
    gaps.push({
      code: 'EVIDENCE_MISSING', count: missingRefs.length,
      message: `${missingRefs.length} 个预期图片引用缺少证据记录：`
        + missingRefs.map((ref) => `${ref.blockId}/${ref.relationId}${ref.name ? `（${ref.name}）` : ''}`).join('、'),
      refs: missingRefs
    })
  }
  if (unknownBlocks.length) {
    gaps.push({
      code: 'EVIDENCE_UNKNOWN_BLOCK', count: unknownBlocks.length,
      message: `${unknownBlocks.length} 条证据引用了不存在的原文块：`
        + unknownBlocks.map((item) => `${item.evidenceId || '(无编号)'}→${item.blockId || '(空)'}`).join('、'),
      items: unknownBlocks
    })
  }
  if (duplicateIds.length) {
    gaps.push({
      code: 'EVIDENCE_DUPLICATE_ID', count: duplicateIds.length,
      message: `证据编号重复：${duplicateIds.map((item) => `${item.evidenceId}（${item.count} 次）`).join('、')}`,
      items: duplicateIds
    })
  }
  if (relationMissing.length) {
    gaps.push({
      code: 'EVIDENCE_RELATION_MISSING', count: relationMissing.length,
      message: `${relationMissing.length} 处图片引用缺少 relationId：`
        + relationMissing.map((item) => item.source === 'document'
          ? `原文块 ${item.blockId || '(空)'}` : `证据 ${item.evidenceId || '(无编号)'}@${item.blockId || '(空)'}`).join('、'),
      items: relationMissing
    })
  }
  if (relationDupList.length) {
    gaps.push({
      code: 'EVIDENCE_RELATION_DUPLICATE', count: relationDupList.length,
      message: `${relationDupList.length} 处 relationId 重复：`
        + relationDupList.map((item) => `${item.blockId}/${item.relationId}（${item.count} 次）`).join('、'),
      items: relationDupList
    })
  }
  return { gaps, expectedRefs, missingRefs }
}

/**
 * 业务基线完整性：需求、规则、证据、人工审核是否足以支撑一次正式回归。
 *
 * 为什么要和 `manifest.complete` 分开：`complete` 只表示「需求索引非空」，
 * 于是 1.8.1 那份 rules.json / evidence.json 全空、任务状态还是 DESIGN_REVIEW 的
 * 人工设计稿也带着 complete=true，很容易被当成已批准的正式基线直接拿去做回归。
 * 这里不改 complete 的语义，而是把缺口逐条列出来——缺什么就说什么，不用一个布尔掩盖。
 *
 * 人工审批以真实凭据（approvalHash / approvedTableHash / approvalRevision ...）为准：
 * 正常终态 COMPLETED / COMPLETED_WITH_FAILURES / COMPLETED_WITH_GAPS 只要凭据有效都算已审批；
 * REVISING 等审批已撤回状态、或历史快照没有审批凭据的，都报 NOT_HUMAN_APPROVED。
 *
 * @returns {{versionId:string, snapshotComplete:boolean, snapshotProblems:string[],
 *   baselineComplete:boolean, gaps:Array<{code:string,message:string,count:number}>, counts:object,
 *   approval:{approved:boolean, problems:string[]}}}
 */
export function baselineCompleteness(versionId, { root } = {}) {
  const { snapshot, complete: snapshotComplete, problems: snapshotProblems } = snapshotIntegrity(versionId, { root })
  // 快照本身读不出来（版本不存在或文件缺失）时，业务完整性无从谈起，直接报缺口。
  if (!snapshot) {
    return { versionId, snapshotComplete, snapshotProblems, baselineComplete: false,
      gaps: [{ code: 'SNAPSHOT_UNREADABLE', count: snapshotProblems.length || 1,
        message: `需求快照不可读：${snapshotProblems.join('；')}` }],
      counts: { requirements: 0, rules: 0, rulesConfirmed: 0, evidence: 0, evidenceAnalyzed: 0,
        documentBlocks: 0, taskState: '', humanApproved: false, evidenceMissing: 0, imageRefs: 0 },
      approval: { approved: false, problems: snapshotProblems } }
  }
  const manifest = snapshot.manifest || {}
  const requirements = snapshot.index?.requirements || []
  const rules = snapshot.rules?.rules || []
  const evidence = snapshot.evidence?.items || []
  const gaps = []
  const push = (code, count, message) => { if (count > 0) gaps.push({ code, count, message }) }

  push('NO_REQUIREMENTS', requirements.length ? 0 : 1, '需求索引为空，没有任何需求可作为回归依据')
  push('NO_RULES', rules.length ? 0 : 1,
    `业务规则为空（需求 ${requirements.length} 条）：requirement→rule→scenario→case 追溯链第一段就断了`)

  const unconfirmed = rules.filter((rule) => rule.status !== 'confirmed')
  push('RULES_UNCONFIRMED', unconfirmed.length,
    `${unconfirmed.length} 条规则未确认（状态：${[...new Set(unconfirmed.map((r) => r.status || '空'))].join('、')}），不能作为回归判定依据`)

  const ruleByRequirement = new Map()
  for (const rule of rules) {
    const key = String(rule.requirementId || '')
    if (!key) continue
    ruleByRequirement.set(key, (ruleByRequirement.get(key) || 0) + 1)
  }
  const withoutRule = requirements.filter((req) => !ruleByRequirement.has(String(req.id)))
  push('REQUIREMENTS_WITHOUT_RULES', withoutRule.length,
    `${withoutRule.length} 条需求没有拆出规则（如 ${withoutRule.slice(0, 3).map((r) => r.id).join('、')}${withoutRule.length > 3 ? ' 等' : ''}）`)

  const withoutBlock = requirements.filter((req) => !blocksOfRequirement(req).length)
  push('REQUIREMENTS_WITHOUT_BLOCK', withoutBlock.length,
    `${withoutBlock.length} 条需求没有 blockId，无法追溯回需求原文`)

  // 只有文档里确实带图片引用、证据却为空时才算缺口。
  // 纯文字需求文档没有图片，证据为空是正常结果，不能因此判基线不完整。
  const imageRefBlocks = (snapshot.document?.blocks || [])
    .filter((block) => Array.isArray(block?.imageRefs) && block.imageRefs.length)
  push('NO_EVIDENCE', evidence.length === 0 && imageRefBlocks.length ? imageRefBlocks.length : 0,
    `文档里 ${imageRefBlocks.length} 个原文块带图片引用，但多模态证据为空：证据提取没有产出，依赖图片的规则无法确认`)
  const imageIntegrity = imageEvidenceIntegrity(snapshot.document, evidence)
  for (const gap of imageIntegrity.gaps) gaps.push(gap)
  const unresolvedImages = evidence.filter((item) => item.type === 'image' && item.status !== 'analyzed')
  push('EVIDENCE_UNRESOLVED', unresolvedImages.length,
    `${unresolvedImages.length} 条图片证据未解析（依赖它的规则只能停在待确认，不能据此判定需求通过）`)

  const taskState = String(manifest.taskState || '')
  const approvalStatus = approvalCredentialStatus(manifest)
  if (!approvalStatus.approved) {
    gaps.push({ code: 'NOT_HUMAN_APPROVED', count: 1,
      message: `未经有效人工审批：${approvalStatus.problems.join('；')}` })
  }
  if (!manifest.complete) {
    gaps.push({ code: 'MANIFEST_INCOMPLETE', count: 1, message: '快照 manifest.complete=false（需求索引未冻结完整）' })
  }

  return {
    versionId,
    snapshotComplete,
    snapshotProblems,
    baselineComplete: snapshotComplete && !gaps.length,
    gaps,
    approval: approvalStatus,
    counts: {
      requirements: requirements.length,
      rules: rules.length,
      rulesConfirmed: rules.length - unconfirmed.length,
      evidence: evidence.length,
      evidenceAnalyzed: evidence.filter((item) => item.status === 'analyzed').length,
      documentBlocks: (snapshot.document?.blocks || []).length,
      imageRefs: imageIntegrity.expectedRefs.length,
      evidenceMissing: imageIntegrity.missingRefs.length,
      humanApproved: approvalStatus.approved,
      taskState
    }
  }
}

/** 列出全部版本，按创建时间升序；同一时间按版本号稳定排序。 */
export function listVersions({ root } = {}) {
  const base = versionsRoot(root)
  if (!fs.existsSync(base)) return []
  return fs.readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(base, entry.name, 'manifest.json')))
    .map((entry) => read(path.join(base, entry.name, 'manifest.json')))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.versionId).localeCompare(String(b.versionId)))
}

/** 供影响图使用的需求块归属：需求正文 + 前置/后置条件块都算它的来源。 */
export function blocksOfRequirement(requirement) {
  return [requirement?.blockId, ...(requirement?.context || []).map((ctx) => ctx.blockId)].filter(Boolean)
}
