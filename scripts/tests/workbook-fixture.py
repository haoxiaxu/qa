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
else:
    rows = [{k: ws.cell(r, c).value for k, c in cols.items()} for r in range(2, ws.max_row + 1)
            if ws.cell(r, cols["用例编号"]).value]
    history = list(wb["执行历史"].values) if "执行历史" in wb.sheetnames else []
    print(json.dumps({"rows": rows, "history": history}, ensure_ascii=False, default=str))
wb.close()
