"""Document ingestion and review workbook I/O. No model or network calls."""
import argparse
import json
import os
import re
import zipfile
import xml.etree.ElementTree as ET
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
HEADERS = ["用例编号", "所属模块", "需求出处", "需求摘要", "用例标题", "端层", "优先级", "测试维度",
           "前置条件", "测试步骤", "输入数据", "预期结果", "写操作", "审核结论", "审核意见",
           "执行状态", "执行结果", "缺陷编号", "参数组", "断言定义", "模型定义", "参数数据", "备注"]


def save(wb, target):
    temp = target + ".tmp"
    wb.save(temp)
    wb.close()
    os.replace(temp, target)


def literal(ws, values):
    ws.append(values)
    # Model/source text is untrusted input, including Excel formula prefixes.
    for cell in ws[ws.max_row]:
        if isinstance(cell.value, str):
            cell.data_type = "s"


def style(ws):
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="245A81")
    for row in ws:
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=True)
    for col in ws.columns:
        name = str(col[0].value)
        ws.column_dimensions[col[0].column_letter].width = 52 if name in ("测试步骤", "预期结果", "需求原文", "需求摘要", "审核意见") else 24


def document(source):
    ext = os.path.splitext(source)[1].lower()
    blocks = []
    if ext == ".docx":
        with zipfile.ZipFile(source) as archive:
            root = ET.fromstring(archive.read("word/document.xml"))
        body = root.find("w:body", NS)
        for item in body:
            if item.tag.endswith("}p"):
                text = "".join(x.text or "" for x in item.findall(".//w:t", NS))
                if text.strip():
                    blocks.append({"kind": "paragraph", "text": text.strip()})
            elif item.tag.endswith("}tbl"):
                for row in item.findall("w:tr", NS):
                    cells = ["\n".join("".join(t.text or "" for t in p.findall(".//w:t", NS)) for p in cell.findall(".//w:p", NS)).strip()
                             for cell in row.findall("w:tc", NS)]
                    if not any(cells):
                        continue
                    # 需求描述/补充说明 在一个单元格里用段落存多条需求。整格当一个块会把十几条
                    # 需求压成一条，Planner 只能规划出一个场景。这里按段落拆开，保留标签列。
                    label = cells[0].strip()
                    nested = bool(row.findall(".//w:tbl", NS))
                    if label in ("需求描述", "补充说明") and len(cells) == 2 and "\n" in cells[1] and not nested:
                        for line in (x.strip() for x in cells[1].split("\n")):
                            if line:
                                blocks.append({"kind": "table-row", "text": " | ".join([label, line] + cells[2:]),
                                               "cells": [label, line] + cells[2:]})
                    else:
                        blocks.append({"kind": "table-row", "text": " | ".join(cells), "cells": cells})
    elif ext in (".txt", ".md"):
        for line in open(source, encoding="utf-8-sig"):
            if line.strip():
                blocks.append({"kind": "paragraph", "text": line.strip()})
    else:
        raise ValueError("需求文档目前支持 .docx / .txt / .md")
    if not blocks:
        raise ValueError("需求文档没有可读取的正文或表格")
    section = ""
    for n, block in enumerate(blocks, 1):
        match = re.match(r"^(\d+(?:\.\d+)+)\s+(.{1,100})$", block["text"])
        if match:
            section = match.group(1)
        block.update(id="B%04d" % n, section=section)
    return {"blocks": blocks}


def workbook(payload, target):
    wb = Workbook()
    ws = wb.active
    ws.title = "用例总表"
    ws.append(HEADERS)
    for row in payload["rows"]:
        literal(ws, [row.get(h, "") for h in HEADERS])
    validation = DataValidation(type="list", formula1='"通过,修改,不执行"')
    ws.add_data_validation(validation)
    column = HEADERS.index("审核结论") + 1
    validation.add("%s2:%s%d" % (ws.cell(1, column).column_letter, ws.cell(1, column).column_letter, max(2, ws.max_row)))
    for h in ("断言定义", "模型定义", "参数数据"):
        ws.column_dimensions[ws.cell(1, HEADERS.index(h) + 1).column_letter].hidden = True
    coverage = wb.create_sheet("需求覆盖对照")
    coverage.append(["需求编号", "所属模块", "需求原文", "覆盖用例", "覆盖状态", "审核处理", "原因"])
    for req in payload["requirements"]:
        ids = [r["用例编号"] for r in payload["rows"] if req["id"] in r["需求出处"].split("、")]
        literal(coverage, [req["id"], req["module"], req["text"], "、".join(ids), "已覆盖" if ids else "缺少用例", "", ""])
    notes = wb.create_sheet("范围说明")
    notes.append(["项目", "内容"])
    literal(notes, ["文档版本", payload["version"]])
    literal(notes, ["审核方法", "检查步骤、预期和写操作。全部认可后运行 qa:continue -- --task <任务号> --approved。修改文本或填写修改意见后运行 qa:revise，重新审核。"])
    literal(notes, ["不执行", "用例总表选不执行并填写审核意见；未覆盖需求在需求覆盖对照中填写不测试和原因。保留缺口，不计通过。"])
    for note in payload.get("notes", []):
        literal(notes, ["范围缺口", note])
    for sheet in wb:
        style(sheet)
    save(wb, target)
    return {"file": target, "cases": len(payload["rows"])}


def review(source):
    wb = load_workbook(source, data_only=False)
    def rows(sheet):
        ws = wb[sheet]
        keys = [str(c.value or "") for c in ws[1]]
        return [dict(zip(keys, values)) for values in ws.iter_rows(min_row=2, values_only=True) if any(v is not None for v in values)]
    result = {"rows": rows("用例总表"), "coverage": rows("需求覆盖对照"), "notes": rows("范围说明")}
    wb.close()
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["document", "workbook", "review"])
    parser.add_argument("--source", required=True)
    parser.add_argument("--target")
    args = parser.parse_args()
    if args.action == "document":
        result = document(args.source)
    elif args.action == "review":
        result = review(args.source)
    else:
        result = workbook(json.load(open(args.source, encoding="utf-8")), args.target)
    print(json.dumps(result, ensure_ascii=False))
