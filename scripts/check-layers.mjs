#!/usr/bin/env node
/**
 * check:layers —— 依赖方向检查。
 *
 * 分层不是写在 README 里的图，而是 import 的方向。这里只钉 6 条**已经成立**的边：
 *   A. config 不得依赖运行时实现（src/pages|capabilities|fixtures）；口径可以依赖数据（src/data）
 *   B. src/pages 不得 import src/capabilities 的值，只能 `import type`
 *   C. src/capabilities 不得 import src/fixtures（夹具在最外层装配）
 *   D. scripts/lib 不得 import scripts/ai（基础库不能反向依赖生产脚本）
 *   E. scripts/ai 不得 import src/pages（AI 生产段只碰注册表与文档，不碰页面实现）
 *   F. src 不得 import scripts
 *
 * 只做「方向」判断，不评价文件粒度；新增分层时在这里加一条边，而不是靠 review 记。
 *
 * 用法：node scripts/check-layers.mjs [--json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, exts, out)
    else if (exts.some((x) => p.endsWith(x))) out.push(p)
  }
  return out
}

const files = [
  ...walk(path.join(ROOT, 'config'), ['.mjs']),
  ...walk(path.join(ROOT, 'scripts'), ['.mjs']),
  ...walk(path.join(ROOT, 'src'), ['.ts', '.mjs'])
]

const layerOf = (rel) => {
  if (rel.startsWith('config/')) return 'config'
  if (rel.startsWith('scripts/ai/')) return 'scripts.ai'
  if (rel.startsWith('scripts/lib/')) return 'scripts.lib'
  if (rel.startsWith('scripts/')) return 'scripts'
  if (rel.startsWith('src/pages/')) return 'src.pages'
  if (rel.startsWith('src/capabilities/')) return 'src.capabilities'
  if (rel.startsWith('src/fixtures/')) return 'src.fixtures'
  if (rel.startsWith('src/data/')) return 'src.data'
  if (rel.startsWith('src/domain/')) return 'src.domain'
  if (rel.startsWith('src/')) return 'src'
  return ''
}

const rules = [
  {
    name: 'domain',
    from: (l) => l === 'src.domain',
    to: (l) => l !== 'src.domain',
    msg: '纯用例模型与引用解析不得依赖项目配置、页面或脚本'
  },
  {
    name: 'A',
    from: (l) => l === 'config',
    to: (l) => ['src.pages', 'src.capabilities', 'src.fixtures'].includes(l),
    msg: 'config 只能依赖数据（src/data）与口径，不能依赖运行时实现'
  },
  {
    name: 'B',
    from: (l) => l === 'src.pages',
    to: (l) => l === 'src.capabilities',
    typeOnly: true,
    msg: 'src/pages 只能 import type capabilities（值依赖会造成页面层反向依赖断言层）'
  },
  {
    name: 'C',
    from: (l) => l === 'src.capabilities',
    to: (l) => l === 'src.fixtures',
    // data-ns 是「测试数据命名空间」纯函数，不是页面夹具；把它当数据依赖放行
    allow: (relTo) => /^src\/fixtures\/data-/.test(relTo),
    msg: 'src/capabilities 不得依赖 src/fixtures：夹具在 fixtures/*.ts 装配时传入'
  },
  {
    name: 'D',
    from: (l) => l === 'scripts.lib',
    to: (l) => l === 'scripts.ai',
    msg: 'scripts/lib 是基础库，不得反向依赖 scripts/ai'
  },
  {
    name: 'E',
    from: (l) => l === 'scripts.ai',
    to: (l) => l === 'src.pages',
    msg: 'scripts/ai 只碰注册表与文档，不直接 import 页面实现'
  },
  {
    name: 'F',
    from: (l) => l.startsWith('src'),
    to: (l) => l.startsWith('scripts'),
    // fixtures 是装配层，允许复用 scripts/lib 的编号/证据路径规则（用例 id、evidence 目录）
    allow: (relTo, fromLayer) => fromLayer === 'src.fixtures' && relTo.startsWith('scripts/lib/'),
    msg: 'src 不得 import scripts（fixtures 复用 scripts/lib 工具除外）'
  }
]

const problems = []
for (const file of files) {
  const relFrom = path.relative(ROOT, file).replace(/\\/g, '/')
  const fromLayer = layerOf(relFrom)
  if (!fromLayer) continue
  const src = fs.readFileSync(file, 'utf8')
  const lines = src.split(/\r?\n/)
  for (const [i, line] of lines.entries()) {
    const m = /^\s*(import|export)\s+(type\s+)?[^'"]*from\s+'([^']+)'/.exec(line)
    if (!m) continue
    const spec = m[3]
    if (!spec.startsWith('.')) continue
    let target = path.resolve(path.dirname(file), spec)
    if (!fs.existsSync(target)) {
      if (fs.existsSync(`${target}.ts`)) target = `${target}.ts`
      else if (fs.existsSync(`${target}.mjs`)) target = `${target}.mjs`
      else if (fs.existsSync(path.join(target, 'index.ts'))) target = path.join(target, 'index.ts')
      else continue
    }
    const relTo = path.relative(ROOT, target).replace(/\\/g, '/')
    const toLayer = layerOf(relTo)
    for (const rule of rules) {
      if (!rule.from(fromLayer) || !rule.to(toLayer)) continue
      if (rule.typeOnly && m[2]) continue
      if (rule.allow && rule.allow(relTo, fromLayer)) continue
      problems.push(`${relFrom}:${i + 1} 违反 ${rule.name}：${fromLayer} → ${toLayer}（${spec}）。${rule.msg}`)
    }
  }
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ files: files.length, problems }, null, 2))
} else {
  console.log('=== 依赖方向检查 ===')
  console.log(`  扫描 ${files.length} 个文件，${rules.length} 条边`)
  if (problems.length) {
    console.log(`\n✗ 发现 ${problems.length} 处反向依赖：`)
    for (const p of problems.slice(0, 30)) console.log(`  - ${p}`)
    if (problems.length > 30) console.log(`  ……另有 ${problems.length - 30} 处`)
  } else {
    console.log('\n✓ 依赖方向正确')
  }
}
process.exit(problems.length ? 1 : 0)
