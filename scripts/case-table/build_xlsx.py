#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例清单 → 测试用例 Excel 表。

单一事实源就是 `config/case-catalog.mjs`：本脚本不抄任何用例内容，
通过 node 调 `scripts/lib/catalog.mjs` 的 expandCatalog() 拿到已编号的用例，
再按「模块 → 需求章节」两级分组排版。

  1. 编号、标题、需求出处、端层、优先级全部来自清单，不在这里二次加工；
  2. 需求正文从 `docs/requirements/index.json` 查，表里直接给出需求原文摘要，
     评审时不用再翻需求文档；
  3. 只导出一个版本（1.8.1），版本号由 `config/project.mjs` 的 DEFAULT_VERSION 决定；
  4. 执行结果列一律留空 —— 表是给人执行和记录用的，脚本不臆造结果。

用法：
    python scripts/case-table/build_xlsx.py            # 生成表
    python scripts/case-table/build_xlsx.py --list     # 只看条数分布，不生成文件
    python scripts/case-table/build_xlsx.py --out xxx.xlsx
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import os
import subprocess
import sys
from collections import Counter, OrderedDict

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
REQ_INDEX = os.path.join(ROOT, "docs", "requirements", "index.json")
WAIVERS = os.path.join(ROOT, "docs", "requirement-waivers.json")
OUT_DIR = os.path.join(ROOT, "docs")

# 参数化列名：一条用例展开成 N 个同名实例，实例之间只有「参数组 / 输入数据」不同。
# 不加这一列，表里就会出现 N 行看起来一模一样的用例，执行人无法判断差异在哪。
PARAM_COL = "参数组"

# 断言定义列：机器「怎么验」这一行。
#
# 「预期结果」是给人看的话（"科小创形象完整展示"），Playwright 读不懂；
# 它需要知道用哪个断言器、去哪个元素上、判定条件是什么 —— 这段机器指令就是本列。
#
# 本列让表格成为**真正的数据源**：改表格即改执行逻辑，不用再回去改 TypeScript 代码。
# 内容为一行 JSON，type 只能取 config/oracles.mjs 里已注册的类型（check-oracle 机检），
# 业务文案必须写成 $CORPUS.xxx 引用语料，不得写死（check-data-coupling 机检）。
ASSERT_COL = "断言定义"

HEADERS = [
    "序号", "用例编号", "所属模块", "需求出处", "需求摘要", "用例标题",
    "端层", "优先级", PARAM_COL, "前置条件", "测试步骤", "输入数据", "预期结果",
    ASSERT_COL, "执行状态", "执行结果", "缺陷编号", "备注",
]
WIDTHS = [6, 12, 12, 26, 46, 42, 8, 8, 18, 30, 40, 34, 46, 52, 11, 10, 11, 30]
# 需要居中且不换行的列（编号/模块/端层/优先级/参数组/执行状态/执行结果/缺陷编号）
CENTER_COLS = (1, 2, 3, 7, 8, 9, 15, 16, 17)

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
MODULE_FILL = PatternFill("solid", fgColor="1F4E79")
SECTION_FILL = PatternFill("solid", fgColor="DDEBF7")
TOTAL_FILL = PatternFill("solid", fgColor="DDEBF7")

STATUS_TEXT = {
    "api": "接口",
    "ui": "界面",
    "track": "埋点",
    "visual": "视觉",
}


# ---------------------------------------------------------------- 数据来源

def _node_json(script: str):
    """跑一段 node，把 process.stdout 当 JSON 读回来。

    这样编号 / 分组 / 需求正文的规则只有 JS 一份实现，Python 只负责排版。
    """
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
    )
    if proc.returncode != 0:
        raise SystemExit("调用 node 失败：%s" % (proc.stderr.strip()[:600]))
    return json.loads(proc.stdout)


