# -*- coding: utf-8 -*-
"""把 102 条用例导出为机器可读登记表。

数据源仍是 cases_part1.py / cases_part2.py（用例正文与状态的唯一来源），
Excel 由 build_xlsx.py 从同一数据生成；本文件只做 JSON 导出，供追溯检查使用。
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from cases_part1 import CASES_1
from cases_part2 import CASES_2

CASES = CASES_1 + CASES_2
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "docs", "case-registry.json")

FIELDS = [
    "id", "module", "requirement", "purpose", "precondition", "steps",
    "input", "expected", "actual", "priority", "execution", "result", "defect", "note",
]


def main():
    if any(len(c) != 14 for c in CASES):
        raise SystemExit("存在字段数不为 14 的用例")
    rows = [dict(zip(FIELDS, c)) for c in CASES]
    payload = {
        "source": "scripts/case-table/cases_part1.py + cases_part2.py",
        "count": len(rows),
        "cases": rows,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print("saved:", os.path.abspath(OUT), "cases:", len(rows))


if __name__ == "__main__":
    main()
