/**
 * 需求影响关系图（PR 5A / A3）。
 *
 * 图里的每一条边都必须来自某个真实字段，不允许「按模块批量连线」：
 *   block → requirement       index.json 的 blockId / context[].blockId
 *   requirement → rule        rules.json 的 requirementId
 *   rule → scenario           plan.json 的 scenarios[].rules
 *   scenario → case           coverage-map.json 的 cases[].scenarioId（旧任务用 plan.caseIds）
 *   case → expected           用例模型的 expected[].id
 *   expected → assertion       用例模型的 assert.type
 *   assertion → oracle        config/oracles.mjs 的 ORACLE_TYPES
 *   case → action             steps[].action（且必须在动作清单里）
 *   action → pageObject       动作清单的 page
 *   case → ref                expected[].check.ref / 步骤参数
 *   ref → pageObject          元素清单的 page
 *   rule → evidence           rules[].evidenceRefs / imageDependent 的块证据
 *
 * 断裂关系不吞掉：写成 broken 记录并带来源，回归编排据此扩大范围。
 */
import { createHash } from 'node:crypto'
import { ORACLE_TYPES } from '../../config/oracles.mjs'
import { UI_REFS } from '../../config/ui-contract.mjs'
import { blocksOfRequirement } from './requirement-versions.mjs'

const nodeId = (type, id) => `${type}:${id}`
const edgeId = (from, to, relation) => `${from}--${relation}-->${to}`

const NODE_TYPES = Object.freeze(['documentBlock', 'requirement', 'rule', 'scenario', 'testCase',
  'expected', 'assertion', 'oracle', 'action', 'ref', 'pageObject', 'evidence'])

/**
 * @param {object} options
 * @param {object} options.snapshot 新版本快照
 * @param {object} [options.plan]   plan.json
 * @param {Array} [options.cases]   用例模型（已归一）
 * @param {object} [options.coverageMap] coverage-map.json
 * @param {Array} [options.gaps]    capability-gaps.json 的 gaps
 * @param {object} [options.catalog] actionCatalog() 输出
 * @param {object} [options.changeManifest] 用于建立「编号变化」的历史关联
 */
