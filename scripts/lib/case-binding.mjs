import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { runPythonJson } from './python.mjs'
import { canonical } from '../../src/domain/case-model.mjs'
import { tablePath } from './case-source.mjs'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const READER = path.join(ROOT, 'scripts/case-table/read_xlsx.py')
const hash = (v) => createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')

export function definitionHash(file) {
  const doc = runPythonJson(READER, ['--file', file, '--strict'])
  // Results, evidence and timestamps can be updated without invalidating the test definition.
  // 验证方式决定执行期怎么判定，必须和预期文本一起进入审批哈希：改它等于改执行契约。
  const fields = ['id','title','module','reqs','tier','prio','param','assert','preconditions','steps','inputs','expected','model','dimension','paramData','executionMode','sideEffectsText','verificationText']
  return hash(doc.cases.map((row) => Object.fromEntries(fields.map((k) => {
    let value = row[k] ?? ''
    if (['model','paramData'].includes(k) && value) value = JSON.parse(value)
    return [k, value]
  }))).sort((a,b) => `${a.id}|${a.param}`.localeCompare(`${b.id}|${b.param}`)))
}

export function bindCaseTable(version, runDir) {
  const source = path.resolve(tablePath(version))
  const expected = definitionHash(source)
  const snapshot = runDir ? path.join(runDir, 'cases.xlsx') : ''
  if (snapshot) {
    fs.copyFileSync(source, snapshot, fs.constants.COPYFILE_EXCL)
    if (definitionHash(snapshot) !== expected || definitionHash(source) !== expected) throw new Error('创建快照期间用例表发生变化，请重新启动批次')
  }
  return { source, snapshot, definitionHash: expected }
}

export function verifyCaseBinding(binding, { target = false } = {}) {
  if (!binding?.definitionHash || !binding.source || !binding.snapshot) throw new Error('缺少批次用例表绑定，无法确认执行来源')
  const file = target ? binding.source : binding.snapshot
  if (!fs.existsSync(file) || definitionHash(file) !== binding.definitionHash) {
    throw new Error(`${target ? '原表' : '执行快照'}定义已变化，拒绝${target ? '回写' : '执行'}：${file}`)
  }
  return file
}
