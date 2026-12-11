"""第六阶段治理工作簿：把已计算好的 JSON 落成可审核的 Excel。

只做展示，不做判定：人工审核列一律留空，结论由 quality-cli / 人工决策写入 JSON 后再回填。
复用 artifacts.py 的 literal / save / style，避免第二套格式代码。

用法：
  python scripts/workflow/quality_xlsx.py triage --source payload.json --target failure-triage.xlsx
  python scripts/workflow/quality_xlsx.py dashboard --source payload.json --target quality-dashboard.xlsx
"""
import argparse
import json
import os
import sys

from openpyxl import Workbook

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from artifacts import literal, save, style  # noqa: E402

TRIAGE_HEADERS = ["失败编号", "用例编号", "执行批次", "失败分类", "置信度", "错误摘要", "归因理由",
                  "关联需求", "关联业务规则", "证据编号", "缺失证据", "历史出现次数", "是否重复缺陷",
                  "是否疑似 Flaky", "失败指纹", "AI 建议", "人工审核结论", "审核意见"]
CLUSTER_HEADERS = ["聚类编号", "失败指纹", "业务键", "失败次数", "涉及批次", "涉及用例",
                   "关联需求", "关联规则", "分类", "历史记录", "人工拆分结论"]
FLAKY_HEADERS = ["用例编号", "执行次数", "结果序列", "PASS 数", "FAIL 数", "环境是否变化",
                 "数据是否变化", "超时/网络/异步迹象", "判定", "说明"]
DEFECT_HEADERS = ["缺陷编号", "标题", "严重度", "优先级", "状态", "失败指纹", "关联需求",
                  "关联规则", "关联场景", "关联用例", "关联断言", "证据编号", "首次批次",
                  "最近批次", "出现次数", "负责人", "验证批次", "创建时间", "更新时间"]
METRIC_HEADERS = ["指标", "口径", "分子", "分母", "取值", "缺测处理", "可复算依据"]
RISK_HEADERS = ["维度", "取值", "说明"]
VERSION_HEADERS = ["版本", "缺陷数", "新增", "已解决", "重新打开", "未解决 P0", "未解决 P1", "缺陷编号"]
MODULE_HEADERS = ["模块", "关联缺陷数", "未解决高风险", "Flaky 用例", "缺陷编号"]
REQUIREMENT_HEADERS = ["需求", "关联缺陷", "关联规则", "关联用例", "未解决高风险"]
RUN_HEADERS = ["批次", "版本", "执行用例", "NOT_RUN", "BLOCKED", "SKIP", "FAIL", "证据完整",
              "计划一致", "计划编号", "新增缺陷", "疑似 Flaky 用例"]
RISK_TREND_HEADERS = ["批次", "版本", "未解决 P0", "未解决 P1", "证据完整", "风险等级"]
COVERAGE_HEADERS = ["项目", "取值", "说明"]
FLAKY_HEADERS_DASH = ["用例编号", "执行次数", "结果序列", "判定", "说明"]
TRACE_HEADERS = ["缺陷编号", "标题", "状态", "优先级", "关联需求", "关联规则", "关联场景",
                 "关联用例", "关联断言", "证据编号", "首次批次", "最近批次", "出现次数",
                 "验证批次与结果", "可追溯链"]


def _sheet(wb, title, headers, rows):
    ws = wb.create_sheet(title)
    literal(ws, headers)
    for row in rows:
        literal(ws, row)
    style(ws)
    return ws


def _join(value):
    if isinstance(value, (list, tuple)):
        return "、".join(str(x) for x in value)
    if isinstance(value, dict):
        return json.dumps(value, ensure_ascii=False)
    return "" if value is None else str(value)


