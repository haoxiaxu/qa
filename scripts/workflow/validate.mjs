import fs from 'node:fs'
import path from 'node:path'
import { read, validateCases, write } from './model.mjs'

// A fresh process sees any adapters/registrations added by the generator in this round.
try {
  const dir = path.resolve(process.argv[2])
  const cases = validateCases(path.join(dir, 'draft.jsonl'), read(path.join(dir, 'index.json')))
  write(path.join(dir, 'models.validated.json'), cases)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
