/**
 * 用例清单（**bootstrap 种子**，不参与执行）。
 *
 * 编号规则：<模块前缀>-<三位序号>。

 * spec 执行时取用例的唯一入口是下面的 `caseById`，它读的是
 * `docs/测试用例表-<版本>-*.xlsx`（人工审阅过的那张表）。本文件只在
 * `npm run table:build` 首次生成表时提供内容，改本文件不会影响执行——
 * 要改用例请改表（见 README 的「用例表 → 执行 → 回填」一节）。
 *
 * 每条用例用 `assert` 声明**语义断言**（只写「验什么」，不写「怎么找」），
 * 由 src/capabilities/oracles 解释执行，选择器始终留在 src/pages。
 * `assert` 的取值域与解释器一一对应，由 `npm run check:oracle` 机检：
 *   - 每个 assert 类型都有解释器；
 *   - 每条用例都带 assert（不允许「只跑链路不验语义」）；
 *   - assert 字段与端层一致（api 用例不得用 ui 断言，反之亦然）。
 *
 * **数据纪律**（scripts/check-data-coupling.mjs 机检）：assert 里只写「字段名」，
 * 不写业务值。问句、关键词、日期一律从语料取：
 *   - 业务问句/关键词 → CORPUS.<name>（docs/datasets/ai-keywords.json）
 *   - 随时间过期的区间 → 声明 field，起止由 config/params.mjs 的 SEARCH_RANGE 补齐
 * 这样换环境、换语料、跨月复跑都不需要动断言，也不会出现「清单与脚本各写一份字面量」。
 */
import { CORPUS } from '../src/data/corpus.ts'
import { caseFromTable } from '../scripts/lib/case-source.mjs'

const c = (id, title, reqs, opts = {}) => ({
  id,
  title,
  reqs: [].concat(reqs),
  tier: opts.tier || "ui",
  prio: opts.prio || "P1",
  ...(opts.table ? { table: opts.table } : {}),
  ...(opts.assert ? { assert: opts.assert } : {}),
  ...(opts.why ? { why: opts.why } : {}),
  ...(opts.data ? { data: opts.data } : {}),
  // 范围外用例：本版需求文档无对应条目、但页面功能真实存在（多为历史版本继承）。
  // 用 { source, reason } 显式登记，禁止编造需求编号。
  ...(opts.outOfScope ? { outOfScope: opts.outOfScope } : {})
})

/**
 * `caseById` 是 spec 取用例的唯一入口。
 *
 * **数据源已经从本文件迁到「测试用例表」（docs/测试用例表-<版本>-*.xlsx）。**
 * 原因见 scripts/lib/case-source.mjs 的模块注释：链路里唯一被人工签署过的是那张表，
 * 代码再存一份等价清单就会出现第二事实源（历史事故：表 201 条 / 清单 99 条，
 * 99 条从没进过表）。现在表是唯一事实源，本文件的 CATALOG 只作为
 * `npm run table:build` 首次生成表时的**种子**，不再参与执行。
 *
 * spec 侧接口保持不变（`caseById('<编号>')`），所以已生成的 spec 一个字都不用改。
 *
 * @param {string} id 用例编号（如 AI-012）
 * @returns {Promise<{ id: string, title: string, reqs: string[], tier: 'ui'|'api', prio: string, assert: { type: string, [k: string]: any } }>}
 *   注意返回 Promise：读 xlsx 要走子进程，无法同步。spec 里写 `await caseById('AI-012')`。
 */
export function caseById(id, param = undefined) {
  return caseFromTable(id, { param })
}

