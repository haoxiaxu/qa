#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把批次结果回填到测试用例表。

数据源只有一份：`docs/results-<版本>.json`（由 scripts/sync-registry.mjs 写入，
它已经处理了参数化多实例的合并判定）。本脚本不再解析 Playwright 原始报告，
避免两套归并规则各算各的。

回写口径（2026-12-07 加固）：
  - 状态三列照旧：执行状态 / 执行结果 / 备注；
  - 新增四列旁证：执行批次 / 耗时(ms) / 证据 / 错误指纹 —— 评审不用再去 reports/runs 里翻；
  - 「执行历史」页按 `(批次, 用例编号)` 追加，**不改写历史结论**，同一批次重跑只补不重；
  - 先写临时文件再 os.replace，避免评审开着 Excel 时把表写坏。

为什么不再往「备注」里追「批次 xxx」：备注是人工写的，机器追加会让它无限增长，
也分不清哪句是人写的。批次信息改由独立列与历史页承载。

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
import hashlib
from contextlib import contextmanager
from copy import copy
from datetime import datetime

from openpyxl import load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DOCS = os.path.join(ROOT, "docs")

def definition_hash(path):
    from read_xlsx import read
    doc = read(path)
    if doc["problems"]:
        raise ValueError("；".join(doc["problems"]))
    fields = ["id", "title", "module", "reqs", "tier", "prio", "param", "assert", "preconditions", "steps", "inputs", "expected", "model", "dimension", "paramData"]
    rows = []
    for row in doc["cases"]:
        out = {k: row.get(k, "") for k in fields}
        for k in ("model", "paramData"):
            if out[k]:
                out[k] = json.loads(out[k])
        rows.append(out)
    rows.sort(key=lambda r: r["id"] + "|" + r["param"])
    data = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode("utf-8")).hexdigest()

@contextmanager
def table_lock(path):
    lock = path + ".qa.lock"
    fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    try:
        os.write(fd, str(os.getpid()).encode("ascii"))
        yield
    finally:
        os.close(fd)
        os.unlink(lock)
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

EXTRA_COLUMNS = [
    ("执行批次", 16),
    ("耗时(ms)", 10),
    ("证据", 46),
    ("错误指纹", 40),
]
HISTORY = "执行历史"
HISTORY_HEADERS = ["批次", "用例编号", "结果", "耗时(ms)", "证据", "错误指纹", "记录时间"]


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


def ensure_columns(ws):
    """补齐旁证列；表头样式沿用最后一列，宽度按内容给。"""
    existing = {str(c.value or "").strip(): c.column for c in ws[1]}
    last = ws.max_column
    ref = ws.cell(row=1, column=last)
    for name, width in EXTRA_COLUMNS:
        if name in existing:
            continue
        last += 1
        cell = ws.cell(row=1, column=last)
        cell.value = name
        if ref.has_style:
            cell._style = copy(ref._style)
        ws.column_dimensions[cell.column_letter].width = width
        existing[name] = last
    return existing


def ensure_history(wb):
    if HISTORY in wb.sheetnames:
        ws = wb[HISTORY]
    else:
        ws = wb.create_sheet(HISTORY)
        ws.append(HISTORY_HEADERS)
        for c in range(1, len(HISTORY_HEADERS) + 1):
            cell = ws.cell(row=1, column=c)
            cell.font = Font(size=10, bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="2F5597")
            cell.alignment = Alignment(horizontal="center", vertical="center")
        widths = [16, 14, 10, 10, 40, 36, 20]
        for i, w in enumerate(widths, start=1):
            ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = w
        ws.freeze_panes = "A2"
    seen = set()
    for row in ws.iter_rows(min_row=2, values_only=True):
        if row and row[0] and row[1]:
            seen.add((str(row[0]), str(row[1])))
    return ws, seen


