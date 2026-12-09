import { mustBeTruthy, shouldContainAll } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

/**
 * ui.rankBoard —— 组织排名模块（1.6-3.2 集市 / 1.6-3.3 推广）。
 *
 * 需求口径：按「上架成果数、应用成果数、点赞数、评论数、收藏数、优质成果数」
 * 等指标对二级组织排名，超管/分管领导可切换省公司/地市公司两种组织属性。
 *
 * 断言口径与现状分离：用例里的 metrics 写的是**需求要求的指标**，不迁就页面现状。
 * 页面只有「数量」一列时，本解释器会明确报出缺少哪些指标列——这正是需求回归
 * 要暴露的「功能被简化/删减」，而不是把用例改写到能通过。
 */
export async function rankBoard(
  pages: UiOraclePages,
  spec: {
    page: string
    metrics: string[]
    minRows?: number
    requireOrgSwitch?: boolean
    /** 允许出现 0 值行（边界：0 成果的组织仍应上榜） */
    allowZero?: boolean
    /** 排名列必须从 1 开始连续递增 */
    expectSequential?: boolean
    /** 指标列必须按降序排列 */
    expectDescending?: boolean
    /** 组织名不得重复、不得为空 */
    expectUniqueOrg?: boolean
  },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  await target.goto()

  const board = await target.rankBoard()
  mustBeTruthy(board, `${meta.id} 未找到组织排名表（表头需同时含「排名」「组织」）`)

  const headers = board!.headers
  const rows = board!.rows
  const minRows = spec.minRows ?? 1
  mustBeTruthy(
    rows.length >= minRows,
    `${meta.id} 排名表只有 ${rows.length} 行，少于要求的 ${minRows} 行（表头：${headers.join('/')}）`
  )

  // 指标列：逐个核对，一次报全缺口
  shouldContainAll(headers, spec.metrics, `${meta.id} 组织排名缺少指标列`)

  if (!spec.allowZero) {
    const rowsWithoutNumber = rows.filter((row) => !row.some((cell) => /\d/.test(cell)))
    mustBeTruthy(
      rowsWithoutNumber.length === 0,
      `${meta.id} 有 ${rowsWithoutNumber.length} 行没有数值：${rowsWithoutNumber[0]?.join(' | ') || ''}`
    )
  }

  // 排名序号：前三名常以奖牌图标代替数字，因此不能要求「1..N 全是数字」。
  // 正确判据是：数字部分严格递增且不重复，非数字（奖牌/图标）只能出现在最前面。
  if (spec.expectSequential) {
    const cells = rows.map((row) => String(row[0] || '').trim())
    const numeric = cells.map((cell) => (/^\d+$/.test(cell) ? Number(cell) : null))
    const firstNumberAt = numeric.findIndex((n) => n !== null)
    mustBeTruthy(
      firstNumberAt >= 0,
      `${meta.id} 排名列没有任何数字序号：${cells.join('/') || '(空)'}`
    )
    const trailingIcon = numeric.slice(firstNumberAt).some((n) => n === null)
    mustBeTruthy(!trailingIcon, `${meta.id} 排名列数字之间夹了非数字：${cells.join('/')}`)
    const seq = numeric.filter((n): n is number => n !== null)
    const broken = seq.findIndex((n, i) => i > 0 && n <= seq[i - 1])
    mustBeTruthy(
      broken <= 0,
      `${meta.id} 排名序号不递增：取到 ${seq.join(',')}（第 ${broken + 1} 项 ${seq[broken]} 不大于前一项 ${seq[broken - 1]}）`
    )
    // 前三名用图标时，第一个数字应当是 4；用数字时应当是 1
    const expectedFirst = firstNumberAt === 0 ? 1 : firstNumberAt + 1
    mustBeTruthy(
      seq[0] === expectedFirst,
      `${meta.id} 排名起始序号异常：前 ${firstNumberAt} 项为图标，首个数字是 ${seq[0]}，应为 ${expectedFirst}`
    )
  }

  // 降序：指标列（最后一列）必须从大到小
  if (spec.expectDescending) {
    const values = rows
      .map((row) => Number(String(row[row.length - 1] || '').replace(/[^\d.]/g, '')))
      .filter((n) => Number.isFinite(n))
    const broken = values.findIndex((n, i) => i > 0 && n > values[i - 1])
    mustBeTruthy(broken <= 0, `${meta.id} 指标列不是降序：第 ${broken + 1} 行 ${values[broken]} 大于上一行 ${values[broken - 1]}`)
  }

  // 组织维度：空名或重名会让「按组织排名」失去意义
  if (spec.expectUniqueOrg) {
    const orgs = rows.map((row) => String(row[1] || '').trim())
    mustBeTruthy(orgs.every(Boolean), `${meta.id} 排名表存在空组织名`)
    mustBeTruthy(new Set(orgs).size === orgs.length, `${meta.id} 排名表存在重复组织：${orgs.join('/')}`)
  }

  if (spec.requireOrgSwitch) {
    const label = await target.orgScopeLabel()
    mustBeTruthy(label.length > 0, `${meta.id} 未找到组织属性选择器（省公司/地市公司）`)
    const options = await target.orgScopeOptions()
    mustBeTruthy(
      options.length >= 2,
      `${meta.id} 组织属性只有 ${options.length} 个选项（${options.join('/')}），无法在省公司与地市公司之间切换`
    )
  }
}
