/**
 * 类型门面：判定逻辑只在 `scripts/site/lib/judge.mjs` 一处实现。
 * 这里保留 TS 类型，供 Playwright 侧调用时有补全；不复制任何判定分支。
 */
import { decide as decideImpl } from '../../scripts/site/lib/judge.mjs'

export type PageType = 'list' | 'detail' | 'form' | 'dashboard' | 'custom' | 'layout'
export type Status = 'PASS' | 'WARN' | 'FAIL' | 'BLOCKED'

export type MainQueryObservation = {
  configured: boolean
  observed: boolean
  status: number | null
  code: number | null
  blocked: boolean
}

export type RequiredQueryExpectation = {
  name?: string
  url: string
  method?: string
  expectedStatus?: number
  expectedCode?: number
}

export type RequiredQueryObservation = RequiredQueryExpectation & {
  observed: boolean
  status: number | null
  code: number | null
  blocked: boolean
}

export type Observation = {
  pageType: PageType
  docStatus: number | null
  navError: string
  bodyTextLength: number
  tables: number
  searchForms: number
  forms: number
  canvases: number
  detailBlocks: number
  mainQuery: MainQueryObservation | null
  requiredQueries?: RequiredQueryObservation[]
  consoleErrors: number
  requestFailures: number
  loginRedirect?: boolean
  finalUrl?: string
}

export type Verdict = { status: Status; reasons: string[]; expected: string[] }

export function decide(observation: Observation): Verdict {
  return decideImpl(observation) as Verdict
}