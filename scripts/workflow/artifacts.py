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
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
HEADERS = ["用例编号", "所属模块", "需求出处", "需求摘要", "用例标题", "端层", "优先级", "测试维度",
           "前置条件", "测试步骤", "输入数据", "预期结果", "验证方式", "写操作", "业务角色", "数据范围",
           "角色配置状态", "审核结论", "审核意见",
           "执行状态", "执行结果", "缺陷编号", "参数组", "断言定义", "模型定义", "参数数据", "备注", "执行模式"]
# 「弹窗如上」「如图」这类规则，图里的默认值/选项/提示语才是验收依据；
# 解析不到图片时必须显式标注待补充，不能让模型按常识补全。
FIGURE_WORDS = re.compile(r"(如图|如下图|如上图|见图|图示|截图|弹窗如上)")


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
        ws.column_dimensions[col[0].column_letter].width = 52 if name in (
            "测试步骤", "预期结果", "验证方式", "需求原文", "需求摘要", "审核意见",
            "原文引用", "条件", "预期结果", "所需能力", "原因", "备注",
            "原文内容", "业务条件", "排除原因", "能力缺口原因",
            "需求内容", "发现的问题", "已实现范围", "未实现范围", "证据", "需求外行为", "AI建议", "人工意见") else 24


def image_rids(node):
    """收集节点引用的图片关系 id（DrawingML blip 与 VML imagedata 两种写法）。"""
    rids = []
    for el in node.iter():
        if el.tag.endswith("}blip"):
            rid = el.get("{%s}embed" % REL_NS)
            if rid:
                rids.append(rid)
        elif el.tag.endswith("}imagedata"):
            rid = el.get("{%s}id" % REL_NS)
            if rid:
                rids.append(rid)
    return list(dict.fromkeys(rids))


def attach_images(block, node, rels):
    """把节点里的图片挂到所属原文块；提到图示却没有图片的块显式标 unresolved。

    同时写图片解析状态：导出文件 ≠ 已理解内容。没有 OCR/视觉解析证据时
    `imageAnalyzed` 保持 False，规则阶段据此禁止 confirmed。
    """
    rids = image_rids(node)
    if rids:
        refs = []
        for rid in rids:
            target = rels.get(rid, "")
            refs.append({"relationId": rid, "target": target, "name": os.path.basename(target),
                         "analyzed": False, "analysisMethod": "none"})
        block["imageRefs"] = refs
        block["imageAnalyzed"] = False
    elif FIGURE_WORDS.search(block.get("text", "")):
        block["unresolvedImageRef"] = True


