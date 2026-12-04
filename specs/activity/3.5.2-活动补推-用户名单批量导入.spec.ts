import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'

/**
 * 活动管理｜3.5.2 活动补推-用户名单批量导入
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('活动管理｜3.5.2 活动补推-用户名单批量导入 @181', () => {
  test('ACTIVITY-003 选人弹窗新增批量导入按钮且不替换原有点选能力 @P0 @ui', async ({ ui }) => {
    // @req REQ-352-01
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-004 批量导入弹窗提供模板下载且模板含约定四列 @P1 @ui', async ({ ui }) => {
    // @req REQ-352-02
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  apiTest('ACTIVITY-005 上传 xlsx 按员工编码逐行解析匹配用户 @P0 @api', async ({ api }) => {
    // @req REQ-352-03
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-006 单次仅允许上传 1 个文件且上限 10000 行 @P1 @ui', async ({ ui }) => {
    // @req REQ-352-03
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-007 解析结果分为有效/重复/无效三类并可下载汇总 @P0 @ui', async ({ ui }) => {
    // @req REQ-352-04
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-008 匹配到用户的计入待添加 @P1 @ui', async ({ ui }) => {
    // @req REQ-352-05
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-009 文件内或与已选名单重复的自动去重并标记已存在 @P0 @ui', async ({ ui }) => {
    // @req REQ-352-06
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-010 无效行进入失败清单且显示行号/用户名/失败原因 @P0 @ui', async ({ ui }) => {
    // @req REQ-352-07
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-011 导入结果可下载与删除 @P1 @ui', async ({ ui }) => {
    // @req REQ-352-08
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-012 非 xlsx/空文件/表头不符时报错且不提交 @P0 @ui', async ({ ui }) => {
    // @req REQ-352-09
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('ACTIVITY-013 已选人数与单次导入量在提交前做上限校验 @P1 @ui', async ({ ui }) => {
    // @req REQ-352-09
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

})