export const CATALOG = {
  AI: [
    c("AI-001", "首页主视觉与三能力气泡渲染", ["REQ-181-311-05"], { tier: "ui", prio: "P0", assert: { type: "ui.bubbles", names: ["成果查重", "智能数据分析", "图像生成"], requireMascot: true }, table: {"steps":["查看首页主视觉区域"],"inputs":["页面=/aiAssistant/home","对话状态=新对话"],"expected":["科小创立体形象完整展示，无裁切、无拉伸","左右各展示成果查重、智能数据分析、图像生成 3 个气泡","气泡图标、文案、位置与 Figma 一致，无重叠或遮挡"]}, why: "首页展示科小创形象与成果查重/智能数据分析/图像生成三个能力气泡" }),
    c("AI-002", "首页引导文案准确性", ["REQ-181-311-05"], { tier: "ui", prio: "P1", assert: { type: "ui.copy", scope: "welcome", contains: ["科小创", "成果查重", "智能数据分析", "图像生成"], allowTruncate: false }, table: {"steps":["查看形象下方引导文案"],"inputs":["文案位置=科小创形象下方"],"expected":["文案包含“科小创”“成果查重”“智能数据分析”“图像生成”四项","明确提示可点击气泡或输入框描述需求","文案无错别字、无截断，换行不遮挡气泡"]}, why: "首页引导文案需明确三项核心能力与气泡入口" }),
    c("AI-003", "输入区控件完整性", ["REQ-181-311-05"], { tier: "ui", prio: "P1", assert: { type: "ui.composer", requireModeSelect: true, requirePlaceholder: true, requireUpload: true, requireSend: true }, table: {"steps":["查看输入区左侧","查看输入区右侧"],"inputs":["输入区=新对话"],"expected":["左侧展示【当前能力】下拉，选项为成果查重/智能数据分析/图像生成","输入框展示预置提示词占位","右侧展示附件“+”、发送按钮，按钮初始态可识别"]}, why: "输入区需具备当前能力下拉、预置提示词、附件与发送控件" }),
    c("AI-004", "点击成果查重气泡", ["REQ-181-311-05"], { tier: "ui", prio: "P0", assert: { type: "ui.bubbleSwitch", bubble: "成果查重", expectPreset: true, assertExclusive: true }, table: {"steps":["点击【成果查重】气泡"],"inputs":["点击对象=成果查重气泡"],"expected":["当前能力下拉切换为“成果查重”","输入框自动填入查重预置提示词且非空","气泡选中态与其他两个气泡互斥"]}, why: "点击成果查重气泡切换能力并带入查重预置词" }),
    c("AI-005", "点击智能数据分析气泡", ["REQ-181-311-05"], { tier: "ui", prio: "P0", assert: { type: "ui.bubbleSwitch", bubble: "智能数据分析", expectPreset: true, assertExclusive: true, expectReplyLabel: "智能数据分析" }, table: {"steps":["点击【智能数据分析】气泡"],"inputs":["点击对象=智能数据分析气泡"],"expected":["当前能力切换为“智能数据分析”","输入框带入数据分析预置提示词","回复顶栏能力标签应显示智能数据查询结果"]}, why: "点击智能数据分析气泡切换能力并带入分析预置词" }),
    c("AI-006", "点击图像生成气泡", ["REQ-181-311-05"], { tier: "ui", prio: "P0", assert: { type: "ui.bubbleSwitch", bubble: "图像生成", expectPreset: true, assertExclusive: true, expectImageParams: true }, table: {"steps":["点击【图像生成】气泡"],"inputs":["点击对象=图像生成气泡"],"expected":["当前能力切换为“图像生成”","输入框带入文生图预置提示词","发送后回复顶栏能力标签显示文生图"]}, why: "点击图像生成气泡切换能力并带入文生图预置词" }),
    c("AI-007", "预置提示词直接发送", ["REQ-181-311-05"], { tier: "ui", prio: "P1", assert: { type: "ui.sendPreset", bubble: "成果查重", expectReply: true }, table: {"steps":["不修改预置词，直接点击发送","查看回复顶部能力标签"],"inputs":["点击对象=成果查重气泡"],"expected":["调起成果查重能力并返回结果","回复顶部能力标签显示“成果查重”","流程无中断，不误发到其他能力"]}, why: "预置提示词带入后直接发送，调起对应能力且回复顶栏可区分" }),
    c("AI-008", "取消预置提示词", ["REQ-181-311-05"], { tier: "ui", prio: "P1", assert: { type: "ui.cancelPreset", bubble: "成果查重", expectNoNewMessage: true, expectReentrant: true }, table: {"steps":["点击输入框内的【取消】","观察输入框与消息列表"],"inputs":["点击对象=取消按钮"],"expected":["输入框恢复为空","不产生新消息、不调起 AI 生成","再次点击气泡可重新带入预置词"]}, why: "点击取消后清空预置提示词，输入框恢复为空且不误发送" }),
    c("AI-009", "编辑预置提示词后发送", ["REQ-181-311-05"], { tier: "ui", prio: "P1", assert: { type: "ui.editPreset", bubble: "智能数据分析", append: "优先看近一年", expectReplyText: "优先看近一年" }, table: {"steps":["手动修改预置词中的部分文字","点击发送","查看回复内容与流程状态"],"inputs":["修改方式=追加“优先看近一年”"],"expected":["预置词可编辑，光标与删除正常","发送内容为修改后的完整文本","AI 按修改后内容响应，流程无中断"]}, why: "气泡带入的预置提示词允许用户编辑，发送后按修改后内容响应" }),
    c("AI-010", "近期对话分组与更多菜单", ["REQ-181-311-05"], { tier: "ui", prio: "P2", assert: { type: "ui.historyMenu", requireGroups: ["今天", "昨天", "更早"], requireMenuItems: ["置顶", "重命名", "创建快捷方式", "使用频次", "删除"] }, table: {"steps":["查看左侧近期对话分组","点击任一会话的更多菜单"],"inputs":["历史对话=跨3天"],"expected":["按“今天/昨天/更早”或日期分组展示","更多菜单含置顶、重命名、创建快捷方式、使用频次、删除","菜单项可点击，删除有二次确认"]}, why: "近期对话按日期分组，更多菜单含置顶/重命名/删除等操作" }),
    c("AI-011", "顶部资讯与已订阅报表入口", ["REQ-181-311-05"], { tier: "ui", prio: "P2", assert: { type: "ui.entry", entries: [], requireNews: true }, table: {"steps":["查看页面顶部区域"],"inputs":["页面=AI 助手首页"],"expected":["顶部资讯内容可见且可点击","【已订阅报表】入口可见","入口跳转后报表列表可打开"]}, why: "首页顶部展示资讯与【已订阅报表】入口" }),
    c("AI-012", "推荐型提问返回卡片流", ["REQ-181-311-01"], { tier: "ui", prio: "P0", assert: { type: "ui.cardStream", prompt: CORPUS.recommendPrompt, minCards: 1, forbidTable: true, forbidPlainTextOnly: true }, table: {"steps":["输入推荐型问句并发送","等待 run 进入 COMPLETED/PARTIAL","查看结果区渲染类型"],"inputs":["提问=推荐型问句","conversationType=base_chat"],"expected":["结果区为纵向成果卡片流，卡片数≥1","不出现表格行、不出现整段纯文本替代卡片","卡片可滚动，首屏无空白占位"]}, why: "推荐型提问必须以成果卡片流返回，不得退化为表格或纯文本" }),
    c("AI-013", "推荐卡片字段完整性", ["REQ-181-311-02"], { tier: "ui", prio: "P0", assert: { type: "ui.cardFields", prompt: CORPUS.recommendPrompt, fields: ["cover", "badge", "score", "name", "intro", "tags", "company", "favorite"] }, table: {"steps":["取第一张成果卡片","逐项读取封面、角标、评分、名称、简介、标签、组织、收藏数"],"inputs":["卡片序号=第1张"],"expected":["封面图可见且带“甄选”角标与评分","名称、简介、所属组织均非空","标签≥1 个（兴趣领域+成果标签），收藏数控件可识别"]}, why: "卡片需含封面、甄选角标、评分、名称、简介、标签、组织、收藏数" }),
    c("AI-014", "卡片简介截断与布局", ["REQ-181-311-02"], { tier: "ui", prio: "P1", assert: { type: "ui.cardTruncate", prompt: CORPUS.recommendPrompt, maxLines: 2, forbidHorizontalScroll: true }, table: {"steps":["查看该卡片简介区域","检查卡片高度与横向滚动条"],"inputs":["简介长度=超过2行"],"expected":["简介仅显示前 1–2 行，超出部分省略","卡片高度一致，不因长简介被撑高","卡片及页面均无横向滚动条"]}, why: "成果简介超过两行时截断，不撑破卡片布局" }),
    c("AI-015", "点击卡片跳转成果详情", ["REQ-181-311-03"], { tier: "ui", prio: "P0", assert: { type: "ui.cardClick", prompt: CORPUS.recommendPrompt, detailPath: "/achievementfair/detail", expectNameMatch: true }, table: {"steps":["点击卡片封面区域","查看 URL 与详情页标题","浏览器返回"],"inputs":["点击位置=封面/标题/简介任一非按钮区域"],"expected":["URL 命中 /achievementfair/detail","详情页成果名称与卡片名称一致","返回后仍停留在原对话结果位置"]}, why: "点击卡片任意非按钮区域进入对应成果详情页" }),
    c("AI-016", "按成果名称检索", ["REQ-181-311-04"], { tier: "api", prio: "P0", assert: { type: "api.searchHit", exact: [CORPUS.exactOutcomeName], fuzzy: [CORPUS.fuzzyNameKeyword], matchField: "outcomeName" }, table: {"steps":["以完整名称发起精确检索","以名称片段发起模糊检索"],"inputs":["精确=工业高精度视觉检测关键技术","模糊=视觉检测"],"expected":["精确检索返回该成果且排名首位","模糊检索返回名称含“视觉检测”的成果列表","结果以卡片流结构返回，不是表格"]}, why: "按成果名称精确/模糊检索均能命中" }),
    c("AI-017", "特殊字符与注入串检索", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchSafe", payloads: ["' OR 1=1 --", "<script>alert(1)</script>"], maxLeaked: 1000 }, table: {"steps":["输入 SQL 注入串发起检索","输入 XSS 脚本串发起检索","查看响应与日志"],"inputs":["输入1=“' OR 1=1 --”","输入2=“<script>alert(1)</script>”"],"expected":["接口返回 200/参数错误，不返回 500 或数据库错误","特殊字符被转义或按字面量处理，页面不弹窗执行脚本","返回结果为空或字面匹配，不泄露全量数据"]}, why: "特殊字符与注入串按普通文本处理，不执行、不报 500" }),
    c("AI-018", "按成果简介检索", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchHit", fuzzy: [CORPUS.introKeyword], exact: [CORPUS.exactOutcomeName], matchField: "introduction" }, table: {"steps":["以简介关键词发起模糊检索","以完整简介片段发起精确检索"],"inputs":["模糊=缺陷","精确=工业高精度视觉检测关键技术"],"expected":["两次均返回≥1条卡片","卡片简介文本包含检索词","无匹配时返回空列表而非 500"]}, why: "按简介模糊/精确检索能命中简介字段包含关键词的成果" }),
    // AI-019：用例表写「五种排序」，接口只有 3 个 sortRule（0/1/2），3/4 返回 10001。
    // field:'sortKey' 表示「字段随档位而定」，映射见 oracles/api/search-sort.ts 的 SORT_RULE_FIELD。
    c("AI-019", "排序字段切换", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchSort", keyword: CORPUS.marketKeyword, rules: [0, 1, 2], field: "sortKey", stable: true, rejectInvalid: true }, table: {"steps":["固定检索条件","依次切换各可用排序档位","每次读取排序字段序列"],"inputs":["sort=各可用档位","keyword=通用关键词"],"expected":["各档位按对应字段单调排列","相同字段值保持稳定次序，不随机跳动","非法排序值返回参数错误，不静默忽略"]}, why: "各排序档位切换后顺序正确且稳定，非法档位被拒绝" }),
    c("AI-020", "首屏默认 4 条", ["REQ-181-311-04"], { tier: "ui", prio: "P1", assert: { type: "ui.cardCount", prompt: CORPUS.marketKeyword, exactCards: 4 }, table: {"steps":["发起检索","统计首屏卡片数量"],"inputs":["检索词=通用关键词"],"expected":["首屏卡片数=4","第5条及以后不渲染在首屏","卡片序号连续，无重复"]}, why: "检索结果首屏默认展示前 4 条" }),
    c("AI-021", "查看更多加载下一批", ["REQ-181-311-04"], { tier: "ui", prio: "P1", assert: { type: "ui.loadMore", prompt: CORPUS.marketKeyword, expectAppendOnly: true }, table: {"steps":["记录首屏卡片标题","点击【查看更多】","统计新增卡片与总数"],"inputs":["操作=点击查看更多1次"],"expected":["新增卡片数>0，总数=4+新增数","原 4 条卡片仍在，新卡片追加在下方","新卡片不与原卡片重复"]}, why: "点击查看更多追加下一批，已有卡片不丢失" }),
    c("AI-022", "按能力描述检索", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchHit", fuzzy: [CORPUS.capabilityKeyword], exact: [CORPUS.exactOutcomeName], matchField: "introduction" }, table: {"steps":["以能力关键词发起模糊检索","以完整能力描述发起精确检索"],"inputs":["模糊=机器视觉","精确=工业高精度视觉检测关键技术"],"expected":["两次均返回≥1条卡片","卡片能力文本包含检索词","结果按匹配度优先排序"]}, why: "按能力描述模糊/精确检索能命中能力字段包含关键词的成果" }),
    c("AI-023", "收藏状态同步", ["REQ-181-311-04"], { tier: "ui", prio: "P1", assert: { type: "ui.favoriteToggle", prompt: CORPUS.recommendPrompt, expectPersistAfterReload: true }, table: {"steps":["记录收藏数 N","点击收藏图标","刷新页面再次查看","点击取消收藏"],"inputs":["卡片=首屏第1张"],"expected":["收藏后图标变实心，计数=N+1","刷新后仍为已收藏，计数保持 N+1","取消后图标变空心，计数=N"]}, why: "收藏/取消收藏后图标、计数与刷新后状态一致" }),
    c("AI-024", "取消收藏状态同步", ["REQ-181-311-04"], { tier: "ui", prio: "P2", assert: { type: "ui.unfavorite", prompt: CORPUS.recommendPrompt, expectPersistAfterReload: true }, table: {"steps":["点击取消收藏","观察图标与计数","刷新页面后再次查看"],"inputs":["初始状态=已收藏"],"expected":["图标由实心变为空心","收藏数显示 N-1","刷新后仍为未收藏，数据持久化成功"]}, why: "点击取消收藏后图标恢复空心，计数减一，刷新后保持未收藏" }),
    c("AI-025", "按应用场景检索", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchHit", fuzzy: [CORPUS.scenarioKeyword], exact: [CORPUS.exactOutcomeName], matchField: "introduction", forbidUnrelated: true }, table: {"steps":["以场景关键词发起模糊检索","以完整场景名发起精确检索"],"inputs":["模糊=工业","精确=工业高精度视觉检测关键技术"],"expected":["两次均返回≥1条卡片","卡片场景字段包含检索词","不返回场景无关的成果"]}, why: "按应用场景模糊/精确检索能命中场景字段包含关键词的成果" }),
    c("AI-026", "按入库时间检索", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchRange", field: "createTime", rejectInvalid: true }, table: {"steps":["传入目标月份起止发起检索","检查每条结果入库时间"],"inputs":["时间=目标月份起止","来源=config/params.mjs 的 SEARCH_MONTH（可环境变量覆盖）"],"expected":["返回结果非空或明确空态","每条结果入库时间均在范围内","时间格式非法时返回参数错误，不静默返回全量"]}, why: "按入库时间范围检索，结果入库时间均落在范围内" }),
    c("AI-027", "检索零结果空态", ["REQ-181-311-04"], { tier: "ui", prio: "P1", assert: { type: "ui.emptyState", prompt: CORPUS.missingKeyword, forbidServerError: true, expectRecover: true }, table: {"steps":["输入不存在关键词并发送","查看结果区"],"inputs":["关键词=无匹配关键词"],"expected":["结果区展示空态提示，不展示旧卡片","页面无 500/堆栈信息","清空关键词重查可恢复"]}, why: "无匹配结果时展示空态，不报错、不残留旧结果" }),
    c("AI-028", "收藏数实时更新", ["REQ-181-311-04"], { tier: "ui", prio: "P1", assert: { type: "ui.favoriteRealtime", prompt: CORPUS.recommendPrompt, expectNoFullReload: true }, table: {"steps":["点击收藏","立即读取卡片收藏数","点击取消收藏","再次读取收藏数"],"inputs":["初始收藏数=N"],"expected":["收藏后计数即时变为 N+1","取消后即时恢复 N","列表不整体刷新、不跳动"]}, why: "收藏/取消收藏后卡片收藏数立即更新，无需手动刷新" }),
    c("AI-029", "按匹配度排序", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchRankRule", keyword: CORPUS.matchSortKeyword, rules: { "0": ["averageScore"] } }, table: {"steps":["切换排序=匹配度","读取前 3 条顺序"],"inputs":["sort=match","keyword=双词组合"],"expected":["列表按匹配度从高到低排列","最高匹配结果位于顶部","相同匹配度保持稳定次序"]}, why: "切换按匹配度排序后，匹配度高的成果排在前面" }),
    c("AI-030", "按相关度排序", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchRankRule", keyword: CORPUS.marketKeyword, rules: { "1": ["averageScore"] } }, table: {"steps":["切换排序=相关度","读取前 3 条顺序"],"inputs":["sort=relevance","keyword=通用关键词"],"expected":["列表按相关度从高到低排列","高相关成果位于顶部","顺序稳定不随机"]}, why: "切换按相关度排序后，相关度高的成果排在前面" }),
    c("AI-031", "按评分排序", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchRankRule", keyword: CORPUS.marketKeyword, rules: { "2": ["collectionCount"] } }, table: {"steps":["切换排序=评分","读取前 3 条排序字段"],"inputs":["sort=score","keyword=通用关键词"],"expected":["评分档位结果按【评分】对应的实际排序字段有序","排序相同保持稳定次序"]}, why: "切换按评分排序后，结果按评分档位对应的字段有序" }),
    // AI-032 / AI-033：用例表的「收藏数」「上架时间」两档在接口上**没有编号**（sortRule=3/4 返回
    // code=10001 排序规则不正确，见 DEF-AI-SORT-01）。断言不猜编号，改为验证「可切换的档位确实
    // 生效且稳定」+「不存在的档位被显式拒绝」，需求缺口记在缺陷清单里等产品确认。
    c("AI-032", "按收藏数排序", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchSort", keyword: CORPUS.marketKeyword, rules: [2], field: "collectionCount", descending: true, stable: true, rejectInvalid: true }, table: {"steps":["声明收藏数排序档位并检索","读取排序字段序列","用未支持的档位编号复核"],"inputs":["sort=favorite","keyword=通用关键词"],"expected":["档位生效：结果按对应字段降序且两次调用顺序一致","收藏数档位若未开放，接口显式拒绝而非静默忽略"]}, why: "收藏数排序档位可用时顺序正确；未开放时接口必须显式拒绝" }),
    c("AI-033", "按上架时间排序", ["REQ-181-311-04"], { tier: "api", prio: "P1", assert: { type: "api.searchSort", keyword: CORPUS.marketKeyword, rules: [0], field: "updateTime", descending: true, stable: true, rejectInvalid: true }, table: {"steps":["声明默认/时间档位并检索","读取排序字段序列","用未支持的档位编号复核"],"inputs":["sort=created_at","keyword=通用关键词"],"expected":["档位生效：结果按对应时间字段降序且两次调用顺序一致","上架时间档位若未开放，接口显式拒绝而非静默忽略"]}, why: "上架时间排序档位可用时顺序正确；未开放时接口必须显式拒绝" }),
    c("AI-034", "非推荐问法不触发卡片流", ["REQ-181-311-01"], { tier: "ui", prio: "P1", assert: { type: "ui.intent", ask: CORPUS.countPrompt, forbidCardStream: true, expectStructured: true }, table: {"steps":["输入统计类问法并发送"],"inputs":["非推荐问法=统计类"],"expected":["返回结构化数值/表格/文本结论","不返回成果推荐卡片流","能力标签与问数能力一致"]}, why: "非推荐问法走问数/普通回答，不误用成果卡片流" }),
  ],
  MARKET: [
    c("MARKET-001", "普通成果我要应用弹窗", ["REQ-181-331-01"], { tier: "ui", prio: "P0", assert: { type: "ui.intentDialog", outcome: "normal", action: "apply", expectTitle: "提 示", expectMessage: ["成果引入申请", "储备商机"], expectButtons: ["取消", "确定"] }, table: {"steps":["打开成果详情页","点击【我要应用】","读取弹窗标题、正文、按钮"],"inputs":["outcomeId=1983779096488710146","crossCityChoice=false"],"expected":["弹窗标题为“提 示”","正文含“成果引入申请”与“储备商机”","有取消/确定按钮，弹窗可关闭"]}, why: "普通成果点击我要应用弹出意向确认，说明引入申请与储备商机" }),
    c("MARKET-002", "普通成果无跨地市单选", ["REQ-181-331-01"], { tier: "ui", prio: "P1", assert: { type: "ui.intentDialog", outcome: "normal", action: "apply", forbidCrossCityChoice: true, confirmEnabled: true }, table: {"steps":["检查弹窗内表单项","查找“是否跨地市”单选"],"inputs":["crossCityChoice=false"],"expected":["不出现“是/否”跨地市单选组","不出现分润说明","确定按钮直接可点"]}, why: "普通成果意向弹窗不出现跨地市单选组" }),
    c("MARKET-003", "跨地市成果弹窗双选项", ["REQ-181-331-01"], { tier: "ui", prio: "P0", assert: { type: "ui.intentDialog", outcome: "crossCity", action: "apply", expectRadioGroup: "是否跨地市转化", optionTexts: { yes: "分公司自主成果转化", no: "商机管理" } }, table: {"steps":["打开详情","点击【我要应用】","读取“是/否”文案"],"inputs":["outcomeId=2079757165487034370","crossCityChoice=true"],"expected":["出现“是否跨地市转化”单选组","“是”写明进入分公司自主成果转化","“否”写明进入商机管理"]}, why: "跨地市成果弹窗展示是/否两个去向说明" }),
    c("MARKET-004", "未选择去向拦截", ["REQ-181-331-01"], { tier: "ui", prio: "P1", assert: { type: "ui.intentGuard", outcome: "crossCity", action: "apply", expectPrompt: "请选择是否跨地市转化", expectStayOpen: true }, table: {"steps":["直接点击确定","查看提示与弹窗状态"],"inputs":["选择=空"],"expected":["提示“请选择是否跨地市转化”","弹窗不关闭、不跳转","不创建商机"]}, why: "跨地市弹窗未选择去向直接确定时被拦截" }),
    c("MARKET-005", "取消意向确认", ["REQ-181-331-01"], { tier: "ui", prio: "P1", assert: { type: "ui.intentCancel", outcome: "crossCity", action: "apply", choice: "yes", expectStayOnDetail: true }, table: {"steps":["点击取消","点击右上角关闭","查看 URL 与商机列表"],"inputs":["操作=取消/关闭"],"expected":["弹窗关闭，停留原详情页","URL 未跳转","商机列表数量不变"]}, why: "弹窗取消/关闭后不创建商机、不跳转" }),
    c("MARKET-006", "选择是进入分公司自主成果转化", ["REQ-181-331-01"], { tier: "ui", prio: "P0", assert: { type: "ui.intentRoute", outcome: "crossCity", choice: "yes", expectModule: "分公司自主成果转化", forbidModule: "商机管理", requiresWrite: true }, table: {"steps":["打开跨地市详情","点击我要应用","选择“是”并确定","记录落地 URL 与模块标题"],"inputs":["outcomeId=2079757165487034370","选择=是"],"expected":["落地 URL/标题属于分公司自主成果转化模块","新生成商机类型与选择一致","不进入商机管理"]}, why: "选择“是”后进入分公司自主成果转化模块" }),
    c("MARKET-007", "选择否进入商机管理", ["REQ-181-331-01"], { tier: "ui", prio: "P0", assert: { type: "ui.intentRoute", outcome: "crossCity", choice: "no", expectModule: "商机管理", forbidModule: "分公司自主成果转化", requiresWrite: true }, table: {"steps":["打开跨地市详情","点击我要应用","选择“否”并确定","记录落地 URL 与模块标题"],"inputs":["outcomeId=2079757165487034370","选择=否"],"expected":["落地 URL/标题属于商机管理模块","未误入分公司自主成果转化","与 MK-06 不串台"]}, why: "选择“否”后进入商机管理模块" }),
    c("MARKET-008", "查看报价意向弹窗", ["REQ-181-331-02"], { tier: "ui", prio: "P1", assert: { type: "ui.intentDialog", outcome: "crossCity", action: "quote", expectCrossCityHint: true, forbidQuoteSheet: true }, table: {"steps":["打开详情并滚动到服务方式","点击【查看报价】","读取弹窗内容"],"inputs":["outcomeId=2079757165487034370"],"expected":["弹出与我要应用同一意向确认","正文含引入申请/跨地市转化","不直接展示报价单"]}, why: "查看报价同样弹出意向确认，文案与我要应用一致" }),
    c("MARKET-009", "报价弹窗取消", ["REQ-181-331-02"], { tier: "ui", prio: "P2", assert: { type: "ui.intentCancel", outcome: "crossCity", action: "quote", expectStayOnDetail: true, expectReopen: true }, table: {"steps":["点击取消","查看页面与商机列表"],"inputs":["操作=取消"],"expected":["弹窗关闭，停留详情页","不创建商机","再次点击查看报价可重新弹出"]}, why: "查看报价弹窗取消后关闭并留在详情页" }),
    c("MARKET-010", "邮件链接-选是", ["REQ-181-331-03"], { tier: "api", prio: "P1", assert: { type: "api.mailLink", route: "transfer", expectRecordIdMatch: true, forbidRoute: "opportunity" }, table: {"steps":["读取确认邮件","提取【点击查看商机详情】链接","打开链接"],"inputs":["商机=跨地市选是"],"expected":["链接指向分公司自主成果转化对应详情","recordId 与商机一致","不串到商机管理"]}, why: "商机确认邮件中选“是”的链接进入分公司自主成果转化详情" }),
    c("MARKET-011", "邮件链接-选否", ["REQ-181-331-03"], { tier: "api", prio: "P1", assert: { type: "api.mailLink", route: "opportunity", expectRecordIdMatch: true, forbidRoute: "transfer" }, table: {"steps":["读取确认邮件","提取链接","打开链接"],"inputs":["商机=同地市选否"],"expected":["链接指向商机管理对应详情","recordId 与商机一致","不串到分公司自主成果转化"]}, why: "商机确认邮件中选“否”的链接进入商机管理详情" }),
    c("MARKET-012", "无权限账号拦截", ["REQ-181-331-01"], { tier: "ui", prio: "P1", assert: { type: "ui.permissionGuard", outcome: "normal", action: "apply", expectDenied: true, forbidInternalFields: ["联系人", "联系方式", "报价"] }, table: {"steps":["点击【我要应用】","查看提示与页面"],"inputs":["账号=无权限账号"],"expected":["提示“无权限访问”或跳转403/首页","不展示商机创建表单","不泄露成果联系人/报价等内部字段"]}, why: "无权限账号点击我要应用时被拦截，不暴露内部数据" }),
  ],
  // 成果推广（1.7-3.4 / 3.4.1）——**范围外**
  //
  // 这 4 条断言的是真实存在的页面功能（/promotionManage 活动列表、标题检索、
  // 进入活动详情并携带 recordId），但 1.8.1 需求文档里**没有**「成果推广活动列表」
  // 这一节：docs/requirements/1.8.1.txt 只在埋点章节（3.7.1 EVT-181-18~27）提到活动详情页，
  // 没有任何功能需求描述该列表页。该模块来自更早版本。
  //
  // 旧清单给它们编了 REQ-181-1734-01/02 这两个**不存在的编号**，导致 check-catalog 报
  // 「引用了不存在的需求编号」，看起来像清单写错，实则需求文档里就没有。
  // 编造编号会让「用例 → 需求 → 文档」整条溯源链断开，比不覆盖更糟，
  // 因此改为 outOfScope 显式登记：功能照测，但不冒充本版需求覆盖。
  PROMOTION: [
    c("PROMOTION-001", "成果推广页可达与统计区", [], { outOfScope: { source: "1.7-3.4 成果推广（更早版本需求，1.8.1 需求文档未收录）", reason: "1.8.1 需求文档无「成果推广活动列表」功能条目，该页面为历史版本继承；功能真实存在故保留回归，但不计入本版需求覆盖率" }, tier: "ui", prio: "P0", assert: { type: "ui.promotionStats", metrics: ["活动宣传数", "总浏览量"], requireList: true }, table: {"steps":["打开成果推广页","等待统计区与列表接口返回","读取页面标题与统计指标"],"inputs":["路径=/promotionManage"],"expected":["页面标题含“成果推广”","统计区展示活动宣传数/总浏览量等指标","列表接口 200，页面无白屏/报错"]}, why: "成果推广页可达，统计区展示活动宣传数、总浏览量等指标" }),
    c("PROMOTION-002", "活动列表字段完整性", [], { outOfScope: { source: "1.7-3.4 成果推广（更早版本需求，1.8.1 需求文档未收录）", reason: "1.8.1 需求文档无「成果推广活动列表」功能条目，该页面为历史版本继承；功能真实存在故保留回归，但不计入本版需求覆盖率" }, tier: "ui", prio: "P1", assert: { type: "ui.promotionList", fields: ["title", "cover", "status", "time", "stats", "enter"] }, table: {"steps":["取第一条活动卡片","逐项读取字段","核对【进入活动】按钮"],"inputs":["活动=列表第一条"],"expected":["标题、封面、状态、时间非空","浏览数/回复数为数字或明确占位","【进入活动】按钮可点击"]}, why: "活动列表展示标题、封面、状态、时间、浏览/回复与进入入口" }),
    c("PROMOTION-003", "关键词检索命中", [], { outOfScope: { source: "1.7-3.4 成果推广（更早版本需求，1.8.1 需求文档未收录）", reason: "1.8.1 需求文档无「成果推广活动列表」功能条目，该页面为历史版本继承；功能真实存在故保留回归，但不计入本版需求覆盖率" }, tier: "ui", prio: "P1", assert: { type: "ui.promotionSearch", expectHit: true }, table: {"steps":["输入关键词并回车","等待列表接口刷新","核对结果标题"],"inputs":["关键词=取现有活动标题片段"],"expected":["结果数≥1","每条结果标题包含关键词","分页/总数同步更新"]}, why: "按活动标题关键词检索，结果均含关键词" }),
    c("PROMOTION-004", "进入活动详情跳转", [], { outOfScope: { source: "1.7-3.4.1 活动详情页（更早版本需求，1.8.1 需求文档仅在埋点章节提及）", reason: "1.8.1 需求文档只在 3.7.1 埋点（EVT-181-18~27）提到活动详情页，无功能需求条目；功能真实存在故保留回归，但不计入本版需求覆盖率" }, tier: "ui", prio: "P0", assert: { type: "ui.promotionDetail", expectTitleMatch: true }, table: {"steps":["点击【进入活动】","核对 URL 与详情标题"],"inputs":["活动=列表第一条"],"expected":["URL 命中 /promotionManage/detail?recordId=...","recordId 与列表记录一致","详情页标题与活动标题一致"]}, why: "点击进入活动跳转详情并携带正确 recordId" }),
  ],
}
