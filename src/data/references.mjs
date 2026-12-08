import 'dotenv/config'
import { CORPUS } from './corpus.ts'
import * as PARAM from '../../config/params.mjs'
import { SAMPLES, FIXTURES } from './platform-samples.ts'
import { resolveReferences } from '../domain/references.mjs'

// Explicit public environment keys only. Credentials must never enter case models or plans.
export const CASE_ENV_KEYS = Object.freeze(['BASE_URL', 'BASE_URL_181', 'SAMPLE_SEARCH_MONTH'])
export function referenceProviders(data = {}) {
  return { CORPUS, PARAM, SAMPLE: { ...SAMPLES, ...FIXTURES },
    ENV: Object.fromEntries(CASE_ENV_KEYS.map((k) => [k, process.env[k]])), DATA: data }
}
export function resolveCaseData(value, where = '', data = {}) {
  return resolveReferences(value, referenceProviders(data), where)
}
