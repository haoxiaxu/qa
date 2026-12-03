/**
 * qa:check —— 发版前的「静态质量链」，全部在几秒内结束、不依赖被测环境、不跑用例。
 *
 * 为什么把这些检查串成一条链而不是让人记住 5 个命令：
 *   这些检查的价值全在「每次提交都跑」。散成 5 条命令的结果就是没人跑，
 *   于是 check-traceability 能红着存在好几周（S3），台账能带着错分类上线（S2）。
 *   串成一条链并挂到 test:release 前面，红线才真正拦得住东西。
 *
 * 链上每一步的分工（顺序即依赖顺序，前一步失败立刻中止）：
 *   1. ledger     台账静态校验：分类合法、语义与 status.ts 一致、expires 未过期、gap 可追溯
 *   2. registry-domain 登记表 result 取值域（只允许 sync-registry 回填）
 *   3. traceability 追溯校验：登记表 ↔ specs 一一对应、归档编号不复活、需求章节存在
 *   4. spec-entry 用例入口：spec 必须经由 src/fixtures 的 test（否则丢失失败自动取证）
 *   5. gate-unit  门禁判定口径单测：纯函数，不 spawn 子进程
 *   6. evidence-unit 证据编号解析单测
 *   7. typecheck  TypeScript 全量类型检查（tsc --noEmit）
 *   8. maintainability 可维护性体检（只警告不阻断时用 --advisory）
 *
 * 用法：
 *   node scripts/qa-check.mjs              # 全跑，任一失败即 exit 1
 *   node scripts/qa-check.mjs --advisory   # 可维护性体检改为只提示
 *   node scripts/qa-check.mjs --only ledger,traceability
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--advisory') out.advisory = true
    else if (argv[i] === '--only') out.only = argv[++i].split(',').map((s) => s.trim())
    else if (argv[i].startsWith('--only=')) out.only = argv[i].slice(7).split(',').map((s) => s.trim())
  }
  return out
}

/** 走 node 直接跑脚本，避免依赖 shell 与 npm run 的额外开销 */
function nodeStep(name, relScript, args = []) {
  return {
    name,
    run: () => {
      const r = spawnSync(process.execPath, [path.join(ROOT, relScript), ...args], {
        cwd: ROOT,
        stdio: 'inherit',
        windowsHide: true
      })
      // status 为 null 表示子进程没跑起来（被沙箱/安全策略拒绝、可执行文件缺失等）。
      // 直接 `?? 1` 会把它压成一个普通「失败步」，看不出是环境问题还是脚本真的红了。
      if (r.status === null) {
        throw new Error(`无法启动 ${relScript}（${r.error?.code || 'UNKNOWN'}）——属于运行环境限制，不是该步检查未通过`)
      }
      return r.status
    }
  }
}

function tscStep() {
  return {
    name: 'typecheck',
    run: () => {
      const candidates = [
        'node_modules/typescript/bin/tsc',
        'node_modules/typescript/lib/tsc.js'
      ]
      const tsc = candidates.map((p) => path.join(ROOT, p)).find((p) => fs.existsSync(p))
      if (!tsc) {
        console.error('  ! 未安装 typescript，跳过类型检查（npm i -D typescript 后可启用）')
        return 0
      }
      const r = spawnSync(process.execPath, [tsc, '--noEmit', '-p', 'tsconfig.json'], {
        cwd: ROOT,
        stdio: 'inherit',
        windowsHide: true
      })
      if (r.status === null) {
        throw new Error(`无法启动 tsc（${r.error?.code || 'UNKNOWN'}）——属于运行环境限制，不是类型检查未通过`)
      }
      return r.status
    }
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const steps = [
    { name: 'ledger', ...nodeStep('ledger', 'scripts/validate-ledger.mjs') },
    // 登记表的 result/execution 只允许由 sync-registry 回填，手工写入的中文状态会让
    // 登记表与批次结果漂移（M-02）。这里做「取值域」这一件事，不涉及内容判断。
    { name: 'registry-domain', ...nodeStep('registry-domain', 'scripts/sync-registry.mjs', ['--check']) },
    { name: 'traceability', ...nodeStep('traceability', 'scripts/check-traceability.mjs') },
    // 用例入口：spec 直连 @playwright/test 会静默丢失失败自动取证（99-failure.*）。
    // 这条护栏此前只写在 src/fixtures/api.ts 的注释里，没有任何检查真正执行它，
    // 导致 7 个 spec（占 58/174 条用例）长期无结构化证据。
    { name: 'spec-entry', ...nodeStep('spec-entry', 'scripts/check-spec-entry.mjs') },
    { name: 'gate-unit', ...nodeStep('gate-unit', 'scripts/gate-unit.mjs') },
    { name: 'evidence-unit', ...nodeStep('evidence-unit', 'scripts/evidence-unit.mjs') },
    tscStep(),
    {
      name: 'maintainability',
      advisory: true,
      ...nodeStep('maintainability', 'scripts/audit-maintainability.mjs', ['--json'])
    }
  ]

  const selected = args.only ? steps.filter((s) => args.only.includes(s.name)) : steps
  const results = []
  const t0 = Date.now()

  console.log(`qa:check —— 静态质量链（${selected.length} 步）`)
  for (const step of selected) {
    const label = step.name.padEnd(16)
    process.stdout.write(`\n▶ ${label}`)
    const started = Date.now()
    let code = 1
    try {
      code = step.run()
    } catch (e) {
      console.error(`  ✗ 异常：${e.message}`)
      code = 1
    }
    const ms = Date.now() - started
    const advisory = step.advisory || (step.name === 'maintainability' && args.advisory)
    const ok = code === 0
    results.push({ name: step.name, ok, code, ms, advisory })
    process.stdout.write(`  ${ok ? '✓ 通过' : advisory ? '! 提示（不阻断）' : '✗ 失败'}  ${ms}ms\n`)
    if (!ok && !advisory) {
      console.error(`\n✗ qa:check 在第 ${step.name} 步中止，后续步骤未执行`)
      return 1
    }
  }

  const hard = results.filter((r) => !r.advisory && !r.ok)
  console.log(`\nqa:check 完成：${results.filter((r) => r.ok).length}/${results.length} 通过，耗时 ${Date.now() - t0}ms`)
  return hard.length ? 1 : 0
}

process.exit(main())