export function buildImpactGraph({ snapshot, plan = null, cases = [], coverageMap = null, gaps = [],
  catalog = { refs: [], actions: [] }, changeManifest = null, generatedAt = new Date().toISOString() } = {}) {
  if (!snapshot?.index || !snapshot?.document) throw new Error('影响图需要需求版本快照（document.json + index.json）')
  const nodes = new Map(), edges = [], broken = []
  const addNode = (type, id, label, source) => {
    const key = nodeId(type, id)
    if (!nodes.has(key)) nodes.set(key, { id: key, type, key: String(id), label: String(label ?? id), source })
    return key
  }
  const addEdge = (from, to, relation, source) => {
    if (!from || !to) return
    const id = edgeId(from, to, relation)
    if (edges.some((edge) => edge.id === id)) return
    edges.push({ id, from, to, relation, source })
  }

  const blocks = new Map((snapshot.document.blocks || []).map((block) => [block.id, block]))
  const requirements = snapshot.index.requirements || []
  const rules = snapshot.rules?.rules || []
  const evidenceItems = snapshot.evidence?.items || []
  const refList = catalog.refs || []
  const actionList = catalog.actions || []
  const refNames = new Set([...UI_REFS, ...refList.map((ref) => ref.ref)])
  const actionsByName = new Map(actionList.map((action) => [action.action, action]))
  const refsByName = new Map(refList.map((ref) => [ref.ref, ref]))

  for (const block of blocks.values()) {
    addNode('documentBlock', block.id, `${block.id} ${String(block.text).slice(0, 40)}`,
      { file: 'document.json', field: 'blocks[].id' })
  }
  const reqById = new Map()
  for (const requirement of requirements) {
    reqById.set(requirement.id, requirement)
    addNode('requirement', requirement.id, requirement.text, { file: 'index.json', field: 'requirements[].id' })
    const owned = blocksOfRequirement(requirement)
    for (const blockId of owned) {
      if (!blocks.has(blockId)) {
        broken.push({ code: 'MISSING_BLOCK', severity: 'blocks', message: `${requirement.id} 引用了不存在的原文块 ${blockId}`,
          source: { file: 'index.json', field: 'requirements[].blockId', id: requirement.id } })
        continue
      }
      addEdge(nodeId('documentBlock', blockId), nodeId('requirement', requirement.id), 'specifies',
        { file: 'index.json', field: 'requirements[].blockId / context[].blockId', id: requirement.id })
    }
  }

  // 编号变化：旧编号如果是同一内容的改名，建立历史关联，不让旧用例失去归属。
  const aliases = new Map()
  for (const change of changeManifest?.changes || []) {
    if (!change.oldRequirementId && !(change.requirementId && change.newRequirementId)) continue
    const oldId = change.requirementId, newId = change.newRequirementId
    if (!oldId || !newId || oldId === newId) continue
    if (change.type !== 'RENAMED' && change.type !== 'MODIFIED') continue
    aliases.set(oldId, newId)
    addNode('requirement', oldId, `历史编号 ${oldId}（现为 ${newId}）`, { file: 'change-manifest.json', field: 'changes[].requirementId' })
    addEdge(nodeId('requirement', oldId), nodeId('requirement', newId), 'renamedTo',
      { file: 'change-manifest.json', field: 'changes[].newRequirementId', id: change.changeId })
  }

  const ruleById = new Map()
  for (const rule of rules) {
    ruleById.set(rule.id, rule)
    addNode('rule', rule.id, `${rule.condition} → ${rule.expected}`, { file: 'rules.json', field: 'rules[].id' })
    if (!reqById.has(rule.requirementId)) {
      broken.push({ code: 'DANGLING_RULE', severity: 'blocks', message: `规则 ${rule.id} 指向不存在的需求 ${rule.requirementId || '(空)'}`,
        source: { file: 'rules.json', field: 'rules[].requirementId', id: rule.id } })
    } else {
      addEdge(nodeId('requirement', rule.requirementId), nodeId('rule', rule.id), 'constrains',
        { file: 'rules.json', field: 'rules[].requirementId', id: rule.id })
    }
  }

  const scenarioById = new Map()
  for (const scenario of plan?.scenarios || []) {
    scenarioById.set(scenario.id, scenario)
    addNode('scenario', scenario.id, scenario.title, { file: 'plan.json', field: 'scenarios[].id' })
    for (const ruleId of scenario.rules || []) {
      if (!ruleById.has(ruleId)) {
        broken.push({ code: 'DANGLING_SCENARIO', severity: 'blocks', message: `场景 ${scenario.id} 引用了不存在的规则 ${ruleId}`,
          source: { file: 'plan.json', field: 'scenarios[].rules', id: scenario.id } })
        continue
      }
      addEdge(nodeId('rule', ruleId), nodeId('scenario', scenario.id), 'verifiedBy',
        { file: 'plan.json', field: 'scenarios[].rules', id: scenario.id })
    }
    for (const requirementId of scenario.reqs || []) {
      const resolved = aliases.get(requirementId) || requirementId
      if (!reqById.has(resolved)) {
        broken.push({ code: 'MISSING_REQUIREMENT', severity: 'blocks', message: `场景 ${scenario.id} 引用了不存在的需求 ${requirementId}`,
          source: { file: 'plan.json', field: 'scenarios[].reqs', id: scenario.id } })
      } else if (resolved !== requirementId) {
        addEdge(nodeId('scenario', scenario.id), nodeId('requirement', resolved), 'covers',
          { file: 'plan.json + change-manifest.json', field: 'scenarios[].reqs + renamedTo', id: scenario.id, inferred: true })
      }
    }
  }

  for (const rule of rules) {
    const refs = rule.evidenceRefs || []
    for (const ref of refs) {
      const evidence = evidenceItems.find((item) => item.evidenceId === ref.evidenceId)
      if (!evidence) {
        broken.push({ code: 'MISSING_EVIDENCE', severity: 'blocks', message: `规则 ${rule.id} 引用了不存在的证据 ${ref.evidenceId}`,
          source: { file: 'rules.json', field: 'rules[].evidenceRefs', id: rule.id } })
        continue
      }
      addEdge(nodeId('rule', rule.id), nodeId('evidence', evidence.evidenceId), 'dependsOnEvidence',
        { file: 'rules.json', field: 'rules[].evidenceRefs', id: rule.id })
    }
    // 依赖图片但没写 evidenceRefs：按原文块补边，注明是推断关系，影响分析不能漏掉它。
    if (!refs.length && rule.imageDependent) {
      const requirement = reqById.get(rule.requirementId)
      const owned = new Set(blocksOfRequirement(requirement))
      for (const evidence of evidenceItems) {
        if (!owned.has(evidence.blockId)) continue
        addEdge(nodeId('rule', rule.id), nodeId('evidence', evidence.evidenceId), 'dependsOnEvidence',
          { file: 'rules.json + evidence.json', field: 'imageDependent + blockId', id: rule.id, inferred: true })
      }
    }
  }
  for (const evidence of evidenceItems) {
    addNode('evidence', evidence.evidenceId, `${evidence.type} ${evidence.status} ${evidence.blockId}`,
      { file: 'evidence.json', field: 'items[].evidenceId' })
    if (evidence.blockId) {
      if (!blocks.has(evidence.blockId)) {
        broken.push({ code: 'MISSING_BLOCK', severity: 'blocks', message: `证据 ${evidence.evidenceId} 指向不存在的原文块 ${evidence.blockId}`,
          source: { file: 'evidence.json', field: 'items[].blockId', id: evidence.evidenceId } })
      } else {
        addEdge(nodeId('evidence', evidence.evidenceId), nodeId('documentBlock', evidence.blockId), 'extractedFrom',
          { file: 'evidence.json', field: 'items[].blockId', id: evidence.evidenceId })
      }
    }
  }

  const mappings = coverageMap?.cases || {}
  for (const testCase of cases) {
    const caseKey = addNode('testCase', testCase.id, testCase.title, { file: 'models.json', field: 'cases[].id' })
    for (const requirementId of testCase.reqs || []) {
      const target = aliases.get(requirementId) || requirementId
      if (!reqById.has(target)) {
        broken.push({ code: 'MISSING_REQUIREMENT', severity: 'blocks', message: `用例 ${testCase.id} 引用了不存在的需求 ${requirementId}`,
          source: { file: 'models.json', field: 'cases[].reqs', id: testCase.id } })
        continue
      }
      addEdge(caseKey, nodeId('requirement', target), 'covers',
        { file: 'models.json', field: 'cases[].reqs', id: testCase.id })
    }
    const mapping = mappings[testCase.id]
    if (mapping?.scenarioId && !scenarioById.has(mapping.scenarioId)) {
      broken.push({ code: 'DANGLING_CASE', severity: 'blocks', message: `用例 ${testCase.id} 映射到不存在的场景 ${mapping.scenarioId}`,
        source: { file: 'coverage-map.json', field: 'cases[].scenarioId', id: testCase.id } })
    } else if (mapping?.scenarioId) {
      addEdge(nodeId('scenario', mapping.scenarioId), caseKey, 'instantiatedBy',
        { file: 'coverage-map.json', field: 'cases[].scenarioId', id: testCase.id })
    } else {
      // 旧任务没有 coverage-map：退回 plan.scenarios[].caseIds，并标出来源，避免当成完整追溯。
      const owner = (plan?.scenarios || []).find((scenario) => (scenario.caseIds || []).includes(testCase.id))
      if (owner) {
        addEdge(nodeId('scenario', owner.id), caseKey, 'instantiatedBy',
          { file: 'plan.json', field: 'scenarios[].caseIds', id: testCase.id })
      } else {
        broken.push({ code: 'UNMAPPED_CASE', severity: 'blocks', message: `用例 ${testCase.id} 没有场景来源`,
          source: { file: 'coverage-map.json/plan.json', field: 'scenarioId/caseIds', id: testCase.id } })
      }
    }
    const assertType = String(testCase.assert?.type || '')
    if (assertType) {
      const assertionKey = addNode('assertion', `${testCase.id}:${assertType}`, assertType,
        { file: 'models.json', field: 'cases[].assert.type' })
      addEdge(caseKey, assertionKey, 'assertedBy', { file: 'models.json', field: 'cases[].assert.type', id: testCase.id })
      if (!ORACLE_TYPES[assertType]) {
        broken.push({ code: 'UNKNOWN_ORACLE', severity: 'blocks', message: `用例 ${testCase.id} 使用未注册的断言解释器 ${assertType}`,
          source: { file: 'models.json', field: 'cases[].assert.type', id: testCase.id } })
      } else {
        addEdge(assertionKey, nodeId('oracle', assertType), 'interpretedBy',
          { file: 'config/oracles.mjs', field: 'ORACLE_TYPES', id: assertType })
      }
    }
    const checkTypes = new Map()
    for (const expected of testCase.expected || []) {
      const expectedKey = addNode('expected', `${testCase.id}/${expected.id}`, expected.text,
        { file: 'models.json', field: 'cases[].expected[].id' })
      addEdge(caseKey, expectedKey, 'expects', { file: 'models.json', field: 'cases[].expected[].id', id: testCase.id })
      const check = expected.check
      if (check?.ref) {
        const refName = String(check.ref)
        if (refName !== '@page' && !refNames.has(refName)) {
          broken.push({ code: 'UNKNOWN_REF', severity: 'blocks', message: `用例 ${testCase.id} 的预期 ${expected.id} 引用未注册元素 ${refName}`,
            source: { file: 'models.json', field: 'cases[].expected[].check.ref', id: testCase.id } })
        } else if (refName !== '@page') {
          const refKey = addNode('ref', refName, refName, { file: 'src/pages/elements.ts', field: 'UI_ELEMENTS' })
          addEdge(caseKey, refKey, 'observes', { file: 'models.json', field: 'cases[].expected[].check.ref', id: testCase.id })
          const page = refsByName.get(refName)?.page
          if (page) {
            addNode('pageObject', page, page, { file: 'src/pages/elements.ts', field: 'UI_ELEMENTS[].page' })
            addEdge(refKey, nodeId('pageObject', page), 'belongsTo', { file: 'elements.ts', field: 'UI_ELEMENTS[].page', id: refName })
          }
        }
      }
      if (check && assertType) checkTypes.set(expected.id, assertType)
    }
    for (const step of testCase.steps || []) {
      const action = String(step.action || '')
      if (!action) continue
      if (!actionsByName.has(action)) {
        broken.push({ code: 'UNKNOWN_ACTION', severity: 'blocks', message: `用例 ${testCase.id} 的步骤 ${step.id} 使用未注册动作 ${action}`,
          source: { file: 'models.json', field: 'cases[].steps[].action', id: testCase.id } })
        continue
      }
      const actionKey = addNode('action', action, action, { file: 'src/pages/elements.ts', field: 'UI_ACTIONS' })
      addEdge(caseKey, actionKey, 'performs', { file: 'models.json', field: 'cases[].steps[].action', id: testCase.id })
      const page = actionsByName.get(action)?.page
      if (page) {
        addNode('pageObject', page, page, { file: 'src/pages/elements.ts', field: 'UI_ACTIONS[].page' })
        addEdge(actionKey, nodeId('pageObject', page), 'runsOn', { file: 'elements.ts', field: 'UI_ACTIONS[].page', id: action })
      }
      for (const ref of actionsByName.get(action)?.refs || []) {
        if (!refNames.has(ref)) continue
        const refKey = addNode('ref', ref, ref, { file: 'src/pages/elements.ts', field: 'UI_ELEMENTS' })
        addEdge(actionKey, refKey, 'locates', { file: 'elements.ts', field: 'UI_ACTIONS[].body', id: action })
      }
    }
  }

  for (const gap of gaps) {
    for (const ruleId of gap.ruleIds || []) {
      if (!ruleById.has(ruleId)) continue
      addEdge(nodeId('rule', ruleId), nodeId('scenario', gap.scenarioId), 'blockedByGap',
        { file: 'capability-gaps.json', field: 'gaps[].ruleIds', id: gap.scenarioId })
    }
  }

  const graph = {
    schemaVersion: 1,
    versionId: snapshot.manifest?.versionId || snapshot.index.version,
    generatedAt,
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => a.id.localeCompare(b.id)),
    aliases: Object.fromEntries([...aliases.entries()].sort()),
    broken: broken.sort((a, b) => `${a.code}|${a.source.id}`.localeCompare(`${b.code}|${b.source.id}`)),
    counts: { nodes: nodes.size, edges: edges.length, broken: broken.length }
  }
  graph.graphHash = graphHashOf(graph)
  return graph
}

