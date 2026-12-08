import { spawnSync } from 'node:child_process'
const r=spawnSync(process.execPath,['--test','scripts/tests/case-contract.test.mjs','scripts/tests/table-roundtrip.test.mjs','scripts/tests/repair-policy.test.mjs','scripts/tests/agents.test.mjs','scripts/tests/assertions.test.mjs'],{stdio:'inherit',windowsHide:true})
if(r.error)throw r.error
process.exit(r.status??1)
