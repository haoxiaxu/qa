import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'

/**
 * 数据治理｜3.2.1 成果流程数据溯源大屏
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('数据治理｜3.2.1 成果流程数据溯源大屏 @181', () => {
  test('GOVERN-001 成果来源为研发项目时展示研发项目卡片与标记 @P1 @ui', async ({ ui }) => {
    // @req REQ-321-02
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('GOVERN-002 成果来源为在岗技术革新时展示革新成果信息与标记 @P1 @ui', async ({ ui }) => {
    // @req REQ-321-03
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('GOVERN-003 成果来源为其他时展示来源说明 @P1 @ui', async ({ ui }) => {
    // @req REQ-321-04
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('GOVERN-004 原研发项目模块名称已改为成果来源 @P1 @ui', async ({ ui }) => {
    // @req REQ-321-01
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  apiTest('GOVERN-005 运营管理员与分管领导可检索全库成果 @P0 @api', async ({ api }) => {
    // @req REQ-321-05
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

})
