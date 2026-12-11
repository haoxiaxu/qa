#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""读回测试用例表 —— 把人工审阅过的 xlsx 变成机器可执行的数据。

这是「用例表 → Playwright」链路上唯一的读取点：
人工改表 → 本脚本读 → xlsx-to-cases.mjs 补语料/校验 → 生成 spec → 执行 → backfill 写回同一张表。

为什么用 Python 而不是 JS 读 xlsx：
openpyxl 已在链路里（build_xlsx / backfill_xlsx 都用它），而 JS 侧没有 xlsx 依赖，
再装一个只会多一份「同一份表两种读法」的漂移风险。

输出：stdout 一段 JSON（别的什么都不打，日志一律走 stderr）
    {
      "file": "docs/测试用例表-1.8.1-20261207.xlsx",
      "headers": [...],
      "cases": [
        {"id":"AI-001","title":"...","module":"AI 助手","reqs":["REQ-311-05"],
         "tier":"ui","prio":"P0","param":"","assert":{...},"row":7,
         "flags":["out-of-scope"], "titleSuffix":""}
      ],
      "skipped": [{"row":3,"why":"分组标题行"}]
    }

列全部按**表头名字**定位，不按下标：评审时插一列、调换顺序都不会读错列
（历史上按下标读，加了一列就把「断言定义」读成「预期结果」）。

用法：
    python scripts/case-table/read_xlsx.py                      # 取最新一份表
    python scripts/case-table/read_xlsx.py --file xxx.xlsx
    python scripts/case-table/read_xlsx.py --strict              # 有问题就退出码 1（CI 用）
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys

import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DOCS = os.path.join(ROOT, "docs")

SHEET = "用例总表"

# 表头 → 内部字段。名字是评审看到的列名，改列名必须同步改这里（找不到列会直接报错，不会静默跳过）。
COLS = {
    "id": "用例编号",
    "title": "用例标题",
    "module": "所属模块",
    "reqs": "需求出处",
    "tier": "端层",
    "prio": "优先级",
    "param": "参数组",
    "assert": "断言定义",
}
OPTIONAL_COLS = {"preconditions": "前置条件", "steps": "测试步骤", "inputs": "输入数据",
                 "expected": "预期结果", "model": "模型定义", "dimension": "测试维度",
                 "paramData": "参数数据", "notes": "备注", "executionMode": "执行模式",
                 "sideEffectsText": "写操作", "verificationText": "验证方式"}

# 表里写中文，代码里用英文：端层两套写法都认（评审手填「界面」也能读）
TIER_TEXT = {"接口": "api", "界面": "ui", "埋点": "track", "视觉": "visual"}


def latest_table(version="1.8.1"):
    files = sorted(glob.glob(os.path.join(DOCS, "测试用例表-%s-*.xlsx" % version)))
    return files[-1] if files else ""


def col_index(ws, name):
    for cell in ws[1]:
        if str(cell.value or "").strip() == name:
            return cell.column
    return None


def norm(v):
    return str(v or "").strip()


def split_reqs(raw):
    """需求出处列 → 编号数组。

    表里可能是 `REQ-311-05`、`REQ-311-02、REQ-311-04`，也可能因范围外写 `—`。
    分隔符容忍顿号/逗号/分号/空格/换行——评审手填时不会总用同一种。
    """
    text = norm(raw)
    if not text or text in ("—", "-", "–"):
        return []
    for sep in ("、", ",", "，", ";", "；", "\n", " "):
        text = text.replace(sep, "|")
    return [p.strip() for p in text.split("|") if p.strip()]


def split_param(raw):
    """参数组列 → key。表里写 `default（默认样本）`，取括号前的 key。"""
    text = norm(raw)
    if not text:
        return ""
    for cut in ("（", "("):
        if cut in text:
            return text.split(cut)[0].strip()
    return text


def parse_assert(raw):
    """断言定义列 → dict。空 = 该行不执行语义断言（会被 --strict 判为问题）。"""
    text = norm(raw)
    if not text:
        return None
    try:
        obj = json.loads(text)
    except Exception as e:  # noqa: BLE001 - 要把原始内容回给用户看
        return {"__error__": "断言定义不是合法 JSON：%s" % e, "__raw__": text[:200]}
    if not isinstance(obj, dict):
        return {"__error__": "断言定义必须是 JSON 对象（形如 {\"type\":\"ui.copy\",...}）", "__raw__": text[:200]}
    return obj