/** 图指纹：计划审批要绑定这一份关系，改了图审批即失效。 */
export function graphHashOf(graph) {
  return createHash('sha256').update(JSON.stringify({
    versionId: graph.versionId,
    nodes: graph.nodes.map((node) => [node.id, node.type]),
    edges: graph.edges.map((edge) => [edge.from, edge.to, edge.relation, edge.source?.file || '', edge.source?.inferred === true]),
    broken: graph.broken.map((item) => [item.code, item.source?.id || ''])
  })).digest('hex')
}

/** 邻接索引：正向/反向分析都从这里走，避免每次全表扫描。 */
export function indexGraph(graph) {
  const out = new Map(), into = new Map()
  for (const node of graph.nodes || []) { out.set(node.id, []); into.set(node.id, []) }
  for (const edge of graph.edges || []) {
    if (!out.has(edge.from)) out.set(edge.from, [])
    if (!into.has(edge.to)) into.set(edge.to, [])
    out.get(edge.from).push(edge)
    into.get(edge.to).push(edge)
  }
  return { out, into }
}

/** 正向追溯：从原文块/需求出发，返回所有下游节点（含关系边）。 */
export function traceForward(graph, startId, { maxDepth = 12 } = {}) {
  const { out } = indexGraph(graph)
  const seenNodes = new Set([startId]), seenEdges = [], queue = [[startId, 0]]
  while (queue.length) {
    const [current, depth] = queue.shift()
    if (depth >= maxDepth) continue
    for (const edge of out.get(current) || []) {
      if (!seenEdges.some((item) => item.id === edge.id)) seenEdges.push(edge)
      if (!seenNodes.has(edge.to)) { seenNodes.add(edge.to); queue.push([edge.to, depth + 1]) }
    }
  }
  return { nodes: [...seenNodes], edges: seenEdges }
}

