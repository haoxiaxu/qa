/** 能力返回块（结构随 renderType 变化，故用宽松类型，断言靠语义归一化） */
type CapabilityBlock = any

/**
 * 能力返回的语义归一化：kv / table / list / text 四种渲染类型统一拍平成文本，
 * 断言绑业务语义（ROI、回收期、瓶颈、参考建议），不绑死字段名。
 */
export function payload(block: CapabilityBlock): any {
  return (block as any).data ?? block
}

/** 把标题、摘要、note、sections、table、items 全部拼成一段可正则匹配的文本 */
export function allText(block: CapabilityBlock): string {
  const d = payload(block)
  const parts: string[] = []
  const push = (v: unknown) => {
    if (v !== null && v !== undefined && v !== '') parts.push(String(v))
  }

  push(d.title)
  push(d.summary)
  push(d.note)
  push(d.source)

  if (Array.isArray(d.sections)) {
    for (const s of d.sections) {
      push(s?.label)
      push(s?.value)
    }
  }

  if (d.table) {
    for (const c of d.table.columns ?? []) push(c?.label ?? c?.name ?? c)
    for (const row of d.table.rows ?? []) {
      if (Array.isArray(row)) row.forEach(push)
      else if (row && typeof row === 'object') Object.values(row).forEach(push)
    }
  }

  if (Array.isArray(d.items)) {
    for (const item of d.items) push(JSON.stringify(item))
  }

  if (typeof d.text === 'string') push(d.text)
  if (typeof d.content === 'string') push(d.content)

  return parts.join('\n')
}

/** 按 label 正则取某个 section 的值 */
export function sectionValue(block: CapabilityBlock, label: RegExp): string | undefined {
  const d = payload(block)
  const list: any[] = Array.isArray(d.sections) ? d.sections : []
  const hit = list.find((s) => label.test(String(s?.label ?? '')))
  return hit ? String(hit.value ?? '') : undefined
}

/** 取 section 的 label 列表，便于断言「四个维度都在」 */
export function sectionLabels(block: CapabilityBlock): string[] {
  const d = payload(block)
  return (Array.isArray(d.sections) ? d.sections : []).map((s: any) => String(s?.label ?? ''))
}

/** 从文本中按正则抽第一个数字，用于「分值是否在 0-100」这类可解析性断言 */
export function firstNumber(text: string | undefined, pattern: RegExp): number | undefined {
  if (!text) return undefined
  const m = pattern.exec(text)
  return m ? Number(m[1]) : undefined
}

/** 表格是否存在且至少一行 */
export function hasTableRows(block: CapabilityBlock, min = 1): boolean {
  const d = payload(block)
  return d?.renderType === 'table' && Array.isArray(d?.table?.rows) && d.table.rows.length >= min
}

/** 数组项数量（list 渲染） */
export function itemCount(block: CapabilityBlock): number {
  const d = payload(block)
  if (Array.isArray(d?.items)) return d.items.length
  if (Array.isArray(d?.list)) return d.list.length
  return 0
}

export function describe(block: CapabilityBlock): string {
  const d = payload(block)
  return `renderType=${d?.renderType} title=${d?.title ?? ''} summary=${(d?.summary ?? '').slice(0, 80)} sections=${sectionLabels(block).join('|')}`
}
