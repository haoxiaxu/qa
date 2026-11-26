import sys, re, json, zipfile
from docx import Document

path = r"D:\KEC1.8.2\科创成果转化集市研发项目1.8.1.docx"
doc = Document(path)

out = []
for p in doc.paragraphs:
    t = p.text.strip()
    if not t:
        continue
    style = p.style.name if p.style is not None else ""
    out.append((style, t))

print(f"TOTAL_PARAGRAPHS={len(out)}")
print(f"TABLES={len(doc.tables)}")
print("=" * 80)

# 只打印标题层级，先看文档骨架
for style, t in out:
    if "Heading" in style or re.match(r"^\d+(\.\d+)*\s", t) or re.match(r"^第[一二三四五六七八九十]+", t):
        print(f"[{style}] {t[:120]}")