/** 反向影响分析：从断言/用例/证据回溯到需求与原文块。 */
export function traceBackward(graph, startId, { maxDepth = 12 } = {}) {
  const { into } = indexGraph(graph)
  const seenNodes = new Set([startId]), seenEdges = [], queue = [[startId, 0]]
  while (queue.length) {
    const [current, depth] = queue.shift()
    if (depth >= maxDepth) continue
    for (const edge of into.get(current) || []) {
      if (!seenEdges.some((item) => item.id === edge.id)) seenEdges.push(edge)
      // 反向遍历要沿边的起点走：into(current) 里的边是 from → current。
      if (!seenNodes.has(edge.from)) { seenNodes.add(edge.from); queue.push([edge.from, depth + 1]) }
    }
  }
  return { nodes: [...seenNodes], edges: seenEdges }
}

const keysOf = (graph, ids, type) => ids
  .filter((id) => id.startsWith(`${type}:`))
  .map((id) => id.slice(type.length + 1))

/**
 * 计算每组变化的影响范围。
 *
 * 起点有三种：需求变化（新编号，旧编号经 alias 解析）、证据变化（证据节点）、
 * 以及无法归属的变化（用原文块节点）。返回 complete 标记：
 * 受影响规则没有落到任何用例、或用例没有断言，都算追溯不完整，回归范围不得缩小。
 */
