#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按「版本 → 模块」导出测试用例 Excel。

设计目标（替换原来的 cases_part1.py / cases_part2.py 手抄副本）：

  1. **单一数据源**：只读 docs/case-registry.json，不再维护 Python 字面量。
     原实现把 102 条用例逐条抄进两个 .py 文件，登记表有 201 条时表格只有 102 条，
     新增的 99 条（1.8.0 重写版 / 增量用例）从来没进过表，且无人能发现——
     因为「表格条数」和「登记表条数」之间没有任何校验。
  2. **版本从代码推导**：版本归属由 specs/ 里的 describe 标签决定（@170 / @181 /
     @r180ui / @r180api …），与门禁的 required-set.mjs 使用同一套规则，不手工标注。
  3. **每个版本一个文件**：docs/测试用例表-<版本>-<日期>.xlsx。
     文件名里的条数不再是常量，由实际数据决定。
  4. **版本内按模块分组**：同一模块的用例连续排列并带分组标题，
     统计页也按模块汇总。

用法：
    python scripts/case-table/build_xlsx.py            # 导出全部版本
    python scripts/case-table/build_xlsx.py --version 1.8.1
    python scripts/case-table/build_xlsx.py --list     # 只看版本与条数，不生成文件
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import os
import sys
from collections import Counter, OrderedDict

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
REGISTRY = os.path.join(ROOT, "docs", "case-registry.json")
SPECS = os.path.join(ROOT, "specs")
OUT_DIR = os.path.join(ROOT, "docs")

# 版本 → 展示名。新增版本在这里登记一行即可（与 required-set.mjs 的 VERSION_TAG 对齐）。
VERSION_TITLE = OrderedDict([
    ("1.7", "1.7 三页面回归"),
    ("1.8.0-r", "1.8.0 三页面（重写版）"),
    ("1.8.1", "1.8.1 三页面与既有能力"),
])
# 版本标签 → 版本号。值可含多个标签（空格分隔），表示并集。
VERSION_TAG = {
    "1.7": ["@170"],
    "1.8.0-r": ["@r180ui", "@r180api"],
    "1.8.1": ["@181"],
}

HEADERS = [
    "序号", "用例编号", "功能模块", "需求出处", "测试目的", "前置条件",
    "测试步骤", "输入数据", "预期结果", "实际结果", "优先级",
    "执行状态", "执行结果", "缺陷编号", "备注",
]
WIDTHS = [6, 11, 19, 22, 28, 32, 42, 40, 40, 34, 7, 13, 10, 12, 42]

RESULT_STYLE = {
    "PASS": ("C6EFCE", "006100"),
    "FAIL": ("FFC7CE", "9C0006"),
    "SKIP": ("FFEB9C", "9C5700"),
    "挂起": ("FFEB9C", "9C5700"),
    "N/A": ("EDEDED", "595959"),
    "NOT_RUN": ("FFFFFF", "808080"),
}

THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
HEAD_FILL = PatternFill("solid", fgColor="1F4E79")
GROUP_FILL = PatternFill("solid", fgColor="DDEBF7")
TOTAL_FILL = PatternFill("solid", fgColor="DDEBF7")


# ---------------------------------------------------------------- 数据来源

def load_registry():
    if not os.path.exists(REGISTRY):
        raise SystemExit("登记表不存在：%s（先跑 npm run registry:sync）" % REGISTRY)
    with open(REGISTRY, "r", encoding="utf-8") as f:
        data = json.load(f)
    cases = data.get("cases") or []
    if not cases:
        raise SystemExit("登记表没有任何用例：%s" % REGISTRY)
    return data, cases


def _spec_files():
    for dirpath, _dirnames, filenames in os.walk(SPECS):
        for name in filenames:
            if name.endswith(".spec.ts"):
                yield os.path.join(dirpath, name)


