import { spawnSync } from 'node:child_process'
// 这批契约测试串行跑：它们共享仓库级状态——workflow 用例把 src/ 与 config/ 的哈希当审批基线，
// 其它用例会写用例表、拿工作簿锁、算定义哈希。并行跑时相互踩，会出现「刚批准就提示执行代码变了」
// 这种假失败（实测 3 条 workflow 用例必挂），串行后稳定全绿。
const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', 'scripts/tests/case-contract.test.mjs', 'scripts/tests/table-roundtrip.test.mjs', 'scripts/tests/repair-policy.test.mjs', 'scripts/tests/agents.test.mjs', 'scripts/tests/assertions.test.mjs', 'scripts/tests/qa-ai.test.mjs', 'scripts/tests/chat-bridge.test.mjs', 'scripts/tests/workflow.test.mjs'], { stdio: 'inherit', windowsHide: true })
if (r.error) throw r.error
process.exit(r.status ?? 1)