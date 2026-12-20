#!/usr/bin/env python3
"""Build docs/paper/Occuaid_Paper.docx: the condensed OccuAid manuscript (two columns, Times New Roman).

Standard library only: the .docx is hand-written OOXML inside a zip, with PNG figures embedded.
Test numbers are read from docs/paper/test-results.txt (the saved output of the real runs). Table rows
that cite a named check fail the build if that check is missing from the file, and the per-suite totals
must match the counted PASS lines.

Run:  python3 docs/paper/build_paper.py          (writes the .docx and prints word and page estimates)
The old, longer builder is in git history. Figures: docs/paper/figures/ (see tools/build_paper_figures.py,
tools/build_erd.py --paper, tools/render_svgs.cjs) and paper-screenshots/ (tools/capture_screenshots.cjs).
"""
import math
import os
import re
import struct
import sys
import zipfile
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
OUT_DOCX = os.path.join(HERE, "Occuaid_Paper.docx")
RESULTS = os.path.join(HERE, "test-results.txt")
FIG_DIR = os.path.join(HERE, "figures")
SHOT_DIR = os.path.join(REPO, "paper-screenshots")

COUNTS = {}  # (suite, PASS or FAIL) -> number of check lines, filled by load_results

TITLE = "OccuAid: A Web-based Hospital Room and Bed Management System"

DEPT = "Department of Computer and Information Sciences"
UNIV = "Polytechnic University of the Philippines"
CITY = "Quezon City, Philippines"
# One list, in reading order (alphabetical by surname). The grid has two blocks per row.
# To add or drop an author, add or delete one line here. The email may be None (the line is then left out).
AUTHORS = [
    ("Marie Antoinette P. Alpuerto", "netalpuerto09@gmail.com"),
    ("Jay Clifferson P. Arevalo", "jaycliffersonarevalo81@gmail.com"),
    ("Christopher Z. Balana", "christopherzbalana@iskolarngbayan.pup.edu.ph"),
    ("Fiona Lei B. Bravo", "leifiona21@gmail.com"),
    ("Victor G. Quirit III", "victor.quiritiii@gmail.com"),
]

KEYWORDS = "hospital bed management, room allocation, role-based access, admission records, web application"

REFERENCES = [
    "J.-N. Kim and I.-H. Oh, \"Optimizing hospital bed capacity and resource allocation using inflow and outflow indices for effective healthcare management,\" INQUIRY: J. Health Care Org., Provision, Financing, vol. 61, 2024, doi: 10.1177/00469580241304244.",
    "J. D. Siegel, E. Rhinehart, M. Jackson, L. Chiarello, and the Healthcare Infection Control Practices Advisory Committee, \"2007 Guideline for Isolation Precautions: Preventing Transmission of Infectious Agents in Health Care Settings,\" CDC, Atlanta, GA, USA, 2007 (last updated Jul. 2019).",
    "S. Banerjee, \"IoT-based smart hospital management system: Real-time patient monitoring, resource allocation, and workflow automation,\" Int. J. Res. Appl. Sci. Eng. Technol. (IJRASET), vol. 14, pp. 3550\u20133555, 2026, doi: 10.22214/ijraset.2026.84167.",
    "T. W. Araya and A. Mengsteab, \"Designing web-based library management system,\" Int. J. Eng. Res. Technol. (IJERT), vol. 9, no. 10, pp. 272\u2013277, Oct. 2020, doi: 10.17577/IJERTV9IS100131.",
    "R. T. Fielding, \"Architectural styles and the design of network-based software architectures,\" Ph.D. dissertation, Dept. Inf. Comput. Sci., Univ. California, Irvine, CA, USA, 2000.",
    "SQLite, \"SQLite Documentation.\" [Online]. Available: https://www.sqlite.org/docs.html (accessed Dec. 20, 2026).",
    "The PHP Group, \"PHP Manual: PHP Data Objects (PDO).\" [Online]. Available: https://www.php.net/manual/en/book.pdo.php (accessed Dec. 20, 2026).",
    "S. Tilkov and S. Vinoski, \"Node.js: Using JavaScript to build high-performance network programs,\" IEEE Internet Comput., vol. 14, no. 6, pp. 80\u201383, Nov./Dec. 2010.",
    "Mozilla Developer Network, \"Fetch API,\" MDN Web Docs. [Online]. Available: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API (accessed Dec. 20, 2026).",
    "E. F. Codd, \"A relational model of data for large shared data banks,\" Commun. ACM, vol. 13, no. 6, pp. 377\u2013387, Jun. 1970.",
    "C. J. Date, An Introduction to Database Systems, 8th ed. Boston, MA, USA: Addison-Wesley, 2004.",
    "I. Hickson et al., \"Web Storage (Second Edition),\" W3C Recommendation, Apr. 19, 2016. [Online]. Available: https://www.w3.org/TR/webstorage/",
    "G. J. Myers, C. Sandler, and T. Badgett, The Art of Software Testing, 3rd ed. Hoboken, NJ, USA: John Wiley & Sons, 2011.",
    "M. A. Umar, \"A study of software testing: Categories, levels, techniques, and types,\" TechRxiv, preprint, 2020, doi: 10.36227/techrxiv.12578714.v1.",
]