def scan_version_tags():
    """照抄 required-set.mjs 的规则：编号归属到它前面最近的 describe 的标签。

    只做文本层判定，够用来确定「这条用例属于哪个版本」。
    返回 {caseId: set(tags)}。
    """
    import re

    desc_re = re.compile(r"test\.describe\(\s*(['\"`])([\s\S]*?)\1")
    test_re = re.compile(r"test(?:\.(?:only|fail|skip|fixme))?\(\s*(['\"`])([\s\S]*?)\1")
    id_re = re.compile(r"^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d{2}[a-z]?)\b")
    tag_re = re.compile(r"@[A-Za-z0-9_]+")
    # 数据驱动用例：编号写在 id: 'CAP-01' 里
    data_id_re = re.compile(r"\bid:\s*(['\"`])([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d{2}[a-z]?)\1")

    result = {}
    for path in _spec_files():
        with open(path, "r", encoding="utf-8") as f:
            src = f.read()

        describes = [(m.start(), tag_re.findall(m.group(2))) for m in desc_re.finditer(src)]

        def tags_at(pos):
            tags = []
            for at, ts in describes:
                if at < pos:
                    tags = ts
            return tags

        for m in test_re.finditer(src):
            title = m.group(2)
            im = id_re.match(title)
            if not im:
                continue
            tags = set(tags_at(m.start())) | set(tag_re.findall(title))
            result.setdefault(im.group(1), set()).update(tags)

        for m in data_id_re.finditer(src):
            # 数据驱动：数组常定义在 describe 之前，没有 describe 时按「该文件唯一 describe」兜底
            tags = tags_at(m.start())
            if not tags and len(describes) == 1:
                tags = describes[0][1]
            result.setdefault(m.group(2), set()).update(tags)

    return result


def assign_versions(cases):
    """给每条用例标注版本；返回 {version: [case, ...]} 与无法归属的编号。"""
    spec_tags = scan_version_tags()
    buckets = OrderedDict((v, []) for v in VERSION_TITLE)
    orphans = []

    for c in cases:
        tags = spec_tags.get(c["id"], set())
        hit = None
        for version, wanted in VERSION_TAG.items():
            if any(t in tags for t in wanted):
                hit = version
                break
        if hit:
            row = dict(c)
            row["_version"] = hit
            buckets.setdefault(hit, []).append(row)
        else:
            orphans.append((c["id"], sorted(tags)))

    return buckets, orphans


# ---------------------------------------------------------------- 排版

def style_header(ws, ncol, height=30):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=1, column=c)
        cell.font = Font(bold=True, color="FFFFFF", size=10.5)
        cell.fill = HEAD_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER
    ws.row_dimensions[1].height = height


def norm_priority(p):
    """优先级字段历史上混用中英文（高/中/低 与 P1/P2），统一成中文档位。"""
    s = str(p or "").strip().upper()
    return {"P0": "高", "P1": "中", "P2": "低", "高": "高", "中": "中", "低": "低"}.get(s, s or "—")


def res_label(r):
    return {
        "PASS": "PASS",
        "FAIL": "FAIL",
        "SKIP": "挂起",
        "N/A": "未执行",
        "NOT_RUN": "未执行",
    }.get(str(r or ""), str(r or "未执行"))


def module_group(module):
    """模块分组名：把「AI助手·接口·指标清单」这类层级名归到第一层，
    这样同一功能域在表里连续，而不是被 20 多个同级名字打散。"""
    s = str(module or "未分类").strip()
    for sep in ("·", "-"):
        if sep in s:
            return s.split(sep)[0].strip()
    return s


