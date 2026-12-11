import fs from 'node:fs'
import path from 'node:path'
import { read, validateCases, write } from './model.mjs'

// A fresh process sees any adapters/registrations added by the generator in this round.
// 第三个参数是本批负责的需求编号清单：分批生成时只校验这一批，最终合并校验不带这个参数，
// 仍然按整份 index.json 要求全覆盖。
// 第四个参数是校验上下文：{coverage, gaps, checks}。也兼容直接传 coverage-plan.json
// （旧任务/手工调用），有规则阶段时用例必须落到规则与具体检查上，而不只是引用需求编号。
try {
  const dir = path.resolve(process.argv[2])
  const requirePath = process.argv[3] ? path.resolve(process.argv[3]) : ''
  const contextPath = process.argv[4] ? path.resolve(process.argv[4]) : ''
  // 第 5/6 个参数用于并行批次：各自的草稿与输出文件，避免同时写 draft.jsonl / models.validated.json。
  const draftFile = process.argv[5] ? path.resolve(process.argv[5]) : path.join(dir, 'draft.jsonl')
  const outFile = process.argv[6] ? path.resolve(process.argv[6]) : path.join(dir, 'models.validated.json')
  const require = requirePath && fs.existsSync(requirePath) ? JSON.parse(fs.readFileSync(requirePath, 'utf8')) : undefined
  let context = {}
  if (contextPath && fs.existsSync(contextPath)) {
    const loaded = read(contextPath)
    context = Array.isArray(loaded.rules) ? { coverage: loaded } : loaded
  }
  const cases = validateCases(draftFile, read(path.join(dir, 'index.json')), {
    require, coverage: context.coverage, gaps: context.gaps, checks: context.checks, scenarios: context.scenarios, maps: context.maps
  })
  write(outFile, cases)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
