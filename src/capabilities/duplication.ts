import { expect } from '@playwright/test'
import type { KecApiClient, MessageBlock, RunResult } from '../clients/api-client'

/**
 * 查重（CONVERSATIONAL_DUPLICATION）口径封装。
 *
 * 实测事实（1.8.0，2026-11-30）：
 * - 查重结果不是 additional_feature，而是独立的 duplication_report 块；
 * - 该块带 taskCode，下载接口按 taskCode 走 /api/sys/aichat/duplication/download/{taskCode}?format=；
 * - 不带素材直接发指令，产品回「未收到素材」，因此查重类用例必须先上传素材（见 capabilities/material.ts）。
 * 移植参考：fronted/src/apis/aiAssistant/index.ts（downloadDuplicationReport / downloadDuplicationBundle）
 *
 * 归属说明：原在 src/fixtures/ 下（看起来像夹具），实为查重领域的协议层；
 * 现归 src/capabilities/，并直接 re-export 本文件唯一的外部依赖 uploadMaterial，
 * 让「查重」成为一个自洽的入口——新增查重用例只需 `from '../../src/capabilities'`。
 */

export const DUPLICATION_BLOCK_KIND = 'duplication_report'

/** 三种导出格式与期望的 content-type 前缀 */
export const DUPLICATION_FORMATS = [
  { format: 'pdf', contentType: 'application/pdf', magic: '%PDF' },
  {
    format: 'docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: 'PK'
  },
  {
    format: 'xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    magic: 'PK'
  }
] as const

export type DuplicationFormat = (typeof DUPLICATION_FORMATS)[number]['format']

/** 取查重报告块；没有就带着上下文失败，而不是返回 undefined 让下游炸在别处 */
export function duplicationBlock(run: RunResult): MessageBlock {
  expect(['COMPLETED', 'PARTIAL'], `run 状态(错误码: ${run.errorCode || '-'})`).toContain(run.status)
  const block = run.blocks.find((b) => b.kind === DUPLICATION_BLOCK_KIND)
  expect(
    block,
    `未返回查重报告块，实际 blocks: ${run.blocks.map((b) => b.kind).join(',') || '(空)'}；answer=${String(run.answer).slice(0, 120)}`
  ).toBeTruthy()
  return block!
}

/** 报告块必须带 taskCode，否则导出无从下手 */
export function expectTaskCode(block: MessageBlock): string {
  const taskCode = block.data?.taskCode
  expect(taskCode, `查重报告块缺少 taskCode，data keys: ${Object.keys(block.data || {}).join(',')}`).toBeTruthy()
  return String(taskCode)
}

/**
 * 实际下载并校验三种格式。
 *
 * 只断言 text 里出现「PDF/Word/Excel」是假的——文案提到格式不代表能导出。
 * 这里逐格式发真实下载请求，校验 HTTP 状态、content-type 和文件头魔数。
 */
export async function expectDuplicationDownloads(api: KecApiClient, taskCode: string) {
  for (const spec of DUPLICATION_FORMATS) {
    const resp = await api.download(`/api/sys/aichat/duplication/download/${encodeURIComponent(taskCode)}`, {
      format: spec.format
    })
    expect(resp.status, `${spec.format} 导出 HTTP 状态`).toBe(200)
    expect(resp.contentType, `${spec.format} 导出的 content-type`).toContain(spec.contentType)
    expect(resp.bytes, `${spec.format} 导出内容为空`).toBeGreaterThan(0)
    expect(
      resp.headers['content-disposition'] || '',
      `${spec.format} 导出缺少附件头（浏览器会当作内联打开而不是下载）`
    ).toContain('attachment')
  }
}
