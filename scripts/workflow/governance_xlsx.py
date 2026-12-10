"""第五阶段治理工作簿：只负责把已计算好的 JSON 落成可审核的 Excel。

为什么单独一个文件而不是塞进 artifacts.py：
  - 第五阶段的输入不是任务目录，而是 change-manifest / impact-graph / asset-status；
  - 审核结论必须留空等待人工填写，不能被生成逻辑顺手填成「确认」；
  - 复用 artifacts.py 的样式与 safe save（临时文件 + os.replace），不复制格式代码。

用法：
  python scripts/workflow/governance_xlsx.py change-review --source payload.json --target review.xlsx
  python scripts/workflow/governance_xlsx.py asset-health  --source payload.json --target asset.xlsx
  python scripts/workflow/governance_xlsx.py regression-plan --source payload.json --target plan.xlsx
  python scripts/workflow/governance_xlsx.py read --source review.xlsx --target change-review
"""
import argparse
import json
import os
import sys

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from artifacts import literal, save, style  # noqa: E402

HEADERS = {
    "change": ["旧需求编号", "新需求编号", "旧需求内容", "新需求内容", "变化类型", "受影响规则",
               "受影响场景", "受影响用例", "受影响断言", "受影响页面能力", "影响原因", "风险等级",
               "人工审核结论", "审核意见", "变更编号", "业务语义变化", "置信度", "判定依据"],
    "asset": ["资产编号", "资产类型", "当前状态", "原始需求", "最近更新时间", "失效原因", "重复资产",
              "复用建议", "影响范围", "人工审核结论", "审核意见", "历史状态变更", "追溯来源"],
    "plan": ["变更编号", "受影响需求", "受影响规则", "选中用例", "未选用例", "选择原因", "风险等级",
             "回归范围", "预计执行数量", "人工审核结论", "审核意见", "计划编号", "排除原因"],
}
CHOICES = {
    "change": "确认变化,不构成业务变化,待进一步确认",
    "asset": "确认失效,确认有效,接受复用,拒绝复用,待确认",
    "plan": "批准,拒绝,待确认",
}


def _decision_column(ws, header, choices):
    index = header.index("人工审核结论") + 1
    letter = ws.cell(1, index).column_letter
    validation = DataValidation(type="list", formula1='"%s"' % choices)
    ws.add_data_validation(validation)
    validation.add("%s2:%s%d" % (letter, letter, max(2, ws.max_row)))


def _widths(ws, widths):
    for name, width in widths.items():
        if name in [str(cell.value) for cell in ws[1]]:
            index = [str(cell.value) for cell in ws[1]].index(name) + 1
            ws.column_dimensions[ws.cell(1, index).column_letter].width = width


def change_review(payload, target):
    wb = Workbook()
    ws = wb.active
    ws.title = "需求变更影响分析"
    header = HEADERS["change"]
    ws.append(header)
    for row in payload.get("rows") or []:
        literal(ws, [row.get(name, "") for name in header])
    _decision_column(ws, header, CHOICES["change"])

    evidence = wb.create_sheet("变更证据对照")
    e_header = ["变更编号", "证据键", "变化类型", "旧证据编号", "新证据编号", "原文块", "新原文块",
                "旧状态", "新状态", "涉及需求", "人工审核结论", "审核意见"]
    evidence.append(e_header)
    for row in payload.get("evidenceRows") or []:
        literal(evidence, [row.get(name, "") for name in e_header])

    broken = wb.create_sheet("断裂关系")
    b_header = ["编号", "严重程度", "来源文件", "来源字段", "来源对象", "说明"]
    broken.append(b_header)
    for row in payload.get("brokenRows") or []:
        literal(broken, [row.get(name, "") for name in b_header])

    notes = wb.create_sheet("说明")
    notes.append(["项目", "内容"])
    literal(notes, ["版本范围", payload.get("range", "")])
    literal(notes, ["审核方法", "逐条确认变化是否构成业务规则变化。选择「不构成业务变化」必须写审核意见，说明为什么原文差异不影响验收。"])
    literal(notes, ["禁止口径", "语义不确定的变化不能选「不构成业务变化」凑无影响；应选「待进一步确认」并补充证据或需求澄清。"])
    literal(notes, ["后续动作", "审核完成后运行 change:report --decision-file 回写；未全部签署时影响分析与回归计划不视为已批准。"])
    for item in payload.get("notes") or []:
        literal(notes, ["补充", item])
    for sheet in wb:
        style(sheet)
    _widths(ws, {"旧需求内容": 52, "新需求内容": 52, "影响原因": 52, "判定依据": 52,
                 "受影响用例": 34, "受影响规则": 34, "受影响断言": 34, "受影响页面能力": 26})
    _widths(evidence, {"证据键": 40})
    save(wb, target)
    return {"file": target, "rows": len(payload.get("rows") or [])}


