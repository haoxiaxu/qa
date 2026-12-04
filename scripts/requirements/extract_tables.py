#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从需求文档的 Word 表格里提取埋点表，产出 docs/requirements/1.8.1.tables.json。

## 为什么单独一个脚本
3.7.1 运营埋点的需求正文是**跨页大表**。把它转成纯文本之后，列边界彻底丢失
（"触发时机"一格常写成多行），任何按行数硬切的解析都会错位——实测直接把
EVT-01/EVT-02 的 module/page 串位、公共属性只剩零星几条。

Word 表格本身是有列的，读表格就完全没有歧义。所以：**表格走 Python 读 docx，
其余正文走纯文本**，两边各取所长。产物是一份 JSON 快照，让 Node 侧的
`scripts/req-index.mjs` 只读文件、不 spawn 子进程（门禁脚本要保持纯读）。

## 用法
    python scripts/case-table/../requirements/extract_tables.py     # 见下方实际路径
    npm run req:tables

默认读 `../科创成果转化集市研发项目1.8.1.docx`，也可用第一个参数指定路径。

## 产出结构
    {
      "attributes": [{ "name": "用户标识", "field": "user_id", "note": "登录用户唯一账号" }],
      "events":     [{ "module": "首页", "page": "首页", "trigger": "进入首页 ；点击快速入口",
                       "attrs": "是否点击、首屏停留时长", "usage": "识别用户习惯" }]
    }

退出码：0 = 成功；1 = 找不到文档、没装 python-docx、或表格结构变了（会说明缺哪张表）
"""
from __future__ import annotations

import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_DOCX = os.path.join(os.path.dirname(ROOT), "科创成果转化集市研发项目1.8.1.docx")
OUT = os.path.join(ROOT, "docs", "requirements", "1.8.1.tables.json")

# 表头首列 → 归类。需求文档里只有这两张表承载埋点内容。
ATTR_HEADER = "公共属性"
EVENT_HEADER = "埋点模块"


def cell_text(cell):
    """单元格文本：Word 里同一格内的换行提成「；」，与纯文本提取口径一致。"""
    return cell.text.strip().replace("\n", "；")


def main(argv=None):
    argv = argv or sys.argv[1:]
    docx_path = argv[0] if argv else DEFAULT_DOCX

    if not os.path.exists(docx_path):
        print("✗ 找不到需求文档：%s" % docx_path, file=sys.stderr)
        print("  埋点表必须从 Word 表格读取（纯文本会丢列边界）。", file=sys.stderr)
        return 1

    try:
        import docx  # noqa: F401
    except ImportError:
        print("✗ 缺少 python-docx：pip install python-docx", file=sys.stderr)
        return 1

    import docx

    document = docx.Document(docx_path)
    out = {"attributes": [], "events": []}

    for table in document.tables:
        if not table.rows:
            continue
        head = [c.text.strip() for c in table.rows[0].cells]
        if not head:
            continue

        if head[0] == ATTR_HEADER:
            for row in table.rows[1:]:
                cells = [cell_text(c) for c in row.cells]
                if not any(cells):
                    continue
                out["attributes"].append(
                    {
                        "name": cells[0],
                        "field": cells[1] if len(cells) > 1 else "",
                        "note": cells[2] if len(cells) > 2 else "",
                    }
                )
        elif head[0] == EVENT_HEADER:
            for row in table.rows[1:]:
                cells = [cell_text(c) for c in row.cells]
                if not any(cells):
                    continue
                out["events"].append(
                    {
                        "module": cells[0],
                        "page": cells[1] if len(cells) > 1 else "",
                        "trigger": cells[2] if len(cells) > 2 else "",
                        "attrs": cells[3] if len(cells) > 3 else "",
                        "usage": cells[4] if len(cells) > 4 else "",
                    }
                )

    # 结构校验：需求文档若改了表头，宁可报错也不要产出一份残缺快照
    if not out["attributes"]:
        print("✗ 没找到「%s」表：埋点公共属性无法编号" % ATTR_HEADER, file=sys.stderr)
        return 1
    if not out["events"]:
        print("✗ 没找到「%s」事件表：埋点事件无法编号" % EVENT_HEADER, file=sys.stderr)
        return 1

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print("埋点表快照已生成：%s" % os.path.relpath(OUT, ROOT))
    print("  公共属性 %d 条 / 埋点事件 %d 条" % (len(out["attributes"]), len(out["events"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
