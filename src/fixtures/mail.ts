/**
 * 商机确认邮件的获取通道。
 *
 * 为什么单独一个 fixture：`api.mailLink`（MARKET-010/011）要验的是「邮件里的链接路由」，
 * 而 KecApiClient 只负责 HTTP——让 HTTP 客户端知道 IMAP/邮箱样本的细节会污染传输层。
 * 这里按优先级取：
 *   1) `MAIL_SAMPLE_DIR` 下的离线邮件样本（推荐：可复现，不依赖邮箱可用性）；
 *   2) `MAIL_ARCHIVE_URL` 提供的归档接口；
 *   3) 都没有 → 返回 null，由解释器抛「缺少邮件通道」的可归类错误（绝不静默跳过）。
 *
 * 样本命名：`<route>-<recordId>.eml` 或 `<route>.eml`（正文为纯文本/mbox 片段均可）。
 */
import fs from 'node:fs'
import path from 'node:path'

export interface MailExpectation {
  /** 期望的落地路由片段（transfer / opportunity） */
  route: string
  /** 期望的商机 recordId（用于在样本里定位正确的邮件） */
  recordId?: string
}

/** 取一封商机确认邮件正文；取不到返回 null */
export async function fetchOpportunityMail(expect: MailExpectation): Promise<string | null> {
  const dir = process.env.MAIL_SAMPLE_DIR
  if (dir && fs.existsSync(dir)) {
    const candidates = [
      expect.recordId ? `${expect.route}-${expect.recordId}.eml` : '',
      `${expect.route}.eml`,
      'opportunity.eml'
    ].filter(Boolean)
    for (const name of candidates) {
      const file = path.join(dir, name)
      if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8')
    }
    // 目录存在但没有匹配样本：可能是命名不对，把候选名带进错误信息，便于一次改对
    throw new Error(
      `MAIL_SAMPLE_DIR=${dir} 下没有匹配「${expect.route}」的邮件样本。候选文件名：${candidates.join(' / ')}`
    )
  }

  const archive = process.env.MAIL_ARCHIVE_URL
  if (archive) {
    const url = new URL(archive)
    url.searchParams.set('route', expect.route)
    if (expect.recordId) url.searchParams.set('recordId', expect.recordId)
    const res = await fetch(url)
    if (!res.ok) return null
    return res.text()
  }

  return null
}
