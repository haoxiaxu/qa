import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'

/**
 * 成果管理｜3.4.1 我的成果
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('成果管理｜3.4.1 我的成果 @181', () => {
  test('OUTCOME-001 新建/编辑成果不再出现采购形式字段 @P1 @ui', async ({ ui }) => {
    // @req REQ-341-01
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-002 是否支持成果转化清单采购默认否 @P0 @ui', async ({ ui }) => {
    // @req REQ-341-02
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-003 选择是后展示成果转化清单字段并可关联 @P0 @ui', async ({ ui }) => {
    // @req REQ-341-02
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-004 成果来源为研发项目但未关联研发项目时提交被拦截并跳转 @P0 @ui', async ({ ui }) => {
    // @req REQ-341-03
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-005 合规审查节点未完成时显示沙漏标识且排在最末 @P1 @ui', async ({ ui }) => {
    // @req REQ-341-04
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-006 审查任务支持暂停与恢复 @P1 @ui', async ({ ui }) => {
    // @req REQ-341-04
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-007 仅主任务全部完成时才展示审查任务删除按钮 @P1 @ui', async ({ ui }) => {
    // @req REQ-341-05
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-008 审查记录弹窗可查看推送邮箱与推送状态 @P1 @ui', async ({ ui }) => {
    // @req REQ-341-06
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-009 合规审查结果通知开关默认关闭 @P0 @ui', async ({ ui }) => {
    // @req REQ-341-07
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('OUTCOME-010 开启结果通知后可填多人接收邮箱 @P1 @ui', async ({ ui }) => {
    // @req REQ-341-08
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  apiTest('OUTCOME-011 审查完成后触发结果邮件 @P1 @api', async ({ api }) => {
    // @req REQ-341-09
    // 数据：需可读测试邮箱
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  apiTest('OUTCOME-012 结果邮件主题与发件人符合需求约定 @P1 @api', async ({ api }) => {
    // @req REQ-341-10
    // 数据：需可读测试邮箱
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

})
