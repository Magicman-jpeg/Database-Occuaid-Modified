#!/usr/bin/env python3
"""Convert SETUP_GUIDE.md and DEFENSE_SCRIPT.md into Word (.docx) files.

Standard library only: each .docx is hand-written OOXML inside a zip.
Supported Markdown: # headings, paragraphs, **bold**, `code`, [text](url),
bullet / numbered / checkbox lists (one nested level), tables, fenced code
blocks and --- rules (skipped).

Run from anywhere:  python3 tools/build_word_docs.py
Output (repo root): OccuAid_Setup_Guide.docx, OccuAid_Defense_Script.docx
"""
import os
import re
import zipfile
from xml.sax.saxutils import escape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JOBS = [
    ("SETUP_GUIDE.md", "OccuAid_Setup_Guide.docx"),
    ("DEFENSE_SCRIPT.md", "OccuAid_Defense_Script.docx"),
]

PAGE_W, PAGE_H, MARGIN = 12240, 15840, 1440  # US Letter, 1 inch margins
CONTENT_W = PAGE_W - 2 * MARGIN
HEAD_FILL = "D9E2F3"
CODE_FILL = "F2F2F2"
BORDER = "808080"

NS = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"')


class Doc:
    """Collects body XML and hyperlink relationships for one document."""

    def __init__(self):
        self.body = []
        self.links = []  # (rId, url)

    def link_id(self, url):
        rid = "rIdL%d" % (len(self.links) + 1)
        self.links.append((rid, url))
        return rid


# ---------- inline text ----------

INLINE = re.compile(r"\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)")


def t(text):
    return '<w:t xml:space="preserve">%s</w:t>' % escape(text)


def run(text, bold=False, code=False, link=False, size=None):
    pr = ""
    if link:
        pr += '<w:rStyle w:val="Hyperlink"/>'
    if code:
        pr += ('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>'
               '<w:shd w:val="clear" w:color="auto" w:fill="%s"/>' % CODE_FILL)
    if bold:
        pr += "<w:b/>"
    if size:
        pr += '<w:sz w:val="%d"/><w:szCs w:val="%d"/>' % (size, size)
    return "<w:r>%s%s</w:r>" % ("<w:rPr>%s</w:rPr>" % pr if pr else "", t(text))


def inline(doc, text, bold=False, size=None):
    """Turn Markdown inline text into runs."""
    out = []
    pos = 0
    for m in INLINE.finditer(text):
        if m.start() > pos:
            out.append(run(text[pos:m.start()], bold=bold, size=size))
        if m.group(1) is not None:
            out.append(inline(doc, m.group(1), bold=True, size=size))
        elif m.group(2) is not None:
            out.append(run(m.group(2), bold=bold, code=True, size=size))
        else:
            rid = doc.link_id(m.group(4))
            out.append('<w:hyperlink r:id="%s">%s</w:hyperlink>'
                       % (rid, run(m.group(3), bold=bold, link=True, size=size)))
        pos = m.end()
    if pos < len(text):
        out.append(run(text[pos:], bold=bold, size=size))
    return "".join(out)


def plain(text):
    """Visible text of a Markdown inline string (used for table widths)."""
    return INLINE.sub(lambda m: m.group(1) or m.group(2) or m.group(3), text)


# ---------- blocks ----------

def para(runs, style=None, ppr=""):
    pr = ""
    if style:
        pr += '<w:pStyle w:val="%s"/>' % style
    pr += ppr
    return "<w:p>%s%s</w:p>" % ("<w:pPr>%s</w:pPr>" % pr if pr else "", runs)


def list_item(doc, marker, text, level):
    left = 360 + 360 * level
    ind = '<w:ind w:left="%d" w:hanging="360"/>' % left
    tabs = '<w:tabs><w:tab w:val="left" w:pos="%d"/></w:tabs>' % left
    runs = run(marker) + "<w:r><w:tab/></w:r>" + inline(doc, text)
    return para(runs, "ListItem", tabs + ind)


def code_block(lines):
    out = []
    for line in lines:
        r = ('<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>'
             '<w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>%s</w:r>' % t(line if line else " "))
        out.append(para(r, "CodeBlock"))
    return "".join(out)