def build_main(ws, rows):
    ws.append(HEADERS)

    # 按模块分组，组内保持登记表原序
    groups = OrderedDict()
    for r in rows:
        groups.setdefault(module_group(r.get("module")), []).append(r)

    seq = 0
    for group_name, items in groups.items():
        # 分组标题行
        ws.append(["", "【%s】%d 条" % (group_name, len(items))] + [""] * (len(HEADERS) - 2))
        gr = ws.max_row
        ws.merge_cells(start_row=gr, start_column=1, end_row=gr, end_column=len(HEADERS))
        cell = ws.cell(row=gr, column=1)
        cell.font = Font(size=10.5, bold=True, color="1F4E79")
        cell.fill = GROUP_FILL
        cell.alignment = Alignment(horizontal="left", vertical="center")
        for c in range(1, len(HEADERS) + 1):
            ws.cell(row=gr, column=c).border = BORDER

        for r in items:
            seq += 1
            ws.append([
                seq,
                r.get("id", ""),
                r.get("module", ""),
                r.get("requirement", ""),
                r.get("purpose", ""),
                r.get("precondition", ""),
                r.get("steps", ""),
                r.get("input", ""),
                r.get("expected", ""),
                r.get("actual", ""),
                norm_priority(r.get("priority")),
                r.get("execution", ""),
                res_label(r.get("result")),
                r.get("defect", ""),
                r.get("note", ""),
            ])
            row_i = ws.max_row
            for c in range(1, len(HEADERS) + 1):
                cell = ws.cell(row=row_i, column=c)
                cell.border = BORDER
                cell.font = Font(size=10)
                if c in (1, 2, 11, 12, 13, 14):
                    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                else:
                    cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
            res = ws.cell(row=row_i, column=13).value
            if res in RESULT_STYLE:
                bg, fg = RESULT_STYLE[res]
                cell = ws.cell(row=row_i, column=13)
                cell.fill = PatternFill("solid", fgColor=bg)
                cell.font = Font(size=10, bold=True, color=fg)

    for c, w in enumerate(WIDTHS, 1):
        ws.column_dimensions[get_column_letter(c)].width = w

    style_header(ws, len(HEADERS))
    ws.freeze_panes = "C2"
    ws.auto_filter.ref = "A1:O%d" % ws.max_row
    ws.print_title_rows = "1:1"
    ws.sheet_view.zoomScale = 85


def build_coverage(ws, rows):
    ws.append(["章节", "覆盖条数", "用例编号"])
    style_header(ws, 3, 26)

    groups = OrderedDict()
    for r in rows:
        req = str(r.get("requirement") or "（未标注）").strip()
        groups.setdefault(req, []).append(r["id"])

    for req, ids in groups.items():
        ws.append([req, len(ids), "、".join(ids)])

    ws.append(["合计", len(rows), "—"])
    last = ws.max_row
    for c in range(1, 4):
        ws.cell(row=last, column=c).font = Font(size=10, bold=True)
        ws.cell(row=last, column=c).fill = TOTAL_FILL

    for c, w in enumerate([40, 10, 100], 1):
        ws.column_dimensions[get_column_letter(c)].width = w
    for r in range(2, ws.max_row + 1):
        is_total = ws.cell(row=r, column=1).value == "合计"
        for c in range(1, 4):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = Font(size=10, bold=is_total)
            cell.alignment = Alignment(
                horizontal="center" if c in (1, 2) else "left", vertical="center", wrap_text=True)
    ws.freeze_panes = "A2"