def save_atomic(wb, path):
    tmp = path + ".%s.tmp" % os.getpid()
    try:
        wb.save(tmp)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--xlsx", help="默认取 docs 下同版本最新一份")
    ap.add_argument("--results", help="默认 docs/results-<版本>.json")
    ap.add_argument("--version", default="1.8.1")
    ap.add_argument("--run", help="只回填该批次结果")
    ap.add_argument("--expected-definition")
    ap.add_argument("--snapshot")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--reset-missing", action="store_true",
                    help="本次结果里没有的用例标为「未执行」并清空批次列（默认保留上次结果）")
    args = ap.parse_args(argv)

    xlsx = args.xlsx or latest_xlsx(args.version)
    if not xlsx or not os.path.exists(xlsx):
        raise SystemExit("找不到用例表：%s（先跑 npm run table:build）" % xlsx)
    results_path = args.results or os.path.join(DOCS, "results-%s.json" % args.version)
    if not os.path.exists(results_path):
        raise SystemExit("找不到结果文件：%s（先跑 npm run sync:results 或 qa:run）" % results_path)

    cases = load_results(results_path)
    if args.run:
        cases = {k: v for k, v in cases.items() if v.get("runId") == args.run}
        if not cases:
            raise SystemExit("没有该批次的结果，拒绝空回填：%s" % args.run)
    if args.expected_definition:
        if not args.snapshot or definition_hash(args.snapshot) != args.expected_definition or definition_hash(xlsx) != args.expected_definition:
            raise SystemExit("原表或快照的用例定义已变化，拒绝回写")
    if args.dry_run:
        return apply_results(args, xlsx, cases)
    with table_lock(xlsx):
        return apply_results(args, xlsx, cases)


def apply_results(args, xlsx, cases):
    if args.expected_definition and definition_hash(xlsx) != args.expected_definition:
        raise SystemExit("加锁后检测到原表定义变化，拒绝覆盖")
    wb = load_workbook(xlsx)
    ws = wb["用例总表"]
    cols = ensure_columns(ws)
    c_status = col_index(ws, "执行状态")
    c_result = col_index(ws, "执行结果")
    c_id = col_index(ws, "用例编号")
    c_batch = cols["执行批次"]
    c_cost = cols["耗时(ms)"]
    c_evidence = cols["证据"]
    c_error = cols["错误指纹"]

    hist, hist_seen = ensure_history(wb)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    stats = {}
    changed = 0
    missing = 0
    appended = 0
    for row in range(2, ws.max_row + 1):
        cid = str(ws.cell(row=row, column=c_id).value or "").strip()
        if not cid or "-" not in cid:
            continue  # 分组行
        rec = cases.get(cid)
        if not rec:
            missing += 1
            if args.reset_missing:
                cell = ws.cell(row=row, column=c_status)
                if cell.value != "未执行":
                    cell.value = "未执行"
                    cell.fill = PatternFill("solid", fgColor=RESULT_STYLE["未执行"][0])
                    cell.font = Font(size=10, bold=True, color=RESULT_STYLE["未执行"][1])
                    changed += 1
                for c in (c_result, c_batch, c_cost, c_evidence, c_error):
                    ws.cell(row=row, column=c).value = None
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
        ws.cell(row=row, column=c_batch).value = run_id or None
        duration = rec.get("durationMs")
        ws.cell(row=row, column=c_cost).value = int(duration) if duration else None
        evidence = rec.get("evidence") or []
        ws.cell(row=row, column=c_evidence).value = "；".join(evidence) if evidence else None
        ws.cell(row=row, column=c_error).value = rec.get("error") or None
        for c in (c_evidence, c_error):
            ws.cell(row=row, column=c).alignment = Alignment(wrap_text=True, vertical="top")

        # 历史页：同一批次只记一次，重跑回填不会把历史写重
        if run_id and (run_id, cid) not in hist_seen:
            hist.append([
                run_id, cid, state,
                int(duration) if duration else None,
                "；".join(evidence) if evidence else None,
                rec.get("error") or None,
                at or now,
            ])
            hist_seen.add((run_id, cid))
            appended += 1

    print("%s：%d 行，状态变更 %d 行；结果缺失 %d 行；历史新增 %d 行"
          % (os.path.relpath(xlsx, ROOT), ws.max_row - 1, changed, missing, appended))
    print("  " + " / ".join("%s %d" % (k, v) for k, v in sorted(stats.items())))
    if args.dry_run:
        print("（--dry-run：未保存）")
        return 0
    if args.expected_definition and definition_hash(xlsx) != args.expected_definition:
        raise SystemExit("保存前检测到原表定义变化，拒绝覆盖")
    save_atomic(wb, xlsx)
    wb.close()
    print("已写回 %s" % os.path.relpath(xlsx, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
