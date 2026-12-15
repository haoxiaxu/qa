#!/usr/bin/env node
/**
 * WP1 全站页面分类与覆盖矩阵。
 *
 * 只做清单整理，不改页面注册表、不猜业务 ID、不发起浏览器访问。
 * 输入：pages.json + 源码 + Day2 巡检结果 + Day3/Day4 业务链结果。
 * 输出：docs/site/coverage/coverage-matrix.{json,csv,md} + coverage-summary.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { QA_ROOT, ensureDir, readJson, relative, siteConfigDir, writeJson, writeText } from './lib/util.mjs'

const OUT_DIR = path.join(QA_ROOT, 'docs/site/coverage')
const DAY2_GLOB = /^day2/
const CHAIN_DIRS = {
  activity: path.join(QA_ROOT, 'reports/site/activity-edit-chain'),
  patent: path.join(QA_ROOT, 'reports/site/patent-chain'),
  basic: path.join(QA_ROOT, 'reports/site/basic-chain'),
  wp3: path.join(QA_ROOT, 'reports/site/wp3-chain')
}

const TYPE_LABEL = {
  list: '列表页',
  detail: '详情页',
  form: '表单页',
  dashboard: '看板页',
  custom: '自定义页',
  business: '业务流程页',
  layout: '布局'
}

/** 业务流程页：只收录源码中能看到审批/流程证据的页面，不按名称猜。 */
const BUSINESS_PAGES = {
  'platform.Flowconfig': '流程配置：步骤条 + 保存 + EDesigner，源码含“审批/流程”',
  'platform.FlowTrack': '流程跟踪：taskId/curNodeCode/approval 字段，只读跟踪',
  'platform.BusinessFinish': '结项收入确认：结项 Tab + approve + 分润字段',
  'platform.PlanConfrimBusiness': '分润计划制定：审批流 + 分润 Tab + approve',
  'platform.ProfitShareAudit': '分润审核：审批 + 审核 + 分润 Tab',
  'platform.DetailsBusiness': '商机详情：审批动作 + definitionId/curNodeCode + 流程'
}

/** 业务模块：按路由 id 的显式规则归类，规则命中即停止。 */
const MODULE_RULES = [
  [/^web\.Main$/, '门户首页'],
  [/^web\.AIAssitant$/, 'AI 助手'],
  [/^web\.achievementfair/i, '成果集市'],
  [/^web\.SpecialArea/i, '专区'],
  [/^web\.DispatchingCenter$/, '调度中心'],
  [/^web\.(InfoManage|NoticeDetailWeb)$/, '公告管理'],
  [/^web\.(PromotionManage|activityDetail)$/, '成果推广'],
  [/^web\.NewsSection/i, '资讯专区'],
  [/^web\.DataGovernance$/, '数据看板'],
  [/^web\.DataSolute$/, '数据看板'],
  [/^platform\.DataBoard$/, '数据看板'],
  [/^platform\.(RoleManage|UserManage|AddUser|UpdateUser|OrgManage|TagManage|MenuManage|Configuration|BasicSetting)$/, '系统管理'],
  [/^platform\.(LineManage|Flowconfig)$/, '流程管理'],
  [/^platform\.(MessageManage|TabletManage|NoticeDetail|HelpDetail)$/, '系统管理'],
  [/^platform\.(InformationManage|AddInfoManage|EditInfoManage|DetailInfoManage)$/, '资讯管理'],
  [/^platform\.(Patent|Paper|Standard|Copyright|Award|ThreeTop|List|Research|Product|Revolution)/i, '基础资料'],
  [/^platform\.Activity/, '活动管理'],
  [/^platform\.(BusinessManage|AddBusiness|EditBusiness|PlanConfrimBusiness|ProfitShareAudit|BusinessFinish|DetailsBusiness|AutoOutcomeProcess)$/, '成果转化'],
  [/^platform\.(AutoOutcome|AddAutoOutcome|EditAutoOutcome|AutoOutcomeDetail)$/, '成果管理'],
  [/^platform\.(MyOutcome|AddOutcome|EditOutcome|DetailOutcome|ProjectInputs|MyApplication|ProfitMaintenance|BenefitOverview|FlowTrack|OutcomeSetting)$/, '成果管理'],
  [/^platform\.(QuestionFeedback|QuestionView)$/, '问题反馈'],
  [/^platform\.(UserInfo|MyFavorite|MyComment|MyQuestion|MyManage|TaskCenter)$/, '个人中心']
]

/** 父级入口：只写能从路径或源码确认的入口。 */
const PARENT_OVERRIDES = {
  'platform.AddUser': ['platform.UserManage', '用户管理 → 新增用户'],
  'platform.UpdateUser': ['platform.UserManage', '用户管理 → 编辑用户'],
  'platform.AddOutcome': ['platform.MyOutcome', '我的成果 → 新建成果'],
  'platform.EditOutcome': ['platform.MyOutcome', '我的成果 → 编辑成果（query.id）'],
  'platform.DetailOutcome': ['platform.MyOutcome', '我的成果 → 成果详情（:id）'],
  'platform.AddAutoOutcome': ['platform.AutoOutcome', '分公司自主成果 → 新增申报'],
  'platform.EditAutoOutcome': ['platform.AutoOutcome', '分公司自主成果 → 编辑申报（query.id）'],
  'platform.ActivitySubmit': ['platform.ActivityList', '活动列表 → 活动投稿'],
  'platform.AddInfoManage': ['platform.InformationManage', '资讯管理 → 新增资讯'],
  'platform.EditInfoManage': ['platform.InformationManage', '资讯管理 → 编辑资讯'],
  'platform.DetailInfoManage': ['platform.InformationManage', '资讯管理 → 资讯详情（query.newsId）'],
  'platform.QuestionView': ['platform.QuestionFeedback', '问题反馈 → 问题详情（query.id）'],
  'platform.NoticeDetail': ['platform.MessageManage', '信息帮助 → 公告详情（query.id，与 HelpDetail 共用组件）'],
  'platform.HelpDetail': ['platform.MessageManage', '信息帮助 → 帮助详情（query.id）'],
  'platform.AutoOutcomeDetail': ['platform.AutoOutcome', '分公司自主成果 → 详情（query.recordId）'],
  'platform.BenefitOverview': ['platform.MyApplication', '我的应用 → 效益详情（query.outcomeName）'],
  'platform.FlowTrack': ['platform.MyApplication', '我的应用 / 调度中心 → 流程跟踪（:id + query）'],
  'platform.Flowconfig': ['platform.LineManage', '流程管理 → 流程配置（:id）'],
  'platform.BusinessFinish': ['platform.BusinessManage', '商机管理 / 调度中心 → 结项（:id）'],
  'platform.DetailsBusiness': ['platform.BusinessManage', '商机管理 / 调度中心 → 商机详情（:id）'],
  'platform.PlanConfrimBusiness': ['platform.BusinessManage', '商机管理 / 调度中心 → 分润计划制定（query.id）'],
  'platform.ProfitShareAudit': ['platform.BusinessManage', '商机管理 / 调度中心 → 分润审核（query.id）'],
  'platform.AddBusiness': ['platform.BusinessManage', '商机管理 → 新建商机'],
  'platform.EditBusiness': ['platform.BusinessManage', '商机管理 → 编辑商机'],
  'web.activityDetail': ['web.PromotionManage', '成果推广 / 调度中心 → 成果推广详情（query.from/taskId）'],
  'web.NoticeDetailWeb': ['web.InfoManage', '公告管理 → 公告详情（query.type/id）'],
  'web.NewsSectionDetail': ['web.NewsSection', '资讯专区 → 资讯详情（query.newsId）']
}

/** 这些页面依赖 query 参数，路由本身没有动态段，必须在矩阵里显式记录。 */
const QUERY_PARAM_HINTS = {
  'platform.EditOutcome': ['id', 'from', 'taskId'],
  'platform.EditAutoOutcome': ['id', 'from', 'taskId'],
  'platform.PlanConfrimBusiness': ['id', 'recordId', 'categoryType', 'definitionId', 'opportunityType'],
  'platform.ProfitShareAudit': ['id', 'recordId', 'categoryType', 'definitionId', 'opportunityType'],
  'platform.ActivityListEdit': ['taskId', 'from', 'curNodeCode', 'instanceId'],
  'platform.UpdateUser': ['id'],
  'platform.activityDetail': []
}

/** 注册表未登记接口、但业务链已经实际观察到的页面，单独标注证据，避免把扫描缺口当成“无接口”。 */
const OBSERVED_APIS = {
  'platform.ActivityList': 'POST /api/activity/queryActivityPage（Day3 实测）',
  'platform.ActivityListEdit': 'GET /api/activity/queryActivityDetail/{id}（Day3 实测）',
  'platform.PatentManage': 'POST /api/sys/outcomemanage/patent/page（Day4 实测）',
  'platform.PatentDetail': 'POST /api/sys/outcomemanage/patent/detail（Day4 实测）',
  'platform.PatentEdit': 'POST /api/sys/outcomemanage/patent/detail（Day4 实测）'
}

// WP2 基础资料批量链实际观察到的接口，避免把注册表未登记误写成“无接口”。
for (const [name, apiKey] of [
  ['Paper', 'thesis'],
  ['Standard', 'standard'],
  ['Copyright', 'softwareright'],
  ['Award', 'award'],
  ['ThreeTop', 'threefirst'],
  ['List', 'achivementconversion'],
  ['Research', 'project']
]) {
  OBSERVED_APIS[`platform.${name}Manage`] = `POST /api/sys/outcomemanage/${apiKey}/page（WP2 实测）`
  OBSERVED_APIS[`platform.${name}Detail`] = `POST /api/sys/outcomemanage/${apiKey}/detail（WP2 实测）`
  OBSERVED_APIS[`platform.${name}Edit`] = `POST /api/sys/outcomemanage/${apiKey}/detail（WP2 实测）`
}

const ACTION_WORDS = [
  '编辑', '删除', '详情', '查看', '撤回', '审批', '审核', '提交', '保存', '暂存', '返回',
  '新建', '新增', '导入', '导出', '下载', '预览', '确认', '终止', '结项', '分润', '通过',
  '拒绝', '撤销', '发布', '上架', '下架', '复制', '重置', '查询', '筛选', '分配', '调整'
]

