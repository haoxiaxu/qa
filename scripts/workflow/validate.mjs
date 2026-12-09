import fs from 'node:fs'
import path from 'node:path'
import { read, validateCases, write } from './model.mjs'

// A fresh process sees any adapters/registrations added by the generator in this round.
// 第三个参数是本批负责的需求编号清单：分批生成时只校验这一批，最终合并校验不带这个参数，
// 仍然按整份 index.json 要求全覆盖。
try {
  const dir = path.resolve(process.argv[2])
  const requirePath = process.argv[3] ? path.resolve(process.argv[3]) : ''
  const require = requirePath && fs.existsSync(requirePath) ? JSON.parse(fs.readFileSync(requirePath, 'utf8')) : undefined
  const cases = validateCases(path.join(dir, 'draft.jsonl'), read(path.join(dir, 'index.json')), { require })
  write(path.join(dir, 'models.validated.json'), cases)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}