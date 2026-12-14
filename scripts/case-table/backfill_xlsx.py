#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把批次结果回填到测试用例表。

数据源只有一份：`docs/results-<版本>.json`（由 scripts/sync-registry.mjs 写入，
它已经处理了参数化多实例的合并判定）。本脚本不再解析 Playwright 原始报告，
避免两套归并规则各算各的。

回写口径（2026-12-07 加固）：
  - 状态三列照旧：执行状态 / 执行结果 / 备注；
  - 新增四列旁证：执行批次 / 耗时(ms) / 证据 / 错误指纹 —— 评审不用再去 reports/runs 里翻；
  - 「执行历史」页按 `(批次, 用例编号)` 追加，**不改写历史结论**，同一批次重跑只补不重；
  - 先写临时文件再 os.replace，避免评审开着 Excel 时把表写坏。

为什么不再往「备注」里追「批次 xxx」：备注是人工写的，机器追加会让它无限增长，
也分不清哪句是人写的。批次信息改由独立列与历史页承载。

用法：
    python scripts/case-table/backfill_xlsx.py
    python scripts/case-table/backfill_xlsx.py --xlsx docs/测试用例表-1.8.1-20261204.xlsx
    python scripts/case-table/backfill_xlsx.py --results docs/results-1.8.1.json --dry-run
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys
import hashlib
import time
from contextlib import contextmanager
from copy import copy
from datetime import datetime

from openpyxl import load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill


def cell_text(value):
    """Excel 单元格不接受控制字符。

    Playwright 的失败信息里常带 \\x0b、\\x07 这类格式化控制符，直接写入会抛
    IllegalCharacterError，把整轮回写打断（表现为「Excel 回写失败」，
    但测试其实已经跑完）。这里统一清掉非法字符，保留换行与制表。
    """
    if value is None:
        return None
    text = ILLEGAL_CHARACTERS_RE.sub("", str(value))
    text = "".join(ch for ch in text if ch in "\n\t" or ord(ch) >= 32)
    return text or None

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DOCS = os.path.join(ROOT, "docs")

def definition_hash(path):
    from read_xlsx import read
    doc = read(path)
    if doc["problems"]:
        raise ValueError("；".join(doc["problems"]))
    fields = ["id", "title", "module", "reqs", "tier", "prio", "param", "assert", "preconditions", "steps", "inputs", "expected", "model", "dimension", "paramData", "executionMode", "sideEffectsText", "verificationText"]
    rows = []
    for row in doc["cases"]:
        out = {k: row.get(k) if row.get(k) is not None else "" for k in fields}
        for k in ("model", "paramData"):
            if out[k]:
                out[k] = json.loads(out[k])
        rows.append(out)
    rows.sort(key=lambda r: r["id"] + "|" + r["param"])
    data = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode("utf-8")).hexdigest()

# 读不出 PID 的锁（空文件、写坏的锁）超过这个时长才当残留：宁可多等，也不抢别人的锁
LOCK_ASSUME_STALE_SECONDS = 3600


