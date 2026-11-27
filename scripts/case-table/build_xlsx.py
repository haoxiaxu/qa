# -*- coding: utf-8 -*-
"""生成《测试用例表·三页面 102 条》Excel

数据源：cases_part1.py（A~D 批）、cases_part2.py（E~G 批）
输出：D:\\KEC1.8.2\\qa-automation\\docs\\测试用例表-三页面-102条.xlsx

列序约定（与 CASES 元组一致）：
0 用例编号 / 1 功能模块 / 2 需求出处 / 3 测试目的 / 4 前置条件 / 5 测试步骤 /
6 输入数据 / 7 预期结果 / 8 实际结果 / 9 优先级 / 10 执行状态 / 11 执行结果 /
12 缺陷编号 / 13 备注
"""
import os
import re
import sys
from collections import Counter, OrderedDict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

from cases_part1 import CASES_1
from cases_part2 import CASES_2

CASES = CASES_1 + CASES_2
OUT = r"D:\KEC1.8.2\qa-automation\docs\测试用例表-三页面-102条.xlsx"

I_ID, I_MOD, I_REQ, I_PUR, I_PRE, I_STEP = 0, 1, 2, 3, 4, 5
I_IN, I_EXP, I_ACT, I_PRIO, I_ST, I_RES, I_DEF, I_NOTE = 6, 7, 8, 9, 10, 11, 12, 13

HEADERS = [
    "序号", "用例编号", "功能模块", "需求出处", "测试目的", "前置条件",
    "测试步骤", "输入数据", "预期结果", "实际结果", "优先级",
    "执行状态", "执行结果", "缺陷编号", "备注",
]
WIDTHS = [6, 11, 19, 22, 28, 32, 42, 40, 40, 34, 7, 13, 10, 12, 42]

STYLE = {
    "PASS": ("C6EFCE", "006100"),
    "FAIL": ("FFC7CE", "9C0006"),
    "挂起": ("FFEB9C", "9C5700"),
    "N/A": ("EDEDED", "595959"),
}

THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
HEAD_FILL = PatternFill("solid", fgColor="1F4E79")

CLAUSE_NAME = OrderedDict([
    ("3.1.1", "AI助手（首页与能力气泡）"),
    ("3.1.2", "可信知识底座与置信度 / 固定问答规则"),
    ("3.1.3", "成果价值画像卡"),
    ("3.1.4", "经济效益自动测算"),
    ("3.1.5", "潜力挖掘与迭代建议"),
    ("3.1.6", "转化漏斗诊断与优化"),
    ("3.1.7", "推广效果复盘"),
    ("3.1.8", "口碑情感洞察"),
    ("3.1.9", "用户行为与留存经营"),
    ("3.1.10", "行业市场简报"),
    ("3.1.11", "分析报告、可视化与历史工作台"),
    ("3.1.12", "对话式智能查重"),
    ("3.1.13", "成果知识库管理"),
    ("3.1.14", "查重历史与通过统计"),
    ("3.2", "数据治理"),
    ("3.3", "成果集市"),
    ("3.3.1", "成果详情「我要应用」意向分流"),
    ("3.4", "成果管理"),
    ("3.5", "活动管理 / 成果推广"),
    ("3.7.1", "运营数据埋点"),
    ("发版基线", "无对应条款（发版冒烟）"),
])