# ------------------------------------------------------------------
# Test results
# ------------------------------------------------------------------
def load_results():
    """Parse test-results.txt into {(suite, check name): PASS or FAIL}.

    A line "--- <command>" starts a suite. Lines before the first header are the PHP check scripts
    (policy, demo reset, schema, staff migration). Each suite's PASS/FAIL count must match its own
    "N passed, M failed" total line.
    """
    res = {}
    counts = {}
    totals = {}
    suite = "policy"
    with open(RESULTS, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            m = re.match(r"^--- (?:node )?tests/(\S+?)(?:\.test\.mjs)?(?: .*)?$", line)
            if m:
                suite = m.group(1)
                continue
            m = re.match(r"^(\d+) passed, (\d+) failed", line)
            if m:
                totals[suite] = (int(m.group(1)), int(m.group(2)))
                continue
            m = re.match(r"^(PASS|FAIL)\s+(.*)$", line)
            if m:
                key = (suite, m.group(2).strip())
                counts[(suite, m.group(1))] = counts.get((suite, m.group(1)), 0) + 1
                if res.get(key) != "FAIL":
                    res[key] = m.group(1)
    COUNTS.clear()
    COUNTS.update(counts)
    for s, (p, fl) in totals.items():
        got = (counts.get((s, "PASS"), 0), counts.get((s, "FAIL"), 0))
        if got != (p, fl):
            raise ValueError("suite %s: file lists %d/%d but total line says %d/%d" % (s, got[0], got[1], p, fl))
    if any(st == "FAIL" for (_, st) in counts):
        raise ValueError("test-results.txt contains FAIL lines; the paper must not report them as passing")
    return res


def actual(res, suite, name):
    try:
        return res[(suite, name)]
    except KeyError:
        raise KeyError("check not found in test-results.txt: %s / %s" % (suite, name))


def num(n):
    return "{:,}".format(n)


# ------------------------------------------------------------------
# Content
# ------------------------------------------------------------------
def build_content(res):
    c = lambda s: COUNTS.get((s, "PASS"), 0)
    http_suites = ["rbac", "validation", "workflow", "rooms-admin", "reset", "demo-seed", "audit", "staff"]
    php_http = sum(c(s) for s in http_suites)
    scripts = c("policy")
    store, shared, audio, e2e = c("store"), c("shared"), c("audio"), c("e2e.browser.cjs")
    unit = store + scripts + audio
    system = shared + e2e
    auto = php_http + scripts + store + shared + audio
    stats = {"php_http": php_http, "scripts": scripts, "store": store, "shared": shared, "audio": audio, "e2e": e2e,
             "auto": auto}

    # Named checks cited in Table 4. The build stops if one is missing from test-results.txt.
    cases = [
        ("T1", "Sign-in comes first", "Summary asked for with no session", "Refused (401)", "rbac",
         "GET /api/summary: unauthenticated is 401"),
        ("T2", "Room before bed", "Assign with no room chosen", "Refused (422)", "workflow",
         "assign without room is 422 (room first)"),
        ("T3", "Taken bed", "Assign a bed that is occupied", "Blocked (409)", "workflow",
         "occupied bed is a hard block (409)"),
        ("T4", "Ward matches sex", "Adult woman, Male Ward", "Blocked", "workflow",
         "adult woman in the Male Ward is blocked"),
        ("T5", "Critical patient", "Critical patient, Semi-Private room", "Blocked", "workflow",
         "critical patient cannot be placed in SP-3"),
        ("T6", "Duplicate warning", "Same name and birth date", "Warning (409)", "validation",
         "exact name and birth date match (case differs, other contact): 409 duplicate_patient with the exact warning text"),
        ("T7", "Move keeps history", "Move a patient", "Old record kept", "workflow",
         "history: old placement MOVED with ended_at, new ACTIVE, same admission"),
        ("T8", "Two users, one bed", "Two assigns at once, PHP backend", "One succeeds", "workflow",
         "two simultaneous assigns to one bed: exactly one succeeds (5 rounds)"),
        ("T9", "Shared bed race", "Two assigns at once, shared function (simulated Redis)", "One succeeds", "shared",
         "bed race: exactly one assignment wins"),
    ]
    rows4 = [(cid, cond, exp, actual(res, suite, key)) for cid, _purpose, cond, exp, suite, key in cases]
    rows4 = [(a, b, c_, "Pass" if d == "PASS" else "FAIL") for a, b, c_, d in rows4]

    abstract = (
        "Hospital admission desks often assign rooms and beds by hand, which slows admissions and invites mistakes, "
        "such as placing a contagious patient beside a weak one. This paper presents OccuAid, a web application that "
        "helps three roles with separate duties. Admitting Staff check free rooms and beds and register patients, the "
        "Supervisor Nurse assigns, moves and discharges them, and the Administrative Officer manages the rooms and "
        "approves staff accounts. All three can read the record of every step. The system "
        "holds 32 rooms with 68 beds and checks each placement against rules on patient condition, age and sex. It warns "
        "about duplicate patient records, locks sign-in after five failed logins and writes every action to an audit log. "
        "OccuAid runs in three configurations: a PHP backend with a local SQLite database, a shared Vercel function with "
        "Upstash Redis storage, and a browser-only version in which each browser keeps its own independent storage. In "
        "total, %s individual checks passed (%s in automated test suites and %s in a scripted browser walkthrough). They "
        "were run in local environments: the PHP backend with SQLite, the shared function against a simulated Redis "
        "store, and a scripted browser walkthrough of the browser-only configuration. The MySQL schema was prepared but never executed, the live "
        "Vercel site and a real Upstash database were not tested, no user acceptance test with hospital staff has been "
        "done, and response times were not measured." % (num(auto + e2e), num(auto), num(e2e)))

    B = []
    h1 = lambda t: B.append(("h1", t))
    h2 = lambda t: B.append(("h2", t))
    p = lambda t: B.append(("p", t))
    bl = lambda items: B.append(("bullets", items))
    nl = lambda items: B.append(("numbered", items))

    h1("I. INTRODUCTION")
    p("An admission desk must answer one question many times a day: which room and bed can take this patient right "
      "now? When the answer comes from paper lists, phone calls or memory, admissions slow down and mistakes follow. "
      "A bed may be promised twice, a patient may be put in a ward that does not suit their age or sex, or a contagious "
      "patient may end up next to someone who is weak. Work on hospital capacity shows that knowing how many beds are "
      "free, and how patients flow in and out, is central to running a hospital well [1]. Infection control guidance "
      "also asks hospitals to keep patients who can spread disease apart from those at risk [2]. OccuAid applies this only as an administrative rule, not a clinical "
      "infection-control decision.")
    p("OccuAid is a web application built to reduce this manual work. Its objectives are to:")
    bl(["show staff, at any moment, which rooms and beds are available, nearly full, full or under maintenance;",
        "check every placement against written rules before it is saved;",
        "keep a record of each admission, move and discharge, so that nothing is overwritten."])
    p("The system is built for a hospital with 32 rooms and 68 beds. The rooms include wards for men and for women, "
      "pediatric wards, private and semi-private rooms, intensive care rooms and isolation rooms. OccuAid is a "
      "focused administrative application for rooms and beds, not a hospital information system. It only answers "
      "where a patient is, where a patient can go, and who changed what. It does not diagnose or treat, monitor vital "
      "signs, make medical decisions, or handle billing, payment or appointments. Its three roles have separate "
      "duties ({T:roles}).")
    p("This paper describes the problem, the design, the tests and their results. It also says plainly what has not "
      "been tested.")

    h1("II. BACKGROUND")
    p("OccuAid follows the way an admission is handled in the hospital. Three roles take part, and each one "
      "sees only the screens that belong to the job ({T:roles}). The process has seven steps:")
    nl(["The patient arrives and asks Admitting Staff for admission.",
        "Admitting Staff checks Home and Capacity for free rooms and beds.",
        "Admitting Staff coordinates with the Supervisor Nurse to get a go-signal. This is manual coordination between staff, not an approval function in OccuAid.",
        "If no suitable room exists, the admission is held or declined.",
        "On the go-signal, Admitting Staff discusses pricing with the patient. This happens outside OccuAid, which has no pricing or billing.",
        "Admitting Staff checks for an existing record and registers the patient as Awaiting Placement. The Supervisor Nurse then assigns the room and bed, and later handles moves and discharges.",
        "The Administrative Officer keeps the rooms, beds and amenities up to date."])
    B.append(("table", "roles", "Staff roles", ["Role", "What they do", "What they cannot do"], [
        ["Admitting Staff", "See availability, register patients, review duplicates", "Assign, move or discharge patients"],
        ["Supervisor Nurse", "Assign, move and discharge patients", "Register patients, manage rooms"],
        ["Administrative Officer", "Manage rooms, capacities, amenities and maintenance, approve staff accounts", "See patient records"],
    ], [1250, 2000, 1610]))
    p("All three roles can read the audit log, which lists who did what and when. Its entries use patient codes, but "
      "the log still needs the same care as any other sensitive data. New staff can ask for an account from the "
      "sign-in page, but the Administrative Officer must approve it before the person can sign in.")

    h1("III. LITERATURE REVIEW")
    p("Banerjee describes a smart hospital management system that combines real-time patient monitoring, resource "
      "allocation and workflow automation [3]. Such systems rely on sensors and connected devices, which a small "
      "hospital may not have. OccuAid has no monitoring or sensors. It only tracks rooms and beds, and runs on an "
      "ordinary web browser.")
    p("Beyond hospital systems, Araya and Mengsteab present the design of a web-based library management system [4]. "
      "We use it only as a comparison for developing a web-based system, not as a hospital reference. Their paper moves "
      "from database design to architecture, interface, modules and testing. We use the same order in Section IV. A library tracks books, while a "
      "hospital tracks people, so OccuAid adds placement rules, a duplicate check and an audit trail that a library "
      "does not need.")

    h1("IV. METHODOLOGY")
    p("OccuAid follows a client-server style in which the screen asks and the server answers through a simple, fixed "
      "set of requests [5] in API Mode and Shared Mode. Locally, data is kept in SQLite [6] and reached from PHP through its PDO interface [7]. "
      "The shared version is a small Node.js function [8], and the screens talk to the server with the browser's "
      "fetch feature [9].")

    h2("A. Database Design")
    p("The design has three levels:")
    bl(["Conceptual: patients are admitted, and each admission is placed in beds that belong to rooms. Staff accounts act on them.",
        "Logical: ten tables follow the relational model [10], [11]: Users, Sessions, Login Attempts, Room Types, Rooms, Beds, Patients, Admissions, Placements and Audit Log.",
        "Physical: a SQLite file is used and tested. A MySQL file is written but was never run."])
    p("{F:erd} shows the ten tables as boxes. Each box lists its primary key (PK) and its foreign keys (FK). A line "
      "joins a table to the table it depends on, with 1 on the single side and N on the many side. One user has many "
      "sessions and many audit entries. One room type has many rooms, and one room has many beds. One patient has "
      "many admissions, and one admission has many placements. Admissions and placements also store the user who created them (created_by), so each joins to Users. Login "
      "Attempts is not joined to another table.")
    p("A placement links an admission to a room and a bed. It stores room_id and bed_id together, and both schema files "
      "declare a composite foreign key from them to the bed's own room, so the database rejects a bed that is not in "
      "the stated room. A placement never replaces an earlier one. The Active placement is the patient's current bed. "
      "When a patient moves, the old placement becomes Moved and a new Active one is added. When a patient is "
      "discharged, the last placement becomes Discharged. Moved and Discharged placements are the history.")
    B.append(("fig", "erd", "Entity relationship diagram (keys only)", True, 6.4))

    h2("B. Architecture Design")
    p("The same screens run in three configurations ({F:arch}), with similar functions and rules but different storage "
      "and sharing. In API Mode the browser talks to the PHP backend and a local SQLite database. In Shared Mode the "
      "browser talks to a Vercel serverless function on Node.js, which keeps one shared data store in Upstash Redis, so "
      "every device sees the same rooms. In Store Mode there is no backend server: each browser keeps its own "
      "independent copy using web storage [12], and this is what GitHub Pages hosts. Because Store Mode has no "
      "backend, its browser-side sign-in does not give the security of a backend-authenticated mode. All three are "
      "implemented and were tested locally, but the live Vercel and Upstash deployment was not tested.")
    B.append(("fig", "arch", "Architecture of the three modes", False, 3.3))

    h2("C. Interface Design")
    p("The screens are written in HTML, CSS and JavaScript. Each role sees only its own menu.")
    bl(["Capacity shows every room as a card with its status and one square per bed.",
        "Five failed sign-ins lock the account for 30 seconds, with a visible countdown.",
        "Rules that must never be broken block the action, and the screen says why."])
    p("Two more features protect the records. When Admitting Staff register a patient with the same first name, last "
      "name and birth date as an existing patient, the screen warns and asks for a review. Staff then choose the "
      "existing patient or register a new one, because a match is not automatically the same person. Every action "
      "is written to the audit log with the user's name and "
      "the time in the Philippines.")
    p("{F:capacity} shows the Capacity screen for Admitting Staff. The top bar holds the menu and the sound switch. "
      "Below it are the room type and status filters and the room cards. Each card shows a status (here Near Full "
      "or Available) and a row of filled and empty squares that show which beds are free. Available, Near Full and "
      "Full are calculated from the number of occupied beds, not stored in the database. Under Maintenance comes "
      "from a stored flag on the room.")
    B.append(("fig", "04-capacity", "Capacity screen with room cards and bed squares", False, 3.3))

    h2("D. Module Design")
    p("The system has seven modules ({T:modules}). Room Management covers room information, bed capacity, amenities "
      "and maintenance. Staff account approval is listed under Sign-in and Accounts. Only the Supervisor Nurse "
      "assigns, moves and discharges patients. Admitting Staff register patients but cannot assign rooms, and the "
      "Administrative Officer has no patient or admission screens.")
    B.append(("table", "modules", "Module summary", ["Module", "Purpose", "Main user", "Output"], [
        ["Sign-in and Accounts", "Safe entry, staff registration with approval", "All roles", "Session, pending accounts"],
        ["Capacity", "Show rooms and beds", "All roles", "Room cards"],
        ["Registration", "Add a patient, check duplicates", "Admitting Staff", "Awaiting Placement"],
        ["Placement", "Assign, move and discharge", "Supervisor Nurse", "Bed taken or freed"],
        ["Admissions", "View stays and history only", "Admitting, Nurse", "History view"],
        ["Room Management", "Room info, bed capacity, amenities, maintenance", "Administrative Officer", "Updated rooms"],
        ["Audit Log", "Record each action", "All roles", "Searchable list"],
    ], [1150, 1500, 1100, 1110]))
    p("{F:matrix} shows which room types each patient may use, based on condition (stable, contagious, critical, or "
      "both contagious and critical), age and sex. The rules apply only to rooms that are active, not under "
      "maintenance and have a free bed. Stable patients aged 18 and under use the Pediatric Ward of their sex, and "
      "stable patients aged 19 and over use the adult ward of their sex. Stable patients may also use Semi-Private and "
      "Private rooms. Critical patients use ICU Three-Bed or Private, contagious patients Isolation or Private, "
      "and patients who are both ICU Single or Private. ICU and Isolation are separate categories, and no "
      "contagious or critical patient goes to a Ward or Semi-Private room. A move asks the nurse to review the condition first.")
    B.append(("fig", "matrix", "Patient Placement Restrictions", True, 6.4))

    h1("V. EVALUATION METHOD")
    p("We followed the usual levels of software testing [13], [14]. Each level has its own tests, and every test "
      "prints a PASS or FAIL line that was saved to a file.")
    h2("A. Unit Testing")
    p("The browser rules, four PHP check scripts and the sound module were tested one piece at a time. The scripts "
      "cover the placement rules and deployment settings, the demo reset, the database schema (indexes and the room "
      "and bed foreign key) and the staff and audit migration.")
    h2("B. Integration Testing")
    p("Eight PHP test suites send real requests to the PHP backend and check the answers and the database. They cover "
      "role limits, validation, the admission workflow, room management, demo data, the audit log and staff accounts. "
      "They ran on PHP's built-in web server, and all of them used SQLite.")
    h2("C. System Testing")
    p("The shared function was run behind a small local Node.js HTTP wrapper against a simulated Redis store. A "
      "scripted browser (headless Chromium) then walked through the screens as each role on the browser-storage "
      "configuration. No live Vercel site or real Upstash database was used.")
    h2("D. User Acceptance Testing")
    p("User acceptance testing has not been conducted. No hospital staff or other real users have tried OccuAid. "
      "This is the first thing to do next.")

    h1("VI. EXPERIMENTAL RESULTS")
    p("{T:eval} lists the checks that were run fresh for this paper, and every one passed. In total, %s individual "
      "checks passed: %s in automated test suites and %s in a scripted browser walkthrough. All tests ran in local "
      "environments. The MySQL schema was never executed, and neither the live Vercel site nor a real Upstash database was "
      "tested." % (num(auto + e2e), num(auto), num(e2e)))
    B.append(("table", "eval", "Evaluation summary", ["Level", "What ran", "Checks", "Result"], [
        ["Unit", "Browser rules %s, PHP check scripts %s, sound %s" % (store, scripts, audio), num(unit), "All passed"],
        ["Integration", "Eight PHP suites on SQLite", num(php_http), "All passed"],
        ["System", "Shared function %s, browser walkthrough %s" % (shared, e2e), num(system), "All passed"],
        ["Acceptance", "Not conducted", "0", "Not done"],
    ], [900, 2260, 800, 900]))
    p("These numbers count single checks, not users or patients. A check is one question put to the system, such as "
      "whether a taken bed is refused. Because the same rules run in all three modes, "
      "the in-browser and shared tests repeat many of the questions that the PHP tests ask, which helps show that the "
      "versions agree. The System total includes the %s scripted browser checks, which are not counted among the "
      "%s automated checks." % (num(e2e), num(auto)))
    p("{T:cases} shows nine of the checks by name. They cover sign-in, the room-first rule, hard blocks, the duplicate "
      "warning, move history and two assignments reaching for one bed, on the PHP backend (T8) and on the shared "
      "function with a simulated Redis store (T9).")
    B.append(("table", "cases", "Selected test cases", ["Case", "Condition", "Expected", "Actual"],
              [[a, b, c_, d] for a, b, c_, d in rows4], [520, 2000, 1500, 840]))
    p("The next figures show what staff see. {F:register} is the Register Patient form with the three condition "
      "boxes (Stable, Contagious, Critical) over the patient list. {F:dup} shows duplicate checking, with the warning, "
      "the two choices and the matching patient found in the list.")
    B.append(("fig", "06-register-patient", "Register Patient with three condition choices", False, 3.3))
    B.append(("fig", "08-duplicate-select-existing", "Duplicate checking: choosing an existing patient", False, 3.3))
    p("{F:assign} is the Assign Room step in the nurse's view. A room is picked first, and only then a bed from "
      "that room. In {F:move} the nurse must review the patient's condition before choosing the new room, and the "
      "screen lists only the rooms that suit the patient.")
    B.append(("fig", "12-assign-bed", "Assign Room: room first, then bed", False, 3.3))
    B.append(("fig", "13-move-patient", "Move Patient with condition review", False, 3.3))
    p("{F:history} shows the Admission History of a moved patient. The earlier room is listed under previous "
      "placements and the move is counted, so nothing is lost. {F:rooms} is the Administrative Officer's Room "
      "Management table, with one row per room and its actions.")
    B.append(("fig", "15-view-history", "Admission History with a kept placement", False, 3.3))
    B.append(("fig", "18-room-management", "Room Management for the Administrative Officer", False, 3.3))
    p("The screenshots were taken with simulated data on a computer without internet, so the web font and some "
      "icons are missing.")

    h1("VII. CONCLUSION")
    p("OccuAid brings room and bed tracking, placement rules, duplicate checks, history and an audit log into one web "
      "application for three roles, and it runs in three configurations with similar rules. In total, %s individual "
      "checks passed: %s in automated test suites and %s in a scripted browser walkthrough." % (num(auto + e2e), num(auto), num(e2e)))
    p("There are limits. The MySQL schema was prepared but never executed. The shared configuration was tested only "
      "locally against a simulated Redis store, so the live Vercel site and a real Upstash database are untested. The "
      "browser-only configuration keeps independent storage in each browser, and its sign-in is not real security. No "
      "hospital staff have tested the system, and response times were not measured. Future work is to validate the "
      "backend on MySQL, to test the live deployment, to hold a user acceptance test with hospital staff and to "
      "evaluate performance.")
    return B, abstract, stats


# ------------------------------------------------------------------
# Text helpers: figure and table numbers, citation order
# ------------------------------------------------------------------
FIG_ORDER = []   # keys in order of appearance
TAB_ORDER = []


def assign_numbers(blocks):
    del FIG_ORDER[:], TAB_ORDER[:]
    for b in blocks:
        if b[0] == "fig":
            FIG_ORDER.append(b[1])
        elif b[0] == "table":
            TAB_ORDER.append(b[1])


ALIAS = {"capacity": "04-capacity", "register": "06-register-patient", "dup": "08-duplicate-select-existing",
         "assign": "12-assign-bed", "move": "13-move-patient", "history": "15-view-history", "rooms": "18-room-management"}


def fill_refs(text):
    def f(m):
        kind, key = m.group(1), ALIAS.get(m.group(2), m.group(2))
        if kind == "F":
            return "Fig. %d" % (FIG_ORDER.index(key) + 1)
        return "Table %d" % (TAB_ORDER.index(key) + 1)
    return re.sub(r"\{([FT]):([\w-]+)\}", f, text)


def roman(n):
    return ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"][n - 1]


def block_texts(blocks, abstract):
    """All visible text in reading order, for word counts and citation checks."""
    out = [abstract]
    for b in blocks:
        if b[0] in ("h1", "h2", "p"):
            out.append(fill_refs(b[1]))
        elif b[0] in ("bullets", "numbered"):
            out.extend(fill_refs(x) for x in b[1])
    return out


def check_citations(blocks, abstract):
    seen = []
    for t in block_texts(blocks, abstract):
        for m in re.finditer(r"\[(\d+(?:\]\s*,\s*\[\d+)*)\]", t):
            for n in re.findall(r"\d+", m.group(1)):
                if int(n) not in seen:
                    seen.append(int(n))
    assert seen == list(range(1, len(REFERENCES) + 1)), "first citations are not 1..%d in order: %s" % (len(REFERENCES), seen)


# ------------------------------------------------------------------
# Figures
# ------------------------------------------------------------------
DRAWN = {"erd": "OccuAid_ERD_paper.png", "arch": "architecture.png", "matrix": "placement-matrix.png"}


def fig_path(key):
    """Drawn figures live in docs/paper/figures, screenshots are named by their file in paper-screenshots."""
    p = os.path.join(FIG_DIR, DRAWN[key]) if key in DRAWN else os.path.join(SHOT_DIR, key + ".png")
    if not os.path.exists(p):
        raise FileNotFoundError("figure image not found: " + p)
    return p


def png_size(data):
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    return struct.unpack(">II", data[16:24])


# ------------------------------------------------------------------
# OOXML writer
# ------------------------------------------------------------------
NS = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"')
FONT = "Times New Roman"
SZ_TITLE, SZ_AUTHOR, SZ_BODY, SZ_ABSTRACT, SZ_SMALL = 48, 22, 20, 18, 16  # half-points: 24, 11, 10, 9, 8 pt
COL_W = 4860   # one column in dxa
FULL_W = 10080  # text width in dxa


def rpr(size=SZ_BODY, bold=False, italic=False, smallcaps=False):
    s = '<w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s" w:cs="%s" w:eastAsia="%s"/>' % ((FONT,) * 4)
    if bold:
        s += "<w:b/><w:bCs/>"
    if italic:
        s += "<w:i/><w:iCs/>"
    if smallcaps:
        s += "<w:smallCaps/>"
    return s + '<w:sz w:val="%d"/><w:szCs w:val="%d"/></w:rPr>' % (size, size)


def run(text, **kw):
    parts = text.split("\t")
    inner = '<w:tab/>'.join('<w:t xml:space="preserve">%s</w:t>' % escape(x) for x in parts)
    return "<w:r>%s%s</w:r>" % (rpr(**kw), inner)


def para(runs, jc="both", before=0, after=0, first=0, keep_next=False, left=0, hanging=0, sect="", keep_lines=False):
    ppr = "<w:pPr>"
    if keep_next:
        ppr += "<w:keepNext/>"
    if keep_lines:
        ppr += "<w:keepLines/>"
    ppr += '<w:spacing w:before="%d" w:after="%d" w:line="240" w:lineRule="auto"/>' % (before, after)
    if hanging:
        ppr += '<w:ind w:left="%d" w:hanging="%d"/>' % (left, hanging)
    elif first or left:
        ppr += '<w:ind w:left="%d" w:firstLine="%d"/>' % (left, first)
    ppr += '<w:jc w:val="%s"/>' % jc + sect + "</w:pPr>"
    return "<w:p>%s%s</w:p>" % (ppr, "".join(runs) if isinstance(runs, list) else runs)


def sect_pr(cols, cont):
    s = '<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/>'
    if cont:
        s += '<w:type w:val="continuous"/>'
    s += '<w:pgSz w:w="12240" w:h="15840"/>'
    s += '<w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="540" w:gutter="0"/>'
    s += '<w:cols w:num="2" w:space="360"/>' if cols == 2 else '<w:cols w:num="1"/>'
    return s + "</w:sectPr>"


class Doc:
    def __init__(self):
        self.images = []  # (rId, file name, bytes)

    def image(self, path):
        data = open(path, "rb").read()
        rid = "rIdImg%d" % (len(self.images) + 1)
        self.images.append((rid, "image%d.png" % (len(self.images) + 1), data))
        return rid, data


def picture(doc, path, width_in, alt):
    rid, data = doc.image(path)
    pw, ph = png_size(data)
    cx = int(width_in * 914400)
    cy = int(cx * ph / pw)
    n = len(doc.images)
    a = escape(alt, {'"': "&quot;"})
    drawing = (
        '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="%d" cy="%d"/>'
        '<wp:docPr id="%d" name="Picture %d" descr="%s"/>'
        '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        '<pic:pic><pic:nvPicPr><pic:cNvPr id="%d" name="image%d.png" descr="%s"/><pic:cNvPicPr/></pic:nvPicPr>'
        '<pic:blipFill><a:blip r:embed="%s"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="%d" cy="%d"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>'
        '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
        % (cx, cy, n, n, a, n, n, a, rid, cx, cy))
    return drawing, cy / 914400.0


BORDER = ('<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
          '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
          '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>')


def data_table(head, rows, widths):
    x = ('<w:tbl><w:tblPr><w:tblW w:w="%d" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>%s</w:tblBorders>'
         '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="50" w:type="dxa"/><w:right w:w="50" w:type="dxa"/></w:tblCellMar>'
         '</w:tblPr><w:tblGrid>%s</w:tblGrid>' % (sum(widths), BORDER, "".join('<w:gridCol w:w="%d"/>' % w for w in widths)))
    for ri, row in enumerate([head] + rows):
        x += "<w:tr><w:trPr><w:cantSplit/>%s</w:trPr>" % ("<w:tblHeader/>" if ri == 0 else "")
        for ci, text in enumerate(row):
            shade = '<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>' if ri == 0 else ""
            x += '<w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/>%s</w:tcPr>%s</w:tc>' % (
                widths[ci], shade, para([run(text, size=SZ_SMALL, bold=(ri == 0))], jc="center" if ri == 0 else "left"))
        x += "</w:tr>"
    return x + "</w:tbl>"


def author_table():
    """Two borderless blocks per row, centred. A last single block spans both columns."""
    half = FULL_W // 2

    def block(a):
        name, email = a
        lines = [name, DEPT, UNIV, CITY, email]
        return "".join(para([run(t, size=SZ_AUTHOR, bold=(i == 0))], jc="center", after=0) for i, t in enumerate(lines))

    x = ('<w:tbl><w:tblPr><w:tblW w:w="%d" w:type="dxa"/><w:jc w:val="center"/><w:tblLayout w:type="fixed"/></w:tblPr>'
         '<w:tblGrid><w:gridCol w:w="%d"/><w:gridCol w:w="%d"/></w:tblGrid>' % (FULL_W, half, half))
    i = 0
    while i < len(AUTHORS):
        pair = AUTHORS[i:i + 2]
        x += "<w:tr><w:trPr><w:cantSplit/></w:trPr>"
        if len(pair) == 2:
            for a in pair:
                x += '<w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/></w:tcPr>%s</w:tc>' % (half, block(a) + para([run("", size=8)], after=60))
        else:
            x += '<w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr>%s</w:tc>' % (FULL_W, block(pair[0]))
        x += "</w:tr>"
        i += 2
    return x + "</w:tbl>"


def build_document(doc, blocks, abstract):
    """Returns (document xml, layout list for the page estimate)."""
    body = []
    lay = []  # (kind, ...) used by estimate_pages
    body.append(para([run(TITLE, size=SZ_TITLE, bold=True)], jc="center", after=160))
    lay.append(("single", 2 * 28 + 8))
    body.append(author_table())
    nrows = (len(AUTHORS) + 1) // 2
    lay.append(("single", nrows * (5 * 12.65 + 3)))
    body.append(para([run("", size=4)], jc="left", after=80, sect=sect_pr(1, False)))
    lay.append(("single", 6))

    abs_runs = [run("Abstract: ", size=SZ_ABSTRACT, bold=True, italic=True), run(abstract, size=SZ_ABSTRACT, bold=True, italic=True)]
    body.append(para(abs_runs, after=80))
    lay.append(("text", len("Abstract: " + abstract), 9, 10.4, 4))
    body.append(para([run("Keywords: ", size=SZ_ABSTRACT, bold=True, italic=True), run(KEYWORDS, size=SZ_ABSTRACT, bold=True, italic=True)], after=100))
    lay.append(("text", len("Keywords: " + KEYWORDS), 9, 10.4, 5))

    for b in blocks:
        k = b[0]
        if k == "h1":
            body.append(para([run(b[1], size=SZ_BODY)], jc="center", before=140, after=60, keep_next=True))
            lay.append(("text", len(b[1]), 10, 11.5, 7 + 3))
        elif k == "h2":
            body.append(para([run(b[1], size=SZ_BODY, italic=True)], jc="left", before=80, after=40, keep_next=True))
            lay.append(("text", len(b[1]), 10, 11.5, 4 + 2))
        elif k == "p":
            t = fill_refs(b[1])
            body.append(para([run(t, size=SZ_BODY)], first=200, after=50))
            lay.append(("text", len(t) + 4, 10, 11.5, 2.5))
        elif k in ("bullets", "numbered"):
            for i, item in enumerate(b[1], 1):
                mark = "\u2022" if k == "bullets" else "%d." % i
                t = fill_refs(item)
                body.append(para([run(mark + "\t" + t, size=SZ_BODY)], left=360, hanging=240, after=20))
                lay.append(("text", len(t) + 4, 10, 11.5, 1, 14))
        elif k == "fig":
            _, key, cap, full, width = b
            path = fig_path(key)
            n = FIG_ORDER.index(key) + 1
            alt = "Fig. %d. %s" % (n, cap)
            drawing, h_in = picture(doc, path, width, alt)
            last_sect = ""
            if full:
                # Full-width figure: end the two-column section, put the figure in a one-column section, reopen two columns.
                body.append(para([run("", size=2)], jc="left", sect=sect_pr(2, True)))
                body.append(para(drawing, jc="center", before=60, after=0, keep_next=True))
                body.append(para([run("Fig. %d. %s" % (n, cap), size=SZ_SMALL)], jc="center", before=40, after=100, sect=sect_pr(1, True)))
                lay.append(("single", h_in * 72 + 9.2 + 8))
            else:
                body.append(para(drawing, jc="center", before=60, after=0, keep_next=True))
                body.append(para([run("Fig. %d. %s" % (n, cap), size=SZ_SMALL)], jc="center", before=40, after=100))
                lay.append(("col", h_in * 72 + 3 + 9.2 + 7))
        elif k == "table":
            _, key, cap, head, rows, widths = b
            assert sum(widths) == COL_W, "table %s widths sum to %d, not %d" % (key, sum(widths), COL_W)
            n = TAB_ORDER.index(key) + 1
            body.append(para([run("Table %d. %s" % (n, cap), size=SZ_SMALL)], jc="center", before=100, after=60, keep_next=True))
            lay.append(("col", 9.2 + 7))
            body.append(data_table(head, rows, widths))
            for row in [head] + rows:
                lines = max(math.ceil(len(t) / max(1, (w / 20 - 5) / 3.7)) for t, w in zip(row, widths))
                lay.append(("col", lines * 9.2 + 2))
            body.append(para([run("", size=8)], after=40))
            lay.append(("col", 9.2 + 2))
    body.append(para([run("REFERENCES", size=SZ_BODY)], jc="center", before=140, after=60, keep_next=True))
    lay.append(("text", 10, 10, 11.5, 10))
    for i, r in enumerate(REFERENCES, 1):
        body.append(para([run("[%d]\t%s" % (i, r), size=SZ_SMALL)], left=360, hanging=360, after=30))
        lay.append(("text", len(r) + 5, 8, 9.2, 1.5, 18))
    xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document %s><w:body>%s%s</w:body></w:document>' % (
        NS, "".join(body), sect_pr(2, True))
    return xml, lay