def _pid_alive(pid):
    """PID 是否还在。权限不足一律按「活着」处理——不能因为查不到就抢锁。"""
    if not pid or pid <= 0:
        return False
    if os.name == "nt":
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return kernel32.GetLastError() == 5  # ERROR_ACCESS_DENIED：进程在，只是权限不同
        try:
            code = ctypes.c_ulong()
            return bool(kernel32.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == 259
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _lock_owner(lock):
    try:
        with open(lock, encoding="ascii", errors="ignore") as f:
            return int((f.read() or "0").strip() or 0)
    except (OSError, ValueError):
        return 0


def _lock_is_stale(lock):
    """锁是不是上一次进程中断后留下的。

    判据一：锁里记的 PID 已经不存在。
    判据二：读不出 PID 时看 mtime，超过 LOCK_ASSUME_STALE_SECONDS 才当残留。
    """
    pid = _lock_owner(lock)
    if pid:
        return not _pid_alive(pid)
    try:
        return time.time() - os.path.getmtime(lock) > LOCK_ASSUME_STALE_SECONDS
    except OSError:
        return False


def _clear_stale_lock(lock):
    """把残留锁挪开，再让调用方重新建锁。

    用 os.replace 而不是 os.unlink：本机某些 Windows 环境下 DeleteFile 会被拦掉且不报错
    （qa-automation/.venv 的 python 就是这样，unlink 返回成功但文件还在），rename 不受影响。
    挪走时不删原文件而是覆盖上一次的 .stale，最多留一份，不会越积越多。
    """
    try:
        os.replace(lock, lock + ".stale")
    except OSError as e:
        raise SystemExit("残留锁清理失败：%s（%s）" % (lock, e))
    try:
        os.unlink(lock + ".stale")
    except OSError:
        pass  # 删不掉也不影响拿锁，下次覆盖同一份


@contextmanager
def table_lock(path):
    lock = path + ".qa.lock"
    fd = None
    for _ in range(2):
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            break
        except FileExistsError:
            pid = _lock_owner(lock)
            if not _lock_is_stale(lock):
                raise SystemExit(
                    "用例表正在被另一个进程写入：%s（PID %s）。稍后重试；确认没有进程在写时可手工删除该锁"
                    % (os.path.relpath(lock, ROOT), pid or "未知")
                )
            print("清理残留锁 %s（PID %s 已退出）" % (os.path.relpath(lock, ROOT), pid or "未知"), file=sys.stderr)
            _clear_stale_lock(lock)
    if fd is None:
        raise SystemExit("两次尝试都没拿到用例表写锁：%s，请稍后重试" % os.path.relpath(lock, ROOT))
    try:
        os.write(fd, str(os.getpid()).encode("ascii"))
        yield
    finally:
        os.close(fd)
        # 只删自己的锁：万一中途被判定残留并挪走，别把别人新建的锁删掉
        if _lock_owner(lock) == os.getpid():
            # 与 _clear_stale_lock 同理：本机 unlink 可能返回成功但文件还在，
            # 先改名再删，删不掉的那份下次会被同名覆盖，不会越积越多。
            try:
                os.replace(lock, lock + ".stale")
            except OSError:
                pass
            else:
                try:
                    os.unlink(lock + ".stale")
                except OSError:
                    pass
RESULT_STYLE = {
    "PASS": ("C6EFCE", "006100"),
    "FAIL": ("FFC7CE", "9C0006"),
    "SKIP": ("FFEB9C", "9C5700"),
    "BLOCKED": ("FCE4D6", "833C0B"),
    "INCONCLUSIVE": ("FFF2CC", "7F6000"),
    "未执行": ("EDEDED", "595959"),
}
TEXT = {
    "PASS": "PASS",
    "FAIL": "FAIL",
    "SKIP": "SKIP",
    "BLOCKED": "BLOCKED",
    "INCONCLUSIVE": "INCONCLUSIVE",
    "NOT_RUN": "未执行",
}

EXTRA_COLUMNS = [
    ("执行批次", 16),
    ("耗时(ms)", 10),
    ("证据", 46),
    ("错误指纹", 40),
]
HISTORY = "执行历史"
HISTORY_HEADERS = ["批次", "用例编号", "结果", "耗时(ms)", "证据", "错误指纹", "记录时间"]


def task_relative_evidence(xlsx, evidence):
    """证据列只允许任务目录内的相对路径。

    绝对路径既暴露本机目录，也会让表格换机器后全部失效；`..` 越界一律丢弃。
    返回 (相对路径列表, 可点击目标)。多份证据共用同一目录时链接到目录，否则链第一份。
    """
    base = os.path.dirname(os.path.abspath(xlsx))
    rels = []
    for item in evidence or []:
        if not isinstance(item, str) or not item.strip():
            continue
        absolute = os.path.abspath(item if os.path.isabs(item) else os.path.join(base, item))
        try:
            rel = os.path.relpath(absolute, base)
        except ValueError:
            continue
        if rel == ".." or rel.startswith(".." + os.sep) or os.path.isabs(rel):
            continue
        rels.append(rel.replace("\\", "/"))
    rels = list(dict.fromkeys(rels))
    if not rels:
        return [], None
    if len(rels) == 1:
        return rels, rels[0]
    common = os.path.commonpath(rels).replace("\\", "/")
    if common and not os.path.isdir(os.path.join(base, common)):
        common = os.path.dirname(common)
    return rels, common or rels[0]


def result_text(rec):
    """执行结果列：逐条预期对比实际值，失败归因单独一行；没有实际值就明说。"""
    lines = []
    actuals = rec.get("actual")
    if isinstance(actuals, list) and actuals:
        for item in actuals:
            if not isinstance(item, dict):
                continue
            expected = "未记录" if item.get("expected") is None else str(item.get("expected"))
            actual = "未记录实际值" if item.get("actual") is None else str(item.get("actual"))
            passed = item.get("passed")
            conclusion = "PASS" if passed is True else "FAIL" if passed is False else "INCONCLUSIVE"
            lines.append("%s 期望：%s 实际：%s 结论：%s" % (item.get("expectedId") or "?", expected, actual, conclusion))
    else:
        lines.append("未记录实际值（结论：%s）" % (str(rec.get("result") or "").strip() or "未执行"))
    if str(rec.get("result") or "").strip() == "FAIL":
        attribution = rec.get("attribution") or {}
        label = attribution.get("classification") or "待归因"
        status = attribution.get("status") or ("PENDING" if not attribution else "")
        lines.append("归因：%s%s" % (label, "（%s）" % status if status else ""))
    return "\n".join(lines)


def latest_xlsx(version):
    files = sorted(glob.glob(os.path.join(DOCS, "测试用例表-%s-*.xlsx" % version)))
    return files[-1] if files else ""


def load_results(path):
    with open(path, "r", encoding="utf-8") as f:
        doc = json.load(f)
    return doc.get("cases") or {}


def col_index(ws, name):
    for cell in ws[1]:
        if str(cell.value or "").strip() == name:
            return cell.column
    raise SystemExit("表头缺少列：%s" % name)


def ensure_columns(ws):
    """补齐旁证列；表头样式沿用最后一列，宽度按内容给。"""
    existing = {str(c.value or "").strip(): c.column for c in ws[1]}
    last = ws.max_column
    ref = ws.cell(row=1, column=last)
    for name, width in EXTRA_COLUMNS:
        if name in existing:
            continue
        last += 1
        cell = ws.cell(row=1, column=last)
        cell.value = name
        if ref.has_style:
            cell._style = copy(ref._style)
        ws.column_dimensions[cell.column_letter].width = width
        existing[name] = last
    return existing


def ensure_history(wb):
    if HISTORY in wb.sheetnames:
        ws = wb[HISTORY]
    else:
        ws = wb.create_sheet(HISTORY)
        ws.append(HISTORY_HEADERS)
        for c in range(1, len(HISTORY_HEADERS) + 1):
            cell = ws.cell(row=1, column=c)
            cell.font = Font(size=10, bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="2F5597")
            cell.alignment = Alignment(horizontal="center", vertical="center")
        widths = [16, 14, 10, 10, 40, 36, 20]
        for i, w in enumerate(widths, start=1):
            ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = w
        ws.freeze_panes = "A2"
    seen = set()
    for row in ws.iter_rows(min_row=2, values_only=True):
        if row and row[0] and row[1]:
            seen.add((str(row[0]), str(row[1])))
    return ws, seen


def save_atomic(wb, path):
    tmp = path + ".%s.tmp" % os.getpid()
    try:
        wb.save(tmp)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


DATA_HEADERS = ["用例编号", "数据引用", "类型", "数据来源", "期望条数", "实际条数", "缺失字段", "状态", "原因"]


def write_data_readiness(wb, path):
    """U4 数据预检单独成表：受控引用池与本地样本池必须能区分，缺数据不是产品 FAIL。"""
    if not path or not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as handle:
        doc = json.load(handle)
    checks = doc.get("checks") or []
    if not checks:
        return
    if "测试数据预检" in wb.sheetnames:
        del wb["测试数据预检"]
    ws = wb.create_sheet("测试数据预检")
    ws.append(DATA_HEADERS)
    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="FCE4D6")
    for check in checks:
        source = check.get("source") or ""
        if source == "referenceProviders":
            source = "受控引用池（引用配置）"
        elif source:
            source = "本地样本池（samples.json）"
        ws.append([check.get("caseId", ""), check.get("referenceId", ""), check.get("kind", ""), source,
                   check.get("expectedCount", ""), check.get("actualCount", ""),
                   "、".join(check.get("missingFields") or []), check.get("status", ""), check.get("reason", "")])
    widths = [16, 20, 12, 26, 10, 10, 24, 10, 50]
    for index, width in enumerate(widths, start=1):
        ws.column_dimensions[ws.cell(1, index).column_letter].width = width
    ws.freeze_panes = "A2"


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--xlsx", help="默认取 docs 下同版本最新一份")
    ap.add_argument("--results", help="默认 docs/results-<版本>.json")
    ap.add_argument("--version", default="1.8.1")
    ap.add_argument("--run", help="只回填该批次结果")
    ap.add_argument("--expected-definition")
    ap.add_argument("--snapshot")
    ap.add_argument("--data-readiness", help="可选：data-readiness.json，用于生成「测试数据预检」工作表")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--reset-missing", action="store_true",
                    help="本次结果里没有的用例标为「未执行」并清空批次列（默认保留上次结果）")
    args = ap.parse_args(argv)

    xlsx = args.xlsx or latest_xlsx(args.version)
    if not xlsx or not os.path.exists(xlsx):
        raise SystemExit("找不到用例表：%s（先跑 npm run table:build）" % xlsx)
    results_path = args.results or os.path.join(DOCS, "results-%s.json" % args.version)
    if not os.path.exists(results_path):
        raise SystemExit("找不到结果文件：%s（先跑 npm run sync:results 或 qa:run）" % results_path)

    cases = load_results(results_path)
    if args.run:
        cases = {k: v for k, v in cases.items() if v.get("runId") == args.run}
        if not cases:
            raise SystemExit("没有该批次的结果，拒绝空回填：%s" % args.run)
    if args.expected_definition:
        if not args.snapshot or definition_hash(args.snapshot) != args.expected_definition or definition_hash(xlsx) != args.expected_definition:
            raise SystemExit("原表或快照的用例定义已变化，拒绝回写")
    if args.dry_run:
        return apply_results(args, xlsx, cases)
    with table_lock(xlsx):
        return apply_results(args, xlsx, cases)