def document(source, outdir=None):
    ext = os.path.splitext(source)[1].lower()
    blocks = []
    if ext == ".docx":
        with zipfile.ZipFile(source) as archive:
            # 图片关系表：正文里的 r:embed 只有通过它才能落到 word/media/*。
            rels = {}
            try:
                rel_root = ET.fromstring(archive.read("word/_rels/document.xml.rels"))
                for rel in rel_root:
                    target = rel.get("Target") or ""
                    if not target or rel.get("TargetMode") == "External":
                        continue
                    rels[rel.get("Id")] = target
            except KeyError:
                rels = {}
            root = ET.fromstring(archive.read("word/document.xml"))
            body = root.find("w:body", NS)
            for item in body:
                if item.tag.endswith("}p"):
                    text = "".join(x.text or "" for x in item.findall(".//w:t", NS))
                    if text.strip():
                        block = {"kind": "paragraph", "text": text.strip()}
                        attach_images(block, item, rels)
                        blocks.append(block)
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
                                    block = {"kind": "table-row", "text": " | ".join([label, line] + cells[2:]),
                                             "cells": [label, line] + cells[2:]}
                                    attach_images(block, row, rels)
                                    blocks.append(block)
                        else:
                            block = {"kind": "table-row", "text": " | ".join(cells), "cells": cells}
                            attach_images(block, row, rels)
                            blocks.append(block)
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

    # 图片导出放在 id 分配之后：规则/场景要按 blockId 关联图片，不能只留一个无名文件。
    images, unresolved = [], []
    if outdir and ext == ".docx":
        os.makedirs(outdir, exist_ok=True)
        with zipfile.ZipFile(source) as archive:
            for block in blocks:
                for ref in block.get("imageRefs", []):
                    target = ref.get("target") or ""
                    part = target.lstrip("/")
                    if not part.startswith("word/"):
                        part = "word/" + part
                    try:
                        data = archive.read(part)
                    except KeyError:
                        ref["unresolved"] = True
                        unresolved.append({"blockId": block["id"], "relationId": ref["relationId"],
                                           "reason": "关系指向的图片部件不存在"})
                        continue
                    name = os.path.basename(part)
                    dest = os.path.join(outdir, name)
                    with open(dest, "wb") as handle:
                        handle.write(data)
                    ref["exported"] = dest
                    images.append({"name": name, "path": dest, "blockId": block["id"],
                                   "relationId": ref["relationId"]})
    for block in blocks:
        if block.get("unresolvedImageRef"):
            unresolved.append({"blockId": block["id"],
                               "reason": "正文提到图示但该块没有内嵌图片，需补充截图或明确规则"})
    return {"blocks": blocks, "images": images, "unresolvedImages": unresolved}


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
    # 范围排除：每条被排除的原文都必须由人明确确认。留空 = 未确认，正式执行会被阻止。
    exclusions = payload.get("exclusions") or []
    if exclusions:
        ex_sheet = wb.create_sheet("范围排除对照")
        ex_sheet.append(["原文块编号", "原文内容", "AI判断结果", "排除原因", "人工审核结论", "审核意见"])
        for item in exclusions:
            literal(ex_sheet, [item.get("blockId", ""), item.get("text", ""), item.get("decision") or "排除",
                               item.get("reason", ""), "", ""])
        ex_validation = DataValidation(type="list", formula1='"确认排除,纳入需求,待确认"')
        ex_sheet.add_data_validation(ex_validation)
        ex_validation.add("E2:E%d" % max(2, ex_sheet.max_row))
    notes = wb.create_sheet("范围说明")
    notes.append(["项目", "内容"])
    literal(notes, ["文档版本", payload["version"]])
    literal(notes, ["审核方法", "检查步骤、预期和写操作。全部认可后运行 qa:continue -- --task <任务号> --approved。修改文本或填写修改意见后运行 qa:revise，重新审核。"])
    literal(notes, ["不执行", "用例总表选不执行并填写审核意见；未覆盖需求在需求覆盖对照中填写不测试和原因。保留缺口，不计通过。"])
    for note in payload.get("notes", []):
        literal(notes, ["范围缺口", note])
    # 业务角色（U3）：审核阶段就要回答「这条权限用例到底用谁执行」，不能等执行时才暴露。
    role_review = payload.get("roleReview") or []
    if role_review:
        role_sheet = wb.create_sheet("业务角色对照")
        role_sheet.append(["用例编号", "所需角色", "角色名称", "认证身份", "数据范围",
                           "对应环境账号", "登录态环境键", "用户信息环境键", "配置状态", "原因"])
        for item in role_review:
            reasons = "；".join(item.get("reasons") or [])
            status = item.get("status") or ""
            literal(role_sheet, [item.get("caseId", ""), item.get("requiredRole", ""), item.get("label", ""),
                                 item.get("roleIdentity", ""), item.get("dataScope", ""),
                                 item.get("tokenEnv", ""), item.get("storageEnv", ""), item.get("userInfoEnv", ""),
                                 status, reasons])
        role_sheet.column_dimensions["J"].width = 60
    # AI 独立漏测评审（U2）：缺口必须带原文块与原文引用，审核人可直接回原文核对。
    design_review = payload.get("designReview") or {}
    if design_review.get("gaps"):
        dr_sheet = wb.create_sheet("设计评审")
        dr_sheet.append(["缺口类型", "严重度", "缺口描述", "原文块", "原文引用", "关联规则", "关联场景", "来源"])
        for gap in design_review.get("gaps") or []:
            literal(dr_sheet, [gap.get("type", ""), gap.get("severity", ""), gap.get("description", ""),
                               gap.get("sourceBlockId", ""), gap.get("sourceQuote", ""),
                               "、".join(gap.get("relatedRuleIds") or []), "、".join(gap.get("relatedScenarioIds") or []),
                               "AI 独立评审（Advisory）"])
        dr_sheet.column_dimensions["C"].width = 60
        dr_sheet.column_dimensions["E"].width = 60
        dr_sheet.column_dimensions["H"].width = 16
    # 规则是「用例够不够」的检查依据：审核时先看这张表，再看用例有没有逐条落到检查上。
    rules = payload.get("rules") or []
    if rules:
        rule_sheet = wb.create_sheet("业务规则对照")
        rule_sheet.append(["规则编号", "需求编号", "原文块", "原文引用", "条件", "预期结果", "依据", "状态", "关联用例", "备注"])
        for rule in rules:
            requirement = rule.get("requirementId", "")
            ids = [row["用例编号"] for row in payload["rows"]
                   if requirement and requirement in str(row.get("需求出处", "")).split("、")]
            literal(rule_sheet, [rule.get("id", ""), requirement, rule.get("sourceBlock", ""),
                                 rule.get("sourceQuote", ""), rule.get("condition", ""), rule.get("expected", ""),
                                 rule.get("basis", ""), rule.get("status", ""), "、".join(ids), rule.get("reason", "")])
    # 能力缺口单独一页：这些场景没有可执行用例，不能被算成通过，也不能消失在备注里。
    gaps = payload.get("gaps") or []
    if gaps:
        gap_sheet = wb.create_sheet("能力缺口")
        gap_sheet.append(["场景", "规则", "类型", "所需能力", "原因"])
        for gap in gaps:
            literal(gap_sheet, [gap.get("scenarioId", ""), "、".join(gap.get("ruleIds") or []),
                                gap.get("kind", ""), gap.get("requiredCapability", ""), gap.get("reason", "")])
    # 规则验证对照：按真实 scenarioId / fingerprint 关系落表，不按需求编号一拉全关联。
    # 「映射状态 / 依赖图片 / 图片解析」三列是规则级结论的前提：没有绑定预期的规则
    # 不能判「通过」，依赖未解析图片的规则只能是待确认，审核人签字前必须看得到。
    trace = payload.get("ruleTrace") or []
    if trace:
        trace_sheet = wb.create_sheet("规则验证对照")
        trace_sheet.append(["规则编号", "需求编号", "原文块编号", "原文引用", "业务条件", "预期结果",
                            "规则依据", "规则状态", "关联场景", "关联用例", "对应预期 ID", "实际断言标识",
                            "映射状态", "依赖图片", "图片解析", "能力缺口原因", "人工审核结论", "审核意见"])
        for row in trace:
            literal(trace_sheet, [row.get("ruleId", ""), row.get("requirementId", ""), row.get("blockId", ""),
                                  row.get("sourceQuote", ""), row.get("condition", ""), row.get("expected", ""),
                                  row.get("basis", ""), row.get("ruleStatus", ""), row.get("scenarioIds", ""),
                                  row.get("caseIds", ""), row.get("expectedIds", ""), row.get("checks", ""),
                                  "已映射" if row.get("mappingStatus") == "mapped" else "无绑定预期",
                                  "是" if row.get("imageDependent") else "否",
                                  "未解析" if row.get("imageDependent") and not row.get("imageAnalyzed", True) else "不涉及",
                                  row.get("gapReason", ""), "", ""])
        trace_validation = DataValidation(type="list", formula1='"通过,不通过,接受缺口"')
        trace_sheet.add_data_validation(trace_validation)
        trace_validation.add("Q2:Q%d" % max(2, trace_sheet.max_row))
    # 多模态证据对照（PR 4B）：图片 / 表格 / PDF 页的 OCR 与视觉描述、对应规则、解析状态与置信度。
    # 「未确认的视觉证据不能作为正式验收依据」——这一页是签字的地方，不是参考资料。
    evidence = payload.get("evidence") or []
    if evidence:
        mm_sheet = wb.create_sheet("多模态证据对照")
        mm_sheet.append(["原文块编号", "图片编号", "证据编号", "证据类型", "OCR 内容", "视觉描述",
                         "对应业务规则", "解析状态", "置信度", "人工审核结论", "审核意见"])
        rules = payload.get("rules") or []
        for item in evidence:
            eid = item.get("evidenceId", "")
            owners = [rule.get("id", "") for rule in rules
                      if any(ref.get("evidenceId") == eid for ref in (rule.get("evidenceRefs") or []))]
            if not owners:
                owners = [rule.get("id", "") for rule in rules if rule.get("sourceBlock") == item.get("blockId")]
            confidence = item.get("confidence")
            literal(mm_sheet, [item.get("blockId", ""), item.get("relationId", "") or item.get("sourceFile", ""),
                               eid, item.get("type", ""), "\n".join(item.get("ocrText") or []),
                               item.get("visualDescription", ""), "、".join(owners),
                               "已解析" if item.get("status") == "analyzed" else "未解析",
                               "" if confidence is None else round(float(confidence), 2), "", ""])
        mm_validation = DataValidation(type="list", formula1='"通过,不通过,待补充证据"')
        mm_sheet.add_data_validation(mm_validation)
        mm_validation.add("J2:J%d" % max(2, mm_sheet.max_row))
    # 图片证据：图片存在但没解析时，依赖它的规则只能是 toConfirm；审核时能看到是哪张图。
    images = payload.get("imageEvidence") or []
    if images:
        image_sheet = wb.create_sheet("图片证据")
        image_sheet.append(["原文块编号", "图片关系ID", "图片文件名", "视觉解析状态", "关联规则", "说明"])
        for item in images:
            literal(image_sheet, [item.get("blockId", ""), item.get("relationId", ""), item.get("name", ""),
                                  "已解析" if item.get("analyzed") else "未解析",
                                  "、".join(item.get("ruleIds") or []), item.get("note", "")])
    # 设计维度矩阵（U1）：规则 × 11 个维度。只提示，不阻断；GAP 必须带理由。
    matrix = payload.get("designMatrix") or {}
    if matrix.get("cells"):
        matrix_sheet = wb.create_sheet("设计维度矩阵")
        matrix_sheet.append(["规则编号", "维度", "状态", "判定理由", "关联场景"])
        status_text = {"HAS_SCENARIO": "已有场景", "NOT_APPLICABLE": "不适用", "GAP": "缺口"}
        for cell in matrix["cells"]:
            literal(matrix_sheet, [cell.get("ruleId", ""), cell.get("dimensionLabel", "") or cell.get("dimension", ""),
                                   status_text.get(cell.get("status"), cell.get("status", "")),
                                   cell.get("reason", ""), "、".join(cell.get("scenarioIds") or [])])
        matrix_sheet.column_dimensions["D"].width = 60
    # AI 独立漏测评审（U2）：只在任务目录存在 design-review.json 时展示，缺失不影响工作簿。
    review_doc = payload.get("designReview") or {}
    if review_doc:
        review_sheet = wb.create_sheet("AI漏测评审")
        review_sheet.append(["评审编号", "缺口类型", "描述", "原文证据", "关联规则", "关联场景", "严重级别"])
        gaps = review_doc.get("gaps") or []
        if not gaps:
            literal(review_sheet, [review_doc.get("reviewId", ""), "无缺口", "本次评审未发现可复核的漏测项", "", "", "", ""])
        for gap in gaps:
            literal(review_sheet, [review_doc.get("reviewId", ""), gap.get("type", ""), gap.get("description", ""),
                                   gap.get("sourceQuote", ""), "、".join(gap.get("relatedRuleIds") or []),
                                   "、".join(gap.get("relatedScenarioIds") or []), gap.get("severity", "")])
        review_sheet.column_dimensions["C"].width = 50
        review_sheet.column_dimensions["D"].width = 50
    for sheet in wb:
        style(sheet)
    save(wb, target)
    return {"file": target, "cases": len(payload["rows"])}