def asset_health(payload, target):
    wb = Workbook()
    ws = wb.active
    ws.title = "测试资产健康度"
    header = HEADERS["asset"]
    ws.append(header)
    for row in payload.get("rows") or []:
        literal(ws, [row.get(name, "") for name in header])
    _decision_column(ws, header, CHOICES["asset"])
    _widths(ws, {"失效原因": 46, "复用建议": 46, "影响范围": 40, "审核意见": 40, "原始需求": 30})

    dup = wb.create_sheet("重复资产建议")
    d_header = ["资产类型", "资产 A", "资产 B", "相似度", "是否等价", "判定依据", "建议动作", "人工审核结论", "审核意见"]
    dup.append(d_header)
    for row in payload.get("duplicateRows") or []:
        literal(dup, [row.get(name, "") for name in d_header])
    validation = DataValidation(type="list", formula1='"合并,保留 A,保留 B,待确认"')
    dup.add_data_validation(validation)
    validation.add("H2:H%d" % max(2, dup.max_row))
    _widths(dup, {"判定依据": 52, "建议动作": 40})

    reuse = wb.create_sheet("复用建议")
    r_header = ["新需求", "可复用资产", "资产类型", "当前状态", "相似度", "需调整前置条件",
                "需调整预期结果", "不可复用原因", "人工审核结论", "审核意见"]
    reuse.append(r_header)
    for row in payload.get("reuseRows") or []:
        literal(reuse, [row.get(name, "") for name in r_header])
    reuse_validation = DataValidation(type="list", formula1='"接受复用,拒绝复用,待确认"')
    reuse.add_data_validation(reuse_validation)
    reuse_validation.add("I2:I%d" % max(2, reuse.max_row))
    _widths(reuse, {"需调整前置条件": 40, "需调整预期结果": 40, "不可复用原因": 46})

    notes = wb.create_sheet("说明")
    notes.append(["项目", "内容"])
    literal(notes, ["数据来源", "asset-status.json + impact-graph.json + 用例模型；状态由确定性关系计算，不由模型给分。"])
    literal(notes, ["状态口径", "OBSOLETE / UNMAPPED / BLOCKED / DUPLICATE 资产不得进入正式回归集；DUPLICATE 只给合并建议，不自动删除。"])
    literal(notes, ["复用口径", "复用不改原资产；复用结果建立新版本并关联新旧需求，必须人工确认后才生效。"])
    for sheet in wb:
        style(sheet)
    save(wb, target)
    return {"file": target, "rows": len(payload.get("rows") or [])}


def regression_plan(payload, target):
    wb = Workbook()
    ws = wb.active
    ws.title = "回归测试计划"
    header = HEADERS["plan"]
    ws.append(header)
    for row in payload.get("rows") or []:
        literal(ws, [row.get(name, "") for name in header])
    _decision_column(ws, header, CHOICES["plan"])
    _widths(ws, {"选择原因": 52, "排除原因": 46, "选中用例": 40, "未选用例": 40, "受影响规则": 34})

    detail = wb.create_sheet("选择依据")
    d_header = ["变更编号", "选择规则", "触发事实", "选中用例", "排除用例", "影响是否完整", "说明"]
    detail.append(d_header)
    for row in payload.get("detailRows") or []:
        literal(detail, [row.get(name, "") for name in d_header])
    _widths(detail, {"触发事实": 52, "说明": 52, "选中用例": 40, "排除用例": 40})

    notes = wb.create_sheet("说明")
    notes.append(["项目", "内容"])
    literal(notes, ["执行入口", "计划批准后仍通过 qa:continue 执行，不建立第二套入口；本表只是审批依据。"])
    literal(notes, ["未执行口径", "未选中的用例继续记 NOT_RUN，不得计为 PASS；排除原因必须落表。"])
    literal(notes, ["范围口径", "影响关系不完整时禁止缩小范围；P0 变化不得因历史通过而跳过。"])
    for item in payload.get("notes") or []:
        literal(notes, ["补充", item])
    for sheet in wb:
        style(sheet)
    save(wb, target)
    return {"file": target, "rows": len(payload.get("rows") or [])}


def read_rows(source, kind):
    wb = load_workbook(source, data_only=False)
    sheets = {"change": ["需求变更影响分析", "变更证据对照", "断裂关系"],
              "asset": ["测试资产健康度", "重复资产建议", "复用建议"],
              "plan": ["回归测试计划", "选择依据"]}[kind]
    result = {}
    for sheet in sheets:
        if sheet not in wb.sheetnames:
            result[sheet] = []
            continue
        ws = wb[sheet]
        keys = [str(cell.value or "") for cell in ws[1]]
        result[sheet] = [dict(zip(keys, values)) for values in ws.iter_rows(min_row=2, values_only=True)
                         if any(value is not None for value in values)]
    wb.close()
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["change-review", "asset-health", "regression-plan", "read"])
    parser.add_argument("--source", required=True)
    parser.add_argument("--target", required=True)
    args = parser.parse_args()
    if args.action == "read":
        print(json.dumps(read_rows(args.source, args.target), ensure_ascii=False))
    else:
        payload = json.load(open(args.source, encoding="utf-8"))
        builder = {"change-review": change_review, "asset-health": asset_health,
                   "regression-plan": regression_plan}[args.action]
        print(json.dumps(builder(payload, args.target), ensure_ascii=False))
