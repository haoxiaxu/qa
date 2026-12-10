"""自建临时用例表夹具。

为什么需要：1.8 三页面改造后仓库不再提供 `docs/测试用例表-1.8.1-*.xlsx`，
旧表工具链（merge → bind → read → backfill）因此没有夹具，`table-roundtrip.test.mjs`
只能整组 skip。用「仓库里没有就跳过」代替验证，等于这条链路长期无人看管。

这里只造**结构**（表头 + 空数据行 + 覆盖对照页 + 执行历史页），不放任何业务用例：
断言仍然由测试自己通过 merge_xlsx 写入，避免夹具和数据互相背书。

用法：
    python scripts/tests/case-table-fixture.py create <目标.xlsx>
"""
import sys

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

# 与 scripts/case-table/build_xlsx.py 的 HEADERS 对齐（read_xlsx.py 按名字定位列）
HEADERS = [
    "序号", "用例编号", "所属模块", "需求出处", "需求摘要", "用例标题",
    "端层", "优先级", "参数组", "前置条件", "测试步骤", "输入数据", "预期结果",
    "断言定义", "执行状态", "执行结果", "缺陷编号", "备注",
]
COVERAGE = ["需求编号", "所属模块", "需求原文", "覆盖用例", "覆盖条数", "覆盖状态", "审核处理", "原因"]
HISTORY = ["执行批次", "用例编号", "执行状态", "耗时(ms)", "证据", "错误", "时间"]


def create(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "用例总表"
    ws.append(HEADERS)
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="245A81")
        cell.alignment = Alignment(vertical="top", wrap_text=True)
    ws.freeze_panes = "A2"
    # 覆盖对照页：merge_xlsx.sync_coverage 按列名找「覆盖条数」，缺了会静默不同步
    coverage = wb.create_sheet("需求覆盖对照")
    coverage.append(COVERAGE)
    history = wb.create_sheet("执行历史")
    history.append(HISTORY)
    wb.save(path)
    wb.close()
    print(path)


if __name__ == "__main__":
    action, target = sys.argv[1:3]
    if action != "create":
        raise SystemExit("只支持 create 动作")
    create(target)