def review(source):
    wb = load_workbook(source, data_only=False)
    def rows(sheet):
        if sheet not in wb.sheetnames:
            return []
        ws = wb[sheet]
        keys = [str(c.value or "") for c in ws[1]]
        return [dict(zip(keys, values)) for values in ws.iter_rows(min_row=2, values_only=True) if any(v is not None for v in values)]
    result = {"rows": rows("用例总表"), "coverage": rows("需求覆盖对照"), "notes": rows("范围说明"),
              # 新工作表：缺失时返回空数组，由 model.inspectExclusions 判定「未确认」并阻止执行。
              "exclusions": rows("范围排除对照"), "ruleTrace": rows("规则验证对照"),
              # PR 4B：多模态证据签署页。缺失时返回空数组，不改变旧任务的批准流程。
              "multimodal": rows("多模态证据对照"),
              # WP5-D Lite：实现核对人工决定。缺失时返回空数组，旧任务批准流程不变。
              "implementation": rows("实现核对")}
    wb.close()
    return result


# WP5-D Lite：实现核对 Sheet。AI 生成字段与人工填写字段分开；
# 人工改过的 AI 字段与人工决定/意见在下一次核对时保留，不被覆盖。
IMPL_HEADERS = ["ruleId", "caseId", "页面模块", "需求内容", "AI核对结果", "发现的问题",
                "已实现范围", "未实现范围", "证据", "可信程度", "需求外行为", "AI建议",
                "人工决定", "人工意见"]
