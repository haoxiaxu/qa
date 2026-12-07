#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""三页面人工测试用例表（AI助手 / 成果集市 / 成果推广）→ Excel。

与 build_xlsx.py 的区别：
  - 数据源是 config/three-page-cases/index.mjs，按“可独立观察、可独立失败”的断言点重写，
    不是 case-catalog 的自动化实例；
  - 只保留三个页面，不生成 7 模块全量表；
  - 列结构、表头样式与 17 列主表保持一致，执行人可以直接沿用现有填写习惯；
  - 表里的步骤/输入/预期是人工用例语言，不再套 gen-steps 的接口模板。

用法：
    python scripts/case-table/build_three_page_xlsx.py
    python scripts/case-table/build_three_page_xlsx.py --out D:/KEC1.8.2/KEC-三页面测试用例表.xlsx
    python scripts/case-table/build_three_page_xlsx.py --list
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from collections import Counter, OrderedDict

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PROJECT_ROOT = os.path.dirname(ROOT)
OUT_DIR = os.path.join(ROOT, "docs")
REQ_INDEX = os.path.join(ROOT, "docs", "requirements", "index.json")
VERSION = "1.8.1"
STAMP = "20261207"

HEADERS = [
    "序号", "用例编号", "所属模块", "需求出处", "需求摘要", "用例标题",
    "端层", "优先级", "参数组", "前置条件", "测试步骤", "输入数据", "预期结果",
    "执行状态", "执行结果", "缺陷编号", "备注",
]
WIDTHS = [6, 15, 30, 26, 40, 40, 8, 8, 10, 34, 46, 32, 52, 11, 18, 11, 34]
CENTER_COLS = (1, 2, 3, 7, 8, 9, 14, 15, 16)

RESULT_STYLE = {
    "PASS": ("C6EFCE", "006100"),
    "FAIL": ("FFC7CE", "9C0006"),
    "SKIP": ("FFEB9C", "9C5700"),
    "挂起": ("FFEB9C", "9C5700"),
    "未执行": ("EDEDED", "595959"),
}

THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
HEAD_FILL = PatternFill("solid", fgColor="1F4E79")
TOTAL_FILL = PatternFill("solid", fgColor="DDEBF7")
MODULE_FILLS = {
    "AI 助手": "EAF1FB",
    "成果集市": "EAF7EE",
    "成果推广": "FDF2E9",
}
SECTION_TITLES = {
    "3.1.1": "智能数据分析",
    "3.1.2": "可信知识底座与置信度提示",
    "3.1.3": "成果价值画像卡",
    "3.1.4": "经济效益自动测算",
    "3.1.5": "潜力挖掘与迭代建议",
    "3.1.6": "转化漏斗诊断与优化",
    "3.1.7": "推广效果复盘",
    "3.1.8": "口碑情感洞察",
    "3.1.9": "用户行为与留存经营",
    "3.1.10": "行业市场简报",
    "3.1.11": "分析报告、可视化与历史工作台",
    "3.1.12": "对话式智能查重",
    "3.1.13": "成果知识库管理",
    "3.1.14": "查重历史与通过统计",
    "3.3.1": "成果详情",
    "1.7-3.4": "成果推广",
    "1.7-3.4.1": "活动详情页",
}
PROMOTION_REQ_TEXT = {
    "1.7-3.4": "成果推广：统计模块支持拖动/关闭；侧边栏申报卡含【我要申报】【历史申报】，默认打开可关闭；我要申报跳分公司自主成果新建页，历史申报跳列表页；推广成果数按组织下所有用户创建成果与发布活动总期数统计，归属按成果联系人组织而非活动发布人。",
    "1.7-3.4.1": "活动详情页：提供申报入口；浏览器缩放时页面整体等比缩放；MOA/H5 文本链接去除；MOA/H5 图片按可视宽度等比缩放。",
}


