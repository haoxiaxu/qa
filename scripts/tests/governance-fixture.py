"""第五阶段审核表测试夹具：模拟人工在 Excel 里填写结论。

只改审核列，不动生成列：这样「表被改写」的校验测试才有意义。
"""
import json
import os
import sys

from openpyxl import load_workbook

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "workflow"))
from artifacts import save  # noqa: E402

SHEETS = {
    "change": ("需求变更影响分析", "变更编号", "人工审核结论", "审核意见"),
    "asset": ("测试资产健康度", "资产编号", "人工审核结论", "审核意见"),
    "plan": ("回归测试计划", "计划编号", "人工审核结论", "审核意见"),
}


def sign(file, kind, decisions):
    sheet, key_column, decision_column, opinion_column = SHEETS[kind]
    wb = load_workbook(file)
    ws = wb[sheet]
    header = [str(cell.value or "") for cell in ws[1]]
    key_index = header.index(key_column) + 1
    decision_index = header.index(decision_column) + 1
    opinion_index = header.index(opinion_column) + 1
    seen = set()
    for row in range(2, ws.max_row + 1):
        key = str(ws.cell(row, key_index).value or "").strip()
        if key in decisions:
            ws.cell(row, decision_index).value = decisions[key].get("decision", "")
            ws.cell(row, opinion_index).value = decisions[key].get("opinion", "")
            seen.add(key)
    missing = [key for key in decisions if key not in seen]
    if missing:
        raise SystemExit("审核表里找不到：%s" % "、".join(missing))
    save(wb, file)


def edit(file, kind, key, column, value):
    sheet, key_column, _, _ = SHEETS[kind]
    wb = load_workbook(file)
    ws = wb[sheet]
    header = [str(cell.value or "") for cell in ws[1]]
    key_index = header.index(key_column) + 1
    column_index = header.index(column) + 1
    for row in range(2, ws.max_row + 1):
        if str(ws.cell(row, key_index).value or "").strip() == key:
            ws.cell(row, column_index).value = value
            save(wb, file)
            return
    raise SystemExit("找不到行：%s" % key)


if __name__ == "__main__":
    action = sys.argv[1]
    if action == "sign":
        sign(sys.argv[2], sys.argv[3], json.loads(sys.argv[4]))
    elif action == "edit":
        edit(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6])
    else:
        raise SystemExit("未知动作 %s" % action)
