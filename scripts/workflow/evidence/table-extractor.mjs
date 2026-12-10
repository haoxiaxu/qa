/**
 * 表格证据：Word / Excel 表格里的业务规则不走视觉模型。
 *
 * 表格本来就有真实单元格边界，OCR 反而会丢列。这里直接读结构化的 rows，
 * 生成「列名 + 单元格」元素，供规则引用（例如「状态=已下架 时 报名入口不可见」）。
 * 纯函数，输入是 document.json 里的 table 块。
 */

const text = (value) => String(value ?? '').trim()

export function extractTableEvidence(block = {}) {
  const rows = Array.isArray(block.rows) ? block.rows : []
  if (!rows.length) return null
  const header = (rows[0] || []).map(text)
  const elements = []
  const ocrText = []
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r] || []
    for (let c = 0; c < cells.length; c++) {
      const value = text(cells[c])
      if (!value) continue
      const column = header[c] || `列${c + 1}`
      elements.push({ id: `T${r}-${c + 1}`, kind: 'row', text: value, source: 'table', column, row: r })
      ocrText.push(`${column}：${value}`)
    }
  }
  if (!elements.length) return null
  return {
    type: 'table',
    ocrText,
    // 表格的「视觉描述」就是结构本身，不需要模型补一句自然语言。
    visualDescription: `${rows.length} 行 × ${Math.max(...rows.map((row) => row.length))} 列的表格，列名：${header.filter(Boolean).join('、')}`,
    elements,
    relationships: [],
    status: 'analyzed',
    // 结构化读取是确定性的，不需要模型置信度；给 1 表示「读到的就是文件里的」。
    confidence: 1,
    provider: 'local',
    model: 'table-reader',
    promptVersion: 'table@1'
  }
}

export function extractTableEvidences(blocks = []) {
  return (blocks || []).filter((block) => block && Array.isArray(block.rows) && block.rows.length)
    .map((block) => {
      const evidence = extractTableEvidence(block)
      return evidence ? { blockId: text(block.id), ...evidence } : null
    })
    .filter(Boolean)
}