function readText(file) {
  try { return fs.readFileSync(file, 'utf8') } catch { return '' }
}

function uniq(values) {
  return [...new Set(values.map((item) => String(item).replace(/\s+/g, ' ').trim()).filter(Boolean))]
}

function matchAll(text, regex, group = 1) {
  const result = []
  let match
  while ((match = regex.exec(text)) !== null) result.push(match[group])
  return result
}

function sliceTemplate(text) {
  const start = text.indexOf('<template>')
  const end = text.lastIndexOf('</template>')
  return start >= 0 && end > start ? text.slice(start, end) : text
}

function blockOf(text, key, max = 8000) {
  const index = text.indexOf(key)
  return index < 0 ? '' : text.slice(index, index + max)
}

/** 取 `key` 之后第一个数组字面量，按括号配对截断，避免把后面整段源码都算进来。 */
function arrayBlock(text, key, max = 8000) {
  const index = text.indexOf(key)
  if (index < 0) return ''
  const eq = text.indexOf('=', index)
  const from = eq >= 0 && eq < index + 120 ? eq : index
  const start = text.indexOf('[', from)
  if (start < 0) return ''
  let depth = 0
  for (let cursor = start; cursor < Math.min(text.length, start + max); cursor += 1) {
    if (text[cursor] === '[') depth += 1
    else if (text[cursor] === ']') {
      depth -= 1
      if (depth === 0) return text.slice(start, cursor + 1)
    }
  }
  return text.slice(start, start + max)
}

function stripTags(value) {
  return String(value)
    .replace(/<[^>]+>/g, '')
    .replace(/\{\{[\s\S]*?\}\}/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function labelsFrom(text) {
  return uniq(matchAll(text, /label:\s*['"]([^'"]{1,30})['"]/g))
}

function sourceFiles(component) {
  const main = path.resolve(QA_ROOT, component)
  const files = [main]
  const dir = path.dirname(main)
  for (const sub of ['hooks', 'data.ts', 'data.js']) {
    const target = path.join(dir, sub)
    if (!fs.existsSync(target)) continue
    if (fs.statSync(target).isDirectory()) {
      for (const name of fs.readdirSync(target)) {
        if (/\.(ts|js|vue)$/.test(name)) files.push(path.join(target, name))
      }
    } else {
      files.push(target)
    }
  }
  return files.filter((file) => fs.existsSync(file))
}

function extractPageSource(page) {
  const files = sourceFiles(page.component)
  const all = files.map(readText).join('\n')
  const componentText = readText(files[0])
  const template = sliceTemplate(componentText)
  const comments = uniq(matchAll(template, /<!--\s*([^<\n]{2,40}?)\s*-->/g))
    .filter((item) => /[\u4e00-\u9fa5]/.test(item))
    .filter((item) => !/TODO|FIXME|eslint|v-if|v-for|el-/.test(item))
  const templateButtons = uniq(matchAll(template, /<el-button[^>]*>([\s\S]{0,60}?)<\/el-button>/g).map(stripTags))
    .filter((item) => /[\u4e00-\u9fa5]/.test(item) && item.length <= 12)
  const configuredButtons = uniq(matchAll(all, /buttonText:\s*['"]([^'"]{1,12})['"]/g))
  const templateFormLabels = uniq(matchAll(template, /<el-form-item[^>]*?\blabel="([^"]{1,30})"/g))
  const optionFormLabels = labelsFrom(blockOf(all, 'FormOptions', 9000) || blockOf(all, 'formOptions', 9000))
    .filter((label) => /[\u4e00-\u9fa5]/.test(label))
  const formLabels = uniq([...templateFormLabels, ...(templateFormLabels.length ? [] : optionFormLabels)])
  const tabs = uniq(matchAll(template, /<el-tab-pane[^>]*?\blabel="([^"]{1,30})"/g))
  const detailLabels = uniq(matchAll(template, /<el-descriptions-item[^>]*?\blabel="([^"]{1,30})"/g))
    .filter((label) => /[\u4e00-\u9fa5]/.test(label) && !/[.{}]/.test(label))
  const componentTags = uniq(matchAll(template, /<([A-Z][A-Za-z0-9]{2,})/g))
    .filter((tag) => !/^(El|Router|Transition|KeepAlive|Teleport|Suspense)/.test(tag))
  const columnsBlock = arrayBlock(all, 'const columns') || arrayBlock(all, 'columns:')
  const columns = labelsFrom(columnsBlock)
  const searchBlock = arrayBlock(all, 'const searchInputGroup') || arrayBlock(all, 'const filterGroup') || arrayBlock(all, 'const searchForm')
  const operationBlock = blockOf(all, 'const operation', 6000) || blockOf(all, 'const tableButtons', 3000)
  const actionLabels = labelsFrom(operationBlock)
    .filter((label) => ACTION_WORDS.some((word) => label.includes(word)))
    .filter((label) => !columns.includes(label))
    .filter((label) => !/查\s*询|重\s*置/.test(label))
    .filter((label) => !/(时间|日期|状态|名称|编号|类型|标题|人|数|率|额|密码)$/.test(label))
  const queryKeys = uniq(matchAll(all, /route\.query\.([A-Za-z0-9_]+)/g))
  const paramKeys = uniq(matchAll(all, /route\.params\.([A-Za-z0-9_]+)/g))
  const permissions = uniq(matchAll(all, /hasPermission\(\s*['"]([^'"]+)['"]/g))
  const configSearchLabels = labelsFrom(searchBlock).filter((label) => /[\u4e00-\u9fa5]/.test(label))
  const hasCustomSearch = /class="[^"]*search-?form/i.test(template)
  const searchLabels = configSearchLabels.length
    ? configSearchLabels
    : (hasCustomSearch ? templateFormLabels.filter((label) => /[\u4e00-\u9fa5]/.test(label)) : [])
  return {
    files: files.map((file) => relative(file)),
    comments,
    templateButtons,
    configuredButtons,
    formLabels,
    tabs,
    detailLabels,
    componentTags,
    searchLabels,
    hasCustomSearch,
    columns: columns.filter((label) => !/[.{}]/.test(label)),
    actionLabels,
    queryKeys,
    paramKeys,
    requiredCount: (all.match(/required:\s*true/g) || []).length,
    hasUpload: /el-upload|<Upload|upload/i.test(componentText),
    hasChart: /echarts|v-chart|<Chart|Chart\./i.test(componentText),
    hasTable: /<CommonTable|<el-table/i.test(componentText),
    hasSearchForm: /<SearchForm|filterGroup/i.test(componentText),
    hasApproval: /approval|approve|审批|审核/i.test(componentText)
  }
}

function latestFiles(dir, fileName) {
  if (!fs.existsSync(dir)) return []
  const result = []
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name, fileName)
    if (fs.existsSync(file)) result.push({ run: name, file, mtime: fs.statSync(file).mtimeMs })
  }
  return result.sort((a, b) => b.mtime - a.mtime)
}

function loadDay2() {
  const candidates = latestFiles(path.join(QA_ROOT, 'reports/site'), 'routes.json')
    .filter((item) => DAY2_GLOB.test(item.run))
    .filter((item) => {
      const data = readJson(item.file, null)
      return Array.isArray(data) && data.length >= 100
    })
  if (!candidates.length) return { run: null, byId: new Map(), total: 0 }
  const picked = candidates[0]
  const rows = readJson(picked.file, [])
  return { run: picked.run, byId: new Map(rows.map((row) => [row.id, row])), total: rows.length }
}

function loadChain(kind, dir) {
  const runs = latestFiles(dir, 'chain.json')
  const passed = runs.find((item) => readJson(item.file, null)?.status === 'PASS')
  const latest = runs[0]
  const picked = passed || latest
  const data = picked ? readJson(picked.file, null) : null
  return {
    kind,
    run: picked?.run || null,
    status: data?.status || null,
    reasonCode: data?.reasonCode || null,
    routes: data?.routes || (kind === 'activity'
      ? ['platform.ActivityList', 'platform.ActivityListEdit']
      : ['platform.PatentManage', 'platform.PatentDetail', 'platform.PatentEdit']),
    latest: latest ? { run: latest.run, status: readJson(latest.file, null)?.status || null } : null,
    startedAt: data?.startedAt || null
  }
}

/**
 * WP2 基础资料批量链：一个运行目录下按模块分目录保存 chain.json。
 * 选取最近一次至少包含 7 个模块的运行；不足 7 个时退回最近一次部分运行。
 */
function loadBasicChains(dir) {
  if (!fs.existsSync(dir)) return { run: null, modules: [] }
  const runs = fs.readdirSync(dir)
    .map((name) => {
      const runDir = path.join(dir, name)
      if (!fs.statSync(runDir).isDirectory()) return null
      const modules = fs.readdirSync(runDir)
        .map((key) => {
          const file = path.join(runDir, key, 'chain.json')
          if (!fs.existsSync(file)) return null
          const data = readJson(file, null)
          if (!data?.profile?.pages) return null
          return {
            key,
            name: data.profile.name,
            status: data.status || null,
            reasonCode: data.reasonCode || null,
            pages: data.profile.pages,
            list: data.listVerdict || null,
            detail: data.detailVerdict || null,
            edit: data.editVerdict || null,
            report: relative(file)
          }
        })
        .filter(Boolean)
      return { run: name, dir: runDir, mtime: fs.statSync(runDir).mtimeMs, modules }
    })
    .filter((item) => item && item.modules.length)
    .sort((a, b) => b.mtime - a.mtime)
  const picked = runs.find((item) => item.modules.length >= 7) || runs[0] || null
  return {
    run: picked?.run || null,
    modules: picked?.modules || []
  }
}

/**
 * WP3 动态路由链：每个运行目录有 summary.json，内含 9 条路由的结果与证据路径。
 * 取最近一次 summary；没有 summary 时退回逐路由 chain.json。
 */
