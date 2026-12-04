#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把批次结果回填到测试用例表。

数据源只有一份：`docs/results-<版本>.json`（由 scripts/sync-registry.mjs 写入，
它已经处理了参数化多实例的合并判定）。本脚本不再解析 Playwright 原始报告，
避免两套归并规则各算各的。

只改三列：执行状态 / 执行结果 / 备注；缺陷编号与人工备注保持原样。

用法：
    python scripts/case-table/backfill_xlsx.py
    python scripts/case-table/backfill_xlsx.py --xlsx docs/测试用例表-1.8.1-20261204.xlsx
    python scripts/case-table/backfill_xlsx.py --results docs/results-1.8.1.json --dry-run
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys

from openpyxl import load_workbook
from openpyxl.styles import Font, PatternFill

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DOCS = os.path.join(ROOT, "docs")
RESULT_STYLE = {
    "PASS": ("C6EFCE", "006100"),
    "FAIL": ("FFC7CE", "9C0006"),
    "SKIP": ("FFEB9C", "9C5700"),
    "未执行": ("EDEDED", "595959"),
}
TEXT = {
    "PASS": "PASS",
    "FAIL": "FAIL",
    "SKIP": "SKIP",
    "NOT_RUN": "未执行",
}


def latest_xlsx(version):
    files = sorted(glob.glob(os.path.join(DOCS, "测试用例表-%s-*.xlsx" % version)))
    return files[-1] if files else ""


def load_results(path):
    with open(path, "r", encoding="utf-8") as f:
        doc = json.load(f)
    return doc.get("cases") or {}


def col_index(ws, name):
    for cell in ws[1]:
        if str(cell.value or "").strip() == name:
            return cell.column
    raise SystemExit("表头缺少列：%s" % name)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--xlsx", help="默认取 docs 下同版本最新一份")
    ap.add_argument("--results", help="默认 docs/results-<版本>.json")
    ap.add_argument("--version", default="1.8.1")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)

    xlsx = args.xlsx or latest_xlsx(args.version)
    if not xlsx or not os.path.exists(xlsx):
        raise SystemExit("找不到用例表：%s（先跑 npm run table:build）" % xlsx)
    results_path = args.results or os.path.join(DOCS, "results-%s.json" % args.version)
    if not os.path.exists(results_path):
        raise SystemExit("找不到结果文件：%s（先跑 npm run sync:results 或 qa:run）" % results_path)

    cases = load_results(results_path)
    wb = load_workbook(xlsx)
    ws = wb["用例总表"]
    c_status = col_index(ws, "执行状态")
    c_result = col_index(ws, "执行结果")
    c_note = col_index(ws, "备注")
    c_id = col_index(ws, "用例编号")

    stats = {}
    changed = 0
    missing = 0
    for row in range(2, ws.max_row + 1):
        cid = str(ws.cell(row=row, column=c_id).value or "").strip()
        if not cid or "-" not in cid:
            continue  # 分组行
        rec = cases.get(cid)
        if not rec:
            missing += 1
            continue
        state = TEXT.get(str(rec.get("result") or "").strip(), "未执行")
        run_id = rec.get("runId") or ""
        at = (rec.get("at") or "")[:19].replace("T", " ")
        stats[state] = stats.get(state, 0) + 1

        cell = ws.cell(row=row, column=c_status)
        if cell.value != state:
            cell.value = state
            changed += 1
        cell.fill = PatternFill("solid", fgColor=RESULT_STYLE.get(state, RESULT_STYLE["未执行"])[0])
        cell.font = Font(size=10, bold=True, color=RESULT_STYLE.get(state, RESULT_STYLE["未执行"])[1])

        if run_id:
            ws.cell(row=row, column=c_result).value = "%s %s" % (run_id, at)
        note = str(ws.cell(row=row, column=c_note).value or "").strip()
        tag = "批次 %s" % run_id if run_id else ""
        if tag and tag not in note:
            ws.cell(row=row, column=c_note).value = (note + "\n" + tag).strip()

    print("%s：%d 行，状态变更 %d 行；结果缺失 %d 行"
          % (os.path.relpath(xlsx, ROOT), ws.max_row - 1, changed, missing))
    print("  " + " / ".join("%s %d" % (k, v) for k, v in sorted(stats.items())))
    if args.dry_run:
        print("（--dry-run：未保存）")
        return 0
    wb.save(xlsx)
    print("已写回 %s" % os.path.relpath(xlsx, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
