/**
 * 测试数据命名空间。
 *
 * 为什么需要：
 *   用例创建的实体（上传素材、写操作产生的记录）默认标题固定，
 *   同一批次并发执行、或同一环境重复跑时互相覆盖 / 互相干扰，
 *   排查时也分不清「这条数据是哪一轮留下的」。
 *
 * 规则：`QA-<runId>-w<worker>-<seq>`。runId 取 run-batch 注入的 PW_RUN_ID，
 * 直跑 Playwright 时用 local 时间戳；worker 取 workerIndex（Playwright 以
 * TEST_WORKER_INDEX 环境变量暴露，缺省 0）；seq 为进程内递增，保证同一 worker 内唯一。
 *
 * 说明：本工程 db fixture 是只读的（只允许 SELECT/SHOW），产品侧也没有暴露删除接口，
 * 因此当前只能做到「可识别 + 不互相覆盖」，无法在用例末尾自动回收业务实体。
 * 需要清理时按 `QA-` 前缀在库内检索即可；后续产品提供删除接口后，可在 cleanup 回调里补。
 */

import fs from 'node:fs'
import path from 'node:path'

let seq = 0

function sanitize(value: string): string {
  return value.replace(/[^\w-]/g, '').slice(0, 24) || 'run'
}

/**
 * 记录本轮写操作实际产生/指向的业务实体。
 *
 * 产品没有删除接口（见文件头说明），因此「清理」只能靠事后按记录检索；
 * 先把 URL/ID 落盘，至少能回答「这次跑创建了哪些实体」，不会假定环境自动恢复。
 * 写盘失败不改变用例结论：取证是旁路，不能把通过变成失败。
 */
export function recordEntity(kind: string, id: string, meta: Record<string, unknown> = {}): void {
  try {
    const run = sanitize(process.env.PW_RUN_ID || `local-${Date.now()}`)
    const dir = path.join('reports', 'local', run)
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(path.join(dir, 'created-entities.jsonl'),
      JSON.stringify({ at: new Date().toISOString(), run, kind, id, ...meta }) + '\n')
  } catch {
    /* 取证旁路，失败不影响判定 */
  }
}

/** 当前用例数据的命名前缀，例如 QA-20261203-101010-w1-3 */
export function dataNs(): string {
  const run = sanitize(process.env.PW_RUN_ID || `local-${Date.now()}`)
  const worker = process.env.PW_WORKER_INDEX || process.env.TEST_WORKER_INDEX || '0'
  seq += 1
  return `QA-${run}-w${worker}-${seq}`
}

/** 给文件名/标题加命名空间，保留原扩展名 */
export function scopedName(base: string): string {
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return `${base}-${dataNs()}`
  return `${base.slice(0, dot)}-${dataNs()}${base.slice(dot)}`
}
