import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'

/**
 * AI 助手｜3.1.13 成果知识库管理
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.13 成果知识库管理 @181', () => {
  apiTest('AI-074 上传素材后解析生成草稿成果并回显可跳转的成果名 @P0 @api', async ({ api }) => {
    // @req REQ-3113-01
    blocked.notImplemented("知识库实为 109 条已上架成果资料，非需求所述公文/政策/公告多源库，口径缺口待产品确认", 'REQ-3113-01')
  })

  apiTest('AI-075 知识录入支持文本/图片/文档/视频四类素材 @P1 @api', async ({ api }) => {
    // @req REQ-3113-01
    blocked.notImplemented("知识库实为 109 条已上架成果资料，非需求所述公文/政策/公告多源库，口径缺口待产品确认", 'REQ-3113-01')
  })

  test('AI-076 录入内容可在线预览 @P1 @ui', async ({ ui }) => {
    // @req REQ-3113-02
    blocked.notImplemented("知识库实为 109 条已上架成果资料，非需求所述公文/政策/公告多源库，口径缺口待产品确认", 'REQ-3113-02')
  })

  apiTest('AI-077 知识草稿可保存/查询/编辑/删除且受数据权限约束 @P1 @api', async ({ api }) => {
    // @req REQ-3113-03
    blocked.notImplemented("知识库实为 109 条已上架成果资料，非需求所述公文/政策/公告多源库，口径缺口待产品确认", 'REQ-3113-03')
  })

  apiTest('AI-078 知识条目支持单条与批量提交审核 @P1 @api', async ({ api }) => {
    // @req REQ-3113-04
    blocked.notImplemented("知识库实为 109 条已上架成果资料，非需求所述公文/政策/公告多源库，口径缺口待产品确认", 'REQ-3113-04')
  })

  apiTest('AI-079 按关键词与技术领域/成果类型/入库时间分类查询 @P1 @api', async ({ api }) => {
    // @req REQ-3113-05
    blocked.notImplemented("知识库实为 109 条已上架成果资料，非需求所述公文/政策/公告多源库，口径缺口待产品确认", 'REQ-3113-05')
  })

  apiTest('AI-080 知识条目收藏/取消收藏与个人收藏列表 @P1 @api', async ({ api }) => {
    // @req REQ-3113-06
    blocked.notImplemented("知识库实为 109 条已上架成果资料，非需求所述公文/政策/公告多源库，口径缺口待产品确认", 'REQ-3113-06')
  })

})
