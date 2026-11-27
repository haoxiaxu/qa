# -*- coding: utf-8 -*-
"""校验生成的测试用例表：条数、编号唯一、字段完整、统计自洽"""
import os
import sys
from collections import Counter

import openpyxl

XLSX = r"D:\KEC1.8.2\qa-automation\docs\测试用例表-三页面-102条.xlsx"

def main():
    wb = openpyxl.load_workbook(XLSX)
    ws = wb["用例总表"]
    rows = list(ws.iter_rows(min_row=2, values_only=True))
    ids = [r[1] for r in rows]
    print("sheet:", wb.sheetnames)
    print("用例条数:", len(rows), "/ 102", "OK" if len(rows) == 102 else "FAIL")

    dup = [k for k, v in Counter(ids).items() if v > 1]
    print("编号唯一:", "OK" if not dup else "重复 %s" % dup)

    empty = [(r[1], i) for r in rows for i, v in enumerate(r) if v in (None, "")]
    print("空字段:", "OK" if not empty else empty[:5])

    res = Counter(r[12] for r in rows)
    print("执行结果:", dict(res), "合计", sum(res.values()))

    ws2 = wb["需求覆盖对照"]
    cov = sum(r[2] or 0 for r in ws2.iter_rows(min_row=2, values_only=True) if r[0] and r[0] != "合计")
    print("需求覆盖合计:", cov, "OK" if cov == len(rows) else "FAIL")

    ws3 = wb["执行统计"]
    print("--- 执行统计（前 21 行）---")
    for r in list(ws3.iter_rows(min_row=1, max_row=21, values_only=True)):
        print(" | ".join("" if v is None else str(v) for v in r[:6]))


if __name__ == "__main__":
    main()