export function impactOfChanges(graph, changes = []) {
  const { out, into } = indexGraph(graph)
  const reach = (startId, direction) => {
    const nodes = new Set([startId]), edges = []
    const queue = [[startId, 0]]
    while (queue.length) {
      const [current, depth] = queue.shift()
      if (depth >= 10) continue
      const list = direction === 'forward' ? (out.get(current) || []) : (into.get(current) || [])
      for (const edge of list) {
        edges.push(edge)
        const next = direction === 'forward' ? edge.to : edge.from
        if (!nodes.has(next)) { nodes.add(next); queue.push([next, depth + 1]) }
      }
    }
    return { nodes, edges }
  }
  return changes.map((change) => {
    const roots = []
    const requirementId = change.newRequirementId || change.requirementId
    if (requirementId) {
      const resolved = graph.aliases?.[requirementId] || requirementId
      if (graph.nodes.some((node) => node.id === nodeId('requirement', resolved))) roots.push(nodeId('requirement', resolved))
      if (requirementId !== resolved && graph.nodes.some((node) => node.id === nodeId('requirement', requirementId))) {
        roots.push(nodeId('requirement', requirementId))
      }
    }
    for (const evidence of change.evidenceChanges || []) {
      for (const evidenceId of [evidence.oldEvidenceId, evidence.newEvidenceId].filter(Boolean)) {
        if (graph.nodes.some((node) => node.id === nodeId('evidence', evidenceId))) roots.push(nodeId('evidence', evidenceId))
      }
    }
    if (!roots.length && (change.newBlockId || change.blockId)) {
      for (const blockId of [change.newBlockId, change.blockId].filter(Boolean)) {
        if (graph.nodes.some((node) => node.id === nodeId('documentBlock', blockId))) roots.push(nodeId('documentBlock', blockId))
      }
    }
    const forward = roots.flatMap((root) => [...reach(root, 'forward').nodes])
    const backward = roots.flatMap((root) => [...reach(root, 'backward').nodes])
    const all = new Set([...forward, ...backward])
    // 证据变化必须沿「规则 → 证据」的反向边找回规则，所以正反两向都收。
    const ruleIds = keysOf(graph, [...all], 'rule')
    const scenarioIds = keysOf(graph, [...all], 'scenario')
    const caseIds = keysOf(graph, [...all], 'testCase')
    const assertionIds = keysOf(graph, [...all], 'assertion')
    const pageIds = keysOf(graph, [...all], 'pageObject').filter((id) => !id.startsWith('缺口:'))
    const evidenceIds = keysOf(graph, [...all], 'evidence')
    const caseHasAssertion = new Set(graph.edges.filter((edge) => edge.relation === 'assertedBy')
      .map((edge) => edge.from.slice('testCase:'.length)))
    const reasons = []
    if (!roots.length) reasons.push('变化无法定位到需求或原文块（追溯起点缺失）')
    if (ruleIds.length && !caseIds.length) reasons.push('受影响规则没有对应用例')
    for (const caseId of caseIds) if (!caseHasAssertion.has(caseId)) reasons.push(`用例 ${caseId} 没有断言`)
    const graphBroken = (graph.broken || []).filter((item) => item.severity === 'blocks')
    if (graphBroken.length) reasons.push(`图中存在 ${graphBroken.length} 条断裂关系，影响范围可能被低估`)
    const complete = !reasons.length && graphBroken.length === 0
    return {
      changeId: change.changeId, type: change.type, requirementId: change.requirementId,
      newRequirementId: change.newRequirementId,
      roots, ruleIds, scenarioIds, caseIds, assertionIds, pageIds, evidenceIds,
      reasons, complete,
      // 断裂关系是全局事实：某一条变化算得再完整，也不能抵消图里其他断链。
      graphBroken: graphBroken.length
    }
  })
}

