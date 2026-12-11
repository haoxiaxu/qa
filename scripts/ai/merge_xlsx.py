#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 ai:merge 生成的行情稳地追加到测试用例表。

为什么单独一个脚本：xlsx 只能由 openpyxl 写（JS 侧没有依赖），
而合并规则（编号、行格式、覆盖对照页同步）必须在 Python 里落一次，
否则 JS 拼一份、Python 再拼一份，两套格式必然漂移。

行为：
  1. 复制 source 工作簿到 target（不改原表，除非 target == source）；
  2. 在「用例总表」末尾追加行，按表头名字写单元格，沿用上一行的样式；
  3. 同步「需求覆盖对照」页：覆盖用例追加编号、覆盖条数 +1、状态改「已覆盖」；
  4. target 先写临时文件再 os.replace，避免中途失败留下半张表。

用法：
    python scripts/ai/merge_xlsx.py --source docs/测试用例表-1.8.1-20261207.xlsx \
        --target reports/case-drafts/<批次>/merged.xlsx --rows merge-rows.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from copy import copy

from openpyxl import load_workbook
from openpyxl.styles import Alignment

SHEET = "用例总表"
WRAP_COLS = ("需求摘要", "前置条件", "测试步骤", "输入数据", "预期结果", "断言定义", "备注")


def header_index(ws):
    out = {}
    for cell in ws[1]:
        name = str(cell.value or "").strip()
        if name:
            out[name] = cell.column
    return out


def last_data_row(ws, col_id):
    for r in range(ws.max_row, 0, -1):
        v = str(ws.cell(row=r, column=col_id).value or "").strip()
        if v and v != "用例编号":
            return r
    return 1


def append_rows(ws, idx, rows):
    """按表头写值；样式取最后一条数据行，保证字体/边框与表里一致。"""
    for name in ("模型定义", "测试维度", "参数数据", "执行模式", "写操作"):
        if name not in idx:
            col = ws.max_column + 1
            ws.cell(row=1, column=col).value = name
            ws.column_dimensions[ws.cell(row=1, column=col).column_letter].width = 32
            idx[name] = col
    col_id = idx["用例编号"]
    start = last_data_row(ws, col_id)
    ref = [ws.cell(row=start, column=c) for c in range(1, ws.max_column + 1)]
    seq_col = idx.get("序号")
    seq = 0
    if seq_col:
        for r in range(2, start + 1):
            v = ws.cell(row=r, column=seq_col).value
            if isinstance(v, (int, float)):
                seq = max(seq, int(v))
    written = []
    row = start
    for item in rows:
        row += 1
        if seq_col:
            seq += 1
            ws.cell(row=row, column=seq_col).value = seq
        for name, col in idx.items():
            if name == "序号":
                continue
            val = item.get(name, "")
            cell = ws.cell(row=row, column=col)
            cell.value = val if val != "" else None
            if ref[col - 1].has_style:
                cell._style = copy(ref[col - 1]._style)
            if name in WRAP_COLS:
                cell.alignment = Alignment(wrap_text=True, vertical="top")
            else:
                cell.alignment = Alignment(vertical="top")
        written.append(item.get("用例编号", ""))
    return written


def sync_coverage(wb, rows):
    """同步「需求覆盖对照」：把新增编号挂到对应需求行上，状态改「已覆盖」。"""
    if "需求覆盖对照" not in wb.sheetnames:
        return 0
    ws = wb["需求覆盖对照"]
    idx = header_index(ws)
    c_req = idx.get("需求编号")
    c_ids = idx.get("覆盖用例")
    c_cnt = idx.get("覆盖条数")
    c_state = idx.get("覆盖状态")
    if not (c_req and c_ids and c_cnt and c_state):
        return 0
    by_req = {}
    for item in rows:
        for rid in str(item.get("需求出处") or "").split("、"):
            rid = rid.strip()
            if rid:
                by_req.setdefault(rid, []).append(item.get("用例编号"))
    changed = 0
    for r in range(2, ws.max_row + 1):
        rid = str(ws.cell(row=r, column=c_req).value or "").strip()
        if rid not in by_req:
            continue
        cur = str(ws.cell(row=r, column=c_ids).value or "").strip()
        ids = [] if cur in ("", "—", "-") else [x for x in cur.replace("，", "、").split("、") if x.strip()]
        for cid in by_req[rid]:
            if cid and cid not in ids:
                ids.append(cid)
        ws.cell(row=r, column=c_ids).value = "、".join(ids)
        ws.cell(row=r, column=c_cnt).value = len(ids)
        ws.cell(row=r, column=c_state).value = "已覆盖"
        changed += 1
    return changed


def main(argv=None):
    ap = argparse.ArgumentParser(description="把草稿行合并进测试用例表")
    ap.add_argument("--source", required=True, help="原表 xlsx")
    ap.add_argument("--target", required=True, help="目标 xlsx（可与 source 相同）")
    ap.add_argument("--rows", required=True, help="merge-rows.json")
    args = ap.parse_args(argv)

    if not os.path.exists(args.source):
        raise SystemExit("找不到原表：%s" % args.source)
    with open(args.rows, "r", encoding="utf-8") as f:
        rows = json.load(f)
    if not rows:
        print("没有需要写入的行。")
        return 0

    wb = load_workbook(args.source)
    if SHEET not in wb.sheetnames:
        raise SystemExit("工作表「%s」不存在：%s" % (SHEET, args.source))
    ws = wb[SHEET]
    idx = header_index(ws)
    if "用例编号" not in idx:
        raise SystemExit("缺少列：用例编号")

    written = append_rows(ws, idx, rows)
    synced = sync_coverage(wb, rows)

    os.makedirs(os.path.dirname(os.path.abspath(args.target)) or ".", exist_ok=True)
    tmp = args.target + ".tmp"
    wb.save(tmp)
    os.replace(tmp, args.target)

    print("  已追加 %d 行：%s" % (len(written), "、".join(written[:8]) + ("…" if len(written) > 8 else "")))
    if synced:
        print("  需求覆盖对照同步 %d 条需求" % synced)
    print("  写入：%s" % os.path.relpath(args.target))
    return 0


if __name__ == "__main__":
    sys.exit(main())