def load_recipes():
    """取每条用例（及参数组）的「步骤 / 输入数据 / 预期结果」。

    规则只有一份实现：scripts/lib/case-steps.mjs。Python 拿现成结果排版，
    不在这里重写一遍推导逻辑，避免表和规则对不上。
    """
    proc = subprocess.run(
        ["node", os.path.join(ROOT, "scripts", "gen-steps.mjs")],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
    )
    if proc.returncode != 0:
        raise SystemExit("生成测试步骤失败：%s" % (proc.stderr.strip()[:600]))
    return json.loads(proc.stdout)


def load_context():
    """取版本号 + 已编号用例 + 需求正文。"""
    script = """
import('./scripts/lib/catalog.mjs').then(async (cat) => {
  const { DEFAULT_VERSION } = await import('./config/project.mjs')
  process.stdout.write(JSON.stringify({
    version: DEFAULT_VERSION,
    cases: cat.expandCatalog({ source: "seed" })
  }))
})
"""
    ctx = _node_json(script)

    if not os.path.exists(REQ_INDEX):
        raise SystemExit("需求索引不存在：%s（先跑 npm run req:index）" % REQ_INDEX)
    with open(REQ_INDEX, "r", encoding="utf-8") as f:
        index = json.load(f)
    reqs = {r["id"]: r for r in index.get("requirements") or []}
    sections = {s["section"]: s for s in index.get("sections") or []}

    waivers = {}
    if os.path.exists(WAIVERS):
        with open(WAIVERS, "r", encoding="utf-8") as f:
            for wid, reason in (json.load(f).get("waivers") or {}).items():
                waivers[wid] = reason

    return ctx["version"], ctx["cases"], reqs, sections, waivers


# ---------------------------------------------------------------- 排版工具

def style_header(ws, ncol, height=30):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=1, column=c)
        cell.font = Font(bold=True, color="FFFFFF", size=10.5)
        cell.fill = HEAD_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER
    ws.row_dimensions[1].height = height


def group_row(ws, text, fill, row_height=22):
    ws.append([text] + [""] * (len(HEADERS) - 1))
    r = ws.max_row
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=len(HEADERS))
    cell = ws.cell(row=r, column=1)
    cell.font = Font(size=10.5, bold=True, color="FFFFFF" if fill is MODULE_FILL else "1F4E79")
    cell.fill = fill
    cell.alignment = Alignment(horizontal="left", vertical="center")
    for c in range(1, len(HEADERS) + 1):
        ws.cell(row=r, column=c).border = BORDER
    ws.row_dimensions[r].height = row_height
    return r


def assert_cell(case):
    """断言定义列的内容：一行紧凑 JSON。

    为什么原样输出清单里的 assert 而不做加工：
    这一列是**执行入口**，不是描述。任何加工（改写字段名、补默认值、翻译成中文）
    都会让「表里写的」和「实际执行的」出现第二种口径，改动就会漂移。
    xlsx-to-cases.mjs 读回来时直接用它去查 config/oracles.mjs 的类型表。

    范围外用例（outOfScope）没有需求编号，但同样需要断言，这里不特殊处理。
    """
    a = case.get("assert")
    if not a:
        return ""
    return json.dumps(a, ensure_ascii=False, separators=(",", ":"))


def req_summary(reqs_field, reqs, waivers):
    """把一条用例覆盖的需求编号展开成「编号 章节 摘要」。"""
    parts = []
    for rid in reqs_field:
        rec = reqs.get(rid)
        if rec:
            text = (rec.get("text") or "").strip()
            if len(text) > 110:
                text = text[:110] + "…"
            parts.append("%s %s：%s" % (rid, rec.get("section", ""), text))
        elif rid in waivers:
            parts.append("%s（已登记豁免：%s）" % (rid, waivers[rid][:80]))
        else:
            parts.append(rid)
    return "\n".join(parts)


def precondition(case):
    """前置条件：能从清单字段直接推出来的就写死，推导不出的留给执行人补充。"""
    bits = []
    if case["tier"] == "api":
        bits.append("已配置 BASE_URL_181，具备可用的登录态/令牌")
    elif case["tier"] in ("ui", "visual"):
        bits.append("已配置 BASE_URL_181，具备对应角色账号")
    else:
        bits.append("已接入埋点上报通道，可抓取上报报文")
    if case.get("data"):
        bits.append("测试数据：%s" % case["data"])
    if case.get("blocked"):
        bits.append("【挂起】%s" % case["blocked"])
    return "\n".join(bits)


