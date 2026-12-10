"""Test fixture helper. Operates only on a caller-supplied temporary workbook."""
import json
import sys
from openpyxl import load_workbook

path, action = sys.argv[1:3]
wb = load_workbook(path)
ws = wb["用例总表"]
cols = {str(c.value): c.column for c in ws[1]}
if action == "edit":
    cid, column, value = sys.argv[3:6]
    for row in range(2, ws.max_row + 1):
        if ws.cell(row, cols["用例编号"]).value == cid:
            ws.cell(row, cols[column]).value = value
    wb.save(path)
elif action == "confirm-exclusions":
    # 范围排除对照：按块编号写入人工结论（默认对全部行写同一个结论）。
    decision = sys.argv[3] if len(sys.argv) > 3 else "确认排除"
    block = sys.argv[4] if len(sys.argv) > 4 else ""
    sheet = wb["范围排除对照"]
    keys = {str(c.value): c.column for c in sheet[1]}
    for row in range(2, sheet.max_row + 1):
        if block and sheet.cell(row, keys["原文块编号"]).value != block:
            continue
        sheet.cell(row, keys["人工审核结论"]).value = decision
    wb.save(path)
elif action == "sign-rules":
    # 规则验证对照：按规则编号写入人工结论与意见（默认对全部行写同一个结论）。
    decision = sys.argv[3] if len(sys.argv) > 3 else "通过"
    opinion = sys.argv[4] if len(sys.argv) > 4 else ""
    rule = sys.argv[5] if len(sys.argv) > 5 else ""
    sheet = wb["规则验证对照"]
    keys = {str(c.value): c.column for c in sheet[1]}
    for row in range(2, sheet.max_row + 1):
        if rule and sheet.cell(row, keys["规则编号"]).value != rule:
            continue
        sheet.cell(row, keys["人工审核结论"]).value = decision
        sheet.cell(row, keys["审核意见"]).value = opinion
    wb.save(path)
else:
    rows = [{k: ws.cell(r, c).value for k, c in cols.items()} for r in range(2, ws.max_row + 1)
            if ws.cell(r, cols["用例编号"]).value]
    history = list(wb["执行历史"].values) if "执行历史" in wb.sheetnames else []
    print(json.dumps({"rows": rows, "history": history}, ensure_ascii=False, default=str))
wb.close()