def build_stats(ws, rows, version):
    ws.append(["模块", "PASS", "FAIL", "挂起", "未执行", "合计"])
    style_header(ws, 6, 26)

    groups = OrderedDict()
    for r in rows:
        groups.setdefault(module_group(r.get("module")), []).append(r)

    total = Counter()
    for mod, items in groups.items():
        cnt = Counter(res_label(x.get("result")) for x in items)
        ws.append([mod, cnt.get("PASS", 0), cnt.get("FAIL", 0), cnt.get("挂起", 0),
                   cnt.get("未执行", 0), len(items)])
        total.update(cnt)

    ws.append(["合计", total.get("PASS", 0), total.get("FAIL", 0), total.get("挂起", 0),
               total.get("未执行", 0), len(rows)])
    last = ws.max_row
    for c in range(1, 7):
        ws.cell(row=last, column=c).font = Font(size=10, bold=True)
        ws.cell(row=last, column=c).fill = TOTAL_FILL

    ws.append([])
    prio = Counter(norm_priority(r.get("priority")) for r in rows)
    ws.append(["优先级", "条数", "", "", "", ""])
    for k in ("高", "中", "低"):
        ws.append([k, prio.get(k, 0), "", "", "", ""])

    ws.append([])
    ws.append(["口径", "", "", "", "", ""])
    ws.append([
        "数据源：docs/case-registry.json（唯一真源）；版本归属由 specs 的 describe 标签推导，"
        "与门禁 required-set.mjs 同规则。", "", "", "", "", ""])
    ws.append([
        "本表共 %d 条 = PASS %d / FAIL %d / 挂起 %d / 未执行 %d。"
        % (len(rows), total.get("PASS", 0), total.get("FAIL", 0),
           total.get("挂起", 0), total.get("未执行", 0)), "", "", "", "", ""])
    ws.append([
        "「挂起」= 需求未实现或前置不足，代码里以 test.fixme / test.skip 表达；"
        "「未执行」= 尚未跑过或写操作未授权。两者都不等于通过。", "", "", "", "", ""])
    ws.append([
        "版本 %s 的必测集合与台账见 docs/known-failures-%s.json / known-skips-%s.json。"
        % (version, version, version), "", "", "", "", ""])

    for c, w in enumerate([24, 9, 9, 9, 9, 9], 1):
        ws.column_dimensions[get_column_letter(c)].width = w
    ws.column_dimensions["A"].width = 24
    for r in range(2, ws.max_row + 1):
        for c in range(1, 7):
            cell = ws.cell(row=r, column=c)
            cell.font = Font(size=10, bold=(c == 1 and cell.value in ("合计", "口径", "优先级")))
            cell.alignment = Alignment(
                horizontal="center" if c <= 5 else "left", vertical="center", wrap_text=True)
            cell.border = BORDER
    ws.merge_cells(start_row=last + 2, start_column=1, end_row=last + 2, end_column=6)
    ws.freeze_panes = "A2"


# ---------------------------------------------------------------- 主流程

def output_path(version):
    stamp = _dt.date.today().strftime("%Y%m%d")
    return os.path.join(OUT_DIR, "测试用例表-%s-%s.xlsx" % (version, stamp))


def build_one(version, rows):
    wb = Workbook()
    ws1 = wb.active
    ws1.title = "用例总表"
    build_main(ws1, rows)

    ws2 = wb.create_sheet("需求覆盖对照")
    build_coverage(ws2, rows)

    ws3 = wb.create_sheet("执行统计")
    build_stats(ws3, rows, version)

    for ws in wb.worksheets:
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0

    path = output_path(version)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    wb.save(path)
    return path


def main(argv=None):
    ap = argparse.ArgumentParser(description="按版本导出测试用例表")
    ap.add_argument("--version", help="只导出指定版本（1.7 / 1.8.0-r / 1.8.1）")
    ap.add_argument("--list", action="store_true", help="只列出各版本条数，不生成文件")
    args = ap.parse_args(argv)

    _data, cases = load_registry()
    buckets, orphans = assign_versions(cases)

    if args.list:
        print("登记表共 %d 条，按版本归属：" % len(cases))
        for v, rows in buckets.items():
            mods = len({module_group(r.get("module")) for r in rows})
            print("  %-10s %4d 条  %2d 个模块  %s" % (v, len(rows), mods, VERSION_TITLE.get(v, "")))
        if orphans:
            print("\n未能归属版本的编号 %d 条（spec 里没有版本标签）：" % len(orphans))
            for cid, tags in orphans:
                print("  %-12s tags=%s" % (cid, ",".join(tags) or "(无)"))
        return 0

    versions = [args.version] if args.version else list(buckets.keys())
    unknown = [v for v in versions if v not in buckets]
    if unknown:
        raise SystemExit("未登记的版本：%s（可选：%s）" % (unknown, " / ".join(buckets)))

    total = 0
    for v in versions:
        rows = buckets[v]
        if not rows:
            print("跳过 %s：没有用例" % v)
            continue
        path = build_one(v, rows)
        mods = len({module_group(r.get("module")) for r in rows})
        print("%-10s %4d 条 / %2d 个模块 -> %s" % (v, len(rows), mods, os.path.relpath(path, ROOT)))
        total += len(rows)

    print("\n合计导出 %d 条" % total)
    if orphans:
        print("注意：%d 条用例未能归属版本，未导出：%s"
              % (len(orphans), "、".join(c for c, _ in orphans[:10])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