def case_instances(c, recipes=None):
    """把一条用例展开成表格行（每个参数组一行）。

    - 非参数化用例：1 行，参数组列留空；
    - 参数化用例：N 行，参数组列写 `<key>（<label>）`，输入数据列写展开后的参数，
      标题带上 `｜<label>`，与 spec 里的实例标题一致，便于用标题反查源码。

    编号**不**加后缀：一条用例 = 一个编号 = 一条需求，实例只是同一条用例的多次执行。
    """
    params = c.get("params") or []
    rec = (recipes or {}).get(c["id"]) or []
    by_key = {r.get("key", ""): r.get("recipe") or {} for r in rec}
    single = by_key.get("") or {}

    def fill(recipe, input_fallback):
        steps = "\n".join("%d. %s" % (i + 1, s) for i, s in enumerate(recipe.get("steps") or []))
        inputs = "\n".join("- %s" % s for s in (recipe.get("inputs") or []))
        expected = "\n".join("- %s" % s for s in (recipe.get("expected") or []))
        return {
            "steps": steps,
            "input": inputs or input_fallback,
            "expected": expected,
        }

    if not params:
        filled = fill(single, c.get("data", ""))
        return [{
            "title": c["title"],
            "param_cell": "",
            "steps": filled["steps"],
            "input": filled["input"],
            "expected": filled["expected"],
            "key": "",
            "label": "",
        }]

    out = []
    for p in params:
        key = p.get("key") or ""
        label = p.get("label") or key
        args = p.get("args") or {}
        data = c.get("data")
        input_text = json.dumps(args, ensure_ascii=False)
        if data:
            input_text = "%s\n测试数据：%s" % (input_text, data)
        filled = fill(by_key.get(key) or {}, input_text)
        out.append({
            "title": "%s｜%s" % (c["title"], label),
            "param_cell": "%s（%s）" % (key, label),
            "steps": filled["steps"],
            "input": filled["input"] or input_text,
            "expected": filled["expected"],
            "key": key,
            "label": label,
        })
    return out


def instance_note(c, inst):
    """参数化用例在备注里写清「共几组、当前是第几组」，执行人据此判断是否需要全跑。"""
    params = c.get("params") or []
    if not params:
        return ""
    idx = [p.get("key") for p in params].index(inst["key"]) + 1
    return "参数化：共 %d 组，当前第 %d 组" % (len(params), idx)