CLAUSE_NOTE = {
    "3.1.1": "只验首页入口与三张卡；科小创形象、能力气泡与 13 个能力入口未实现，另记需求缺口",
    "3.1.2": "整句锚定规则（原文命中 / 同义不命中 / 归一化 / 120 字上限 / 指令位置）+ 底座能力命中",
    "3.1.3": "能力命中、五段结构、四维分项、综合分与等级；缺失维度标注未实现（PC-04）",
    "3.1.4": "能力命中；换有效益登记样本（《测试专区展示1》，7 条效益、974 万）后仍只给台账，"
    "无 ROI/回收期/节约分项，EC-01/02/04 定性为需求未实现",
    "3.1.5": "能力命中、场景清单与评级；「参考建议」标注未实现（PO-03）",
    "3.1.6": "能力命中、阶段转化率、瓶颈定位与优化建议",
    "3.1.7": "能力命中、渠道对比；四指标口径差异（PR-01）与缺失渠道标注（PR-03）未达标",
    "3.1.8": "三档占比与库内条数逐条比对、无评价降级；关键词提取未实现（SE-01）",
    "3.1.9": "能力命中、高价值画像、流失风险与留存建议",
    "3.1.10": "四部分结构完整；外部信息来源与时间标注未实现（IB-02）",
    "3.1.11": "能力命中、历史检索；导出三格式偶发成功（3 次中 1 次拿到 docx/xlsx/pdf 链接，2 次静默无下载），"
    "图表选型（RB-03）忽略会话上下文、无图表输出，均属需求未达标",
    "3.1.12": "能力命中；查重 handler 执行失败（DEF-001），相似度与导出均无从验起",
    "3.1.13": "能力命中、草稿降级、非提供方角色提示；带素材的草稿生成待补测",
    "3.1.14": "能力命中、记录条数与通过率可复核",
    "3.2": "本轮范围外：数据治理大屏（3.2.1）未纳入三页面验收",
    "3.3": "页面「成果上架数」= 接口 = 库内 109，三方一致",
    "3.3.1": "4 通过 / 2 挂起：弹窗为 .view-quote-dialog（非 el-dialog），正文含「储备商机」，按钮为 取消/确定；"
    "「是/否」仅存在于自主软件成果的跨地市分支（crossCityChoice=true），需补样本；FR-03/04 另需写操作授权",
    "3.4": "本轮范围外：成果管理（3.4.1/3.4.2）未纳入三页面验收",
    "3.5": "推广页标题、统计文案、活动列表非空",
    "3.7.1": "28 条：12 通过 / 1 红 / 13 挂起 / 2 跳过，另含 3 条事件字典差异结论",
    "发版基线": "10 条冒烟，发版前全绿才可发，约 2.7 分钟",
}


def style_header(ws, ncol, height=30):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=1, column=c)
        cell.font = Font(bold=True, color="FFFFFF", size=10.5)
        cell.fill = HEAD_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER
    ws.row_dimensions[1].height = height


def check():
    ids = [c[I_ID] for c in CASES]
    dup = [i for i, n in Counter(ids).items() if n > 1]
    if dup:
        raise SystemExit("编号重复: %s" % dup)
    bad = [c[I_ID] for c in CASES if len(c) != 14]
    if bad:
        raise SystemExit("字段数不为 14: %s" % bad)
    blank = [c[I_ID] for c in CASES if not all(str(c[i]).strip() for i in range(14))]
    if blank:
        raise SystemExit("字段为空: %s" % blank)


def clause_of(req):
    m = re.match(r"(3\.\d(?:\.\d+)?)", req)
    if not m:
        return req.strip()
    k = m.group(1)
    return k


def build_main(ws):
    ws.append(HEADERS)
    for i, row in enumerate(CASES, 1):
        ws.append([i] + list(row))
    style_header(ws, len(HEADERS))

    for c, w in enumerate(WIDTHS, 1):
        ws.column_dimensions[get_column_letter(c)].width = w

    for r in range(2, len(CASES) + 2):
        for c in range(1, len(HEADERS) + 1):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = Font(size=10)
            if c in (1, 2, 11, 12, 13, 14):
                cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            else:
                cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
        res = ws.cell(row=r, column=13).value
        if res in STYLE:
            bg, fg = STYLE[res]
            cell = ws.cell(row=r, column=13)
            cell.fill = PatternFill("solid", fgColor=bg)
            cell.font = Font(size=10, bold=True, color=fg)

    ws.freeze_panes = "C2"
    ws.auto_filter.ref = "A1:O%d" % (len(CASES) + 1)
    ws.print_title_rows = "1:1"
    ws.sheet_view.zoomScale = 85


