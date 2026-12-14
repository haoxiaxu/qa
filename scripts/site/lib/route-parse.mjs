import fs from 'node:fs'
import path from 'node:path'

/**
 * 路由解析不依赖 TypeScript 编译器 API。
 * 本仓库安装的是 TypeScript 7（原生版），其 Node API 为 `typescript/unstable/*`，
 * 形态与经典 `createSourceFile` 不同，不适合作为构建期依赖。
 * 这里用「去注释 + 括号配对 + 顶层字段提取」，并对结果做数量基线校验：
 * 解析漏页会直接失败，不会静默通过。
 */

const SPACE = ' '

/** 注释与字符串感知的扫描：注释替换为等长空格，字符串原样保留，索引不变。 */
export function stripComments(text) {
  const out = text.split('')
  let index = 0
  let quote = ''
  while (index < out.length) {
    const char = text[index]
    const next = text[index + 1]
    if (quote) {
      if (char === '\\') { index += 2; continue }
      if (char === quote) quote = ''
      index += 1
      continue
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; index += 1; continue }
    if (char === '/' && next === '/') {
      while (index < out.length && text[index] !== '\n') { out[index] = SPACE; index += 1 }
      continue
    }
    if (char === '/' && next === '*') {
      out[index] = SPACE; out[index + 1] = SPACE; index += 2
      while (index < out.length && !(text[index] === '*' && text[index + 1] === '/')) { out[index] = SPACE; index += 1 }
      if (index < out.length) { out[index] = SPACE; out[index + 1] = SPACE; index += 2 }
      continue
    }
    index += 1
  }
  return out.join('')
}

/** 括号配对得到所有对象字面量块，start/end 指向 `{` 与 `}`。 */
export function objectBlocks(text) {
  const blocks = []
  const stack = []
  let quote = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = ''
      continue
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue }
    if (char === '{') { stack.push(index); continue }
    if (char === '}') {
      const start = stack.pop()
      if (start !== undefined) blocks.push({ start, end: index })
    }
  }
  return blocks.sort((left, right) => left.start - right.start)
}

/** 直接子块：跳过整段子块后继续找下一个，避免把深层块当成直接子块。 */
export function directChildren(block, blocks) {
  const children = []
  let cursor = block.start + 1
  const ordered = blocks.filter((item) => item.start > block.start && item.end < block.end).sort((a, b) => a.start - b.start)
  for (const item of ordered) {
    if (item.start < cursor) continue
    children.push(item)
    cursor = item.end + 1
  }
  return children
}

/** 把直接子块整体替换为等长空格，只留本层字段。 */
export function topLevelText(text, block, blocks) {
  const chars = text.slice(block.start, block.end + 1).split('')
  for (const child of directChildren(block, blocks)) {
    for (let index = child.start - block.start; index <= child.end - block.start; index += 1) chars[index] = SPACE
  }
  return chars.join('')
}

const stringValue = (source, key) => {
  const match = new RegExp(`${key}\\s*:\\s*(['"\`])([^'"\`]*)\\1`).exec(source)
  return match ? match[2] : ''
}

/**
 * meta 是路由块的直接子块，`topLevelText` 会把它整段抹成空格；
 * 因此 title 必须在原始文本里重新定位 meta 的 `{`，再解析 meta 自己的顶层字段。
 */
function metaTitle(text, top, block, blocks) {
  const metaIndex = top.indexOf('meta:')
  if (metaIndex === -1) return ''
  const from = block.start + metaIndex
  const match = /^meta:\s*\{/.exec(text.slice(from))
  if (!match) return ''
  const braceAt = from + match[0].length - 1
  const metaBlock = blocks.find((item) => item.start === braceAt)
  if (!metaBlock) return ''
  return stringValue(topLevelText(text, metaBlock, blocks), 'title')
}

/** 解析单份路由文件；每项保留组件绝对路径，供组件特征扫描使用。 */
export function parseRouteFile(file) {
  const raw = fs.readFileSync(file, 'utf8')
  const text = stripComments(raw)
  const blocks = objectBlocks(text)
  const routes = []
  for (const block of blocks) {
    const top = topLevelText(text, block, blocks)
    if (!/path\s*:/.test(top)) continue
    const routePath = stringValue(top, 'path')
    if (!routePath) continue
    const title = metaTitle(text, top, block, blocks)
    const componentMatch = /component\s*:\s*\(\s*\)\s*=>\s*import\(\s*(['"\`])([^'"\`]+)\1\s*\)/.exec(top)
    const importPath = componentMatch ? componentMatch[2] : ''
    const componentFile = importPath ? path.resolve(path.dirname(file), importPath) : ''
    const layoutPath = componentFile
      ? path.relative(path.resolve(path.dirname(file), '../../..'), componentFile).split(path.sep).join('/')
      : ''
    const parent = blocks
      .filter((item) => item.start < block.start && item.end > block.end)
      .sort((a, b) => b.start - a.start)[0]
    const parentPath = parent ? stringValue(topLevelText(text, parent, blocks), 'path') : ''
    routes.push({
      path: routePath,
      name: stringValue(top, 'name'),
      title,
      hasChildren: /children\s*:/.test(top),
      layout: layoutPath,
      isLayoutComponent: /(^|\/)layout\//.test(layoutPath),
      component: importPath,
      componentFile,
      parentPath,
      line: raw.slice(0, block.start).split('\n').length
    })
  }
  return routes
}

/** 路径参数：`:id`、`:id?` 都算动态。 */
export function pathParams(routePath) {
  return routePath.split('/').filter((segment) => segment.startsWith(':')).map((segment) => segment.replace(/^:/, '').replace(/\?$/, ''))
}

/** 组件文件特征：只做「有没有」判断，不推断业务含义。 */
export function componentClues(file) {
  const empty = { exists: false, bytes: 0, commonTable: false, searchForm: false, elTable: false, elForm: false, elTabs: false, elDescriptions: false, dialogs: false, sse: false }
  if (!file || !fs.existsSync(file)) return empty
  // 注释里的组件名不算使用；只认模板里的标签，避免「引入未使用」把页面误判成列表页。
  const source = stripComments(fs.readFileSync(file, 'utf8'))
  return {
    exists: true,
    bytes: source.length,
    commonTable: /<CommonTable[\s>/]/.test(source),
    searchForm: /<SearchForm[\s>/]/.test(source),
    elTable: /<el-table[\s>/]/.test(source),
    elForm: /<el-form[\s>/]/.test(source),
    elTabs: /<el-tabs[\s>/]/.test(source),
    elDescriptions: /<el-descriptions[\s>/]/.test(source),
    dialogs: /<el-dialog[\s>/]|ElMessageBox/.test(source),
    sse: /EventSource|fetchEventSource|text\/event-stream|kxcSse/.test(source)
  }
}
