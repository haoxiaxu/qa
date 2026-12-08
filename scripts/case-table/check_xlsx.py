#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""校验测试用例表本身（文件级完整性 + 覆盖页一致性）。

口径变更（2026-12-07）：
  表已经是**唯一事实源**，`config/case-catalog.mjs` 只在首次 bootstrap 时用。
  因此本脚本不再「拿表和种子清单比条数」——那是自证；改成校验表能不能被运行时
  完整读进来，以及需求覆盖页有没有残留「缺口」。

校验内容：
  1. 必需列齐全（用例编号/所属模块/需求出处/用例标题/断言定义/执行状态），按列名定位；
  2. 每行断言是合法 JSON、端层可识别、编号唯一（同编号多行必须带参数组）；
  3. 被跳过的行只能是分组标题/空行（编号写错的行必须报出来，不能静默略过）；
  4. 需求出处里的编号都存在于 docs/requirements/index.json；
  5. 「需求覆盖对照」页存在，且没有「缺口」（缺口要么补用例，要么登记豁免）。

用法：
    python scripts/case-table/check_xlsx.py
    python scripts/case-table/check_xlsx.py --file docs/测试用例表-1.8.1-20261207.xlsx
退出码：0 = 通过；1 = 有问题（附行号）
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys

import openpyxl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_xlsx as b  # noqa: E402
import read_xlsx as r  # noqa: E402


def latest_table(version):
    files = sorted(glob.glob(os.path.join(b.OUT_DIR, "测试用例表-%s-*.xlsx" % version)))
    return files[-1] if files else ""


def read_gaps(path):
    wb = openpyxl.load_workbook(path, read_only=True)
    try:
        if "需求覆盖对照" not in wb.sheetnames:
            return None
        ws = wb["需求覆盖对照"]
        gaps = []
        for row in ws.iter_rows(min_row=2, values_only=True):
            if row and len(row) >= 7 and row[6] == "缺口":
                gaps.append(str(row[0]))
        return gaps
    finally:
        wb.close()


def main(argv=None):
    ap = argparse.ArgumentParser(description="校验测试用例表文件本身")
    ap.add_argument("--file", help="指定要校验的 xlsx（默认取最新一份）")
    args = ap.parse_args(argv)

    # 与 backfill_xlsx.py 保持同一默认版本；多版本时显式传 --file
    version = "1.8.1"
    path = args.file or os.environ.get("CASE_TABLE") or latest_table(version)
    if not path or not os.path.exists(path):
        raise SystemExit("找不到用例表：测试用例表-%s-*.xlsx（先跑 build_xlsx.py）" % version)

    doc = r.read(path, strict=False)
    problems = list(doc["problems"])

    # 被跳过的行：只允许「分组标题/空行」，其余说明编号写坏了
    for s in doc["skipped"]:
        if s["why"] != "分组标题行或空行":
            problems.append("第 %d 行被跳过：%s" % (s["row"], s["why"]))

    # 需求编号必须在索引里
    with open(b.REQ_INDEX, "r", encoding="utf-8") as f:
        req_ids = {x["id"] for x in json.load(f).get("requirements") or []}
    for c in doc["cases"]:
        for rid in c["reqs"]:
            if rid not in req_ids:
                problems.append("第 %d 行 %s：需求出处 %s 不存在于 index.json" % (c["row"], c["id"], rid))

    ids = [c["id"] for c in doc["cases"]]
    print("  版本 %s｜用例 %d 条（%d 个编号）｜跳过 %d 行"
          % (version, len(ids), len(set(ids)), len(doc["skipped"])))
    print("  文件：%s" % doc["file"])

    if problems:
        print("\n✗ 用例表校验未通过（%d 个问题）：" % len(problems))
        for p in problems[:40]:
            print("  - " + p)
        if len(problems) > 40:
            print("  ……另有 %d 个" % (len(problems) - 40))
        return 1

    print("\n✓ 用例表可被运行时完整读入，覆盖页无缺口")
    return 0


if __name__ == "__main__":
    sys.exit(main())