def table(doc, rows):
    ncols = max(len(r) for r in rows)
    rows = [r + [""] * (ncols - len(r)) for r in rows]
    weights = []
    for c in range(ncols):
        lens = [len(plain(r[c])) for r in rows]
        avg = sum(lens) / len(lens)
        weights.append(min(max(avg, len(plain(rows[0][c])) * 0.6, 8), 55))
    total = sum(weights)
    widths = [int(CONTENT_W * w / total) for w in weights]
    widths[-1] += CONTENT_W - sum(widths)
    b = "".join('<w:%s w:val="single" w:sz="4" w:space="0" w:color="%s"/>' % (e, BORDER)
                for e in ("top", "left", "bottom", "right", "insideH", "insideV"))
    x = ['<w:tbl><w:tblPr><w:tblW w:w="%d" w:type="dxa"/><w:tblBorders>%s</w:tblBorders>'
         '<w:tblLayout w:type="fixed"/>'
         '<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/>'
         '<w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar>'
         '</w:tblPr>' % (CONTENT_W, b)]
    x.append("<w:tblGrid>%s</w:tblGrid>" % "".join('<w:gridCol w:w="%d"/>' % w for w in widths))
    for ri, r in enumerate(rows):
        head = ri == 0
        trpr = "<w:cantSplit/>" + ("<w:tblHeader/>" if head else "")
        x.append("<w:tr><w:trPr>%s</w:trPr>" % trpr)
        for ci, cell in enumerate(r):
            shade = '<w:shd w:val="clear" w:color="auto" w:fill="%s"/>' % HEAD_FILL if head else ""
            runs = inline(doc, cell, bold=head, size=20)
            x.append('<w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/>%s</w:tcPr>%s</w:tc>'
                     % (widths[ci], shade, para(runs, "TableText")))
        x.append("</w:tr>")
    x.append("</w:tbl>")
    # A paragraph after a table keeps Word from gluing it to the next block.
    x.append(para("", "TableText"))
    return "".join(x)


def split_row(line):
    cells = line.strip().strip("|").split("|")
    return [c.strip() for c in cells]


def convert(md_text, doc):
    lines = md_text.split("\n")
    i = 0
    title_done = False
    para_buf = []

    def flush():
        if para_buf:
            doc.body.append(para(inline(doc, " ".join(para_buf)), "BodyText"))
            para_buf.clear()

    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            flush()
            i += 1
            continue
        if stripped.startswith("```"):
            flush()
            i += 1
            block = []
            while i < len(lines) and not lines[i].strip().startswith("```"):
                block.append(lines[i])
                i += 1
            i += 1
            doc.body.append(code_block(block))
            continue
        m = re.match(r"^(#{1,4}) (.*)$", line)
        if m:
            flush()
            level = len(m.group(1))
            text = m.group(2)
            if level == 1 and not title_done:
                doc.body.append(para(inline(doc, text), "Title"))
                title_done = True
            else:
                style = "Heading%d" % max(1, min(level - 1, 3))
                doc.body.append(para(inline(doc, text), style))
            i += 1
            continue
        if re.match(r"^-{3,}$", stripped):
            flush()
            i += 1
            continue
        if stripped.startswith("|"):
            flush()
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                cells = split_row(lines[i])
                if not all(re.match(r"^:?-+:?$", c) for c in cells):
                    rows.append(cells)
                i += 1
            doc.body.append(table(doc, rows))
            continue
        m = re.match(r"^(\s*)- \[( |x)\] (.*)$", line)
        if m:
            flush()
            marker = "\u2611" if m.group(2) == "x" else "\u2610"
            doc.body.append(list_item(doc, marker, m.group(3), 0))
            i += 1
            continue
        m = re.match(r"^(\s*)- (.*)$", line)
        if m:
            flush()
            level = 1 if len(m.group(1)) >= 2 else 0
            doc.body.append(list_item(doc, "\u2022" if level == 0 else "\u2013", m.group(2), level))
            i += 1
            continue
        m = re.match(r"^(\d+)\. (.*)$", line)
        if m:
            flush()
            doc.body.append(list_item(doc, m.group(1) + ".", m.group(2), 0))
            i += 1
            continue
        para_buf.append(stripped)
        i += 1
    flush()


# ---------- package parts ----------

def style_xml(sid, name, based="Normal", nxt=None, ppr="", rpr="", ptype="paragraph", extra=""):
    return ('<w:style w:type="%s" w:styleId="%s"><w:name w:val="%s"/>%s%s%s'
            '<w:qFormat/>%s%s</w:style>' % (
                ptype, sid, name,
                '<w:basedOn w:val="%s"/>' % based if based else "",
                '<w:next w:val="%s"/>' % nxt if nxt else "",
                extra,
                "<w:pPr>%s</w:pPr>" % ppr if ppr else "",
                "<w:rPr>%s</w:rPr>" % rpr if rpr else ""))


