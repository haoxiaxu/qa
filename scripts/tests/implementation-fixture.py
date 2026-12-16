"""WP5-D Lite 测试夹具：只供单元测试修改「实现核对」Sheet 的人工/AI 字段。

用法：
  python implementation-fixture.py <xlsx> set-decision <caseId> <AUTO|MANUAL|DEFER> [opinion]
  python implementation-fixture.py <xlsx> set-cell <ruleId> <列名> <值>
  python implementation-fixture.py <xlsx> sheets
"""
import sys
from openpyxl import load_workbook

file, action = sys.argv[1], sys.argv[2]
wb = load_workbook(file)
if action == "sheets":
    print(",".join(wb.sheetnames))
    wb.close()
    sys.exit(0)
ws = wb["实现核对"]
keys = [str(c.value or "") for c in ws[1]]


def find_row(case_id=None, rule_id=None):
    for row in ws.iter_rows(min_row=2):
        values = {k: c.value for k, c in zip(keys, row)}
        if case_id and case_id in str(values.get("caseId") or "").split("、"):
            return row
        if rule_id and str(values.get("ruleId") or "") == rule_id:
            return row
    raise SystemExit(f"找不到行：{case_id or rule_id}")


if action == "set-decision":
    case_id, decision = sys.argv[3], sys.argv[4]
    opinion = sys.argv[5] if len(sys.argv) > 5 else ""
    row = find_row(case_id=case_id)
    row[keys.index("人工决定")].value = decision
    row[keys.index("人工意见")].value = opinion
elif action == "set-cell":
    rule_id, column, value = sys.argv[3], sys.argv[4], sys.argv[5]
    row = find_row(rule_id=rule_id)
    row[keys.index(column)].value = value
else:
    raise SystemExit(f"未知动作 {action}")
wb.save(file)
wb.close()
print("ok")