def build_coverage(ws):
    ws.append(["章节", "条款名称", "覆盖条数", "用例编号", "覆盖要点"])
    style_header(ws, 5, 26)

    groups = OrderedDict()
    for c in CASES:
        groups.setdefault(clause_of(c[I_REQ]), []).append(c[I_ID])

    order = list(CLAUSE_NAME.keys())
    for k in groups:
        if k not in order:
            order.append(k)

    for k in order:
        ids = groups.get(k, [])
        ws.append([k, CLAUSE_NAME.get(k, k), len(ids), "、".join(ids) if ids else "—",
                   CLAUSE_NOTE.get(k, "")])

    ws.append(["合计", "三页面范围", len(CASES), "—",
               "覆盖 1.8.1 文档 3.1、3.3、3.3.1、3.5、3.7 中与三页面相关的条款；"
               "3.2 数据治理、3.4 成果管理、3.6 系统管理不在本轮范围"])

    for c, w in enumerate([12, 34, 10, 56, 54], 1):
        ws.column_dimensions[get_column_letter(c)].width = w
    for r in range(2, ws.max_row + 1):
        for c in range(1, 6):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = Font(size=10)
            cell.alignment = Alignment(
                horizontal="center" if c in (1, 3) else "left", vertical="center", wrap_text=True)
    for c in range(1, 6):
        cell = ws.cell(row=ws.max_row, column=c)
        cell.font = Font(size=10, bold=True)
        cell.fill = PatternFill("solid", fgColor="DDEBF7")
    ws.freeze_panes = "A2"