def build_footer():
    r = lambda inner: "<w:r>%s%s</w:r>" % (rpr(size=SZ_ABSTRACT), inner)
    fld = ('<w:p><w:pPr><w:jc w:val="center"/></w:pPr>%s%s%s%s%s</w:p>' % (
        r('<w:fldChar w:fldCharType="begin"/>'), r('<w:instrText xml:space="preserve"> PAGE </w:instrText>'),
        r('<w:fldChar w:fldCharType="separate"/>'), r("<w:t>1</w:t>"), r('<w:fldChar w:fldCharType="end"/>')))
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr %s>%s</w:ftr>' % (NS, fld)


STYLES = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
          '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s" w:cs="%s" w:eastAsia="%s"/>'
          '<w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>'
          '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
          '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>') % ((FONT,) * 4)

CT = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>')
ROOT_RELS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
             '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
             '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
             '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
             '</Relationships>')
CORE = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>%s</dc:title><dc:creator>OccuAid team</dc:creator></cp:coreProperties>' % escape(TITLE))


def doc_rels(doc):
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    r = ['<Relationship Id="rIdStyles" Type="%s/styles" Target="styles.xml"/>' % rel,
         '<Relationship Id="rIdFooter" Type="%s/footer" Target="footer1.xml"/>' % rel]
    r += ['<Relationship Id="%s" Type="%s/image" Target="media/%s"/>' % (rid, rel, name) for rid, name, _ in doc.images]
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">%s</Relationships>' % "".join(r))


