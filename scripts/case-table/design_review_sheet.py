"""把 AI 独立漏测评审结果追加为审核工作簿的一个工作表。

安全边界：
- 只增删「设计评审」这一张表，不改用例总表、不改审核结论、不触碰已批准的定义；
- 工作簿被 Excel 占用/结构异常时以非零退出，由调用方决定是否阻断；
- 每条缺口都带原文块编号与原文引用，人工可回到需求原文核对。
"""
import argparse
import json
import os
import sys

from openpyxl import load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

SHEET = "设计评审"
HEADERS = ["缺口类型", "严重度", "缺口描述", "原文块", "原文引用", "关联规则", "关联场景", "来源"]
WIDTHS = [22, 10, 60, 12, 60, 24, 24, 16]


def write_sheet(xlsx, review):
    wb = load_workbook(xlsx)
    if SHEET in wb.sheetnames:
        del wb[SHEET]
    ws = wb.create_sheet(SHEET)
    ws.append(HEADERS)
    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="DDEBF7")
    for gap in review.get("gaps", []):
        ws.append([gap.get("type", ""), gap.get("severity", ""), gap.get("description", ""),
                   gap.get("sourceBlockId", ""), gap.get("sourceQuote", ""),
                   "、".join(gap.get("relatedRuleIds", [])), "、".join(gap.get("relatedScenarioIds", [])),
                   "AI 独立评审（Advisory）"])
    for index, width in enumerate(WIDTHS, start=1):
        ws.column_dimensions[ws.cell(1, index).column_letter].width = width
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(wrap_text=True, vertical="top")
    ws.freeze_panes = "A2"
    meta = ws.cell(ws.max_row + 2, 1,
                   "评审编号：%s；提示词版本：%s；模型：%s；未被采纳的引用：%s 条"
                   % (review.get("reviewId", ""), review.get("promptVersion", ""),
                      review.get("model") or "", review.get("rejectedCount", 0)))
    meta.font = Font(italic=True, color="666666")
    wb.save(xlsx)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--xlsx", required=True)
    parser.add_argument("--review", required=True)
    args = parser.parse_args()
    if not os.path.exists(args.xlsx):
        print(json.dumps({"ok": False, "reason": "review.xlsx 不存在"}, ensure_ascii=False))
        return 1
    with open(args.review, encoding="utf-8") as handle:
        review = json.load(handle)
    try:
        write_sheet(args.xlsx, review)
    except PermissionError:
        print(json.dumps({"ok": False, "reason": "review.xlsx 被占用，先关闭 Excel 再重试"}, ensure_ascii=False))
        return 1
    print(json.dumps({"ok": True, "sheet": SHEET, "gaps": len(review.get("gaps", []))}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