/** 断裂关系单独报告：按严重程度与来源聚合，供审核表和回归范围决策使用。 */
export function brokenReport(graph) {
  const groups = new Map()
  for (const item of graph.broken || []) {
    const key = item.code
    if (!groups.has(key)) groups.set(key, { code: key, severity: item.severity, count: 0, items: [] })
    const group = groups.get(key)
    group.count += 1
    group.items.push(item)
  }
  return [...groups.values()].sort((a, b) => a.code.localeCompare(b.code))
}

/**
 * 页面对象被多少条用例引用：风险分级里的「页面共享程度」必须来自真实边，
 * 不能用页面在目录里出现的次数冒充。
 */
export function pageUsageOf(graph) {
  const map = pageCasesOf(graph)
  return Object.fromEntries(Object.entries(map).map(([page, cases]) => [page, cases.length]))
}

/** 页面对象 → 用例清单：公共页面改动要能点名到每一条受影响用例。 */
export function pageCasesOf(graph) {
  const { into } = indexGraph(graph)
  const usage = {}
  for (const node of graph.nodes || []) {
    if (node.type !== 'pageObject') continue
    const caseIds = new Set()
    const queue = [node.id]
    const seen = new Set([node.id])
    while (queue.length) {
      const current = queue.shift()
      for (const edge of into.get(current) || []) {
        if (seen.has(edge.from)) continue
        seen.add(edge.from)
        if (edge.from.startsWith('testCase:')) caseIds.add(edge.from.slice('testCase:'.length))
        else queue.push(edge.from)
      }
    }
    usage[node.key] = [...caseIds].sort()
  }
  return usage
}

export { nodeId }
