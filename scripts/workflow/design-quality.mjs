// 从需求正文独立推导测试输入。这里只处理句意明确的格式，不替产品规定默认排序或加载批量。
export function designPoints(requirement) {
  const source = String(requirement.text || '').replace(/\s/g, '')
  const points = []
  for (const match of source.matchAll(/按([\p{L}\d]{1,16}(?:[、/／][\p{L}\d]{1,16})+?)(?:进行)?排序/gu)) {
    for (const key of match[1].split(/[、/／]/)) points.push({ type: 'sort', key })
  }
  const limit = /默认(?:展示|显示)前(\d{1,4})条/.exec(source)
  if (limit && Number(limit[1]) > 1) {
    const n = Number(limit[1])
    for (const size of [n - 1, n, n + 1]) points.push({ type: 'firstPage', size, count: Math.min(size, n) })
  }
  if (/点击【?查看更多】?加载下一批/.test(source)) points.push({ type: 'loadMore' })
  return points
}

function matches(point, input) {
  const compact = input.replace(/\s/g, '')
  if (point.type === 'sort') return compact.includes(point.key) && compact.includes('排序')
  if (point.type === 'loadMore') return compact.includes('查看更多')
  return new RegExp(`(?<![0-9])${point.size}条`).test(compact)
}

export function checkPlanDesign(requirements, scenarios, rules) {
  const owners = new Map(rules.map((rule) => [rule.id, rule.requirementId]))
  for (const scene of scenarios) {
    delete scene.designPoints
    for (const id of scene.rules || []) {
      if (!scene.reqs.includes(owners.get(id))) throw new Error(`场景「${scene.title}」规则 ${id} 与需求不匹配`)
      if (!scene.checks.some((check) => check.ruleId === id)) throw new Error(`场景「${scene.title}」规则 ${id} 缺少对应检查`)
    }
    for (const check of scene.checks || []) {
      if (!scene.rules.includes(check.ruleId)) throw new Error(`场景「${scene.title}」检查 ${check.ruleId} 不属于本场景`)
    }
  }
  const missing = []
  for (const req of requirements) {
    const points = designPoints(req)
    if (!points.length) continue
    const covered = new Set()
    for (const scene of scenarios) {
      if (!scene.rules?.some((id) => owners.get(id) === req.id)) continue
      const hits = points.filter((p) => matches(p, p.type === 'firstPage' ? String(scene.conditions?.sample || '') : scene.steps.join(' ')))
      // 合写多个互斥输入不能抵多条测试。保留匹配依据，生成时再检查其是否落进用例。
      for (const p of hits) {
        if (hits.filter((other) => other.type === p.type).length !== 1) continue
        covered.add(p)
        scene.designPoints ||= []
        scene.designPoints.push({ ...p, requirementId: req.id })
      }
    }
    for (const point of points) if (!covered.has(point)) missing.push(`${req.id} 缺少独立场景：${point.type === 'sort'
      ? `步骤写明按${point.key}排序` : point.type === 'loadMore' ? '点击查看更多加载下一批' : `conditions.sample 明确 ${point.size} 条样本，首屏 ${point.count} 条`}`)
  }
  if (missing.length) throw new Error(missing.join('\n'))
}

const placeholder = /^(?:符合(?:需求|预期)|与(?:需求|预期|原文)一致|(?:页面|功能|显示|操作|结果|系统|数据)?正常|正确显示|显示正确|需求原文规定的标题)[。！]?$/

export function checkCaseDesign(scenario, cases) {
  const bound = new Set()
  for (const c of cases) {
    if (!['agent', 'manual'].includes(c.executionMode)) continue
    for (const e of c.expected || []) {
      if (!scenario.rules?.includes(e.ruleId)) throw new Error(`${scenario.id} 预期 ${e.id} 必须绑定本场景的真实 ruleId`)
      bound.add(e.ruleId)
      const v = e.verification
      if (placeholder.test(String(e.text).trim()) || placeholder.test(String(v?.value).trim())) throw new Error(`${scenario.id} 预期 ${e.id} 需提供可核对的具体结果`)
      if (c.executionMode !== 'agent' || !v) continue
      if (!v.kind?.startsWith('url') && !String(v.targetHint || '').trim()) throw new Error(`${scenario.id} 预期 ${e.id} 缺少检查对象 targetHint`)
      if (/刷新(?:页面)?后/.test(e.text) && !v.requiresReload) throw new Error(`${scenario.id} 预期 ${e.id} 需 requiresReload:true`)
      if (['visible', 'hidden'].includes(v.kind) && /(?:持久化|保存成功并|记录类型为|字段值为|数量为|共\s*\d+\s*条)/.test(e.text)) {
        throw new Error(`${scenario.id} 预期 ${e.id} 仅检查可见性无法证明业务值，请用精确检查或保留人工验证`)
      }
    }
  }
  if (cases.every((c) => ['agent', 'manual'].includes(c.executionMode))) {
    for (const id of scenario.rules || []) if (!bound.has(id)) throw new Error(`${scenario.id} 缺少验证 ${id} 的预期`)
  }
  for (const point of scenario.designPoints || []) {
    const found = cases.some((c) => {
      if (!c.reqs?.includes(point.requirementId)) return false
      if (point.type === 'loadMore') return matches(point, c.steps.map((s) => s.text).join(' '))
      if (point.type === 'sort') {
        return matches(point, c.steps.map((s) => s.text).join(' '))
          && c.expected.some((e) => /顺序|排序|升序|降序|排列|从高到低|从低到高/.test(e.text)
            && (c.executionMode !== 'agent' || ['textEquals', 'attributeEquals', 'valueEquals'].includes(e.verification?.kind)))
      }
      if (!matches(point, [...(c.preconditions || []), ...(c.inputs || [])].join(' '))) return false
      return c.expected.some((e) => matches({ size: point.count }, e.text)
        && (c.executionMode !== 'agent' || (e.verification?.kind === 'count' && e.verification.value === point.count)))
    })
    if (!found) throw new Error(`${scenario.id} 用例遗漏测试输入或预期：${JSON.stringify(point)}`)
  }
}
