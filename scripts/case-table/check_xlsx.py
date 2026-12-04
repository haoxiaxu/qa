#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""校验导出的测试用例表与用例清单一致。

为什么要有这一步：表格是发给评审和执行的产物，一旦它和清单不是同一份数据，
就会出现「表里有、代码里没有」或「新加的用例根本没进表」。历史上正是因为
两处各维护一份（Python 字面量 vs 登记表 201 条），99 条新用例从没进过表且无人发现。

校验内容：
  1. 表格条数 == 清单条数；
  2. 表格里的编号集合 == 清单的编号集合（不漏、不多、不重）；
  3. 「需求覆盖对照」页的覆盖状态没有「缺口」；
  4. 表格的编号顺序与清单一致（顺序变了说明两边分组规则已经漂移）。

用法：
    python scripts/case-table/check_xlsx.py
    python scripts/case-table/check_xlsx.py --file docs/测试用例表-1.8.1-20261204.xlsx
退出码：0 = 通过；1 = 不一致（附差异明细）
"""
from __future__ import annotations

import argparse
import glob
import os
import sys
from collections import Counter

import openpyxl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_xlsx as b  # noqa: E402  （复用同一套数据读取，避免两处规则漂移）


def latest_table(version):
    """同一版本有多个日期的表时，取最新一份。"""
    pattern = os.path.join(b.OUT_DIR, "测试用例表-%s-*.xlsx" % version)
    files = sorted(glob.glob(pattern))
    return files[-1] if files else ""


def read_ids(path):
    """从「用例总表」读出所有编号（按行，参数化用例会出现多次）。

    分组标题行没有编号，自然被跳过。
    """
    wb = openpyxl.load_workbook(path, read_only=True)
    try:
        ws = wb["用例总表"]
        ids = []
        for row in ws.iter_rows(min_row=2, values_only=True):
            if not row or len(row) < 2:
                continue
            cid = row[1]
            if isinstance(cid, str) and cid.strip() and cid.strip() != "用例编号":
                ids.append(cid.strip())
        return ids
    finally:
        wb.close()


def expected_rows(cases):
    """清单 → 表里应有的编号序列。

    参数化用例一条编号展开成 N 行，所以这里必须按实例展开再比：
    直接拿编号去重比对，会让「实例数写错」这件事从表里看不出来。
    """
    out = []
    for c in cases:
        for _ in b.case_instances(c):
            out.append(c["id"])
    return out


def read_gaps(path):
    """从「需求覆盖对照」页读出被判为「缺口」的需求编号。"""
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
    ap = argparse.ArgumentParser(description="校验用例表与用例清单一致")
    ap.add_argument("--file", help="指定要校验的 xlsx（默认取最新一份）")
    args = ap.parse_args(argv)

    version, cases, reqs, sections, waivers = b.load_context()
    if not cases:
        raise SystemExit("用例清单是空的：config/case-catalog.mjs")

    path = args.file or latest_table(version)
    if not path or not os.path.exists(path):
        raise SystemExit("找不到用例表：测试用例表-%s-*.xlsx（先跑 build_xlsx.py）" % version)

    expected = expected_rows(cases)
    distinct = [c["id"] for c in cases]
    got = read_ids(path)

    problems = []

    # 一个编号允许多行（参数化实例），但不允许某一行的实例数超过清单声明
    declared = Counter()
    for c in cases:
        declared[c["id"]] = len(b.case_instances(c))
    over = [(i, n, declared.get(i, 0)) for i, n in Counter(got).items() if n > declared.get(i, 0)]
    if over:
        problems.append("表内实例数超过清单声明：%s"
                        % "、".join("%s 表 %d / 清单 %d" % (i, n, d) for i, n, d in over))
    short = [(i, declared[i], n) for i, n in Counter(got).items() if i in declared and n < declared[i]]
    if short:
        problems.append("表内实例数少于清单声明：%s"
                        % "、".join("%s 表 %d / 清单 %d" % (i, n, d) for i, d, n in short))

    missing = sorted(set(distinct) - set(got))
    extra = sorted(set(got) - set(distinct))
    if missing:
        problems.append("清单有、表格漏了 %d 条：%s" % (len(missing), "、".join(missing)))
    if extra:
        problems.append("表格有、清单没有 %d 条：%s" % (len(extra), "、".join(extra)))

    if not missing and not extra and got != expected:
        # 集合一致但顺序不同：说明两边的分组/排序规则已经漂移，评审时对不上号
        first = next(i for i, (a, b_) in enumerate(zip(got, expected)) if a != b_)
        problems.append("编号顺序与清单不一致（第 %d 行：表=%s，清单=%s）"
                        % (first + 1, got[first], expected[first]))

    gaps = read_gaps(path)
    if gaps is None:
        problems.append("缺少「需求覆盖对照」工作表")
    elif gaps:
        problems.append("需求覆盖存在缺口 %d 条：%s（要么补用例，要么在 docs/requirement-waivers.json 登记豁免）"
                        % (len(gaps), "、".join(gaps[:15])))

    print("  版本 %s｜表格 %d 行（%d 个编号）/ 清单 %d 条编号·%d 行｜需求单元 %d 条（豁免 %d）"
          % (version, len(got), len(set(got)), len(distinct), len(expected),
             len(reqs), len([r for r in reqs if r in waivers])))
    print("  文件：%s" % os.path.relpath(path, b.ROOT))

    if problems:
        print("\n✗ 用例表校验未通过：")
        for p in problems:
            print("  " + p)
        return 1

    print("\n✓ 用例表与清单一致（%d 个编号 / %d 行）" % (len(set(got)), len(got)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
