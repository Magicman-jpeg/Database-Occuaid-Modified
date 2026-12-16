#!/usr/bin/env python3
"""Build downloads/OccuAid_GC_Pack.zip: the paper, screenshots, scripts and database files in tidy folders.

Standard library only. Run from anywhere:  python3 tools/build_download_pack.py
Run tools/build_word_docs.py and docs/paper/build_paper.py first so the Word files are current.
The zip has the same bytes on every run (fixed timestamps). App code and tests are not included.
"""
import glob
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "downloads", "OccuAid_GC_Pack.zip")

README = """OccuAid download pack
=====================

Paper/
  Occuaid_Paper.docx         The research paper with its figures. Open in Microsoft Word.

Paper-Screenshots/
  01-login.png ... 20-staff-accounts.png   The 20 app screenshots used in the paper. Open in any image viewer.
  FIGURES_INDEX.md           Caption and screen name of each picture. Open in Notepad.

Scripts/
  OccuAid_Defense_Script.docx           The 10-minute defense script with the Q&A and checklist. Open in Word.
  OccuAid_Presentation_Script_6min.docx The ready-to-read 6-minute script (two 3-minute parts). Open in Word.
  OccuAid_Setup_Guide.docx              How to run the app. Open in Word.

Database/
  OccuAid_ERD.png            The ERD (table diagram) as a picture. Open in any image viewer.
  OccuAid_ERD.svg            Same picture, sharp at any zoom. Open in a web browser.
  OccuAid_ERD.drawio         Editable diagram for draw.io.
  OccuAid_ERD_paste.xml      The same diagram as text. Copy it all and paste it on the draw.io canvas.
  OccuAid_ERD_drawio.sql     SQL for draw.io's SQL import.
  OccuAid_ERD.mmd            Mermaid text. Paste it into draw.io or mermaid.live.
  ERD.md                     The diagram with the data dictionary. Open in Notepad.
  CRUD.md                    Each action with its route, roles and SQL. Open in Notepad.
  OccuAid_ERD_and_CRUD.docx  ERD and CRUD together in one Word file.

Open the ERD in draw.io (diagrams.net):
  1. Go to app.diagrams.net and choose File > Open from > Device. Pick OccuAid_ERD.drawio.
  2. Or open OccuAid_ERD_paste.xml in Notepad, copy everything, click the draw.io canvas and press Ctrl+V.
  3. For the SQL file use Arrange > Insert > Advanced > SQL and paste the text of OccuAid_ERD_drawio.sql.
"""

# (folder in the zip, [repo paths])
LAYOUT = [
    ("Paper", ["docs/paper/Occuaid_Paper.docx"]),
    ("Paper-Screenshots", sorted(glob.glob(os.path.join(ROOT, "paper-screenshots", "*.png")))
     + [os.path.join(ROOT, "paper-screenshots", "FIGURES_INDEX.md")]),
    ("Scripts", ["OccuAid_Defense_Script.docx", "OccuAid_Presentation_Script_6min.docx", "OccuAid_Setup_Guide.docx"]),
    ("Database", ["database/OccuAid_ERD.png", "database/OccuAid_ERD.svg", "database/OccuAid_ERD.drawio",
                  "database/OccuAid_ERD_paste.xml", "database/OccuAid_ERD_drawio.sql", "database/OccuAid_ERD.mmd",
                  "database/ERD.md", "database/CRUD.md", "OccuAid_ERD_and_CRUD.docx"]),
]


def entries():
    """Yield (name in zip, repo path) for every file in the pack."""
    for folder, paths in LAYOUT:
        for p in paths:
            full = p if os.path.isabs(p) else os.path.join(ROOT, p)
            if not os.path.isfile(full):
                raise FileNotFoundError(full)
            yield folder + "/" + os.path.basename(full), full


def add(z, name, data):
    zi = zipfile.ZipInfo(name, date_time=(2024, 1, 1, 0, 0, 0))
    zi.compress_type = zipfile.ZIP_DEFLATED
    z.writestr(zi, data)


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        add(z, "README.txt", README.encode("utf-8"))
        for name, full in entries():
            with open(full, "rb") as f:
                add(z, name, f.read())
    print("wrote", OUT, "(%d KB)" % (os.path.getsize(OUT) // 1024))


if __name__ == "__main__":
    main()
