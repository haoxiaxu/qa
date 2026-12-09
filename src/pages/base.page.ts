import { expect, type Locator, type Page, type Request } from '@playwright/test'
import { gotoApp } from '../fixtures/nav'

/**
 * Page Object 基类：公共的打开页面与跨页面共用的结构。
 *
 * 「分公司自主成果申报」悬浮卡是全局布局组件（layout/components/Tip.vue），
 * 在成果集市、成果推广、活动详情三页都会出现，因此放在基类；
 * 各页面只继承，不各写一份选择器。
 */
export abstract class BasePage {
  readonly declareCard: Locator
  readonly declareSubmit: Locator
  readonly declareRecord: Locator
  readonly declareClose: Locator

  constructor(protected readonly page: Page) {
    this.declareCard = page.locator('.outcome-declare-card')
    this.declareSubmit = this.declareCard.locator('.submit-btn')
    this.declareRecord = this.declareCard.locator('.record-btn')
    this.declareClose = this.declareCard.locator('.close')
  }

  protected async open(path: string, anchor?: () => Promise<void>) {
    await gotoApp(this.page, path)
    if (anchor) await anchor()
  }

  /** 页面可见文本：给内容级断言用，避免 spec 直接写 page.locator('body') */
  async pageText(): Promise<string> {
    return this.page.locator('body').innerText()
  }

  /** 当前 URL：给跳转类断言用 */
  currentUrl(): string {
    return this.page.url()
  }

  /**
   * 等 Element UI 的加载遮罩消失。
   * 详情页数据加载期间 `.el-loading-mask` 会盖住按钮，Playwright 的 click 动作会一直
   * 报「intercepts pointer events」。这不是定位器错，也不该用 force:true 硬点；
   * 等遮罩真正消失，才是用户能点的时刻。
   */
  protected async waitLoadingMaskGone(timeoutMs = 15_000): Promise<void> {
    await expect(this.page.locator('.el-loading-mask:visible'), '页面加载遮罩未消失，按钮会被遮罩拦截').toHaveCount(0, {
      timeout: timeoutMs
    })
  }

  /** 等申报卡自动展开（1.7 要求默认打开） */
  async waitDeclareCard(timeoutMs = 15_000): Promise<void> {
    await expect(this.declareCard, '侧边「分公司自主成果申报」卡片未出现').toBeVisible({ timeout: timeoutMs })
  }

  /** 关闭申报卡，并确认已消失 */
  async closeDeclareCard(): Promise<void> {
    await this.declareClose.click()
    await expect(this.declareCard).toBeHidden()
  }

  /** 点申报卡里的按钮；页面跳转由用例断言 URL */
  async clickDeclare(action: 'submit' | 'record'): Promise<void> {
    await (action === 'submit' ? this.declareSubmit : this.declareRecord).click()
  }

  // ── 通用结构取证（1.6 需求回归新增） ──────────────────────────────────
  // 这些方法只暴露「结构事实」，不判断业务对错：对错由解释器按用例的 assert 决定。
  // Element UI 的表格是「表头一张 table + 表体另一张 table」的双表结构，
  // 所以按 .el-table 容器合并表头与行，避免拿到只有表头、0 行的半张表。