def write_docx(doc, document_xml):
    parts = [("[Content_Types].xml", CT), ("_rels/.rels", ROOT_RELS), ("word/document.xml", document_xml),
             ("word/styles.xml", STYLES), ("word/footer1.xml", build_footer()),
             ("word/_rels/document.xml.rels", doc_rels(doc)), ("docProps/core.xml", CORE)]
    with zipfile.ZipFile(OUT_DOCX, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in parts:
            zi = zipfile.ZipInfo(name, date_time=(2024, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(zi, data.encode("utf-8"))
        for rid, name, data in doc.images:
            zi = zipfile.ZipInfo("word/media/" + name, date_time=(2024, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(zi, data)


# ------------------------------------------------------------------
# Estimates (the paper cannot be rendered here, so these are estimates, not Word's own count)
# ------------------------------------------------------------------
CHARS_PER_PT = 0.215  # Times New Roman averages about 0.44 em per character, so 10 pt text fits about 4.4 pt per character


def estimate_pages(lay):
    """Deterministic page estimate. Heights in points. Page body height is 9.5 in (684 pt)."""
    single = 0.0
    column = 0.0
    col_pt = COL_W / 20.0
    for item in lay:
        if item[0] == "single":
            single += item[1]
        elif item[0] == "col":
            column += item[1]
        else:
            _, nchars, size, line_h, after = item[:5]
            indent = item[5] if len(item) > 5 else 0
            per_line = (col_pt - indent) / (size * 0.44)
            column += math.ceil(nchars / per_line) * line_h + after
    ideal = (single + column / 2.0) / 684.0
    return ideal, ideal * 1.06  # second number allows 6 percent for figures and tables that cannot split


def word_count(blocks, abstract, tables_cap=True):
    texts = [TITLE, abstract, "Abstract:", "Keywords: " + KEYWORDS] + block_texts(blocks, abstract)[1:]
    caps = []
    for b in blocks:
        if b[0] == "fig":
            caps.append("Fig. %d. %s" % (FIG_ORDER.index(b[1]) + 1, b[2]))
        elif b[0] == "table":
            caps.append("Table %d. %s" % (TAB_ORDER.index(b[1]) + 1, b[2]))
            caps.extend(" ".join(r) for r in [b[3]] + b[4])
    core = len(" ".join(texts + caps).split())
    refs = len(" ".join(REFERENCES).split())
    return core, refs


def main():
    res = load_results()
    blocks, abstract, stats = build_content(res)
    assign_numbers(blocks)
    check_citations(blocks, abstract)
    doc = Doc()
    xml, lay = build_document(doc, blocks, abstract)
    write_docx(doc, xml)
    core, refs = word_count(blocks, abstract)
    ideal, padded = estimate_pages(lay)
    print("wrote", OUT_DOCX)
    print("words: %d without the reference list, %d with it (authors excluded)" % (core, core + refs))
    print("figures: %d, tables: %d" % (len(FIG_ORDER), len(TAB_ORDER)))
    print("estimated pages: %.1f (ideal fill), %.1f (with 6%% slack); an estimate, not Word's own count" % (ideal, padded))
    print("test numbers used:", stats)


if __name__ == "__main__":
    main()