IMPL_AI_FIELDS = IMPL_HEADERS[:12]
IMPL_HUMAN_FIELDS = ["人工决定", "人工意见"]


def impl_sheet_rows(book):
    if "实现核对" not in book.sheetnames:
        return {}
    ws = book["实现核对"]
    keys = [str(c.value or "") for c in ws[1]]
    out = {}
    for values in ws.iter_rows(min_row=2, values_only=True):
        if not any(v is not None for v in values):
            continue
        row = dict(zip(keys, values))
        key = str(row.get("ruleId") or "").strip() or str(row.get("需求内容") or "")[:40]
        if key:
            out[key] = row
    return out


def implementation(payload, target, carry=None):
    """在现有 review.xlsx 上增/更新「实现核对」Sheet，其余 Sheet 原样保留。

    合并规则：
    - 人工决定/人工意见永远沿用已有值（新行默认 AUTO）；
    - AI 字段与上一次 AI 写入基准（payload.previous）不一致 → 视为人工修改，保留现值；
    - 本次未再评估的旧行保留，不丢人工数据；
    - carry：review.xlsx 重建（qa:revise）后从旧表找回人工填写。
    """
    wb = load_workbook(target)
    existing = impl_sheet_rows(wb)
    carry_rows = {}
    if carry and os.path.exists(carry):
        cwb = load_workbook(carry)
        carry_rows = impl_sheet_rows(cwb)
        cwb.close()
    previous = payload.get("previous") or {}
    if "实现核对" in wb.sheetnames:
        del wb["实现核对"]
    ws = wb.create_sheet("实现核对")
    ws.append(IMPL_HEADERS)
    seen = set()
    preserved = 0
    for row in payload.get("rows") or []:
        key = str(row.get("rowKey") or row.get("ruleId") or "").strip() or str(row.get("需求内容") or "")[:40]
        old = existing.get(key) or carry_rows.get(key)
        base = previous.get(key)
        human_edited = False
        if old is not None:
            if base is None:
                human_edited = True
            else:
                for field in IMPL_AI_FIELDS:
                    if str(old.get(field) if old.get(field) is not None else "") != str(base.get(field) if base.get(field) is not None else ""):
                        human_edited = True
                        break
        merged = {}
        for field in IMPL_AI_FIELDS:
            if old is not None and human_edited:
                merged[field] = old.get(field) if old.get(field) is not None else ""
            else:
                merged[field] = row.get(field, "")
        if old is not None and human_edited:
            preserved += 1
        for field in IMPL_HUMAN_FIELDS:
            value = (old or {}).get(field)
            if value is not None and str(value).strip():
                merged[field] = value
            else:
                merged[field] = "AUTO" if field == "人工决定" else ""
        literal(ws, [merged.get(h, "") for h in IMPL_HEADERS])
        seen.add(key)
    for key, old in {**carry_rows, **existing}.items():
        if key in seen:
            continue
        literal(ws, [old.get(h, "") if old.get(h) is not None else "" for h in IMPL_HEADERS])
        seen.add(key)
    validation = DataValidation(type="list", formula1='"AUTO,MANUAL,DEFER"')
    ws.add_data_validation(validation)
    letter = ws.cell(1, IMPL_HEADERS.index("人工决定") + 1).column_letter
    validation.add("%s2:%s%d" % (letter, letter, max(2, ws.max_row)))
    style(ws)
    save(wb, target)
    return {"file": target, "sheet": "实现核对", "rows": ws.max_row - 1, "humanEditedPreserved": preserved}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["document", "workbook", "review", "implementation"])
    parser.add_argument("--source", required=True)
    parser.add_argument("--target")
    parser.add_argument("--outdir", help="document 动作导出内嵌图片的目录")
    parser.add_argument("--carry", help="implementation 动作：review.xlsx 重建后从旧表找回人工填写")
    args = parser.parse_args()
    if args.action == "document":
        result = document(args.source, args.outdir)
    elif args.action == "review":
        result = review(args.source)
    elif args.action == "implementation":
        if not args.target:
            raise SystemExit("implementation 动作需要 --target <review.xlsx>")
        result = implementation(json.load(open(args.source, encoding="utf-8")), args.target, args.carry)
    else:
        result = workbook(json.load(open(args.source, encoding="utf-8")), args.target)
    print(json.dumps(result, ensure_ascii=False))