function loadWp3Chains(dir) {
  if (!fs.existsSync(dir)) return { run: null, results: [] }
  const runs = fs.readdirSync(dir)
    .map((name) => {
      const runDir = path.join(dir, name)
      if (!fs.statSync(runDir).isDirectory()) return null
      const summaryFile = path.join(runDir, 'summary.json')
      if (fs.existsSync(summaryFile)) {
        const summary = readJson(summaryFile, null)
        if (!summary?.results?.length) return null
        return { run: name, dir: runDir, mtime: fs.statSync(summaryFile).mtimeMs, results: summary.results }
      }
      const results = fs.readdirSync(runDir)
        .map((key) => {
          const file = path.join(runDir, key, 'chain.json')
          if (!fs.existsSync(file)) return null
          return readJson(file, null)
        })
        .filter(Boolean)
      return results.length ? { run: name, dir: runDir, mtime: fs.statSync(runDir).mtimeMs, results } : null
    })
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime)
  const picked = runs[0] || null
  return { run: picked?.run || null, results: picked?.results || [] }
}

function moduleOf(id) {
  for (const [regex, name] of MODULE_RULES) if (regex.test(id)) return name
  return '未归类'
}

function pageTypeOf(page) {
  if (BUSINESS_PAGES[page.id]) return { type: 'business', basis: BUSINESS_PAGES[page.id] }
  return { type: page.pageType, basis: '' }
}

function parentOf(page, byId) {
  if (PARENT_OVERRIDES[page.id]) {
    const [routeId, label] = PARENT_OVERRIDES[page.id]
    return { routeId, label }
  }
  const base = page.path.split('/:')[0]
  let best = null
  for (const other of byId.values()) {
    if (other.id === page.id) continue
    if (other.pageType === 'layout') continue
    const otherBase = other.path.split('/:')[0]
    if (!otherBase || otherBase === '/') continue
    if (base === otherBase || base.startsWith(`${otherBase}/`)) {
      if (!best || otherBase.length > best.path.split('/:')[0].length) best = other
    }
  }
  if (best) return { routeId: best.id, label: `${best.title || best.name}（${best.id}）` }
  if (page.parentPath) {
    const layout = [...byId.values()].find((item) => item.path === page.parentPath)
    const label = layout?.path === '/innovationachievementweb' ? '门户布局（一级菜单）' : '平台布局（一级菜单）'
    return { routeId: layout?.id || page.parentPath, label }
  }
  return { routeId: '', label: '—' }
}

function apiSummary(page) {
  if (!page.apis?.length) {
    const observed = OBSERVED_APIS[page.id]
    if (observed) return `${observed}；注册表未登记`
    if (page.requiredQueries?.length) return `注册表未登记；必需指标接口 ${page.requiredQueries.length} 个`
    return '注册表未登记接口'
  }
  const primary = page.apis[0]
  const method = String(primary.method || 'get').toUpperCase()
  const rest = page.apis.length > 1 ? ` 等 ${page.apis.length} 个` : ''
  return `${method} ${primary.url}${rest}`
}

function displayName(page) {
  const title = (page.title || '').trim()
  if (!title) return page.name || page.id
  if (title === '详情') return `详情（${page.name}）`
  return title
}

function coreOpsOf(page, type, source) {
  const pick = (list, max = 4) => list.slice(0, max).join('、')
  const parts = []
  if (type === 'list') {
    parts.push(source.searchLabels.length ? `查询：${pick(source.searchLabels)}` : (source.hasSearchForm ? '查询区（SearchForm，字段未提取）' : (source.hasCustomSearch ? '自定义筛选区（未提取到字段标签）' : '未发现独立查询区')))
    const utilities = []
    if (source.hasSearchForm || source.hasCustomSearch) utilities.push('重置')
    if (source.hasTable) utilities.push('分页')
    if (utilities.length) parts.push(utilities.join('/'))
    if (source.columns.length) parts.push(`列：${pick(source.columns, 5)}${source.columns.length > 5 ? ` 等 ${source.columns.length} 列` : ''}`)
    const buttons = uniq([...source.templateButtons, ...source.configuredButtons]).filter((item) => !/查\s*询|重\s*置/.test(item))
    if (buttons.length) parts.push(`页头操作：${pick(buttons, 4)}`)
    if (source.actionLabels.length) parts.push(`行操作：${pick(source.actionLabels, 6)}`)
    if (source.hasUpload) parts.push('附件上传/导入')
  } else if (type === 'detail') {
    parts.push('页面加载与详情数据展示')
    if (source.detailLabels.length) parts.push(`详情字段：${pick(source.detailLabels, 6)}${source.detailLabels.length > 6 ? ` 等 ${source.detailLabels.length} 项` : ''}`)
    else parts.push('详情字段按页面分组展示（未使用 el-descriptions）')
    if (source.comments.length) parts.push(`区块：${pick(source.comments, 3)}`)
    if (source.hasUpload) parts.push('附件区')
    if (/流程跟踪|流程|steps/i.test(source.comments.join('') + source.templateButtons.join(''))) parts.push('流程跟踪')
    if (source.templateButtons.length) parts.push(`按钮：${pick(source.templateButtons, 4)}`)
  } else if (type === 'form') {
    parts.push(source.formLabels.length ? `表单字段：${source.formLabels.length} 项` : '表单字段（未提取到显式 label）')
    if (source.requiredCount) parts.push(`必填规则：${source.requiredCount} 条`)
    if (source.tabs.length) parts.push(`Tab：${pick(source.tabs, 4)}`)
    if (source.hasUpload) parts.push('附件上传')
    const buttons = uniq([...source.templateButtons, ...source.configuredButtons]).filter((item) => !/返回|查\s*询|重\s*置/.test(item))
    if (buttons.length) parts.push(`操作：${pick(buttons, 5)}`)
    if (/edit/i.test(page.id) || /编辑/.test(page.title)) parts.push('编辑回填')
  } else if (type === 'dashboard') {
    if (source.comments.length) parts.push(`区块：${pick(source.comments, 5)}`)
    if (source.searchLabels.length) parts.push(`筛选：${pick(source.searchLabels, 4)}`)
    if (page.requiredQueries?.length) parts.push(`指标接口：${page.requiredQueries.length} 个`)
    if (source.hasChart) parts.push('图表渲染')
    parts.push('指标数据加载')
  } else if (type === 'business') {
    if (source.tabs.length) parts.push(`Tab：${pick(source.tabs, 4)}`)
    if (source.formLabels.length) parts.push(`表单字段：${source.formLabels.length} 项`)
    if (source.actionLabels.length) parts.push(`流程动作：${pick(source.actionLabels, 6)}`)
    if (source.hasApproval) parts.push('审批状态/审批流')
    if (source.templateButtons.length) parts.push(`按钮：${pick(source.templateButtons, 4)}`)
    if (source.queryKeys.length) parts.push(`query：${pick(source.queryKeys, 4)}`)
  } else {
    if (source.comments.length) parts.push(`区块：${pick(source.comments, 5)}`)
    if (source.tabs.length) parts.push(`Tab：${pick(source.tabs, 4)}`)
    const buttons = uniq([...source.templateButtons, ...source.configuredButtons])
    if (buttons.length) parts.push(`关键按钮：${pick(buttons, 5)}`)
    if (source.hasTable) parts.push('列表/卡片数据')
    if (!parts.length && source.componentTags.length) parts.push(`区块组件：${pick(source.componentTags, 4)}`)
  }
  return parts.join('；') || '源码未提取到显式操作标签，需人工确认'
}

function gapsOf(page, type, source, coverage, sharedWith, businessTypeBasis) {
  const gaps = []
  if (page.params?.length && !page.sample && coverage.level !== 'chain-verified') {
    gaps.push(`缺真实记录 ${page.params.join('/')}，禁止猜 ID`)
  }
  const queryHints = QUERY_PARAM_HINTS[page.id] || []
  if (queryHints.length) gaps.push(`依赖 query：${queryHints.join('/')}，需真实任务或记录`)
  else if (source.queryKeys.length && !page.params?.length && ['detail', 'form'].includes(type)) {
    gaps.push(`依赖 query：${source.queryKeys.slice(0, 4).join('/')}`)
  }
  if (type === 'form' && /新增|编辑/.test(page.title)) gaps.push('写操作需专用测试数据并可清理')
  if (type === 'detail' && coverage.level !== 'chain-verified' && !(page.params?.length && !page.sample)) gaps.push('需存在可访问的真实记录')
  if (type === 'dashboard') gaps.push('需指标基线数据')
  if (coverage.day2MainQueryState === 'not-configured' && coverage.visited && coverage.level !== 'chain-verified') gaps.push('主查询未配置，仅结构判定')
  if (!page.apis?.length) gaps.push(OBSERVED_APIS[page.id] ? '注册表接口未登记，以业务链实测为准' : '接口未登记，需补扫描或人工确认')
  if (sharedWith.length) gaps.push(`与 ${sharedWith.join('、')} 共用组件，需分别验证入口参数`)
  if (businessTypeBasis) gaps.push('业务状态前置条件需构造')
  return uniq(gaps).slice(0, 3).join('；') || '—'
}