def styles_xml():
    font = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>'
    head_font = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>'
    s = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles %s>' % NS,
         '<w:docDefaults><w:rPrDefault><w:rPr>%s<w:sz w:val="22"/><w:szCs w:val="22"/>'
         '<w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>'
         '<w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' % font,
         '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>',
         '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont">'
         '<w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>',
         style_xml("BodyText", "Body Text"),
         style_xml("Title", "Title", nxt="BodyText",
                   ppr='<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="6" w:color="2F5496"/></w:pBdr>'
                       '<w:spacing w:before="0" w:after="360"/>',
                   rpr=head_font + '<w:b/><w:color w:val="1F3864"/><w:sz w:val="56"/><w:szCs w:val="56"/>'),
         style_xml("Heading1", "heading 1", nxt="BodyText",
                   ppr='<w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/>',
                   rpr=head_font + '<w:b/><w:color w:val="1F3864"/><w:sz w:val="36"/><w:szCs w:val="36"/>'),
         style_xml("Heading2", "heading 2", nxt="BodyText",
                   ppr='<w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="100"/><w:outlineLvl w:val="1"/>',
                   rpr=head_font + '<w:b/><w:color w:val="2F5496"/><w:sz w:val="30"/><w:szCs w:val="30"/>'),
         style_xml("Heading3", "heading 3", nxt="BodyText",
                   ppr='<w:keepNext/><w:keepLines/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="2"/>',
                   rpr=head_font + '<w:b/><w:color w:val="2F5496"/><w:sz w:val="26"/><w:szCs w:val="26"/>'),
         style_xml("ListItem", "List Item", ppr='<w:spacing w:after="80"/>'),
         style_xml("TableText", "Table Text", ppr='<w:spacing w:before="0" w:after="0" w:line="252" w:lineRule="auto"/>',
                   rpr='<w:sz w:val="20"/><w:szCs w:val="20"/>'),
         style_xml("CodeBlock", "Code Block",
                   ppr='<w:keepLines/><w:shd w:val="clear" w:color="auto" w:fill="%s"/>'
                       '<w:spacing w:before="0" w:after="0" w:line="252" w:lineRule="auto"/>'
                       '<w:ind w:left="240" w:right="240"/>' % CODE_FILL,
                   rpr='<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/>'),
         style_xml("Hyperlink", "Hyperlink", based="DefaultParagraphFont", ptype="character",
                   rpr='<w:color w:val="0563C1"/><w:u w:val="single"/>'),
         style_xml("Footer", "footer", ppr='<w:jc w:val="center"/><w:spacing w:after="0"/>',
                   rpr='<w:sz w:val="18"/><w:color w:val="595959"/>'),
         "</w:styles>"]
    return "".join(s)


def footer_xml():
    def fld(instr):
        return ('<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
                '<w:r><w:instrText xml:space="preserve"> %s </w:instrText></w:r>'
                '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r>'
                '<w:r><w:fldChar w:fldCharType="end"/></w:r>' % instr)
    body = '<w:r><w:t xml:space="preserve">Page </w:t></w:r>' + fld("PAGE")
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr %s>%s</w:ftr>'
            % (NS, para(body, "Footer")))


def document_xml(doc):
    sect = ('<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/>'
            '<w:pgSz w:w="%d" w:h="%d"/>'
            '<w:pgMar w:top="%d" w:right="%d" w:bottom="%d" w:left="%d" w:header="708" w:footer="708" w:gutter="0"/>'
            '</w:sectPr>' % (PAGE_W, PAGE_H, MARGIN, MARGIN, MARGIN, MARGIN))
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document %s><w:body>%s%s</w:body></w:document>'
            % (NS, "".join(doc.body), sect))


def rels_xml(doc):
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    r = ['<Relationship Id="rIdStyles" Type="%s/styles" Target="styles.xml"/>' % rel,
         '<Relationship Id="rIdFooter" Type="%s/footer" Target="footer1.xml"/>' % rel]
    for rid, url in doc.links:
        r.append('<Relationship Id="%s" Type="%s/hyperlink" Target="%s" TargetMode="External"/>'
                 % (rid, rel, escape(url, {'"': "&quot;"})))
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">%s</Relationships>'
            % "".join(r))


CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    '</Types>')

ROOT_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    '</Relationships>')


def core_xml(title):
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
            'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>%s</dc:title><dc:creator>OccuAid</dc:creator>'
            '</cp:coreProperties>' % escape(title))


def build(md_name, docx_name):
    with open(os.path.join(ROOT, md_name), encoding="utf-8") as f:
        text = f.read()
    doc = Doc()
    convert(text, doc)
    title = text.split("\n", 1)[0].lstrip("# ").strip()
    out = os.path.join(ROOT, docx_name)
    parts = [
        ("[Content_Types].xml", CONTENT_TYPES),
        ("_rels/.rels", ROOT_RELS),
        ("docProps/core.xml", core_xml(title)),
        ("word/document.xml", document_xml(doc)),
        ("word/styles.xml", styles_xml()),
        ("word/footer1.xml", footer_xml()),
        ("word/_rels/document.xml.rels", rels_xml(doc)),
    ]
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in parts:
            zi = zipfile.ZipInfo(name, date_time=(2024, 1, 1, 0, 0, 0))  # same bytes on every run
            zi.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(zi, data.encode("utf-8"))
    return out


def main():
    for md, docx in JOBS:
        print("wrote", build(md, docx))


if __name__ == "__main__":
    main()
