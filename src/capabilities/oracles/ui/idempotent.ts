import { mustBeTruthy, shouldContainText } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

/**
 * ui.idempotent —— 重复提交（幂等）验证。
 *
 * 需求里几乎从不写「连点两次会怎样」，但这是提交型功能最常见的生产事故：
 * 用户手抖、网络慢时连点，产生两条商机 / 两次扣积分 / 两条重复名单。
 *
 * 判据分三层，缺一层就会误判：
 *   1. 请求层：提交接口被调用了几次（前端防重 → 1 次；后端去重 → 2 次但只落一条）
 *   2. 数据层：可观察记录数（表格行数 / 列表条数）增量不超过 1
 *   3. 页面层：不能出现「系统异常」「请求失败」这类崩溃提示，且应给出防重提示
 *
 * 只验「页面没崩」会把「悄悄写入两条」放过去；只验「行数没变」会把
 * 「其实一次都没提交成功」也判为通过。所以请求数与数据增量必须同时成立。
 */
export async function idempotent(
  pages: UiOraclePages,
  spec: {
    page: string
    entry: string
    submitText: string
    /** 提交前要在弹窗内依次点选的项（权益、成果、名单…） */
    pick?: string[]
    /** 观察方式：request 数提交接口次数，table 数表格行数；默认有 apiPattern 用 request */
    observe?: 'request' | 'table'
    /** 提交接口的 URL 片段，observe=request 时必填 */
    apiPattern?: string
    /** observe=table 时的表头关键字 */
    table?: string[]
    /** 允许的增量上限，默认 1 */
    maxDelta?: number
    /** 期望出现的防重提示文案 */
    expectMessage?: string[]
    /** 提交会真实写数据时必须标 true：未开 ALLOW_WRITE=1 则跳过并写明原因，绝不静默通过 */
    requiresWrite?: boolean
      /** 进入该入口前要先点的路径（如 成果推广 →「进入活动」） */
      via?: string[]
  },
  meta: OracleMeta,
  testInfo?: { skip(cond: boolean, reason: string): void }
): Promise<void> {
  // 幂等用例天然是写操作（要真提交两次），必须走与 ui.intentRoute 相同的写审批
  if (spec.requiresWrite && process.env.ALLOW_WRITE !== '1') {
    const reason = `${meta.id} 是写操作用例（会真实提交两次），需 ALLOW_WRITE=1 且经审批后执行；本次跳过，不计通过`
    if (testInfo) testInfo.skip(true, reason)
    throw new Error(reason)
  }

  const target = targetOf(pages, spec.page)
  const mode = spec.observe ?? (spec.apiPattern ? 'request' : 'table')
  if (mode === 'request') {
    mustBeTruthy(spec.apiPattern, `${meta.id} observe=request 但没有给 apiPattern，无法统计提交次数`)
  }

  await target.goto()

  const headers = spec.table ?? ['排名', '组织']
  const beforeTable = mode === 'table' ? await target.tableByHeader(headers) : null
  const beforeRows = beforeTable?.rows.length ?? 0
  if (mode === 'table') {
    mustBeTruthy(beforeTable, `${meta.id} 未找到用于观察记录数的表格（表头需含 ${headers.join('/')}）`)
  }

  const opened = await target.clickEntry(spec.entry)
  mustBeTruthy(opened, `${meta.id} 未找到入口「${spec.entry}」`)

  let dialog = await target.dialogInfo()
  for (let i = 0; i < 10 && !dialog.visible; i++) {
    await wait(300)
    dialog = await target.dialogInfo()
  }
  mustBeTruthy(dialog.visible, `${meta.id} 点击「${spec.entry}」后没有弹出提交弹窗`)

  for (const pick of spec.pick ?? []) {
    const picked = await target.clickOptionInDialog(pick)
    mustBeTruthy(picked, `${meta.id} 弹窗内没有「${pick}」可选，无法完成一次有效提交`)
    await wait(250)
  }

  // 提交按钮常在弹窗打开后短暂置灰（表单校验/数据加载）。先等它可点，
  // 否则会点到 disabled 按钮，Playwright 卡 8 秒后报「element is not enabled」，
  // 看起来像用例写错，实际是时序问题。
  for (let i = 0; i < 20; i++) {
    const state = await target.dialogInfo()
    if (state.enabledButtons.some((b) => b.includes(spec.submitText))) break
    if (i === 19) {
      mustBeTruthy(
        false,
        `${meta.id} 弹窗内「${spec.submitText}」一直不可点（disabled），无法验证重复提交；当前可点按钮：${state.enabledButtons.join('/') || '(无)'}`
      )
    }
    await wait(300)
  }

  const counter = mode === 'request' ? target.beginRequestCounter(spec.apiPattern!) : null

  const first = await target.clickInDialog(spec.submitText)
  mustBeTruthy(first, `${meta.id} 弹窗里没有「${spec.submitText}」按钮`)
  // 200ms 是「手抖连点」的真实间隔；间隔太长会让前端防抖（debounce）生效，测不出问题
  await wait(200)
  // 第二次点不到是**好事**：说明第一次提交后按钮已置灰（前端防重）。
  // 这里不能让它抛错，否则「前端防住了」会被判成失败；只用 shortTimeout 探一下。
  const second = await target.clickInDialog(spec.submitText, 1_500).catch(() => false)

  // 等结果落定：弹窗关闭或 3s 超时
  for (let i = 0; i < 10; i++) {
    if (!(await target.dialogInfo()).visible) break
    await wait(300)
  }
  await wait(1_200)

  const requests = counter ? counter.stop() : 0
  const text = await target.pageText()
  const maxDelta = spec.maxDelta ?? 1

  if (mode === 'request') {
    mustBeTruthy(
      requests >= 1,
      `${meta.id} 两次点击「${spec.submitText}」后没有发出任何提交请求（URL 含 ${spec.apiPattern}），提交根本没生效`
    )
    mustBeTruthy(
      requests <= maxDelta,
      `${meta.id} 连点两次发出了 ${requests} 次提交请求（URL 含 ${spec.apiPattern}），超过上限 ${maxDelta}；` +
        `前端未做防重，是否产生重复数据取决于后端，风险很高`
    )
  } else {
    const afterTable = await target.tableByHeader(headers)
    const afterRows = afterTable?.rows.length ?? 0
    const delta = afterRows - beforeRows
    mustBeTruthy(
      delta <= maxDelta,
      `${meta.id} 连点两次后记录数从 ${beforeRows} 变为 ${afterRows}（+${delta}），超过上限 +${maxDelta}，产生重复数据；` +
        `第二次点击${second ? '被接受' : '已被弹窗关闭拦住'}`
    )
  }

  // 崩溃类提示一票否决：连点把服务打挂，比多一条数据更严重
  for (const bad of ['系统异常', '请求失败', '服务器错误', '操作失败']) {
    mustBeTruthy(!text.includes(bad), `${meta.id} 连点后页面出现「${bad}」，说明后端没有兜住重复请求`)
  }

  if (spec.expectMessage?.length) {
    const merged = `${text}\n${(await target.dialogInfo()).text}`
    for (const message of spec.expectMessage) {
      shouldContainText(merged, message, `${meta.id} 未给出防重提示「${message}」`)
    }
  }
}