def build_main(ws, cases, reqs, sections, waivers, recipes=None):
    ws.append(HEADERS)

    grouped = OrderedDict()
    for c in cases:
        grouped.setdefault(c["module"], []).append(c)

    seq = 0
    for module, items in grouped.items():
        tiers = Counter(STATUS_TEXT.get(i["tier"], i["tier"]) for i in items)
        tier_desc = "/".join("%s %d" % (k, v) for k, v in tiers.items())
        group_row(ws, "【%s】%d 条（%s）" % (module, len(items), tier_desc), MODULE_FILL)

        # 组内再按需求章节聚合，需求与用例的对应关系一眼可见
        by_section = OrderedDict()
        for c in items:
            # 范围外用例（outOfScope）没有需求编号，归到「范围外」分节，不能拿 reqs[0] 索引
            sec = reqs.get(c["reqs"][0], {}).get("section", "—") if c.get("reqs") else "范围外"
            by_section.setdefault(sec, []).append(c)

        for section, sub in by_section.items():
            if len(by_section) > 1:
                first_reqs = sub[0].get("reqs") or []
                title = reqs.get(first_reqs[0], {}).get("sectionTitle", "") if first_reqs else "本版需求文档无对应条目"
                group_row(ws, "  %s %s（%d 条）" % (section, title, len(sub)), SECTION_FILL, row_height=18)

            for c in sub:
                # 参数化用例：一条用例 = 一个编号 = 一组需求，但执行时按数据组跑 N 遍。
                # 表里按实例出行（行数 = 实际执行条数），编号重复属于预期，用「参数组」列区分。
                for inst in case_instances(c, recipes):
                    seq += 1
                    note = []
                    if c.get("why"):
                        note.append(c["why"])
                    if c.get("blocked"):
                        note.append("挂起：%s" % c["blocked"])
                    inst_note = instance_note(c, inst)
                    if inst_note:
                        note.append(inst_note)
                    ws.append([
                        seq,
                        c["id"],
                        module,
                        "、".join(c["reqs"]),
                        req_summary(c["reqs"], reqs, waivers),
                        inst["title"],
                        STATUS_TEXT.get(c["tier"], c["tier"]),
                        c["prio"],
                        inst["param_cell"],
                        precondition(c),
                        inst["steps"],
                        inst["input"],
                        inst["expected"],
                        assert_cell(c),
                        "未执行",
                        "",
                        "",
                        "\n".join(note),
                    ])
                    r = ws.max_row
                    for col in range(1, len(HEADERS) + 1):
                        cell = ws.cell(row=r, column=col)
                        cell.border = BORDER
                        cell.font = Font(size=10)
                        if col in CENTER_COLS:
                            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                        else:
                            cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
                    cell = ws.cell(row=r, column=14)
                    bg, fg = RESULT_STYLE["未执行"]
                    cell.fill = PatternFill("solid", fgColor=bg)
                    cell.font = Font(size=10, bold=True, color=fg)

    for c, w in enumerate(WIDTHS, 1):
        ws.column_dimensions[get_column_letter(c)].width = w

    style_header(ws, len(HEADERS))
    ws.freeze_panes = "C2"
    ws.auto_filter.ref = "A1:%s%d" % (get_column_letter(len(HEADERS)), ws.max_row)
    ws.print_title_rows = "1:1"
    ws.sheet_view.zoomScale = 85


def build_coverage(ws, cases, reqs, waivers):
    """用例 → 需求对照：只列**被用例引用过**的需求，一行一条，全部为「已覆盖」。

    口径变更（2026-12-07）：不再把整份产品需求文档（154 条，含本期不测章节）铺成
    「缺口」清单。覆盖率只看用例与执行结果（check-execution-coverage），这张表只回答
    「哪个需求被哪些用例测到」，不再承担缺口核算。
    """
    ws.append(["需求编号", "章节", "章节标题", "需求摘要", "覆盖用例", "覆盖条数", "覆盖状态"])
    style_header(ws, 7, 26)

    covered = OrderedDict()
    for c in cases:
        for rid in c["reqs"]:
            covered.setdefault(rid, []).append(c["id"])

    for rid, ids in covered.items():
        rec = reqs.get(rid) or {}
        text = (rec.get("text") or "").strip()
        if len(text) > 150:
            text = text[:150] + "…"
        ws.append([
            rid, rec.get("section", ""), rec.get("sectionTitle", ""), text,
            "、".join(ids), len(ids), "已覆盖",
        ])

    ws.append([])
    total = ws.max_row + 1
    ws.append(["合计", "", "", "", "", len(cases), "—"])
    for c in range(1, 8):
        cell = ws.cell(row=total, column=c)
        cell.font = Font(size=10, bold=True)
        cell.fill = TOTAL_FILL

    # 参数化用例在总表里占 N 行，覆盖对照表按编号计 1 条 —— 两个数不等是正常的，
    # 这里把两个口径都写出来，避免「合计 168 但总表 176 行」被当成错误。
    expanded = sum(len(case_instances(c)) for c in cases)
    if expanded != len(cases):
        ws.append(["其中参数化展开后的执行行数", "", "", "", "", expanded,
                   "同一编号多行 = 一条用例多组数据"])

    for c, w in enumerate([14, 9, 18, 60, 34, 9, 10], 1):
        ws.column_dimensions[get_column_letter(c)].width = w
    for r in range(2, ws.max_row + 1):
        for c in range(1, 8):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = Font(size=10, bold=cell.font.bold if cell.font else False)
            cell.alignment = Alignment(
                horizontal="center" if c in (1, 2, 6, 7) else "left",
                vertical="center", wrap_text=True)
            if c == 7 and cell.value == "缺口":
                cell.fill = PatternFill("solid", fgColor="FFC7CE")
                cell.font = Font(size=10, bold=True, color="9C0006")
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = "A1:G%d" % (total - 2)