def triage(payload, target):
    wb = Workbook()
    wb.remove(wb.active)
    failures = payload.get("failures", [])
    _sheet(wb, "失败归因", TRIAGE_HEADERS, [
        [f.get("failureId", ""), f.get("caseId", ""), f.get("runId", ""), f.get("classification", ""),
         f.get("confidence", ""), f.get("errorSummary", ""), f.get("reason", ""),
         _join(f.get("requirementIds")), _join(f.get("ruleIds")), _join(f.get("evidenceIds")),
         _join(f.get("missingEvidence")), f.get("occurrenceCount", 0),
         "是" if f.get("duplicate") else "否", "是" if f.get("flakySuspected") else "否",
         f.get("failureFingerprint", ""), f.get("suggestedAction", ""),
         (f.get("humanDecision") or {}).get("classification", "") or "待人工审核",
         (f.get("humanDecision") or {}).get("note", "")]
        for f in failures
    ])
    clusters = payload.get("clusters", [])
    _sheet(wb, "失败聚类", CLUSTER_HEADERS, [
        [c.get("clusterId", ""), c.get("failureFingerprint", ""), c.get("businessKey", ""),
         c.get("occurrenceCount", 0), _join(c.get("runIds")), _join(c.get("caseIds")),
         _join(c.get("requirementIds")), _join(c.get("ruleIds")), c.get("classification", ""),
         _join(c.get("history")), _join(c.get("humanSplit"))]
        for c in clusters
    ])
    flaky = payload.get("flakyCases", [])
    _sheet(wb, "不稳定用例", FLAKY_HEADERS, [
        [x.get("caseId", ""), x.get("runCount", 0), _join(x.get("sequence")),
         x.get("passCount", 0), x.get("failCount", 0), "是" if x.get("environmentChanged") else "否",
         "是" if x.get("dataChanged") else "否", _join(x.get("signals")),
         "疑似 Flaky" if x.get("flaky") else "否", x.get("reason", "")]
        for x in flaky
    ])
    _sheet(wb, "说明", ["项目", "内容"], [
        ["分类口径", "分类必须基于实际错误、断言、URL/DOM、Console、Network、API、前置检查与历史记录；证据不足一律 UNKNOWN"],
        ["人工审核", "置信度低于 0.6 或 UNKNOWN 必须人工审核；人工可推翻 AI 分类并留原因，历史记录不删除"],
        ["Flaky 门槛", "至少 3 次独立执行且出现 PASS/FAIL 混合；环境或数据变化时不判 Flaky"],
        ["重跑口径", "重跑成功不删除第一次失败记录"],
        ["证据编号", "证据编号对应批次证据清单里的相对路径，见 evidence-manifest.json"],
    ])
    save(wb, target)


