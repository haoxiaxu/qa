import type { OracleMeta, OracleTestInfo } from './index'

/**
 * 统一实际值附件（U6/U7）。
 *
 * 解释器只负责观测，不因为「挂不上附件」改变断言结论；附件名固定为 actual-values，
 * 回填脚本按 expectedId 对上用例预期。没有 expectedIds 的旧用例退回 CASE 级记录，
 * 至少能让人看到这次断言到底看到了什么，而不是「未记录实际值」。
 */
export async function attachActuals(
  testInfo: OracleTestInfo | undefined,
  meta: OracleMeta,
  expected: any,
  actual: any,
  passed: boolean,
  extra: Record<string, any> = {}
): Promise<void> {
  if (!testInfo?.attach) return
  const ids = Array.isArray(meta.expectedIds) && meta.expectedIds.length ? meta.expectedIds : ['CASE']
  const rows = ids.map((expectedId) => ({ expectedId, expected, actual, passed, ...extra }))
  try {
    await testInfo.attach('actual-values', { body: JSON.stringify(rows), contentType: 'application/json' })
  } catch {
    // 附件失败不能把本来通过的断言判失败；Excel 会显示未记录实际值。
  }
}