def build_stats(ws, cases, reqs, waivers, version):
    ws.append(["模块", "接口", "界面", "埋点", "视觉", "合计", "P0", "P1", "P2"])
    style_header(ws, 9, 26)

    grouped = OrderedDict()
    for c in cases:
        grouped.setdefault(c["module"], []).append(c)

    for module, items in grouped.items():
        t = Counter(x["tier"] for x in items)
        p = Counter(x["prio"] for x in items)
        ws.append([
            module,
            t.get("api", 0), t.get("ui", 0), t.get("track", 0), t.get("visual", 0),
            len(items), p.get("P0", 0), p.get("P1", 0), p.get("P2", 0),
        ])

    t_all = Counter(x["tier"] for x in cases)
    p_all = Counter(x["prio"] for x in cases)
    ws.append([
        "合计",
        t_all.get("api", 0), t_all.get("ui", 0), t_all.get("track", 0), t_all.get("visual", 0),
        len(cases), p_all.get("P0", 0), p_all.get("P1", 0), p_all.get("P2", 0),
    ])
    total_row = ws.max_row
    for c in range(1, 10):
        ws.cell(row=total_row, column=c).font = Font(size=10, bold=True)
        ws.cell(row=total_row, column=c).fill = TOTAL_FILL

    covered = {rid for c in cases for rid in c["reqs"]}
    gap = [r["id"] for r in reqs.values() if r["id"] not in covered and r["id"] not in waivers]

    parametrized = [c for c in cases if c.get("params")]
    instances = sum(len(case_instances(c)) for c in cases)

    ws.append([])
    ws.append(["需求覆盖", "", "", "", "", "", "", "", ""])
    head = ws.max_row
    ws.cell(row=head, column=1).font = Font(size=10, bold=True, color="1F4E79")
    ws.append(["需求单元总数", len(reqs), "", "", "", "", "", "", ""])
    ws.append(["已被用例覆盖", len(covered), "", "", "", "", "", "", ""])
    ws.append(["已登记豁免", len([r for r in reqs.values() if r["id"] in waivers]), "", "", "", "", "", "", ""])
    ws.append(["未覆盖缺口", len(gap), "", "", "", "", "", "", ""])
    ws.append(["用例条数（编号数）", len(cases), "", "", "", "", "", "", ""])
    ws.append(["其中参数化用例", len(parametrized), "", "", "", "", "", "", ""])
    ws.append(["展开后实际执行条数", instances, "", "", "", "", "", "", ""])

    ws.append([])
    ws.append(["口径", "", "", "", "", "", "", "", ""])
    ws.cell(row=ws.max_row, column=1).font = Font(size=10, bold=True, color="1F4E79")
    for line in [
        "数据源：config/case-catalog.mjs（唯一真源）。编号、标题、需求出处、端层、优先级均由清单派生，"
        "经 scripts/lib/catalog.mjs 展开，本表不二次加工。",
        "版本：%s。端层 %s 与版本号正交，编号前缀即模块（%s）。"
        % (version, "/".join(STATUS_TEXT.values()),
           "、".join(m for m in grouped)),
        "需求出处形如 REQ-311-02 / PUB-01 / EVT-07，对应 docs/requirements/index.json 的机器索引，"
        "由 npm run req:index 从需求文档生成。",
        "「执行状态」列由执行人在真机跑完后填写；脚本不预设结果，空白 = 未执行。",
        "测试步骤/输入数据/预期结果由 scripts/lib/case-steps.mjs 按「端层 + 需求正文 + 参数组」生成，"
        "规则与 spec 同源（node scripts/gen-steps.mjs --id <编号> 可单看一条）；确需人工改写的会在格子里标【人工补充】。",
        "参数化用例：一条用例 = 一个编号 = 一条需求，按数据组展开成 N 个实例（总表 N 行，"
        "标题带 ｜<参数组>，编号不变）。需求覆盖按编号计 1 条，执行条数按实例计，两个口径分别列在上面。",
        "台账见 docs/known-failures-%s.json / docs/known-skips-%s.json。" % (version, version),
    ]:
        ws.append([line, "", "", "", "", "", "", "", ""])
        r = ws.max_row
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=9)
        ws.cell(row=r, column=1).alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        ws.row_dimensions[r].height = 30

    for c, w in enumerate([22, 8, 8, 8, 8, 8, 8, 8, 8], 1):
        ws.column_dimensions[get_column_letter(c)].width = w
    for r in range(2, total_row + 1):
        for c in range(1, 10):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.alignment = Alignment(
                horizontal="left" if c == 1 else "center", vertical="center", wrap_text=True)
    ws.freeze_panes = "A2"