  /** 按表头关键字找表格：返回合并后的表头与行；找不到返回 null */
  async tableByHeader(required: string[]): Promise<{ headers: string[]; rows: string[][] } | null> {
    return this.page.evaluate((need: string[]) => {
      const norm = (s: string | null) => String(s || '').replace(/\s+/g, ' ').trim()
      const collect = () => {
        const seen = new Set<Element>()
        const tables: Array<{ headers: string[]; rows: string[][]; cells: number }> = []
        for (const node of Array.from(document.querySelectorAll('.el-table, table'))) {
          const wrap = node.closest('.el-table') || node
          if (seen.has(wrap)) continue
          seen.add(wrap)
          const headers = Array.from(wrap.querySelectorAll('thead th')).map((th) => norm(th.textContent)).filter(Boolean)
          const rows = Array.from(wrap.querySelectorAll('tbody tr'))
            .map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => norm(td.textContent)))
            .filter((r) => r.some(Boolean))
          tables.push({ headers, rows, cells: headers.length || rows[0]?.length || 0 })
        }
        return tables
      }

      const tables = collect()
      const head = tables.find((t) => need.every((n) => t.headers.some((h) => h.includes(n))))
      if (!head) return null
      if (head.rows.length) return { headers: head.headers, rows: head.rows }

      // Element UI 的表头与表体常是两张独立 table：表头表 0 行、表体表无表头。
      // 这里按列数把表体接回表头，否则会把「有 5 行数据」误报成「0 行」。
      const body = tables.find((t) => t !== head && t.rows.length > 0 && t.cells === head.headers.length)
      return { headers: head.headers, rows: body ? body.rows : [] }
    }, required)
  }

  /** 页面里是否存在文案精确匹配且可见的可点击元素（按钮/链接/可点 span） */
  async hasEntry(text: string): Promise<boolean> {
    const locator = this.page.getByText(text, { exact: true }).first()
    return (await locator.count()) > 0 && (await locator.isVisible())
  }

  /** 点文案入口；返回是否点到了（没点到由解释器报缺口，不在这里吞掉） */
  async clickEntry(text: string): Promise<boolean> {
    const locator = this.page.getByText(text, { exact: true }).first()
    if ((await locator.count()) === 0) return false
    if (!(await locator.isVisible())) return false
    await locator.click({ timeout: 8_000 })
    return true
  }

  /** 弹窗选择器：Element 原生弹窗 + 本项目成果详情页的自定义 Teleport 弹窗 */
  static readonly DIALOG = '.el-dialog, .el-message-box, [role="dialog"], .view-quote-dialog'

  /** 当前可见弹窗的结构：文案、按钮、单选组、下拉 */
  async dialogInfo(): Promise<{
    visible: boolean
    text: string
    buttons: string[]
    /** 可点的按钮文案（排除 disabled）。提交类断言必须先等它出现，否则会点到置灰按钮 */
    enabledButtons: string[]
    radios: string[]
    selects: string[]
  }> {
    return this.page.evaluate((selector: string) => {
      const norm = (s: string | null) => String(s || '').replace(/\s+/g, ' ').trim()
      const dialogs = Array.from(document.querySelectorAll(selector))
        .filter((el) => {
          const style = window.getComputedStyle(el as HTMLElement)
          const rect = (el as HTMLElement).getBoundingClientRect()
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
        })
      const target = dialogs[dialogs.length - 1] as HTMLElement | undefined
      if (!target) return { visible: false, text: '', buttons: [], enabledButtons: [], radios: [], selects: [] }
      return {
        visible: true,
        text: norm(target.innerText),
        buttons: Array.from(target.querySelectorAll('button, [role="button"]')).map((el) => norm(el.textContent)).filter(Boolean),
        enabledButtons: Array.from(target.querySelectorAll('button, [role="button"]'))
          .filter((el) => !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true')
          .map((el) => norm(el.textContent))
          .filter(Boolean),
        radios: Array.from(target.querySelectorAll('input[type="radio"], .el-radio, [role="radio"]')).map((el) => norm(el.textContent)).filter(Boolean),
        selects: Array.from(target.querySelectorAll('.el-select, [role="combobox"]')).map((el) => norm(el.textContent)).filter(Boolean)
      }
    }, BasePage.DIALOG)
  }

  /** 在弹窗里点指定文案的按钮；返回是否点到 */
  async clickInDialog(text: string, timeoutMs = 8_000): Promise<boolean> {
    const button = this.page
      .locator(BasePage.DIALOG)
      .getByRole('button', { name: text })
      .last()
    if ((await button.count()) === 0) return false
    if (!(await button.isVisible())) return false
    await button.click({ timeout: timeoutMs })
    return true
  }

  // ── 组织排名 + 指标看板（1.6 需求回归，集市/推广两页共用同一套结构） ──

  /** 排名表：表头与行；没有该表时返回 null */
  async rankBoard(): Promise<{ headers: string[]; rows: string[][] } | null> {
    // 排名模块是接口返回后异步渲染的，进入页面立刻查表会拿到「有表头、0 行」的半成品，
    // 必须轮询到行出现或超时，否则会把「数据还没来」误报成「模块没有数据」。
    for (let i = 0; i < 20; i++) {
      const board = await this.tableByHeader(['排名', '组织'])
      if (board && board.rows.length > 0) return board
      if (i === 19) return board
      await this.page.waitForTimeout(500)
    }
    return null
  }

  /** 组织属性选择器当前值（省公司 / 地市公司）；没有该控件时返回空串 */
  async orgScopeLabel(): Promise<string> {
    const select = this.page.locator('.el-select.org-select').first()
    if ((await select.count()) === 0) return ''
    return (await select.innerText()).replace(/\s+/g, ' ').trim()
  }

  /** 打开组织属性下拉，返回可选项文案；用于校验「超管可切换省/地市」 */
  async orgScopeOptions(): Promise<string[]> {
    const select = this.page.locator('.el-select.org-select').first()
    if ((await select.count()) === 0) return []
    await select.click()
    await this.page.waitForTimeout(600)
    const options = await this.page.locator('.el-select-dropdown__item:visible').allInnerTexts()
    await this.page.keyboard.press('Escape').catch(() => {})
    return options.map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean)
  }

  /** 数据看板指标：从页面文本抽「指标名: 数值 单位」，抽不到的指标由解释器判为未实现 */
  async boardMetrics(): Promise<Record<string, string>> {
    const text = await this.pageText()
    const out: Record<string, string> = {}
    for (const match of text.matchAll(/([\u4e00-\u9fa5]{2,10})\s*[:：]\s*([\d.,]+)\s*([\u4e00-\u9fa5]{0,3})/g)) {
      out[match[1]] = `${match[2]}${match[3]}`.trim()
    }
    return out
  }

  // ── 幂等与一致性取证（1.6 需求回归新增） ────────────────────────────

  /**
   * 在弹窗内按文案点任意可点元素（单选标签、权益卡片、成果行）。
   * clickInDialog 只认 button 角色，Element UI 的单选是 label，点不到，因此单独一个入口。
   */
  async clickOptionInDialog(text: string): Promise<boolean> {
    const scope = this.page.locator(BasePage.DIALOG).last()
    const locator = scope.getByText(text, { exact: false }).first()
    if ((await locator.count()) === 0) return false
    if (!(await locator.isVisible())) return false
    await locator.click({ timeout: 8_000 })
    return true
  }

  /**
   * 开始统计「URL 含 pattern 的请求」条数。
   *
   * 幂等用例的核心判据不是「页面看起来没变」，而是**提交接口被真正调用了几次**：
   * 连点两次如果只发一次请求，是前端防重；发两次但只落一条数据，是后端去重；
   * 发两次落两条，就是缺陷。这三种情况只有数请求才能区分。
   */
  beginRequestCounter(pattern: string): { stop: () => number } {
    let count = 0
    const handler = (request: Request) => {
      if (request.url().includes(pattern)) count++
    }
    this.page.on('request', handler)
    return {
      stop: () => {
        this.page.off('request', handler)
        return count
      }
    }
  }
}
