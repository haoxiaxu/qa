#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""校验导出的测试用例表与登记表一致。

原来的 check_xlsx.py 只看「表内条数与文件名字符串是否相符」，
而文件名是写死的 102，所以它永远发现不了真正的漂移：
登记表涨到 201 条、表格仍是 102 条时，这个检查照样通过。

现在改成**对着数据源校验**：
  1. 每个版本的 xlsx 条数 == 该版本在登记表里的条数；
  2. 表格里的编号集合 == 登记表里该版本的编号集合（不漏、不多、不重）；
  3. 表格内编号唯一；
  4. 三个版本合计 == 登记表总条数（防止有用例既没进任何表也没被发现）。

用法：
    python scripts/case-table/check_xlsx.py
    python scripts/case-table/check_xlsx.py --version 1.8.1
退出码：0 = 通过；1 = 不一致（附差异明细）
"""
from __future__ import annotations

import argparse
import glob
import os
import sys

import openpyxl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_xlsx as b  # noqa: E402  （复用同一套版本归属逻辑，避免两处规则漂移）


def latest_table(version):
    """同一版本有多个日期的表时，取最新一份。"""
    pattern = os.path.join(b.OUT_DIR, "测试用例表-%s-*.xlsx" % version)
    files = sorted(glob.glob(pattern))
    return files[-1] if files else ""


def read_ids(path):
    """从「用例总表」读出所有编号。分组标题行没有编号，自然被跳过。"""
    wb = openpyxl.load_workbook(path, read_only=True)
    ws = wb["用例总表"]
    ids = []
    for row in ws.iter_rows(min_row=2, values_only=True):
        if not row or len(row) < 2:
            continue
        cid = row[1]
        if isinstance(cid, str) and cid.strip() and cid.strip() != "用例编号":
            ids.append(cid.strip())
    wb.close()
    return ids


def main(argv=None):
    ap = argparse.ArgumentParser(description="校验用例表与登记表一致")
    ap.add_argument("--version", help="只校验指定版本")
    args = ap.parse_args(argv)

    _data, cases = b.load_registry()
    buckets, orphans = b.assign_versions(cases)
    versions = [args.version] if args.version else [v for v in buckets if buckets[v]]

    problems = []
    total_rows = 0
    seen_all = set()

    for v in versions:
        expected = {r["id"] for r in buckets[v]}
        path = latest_table(v)
        if not path:
            problems.append("[%s] 找不到用例表：测试用例表-%s-*.xlsx（先跑 build_xlsx.py）" % (v, v))
            continue

        got = read_ids(path)
        total_rows += len(got)
        seen_all.update(got)

        dup = [i for i, n in __import__("collections").Counter(got).items() if n > 1]
        if dup:
            problems.append("[%s] 表内编号重复：%s" % (v, "、".join(dup)))

        missing = sorted(expected - set(got))
        extra = sorted(set(got) - expected)
        if missing:
            problems.append("[%s] 登记表有、表格漏了 %d 条：%s" % (v, len(missing), "、".join(missing)))
        if extra:
            problems.append("[%s] 表格有、登记表没有 %d 条：%s" % (v, len(extra), "、".join(extra)))

        print("  %-10s 表格 %d 条 / 登记表 %d 条  %s"
              % (v, len(got), len(expected), "一致" if not missing and not extra else "不一致"))

    all_ids = {c["id"] for c in cases}
    never = sorted(all_ids - seen_all)
    if never and not args.version:
        problems.append("这些编号在登记表里，但没进任何版本的表格：%s" % "、".join(never))

    if orphans and not args.version:
        problems.append("无法归属版本、因而无法进表的编号 %d 条：%s"
                        % (len(orphans), "、".join(c for c, _ in orphans[:15])))

    if problems:
        print("\n✗ 用例表校验未通过：")
        for p in problems:
            print("  " + p)
        return 1

    print("\n✓ 用例表与登记表一致（合计 %d 条）" % total_rows)
    return 0


if __name__ == "__main__":
    sys.exit(main())
