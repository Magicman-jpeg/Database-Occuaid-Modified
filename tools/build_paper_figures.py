#!/usr/bin/env python3
"""Writes the two drawn figures of the paper as SVG (standard library only, deterministic):
  docs/paper/figures/architecture.svg   browser, server side and storage in the three ways OccuAid runs
  docs/paper/figures/placement-matrix.svg   Patient Placement Restrictions (condition, age and sex against room types)

The simplified ERD comes from `python3 tools/build_erd.py --paper`. All SVG files are turned into PNG for the
paper by `node tools/render_svgs.cjs` (headless Chromium). Run from anywhere: python3 tools/build_paper_figures.py
"""
import os
from xml.sax.saxutils import escape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "paper", "figures")
FONT = "Times New Roman, Liberation Serif, serif"


def svg_open(w, h):
    return ['<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d" font-family="%s">' % (w, h, w, h, FONT),
            '<defs><marker id="a" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#333333"/></marker></defs>',
            '<rect width="100%" height="100%" fill="#FFFFFF"/>']


def box(out, x, y, w, h, lines, fill, stroke, bold_first=True, size=22):
    out.append('<rect x="%d" y="%d" width="%d" height="%d" rx="8" fill="%s" stroke="%s" stroke-width="2.5"/>' % (x, y, w, h, fill, stroke))
    n = len(lines)
    lh = size + 6
    y0 = y + (h - lh * n) / 2 + size - 2
    for i, t in enumerate(lines):
        wt = "bold" if (i == 0 and bold_first) else "normal"
        out.append('<text x="%d" y="%d" font-size="%d" font-weight="%s" text-anchor="middle" fill="#111111">%s</text>' % (x + w / 2, y0 + i * lh, size, wt, escape(t)))


def arrow(out, x1, y1, x2, y2, label=None, dash=False, lx=0, ly=0):
    d = ' stroke-dasharray="8 6"' if dash else ""
    out.append('<line x1="%d" y1="%d" x2="%d" y2="%d" stroke="#333333" stroke-width="2.5"%s marker-end="url(#a)"/>' % (x1, y1, x2, y2, d))
    if label:
        out.append('<text x="%d" y="%d" font-size="20" fill="#333333">%s</text>' % (lx, ly, escape(label)))


def architecture():
    w, h = 660, 650
    o = svg_open(w, h)
    box(o, 20, 14, 620, 112, ["Browser (any device)", "Admitting Staff, Supervisor Nurse,", "Administrative Officer", "Screens built with HTML, CSS and JavaScript"], "#EAF0FA", "#2F5496")
    cols = [20, 238, 456]
    cw = 184
    top = [
        ["PHP backend", "Rules run on", "the server"],
        ["Vercel serverless", "function (Node.js)", "Rules run on", "the server"],
        ["No backend server", "Hosted on GitHub", "Pages. Rules run", "in the browser"],
    ]
    bottom = [
        ["SQLite database", "local file", "MySQL file written", "but never run"],
        ["Upstash Redis", "shared storage:", "one data store", "for all devices"],
        ["Browser storage", "independent in", "each browser,", "not shared"],
    ]
    tags = ["API Mode", "Shared Mode", "Store Mode"]
    for i, x in enumerate(cols):
        arrow(o, x + cw // 2, 126, x + cw // 2, 206)
        o.append('<text x="%d" y="%d" font-size="18" font-style="italic" fill="#333333">%s</text>' % (x + cw // 2 + 10, 172, tags[i]))
        box(o, x, 208, cw, 130, top[i], "#FDF1E3", "#B45F06", size=19)
        arrow(o, x + cw // 2, 338, x + cw // 2, 410)
        box(o, x, 412, cw, 150, bottom[i], "#EAF5EA", "#2E7D32", size=19)
    for i, t in enumerate(["The modes offer similar functions and rules,", "but differ in storage, sharing and security."]):
        o.append('<text x="%d" y="%d" font-size="20" text-anchor="middle" fill="#333333">%s</text>' % (w // 2, 598 + i * 24, t))
    o.append("</svg>")
    return "\n".join(o) + "\n"


def placement_matrix():
    """Grayscale table: which room types each patient condition may use (php/allocation.php, docs/store.js)."""
    w = 900
    cols = [(0, 230), (230, 320), (550, 350)]  # x offset, width
    head = ["Patient Condition", "Eligible Room Types", "Additional Restrictions"]
    rows = [
        (["Stable (19 and over)"], ["Male Ward or Female Ward", "(matching sex), Semi-Private,", "Private"], ["Pediatric wards are not offered."]),
        (["Stable (18 and under)"], ["Male or Female Pediatric Ward", "(matching sex), Semi-Private,", "Private"], ["Adult Male Ward and Female Ward", "are blocked."]),
        (["Critical"], ["ICU Three-Bed, Private"], ["Not ICU Single or Isolation.", "No Ward or Semi-Private."]),
        (["Contagious"], ["Isolation, Private"], ["No Ward, Semi-Private or ICU."]),
        (["Contagious and Critical"], ["ICU Single, Private"], ["Not ICU Three-Bed or Isolation.", "No Ward or Semi-Private."]),
    ]
    size, lh, pad = 16, 22, 8
    hh = 36
    heights = [max(len(c) for c in r) * lh + 2 * pad for r in rows]
    note_h = 36
    h = hh + sum(heights) + note_h + 4
    o = svg_open(w, h)
    y = 2
    o.append('<rect x="2" y="%d" width="%d" height="%d" fill="#D9D9D9" stroke="#000000" stroke-width="1.5"/>' % (y, w - 4, hh))
    for (cx, cw), t in zip(cols, head):
        o.append('<text x="%d" y="%d" font-size="%d" font-weight="bold" fill="#000000">%s</text>' % (cx + 12, y + 27, size, escape(t)))
    y += hh
    for r, rh in zip(rows, heights):
        o.append('<rect x="2" y="%d" width="%d" height="%d" fill="#FFFFFF" stroke="#000000" stroke-width="1.5"/>' % (y, w - 4, rh))
        for ci, ((cx, cw), lines) in enumerate(zip(cols, r)):
            for li, t in enumerate(lines):
                wt = "bold" if ci == 0 else "normal"
                o.append('<text x="%d" y="%d" font-size="%d" font-weight="%s" fill="#000000">%s</text>' % (cx + 12, y + pad + 16 + li * lh, size, wt, escape(t)))
        y += rh
    o.append('<rect x="2" y="%d" width="%d" height="%d" fill="#F2F2F2" stroke="#000000" stroke-width="1.5"/>' % (y, w - 4, note_h))
    o.append('<text x="12" y="%d" font-size="%d" fill="#000000">Every room must be active, not under maintenance, and have a free bed.</text>' % (y + 24, size))
    for cx, _ in cols[1:]:
        o.append('<line x1="%d" y1="2" x2="%d" y2="%d" stroke="#000000" stroke-width="1.5"/>' % (cx, cx, y))
    o.append("</svg>")
    return "\n".join(o) + "\n"


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, text in (("architecture.svg", architecture()), ("placement-matrix.svg", placement_matrix())):
        with open(os.path.join(OUT, name), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        print("wrote docs/paper/figures/" + name)


if __name__ == "__main__":
    main()