# ---------------------------------------------------------------- 主流程

def output_path(version, out=None):
    if out:
        return out if os.path.isabs(out) else os.path.join(ROOT, out)
    stamp = _dt.date.today().strftime("%Y%m%d")
    return os.path.join(OUT_DIR, "测试用例表-%s-%s.xlsx" % (version, stamp))


def build_one(version, cases, reqs, sections, waivers, recipes=None, out=None):
    wb = Workbook()
    ws1 = wb.active
    ws1.title = "用例总表"
    build_main(ws1, cases, reqs, sections, waivers, recipes)

    ws2 = wb.create_sheet("需求覆盖对照")
    build_coverage(ws2, cases, reqs, waivers)

    ws3 = wb.create_sheet("统计")
    build_stats(ws3, cases, reqs, waivers, version)

    for ws in wb.worksheets:
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0

    path = output_path(version, out)
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    wb.save(path)
    return path


def main(argv=None):
    ap = argparse.ArgumentParser(description="把用例清单导出成测试用例表")
    ap.add_argument("--out", help="输出路径（默认 docs/测试用例表-<版本>-<日期>.xlsx）")
    ap.add_argument("--list", action="store_true", help="只打印条数分布，不生成文件")
    args = ap.parse_args(argv)

    version, cases, reqs, sections, waivers = load_context()
    recipes = load_recipes()
    if not cases:
        raise SystemExit("用例清单是空的：config/case-catalog.mjs")

    grouped = OrderedDict()
    for c in cases:
        grouped.setdefault(c["module"], []).append(c)
    covered = {rid for c in cases for rid in c["reqs"]}
    gap = [r["id"] for r in reqs.values() if r["id"] not in covered and r["id"] not in waivers]

    if args.list:
        print("版本 %s，用例 %d 条，模块 %d 个：" % (version, len(cases), len(grouped)))
        for module, items in grouped.items():
            t = Counter(x["tier"] for x in items)
            print("  %-12s %4d 条  api %d / ui %d / track %d"
                  % (module, len(items), t.get("api", 0), t.get("ui", 0), t.get("track", 0)))
        print("需求单元 %d 条，已覆盖 %d，豁免 %d，缺口 %d"
              % (len(reqs), len(covered),
                 len([r for r in reqs.values() if r["id"] in waivers]), len(gap)))
        if gap:
            print("  缺口：" + "、".join(gap[:20]))
        return 0

    path = build_one(version, cases, reqs, sections, waivers, recipes, args.out)
    print("%-10s %4d 条 / %2d 个模块 -> %s"
          % (version, len(cases), len(grouped), os.path.relpath(path, ROOT)))
    if gap:
        print("注意：%d 条需求单元没有任何用例覆盖：%s" % (len(gap), "、".join(gap[:10])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