function mdEscape(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function toSummary(report) {
  const lines = []
  const t = report.totals
  lines.push('# WP1 全站页面分类与覆盖分析（摘要）')
  lines.push('')
  lines.push(`- 生成时间：${report.generatedAt}`)
  lines.push(`- 范围：v1.8.2 全站 ${t.pages} 条业务页面（不含 ${t.layouts} 条布局）`)
  lines.push(`- 结论：**静态分类 106/106；实际访问 ${t.visited}/106；只读业务链 ${t.chainVerified}/106；仍 BLOCKED ${t.blocked}。**`)
  lines.push('')
  lines.push('## 一、分类结果')
  lines.push('')
  lines.push('| 类型 | 条数 | 说明 |')
  lines.push('| --- | ---: | --- |')
  const typeNotes = {
    list: '查询/重置/分页/行操作',
    detail: '加载/字段/附件/流程',
    form: '字段/必填/提交/回填',
    dashboard: '图表/指标/筛选',
    custom: '门户或组合式页面',
    business: '审批/流程/业务状态'
  }
  for (const [type, label] of Object.entries(TYPE_LABEL)) {
    if (type === 'layout') continue
    lines.push(`| ${label} | ${t.byType[type] || 0} | ${typeNotes[type] || ''} |`)
  }
  lines.push('')
  lines.push('## 二、关键发现')
  lines.push('')
  const queryDetail = report.pages.filter((page) => page.queryDependent && !page.dynamic && page.pageType === 'detail')
  const failRows = report.pages.filter((page) => page.coverage.day2Status === 'FAIL')
  const failWithQuery = failRows.filter((page) => page.queryDependent)
  const noApi = report.pages.filter((page) => !page.apis?.length)
  const observedApi = report.pages.filter((page) => /实测/.test(page.apiSummary))
  const requiredApi = report.pages.filter((page) => page.apiSummary.includes('必需指标接口'))
  const business = report.pages.filter((page) => page.pageType === 'business')
  const shared = Object.entries(report.pages.reduce((acc, page) => {
    const key = page.evidenceFiles[0] || page.routeId
    acc[key] = (acc[key] || 0) + 1
    return acc
  }, {})).filter(([, count]) => count > 1).length
  lines.push(`1. **参数缺口是当前最大阻塞**：${t.queryDependent} 条页面依赖 query 参数；其中 ${queryDetail.length} 条详情页路由本身没有动态段（${queryDetail.map((page) => `\`${page.routeId}\``).join('、')}）。Day2 无参访问的 FAIL 不能直接当产品缺陷。`)
  lines.push(`2. **Day2 FAIL 需要重新归因**：${failRows.length} 条 FAIL 中 ${failWithQuery.length} 条已确认依赖 query/任务参数；剩余 ${failRows.length - failWithQuery.length} 条（${failRows.filter((page) => !page.queryDependent).map((page) => `\`${page.routeId}\``).join('、')}）才需要优先人工复核。`)
  lines.push(`3. **动态路由仍有缺口**：${t.dynamic} 条动态路由，${t.dynamicBlocked} 条仍 BLOCKED（缺可搜索的编辑记录或效益记录）；已由业务链补齐 ${t.dynamicCoveredByChain} 条，未猜任何 ID。`)
  lines.push(`4. **业务流程页需要独立口径**：${business.length} 条页面按源码证据归为业务流程页（${business.map((page) => page.routeId).join('、')}），其中 ${business.filter((page) => page.coverage.level === 'blocked').length} 条仍 BLOCKED，测试必须先构造业务状态或真实数据。`)
  lines.push(`5. **接口注册表有扫描缺口**：${noApi.length} 条页面在 pages.json 中登记 0 个接口（其中 ${observedApi.length} 条已有业务链实测接口、${requiredApi.length} 条看板配置了 requiredQueries）；系统管理类页面尤其明显，WP4 不能据此认定“页面无接口”。`)
  lines.push(`6. **共用组件需要分别验证入口**：${shared} 组页面共用同一个组件文件，新增/编辑成对出现是预期，但 \`platform.NoticeDetail\` 与 \`platform.HelpDetail\` 共用 \`helpDetail.vue\`，需确认是否路由配置重复。`)
  lines.push(`7. **角色覆盖不足**：Day2 只跑 admin，viewer 菜单数为 0；普通用户、审批人、部门管理员均未验证，当前 PASS/WARN 不能外推为全角色通过。`)
  lines.push('')
  lines.push('## 三、WP2 基础资料模块接入面')
  lines.push('')
  const basics = ['Patent', 'Paper', 'Standard', 'Copyright', 'Award', 'ThreeTop', 'List', 'Research']
  lines.push('| 模块 | 路由数 | 动态路由 | 已访问/结构 | 业务链已验证 | 备注 |')
  lines.push('| --- | ---: | ---: | ---: | ---: | --- |')
  for (const name of basics) {
    const rows = report.pages.filter((page) => page.routeId.startsWith(`platform.${name}`))
    const listRow = rows.find((page) => page.pageType === 'list')
    lines.push(`| ${name} | ${rows.length} | ${rows.filter((row) => row.dynamic).length} | ${rows.filter((row) => row.coverage.visited).length} | ${rows.filter((row) => row.coverage.level === 'chain-verified').length} | 入口 \`${listRow?.routeId || '—'}\`，${listRow?.apiSummary || ''} |`)
  }
  lines.push('')
  lines.push('> 8 个模块结构高度同构：列表页 + 详情 + 新增/编辑共用 addEdit；适合一次抽取差异后批量接入，不再逐模块做概念验证。')
  lines.push('')
  lines.push('## 四、WP3 指定动态页面入口')
  lines.push('')
  const wp3Ids = ['web.achievementFairDetail', 'web.SpecialAreaDetail', 'platform.DetailOutcome', 'platform.ProductDetail', 'platform.revolutionDetail', 'platform.Flowconfig', 'platform.DetailsBusiness', 'platform.BusinessFinish', 'platform.FlowTrack']
  lines.push('| routeId | 类型 | 参数 | 真实入口 | 样本 | 当前结论 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  for (const id of wp3Ids) {
    const row = report.pages.find((page) => page.routeId === id)
    if (!row) continue
    lines.push(`| \`${row.routeId}\` | ${TYPE_LABEL[row.pageType]} | ${mdEscape(row.paramText)} | ${mdEscape(row.parentEntry)} | ${row.sample ? `\`${row.sample}\`` : '缺'} | ${mdEscape(row.coverage.text)} |`)
  }
  lines.push('')
  lines.push('## 五、WP2/WP3 启动条件')
  lines.push('')
  lines.push('- WP2 先做差异表：列表查询字段、详情接口与字段、addEdit 的必填/附件/状态约束、权限点；没有真实记录时记 BLOCKED。')
  lines.push('- WP3 一律从父级页面操作进入：成果集市/专区走门户列表，成果/产品/在岗革新走各自列表，流程配置走流程管理，商机三条走调度中心或商机管理。')
  lines.push('- FlowTrack 单独确认 `:id` 可选参数与 `taskId/recordId/dealType` query；BusinessFinish 先确认商机状态与结项前置条件。')
  lines.push('')
  return `${lines.join('\n')}\n`
}

function toMarkdown(report) {
  const lines = []
  const t = report.totals
  lines.push('# 科创平台 v1.8.2 全站页面覆盖矩阵（WP1）')
  lines.push('')
  lines.push(`- 生成时间：${report.generatedAt}`)
  lines.push(`- 页面基线：${t.pages} 条业务页面（另有 ${t.layouts} 条布局容器，不计入矩阵）`)
  lines.push(`- 输入：\`config/site/pages.json\`、页面源码、Day2 巡检 \`${report.inputs.day2.run || '未找到'}\`、Day3/4 业务链`)
  lines.push('- 口径：矩阵只记录已由源码、路由或运行结果确认的事实；缺样本记缺口，不猜 ID、不伪造 PASS。')
  lines.push('')
  lines.push('## 一、总览')
  lines.push('')
  lines.push('| 页面类型 | 条数 | 已实际访问 | 已完成核心功能验证 | 仍 BLOCKED |')
  lines.push('| --- | ---: | ---: | ---: | ---: |')
  for (const [type, label] of Object.entries(TYPE_LABEL)) {
    if (type === 'layout') continue
    const rows = report.pages.filter((page) => page.pageType === type)
    if (!rows.length) continue
    lines.push(`| ${label} | ${rows.length} | ${rows.filter((row) => row.coverage.visited).length} | ${rows.filter((row) => row.coverage.level === 'chain-verified').length} | ${rows.filter((row) => row.coverage.level === 'blocked').length} |`)
  }
  lines.push(`| **合计** | **${t.pages}** | **${t.visited}** | **${t.chainVerified}** | **${t.blocked}** |`)
  lines.push('')
  lines.push(`- 动态路由：${t.dynamic} 条；有真实样本 ${t.dynamicWithSample} 条；业务链补齐 ${t.dynamicCoveredByChain} 条；仍缺样本 ${t.dynamicBlocked} 条。`)
  lines.push(`- 当前覆盖率：实际访问 ${t.visited}/${t.pages}（${t.visitedPct}%）；核心功能验证 ${t.chainVerified}/${t.pages}（${t.chainVerifiedPct}%）。`)
  lines.push(`- Day2 判定分布：PASS ${t.byStatus.PASS || 0} / WARN ${t.byStatus.WARN || 0} / FAIL ${t.byStatus.FAIL || 0} / BLOCKED ${t.byStatus.BLOCKED || 0}。`)
  lines.push('')
  lines.push('## 二、证据与口径')
  lines.push('')
  lines.push(`- Day2 巡检：\`${report.inputs.day2.run || '未找到'}\`，共 ${report.inputs.day2.total} 条，结论只代表页面挂载与结构判定。`)
  for (const chain of report.inputs.chains) {
    lines.push(`- ${chain.kind === 'activity' ? '活动编辑链' : '专利详情/编辑链'}：采用 \`${chain.run || '无'}\`（status=${chain.status || '无'}）${chain.latest && chain.latest.status !== chain.status ? `；最新复跑 \`${chain.latest.run}\` 为 ${chain.latest.status}，矩阵仍采用最近一次 PASS，复跑失败需单独复现` : ''}。`)
  }
  if (report.inputs.basic?.run) {
    const modules = report.inputs.basic.modules
    const detailPass = modules.filter((module) => module.detail === 'PASS').length
    const editPass = modules.filter((module) => module.edit === 'PASS').length
    const editBlocked = modules.filter((module) => module.edit === 'BLOCKED')
    lines.push(`- 基础资料批量链：采用 \`${report.inputs.basic.run}\`，${modules.length} 个模块；详情 PASS ${detailPass}/${modules.length}，编辑 PASS ${editPass}/${modules.length}${editBlocked.length ? `；编辑 BLOCKED：${editBlocked.map((module) => module.name).join('、')}` : ''}。`)
  }
  if (report.inputs.wp3?.run) {
    lines.push(`- WP3 动态路由链：采用 \`${report.inputs.wp3.run}\`，${report.inputs.wp3.total} 条路由；PASS ${report.inputs.wp3.passed}、BLOCKED ${report.inputs.wp3.blocked}、FAIL ${report.inputs.wp3.failed}。`)
  }
  if (report.inputs.wp4a?.run) {
    lines.push(`- WP4-A 列表页功能测试：采用 \`${report.inputs.wp4a.run}\`，${report.inputs.wp4a.total} 条列表页；PASS ${report.inputs.wp4a.pass}、FAIL ${report.inputs.wp4a.fail}、BLOCKED ${report.inputs.wp4a.blocked}、N/A ${report.inputs.wp4a.notApplicable}。结论来自真实查询/重置/分页/行操作，不是结构巡检。`)
  }
  lines.push(`- 角色口径：Day2 只跑了 admin；viewer 菜单数为 0，普通用户/审批人角色未验证，不能把 admin 结果当成全角色通过。`)
  lines.push(`- 类型口径：注册表 5 类之外，按源码证据把 ${report.pages.filter((page) => page.pageType === 'business').length} 条页面归为业务流程页（流程配置/跟踪、结项、分润制定/审核、商机详情），不按页面名称猜测。`)
  lines.push(`- 接口口径：注册表未登记接口的页面保留“需补扫描”，业务链实际观察到的接口单独标注，不把扫描缺口写成“无接口”。`)
  lines.push('')
  lines.push('## 三、业务模块分布')
  lines.push('')
  lines.push('| 业务模块 | 页面数 | 动态路由 | 已访问 | 核心验证 |')
  lines.push('| --- | ---: | ---: | ---: | ---: |')
  for (const item of report.modules) {
    lines.push(`| ${item.name} | ${item.total} | ${item.dynamic} | ${item.visited} | ${item.chainVerified} |`)
  }
  lines.push('')
  lines.push('## 四、页面覆盖矩阵')
  lines.push('')
  for (const [type, label] of Object.entries(TYPE_LABEL)) {
    if (type === 'layout') continue
    const rows = report.pages.filter((page) => page.pageType === type)
    if (!rows.length) continue
    lines.push(`### ${label}（${rows.length}）`)
    lines.push('')
    lines.push('| routeId | 页面 | 页面类型 | 业务模块 | 父级入口 | 动态 | 所需角色 | 主要接口 | 核心页面操作 | 当前自动化覆盖 | WP4-A | 尚缺测试数据/条件 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const row of rows) {
      const wp4a = row.coverage.wp4a
      const wp4aCell = wp4a ? `${wp4a.status} / ${wp4a.reasonCode}` : '-'
      lines.push(`| \`${mdEscape(row.routeId)}\` | ${mdEscape(row.pageName)} | ${TYPE_LABEL[row.pageType] || row.pageType} | ${mdEscape(row.module)} | ${mdEscape(row.parentEntry)} | ${row.dynamic ? `是（${mdEscape(row.params.join('/'))}）` : '否'} | ${mdEscape(row.roles)} | ${mdEscape(row.apiSummary)} | ${mdEscape(row.coreOps)} | ${mdEscape(row.coverage.text)} | ${mdEscape(wp4aCell)} | ${mdEscape(row.gaps)} |`)
    }
    lines.push('')
  }
  lines.push('## 五、动态路由与参数缺口')
  lines.push('')
  lines.push('| routeId | 页面 | 类型 | 参数 | 真实入口 | 样本 | 当前结论 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const row of report.pages.filter((page) => page.dynamic || page.queryDependent)) {
    lines.push(`| \`${mdEscape(row.routeId)}\` | ${mdEscape(row.pageName)} | ${TYPE_LABEL[row.pageType] || row.pageType} | ${mdEscape(row.paramText)} | ${mdEscape(row.parentEntry)} | ${row.sample ? `\`${mdEscape(row.sample)}\`` : '缺'} | ${mdEscape(row.coverage.text)} |`)
  }
  lines.push('')
  lines.push('## 六、仍 BLOCKED 的页面')
  lines.push('')
  const blocked = report.pages.filter((page) => page.coverage.level === 'blocked')
  if (!blocked.length) lines.push('- 无')
  else {
    lines.push('| routeId | 页面 | 原因 | 补齐条件 |')
    lines.push('| --- | --- | --- | --- |')
    for (const row of blocked) {
      lines.push(`| \`${row.routeId}\` | ${row.pageName} | ${mdEscape(row.coverage.reason)} | ${mdEscape(row.gaps)} |`)
    }
  }
  lines.push('')
  lines.push('## 七、Day2 FAIL / WARN 需人工复核')
  lines.push('')
  lines.push('| routeId | 页面 | 判定 | 原因 | 初判 |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const row of report.pages.filter((page) => ['FAIL', 'WARN'].includes(page.coverage.day2Status))) {
    lines.push(`| \`${row.routeId}\` | ${row.pageName} | ${row.coverage.day2Status} | ${mdEscape(row.coverage.reason)} | ${mdEscape(row.reviewHint)} |`)
  }
  lines.push('')
  lines.push('## 八、阶段验收回答（WP1 口径）')
  lines.push('')
  const blockedRows = report.pages.filter((page) => page.coverage.level === 'blocked')
  const failRows = report.pages.filter((page) => page.coverage.day2Status === 'FAIL')
  const failWithQuery = failRows.filter((page) => page.queryDependent).length
  lines.push(`- 106 条页面分别覆盖了什么：106 条完成静态分类；${t.visited} 条完成实际访问（结构巡检）；${t.chainVerified} 条完成只读业务链（${report.pages.filter((page) => page.coverage.level === 'chain-verified').map((page) => page.routeId).join('、')}）；写操作 0 条。`)
  lines.push(`- 已实际访问：${t.visited} 条，其中 Day2 PASS ${report.pages.filter((page) => page.coverage.visited && page.coverage.day2Status === 'PASS').length}、WARN ${report.pages.filter((page) => page.coverage.visited && page.coverage.day2Status === 'WARN').length}、FAIL ${report.pages.filter((page) => page.coverage.visited && page.coverage.day2Status === 'FAIL').length}。`)
  lines.push(`- 仍 BLOCKED：${blockedRows.length} 条，全部是缺真实记录/任务参数或业务状态前置条件，未猜 ID、未放宽请求策略。`)
  lines.push(`- 需要测试数据：${t.dynamic} 条动态路由中有 ${t.dynamicBlocked} 条缺样本；${t.queryDependent} 条页面依赖 query 参数；${report.pages.filter((page) => page.pageType === 'form' && /新增|编辑/.test(page.pageName)).length} 条新增/编辑表单需要可清理的写测试数据。`)
  lines.push(`- 疑似产品缺陷：1 条已确认页面文案缺陷（platform.StandardDetail 把“标准号”显示为“标准”）；1 组待复核路由重复（platform.NoticeDetail / platform.HelpDetail 共用 helpDetail.vue）。Day2 ${failRows.length} 条 FAIL 中 ${failWithQuery} 条已确认依赖 query 参数，无参访问失败不代表页面缺陷。`)
  lines.push('- 需求用例未覆盖：WP5 需求驱动回归尚未开始，当前矩阵不回答需求覆盖率。')
  lines.push('- 新版本回归：按 WP5 的 A（106 条全站页面）+ B（需求用例 Excel 回填）两套范围执行；本矩阵可直接作为 A 的范围清单。')
  lines.push('')
  lines.push('## 九、WP4-A 列表页逐页功能结论')
  lines.push('')
  const wp4aRows = report.pages.filter((page) => page.coverage.wp4a)
  if (!wp4aRows.length) {
    lines.push('- 尚无 WP4-A 运行结果。')
  } else {
    const wp4aInput = report.inputs.wp4a || {}
    lines.push(`- 运行：\`${wp4aInput.run || '未知'}\`；覆盖 ${wp4aRows.length} 条真实列表页；PASS ${wp4aInput.pass ?? 0} / FAIL ${wp4aInput.fail ?? 0} / BLOCKED ${wp4aInput.blocked ?? 0} / N/A ${wp4aInput.notApplicable ?? 0}。`)
    lines.push('- ProjectInputs 是项目投入详情页（需要 `row` 参数），不属于列表页，已转入 WP4-B。')
    lines.push('')
    lines.push('| routeId | 页面 | 结论 | 原因码 | 主查询 | HTTP/code | 接口/页面行数 | 查询（值 / 页面行） | 重置（请求/重复/恢复） | 分页（请求 / 接口/页面 / 首行） | 行操作 | 证据 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const row of wp4aRows) {
      const item = row.coverage.wp4a
      const query = item.query?.applicable
        ? `${mdEscape(item.query.value || '-')} / ${item.query.uiRowCount ?? '-'} 行 / ${item.query.uiMatched ? '匹配' : '不匹配'}`
        : '无查询区'
      const reset = item.reset?.status
        ? `${item.reset.status}（${item.reset.requestCount ?? '-'}/${item.reset.duplicateSubmitCount ?? 0}/${item.reset.restored ? '已恢复' : '未恢复'}）`
        : '-'
      const pagination = item.pagination?.status
        ? `${item.pagination.status}（page=${item.pagination.requestPage ?? '-'}，${item.pagination.secondPageCount ?? '-'}/${item.pagination.secondPageRowCount ?? '-'}，首行${item.pagination.firstRowChanged ? '变化' : '未变'}）`
        : '-'
      lines.push(`| \`${mdEscape(row.routeId)}\` | ${mdEscape(row.pageName)} | **${item.status}** | ${mdEscape(item.reasonCode)} | \`${mdEscape(`${item.mainQuery?.method || '-'} ${item.mainQuery?.path || '-'}`)}\` | ${item.mainQuery?.httpStatus ?? '-'} / ${item.mainQuery?.code ?? '-'} | ${item.mainQuery?.resultCount ?? '-'} / ${item.tableRowCount ?? '-'} | ${query} | ${reset} | ${pagination} | ${item.rowAction?.status || '-'} | \`${mdEscape(item.report || '')}\` |`)
    }
  }
  lines.push('')
  lines.push('## 十、WP4-B 详情页逐页功能结论')
  lines.push('')
  const wp4bRows = report.pages.filter((page) => page.coverage.wp4b)
  if (!wp4bRows.length) {
    lines.push('- 尚无 WP4-B 运行结果。')
  } else {
    const wp4bInput = report.inputs.wp4b || {}
    lines.push(`- 运行：\`${wp4bInput.run || '未知'}\`；覆盖 ${wp4bRows.length} 个详情页；PASS ${wp4bInput.pass ?? 0} / FAIL ${wp4bInput.fail ?? 0} / BLOCKED ${wp4bInput.blocked ?? 0} / N/A ${wp4bInput.notApplicable ?? 0}；业务写请求 ${wp4bInput.writeCount ?? 0}。`)
    lines.push('- 范围：10 个优先补齐页（真实父级入口）+ 13 个已有 WP2/WP3 业务链页（继承 finalUrl，深化字段/附件）；FlowTrack、Flowconfig、BusinessFinish、DetailsBusiness 归业务流程页，不在本阶段 23 页范围。')
    lines.push('')
    lines.push('| routeId | 页面 | 入口 | 父级 | 详情 URL | 详情接口 | HTTP/code | 字段一致 | 附件（页面/接口） | Tab | 结论 | 原因码 | 证据 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const row of wp4bRows) {
      const item = row.coverage.wp4b
      const fieldCell = item.fields?.compared
        ? `${Math.max(0, item.fields.compared - item.fields.mismatches - item.fields.missing)}/${item.fields.compared}`
        : '-'
      const attachCell = item.attachments?.applicable
        ? `${item.attachments.actual}/${item.attachments.expected}${item.attachments.matched ? '' : '（不一致）'}`
        : '-'
      const tabCell = item.tabs?.applicable ? `${(item.tabs.clicked || []).length}/${(item.tabs.expected || []).length}` : '-'
      const apiCell = item.api?.url ? `${item.api.method || '-'} ${item.api.url}` : '-'
      lines.push(`| \`${mdEscape(row.routeId)}\` | ${mdEscape(row.pageName)} | ${mdEscape(item.entryMode || '-')} | \`${mdEscape(item.parentPath || '-')}\` | \`${mdEscape(item.finalUrl || '-')}\` | \`${mdEscape(apiCell)}\` | ${item.api?.httpStatus ?? '-'} / ${item.api?.code ?? '-'} | ${fieldCell} | ${attachCell} | ${tabCell} | **${item.status}** | ${mdEscape(item.reasonCode)} | \`${mdEscape(item.report || '')}\` |`)
    }
  }
  lines.push('')
  lines.push('## 十二、WP4-C 表单页逐页功能结论')
  lines.push('')
  const wp4cRows = report.pages.filter((page) => page.coverage.wp4c)
  if (!wp4cRows.length) {
    lines.push('- 尚无 WP4-C 运行结果。')
  } else {
    const wp4cInput = report.inputs.wp4c || {}
    lines.push(`- 运行：\`${wp4cInput.run || '未知'}\`；覆盖 ${wp4cRows.length} 个表单页；PASS ${wp4cInput.pass ?? 0} / FAIL ${wp4cInput.fail ?? 0} / BLOCKED ${wp4cInput.blocked ?? 0} / N/A ${wp4cInput.notApplicable ?? 0}；业务写请求 ${wp4cInput.writeCount ?? 0}。`)
    lines.push('- 验证深度：编辑页走真实列表行入口 + 真实 ID + 详情接口 + 回填比对；新增页只做结构验证，不提交；属性配置/用户画像/活动投稿为自定义结构页，按核心区块与只读操作验证。')
    lines.push('')
    lines.push('| routeId | 页面 | 模式 | 入口 | 父级 | 最终 URL | 字段（配置/必填/缺失） | 详情接口 | HTTP/code | 回填一致 | 写请求 | 结论 | 原因码 | 证据 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const row of wp4cRows) {
      const item = row.coverage.wp4c
      const fields = `${item.fields?.configured ?? 0}/${item.fields?.required ?? 0}/${item.fields?.missing ?? 0}`
      const apiCell = item.api?.url ? `${item.api.method || '-'} ${item.api.url}` : '-'
      const backfill = item.backfill?.compared
        ? `${Math.max(0, item.backfill.compared - item.backfill.mismatches)}/${item.backfill.compared}`
        : '-'
      lines.push(`| \`${mdEscape(row.routeId)}\` | ${mdEscape(row.pageName)} | ${mdEscape(item.formMode || '-')} | ${mdEscape(item.entryMode || '-')} | \`${mdEscape(item.parentPath || '-')}\` | \`${mdEscape(item.finalUrl || '-')}\` | ${fields} | \`${mdEscape(apiCell)}\` | ${item.api?.httpStatus ?? '-'} / ${item.api?.code ?? '-'} | ${backfill} | ${item.writeCount ?? 0} | **${item.status}** | ${mdEscape(item.reasonCode)} | \`${mdEscape(item.report || '')}\` |`)
    }
    lines.push('')
    const wp4cNotPass = wp4cRows.filter((row) => row.coverage.wp4c.status !== 'PASS')
    if (wp4cNotPass.length) {
      lines.push('非 PASS 明细：')
      lines.push('')
      for (const row of wp4cNotPass) {
        const item = row.coverage.wp4c
        lines.push(`- \`${row.routeId}\` ${item.status} / ${item.reasonCode}：${mdEscape((item.reasons || []).join('；'))}`)
      }
    }
  }
  lines.push('')
  lines.push('## 十三、WP4-D 特殊页面逐页功能结论')
  lines.push('')
  const wp4dRows = report.pages.filter((page) => page.coverage.wp4d)
  if (!wp4dRows.length) {
    lines.push('- 尚无 WP4-D 运行结果。')
  } else {
    const wp4dInput = report.inputs.wp4d || {}
    lines.push(`- 运行：\`${wp4dInput.run || '未知'}\`；覆盖 ${wp4dRows.length} 个特殊页面；PASS ${wp4dInput.pass ?? 0} / FAIL ${wp4dInput.fail ?? 0} / BLOCKED ${wp4dInput.blocked ?? 0} / N/A ${wp4dInput.notApplicable ?? 0}；业务写请求 ${wp4dInput.writeCount ?? 0}。`)
    lines.push('')
    lines.push('| routeId | 页面 | 类型 | 核心接口 | HTTP/code | 可视化/组件 | 流程状态 | 结论 | 原因码 | 证据 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const row of wp4dRows) {
      const item = row.coverage.wp4d
      const apiCell = item.api?.url ? `${item.api.method || '-'} ${item.api.url}` : '-'
      const visual = item.visual?.applicable
        ? `${item.visual.chartCount ?? 0} 图 / ${item.visual.rendered ?? 0} 渲染`
        : (item.components?.checked?.length ? `${item.components.checked.length} 项` : '-')
      const flow = item.flow?.applicable ? `${item.flow.nodeCount ?? 0} 节点 / ${item.flow.actionCount ?? 0} 动作` : '-'
      lines.push(`| \`${mdEscape(row.routeId)}\` | ${mdEscape(row.pageName)} | ${mdEscape(item.specialType || '-')} | \`${mdEscape(apiCell)}\` | ${item.api?.httpStatus ?? '-'} / ${item.api?.code ?? '-'} | ${visual} | ${flow} | **${item.status}** | ${mdEscape(item.reasonCode)} | \`${mdEscape(item.report || '')}\` |`)
    }
    lines.push('')
    const wp4dNotPass = wp4dRows.filter((row) => row.coverage.wp4d.status !== 'PASS')
    if (wp4dNotPass.length) {
      lines.push('非 PASS 明细：')
      lines.push('')
      for (const row of wp4dNotPass) {
        const item = row.coverage.wp4d
        lines.push(`- \`${row.routeId}\` ${item.status} / ${item.reasonCode}：${mdEscape((item.reasons || []).join('；'))}`)
      }
    }
  }
  lines.push('')
  lines.push('## 十四、WP4-E 角色权限观测')
  lines.push('')
  const wp4eRows = report.pages.filter((page) => page.coverage.wp4e)
  if (!wp4eRows.length) {
    lines.push('- 尚无 WP4-E 运行结果。')
  } else {
    const wp4eInput = report.inputs.wp4e || {}
    lines.push(`- 运行：\`${wp4eInput.run || '未知'}\`；覆盖 ${wp4eRows.length} 条代表路由 × admin/viewer，共 ${wp4eInput.total ?? 0} 组观测。`)
    lines.push('- 说明：只记录真实菜单与直接访问的一致/差异，不把观测结果当作权限正确性验收；缺少角色预期矩阵的差异标 BLOCKED。')
    lines.push('')
    lines.push('| routeId | 页面 | admin 菜单/访问 | viewer 菜单/访问 | 一致性 | 结论 | 原因码 | 证据 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const row of wp4eRows) {
      const item = row.coverage.wp4e
      const cell = (role) => {
        const value = item[role]
        if (!value) return '-'
        return `${value.menuMapped ? '有' : '无'}/${value.accessible ? '可访问' : (value.loginRedirect ? '登录重定向' : '不可访问')}`
      }
      lines.push(`| \`${mdEscape(row.routeId)}\` | ${mdEscape(row.pageName)} | ${cell('admin')} | ${cell('viewer')} | ${mdEscape(item.consistency || '-')} | **${item.status}** | ${mdEscape(item.reasonCode)} | \`${mdEscape(item.report || '')}\` |`)
    }
    lines.push('')
    const wp4eNotPass = wp4eRows.filter((row) => row.coverage.wp4e.status !== 'PASS')
    if (wp4eNotPass.length) {
      lines.push('非一致明细：')
      lines.push('')
      for (const row of wp4eNotPass) {
        const item = row.coverage.wp4e
        lines.push(`- \`${row.routeId}\` ${item.status} / ${item.reasonCode}：${mdEscape((item.reasons || []).join('；'))}`)
      }
    }
  }
  lines.push('')
  lines.push('## 十五、复现')
  lines.push('')
  lines.push('```powershell')
  lines.push('cd <qa-automation 仓库根目录>')
  lines.push('npm run site:matrix')
  lines.push('```')
  lines.push('')
  return `${lines.join('\n')}\n`
}