def read(path, strict=False):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        if SHEET not in wb.sheetnames:
            raise SystemExit("用例表缺少工作表「%s」：%s" % (SHEET, path))
        ws = wb[SHEET]
        headers = [norm(c.value) for c in next(ws.iter_rows(min_row=1, max_row=1))]
        idx = {}
        for key, name in COLS.items():
            c = col_index(ws, name)
            if c is None:
                raise SystemExit(
                    "用例表缺少列「%s」。表头必须含：%s\n（列按名字定位，请不要删列或改列名；"
                    "新增列不影响读取）" % (name, "、".join(COLS.values()))
                )
            idx[key] = c
        for key, name in OPTIONAL_COLS.items():
            idx[key] = col_index(ws, name)

        cases = []
        skipped = []
        for row_no, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
            def get(key):
                c = idx[key]
                return row[c - 1] if c and c - 1 < len(row) else None

            cid = norm(get("id"))
            if not cid:
                # 分组标题行（【模块】/ 章节行）与空行：没有编号，正常跳过
                skipped.append({"row": row_no, "why": "分组标题行或空行"})
                continue
            if cid == "-" or "-" not in cid:
                skipped.append({"row": row_no, "why": "编号不合规（应形如 AI-001）：%s" % cid[:40]})
                continue

            tier_raw = norm(get("tier"))
            rec = {
                "id": cid,
                "title": norm(get("title")),
                "module": norm(get("module")),
                "reqs": split_reqs(get("reqs")),
                "tier": TIER_TEXT.get(tier_raw, tier_raw.lower() if tier_raw else ""),
                "prio": norm(get("prio")) or "P1",
                "param": split_param(get("param")),
                "assert": parse_assert(get("assert")),
                "row": row_no,
                "flags": [],
                **{k: norm(get(k)) for k in OPTIONAL_COLS},
            }
            if not rec["reqs"]:
                rec["flags"].append("out-of-scope")
            cases.append(rec)
    finally:
        wb.close()

    problems = validate(cases)
    return {
        "file": os.path.relpath(path, ROOT).replace("\\", "/"),
        "headers": headers,
        "cases": cases,
        "skipped": skipped,
        "problems": problems,
    }


def validate(cases):
    """表内自洽性：这些错误继续往下传，会在生成 spec 时变成难懂的报错。"""
    problems = []
    seen_titles = {}
    for c in cases:
        at = "第 %d 行 %s" % (c["row"], c["id"])
        a = c["assert"]
        mode = c.get("executionMode") or "script"
        if mode not in ("agent", "script", "manual"):
            problems.append("%s：执行模式不合法" % at)
        if a is None and mode == "script":
            problems.append("%s：断言定义为空（只跑链路不验语义的用例不允许进入清单）" % at)
        elif a is not None and "__error__" in a:
            problems.append("%s：%s" % (at, a["__error__"]))
        elif a is not None and not a.get("type"):
            problems.append("%s：断言定义缺少 type" % at)
        if c["tier"] not in ("api", "ui", "track", "visual"):
            problems.append("%s：端层「%s」不认识（应为 接口/界面/埋点/视觉）" % (at, c["tier"]))
        if not c["title"]:
            problems.append("%s：用例标题为空" % at)
        key = (c["id"], c["param"])
        if key in seen_titles:
            problems.append("%s：同一编号同一参数组出现两次（第 %d 行与第 %d 行）"
                            % (at, seen_titles[key], c["row"]))
        else:
            seen_titles[key] = c["row"]
    return problems


def main(argv=None):
    ap = argparse.ArgumentParser(description="读回测试用例表（输出 JSON 到 stdout）")
    ap.add_argument("--file", help="指定 xlsx；缺省取 docs 下 1.8.1 最新一份")
    ap.add_argument("--version", default="1.8.1")
    ap.add_argument("--strict", action="store_true", help="表内有问题时退出码 1")
    args = ap.parse_args(argv)

    path = args.file or latest_table(args.version)
    if not path:
        raise SystemExit("找不到用例表：docs/测试用例表-%s-*.xlsx（先跑 npm run table:build）" % args.version)
    if not os.path.isabs(path):
        path = os.path.join(ROOT, path)
    if not os.path.exists(path):
        raise SystemExit("用例表不存在：%s" % path)

    doc = read(path, strict=args.strict)
    sys.stdout.write(json.dumps(doc, ensure_ascii=False))
    if args.strict and doc["problems"]:
        for p in doc["problems"]:
            print(p, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
