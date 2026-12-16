#!/usr/bin/env python3
"""Writes the two drawn figures of the paper as SVG (standard library only, deterministic):
  docs/paper/figures/architecture.svg   browser, server side and storage in the three ways OccuAid runs
  docs/paper/figures/flow.svg           register, assign, move and discharge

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
        ["PHP backend", "(reference)", "Rules run on", "the server"],
        ["Vercel function", "(JavaScript)", "Rules run on", "the server"],
        ["No server", "(GitHub Pages)", "Rules run in", "the browser"],
    ]
    bottom = [
        ["Database", "SQLite, local.", "MySQL file written", "but never run"],
        ["Upstash Redis", "one shared copy", "for all devices"],
        ["Browser", "storage", "One copy per", "browser"],
    ]
    tags = ["API mode", "Shared mode", "Store mode"]
    for i, x in enumerate(cols):
        arrow(o, x + cw // 2, 126, x + cw // 2, 206)
        o.append('<text x="%d" y="%d" font-size="20" font-style="italic" fill="#333333">%s</text>' % (x + cw // 2 + 10, 172, tags[i]))
        box(o, x, 208, cw, 130, top[i], "#FDF1E3", "#B45F06")
        arrow(o, x + cw // 2, 338, x + cw // 2, 410)
        box(o, x, 412, cw, 150, bottom[i], "#EAF5EA", "#2E7D32")
    for i, t in enumerate(["Every mode shows the same screens and", "applies the same placement rules."]):
        o.append('<text x="%d" y="%d" font-size="20" text-anchor="middle" fill="#333333">%s</text>' % (w // 2, 598 + i * 24, t))
    o.append("</svg>")
    return "\n".join(o) + "\n"


def flow():
    w, h = 660, 820
    o = svg_open(w, h)
    steps = [
        (["1. Check availability", "Admitting Staff"], "#EAF0FA", "#2F5496"),
        (["2. Go-signal", "Supervisor Nurse"], "#F4ECF7", "#7B3F8F"),
        (["3. Duplicate check, then register", "Admitting Staff, Awaiting Placement"], "#EAF0FA", "#2F5496"),
        (["4. Assign room, then bed", "Supervisor Nurse, Admitted"], "#F4ECF7", "#7B3F8F"),
        (["5. Move (optional)", "Condition reassessed, old record kept"], "#F4ECF7", "#7B3F8F"),
        (["6. Discharge", "Bed becomes available again"], "#F4ECF7", "#7B3F8F"),
    ]
    bw, bh, gap = 410, 78, 38
    x = 30
    y = 16
    ys = []
    for lines, fill, stroke in steps:
        box(o, x, y, bw, bh, lines, fill, stroke)
        ys.append(y)
        y += bh + gap
    for i in range(len(steps) - 1):
        arrow(o, x + bw // 2, ys[i] + bh, x + bw // 2, ys[i + 1])
    # No suitable room: hold or decline (side branch from step 2).
    box(o, 480, ys[1] + 4, 170, 70, ["No suitable room", "Hold or decline"], "#FDF1E3", "#B45F06", size=17)
    arrow(o, x + bw, ys[1] + bh // 2, 480, ys[1] + bh // 2, dash=True)
    # Move loops back to placement is optional: skip arrow from step 4 to 6 on the right.
    ex = x + bw + 28
    o.append('<path d="M %d %d L %d %d L %d %d L %d %d" fill="none" stroke="#333333" stroke-width="2.5" stroke-dasharray="8 6" marker-end="url(#a)"/>' % (x + bw, ys[3] + bh // 2, ex + 60, ys[3] + bh // 2, ex + 60, ys[5] + bh // 2, x + bw, ys[5] + bh // 2))
    # Pricing note and officer.
    box(o, 30, y - 8, 610, 80, ["Pricing is discussed outside OccuAid.", "The Administrative Officer keeps rooms and beds up to date."], "#F2F2F2", "#888888", bold_first=False, size=19)
    o.append("</svg>")
    return "\n".join(o) + "\n"


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, text in (("architecture.svg", architecture()), ("flow.svg", flow())):
        with open(os.path.join(OUT, name), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        print("wrote docs/paper/figures/" + name)


if __name__ == "__main__":
    main()