def load_cases():
    script = """
import('./config/three-page-cases/index.mjs').then((m) => {
  process.stdout.write(JSON.stringify(m.THREE_PAGE_CASES))
})
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
    )
    if proc.returncode != 0:
        raise SystemExit("读取 three-page-cases/index.mjs 失败：%s" % proc.stderr.strip()[:600])
    cases = json.loads(proc.stdout)
    if not cases:
        raise SystemExit("三页面用例为空")

    # 表格的“用例编号”用自动化编号（AI-001 这类），源 ID 只用于内部关联。
    # 编号映射由 catalog 生成器维护；删除用例只留空号，避免其余用例整体前移。
    with open(os.path.join(ROOT, "config", "reviewed-id-map.json"), "r", encoding="utf-8") as f:
        id_map = json.load(f).get("map") or {}
    for c in cases:
        c["auto_id"] = id_map.get(c["id"], c["id"])

    # 表格行序必须与 case-catalog 一致，校验器按行号逐条比对。
    with open(os.path.join(ROOT, "config", "case-catalog.mjs"), "r", encoding="utf-8") as f:
        catalog_text = f.read()
    order = {cid: i for i, cid in enumerate(re.findall(r'c\("([A-Z]+-\d{3})"', catalog_text))}
    cases.sort(key=lambda c: order.get(c["auto_id"], 10**9))

    seen = set()
    for c in cases:
        for key in ("id", "module", "section", "req", "title", "pre", "steps", "inputs", "expected"):
            if not c.get(key):
                raise SystemExit("用例 %s 缺字段 %s" % (c.get("id", "?"), key))
        if c["id"] in seen:
            raise SystemExit("用例编号重复：%s" % c["id"])
        seen.add(c["id"])
        if c.get("tier") not in ("接口", "界面", "埋点", "视觉"):
            raise SystemExit("用例 %s 端层非法：%s" % (c["id"], c.get("tier")))
        if c.get("prio") not in ("P0", "P1", "P2"):
            raise SystemExit("用例 %s 优先级非法：%s" % (c["id"], c.get("prio")))
    return cases


def req_ids(c):
    return [x.strip() for x in c["req"].replace("，", ",").split(",") if x.strip()]


def req_cell(c):
    """需求出处：同一章节下只写一次，避免「1.7-3.4 / 1.7-3.4」重复。"""
    section, req = c["section"], c["req"]
    parts = ["、".join(req_ids(c))]
    if section not in parts[0].split("、"):
        parts.insert(0, section)
    return " / ".join(parts)


def numbered(items, prefix="- "):
    return "\n".join("%s%s" % (prefix, x) for x in items)


def style_header(ws, ncol, height=30):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=1, column=c)
        cell.font = Font(bold=True, color="FFFFFF", size=10.5)
        cell.fill = HEAD_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER
    ws.row_dimensions[1].height = height


def build_main(ws, cases):
    ws.append(HEADERS)

    for seq, c in enumerate(cases, 1):
        ws.append([
            seq,
            c["auto_id"],
            c["module"],
            req_cell(c),
            c["reqSummary"],
            c["title"],
            c["tier"],
            c["prio"],
            "",
            c["pre"],
            "\n".join("%d. %s" % (i + 1, s) for i, s in enumerate(c["steps"])),
            numbered(c["inputs"]),
            "\n".join("%d. %s" % (i + 1, x) for i, x in enumerate(c["expected"])),
            c.get("status") or "未执行",
            c.get("result") or "",
            c.get("defect") or "",
            c.get("note") or "",
        ])
        r = ws.max_row
        for col in range(1, len(HEADERS) + 1):
            cell = ws.cell(row=r, column=col)
            cell.border = BORDER
            cell.font = Font(size=10)
            cell.alignment = Alignment(
                horizontal="center" if col in CENTER_COLS else "left",
                vertical="center" if col in CENTER_COLS else "top",
                wrap_text=True,
            )
        status = ws.cell(row=r, column=14)
        bg, fg = RESULT_STYLE.get(status.value, RESULT_STYLE["未执行"])
        status.fill = PatternFill("solid", fgColor=bg)
        status.font = Font(size=10, bold=True, color=fg)
        ws.cell(row=r, column=3).fill = PatternFill(
            "solid", fgColor=MODULE_FILLS.get(c["module"], "FFFFFF"))

    for idx, width in enumerate(WIDTHS, 1):
        ws.column_dimensions[get_column_letter(idx)].width = width

    style_header(ws, len(HEADERS))
    ws.freeze_panes = "D2"
    ws.auto_filter.ref = "A1:%s%d" % (get_column_letter(len(HEADERS)), ws.max_row)
    ws.print_title_rows = "1:1"
    ws.sheet_view.zoomScale = 85


def load_req_index():
    """需求原文索引：覆盖表用真实需求正文，不用某条用例的局部摘要。"""
    if not os.path.exists(REQ_INDEX):
        return {}
    with open(REQ_INDEX, "r", encoding="utf-8") as f:
        data = json.load(f)
    return {r["id"]: r for r in data.get("requirements") or []}


def build_coverage(ws, cases):
    ws.append(["需求编号", "章节", "章节标题", "需求摘要", "覆盖用例", "覆盖条数", "覆盖状态"])
    style_header(ws, 7, 26)

    req_index = load_req_index()
    grouped = OrderedDict()
    for c in cases:
        for rid in req_ids(c):
            grouped.setdefault(rid, {"section": c["section"], "summary": c["reqSummary"], "ids": []})
            grouped[rid]["ids"].append(c["id"])

    for rid, rec in grouped.items():
        meta = req_index.get(rid) or {}
        section = meta.get("section") or rec["section"]
        title = meta.get("sectionTitle") or SECTION_TITLES.get(section, "")
        text = (meta.get("text") or PROMOTION_REQ_TEXT.get(rid) or rec["summary"]).strip()
        if len(text) > 150:
            text = text[:150] + "…"
        ws.append([
            rid, section, title, text,
            "、".join(rec["ids"]), len(rec["ids"]), "已覆盖",
        ])

    ws.append([])
    total = ws.max_row + 1
    relations = sum(len(rec["ids"]) for rec in grouped.values())
    ws.append(["合计（覆盖关系 / 用例）", "", "", "", "", "%d / %d" % (relations, len(cases)), "—"])
    for c in range(1, 8):
        cell = ws.cell(row=total, column=c)
        cell.font = Font(size=10, bold=True)
        cell.fill = TOTAL_FILL

    for c, width in enumerate([20, 9, 18, 56, 34, 9, 10], 1):
        ws.column_dimensions[get_column_letter(c)].width = width
    for r in range(2, ws.max_row + 1):
        for c in range(1, 8):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = Font(size=10, bold=bool(cell.font and cell.font.bold))
            cell.alignment = Alignment(
                horizontal="center" if c in (1, 2, 6, 7) else "left",
                vertical="center", wrap_text=True,
            )
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = "A1:G%d" % (total - 2)


def build_stats(ws, cases):
    ws.append(["模块", "接口", "界面", "埋点", "视觉", "合计", "P0", "P1", "P2"])
    style_header(ws, 9, 26)

    grouped = OrderedDict()
    for c in cases:
        grouped.setdefault(c["module"], []).append(c)

    for module, items in grouped.items():
        t = Counter(x["tier"] for x in items)
        p = Counter(x["prio"] for x in items)
        ws.append([
            module, t.get("接口", 0), t.get("界面", 0), t.get("埋点", 0), t.get("视觉", 0),
            len(items), p.get("P0", 0), p.get("P1", 0), p.get("P2", 0),
        ])

    t_all = Counter(x["tier"] for x in cases)
    p_all = Counter(x["prio"] for x in cases)
    ws.append([
        "合计", t_all.get("接口", 0), t_all.get("界面", 0), t_all.get("埋点", 0), t_all.get("视觉", 0),
        len(cases), p_all.get("P0", 0), p_all.get("P1", 0), p_all.get("P2", 0),
    ])
    total_row = ws.max_row
    for c in range(1, 10):
        ws.cell(row=total_row, column=c).font = Font(size=10, bold=True)
        ws.cell(row=total_row, column=c).fill = TOTAL_FILL

    status = Counter(x.get("status") or "未执行" for x in cases)

    ws.append([])
    ws.append(["执行概览", "", "", "", "", "", "", "", ""])
    ws.cell(row=ws.max_row, column=1).font = Font(size=10, bold=True, color="1F4E79")
    for label, value in [
        ("用例总数", len(cases)),
        ("PASS", status.get("PASS", 0)),
        ("FAIL", status.get("FAIL", 0)),
        ("SKIP", status.get("SKIP", 0)),
        ("未执行", status.get("未执行", 0)),
    ]:
        ws.append([label, value, "", "", "", "", "", "", ""])

    ws.append([])
    ws.append(["口径说明", "", "", "", "", "", "", "", ""])
    ws.cell(row=ws.max_row, column=1).font = Font(size=10, bold=True, color="1F4E79")
    for line in [
        "范围：仅 AI 助手、成果集市、成果推广三个页面；不含成果管理、活动管理、组织、治理等模块。",
        "写法：参照《科创V1.8.1测试用例-评审后》，按“产品-子模块”拆到 20 个子模块，一条只验一个断言点，"
        "空态、取消、必填、越权、数据缺失、特殊字符、分页到底等边界单独成条；预期写字段/状态/URL/数量，不写“符合预期”。",
        "AI 助手/成果集市需求出处对应 docs/requirements/index.json（1.8.1）；"
        "成果推广按 1.7 需求 3.4/3.4.1 与现行 /promotionManage 页面补测，1.8.1 索引未单列该页。",
        "执行状态：本次仅 AI-SEARCH-01（对应自动化 AI-001）冒烟通过（批次 20261207-021421），其余未执行；"
        "缺陷编号在实测后回填。",
        "写操作（MK-06/MK-07）必须在 ALLOW_WRITE=1 且审批通过后执行，并清理产生的商机数据。",
    ]:
        ws.append([line, "", "", "", "", "", "", "", ""])
        r = ws.max_row
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=9)
        ws.cell(row=r, column=1).alignment = Alignment(
            horizontal="left", vertical="center", wrap_text=True)
        ws.row_dimensions[r].height = 32

    for c, width in enumerate([22, 8, 8, 8, 8, 8, 8, 8, 8], 1):
        ws.column_dimensions[get_column_letter(c)].width = width
    for r in range(2, total_row + 1):
        for c in range(1, 10):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.alignment = Alignment(
                horizontal="left" if c == 1 else "center", vertical="center", wrap_text=True)
    ws.freeze_panes = "A2"


def ensure_in_project(path):
    """交付表只能落在本项目目录内，避免误写到其他项目。

    项目根是 qa-automation 的上一级（D:\\KEC1.8.2）。--out 传外部路径直接报错，
    不做静默改写，也不先写再搬。
    """
    real = os.path.realpath(path)
    root = os.path.realpath(PROJECT_ROOT)
    if os.path.commonpath([os.path.normcase(real), os.path.normcase(root)]) != os.path.normcase(root):
        raise SystemExit("输出路径不在本项目内：%s\n项目根目录：%s" % (real, root))
    return real


def build(cases, out):
    out = ensure_in_project(out)
    wb = Workbook()
    ws1 = wb.active
    ws1.title = "用例总表"
    build_main(ws1, cases)

    ws2 = wb.create_sheet("需求覆盖对照")
    build_coverage(ws2, cases)

    ws3 = wb.create_sheet("统计")
    build_stats(ws3, cases)

    for ws in wb.worksheets:
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0

    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    wb.save(out)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="生成三页面人工测试用例表")
    ap.add_argument("--out", help="输出路径")
    ap.add_argument("--list", action="store_true", help="只打印分布")
    args = ap.parse_args(argv)

    cases = load_cases()
    grouped = OrderedDict()
    for c in cases:
        grouped.setdefault(c["module"], []).append(c)

    if args.list:
        print("三页面用例 %d 条，模块 %d 个：" % (len(cases), len(grouped)))
        for module, items in grouped.items():
            t = Counter(x["tier"] for x in items)
            p = Counter(x["prio"] for x in items)
            print("  %-8s %3d 条  接口 %d / 界面 %d  P0 %d / P1 %d / P2 %d"
                  % (module, len(items), t.get("接口", 0), t.get("界面", 0),
                     p.get("P0", 0), p.get("P1", 0), p.get("P2", 0)))
        print("需求单元 %d 条，PASS %d，未执行 %d"
              % (len({rid for c in cases for rid in req_ids(c)}),
                 sum(1 for c in cases if c.get("status") == "PASS"),
                 sum(1 for c in cases if (c.get("status") or "未执行") == "未执行")))
        return 0

    out = args.out or os.path.join(
        OUT_DIR, "测试用例表-三页面-%s-%s.xlsx" % (VERSION, STAMP))
    out = out if os.path.isabs(out) else os.path.join(ROOT, out)
    build(cases, out)
    print("%4d 条 / %2d 个模块 -> %s" % (len(cases), len(grouped), out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