def dashboard(payload, target):
    wb = Workbook()
    wb.remove(wb.active)
    _sheet(wb, "缺陷台账", DEFECT_HEADERS, [
        [d.get("defectId", ""), d.get("title", ""), d.get("severity", ""), d.get("priority", ""),
         d.get("status", ""), d.get("failureFingerprint", ""), _join(d.get("requirementIds")),
         _join(d.get("ruleIds")), _join(d.get("scenarioIds")), _join(d.get("caseIds")),
         _join(d.get("assertionIds")), _join(d.get("evidenceIds")), d.get("firstSeenRun", ""),
         d.get("lastSeenRun", ""), d.get("occurrenceCount", 0), d.get("owner", ""),
         _join(d.get("verificationRuns")), d.get("createdAt", ""), d.get("updatedAt", "")]
        for d in payload.get("defects", [])
    ])
    _sheet(wb, "质量指标", METRIC_HEADERS, [
        [m.get("name", ""), m.get("formula", ""), m.get("numerator", ""), m.get("denominator", ""),
         "" if m.get("value") is None else m.get("value"), m.get("missingPolicy", ""), m.get("recompute", "")]
        for m in payload.get("metrics", [])
    ])
    _sheet(wb, "发布风险", RISK_HEADERS, [
        [k, _join(v), ""] for k, v in payload.get("risk", {}).items()
    ])
    _sheet(wb, "按版本", VERSION_HEADERS, [
        [r.get("version", ""), len(r.get("defects", [])), r.get("newCount", 0), r.get("resolved", 0),
         r.get("reopened", 0), r.get("unresolvedP0", 0), r.get("unresolvedP1", 0), _join(r.get("defects"))]
        for r in payload.get("byVersion", [])
    ])
    _sheet(wb, "按模块", MODULE_HEADERS, [
        [r.get("module", ""), len(r.get("defects", [])), r.get("unresolvedHighRisk", 0),
         r.get("flakyCases", 0), _join(r.get("defects"))]
        for r in payload.get("byModule", [])
    ])
    _sheet(wb, "按需求", REQUIREMENT_HEADERS, [
        [r.get("requirementId", ""), _join(r.get("defects")), _join(r.get("ruleIds")),
         _join(r.get("caseIds")), r.get("unresolvedHighRisk", 0)]
        for r in payload.get("byRequirement", [])
    ])
    _sheet(wb, "按批次", RUN_HEADERS, [
        [r.get("runId", ""), r.get("version", ""), r.get("executed", 0),
         len(r.get("notRun", [])), len(r.get("blocked", [])), len(r.get("skip", [])),
         len(r.get("fail", [])), "未校验（缺测）" if r.get("evidenceComplete") is None
         else ("是" if r.get("evidenceComplete") else "否"),
         "缺测" if r.get("planMatchesRun") is None else ("是" if r.get("planMatchesRun") else "否"),
         r.get("planId", ""), _join(r.get("newDefects")), _join(r.get("flakyCaseIds"))]
        for r in payload.get("byRun", [])
    ])
    _sheet(wb, "风险变化", RISK_TREND_HEADERS, [
        [r.get("runId", ""), r.get("version", ""), r.get("unresolvedP0", 0), r.get("unresolvedP1", 0),
         "缺测" if r.get("evidenceComplete") is None else ("是" if r.get("evidenceComplete") else "否"),
         r.get("riskLevel", "")]
        for r in payload.get("riskTrend", [])
    ])
    coverage = payload.get("regressionCoverage", {})
    _sheet(wb, "回归覆盖", COVERAGE_HEADERS, [
        [k, _join(v), "NOT_RUN / BLOCKED / SKIP 不计为 PASS" if k in
         ("notRunCaseIds", "blockedCaseIds", "skipCaseIds") else ""]
        for k, v in coverage.items()
    ])
    _sheet(wb, "不稳定用例", FLAKY_HEADERS_DASH, [
        [f.get("caseId", ""), f.get("runCount", 0), _join(f.get("sequence")),
         "疑似 Flaky" if f.get("flaky") else "稳定", f.get("reason", "")]
        for f in payload.get("flakyCases", [])
    ])
    _sheet(wb, "缺陷追溯链", TRACE_HEADERS, [
        [t.get("defectId", ""), t.get("title", ""), t.get("status", ""), t.get("priority", ""),
         _join(t.get("requirementIds")), _join(t.get("ruleIds")), _join(t.get("scenarioIds")),
         _join(t.get("caseIds")), _join(t.get("assertionIds")), _join(t.get("evidenceIds")),
         t.get("firstSeenRun", ""), t.get("lastSeenRun", ""), t.get("occurrenceCount", 0),
         _join([f"{v.get('runId', '?')}={v.get('result', '')}" for v in t.get("verificationRuns", [])]),
         t.get("chain", "")]
        for t in payload.get("traceability", [])
    ])
    _sheet(wb, "说明", ["项目", "内容"], [
        ["指标口径", "全部指标有真实分母；分母为 0 时返回 null（缺测），不由 AI 生成分数"],
        ["发布门禁", "本表只展示，不替代 scripts/release-gate.mjs 与 scripts/lib/gate-core.mjs 的判定"],
        ["人工决策", "豁免、状态变化、归因推翻均须留操作者、原因与对应执行批次"],
        ["反向追溯", "需求/规则/页面变化时，可在「按需求」「缺陷追溯链」定位历史关联缺陷"],
        ["证据口径", "证据完整结论来自 run:verify 对 run-manifest / evidence-manifest 的实检"],
    ])
    save(wb, target)


def main():
    ap = argparse.ArgumentParser(description="第六阶段治理工作簿")
    ap.add_argument("command", choices=["triage", "dashboard"])
    ap.add_argument("--source", required=True)
    ap.add_argument("--target", required=True)
    args = ap.parse_args()
    with open(args.source, encoding="utf-8") as f:
        payload = json.load(f)
    if args.command == "triage":
        triage(payload, args.target)
    else:
        dashboard(payload, args.target)
    print(json.dumps({"command": args.command, "target": args.target}, ensure_ascii=False))


if __name__ == "__main__":
    main()