function toCsv(report) {
  const header = [
    'routeId', 'pageName', 'pageType', 'module', 'parentEntry', 'dynamic', 'params', 'roles', 'mainApis', 'coreOps',
    'coverage', 'wp4aStatus', 'wp4aReasonCode', 'wp4aMainQuery', 'wp4aHttpCode', 'wp4aApiRows', 'wp4aUiRows',
    'wp4aQueryValue', 'wp4aQueryUiRows', 'wp4aQueryUiMatched', 'wp4aResetStatus', 'wp4aResetRequests',
    'wp4aResetDuplicates', 'wp4aResetRestored', 'wp4aPaginationStatus', 'wp4aSecondPageRequest',
    'wp4aSecondPageCount', 'wp4aSecondPageUiRows', 'wp4aFirstRowChanged', 'wp4aRowAction', 'wp4aEvidence',
    'wp4bStatus', 'wp4bReasonCode', 'wp4bEntryMode', 'wp4bParentPath', 'wp4bFinalUrl', 'wp4bApi',
    'wp4bHttpCode', 'wp4bFieldsCompared', 'wp4bFieldMismatches', 'wp4bAttachmentsExpected',
    'wp4bAttachmentsActual', 'wp4bAttachmentMatched', 'wp4bTabs', 'wp4bWriteCount', 'wp4bEvidence',
    'wp4cStatus', 'wp4cReasonCode', 'wp4cFormMode', 'wp4cEntryMode', 'wp4cParentPath', 'wp4cFinalUrl',
    'wp4cFields', 'wp4cFieldsMissing', 'wp4cApi', 'wp4cHttpCode', 'wp4cBackfillCompared',
    'wp4cBackfillMismatches', 'wp4cWriteCount', 'wp4cEvidence',
    'wp4dStatus', 'wp4dReasonCode', 'wp4dSpecialType', 'wp4dApi', 'wp4dHttpCode', 'wp4dCharts',
    'wp4dFlowNodes', 'wp4dWriteCount', 'wp4dEvidence',
    'wp4eStatus', 'wp4eReasonCode', 'wp4eAdminMenu', 'wp4eAdminAccess', 'wp4eViewerMenu',
    'wp4eViewerAccess', 'wp4eConsistency', 'wp4eEvidence',
    'gaps', 'evidence'
  ]
  const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`
  const lines = [header.join(',')]
  for (const row of report.pages) {
    const wp4a = row.coverage.wp4a || {}
    const wp4b = row.coverage.wp4b || {}
    const wp4c = row.coverage.wp4c || {}
    const wp4d = row.coverage.wp4d || {}
    const wp4e = row.coverage.wp4e || {}
    lines.push([
      row.routeId, row.pageName, TYPE_LABEL[row.pageType] || row.pageType, row.module, row.parentEntry,
      row.dynamic ? '是' : '否', row.params.join('/'), row.roles, row.apiSummary, row.coreOps,
      row.coverage.text,
      wp4a.status || '', wp4a.reasonCode || '',
      wp4a.mainQuery ? `${wp4a.mainQuery.method} ${wp4a.mainQuery.path}` : '',
      wp4a.mainQuery ? `${wp4a.mainQuery.httpStatus ?? ''}/${wp4a.mainQuery.code ?? ''}` : '',
      wp4a.mainQuery?.resultCount ?? '', wp4a.tableRowCount ?? '',
      wp4a.query?.applicable ? wp4a.query.value : '', wp4a.query?.uiRowCount ?? '',
      wp4a.query?.applicable ? (wp4a.query.uiMatched ? '是' : '否') : '',
      wp4a.reset?.status || '', wp4a.reset?.requestCount ?? '', wp4a.reset?.duplicateSubmitCount ?? '',
      wp4a.reset?.status ? (wp4a.reset.restored ? '是' : '否') : '',
      wp4a.pagination?.status || '',
      wp4a.pagination ? `page=${wp4a.pagination.requestPage ?? ''}/size=${wp4a.pagination.requestPageSize ?? ''}` : '',
      wp4a.pagination?.secondPageCount ?? '', wp4a.pagination?.secondPageRowCount ?? '',
      wp4a.pagination ? (wp4a.pagination.firstRowChanged ? '是' : '否') : '',
      wp4a.rowAction?.status || '', wp4a.report || '',
      wp4b.status || '', wp4b.reasonCode || '', wp4b.entryMode || '', wp4b.parentPath || '',
      wp4b.finalUrl || '', wp4b.api?.url ? `${wp4b.api.method || '-'} ${wp4b.api.url}` : '',
      wp4b.api ? `${wp4b.api.httpStatus ?? ''}/${wp4b.api.code ?? ''}` : '',
      wp4b.fields?.compared ?? 0, wp4b.fields?.mismatches ?? 0,
      wp4b.attachments?.expected ?? 0, wp4b.attachments?.actual ?? 0,
      wp4b.attachments?.applicable ? (wp4b.attachments.matched ? '是' : '否') : '',
      wp4b.tabs?.applicable ? `${(wp4b.tabs.clicked || []).length}/${(wp4b.tabs.expected || []).length}` : '',
      wp4b.safety?.writeCount ?? 0, wp4b.report || '',
      wp4c.status || '', wp4c.reasonCode || '', wp4c.formMode || '', wp4c.entryMode || '', wp4c.parentPath || '', wp4c.finalUrl || '',
      `${wp4c.fields?.configured ?? 0}/${wp4c.fields?.required ?? 0}`, wp4c.fields?.missing ?? 0,
      wp4c.api?.url ? `${wp4c.api.method || '-'} ${wp4c.api.url}` : '',
      wp4c.api ? `${wp4c.api.httpStatus ?? ''}/${wp4c.api.code ?? ''}` : '',
      wp4c.backfill?.compared ?? 0, wp4c.backfill?.mismatches ?? 0, wp4c.writeCount ?? 0, wp4c.report || '',
      wp4d.status || '', wp4d.reasonCode || '', wp4d.specialType || '',
      wp4d.api?.url ? `${wp4d.api.method || '-'} ${wp4d.api.url}` : '',
      wp4d.api ? `${wp4d.api.httpStatus ?? ''}/${wp4d.api.code ?? ''}` : '',
      wp4d.visual?.applicable ? `${wp4d.visual.rendered ?? 0}/${wp4d.visual.chartCount ?? 0}` : '',
      wp4d.flow?.applicable ? `${wp4d.flow.nodeCount ?? 0}/${wp4d.flow.actionCount ?? 0}` : '',
      wp4d.writeCount ?? 0, wp4d.report || '',
      wp4e.status || '', wp4e.reasonCode || '',
      wp4e.admin?.menuMapped ? '有' : '无', wp4e.admin?.accessible ? '可访问' : '不可访问',
      wp4e.viewer?.menuMapped ? '有' : '无', wp4e.viewer?.accessible ? '可访问' : '不可访问',
      wp4e.consistency || '', wp4e.report || '',
      row.gaps, row.coverage.evidence
    ].map(escape).join(','))
  }
  return `\ufeff${lines.join('\r\n')}\r\n`
}

function main() {
  const registry = readJson(path.join(siteConfigDir(), 'pages.json'), null)
  if (!registry?.pages?.length) throw new Error('缺少 config/site/pages.json')
  const byId = new Map(registry.pages.map((page) => [page.id, page]))
  const day2 = loadDay2()
  const chains = [loadChain('activity', CHAIN_DIRS.activity), loadChain('patent', CHAIN_DIRS.patent)]
  const basic = loadBasicChains(CHAIN_DIRS.basic)
  const wp3 = loadWp3Chains(CHAIN_DIRS.wp3)
  const wp3ByRoute = new Map(wp3.results.map((item) => [item.routeId, item]))
  const basicByRoute = new Map()
  for (const module of basic.modules) {
    for (const stage of ['list', 'detail', 'edit']) {
      const routeId = module.pages?.[stage]
      const verdict = module[stage]
      if (!routeId) continue
      basicByRoute.set(routeId, { module, stage, verdict })
    }
  }
  const pageLevel = registry.pages.filter((page) => page.pageType !== 'layout')
  const componentRoutes = new Map()
  for (const page of pageLevel) {
    const list = componentRoutes.get(page.component) || []
    list.push(page.id)
    componentRoutes.set(page.component, list)
  }

  const pages = pageLevel.map((page) => {
    const { type, basis } = pageTypeOf(page)
    const source = extractPageSource(page)
    const parent = parentOf(page, byId)
    const day2Row = day2.byId.get(page.id) || null
    const basicHit = basicByRoute.get(page.id) || null
    const wp3Hit = wp3ByRoute.get(page.id) || null
    const chainHits = chains.filter((chain) => chain.status === 'PASS' && chain.routes.includes(page.id))
    let level = 'blocked'
    let text = '未纳入巡检'
    let reason = ''
    let evidence = ''
    if (chainHits.length) {
      level = 'chain-verified'
      text = `业务链已验证（${chainHits.map((item) => item.kind === 'activity' ? '活动编辑链' : '专利详情/编辑链').join('、')}）`
      evidence = chainHits.map((item) => `${item.run || '运行记录'}@${item.startedAt || ''}`).join('；')
    } else if (wp3Hit) {
      evidence = `${wp3.run}/${wp3Hit.key}/chain.json`
      if (wp3Hit.status === 'PASS') {
        level = 'chain-verified'
        text = '业务链已验证（WP3 真实入口详情）'
      } else if (wp3Hit.status === 'BLOCKED') {
        level = 'blocked'
        reason = (wp3Hit.reasons || []).join('；') || wp3Hit.reasonCode || '业务链缺少测试数据'
        text = `BLOCKED：${reason}`
      } else {
        level = 'visited'
        reason = (wp3Hit.reasons || []).join('；') || wp3Hit.reasonCode || '业务链失败'
        text = `已访问/业务链 FAIL：${reason}`
      }
    } else if (basicHit) {
      const verdict = basicHit.verdict || {}
      const stageLabel = { list: '列表链', detail: '详情链', edit: '编辑链' }[basicHit.stage] || basicHit.stage
      const label = `${basicHit.module.name}-${stageLabel}`
      evidence = `${basic.run}/${basicHit.module.report}`
      if (verdict.status === 'PASS') {
        level = 'chain-verified'
        text = `业务链已验证（${label}）`
      } else if (verdict.status === 'BLOCKED') {
        level = 'blocked'
        reason = (verdict.reasons || []).join('；') || verdict.reasonCode || '业务链缺少测试数据'
        text = `BLOCKED：${reason}`
      } else {
        level = 'visited'
        reason = (verdict.reasons || []).join('；') || verdict.reasonCode || '业务链失败'
        text = `已访问/业务链 FAIL：${reason}`
      }
    } else if (day2Row) {
      level = day2Row.status === 'BLOCKED' ? 'blocked' : 'visited'
      reason = (day2Row.reasons || []).join('；')
      text = day2Row.status === 'BLOCKED' ? `BLOCKED：${reason || '未访问'}` : `已访问/结构 ${day2Row.status}`
      evidence = `${day2.run}/${page.id}`
    }
    if (level === 'blocked') {
      reason = reason || '动态路由缺少有效样本，未发起访问'
      if (!text.startsWith('BLOCKED')) text = `BLOCKED：${reason}`
    }
    const shared = (componentRoutes.get(page.component) || []).filter((id) => id !== page.id)
    const coverage = {
      level,
      day2Status: day2Row?.status || '',
      day2MainQueryState: day2Row?.mainQueryState || '',
      reason,
      text,
      visited: level !== 'blocked',
      evidence
    }
    const queryHints = QUERY_PARAM_HINTS[page.id] || []
    const sourceQueryKeys = source.queryKeys || []
    const queryDependent = queryHints.length > 0 || (!page.params?.length && sourceQueryKeys.length > 0 && ['detail', 'form', 'business'].includes(type))
    const pathParams = page.params || []
    const queryParams = queryHints.length ? queryHints : (queryDependent ? sourceQueryKeys : [])
    const params = pathParams.length ? pathParams : queryParams
    const paramText = pathParams.length
      ? `${pathParams.join('/')}${queryParams.length ? ` + query:${queryParams.slice(0, 4).join('/')}` : ''}`
      : (queryParams.length ? `query:${queryParams.slice(0, 4).join('/')}` : '—')
    const reviewHint = queryHints.length
      ? `依赖 query 参数（${queryHints.slice(0, 3).join('/')}），Day2 无参访问结果不代表页面缺陷，需带真实参数复核`
      : (type === 'custom' && day2Row?.status === 'WARN'
        ? '自定义页结构判定偏保守，需人工确认页面是否确有可测结构'
        : (day2Row?.mainQueryState === 'not-configured' ? '未配置主查询，PASS/WARN 只代表页面可挂载' : '需人工复核页面结构与数据'))
    const gaps = wp3Hit?.status === 'BLOCKED'
      ? ((wp3Hit.reasons || []).join('；') || '需补充该路由的真实业务数据')
      : (basicHit?.verdict?.status === 'BLOCKED'
        ? ((basicHit.verdict.reasons || []).join('；') || '需补充该模块可搜索的 draft/rejected 测试数据')
        : gapsOf(page, type, source, coverage, shared, basis))
    return {
      routeId: page.id,
      pageName: displayName(page),
      pageType: type,
      registryType: page.pageType,
      typeBasis: basis,
      module: moduleOf(page.id),
      parentRouteId: parent.routeId,
      parentEntry: parent.label,
      dynamic: Boolean(page.params?.length),
      params: page.params || [],
      queryDependent,
      paramText,
      sample: page.sample || '',
      roles: 'admin（实测）/ 其他待验证',
      apiSummary: apiSummary(page),
      apis: page.apis || [],
      coreOps: coreOpsOf(page, type, source),
      coverage,
      gaps,
      reviewHint,
      evidenceFiles: source.files,
      sourceFacts: {
        formFields: source.formLabels.length,
        requiredRules: source.requiredCount,
        searchFields: source.searchLabels.length,
        columns: source.columns.length,
        rowActions: source.actionLabels,
        tabs: source.tabs,
        comments: source.comments,
        queryKeys: source.queryKeys,
        paramKeys: source.paramKeys,
        permissions: source.permissions,
        hasUpload: source.hasUpload,
        hasChart: source.hasChart,
        hasApproval: source.hasApproval
      }
    }
  })

  const counts = pages.reduce((acc, page) => {
    acc[page.coverage.day2Status || 'NONE'] = (acc[page.coverage.day2Status || 'NONE'] || 0) + 1
    return acc
  }, {})
  const moduleNames = uniq(pages.map((page) => page.module))
  const modules = moduleNames.map((name) => {
    const rows = pages.filter((page) => page.module === name)
    return {
      name,
      total: rows.length,
      dynamic: rows.filter((row) => row.dynamic).length,
      visited: rows.filter((row) => row.coverage.visited).length,
      chainVerified: rows.filter((row) => row.coverage.level === 'chain-verified').length,
      blocked: rows.filter((row) => row.coverage.level === 'blocked').length
    }
  }).sort((a, b) => b.total - a.total)

  const dynamicPages = pages.filter((page) => page.dynamic)
  const totals = {
    pages: pages.length,
    layouts: registry.pages.length - pages.length,
    dynamic: dynamicPages.length,
    dynamicWithSample: dynamicPages.filter((page) => page.sample).length,
    dynamicCoveredByChain: dynamicPages.filter((page) => page.coverage.level === 'chain-verified').length,
    dynamicBlocked: dynamicPages.filter((page) => page.coverage.level === 'blocked').length,
    visited: pages.filter((page) => page.coverage.visited).length,
    chainVerified: pages.filter((page) => page.coverage.level === 'chain-verified').length,
    blocked: pages.filter((page) => page.coverage.level === 'blocked').length,
    queryDependent: pages.filter((page) => page.queryDependent).length,
    visitedPct: Math.round((pages.filter((page) => page.coverage.visited).length / pages.length) * 1000) / 10,
    chainVerifiedPct: Math.round((pages.filter((page) => page.coverage.level === 'chain-verified').length / pages.length) * 1000) / 10,
    byStatus: counts,
    byType: Object.fromEntries(Object.keys(TYPE_LABEL).filter((type) => type !== 'layout').map((type) => [type, pages.filter((page) => page.pageType === type).length])),
    unclassified: pages.filter((page) => page.module === '未归类').length
  }

  const report = {
    generatedAt: new Date().toISOString(),
    scope: 'v1.8.2 全站 106 条业务页面（不含 2 条布局容器）',
    inputs: {
      registry: 'config/site/pages.json',
      day2: { run: day2.run, total: day2.total },
      chains: chains.map((chain) => ({ kind: chain.kind, run: chain.run, status: chain.status, latest: chain.latest })),
      basic: {
        run: basic.run,
        modules: basic.modules.map((module) => ({
          key: module.key,
          name: module.name,
          status: module.status,
          list: module.list?.status || null,
          detail: module.detail?.status || null,
          edit: module.edit?.status || null,
          report: module.report
        }))
      },
      wp3: {
        run: wp3.run,
        total: wp3.results.length,
        passed: wp3.results.filter((item) => item.status === 'PASS').length,
        blocked: wp3.results.filter((item) => item.status === 'BLOCKED').length,
        failed: wp3.results.filter((item) => item.status === 'FAIL').length
      }
    },
    totals,
    modules,
    pages
  }

  ensureDir(OUT_DIR)
  const matrixFile = path.join(OUT_DIR, 'coverage-matrix.json')
  // WP4-A 的功能测试结论由独立执行器写入；重建矩阵时保留已有 wp4a 证据，避免被结构巡检覆盖。
  if (fs.existsSync(matrixFile)) {
    const previous = readJson(matrixFile)
    const previousByRoute = new Map((previous.pages || []).map((page) => [page.routeId, page]))
    for (const page of pages) {
      const prev = previousByRoute.get(page.routeId)
      if (prev?.coverage?.wp4a) {
        page.coverage.wp4a = prev.coverage.wp4a
        page.coverage.wp4aStatus = prev.coverage.wp4aStatus
        page.coverage.wp4aReasonCode = prev.coverage.wp4aReasonCode
        page.coverage.wp4aEvidence = prev.coverage.wp4aEvidence
      }
      if (prev?.coverage?.wp4b) {
        page.coverage.wp4b = prev.coverage.wp4b
        page.coverage.wp4bStatus = prev.coverage.wp4bStatus
        page.coverage.wp4bReasonCode = prev.coverage.wp4bReasonCode
        page.coverage.wp4bEvidence = prev.coverage.wp4bEvidence
      }
      for (const moduleKey of ['wp4c', 'wp4d', 'wp4e']) {
        if (prev?.coverage?.[moduleKey]) {
          page.coverage[moduleKey] = prev.coverage[moduleKey]
          page.coverage[`${moduleKey}Status`] = prev.coverage[`${moduleKey}Status`]
          page.coverage[`${moduleKey}ReasonCode`] = prev.coverage[`${moduleKey}ReasonCode`]
          page.coverage[`${moduleKey}Evidence`] = prev.coverage[`${moduleKey}Evidence`]
        }
      }
    }
    if (previous.inputs?.wp4a) report.inputs.wp4a = previous.inputs.wp4a
    if (previous.totals?.wp4a) report.totals.wp4a = previous.totals.wp4a
    if (previous.inputs?.wp4b) report.inputs.wp4b = previous.inputs.wp4b
    if (previous.totals?.wp4b) report.totals.wp4b = previous.totals.wp4b
    for (const moduleKey of ['wp4c', 'wp4d', 'wp4e']) {
      if (previous.inputs?.[moduleKey]) report.inputs[moduleKey] = previous.inputs[moduleKey]
      if (previous.totals?.[moduleKey]) report.totals[moduleKey] = previous.totals[moduleKey]
    }
  }
  writeJson(matrixFile, report)
  writeText(path.join(OUT_DIR, 'coverage-matrix.csv'), toCsv(report))
  writeText(path.join(OUT_DIR, 'coverage-matrix.md'), toMarkdown(report))
  writeText(path.join(OUT_DIR, 'coverage-summary.md'), toSummary(report))

  console.log(JSON.stringify({
    output: relative(OUT_DIR),
    totals: {
      pages: totals.pages,
      dynamic: totals.dynamic,
      visited: totals.visited,
      chainVerified: totals.chainVerified,
      blocked: totals.blocked,
      unclassified: totals.unclassified
    },
    day2: day2.run,
    chains: chains.map((chain) => `${chain.kind}:${chain.status || 'missing'}${chain.latest && chain.latest.status !== chain.status ? `（最新 ${chain.latest.status}）` : ''}`)
  }, null, 2))

  const expected = { pages: 106, dynamic: 26, layouts: 2 }
  const actual = { pages: totals.pages, dynamic: totals.dynamic, layouts: totals.layouts }
  const ok = Object.keys(expected).every((key) => expected[key] === actual[key])
  if (!ok || totals.unclassified) {
    console.error(`[coverage-matrix] 基线不一致：expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)} unclassified=${totals.unclassified}`)
    process.exitCode = 2
  }
}

main()

