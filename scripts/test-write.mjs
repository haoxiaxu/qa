/**
 * @write 用例批次入口（单独跑，绝不打进门禁批次）。
 *
 * 为什么要有这层壳子，而不是在 package.json 写 `cross-env ALLOW_WRITE=1 playwright test`：
 *   1) 不引入 cross-env 依赖（本项目要在 Windows 上裸跑，跨平台靠 node 更稳）；
 *   2) 写操作是本框架里最危险的一条路径——它会真实创建商机、写会话、发评论。
 *      光「置个环境变量」不够，还需要在跑之前把危险摆到人眼前：打印将要执行的用例、
 *      要求二次确认、结束后提示清理责任。这些只能写在脚本里。
 *   3) 强制 --workers=1：并发跑写操作会出现「两个用例同时点确定」这类伪失败。
 *
 * 用法：
 *   node scripts/test-write.mjs                    # 列出将执行的用例并要求确认
 *   node scripts/test-write.mjs --yes              # 跳过确认（CI 里必须显式加，不默认放行）
 *   node scripts/test-write.mjs --grep MKT-03      # 只跑其中一条
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const out = { rest: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--yes' || a === '-y') out.yes = true
    else if (a === '--grep') out.grep = argv[++i]
    else if (a.startsWith('--grep=')) out.grep = a.slice(7)
    else out.rest.push(a)
  }
  return out
}

/** 用框架自己的扫描器列出 @write 用例，避免在这里再写一份「哪些是写用例」的规则 */
async function listWriteCases(grep) {
  const { scanSpecs } = await import('./lib/required-set.mjs')
  const scanned = scanSpecs(ROOT)
  const want = (grep || '@write').replace(/^@/, '')
  return scanned
    .filter((s) => s.tags.includes(`@${want}`))
    .map((s) => `[${s.file}] ${s.id}  ${s.tags.join(' ')}`)
}

function ask(question) {
  // 非交互终端（CI）下不挂住：没有 --yes 就直接拒绝，避免「以为跑了其实被跳过」或「无限等待」
  if (!process.stdin.isTTY) {
    console.error('\n✗ 当前不是交互终端，必须显式加 --yes 才会执行写操作批次。')
    return Promise.resolve(false)
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    rl.question(question, (ans) => {
      rl.close()
      resolve(/^y(es)?$/i.test(ans.trim()))
    })
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const cases = await listWriteCases(args.grep)

  console.log('========== @write 写操作批次 ==========')
  console.log('本批次会真实修改测试环境数据（创建商机 / 写 AI 会话 / 发表评论）。')
  console.log('请确认：1) 目标是测试环境，不是生产；2) 使用专用账号；3) 产生的数据已约定如何处理。\n')
  if (!cases.length) {
    console.error('✗ 未发现 @write 用例（--grep 不匹配或 playwright 未安装）')
    return 1
  }
  console.log(`将执行 ${cases.length} 条：`)
  for (const c of cases) console.log(`  ${c}`)
  console.log('')

  if (!args.yes) {
    const ok = await ask('确认执行请输入 yes，其他任意输入取消：')
    if (!ok) {
      console.log('已取消，未执行任何写操作。')
      return 2
    }
  }

  const cli = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js')
  const env = { ...process.env, ALLOW_WRITE: '1', PW_WRITE_BATCH: '1' }
  const r = spawnSync(
    process.execPath,
    [cli, 'test', '--grep', args.grep || '@write', '--workers=1', ...args.rest],
    { cwd: ROOT, stdio: 'inherit', env, windowsHide: true }
  )

  console.log('\n========== 批次结束 ==========')
  console.log('提醒：写操作产生的商机/会话/评论已留在测试环境，按用户口径「保留作样本」处理，')
  console.log('      若口径变化需要清理，请到对应模块手工删除，不要用自动化脚本批量删（会误删他人数据）。')
  return r.status ?? 1
}

main().then((code) => process.exit(code))