def apply_results(args, xlsx, cases):
    if args.expected_definition and definition_hash(xlsx) != args.expected_definition:
        raise SystemExit("加锁后检测到原表定义变化，拒绝覆盖")
    wb = load_workbook(xlsx)
    ws = wb["用例总表"]
    write_data_readiness(wb, getattr(args, "data_readiness", None))
    cols = ensure_columns(ws)
    c_status = col_index(ws, "执行状态")
    c_result = col_index(ws, "执行结果")
    c_id = col_index(ws, "用例编号")
    c_batch = cols["执行批次"]
    c_cost = cols["耗时(ms)"]
    c_evidence = cols["证据"]
    c_error = cols["错误指纹"]

    hist, hist_seen = ensure_history(wb)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    stats = {}
    changed = 0
    missing = 0
    appended = 0
    for row in range(2, ws.max_row + 1):
        cid = str(ws.cell(row=row, column=c_id).value or "").strip()
        if not cid or "-" not in cid:
            continue  # 分组行
        rec = cases.get(cid)
        if not rec:
            missing += 1
            if args.reset_missing:
                cell = ws.cell(row=row, column=c_status)
                if cell.value != "未执行":
                    cell.value = "未执行"
                    cell.fill = PatternFill("solid", fgColor=RESULT_STYLE["未执行"][0])
                    cell.font = Font(size=10, bold=True, color=RESULT_STYLE["未执行"][1])
                    changed += 1
                for c in (c_result, c_batch, c_cost, c_evidence, c_error):
                    ws.cell(row=row, column=c).value = None
            continue
        state = TEXT.get(str(rec.get("result") or "").strip(), "未执行")
        run_id = rec.get("runId") or ""
        at = (rec.get("at") or "")[:19].replace("T", " ")
        stats[state] = stats.get(state, 0) + 1

        cell = ws.cell(row=row, column=c_status)
        if cell.value != state:
            cell.value = state
            changed += 1
        cell.fill = PatternFill("solid", fgColor=RESULT_STYLE.get(state, RESULT_STYLE["未执行"])[0])
        cell.font = Font(size=10, bold=True, color=RESULT_STYLE.get(state, RESULT_STYLE["未执行"])[1])

        # 执行批次只放批次 ID 与时间；执行结果改为「期望 vs 实际」的事实对比。
        if run_id:
            # 没有执行时间时不能留下尾部空格；批次列的值要能被精确检索。
            ws.cell(row=row, column=c_batch).value = ("%s %s" % (run_id, at)).strip()
        else:
            ws.cell(row=row, column=c_batch).value = None
        ws.cell(row=row, column=c_result).value = cell_text(result_text(rec))
        ws.cell(row=row, column=c_result).alignment = Alignment(wrap_text=True, vertical="top")
        duration = rec.get("durationMs")
        ws.cell(row=row, column=c_cost).value = int(duration) if duration else None
        rels, target = task_relative_evidence(xlsx, rec.get("evidence") or [])
        evidence_cell = ws.cell(row=row, column=c_evidence)
        evidence_cell.value = cell_text("\n".join(rels)) if rels else None
        if rels and target:
            # openpyxl 的相对超链接以工作簿所在目录为基准，正好对应任务目录。
            evidence_cell.hyperlink = target
            evidence_cell.font = Font(size=10, color="0563C1", underline="single")
        else:
            evidence_cell.hyperlink = None
        ws.cell(row=row, column=c_error).value = cell_text(rec.get("error"))
        for c in (c_evidence, c_error):
            ws.cell(row=row, column=c).alignment = Alignment(wrap_text=True, vertical="top")

        # 历史页：同一批次只记一次，重跑回填不会把历史写重
        if run_id and (run_id, cid) not in hist_seen:
            hist.append([
                run_id, cid, state,
                int(duration) if duration else None,
                cell_text("\n".join(rels)) if rels else None,
                cell_text(rec.get("error")),
                at or now,
            ])
            hist_seen.add((run_id, cid))
            appended += 1

    print("%s：%d 行，状态变更 %d 行；结果缺失 %d 行；历史新增 %d 行"
          % (os.path.relpath(xlsx, ROOT), ws.max_row - 1, changed, missing, appended))
    print("  " + " / ".join("%s %d" % (k, v) for k, v in sorted(stats.items())))
    if args.dry_run:
        print("（--dry-run：未保存）")
        return 0
    if args.expected_definition and definition_hash(xlsx) != args.expected_definition:
        raise SystemExit("保存前检测到原表定义变化，拒绝覆盖")
    save_atomic(wb, xlsx)
    wb.close()
    print("已写回 %s" % os.path.relpath(xlsx, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