def build_stats(ws):
    ws.append(["统计维度", "通过", "未通过", "挂起", "未执行", "合计"])
    style_header(ws, 6, 26)

    def bucket(rows):
        return Counter(c[I_RES] for c in rows)

    modules = OrderedDict()
    for c in CASES:
        modules.setdefault(c[I_MOD].split("-")[0], []).append(c)

    total = Counter()
    for mod, rows in modules.items():
        cnt = bucket(rows)
        ws.append([mod, cnt.get("PASS", 0), cnt.get("FAIL", 0), cnt.get("挂起", 0),
                   cnt.get("N/A", 0), len(rows)])
        total.update(cnt)

    ws.append(["合计", total.get("PASS", 0), total.get("FAIL", 0), total.get("挂起", 0),
               total.get("N/A", 0), len(CASES)])

    ws.append([])
    ws.append(["优先级", "条数", "说明", "", "", ""])
    prio = Counter(c[I_PRIO] for c in CASES)
    ws.append(["高", prio.get("高", 0), "对应需求 P0 条款、埋点核心事件、发版冒烟", "", "", ""])
    ws.append(["中", prio.get("中", 0), "对应需求 P1 条款", "", "", ""])
    ws.append(["低", prio.get("低", 0), "对应需求 P2 条款（行业简报）", "", "", ""])

    fail_ids = [c[I_ID] for c in CASES if c[I_RES] == "FAIL"]
    sample_ids = ["KB-01"]
    other_fail = [i for i in fail_ids if i not in ("DU-01", "DU-02", "AC-04") + tuple(sample_ids)]
    hang_ids = [c[I_ID] for c in CASES if c[I_RES] == "挂起"]
    skip_ids = [c[I_ID] for c in CASES if c[I_RES] == "N/A"]

    ws.append([])
    ws.append(["缺陷编号", "涉及用例", "现象与定性", "", "", ""])
    ws.append(["DEF-001", "DU-01、DU-02",
               "智能查重返回「查重服务暂时不可用」，两次重试复现；能力已命中、handler 执行失败，属真缺陷", "", "", ""])
    ws.append(["DEF-002", "AC-04",
               "活动详情「换一批」点击后无埋点上报，test.fail 标记，如实记红", "", "", ""])
    ws.append(["待定", "、".join(other_fail),
               "需求未实现或口径差异（%d 条），待产品确认后决定是否立缺陷" % len(other_fail), "", "", ""])
    ws.append(["无", "、".join(sample_ids),
               "样本无效益数据或用例句式有误（%d 条），属样本/用例问题，换样本或改用例后复测" % len(sample_ids),
               "", "", ""])
    ws.append(["无", "、".join(hang_ids), "页面无入口或事件未接入（%d 条），标 fixme 挂起，不判失败" % len(hang_ids),
               "", "", ""])
    ws.append(["无", "、".join(skip_ids), "@write 写操作跳过或缺角色账号（%d 条）" % len(skip_ids), "", "", ""])

    ws.append([])
    ws.append(["口径说明", "", "", "", "", ""])
    notes = [
        "执行结果按用例真实结论填写：%d 通过 / %d 未通过 / %d 挂起 / %d 未执行。"
        % (total.get("PASS", 0), total.get("FAIL", 0), total.get("挂起", 0), total.get("N/A", 0)),
        "2026-11-27 可信度修订后全量（reports/runs/20261127-084217）：%d 通过 / %d 未通过 / %d 挂起 / %d 未执行；"
        "机器口径 71 expected / 13 unexpected / 18 skipped。IB-02 补来源+时间断言后转通过，"
        "KB-02 因缺非成果提供方账号转未执行，PO-01 修正场景计数正则后通过。" % (total.get("PASS", 0), total.get("FAIL", 0), total.get("挂起", 0), total.get("N/A", 0)),
        "2026-11-27 14:14 埋点批单 worker 复跑（28 条）：12 通过 / 0 意外失败 / 16 挂起。"
        "本轮修正两处驱动问题后 MK-02、MK-03、RL-01 转绿：集市卡片改为点 `.el-carousel__item.is-active .title1`"
        "（原脚本点整卡，既不触发标题上的 handler，也可能在视口外），导航锚点不再强等「成果上架数」非 0。"
        "AIQ-01、AC-05 增加 ALLOW_WRITE 守卫，未授权即跳过（上一轮曾误执行一次写操作，已纠正）。",
        "DT-03 由「通过」改为「挂起」：页面确有「收藏」文案，但 `getByText(/^收藏|^已收藏/)` 未命中，属用例定位器待改，"
        "非产品缺口；AC-04 仍判红，依据为 11-26 探针复现（本轮 .refresh-btn 在 400ms 内未渲染，探针 4s 后 count=1，证明入口存在）。",
        "「挂起」= 需求要求但页面无入口/事件未接入（%d 条），或前置样本与写操作未到位（FR-03、FR-04）；"
        "标 test.fixme 后如实记录，不判失败。" % (len(hang_ids) - 2),
        "「未执行」= 写操作跳过或账号缺失（AC-05、AIQ-01、KB-02 三条）。",
        "埋点批实际 28 条（market 6 + detail-activity 15 + ai-consistency 7），"
        "原《用例清单》正文标注「26 条」有误，本表按 28 条计。",
        "原埋点批编号 AI-01~03 与句式匹配批重号，本表统一改为 AIQ-01~03，备注中已标注原编号。",
        "「未通过」%d 条中，真缺陷 2 条（DEF-001）、已知埋点缺陷 1 条（DEF-002）、"
        "需求未实现或口径差异 %d 条、样本/用例问题 %d 条。"
        % (total.get("FAIL", 0), len(other_fail), len(sample_ids)),
    ]
    for n in notes:
        ws.append([n, "", "", "", "", ""])

    for c, w in enumerate([16, 9, 10, 9, 10, 70], 1):
        ws.column_dimensions[get_column_letter(c)].width = w
    for r in range(2, ws.max_row + 1):
        for c in range(1, 7):
            cell = ws.cell(row=r, column=c)
            cell.font = Font(size=10)
            cell.alignment = Alignment(
                horizontal="center" if c <= 5 else "left", vertical="center", wrap_text=True)
            cell.border = BORDER
    for r in range(2, ws.max_row + 1):
        if ws.cell(row=r, column=1).value in ("合计", "口径说明"):
            ws.cell(row=r, column=1).font = Font(size=10, bold=True)
    ws.freeze_panes = "A2"


def main():
    check()
    wb = Workbook()
    ws1 = wb.active
    ws1.title = "用例总表"
    build_main(ws1)

    ws2 = wb.create_sheet("需求覆盖对照")
    build_coverage(ws2)

    ws3 = wb.create_sheet("执行统计")
    build_stats(ws3)

    for ws in wb.worksheets:
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    wb.save(OUT)
    print("saved:", OUT)
    print("cases:", len(CASES))


if __name__ == "__main__":
    main()
