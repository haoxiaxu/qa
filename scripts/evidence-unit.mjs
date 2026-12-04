/**
 * gate-unit 风格的自测：证据自动采集的**纯函数**部分。
 *
 * 为什么要单独测 caseIdOf：证据目录名直接决定「评审会上能不能按用例编号找到现场」。
 * 编号解析一旦漂移（把 MKT-03 解析成 MKT、或把带后缀的 PC-04b 截断成 PC-04），
 * 截图会落到错误目录，附件看起来齐全、其实挂错了用例——比没有证据更糟。
 *
 * 运行：node scripts/evidence-unit.mjs
 * 退出：0 = 全部符合预期；1 = 有场景不符合预期
 *
 * 不 import playwright（该模块在纯 node 下不可用），而是直接复用 scripts/lib/case-id.mjs
 * 的 caseIdOfTitle —— 它同时被 src/fixtures/evidence-auto.ts 引用，是标题编号解析的唯一实现。
 * 本自测的职责是「证明这条规则对下列真实标题给出正确结果」，而不是复刻一份规则再自证。
 */
import { caseIdOfTitle, isValidCaseId } from './lib/case-id.mjs'
import { resolveEvidenceRoot } from './lib/evidence-path.mjs'

const CASES = [
  { title: 'MKT-03 选「是 · 跨地市转化」→ 分公司自主成果转化模块 @P0 @write', expect: 'MKT-03' },
  { title: 'AIA-A02 ${code} 可查询并返回 fixed_metric 结构 @P0', expect: 'AIA-A02' },
  { title: 'AIA-A02 拉通商机数 可查询并返回 fixed_metric 结构 @P0', expect: 'AIA-A02' },
  { title: 'PC-04b 价值画像降级措辞 @P1', expect: 'PC-04b' },
  { title: 'SM-10 三页面加载无 4xx 与无控制台错误 @P0', expect: 'SM-10' },
  { title: 'AIQ-01 发起提问上报 ai_ask_click @P0 @write', expect: 'AIQ-01' },
  { title: 'DELTA-05 事实表写入链路在用且关键字段非空 @P1', expect: 'DELTA-05' },
  // 负例：不能把描述里的普通词（如 INDEX05、L20）误认为用例编号
  { title: '数字卡含同比/环比（需求 L22） @P0', expect: '' },
  { title: '没有编号的用例标题', expect: '' }
]

let pass = 0
let fail = 0
console.log('证据自动采集 · 纯函数自测')
for (const c of CASES) {
  const got = caseIdOfTitle(c.title)
  const ok = got === c.expect
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.title.slice(0, 40)} → ${got || '(空)'}（期望 ${c.expect || '(空)'}）`)
}

// 交叉校验：能被 caseIdOf 解析出来的编号，必须同时通过框架唯一编号规则
for (const c of CASES.filter((x) => x.expect)) {
  const ok = isValidCaseId(c.expect)
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  编号规则一致 ${c.expect}`)
}

// 证据目录归属：本地调试批次不能混进正式批次目录
// 真实事故：shell 残留 PW_RUN_ID_OFFICIAL=1，PW_RUN_ID=local-<时间戳>，
// 证据被写进 reports/runs/local-20261203-085313/，污染「最新批次」的挑选。
const ROOT_CASES = [
  { runId: '20261203-070055', official: '1', expect: 'reports/runs/20261203-070055/evidence' },
  { runId: 'local-20261203-085313', official: '1', expect: 'reports/local/local-20261203-085313/evidence' },
  { runId: '', official: '1', expect: 'reports/local/local-unattributed/evidence' },
  { runId: '20261203-070055', official: '', expect: 'reports/local/20261203-070055/evidence' },
  { runId: '../escape', official: '1', expect: 'reports/local/.._escape/evidence' }
]
for (const c of ROOT_CASES) {
  const got = resolveEvidenceRoot(c.runId, c.official)
  const ok = got === c.expect
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  证据目录 ${c.runId || '(空)'}/${c.official || '-'} → ${got}（期望 ${c.expect}）`)
}

console.log(`\n${fail === 0 ? '✓ 全部场景符合预期' : '✗ 存在不符合预期的场景'}（${pass} 通过 / ${fail} 失败）`)
process.exit(fail === 0 ? 0 : 1)
