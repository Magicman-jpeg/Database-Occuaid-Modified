#!/usr/bin/env python3
"""Build docs/paper/Occuaid_Paper.docx (IEEE two-column style).

Standard library only: the .docx is hand-written OOXML inside a zip.
Table I "Actual Result" values are read from docs/paper/test-results.txt,
the real output of tests/run-php-tests.sh, node tests/store.test.mjs and node tests/shared.test.mjs.

Run:  python3 docs/paper/build_paper.py
"""
import os
import re
import zipfile
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DOCX = os.path.join(HERE, "Occuaid_Paper.docx")
RESULTS = os.path.join(HERE, "test-results.txt")

EM = ": "
COUNTS = {}  # (suite, PASS or FAIL) -> number of check lines, filled by load_results

TITLE = "Occuaid: A Web-based Hospital Patient and Room Capacity Management System"
AUTHORS = [
    ("Jay Clifferson P. Arevalo",),
    ("Christopher Z. Balana",),
    ("Fiona Lei B. Bravo",),
    ("Marie Antoinette P. Alpuerto",),
    ("Victor G. Quirit III",),
]

ABSTRACT = (
    "Hospital staff need to know quickly which rooms and beds can take a new patient, and contagious and critical "
    "patients need particular care in where they are placed. This paper presents Occuaid, a web application that "
    "tracks rooms, beds, patients and admissions for three staff roles: admitting staff register patients, supervisor "
    "nurses assign a room first and then a bed, and administrative officers manage rooms. Each registration records a three-state condition (stable, contagious or infectious, critical), and placement rules block "
    "an action, such as a wrong-sex ward, an adult ward for a stable patient aged 18 or younger, a pediatric ward for an older patient or a room type that the condition does not allow, while a move asks the nurse to reassess the condition first. Registration warns when a patient with the same name and date of birth exists and asks whether to reuse that patient's ID or create a separate patient. "
    "The interface follows a calm clinical design system with role-aware navigation, room cards that show bed squares and amenity and status chips, "
    "a sign-in lockout countdown and a per-patient admission history. The browser application is static JavaScript in which an "
    "in-browser data layer keeps data in localStorage and starts blank with 32 rooms and 68 beds and no patients, with an optional Load Simulated Data button that adds a sample of 19 patients. "
    "The same routes and rules run in three modes. In the per-browser store mode, used on GitHub Pages, data stays in one browser and sign-in is not real security. "
    "In shared mode on Vercel, the same rule engine runs in a Node.js serverless function with the state in Redis, so several devices see one copy, "
    "and a compare-and-set write with replay keeps two devices from taking the same bed. A PHP 8.4 and PDO backend with a nine-table schema for MySQL 8 and SQLite is the reference implementation. "
    "The PHP backend was tested on SQLite only; the MySQL schema was never executed. The shared function was tested against fake Redis servers only, and the live deployment was not tested. "
    "Seven HTTP suites and three PHP scripts with 792 checks were run against the PHP backend, "
    "609 checks against the in-browser data layer and 150 against the shared function; all 1551 passed. "
    "User acceptance testing has not been conducted."
)
KEYWORDS = ("hospital room management, bed allocation, role-based access, placement history, PHP, "
            "SQLite, MySQL, JavaScript, localStorage, Redis, serverless")


def load_results():
    """Parse test-results.txt into {(suite, check name): (status, detail)}.

    A line "--- <command>" starts a suite. Lines before the first header are the
    policy script. Each suite's PASS/FAIL count is checked against its own
    "N passed, M failed" total line.
    """
    res = {}
    counts = {}
    totals = {}
    suite = "policy"
    with open(RESULTS, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            m = re.match(r"^--- (?:node )?tests/(\S+?)(?:\.test\.mjs)?$", line)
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
                # A check name can repeat inside a suite; one FAIL makes the name FAIL.
                if res.get(key) != "FAIL":
                    res[key] = m.group(1)
    COUNTS.clear()
    COUNTS.update(counts)
    for s, (p, fl) in totals.items():
        got_p = counts.get((s, "PASS"), 0)
        got_f = counts.get((s, "FAIL"), 0)
        if (got_p, got_f) != (p, fl):
            raise ValueError("suite %s: file lists %d/%d but total line says %d/%d" % (s, got_p, got_f, p, fl))
    return res


def actual(res, suite, name):
    """Return the recorded result of the named check; fail if it never ran."""
    try:
        return res[(suite, name)]
    except KeyError:
        raise KeyError("check not found in test-results.txt: %s / %s" % (suite, name))


def table_rows(res):
    cases = [
        ("T1", "Login comes first", "rbac: GET /api/summary without a session", "401", "rbac", "GET /api/summary: unauthenticated is 401"),
        ("T2", "Generic login failure", "rbac: wrong password", "401, generic message", "rbac", "wrong password: 401 generic message"),
        ("T3", "Login throttle", "rbac: 5th failed attempt", "429, Retry-After 30 s or less", "rbac", "5th failure returns 429 with retry_after_seconds <= 30 and Retry-After"),
        ("T4", "Role allow-list, nurse only", "rbac: admitting staff calls GET /api/rooms/eligible", "403", "rbac", "GET /api/rooms/eligible: admitting is 403"),
        ("T5", "Role allow-list, admin only", "rbac: supervisor calls POST /api/rooms", "403", "rbac", "POST /api/rooms: supervisor is 403"),
        ("T6", "Birth date validation", "validation: birth date in the future", "Rejected", "validation", "future birth date rejected"),
        ("T7", "Contact normalisation", "validation: +63 number", "Stored as 09XXXXXXXXX", "validation", "+63 contact is normalised to 09XXXXXXXXX"),
        ("T8", "Registration result", "validation: register a patient", "AWAITING_PLACEMENT admission", "validation", "registration returns AWAITING_PLACEMENT admission"),
        ("T9", "Duplicate warning", "validation: same name and birth date, other case and contact", "409 duplicate_patient", "validation", "exact name and birth date match (case differs, other contact): 409 duplicate_patient with the exact warning text"),
        ("T10", "Seed data", "workflow: fresh database", "32 rooms", "workflow", "seed: 32 rooms"),
        ("T11", "Room first", "workflow: assign without a room", "422", "workflow", "assign without room is 422 (room first)"),
        ("T12", "Occupied bed", "workflow: assign to a taken bed", "409, not overridable", "workflow", "occupied bed is a hard block (409)"),
        ("T13", "Maintenance room", "workflow: assign with confirmation", "Still blocked", "workflow", "maintenance room is a hard block even when confirmed"),
        ("T14", "Critical patient block", "workflow: critical patient, Semi-Private room", "Blocked, not overridable", "workflow", "critical patient cannot be placed in SP-3"),
        ("T15", "Contagion block", "workflow: contagious patient, Semi-Private room", "Blocked, not overridable", "workflow", "contagious patient cannot be placed in SP-2"),
        ("T16", "Sex-matched ward", "workflow: adult woman, Male Ward", "Blocked, not overridable", "workflow", "adult woman in the Male Ward is blocked"),
        ("T17", "Confirmation", "policy: confirm with exact warning codes", "Exact codes accepted, others rejected", "policy", "confirmation: exact codes accepted, missing, extra or absent codes rejected"),
        ("T18", "Move history", "workflow: move a patient", "Old placement MOVED, new ACTIVE", "workflow", "history: old placement MOVED with ended_at, new ACTIVE, same admission"),
        ("T19", "Move count", "workflow: move a patient", "No new admission", "workflow", "move adds no admission"),
        ("T20", "Discharge time zone", "workflow: discharge", "Asia/Manila time", "workflow", "discharged_at is Y-m-d H:i:s in Asia/Manila (+08:00), within seconds of now"),
        ("T21", "Concurrent assignment", "workflow: two assigns to one bed, 5 rounds", "Exactly one succeeds", "workflow", "two simultaneous assigns to one bed: exactly one succeeds (5 rounds)"),
        ("T22", "Maintenance on occupied room", "rooms-admin: toggle maintenance", "Blocked", "rooms-admin", "maintenance is blocked while patients are in the room"),
        ("T23", "Room with history removed", "rooms-admin: remove room", "Deactivated, not deleted", "rooms-admin", "room with placement history is deactivated, not deleted"),
        ("T24", "Derived status Full", "rooms-admin: 3 of 3 beds taken", "Full", "rooms-admin", "TST-1 with 3/3 beds taken is Full"),
        ("T25", "Admin sees no patients", "rooms-admin: admin reads patients", "Denied", "rooms-admin", "admin cannot read patients or admissions"),
        ("T26", "Seed accounts policy", "policy: MySQL, no opt-in", "No users seeded", "policy", "mysql seeds nothing by default"),
        ("T27", "Password storage", "store: read stored hash", "SHA-256 hex", "store", "passwords are stored as SHA-256 hex, not plain text"),
        ("T28", "Storage failure", "store: localStorage write fails", "507 with message", "store", "storage write failure is 507 with a clear message"),
        ("T29", "Obsolete warning code", "workflow: all placement cases", "CRITICAL_NOT_ICU never produced", "workflow", "obsolete warning CRITICAL_NOT_ICU is never produced"),
        ("T30", "Sign-in lockout", "rbac: 5th failed attempt, admitting account", "429 with Retry-After", "rbac", "admitting: 5th failure locks (429, Retry-After)"),
        ("T31", "Lockout countdown", "rbac: status read during the lock", "Seconds left reported", "rbac", "admitting: lockout status is public and reports the countdown"),
        ("T32", "Room sorting", "rooms-admin: room list order", "Type then natural order", "rooms-admin", "admin: whole room list is in type then natural order"),
        ("T33", "Room numbers unique", "policy: room number variants", "Rejected by the database", "policy", "database rejects room number variant 'RM-1'"),
        ("T34", "Reset gated by role", "reset: supervisor calls reset", "403", "reset", "supervisor nurse reset is 403"),
        ("T35", "Reset gated by environment", "reset: OCCUAID_ENV=production", "403, nothing changed", "reset", "OCCUAID_ENV=production: admin reset is refused with 403 and a clear message"),
        ("T36", "Sample dataset", "demo-seed: Load Simulated Data, readmission", "Two admissions", "demo-seed", "after load: a readmitted patient has two admissions"),
        ("T37", "Sample placements valid", "demo-seed: every placement vs policy", "All satisfy the rules", "demo-seed", "after load: every placement satisfies the sex, age, contagious, critical and routine rules"),
        ("T38", "Reset clears to blank", "demo-seed: admin reset", "No patients, all beds free", "demo-seed", "after reset: 0 patients, 0 admissions, 68 of 68 beds vacant, no maintenance"),
        ("T39", "Seed size in the store", "store: fresh store", "32 rooms and 68 beds", "store", "seed: 32 rooms and 68 beds"),
        ("T41", "Condition required", "policy: nothing selected", "Rejected", "policy", "condition: nothing selected rejected"),
        ("T42", "Stable excludes flags", "policy: Stable with a flag", "Rejected", "policy", "condition: Stable with a flag rejected"),
        ("T43", "Pediatric ward closes at 19", "workflow: boy on his 19th birthday, Male Pediatric Ward", "409 placement_blocked", "workflow", "boy on his 19th birthday today: assign to BW-2 is 409 placement_blocked"),
        ("T44", "Pediatric ward open at 18", "workflow: boy on his 18th birthday, Male Pediatric Ward", "Assignment accepted", "workflow", "boy on his 18th birthday today: assign to BW-1 accepted"),
        ("T45", "Move requires condition", "workflow: move without a condition", "422", "workflow", "move without a condition is 422"),
        ("T46", "Reassessed move blocked", "workflow: Critical reassessment, Semi-Private", "409 placement_blocked", "workflow", "Critical reassessment aimed at Semi-Private is 409 placement_blocked"),
        ("T47", "Reassessed move allowed", "workflow: Critical reassessment, ICU Three-Bed", "Moved under the same admission", "workflow", "reassessed Critical move to ICU-T2 succeeds under the same admission"),
        ("T48", "Condition history", "workflow: placements after a reassessed move", "Each placement keeps its condition", "workflow", "each placement records the condition at that time"),
        ("T49", "Maintenance counts rooms", "workflow: a 2-bed room under maintenance", "Counts 1 room", "workflow", "summary counts maintenance rooms (a 2-bed room counts 1), bed totals unchanged"),
        ("T50", "Placement columns migrated", "policy: old database without condition columns", "Columns added, rows kept", "policy", "migration keeps existing rows with NULL conditions"),
        ("T51", "Role renamed", "rbac: admin account label", "Administrative Officer, same key", "rbac", "the hospital_admin role is labelled Administrative Officer, key and credentials unchanged"),
        ("T52", "Minor kept out of adult ward", "workflow: stable male aged 17, adult Male Ward", "409 placement_blocked", "workflow", "pediatric rule: forged assign of stable male aged 17 to the adult ward MW-2 is 409 placement_blocked with a clear reason"),
        ("T53", "Minor sees own pediatric ward", "workflow: stable female aged 18, eligible list", "Female Pediatric Ward only", "workflow", "pediatric rule: stable female aged 18 is offered only the GW- pediatric ward, no adult or other-sex ward"),
        ("T54", "Reuse existing patient", "validation: Select an Existing Patient", "Same ID, admissions 2", "validation", "Select an Existing Patient: same patient id, a new admission, count 2"),
        ("T55", "Forged patient id", "validation: existing_patient_id of another patient", "422", "validation", "forged existing_patient_id of an unrelated patient is rejected (422), that patient is untouched"),
        ("T56", "Separate new patient", "validation: Register as a New Patient", "New ID, no merge", "validation", "Register as a New Patient with every field identical: a separate record, no merge or overwrite"),
        ("T57", "Ward rename migrated", "policy: old database with old ward names", "Renamed, ids and beds kept", "policy", "rename keeps ids, ward_kind keys, room numbers, capacities, amenities, maintenance flags, beds and placements"),
        ("T58", "Bed race on shared storage", "shared: two devices assign one bed at the same time", "Exactly one assignment wins", "shared", "bed race: exactly one assignment wins"),
        ("T59", "Consistent read", "shared: state and version loaded for a request", "One atomic EVAL, never two GETs", "shared", "state and version are read in one atomic EVAL, never two GETs"),
        ("T60", "Prefixed storage variables", "shared: STORAGE_KV_REST_API_* set", "Detected as the storage", "shared", "prefixed STORAGE_KV_REST_API_* is detected"),
        ("T61", "Node 18 crypto", "shared: globalThis.crypto removed, handler loaded", "Web Crypto restored", "shared", "handler module restores globalThis.crypto"),
        ("T62", "Rewrite routing", "shared: request rewritten to /api/handler?__path=auth/me", "Routed to auth/me", "shared", "route: rewritten __path=auth/me"),
        ("T63", "Request header check", "shared: POST without X-Requested-With", "403", "shared", "POST without X-Requested-With is 403"),
        ("T64", "Room must match bed", "policy: new database, bed from another room", "Rejected by the database", "policy", "fresh: a placement with a bed from another room is rejected on INSERT"),
        ("T65", "Room must match bed, migrated", "policy: database from the earlier schema", "Rejected by a migration trigger", "policy", "old, migrated: a placement with a bed from another room is rejected on INSERT"),
        ("T66", "Old index retired", "policy: database from the earlier schema", "ix_patients_lookup dropped", "policy", "old, migrated: ix_patients_lookup is gone"),
        ("T67", "Room action audited", "audit: Administrative Officer adds a room", "One row, admin, Manila time", "audit", "add room: action room_added, user admin, Asia/Manila time format"),
        ("T68", "Reset keeps audit rows", "audit: Reset Demo Data after room actions", "Earlier rows unchanged", "audit", "reset keeps all earlier audit rows unchanged and adds exactly one"),
        ("T40", "Blank default", "demo-seed: fresh database", "No patients, no maintenance", "demo-seed", "fresh database: 0 patients, 0 admissions, 68 of 68 beds vacant, no maintenance"),
    ]
    rows = []
    for cid, purpose, cond, exp, suite, key in cases:
        rows.append((cid, purpose, cond, exp, actual(res, suite, key)))
    return rows


def count_checks(res):
    return sum(COUNTS.values()), sum(n for (_, st), n in COUNTS.items() if st == "PASS")


def build_content(res):
    total, passed = count_checks(res)
    assert total == 1551, "expected 120 policy, demo-reset and schema + 133 + 73 + 263 + 64 + 23 + 67 + 49 PHP checks, 609 store checks and 150 shared checks"
    rows = table_rows(res)
    B = []  # blocks
    h1 = lambda t: B.append(("h1", t))
    h2 = lambda t: B.append(("h2", t))
    p = lambda t: B.append(("p", t))

    h1("I. INTRODUCTION")
    p("Hospitals have a limited number of beds, and the beds differ by room type. An intensive care unit (ICU) "
      "room may hold one or three patients, a private room one, and a ward four. When a patient arrives, staff must "
      "find a room that has a free bed, is not under maintenance, and suits the patient. Contagious patients are better "
      "kept in isolation or private rooms, critical patients in the ICU or a private room, and children and adults in the matching ward. Doing this from paper lists or memory is slow and error prone. Hospital bed capacity and "
      "resource allocation are central to healthcare management [1].")
    p("Occuaid is a web application that keeps the current state of every room and bed, registers patients, and checks each "
      "placement against the rules before it is saved. The project has four goals: (1) separate the work of three roles, "
      "Admitting Staff, Supervisor Nurse and Administrative Officer, behind a login; (2) store rooms, beds, patients, admissions and placements in a normalized "
      "relational schema that keeps the full placement history; (3) block placements that can never be valid, such as an occupied bed, a room "
      "under maintenance, a wrong-sex ward, an adult ward for a stable minor, a pediatric ward for an adult or a room type that the patient's condition rules out, and warn the nurse about the remaining contagion-mixing cases until the nurse confirms; and (4) give staff a "
      "calm, scannable browser view of capacity at a glance.")
    p("The design parameters of the system are JavaScript, HTML and CSS for the browser application, PHP 8.4 with PDO for the "
      "backend, MySQL 8 as the primary database, and SQLite for local development and tests. Allocation is room-first: the nurse picks a room, then a bed in that room. "
      "The browser application is static, and an in-browser data layer provides the same routes and rules as the PHP backend, so it can run with no server. "
      "On Vercel the same rule engine also runs in a Node.js function with its state in Redis, so that several devices share one copy of the data. The system starts blank, with the rooms and the three staff accounts but no patients, and a button loads a simulated sample when a demonstration needs one. "
      "The PHP backend on SQLite, the in-browser data layer and the shared function against fake Redis servers were executed and tested for this paper. The MySQL schema and the live deployments were not.")

    h1("II. BACKGROUND")
    p("A room in Occuaid belongs to a room type: ICU Single, ICU Three-Bed, Isolation, Private, Semi-Private, or one of four wards "
      "(Male Ward, Female Ward, Female Pediatric Ward and Male Pediatric Ward). The room type holds the default bed count and default amenities, and the type category follows the guidance on isolation rooms in the CDC environmental infection control "
      "guidelines [2]. The seed data has 32 rooms with 68 beds: three ICU Single, three ICU Three-Bed, two Isolation, ten Private, six Semi-Private and two rooms in each of the four wards. A room has a number, its own bed capacity and amenities, a maintenance flag and an "
      "active flag. Its status is not stored. It is derived from its beds as Available (no bed occupied), Near Full (some beds occupied and at least one open), Full (no open bed) or "
      "Under Maintenance.")
    p("A patient record holds first and last name, birth date, sex, contact number, and a condition. The condition has three states: Stable, Contagious or Infectious, and Critical. Stable is the absence of both flags and is not a column; the two flags may be combined. An admission is one episode of care for a patient and is "
      "Awaiting Placement, Admitted or Discharged. A placement links an admission to a room and bed for a period of time and is Awaiting Placement, Active, Moved or Discharged. Each placement also records the contagious and critical flags that held when it was made, so the condition history is kept. "
      "Each patient has a Patient ID shown as P- and the six-digit database id, for example P-000123. Readmitting a discharged patient creates a new admission under the same patient record. Business timestamps are written in Asia/Manila time.")
    p("The system starts blank: the rooms, beds and three staff accounts exist, no room is under maintenance, and there are no patients, admissions or placements. "
      "In a demo environment every role sees a Load Simulated Data button on Home. After a confirmation it adds an optional sample of 19 fictional patients, but only while the system has no patients, and the load is written to the audit log. "
      "The sample has 10 Active, 4 Awaiting Placement and 5 discharged patients. Every row is created through the same registration, assignment, move and discharge rules as live use, so no sample placement breaks the placement policy. "
      "The active patients are spread over ICU, Isolation, Private, Semi-Private and ward rooms, and one of them is a child in the Female Pediatric Ward. One patient was moved from a Private room to a ward. "
      "One awaiting patient is a readmission whose first admission was moved and then discharged, so that patient has two admissions. "
      "The room cards show Available, Near Full and Full together. The load never changes maintenance settings, and a sample patient whose room has been removed or put under maintenance is skipped. Timestamps are relative to the moment of loading.")

    h1("III. LITERATURE REVIEW")
    p("Web-based management systems replace manual record keeping with a shared database and a browser interface. "
      "Hospital management systems increasingly support resource allocation and workflow automation [3]. "
      "The sample paper used as the model for this document, a web-based library management system [4], describes the "
      "same kind of workflow: a relational database, a server-side language, and an HTML front end for staff. Occuaid "
      "applies that approach to hospital rooms instead of library books. The browser and the backend communicate through a REST interface, an architectural "
      "style defined by Fielding [5].")
    p("SQLite is a self-contained, serverless SQL database engine that stores a database in one file [6]. Occuaid uses it for local development and for every automated "
      "test of the PHP backend. PHP accesses databases "
      "through the PDO extension, which provides one interface for several database drivers and supports prepared "
      "statements [7]; the PHP backend uses it for both SQLite and MySQL. An earlier implementation of the same API used Express, a minimal web framework for Node.js [8]. "
      "Express was replaced and is no longer part of the project. Node.js, a platform that runs JavaScript outside the "
      "browser [9], is the runtime of the test scripts (node tests/*.mjs) and of the Vercel function that serves shared mode. The browser application calls the backend, in api and shared mode, with the Fetch API [10].")

    h1("IV. METHODOLOGY")
    h2("A. Database Design")
    p("Conceptual design. The domain has nine entities (Fig. 1). A user is a staff account with one of three roles, and a session and the login attempts belong to accounts. A room type describes a category of room. A room is an "
      "instance of one room type. A bed is one numbered place inside a room. A patient is a registered person. An admission is one episode of care for a patient. A placement "
      "puts an admission in a bed of a room for a period. One room type has many rooms, one room has many beds, one patient has many admissions over time, "
      "and one admission has many placements, because each move creates a new one.")
    B.append(("fig", "Fig. 1.", "Entity relationship diagram of Occuaid (crow's foot shown as 1 to N).", "er"))
    p("Logical design. The schema is in third normal form, which rests on the relational model [11] and its normalization "
      "theory [12]. The attributes of each relation are listed in Fig. 1. "
      "Primary keys are integers, except sessions, which uses the SHA-256 hash of the session token. Foreign keys link rooms to room_types, beds to rooms, admissions to patients and users, and placements to "
      "admissions, beds, rooms and users. Passwords are stored as hashes. The default beds and amenities of a room type are copied into a room when the room is created, and the administrator can then edit the amenities of that room.")
    p("Physical design. The primary schema is schema.mysql.sql for MySQL 8 with InnoDB. A mirror, schema.sqlite.sql, has the same tables and columns and is used for local development and tests. "
      "Boolean values are stored as integers with CHECK constraints, and status columns are restricted to their allowed values. "
      "Two rules are enforced by unique indexes. An admission that is not Discharged is unique per patient (uq_admissions_one_open), "
      "so a patient has at most one open admission. A bed has at most one Active placement (uq_placements_one_active_bed), and an admission has at most one open placement (uq_placements_one_open). "
      "SQLite expresses these as partial unique indexes. MySQL has no partial indexes, so the MySQL schema uses stored generated columns "
      "(open_patient_id, active_bed_id, open_admission_id) that are NULL when the row is not open, with a unique key on each. A CHECK constraint requires a placement without a bed and room to be Awaiting Placement. "
      "A placement stores both bed_id and room_id, so the database also keeps them consistent: beds has a unique key on (id, room_id) and placements has a composite foreign key (bed_id, room_id) to it (fk_placements_bed_room), "
      "which rejects a room that is not the bed's room and is skipped while either column is NULL. A database created before this key gets two named triggers with the same effect, because SQLite cannot add a foreign key to an existing table without rebuilding it. "
      "The duplicate-patient search runs WHERE birth_date = ? and compares names in PHP, so it is served by the index ix_patients_identity on (birth_date, last_name, first_name). "
      "Both schemas carry the same secondary indexes, and the PHP bootstrap migrates existing databases in place without removing data. "
      "The MySQL schema, its generated columns, FOR UPDATE row locks and GET_LOCK were never executed, because no MySQL server was available. All automated checks ran on SQLite.")

    h2("B. Architecture Design")
    p("Occuaid has a client tier, a data-layer tier and a storage tier, and the data-layer and storage tiers exist in three modes (Fig. 2). "
      "The browser application in docs/ is plain HTML, CSS and JavaScript (index.html, app.js, style.css, config.js and store.js) with no build step. "
      "docs/config.js selects store mode or api mode, and in store mode the application asks GET /api/health at start whether a shared function answers. "
      "GitHub Pages serves docs/ from the main branch, and Vercel serves it with outputDirectory set to docs in vercel.json.")
    B.append(("fig", "Fig. 2.", "System architecture of Occuaid: client, three data-layer modes and storage.", "arch"))
    p("Per-browser store mode. docs/store.js is an in-browser backend with the same routes, role checks, "
      "validation and placement rules as the PHP API. It keeps data in localStorage and the signed-in session in sessionStorage [13], so each tab has its own login. "
      "This is the mode on GitHub Pages, and on Vercel before storage is connected. Data lives in one browser on one device.")
    p("Shared mode on Vercel. Vercel's free plan cannot run PHP, so online the same rule engine, docs/store.js, runs on the server in a Node.js function [9]. "
      "A rewrite in vercel.json sends every /api/* request to api/handler.js with the original path in a __path query value, and api/handler.js calls server/shared-handler.js. "
      "The handler gives docs/store.js a per-request in-memory copy of localStorage and sessionStorage, loads the state from Redis, runs the request, and writes the state back if it changed. "
      "The state is one JSON value in Upstash Redis, reached over its REST interface; for other Redis URLs the handler has a small built-in RESP client over TCP. "
      "The storage variables are found under any prefix (KV_REST_API_*, *_REDIS_REST_*, *REDIS_URL and *KV_URL). "
      "Older Node versions have no global Web Crypto, which the password hashing of docs/store.js needs, so the handler supplies it. "
      "GET /api/health reports whether storage is configured and reachable, GET /api/health?deep=1 also loads the state and checks the crypto support, and neither returns a secret. Errors carry a code. "
      "While the browser has no storage configured it stays in store mode, and once it is configured the application switches to shared mode on its own and shows a Shared across devices note. Cache revalidation headers and versioned asset URLs make a new deployment reach the browsers.")
    p("PHP backend, the reference. The PHP backend in php/ (auth.php, bootstrap.php, db.php, http.php, index.php, patients.php, rooms.php, allocation.php and validation.php) implements the same API on PDO with MySQL 8 or SQLite. "
      "php -S with php/router.php serves docs/ together with the API, and the router answers /config.js with api mode. "
      "index.php holds one route table in which every route lists the roles allowed to call it, and the dispatcher checks the role before the handler runs. "
      "The launchers start-occuaid.sh, run_occuaid.sh and start-occuaid.bat check for PHP and pdo_sqlite, pick the first free port from 8000, set OCCUAID_ENV=demo and a local database file, start php -S with the router and open the browser. "
      "With the --lan option the server listens on all interfaces, so devices on the same Wi-Fi share one PHP server.")
    p("The production site is https://my-minikit-app-vert.vercel.app and a second copy is at https://magicman-jpeg.github.io/Database-Occuaid-Modified/. Neither deployment was tested for this paper. "
      "PHP is not run on Vercel. The static GitHub Pages site stays per browser, so its data is not shared between people or computers, and its sign-in runs in the browser, where the accounts, hashes and role checks can be read or edited with the developer tools. "
      "That sign-in separates roles for testing and training and is not real security. Real patient data must not be entered in store mode.")

    h2("C. Interface Design")
    p("The interface follows a written design system (DESIGN.md) for a calm clinical look, with scanability and precision preferred over decoration. Status is never shown by color alone: every status carries an icon and a text label. "
      "Glass effects are limited to the sticky header, the mobile navigation and the toast, and tables, forms and room cards are solid. Motion is limited to one entrance on the landing page, a small lift on card hover and a small press on buttons, "
      "and the layout still works if the CDN stylesheet fails to load. The first screen is the login page, and nothing else is shown until the user signs in. "
      "A failed sign-in is answered with a generic message. After five failures the form shows a 30 second countdown with the button disabled, and the countdown resumes if the page is reloaded. A welcome banner names the role after login.")
    p("The navigation depends on the role. "
      "Admitting Staff see Home, Capacity, Patients and Admissions. Supervisor Nurses see the same four pages. Administrative Officers see Home, Capacity and Room Management, and cannot open Patients or Admissions. "
      "Home shows capacity totals, including the Awaiting Placement count. The Under Maintenance total counts rooms, not beds, so a four-bed room under maintenance counts once. Every role sees the same card order, with Under Maintenance as the fourth card, at the left of the second row on a wide screen. Capacity shows a grid of room cards. Each card shows the room number and type, one square per bed that is filled when the bed is occupied, amenity chips, and a status chip with the derived status. "
      "Room lists are sorted by room type and then by room number in natural order, so ICU-S2 comes before ICU-S10, and a room number is unique ignoring case and surrounding spaces. Occupant names are not shown to admitting staff or administrators.")
    p("Admitting Staff register a patient with first and last name, birth date, sex, contact number, and a condition chosen with three checkboxes, Stable (green), Contagious / Infectious (orange) and Critical (red), each with an icon and a text label. Stable excludes the other two, the two flags may be checked together, nothing is preselected, and a registration with no box checked is rejected. A new patient appears as Awaiting Placement with room and bed Not Assigned, and the Patients table shows the Patient ID. When a patient with the same first name, last name and birth date already exists (compared without case or surrounding spaces, and ignoring the contact number), the form shows the warning and lists every match with its Patient ID, birthday, contact and an Open Admission badge. The staff member then chooses Select an Existing Patient, which reuses that ID and starts a new admission unless the patient is still admitted, or Register as a New Patient, which creates a separate record. "
      "On Admissions, View History lists every admission episode of a patient with its status, admitted and discharged times and placement trail, so repeat admissions can be told apart. "
      "The Supervisor Nurse chooses Assign Room, picks an eligible room first and then a vacant bed in that room, reviews any warnings, and confirms. The nurse can also discharge a patient, or move one after reassessing the condition: the move dialog shows the saved condition, and the list of eligible rooms is fetched again for the condition as it is changed. "
      "The Administrative Officer can add a room (the type fills in beds and amenities), edit amenities, rename a room, toggle maintenance on an empty room, and remove a room. "
      "A room with placement history is deactivated instead of deleted. The administrator also has a Reset Demo Data control that returns the system to blank. "
      "On the static site and in the PHP backend it is limited to the administrator role, and the PHP backend also refuses it unless OCCUAID_ENV is demo. "
      "The reset clears all patients, admissions and placements, keeps rooms, room types, capacities, amenities, maintenance settings, user accounts and the audit log, and writes one audit row. The Administrative Officer's room actions (add, rename, amenities, maintenance, delete or deactivate) also write one audit row each, in the same transaction as the change, with the user and an Asia/Manila time and no patient data. Interface screenshots were taken in a headless browser during development and are not part of this paper.")

    h2("D. Module Design")
    p("The central module is room-first assignment, implemented in POST /api/admissions/:id/assign in php/index.php and php/allocation.php, and in the same form in docs/store.js (Fig. 3). "
      "Only the Supervisor Nurse role may call it. GET /api/rooms/eligible lists the rooms that can take the admission, without rooms under maintenance, full rooms or removed rooms, and each room carries its warnings and a recommended flag. "
      "The assign request must carry a room and a bed. A request without a room gives 422. Inside a transaction (BEGIN IMMEDIATE on SQLite, START TRANSACTION with FOR UPDATE row locks on MySQL) "
      "the room and bed are locked and checked. A room that does not exist gives 404. A room that is removed or under maintenance, a bed that is not in the room, and a bed that is already occupied each give 409, and a confirmation cannot override them. "
      "Before any warning is computed, the module applies the placement hard blocks, which also cannot be overridden. They use the condition saved at registration. "
      "A stable patient may use Private, Semi-Private and ward rooms, and may not use ICU or Isolation rooms. "
      "A contagious patient may use Isolation and Private rooms only. A critical patient may use ICU Three-Bed and Private rooms only. "
      "A patient who is both contagious and critical may use ICU Single and Private rooms only. The kind of ICU room comes from its room type (one bed or three), not from the beds of the individual room. "
      "A ward must match the patient's sex, so a male patient cannot be placed in the Female Ward or the Female Pediatric Ward and the reverse. "
      "Age is counted in whole years in Asia/Manila time. A stable patient aged 18 or younger may use only the pediatric ward of the patient's sex among the wards, besides Private and Semi-Private rooms, so the adult wards are closed to a minor. From the 19th birthday the pediatric wards are closed and the adult ward of the patient's sex opens. A contagious or critical minor follows the condition rules and gets no ward. The rule reads the ward kind stored on the room type, not its display name. "
      "Only two warnings remain, both about mixing: a contagious patient entering a room that holds a non-contagious patient (CONTAGIOUS_WITH_NON_CONTAGIOUS) or the reverse (NON_CONTAGIOUS_WITH_CONTAGIOUS). "
      "Because the blocks keep flagged patients out of shared rooms, these two are reachable only if stored data was changed outside the application, and they are tested at function level. "
      "The codes CRITICAL_NOT_ICU, NON_CRITICAL_IN_ICU, NOT_CONTAGIOUS_IN_ISOLATION, CONTAGIOUS_NOT_ISOLATED, WARD_MISMATCH, WARD_AGE_MISMATCH, CONTAGIOUS_IN_ICU and CRITICAL_IN_ISOLATION were removed, "
      "because the cases they described are now hard blocks or are allowed, and the test suites check that none of them is produced. "
      "Transfer reassessment: a move request must carry the condition (is_stable, is_contagious, is_critical). The target room is checked against that condition inside the same transaction, the saved condition is updated, the old placement becomes Moved and a new Active placement under the same admission records the condition, so the admission count does not change. A forged condition body that the policy forbids gives 409. The same blocks apply to a move. If there are warnings and the request is not a confirmation, the answer is 409 with requires_confirmation and the list. "
      "A confirmation must repeat exactly the current warning codes, so a stale confirmation cannot bypass a new warning. Only then does the awaiting placement become Active and the admission become Admitted. Assigning an admission that is not awaiting placement gives 409.")
    B.append(("fig", "Fig. 3.", "Flowchart of room-first assignment with blocks and warn-then-confirm.", "flow"))
    p("The other modules are registration (POST /api/patients), which validates the fields, normalises the contact number and answers 409 duplicate_patient with the list of matches when patients with the same name and birth date exist. "
      "The request is then repeated with resolution existing and one of the listed patient ids, which adds a new admission under that patient (409 duplicate_active if that patient is still admitted, 422 for an id outside the list), or with resolution new, which always creates a new patient; move, which marks the old placement Moved with an end time and creates a new Active placement "
      "while the admission count stays the same; discharge, which records the time in Asia/Manila and frees the bed while keeping the history; and room administration (add, rename, edit amenities, maintenance, remove). "
      "Sign-in is locked for 30 seconds after five consecutive failures for one account, and a public status route returns the seconds left so the screen can show the countdown; "
      "failures older than 15 minutes are ignored. The gated reset (POST /api/admin/reset-demo) clears patients, admissions and placements and keeps rooms, beds, maintenance flags and users, and the load route (POST /api/demo/load-sample) adds the optional sample when no patient exists. "
      "Read endpoints give the summary, room types, rooms, beds, patients, admissions and placements.")

    h2("E. Synchronization and Concurrency")
    p("In shared mode every change goes through one version counter. Each request loads the state and the version together in one atomic Redis script, because two separate reads could straddle another write. "
      "A request that changes the state writes it back with a compare-and-set script that stores the new state only if the version is still the one that was read, and then increments the version. "
      "If another device wrote first, the compare-and-set fails and the whole request is replayed on the fresh state, up to six times, and then answered with 503 and the code busy. "
      "Because the placement rules run again on the fresh state, the second of two simultaneous assignments to one bed finds the bed taken and is refused, so a bed cannot be double-booked. "
      "The PHP backend gets the same guarantee from a transaction with a lock and from the unique indexes described above. "
      "A state larger than about 700 KB is refused with 507, to stay below the request size limit of the Upstash free plan. "
      "The browser asks GET /api/version every 4 seconds while the page is visible, every 30 seconds after 2 minutes without input, and not at all while the page is hidden, and it asks again when the window gets focus or becomes visible. "
      "When the number has changed, the open view is refreshed.")
    h2("F. Security Design")
    p("Passwords are stored as hashes, with a salt in the in-browser and shared modes and with password_hash in the PHP backend. SQL statements in the PHP backend are prepared, and the browser application escapes every stored value before it writes it into a page. "
      "Every route has a role allow-list that is checked before the handler runs: a missing session is 401 and a wrong role is 403. "
      "In the PHP backend and in shared mode the session is an HttpOnly cookie. In shared mode it is named occuaid_sid and is SameSite=Lax, and Secure when the request came over https. "
      "Its token is random and is kept in Redis with an expiry of 8 hours. Requests that change data must carry an X-Requested-With: occuaid header, and a request without it gets 403. "
      "The sign-in lockout counters are part of the shared state, so a lock set from one device holds on every other device. "
      "vercel.json adds the security headers X-Content-Type-Options, X-Frame-Options, Referrer-Policy and Permissions-Policy. "
      "The health routes list only the names of storage variables and never their values, and error messages never contain the Redis token.")

    h1("V. EVALUATION METHOD")
    p("The evaluation covers what was actually run. The PHP backend was tested on SQLite only. The in-browser data layer and the shared function were tested in Node.js, the shared function against fake Redis servers. "
      "The browser interface was checked with a scripted headless-browser run (tests/e2e.browser.cjs) against the static site at a root path and under a sub-path, and against the PHP backend on SQLite. The MySQL schema, the real Upstash service and the live Vercel and GitHub Pages deployments were not tested. The test levels "
      "used here (static checks, integration tests and a policy script) follow the usual categories and levels of software testing [14], [15].")
    h2("A. Unit Testing")
    p("Testing follows the general guidance on software testing in [14]. Every PHP file in php/, deploy/vercel-php/ and tests/ is checked for syntax errors with php -l before any suite starts. "
      "The script tests/policy.test.php checks the account seeding and the database configuration rules (for example that MySQL seeds no users unless a password or opt-in is set). "
      "No separate unit test framework was used. Database constraints and placement rules are exercised through the API suites below.")
    h2("B. Integration Testing")
    p("Six Node.js scripts send HTTP requests to the PHP backend and check status codes and response bodies. tests/rbac.test.mjs covers login, the lockout and its countdown, sessions and the role allow-list of every route. "
      "tests/validation.test.mjs covers patient fields, normalisation and duplicate patient resolution. tests/workflow.test.mjs covers seed data, assignment, hard blocks by patient flags, sex and age, warnings, the removed warning codes, moves, readmission, discharge and concurrent assignment. "
      "tests/rooms-admin.test.mjs covers room administration, room sorting, unique room numbers and derived room status. tests/reset.test.mjs covers the gated reset on a server with an empty hospital, "
      "and tests/demo-seed.test.mjs checks that a fresh server is blank and ignores the retired seeding variable, then checks the Load Simulated Data composition, the validity of every sample placement, the refusal of a second load and the clear after reset. "
      "The PHP code, PDO and SQLite are exercised together.")
    h2("C. System Testing")
    p("The script tests/run-php-tests.sh lints the PHP files, runs the policy script, creates a throwaway SQLite database for each suite with tests/prepare-db.php, starts php -S with php/router.php on each one, "
      "and runs the seven suites, plus tests/demo-reset.test.php for the transactional reset and tests/schema.test.php for the indexes and the bed and room rule. The in-browser data layer is tested separately with node tests/store.test.mjs, which runs the same kinds of checks against docs/store.js. "
      "The shared function is tested with node tests/shared.test.mjs, which loads server/shared-handler.js and runs it against a fake Upstash REST server and a fake RESP server on a local port, so no real Redis is used. "
      "It covers storage detection under prefixed names and Redis URLs, health and deep health without secrets, routing through __path, error codes, cookie flags and sessions, lockout across instances, the role checks, atomic reads, the compare-and-set race with exactly one winner, the Node 18 crypto case and damaged or oversized state. "
      "All three outputs are recorded in docs/paper/test-results.txt. The suites have 133, 73, 263, 64, 23, 67 and 49 checks, the policy, demo reset and schema scripts have 120 together, the store suite has 609 and the shared suite has 150. "
      "The script tests/e2e.browser.cjs drives headless Chromium through four scenarios: the blank start, admitting, assigning and resetting with each role then seeing zero occupied beds, loading the simulated data as a non-admin role and resetting again, and a regression pass over the lockout countdown, registration validation, duplicate detection, placement blocks, room-first selection, move, discharge, room sorting, duplicate room numbers and the occupied-room guards, plus a second-tab check after a reset, the pediatric ward rule, the duplicate patient step and the card position for each role. The repository records 212 checks per mode, passing with the static site at a root path, with the static site under a sub-path, and against the PHP backend with OCCUAID_ENV=demo on SQLite. "
      "The script also has a shared mode that runs against tests/shared-server.mjs, a Node wrapper around the shared function with a fake Redis, and adds a group with two separate browser contexts standing for two devices: a bed assigned on one appears as taken on the other, and a maintenance toggle on a third appears on the first, each within 6 seconds, and a fallback check without storage. "
      "The browser script was not run again for this paper, and its output is not part of Table I.")
    h2("D. User Acceptance Testing")
    p("User acceptance testing has not been conducted. It is left as future work with hospital staff or a "
      "representative group of users.")

    h1("VI. EXPERIMENTAL RESULTS")
    p("Table I lists selected test cases and the results recorded in docs/paper/test-results.txt. The complete run "
      "had %d checks, of which %d passed and %d failed." % (total, passed, total - passed))
    B.append(("table", "TABLE I", "TEST CASES AND ACTUAL RESULTS",
              ("Test Case", "Test Purpose", "Test Condition", "Expected Outcome", "Actual Result"), rows))
    p("The access rules held. A request without a session was rejected with 401 (T1), the fifth failed login was throttled (T3), and a role outside a route's allow-list received 403 (T4, T5). "
      "In placement, the room-first rule (T11) and the hard blocks (T12, T13) held, and the contagion, critical-care and wrong-sex ward cases were each refused as hard blocks (T14 to T16), an exact-code confirmation was accepted where a warning applied (T17). The removed warning code was not produced (T29). A registration with no condition, or with Stable and a flag, was rejected (T41, T42). A pediatric ward was open on the 18th birthday and closed on the 19th (T43, T44), and a stable minor was refused the adult ward and offered only the own pediatric ward (T52, T53). A move without a condition gave 422, a reassessed move to a forbidden room gave 409, and a reassessed move to an allowed room kept the admission and recorded the condition on the new placement (T45 to T48). "
      "A move kept the history without adding an admission (T18, T19), and discharge time was recorded in Asia/Manila time (T20). A same-name, same-birth-date registration was answered with the duplicate warning (T9), reusing the existing patient kept the ID and added an admission (T54), a forged patient id was refused (T55), and a new patient with identical details was created as a separate record (T56). Of two simultaneous assignments to one bed, exactly one succeeded in each of five rounds (T21). "
      "The lockout, its countdown, room sorting and room number uniqueness held (T30 to T33). The reset was refused for other roles and outside a demo environment (T34, T35), "
      "a fresh database was blank (T40), the loaded sample had two admissions for the readmitted patient and valid placements (T36, T37), and a reset cleared it back to blank (T38). The in-browser store seeds 32 rooms and 68 beds (T39). A four-bed or two-bed room under maintenance counted as one room (T49), an old database gained the placement condition columns without losing rows (T50), the administrator role carried its new label under the same key (T51), and the renamed pediatric ward types kept their ids, rooms, beds and placements (T57). "
      "In the shared function, two devices assigning the same bed at once gave exactly one winner (T58), the state and its version were read in one atomic call (T59), storage variables with a prefix were detected (T60), "
      "a server without the Web Crypto global got it back from the handler (T61), a request rewritten to __path reached the right route (T62), and a write without the X-Requested-With header was refused with 403 (T63). These rows come from the fake Redis servers.")
    p("Limitations: the PHP tests ran on a local PHP server with SQLite, and the MySQL schema was never executed. Response times were not "
      "measured, and the browser script ran on a single desktop browser engine only. "
      "The shared function was tested against fake Upstash REST and RESP servers only, so the real Upstash service was not exercised, and the live Vercel deployment was not tested from the build environment. "
      "PHP is not run on Vercel, so the PHP backend and the shared function are two implementations of one API that are tested separately. "
      "GitHub Pages is static and keeps data per browser, and store-mode login is not real security. The free tiers of Vercel and Upstash have quotas on requests, function time and request size, "
      "and the 4 second polling of each open session uses part of them, which was not measured.")

    h1("VII. CONCLUSION")
    p("Occuaid combines a nine-table relational schema, a PHP backend, and a browser application that runs in three modes to manage rooms, beds and patient placement for three roles: the PHP backend, shared mode on Vercel with a Node.js function and Redis, and a per-browser store mode. "
      "All %d table-recorded checks passed: 792 on the PHP backend and its scripts on SQLite, 609 on the in-browser data layer and 150 on the shared function against fake Redis servers. "
      "The checks include login, lockout and role rules, room-first assignment, hard blocks and warn-then-confirm placement, placement history, the blank default, the optional sample, the gated clearing reset and room administration. "
      "The MySQL schema was never run, Upstash was tested only against fakes, and the live deployments were not tested. GitHub Pages stays per browser." % total)
    p("Future work includes running the PHP backend on MySQL 8, testing the shared function against a real Upstash database and the live deployment, "
      "measuring response times and free-tier use, and user acceptance testing.")

    refs = [
        "J.-N. Kim and I.-H. Oh, \"Optimizing hospital bed capacity and resource allocation using inflow and outflow indices for effective healthcare management,\" INQUIRY: J. Health Care Org., Provision, Financing, vol. 61, 2024, doi: 10.1177/00469580241304244.",
        "Centers for Disease Control and Prevention (CDC), \"Guidelines for Environmental Infection Control in Health-Care Facilities,\" CDC, Atlanta, GA, USA, Tech. Rep., 2019.",
        "S. Banerjee, \"IoT-based smart hospital management system: Real-time patient monitoring, resource allocation, and workflow automation,\" Int. J. Res. Appl. Sci. Eng. Technol. (IJRASET), vol. 14, pp. 3550\u20133555, 2026, doi: 10.22214/ijraset.2026.84167.",
        "T. W. Araya and A. Mengsteab, \"Designing web-based library management system,\" Int. J. Eng. Res. Technol. (IJERT), vol. 9, no. 10, pp. 272\u2013277, Oct. 2020, doi: 10.17577/IJERTV9IS100131.",
        "R. T. Fielding, \"Architectural styles and the design of network-based software architectures,\" Ph.D. dissertation, Dept. Inf. Comput. Sci., Univ. California, Irvine, CA, USA, 2000.",
        "SQLite Consortium, \"SQLite Documentation,\" SQLite Official Documentation, 2026.",
        "The PHP Group, \"PHP Manual: PHP Data Objects (PDO),\" PHP Documentation, 2026.",
        "OpenJS Foundation, \"Express: Fast, unopinionated, minimalist web framework for Node.js.\"",
        "S. Tilkov and S. Vinoski, \"Node.js: Using JavaScript to build high-performance network programs,\" IEEE Internet Comput., vol. 14, no. 6, pp. 80\u201383, Nov./Dec. 2010.",
        "Mozilla Developer Network (MDN), \"Fetch API,\" MDN Web Docs, 2026.",
        "E. F. Codd, \"A relational model of data for large shared data banks,\" Commun. ACM, vol. 13, no. 6, pp. 377\u2013387, Jun. 1970.",
        "C. J. Date, An Introduction to Database Systems, 8th ed. Boston, MA, USA: Addison-Wesley, 2004.",
        "I. Hickson, \"Web storage (second edition),\" W3C Recommendation, Jan. 2021.",
        "G. J. Myers, C. Sandler, and T. Badgett, The Art of Software Testing, 3rd ed. Hoboken, NJ, USA: John Wiley & Sons, 2011.",
        "M. A. Umar, \"A study of software testing: Categories, levels, techniques, and types,\" TechRxiv, 2020, doi: 10.36227/techrxiv.12578714.v1.",
    ]
    return B, refs


# ------------------------------------------------------------------
# Figures, drawn as bordered tables (rows of cells). Each row is a list of
# (text, span) cells.
# ------------------------------------------------------------------
FIGS = {
    "er": [
        [("users (PK id) | username, email, password_hash, full_name, role, is_active, created_at", 2)],
        [("1 user has N sessions and N admissions and placements created", 2)],
        [("sessions (PK token_hash, FK user_id) | created_at, expires_at;  login_attempts (PK id) | username, attempted_at", 2)],
        [("room_types (PK id) | name, category, ward_kind, default_beds, default_amenities, is_isolation_unit", 2)],
        [("1 room type has N rooms", 2)],
        [("rooms (PK id, FK room_type_id) | room_number, bed_capacity, amenities, is_maintenance, is_active, created_at", 2)],
        [("1 room has N beds", 2)],
        [("beds (PK id, FK room_id, UNIQUE room_id + bed_number) | bed_number", 2)],
        [("1 patient has N admissions; 1 admission has N placements; 1 bed has N placements (one ACTIVE)", 2)],
        [("patients (PK id) | first_name, last_name, birth_date, sex, contact_number, is_contagious, is_critical, created_at", 2)],
        [("admissions (PK id, FK patient_id, FK created_by) | admitted_at, status, discharged_at", 2)],
        [("placements (PK id, FK admission_id, FK bed_id, FK room_id, FK created_by) | status, placed_at, ended_at, is_contagious, is_critical", 2)],
    ],
    "arch": [
        [("CLIENT: Browser application in docs/ (index.html, app.js, style.css, config.js, store.js)", 2)],
        [("GET /api/health picks the mode; in shared mode GET /api/version is polled", 2)],
        [("Per-browser store mode: docs/store.js in the browser (GitHub Pages; Vercel before storage is connected)", 1), ("Shared mode (Vercel): /api/* rewritten to api/handler.js, then server/shared-handler.js runs docs/store.js in Node.js", 1)],
        [("localStorage (data), sessionStorage (session). Per browser, not shared", 1), ("Upstash Redis (REST) or other Redis (RESP/TCP): occuaid:state, occuaid:version, occuaid:sess:<token>. Compare-and-set on the version, replay up to 6 times, else 503", 1)],
        [("PHP backend (reference, local or LAN): php/router.php, php/index.php route table with role allow-list, auth, rooms, patients, allocation, validation. Started by start-occuaid.sh, run_occuaid.sh or start-occuaid.bat (--lan)", 2)],
        [("SQLite (schema.sqlite.sql, tested)", 1), ("MySQL 8 (schema.mysql.sql, never executed)", 1)],
        [("Hosting: GitHub Pages (main, /docs) and Vercel (outputDirectory docs, one Node function). PHP is not run on Vercel.", 2)],
    ],
    "flow": [
        [("START: nurse picks an Awaiting Placement admission; GET /api/rooms/eligible", 1)],
        [("POST /api/admissions/:id/assign with room_id and bed_id. Role is Supervisor Nurse? No: 401 or 403", 1)],
        [("Room and bed given? No: 422", 1)],
        [("Admission Awaiting Placement? No: 409", 1)],
        [("Room exists? No: 404. Removed or under maintenance? Yes: 409 (hard block)", 1)],
        [("Bed in this room? No: 409. Bed occupied? Yes: 409 (hard block)", 1)],
        [("Condition, ward sex and pediatric age rules allow this room? No: 409 (hard block)", 1)],
        [("Compute warnings: contagious and non-contagious occupants mixed in one room", 1)],
        [("Any warnings? Yes and not confirmed with the exact codes: 409 requires_confirmation", 1)],
        [("Nurse reviews warnings and confirms with the codes, request is repeated", 1)],
        [("Awaiting placement becomes Active; admission becomes Admitted", 1)],
        [("COMMIT, return 200 with the placement", 1)],
    ],
}


# ------------------------------------------------------------------
# DOCX writer
# ------------------------------------------------------------------
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
FONT = "Times New Roman"


def rpr(size=20, bold=False, italic=False, caps=False, smallcaps=False):
    s = '<w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s" w:cs="%s"/>' % (FONT, FONT, FONT)
    if bold:
        s += "<w:b/>"
    if italic:
        s += "<w:i/>"
    if caps:
        s += "<w:caps/>"
    if smallcaps:
        s += "<w:smallCaps/>"
    s += '<w:sz w:val="%d"/><w:szCs w:val="%d"/></w:rPr>' % (size, size)
    return s


def run(text, **kw):
    return '<w:r>%s<w:t xml:space="preserve">%s</w:t></w:r>' % (rpr(**kw), escape(text))


def para(runs, jc="both", before=0, after=0, first=0, keep_next=False, left=0, hanging=0, sect=""):
    ppr = "<w:pPr>"
    if keep_next:
        ppr += "<w:keepNext/>"
    ppr += '<w:spacing w:before="%d" w:after="%d"/>' % (before, after)
    ind = ""
    if first or left or hanging:
        ind = '<w:ind w:left="%d"' % left
        if hanging:
            ind += ' w:hanging="%d"' % hanging
        else:
            ind += ' w:firstLine="%d"' % first
        ind += "/>"
    ppr += ind
    ppr += '<w:jc w:val="%s"/>' % jc
    ppr += sect
    ppr += "</w:pPr>"
    return "<w:p>%s%s</w:p>" % (ppr, "".join(runs) if isinstance(runs, list) else runs)


def cell(text, span=1, width=0, size=16, bold=False, jc="left", shade=False):
    tcpr = "<w:tcPr>"
    if width:
        tcpr += '<w:tcW w:w="%d" w:type="dxa"/>' % width
    if span > 1:
        tcpr += '<w:gridSpan w:val="%d"/>' % span
    if shade:
        tcpr += '<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>'
    tcpr += "</w:tcPr>"
    return "<w:tc>%s%s</w:tc>" % (tcpr, para([run(text, size=size, bold=bold)], jc=jc))


def table(rows, ncols, widths, header=False, size=16, jc="left"):
    """rows: list of list of (text, span). widths: dxa per grid column."""
    b = '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>' \
        '<w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>' \
        '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>' \
        '<w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>' \
        '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/>' \
        '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    x = '<w:tbl><w:tblPr><w:tblW w:w="%d" w:type="dxa"/><w:jc w:val="center"/>' \
        '<w:tblBorders>%s</w:tblBorders><w:tblLayout w:type="fixed"/>' \
        '<w:tblCellMar><w:left w:w="50" w:type="dxa"/><w:right w:w="50" w:type="dxa"/></w:tblCellMar>' \
        '</w:tblPr><w:tblGrid>' % (sum(widths), b)
    x += "".join('<w:gridCol w:w="%d"/>' % w for w in widths) + "</w:tblGrid>"
    for ri, row in enumerate(rows):
        x += "<w:tr><w:trPr><w:cantSplit/></w:trPr>"
        col = 0
        for text, span in row:
            w = sum(widths[col:col + span])
            x += cell(text, span, w, size=size, bold=(header and ri == 0),
                      jc=("center" if (header and ri == 0) else jc), shade=(header and ri == 0))
            col += span
        x += "</w:tr>"
    return x + "</w:tbl>"


COL_W = 4900  # usable column width in dxa (approx 3.4in)


def sect_pr(cols, cont, footer=True):
    s = "<w:sectPr>"
    if footer:
        s += '<w:footerReference w:type="default" r:id="rId2"/>'
    if cont:
        s += '<w:type w:val="continuous"/>'
    s += '<w:pgSz w:w="12240" w:h="15840"/>'
    s += '<w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="540" w:gutter="0"/>'
    if cols == 2:
        s += '<w:cols w:num="2" w:space="360"/>'
    else:
        s += '<w:cols w:num="1"/>'
    return s + "</w:sectPr>"


def build_document(blocks, refs, rows_header):
    body = []
    # ---- title block (single column)
    body.append(para([run(TITLE, size=48)], jc="center", before=0, after=200))
    n = len(AUTHORS)
    aw = 10080 // n
    arows = ""
    for a in AUTHORS:
        pass
    cells = ""
    for a in AUTHORS:
        ps = para([run(a[0], size=22)], jc="center") + "".join(
            para([run(t, size=18, italic=True)], jc="center") for t in a[1:])
        cells += '<w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/></w:tcPr>%s</w:tc>' % (aw, ps)
    body.append('<w:tbl><w:tblPr><w:tblW w:w="%d" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>'
                '<w:tblGrid>%s</w:tblGrid><w:tr>%s</w:tr></w:tbl>'
                % (aw * n, "".join('<w:gridCol w:w="%d"/>' % aw for _ in AUTHORS), cells))
    # section break ending the title block
    body.append(para([run("", size=4)], jc="left", after=120, sect=sect_pr(1, False)))

    # ---- body (two columns)
    body.append(para([run("Abstract" + EM.strip(), size=18, bold=True, italic=True), run(ABSTRACT, size=18, bold=True)],
                     before=0, after=100, first=0))
    body.append(para([run("Keywords" + EM, size=18, bold=True, italic=True), run(KEYWORDS, size=18, bold=True, italic=True)],
                     before=0, after=160))
    for blk in blocks:
        kind = blk[0]
        if kind == "h1":
            body.append(para([run(blk[1], size=20, smallcaps=False, caps=False)], jc="center", before=160, after=80,
                             keep_next=True))
        elif kind == "h2":
            body.append(para([run(blk[1], size=20, italic=True)], jc="left", before=100, after=60, keep_next=True))
        elif kind == "p":
            body.append(para([run(blk[1], size=20)], first=200, after=60))
        elif kind == "fig":
            _, label, cap, key = blk
            rows = FIGS[key]
            widths = [COL_W // 2, COL_W - COL_W // 2]
            if key == "flow":
                widths = [COL_W]
                rows = [[(t, 1)] for (t, s) in [r[0] for r in rows]]
            body.append(table(rows, len(widths), widths, size=16, jc="center"))
            body.append(para([run(label + " ", size=16), run(cap, size=16)], jc="center", before=60, after=120))
        elif kind == "table":
            _, label, cap, head, rows = blk
            body.append(para([run(label, size=16, smallcaps=True)], jc="center", before=100, keep_next=True))
            body.append(para([run(cap, size=16, smallcaps=True)], jc="center", after=60, keep_next=True))
            widths = [520, 800, 1000, 1040, 1540]
            allrows = [[(h, 1) for h in head]] + [[(c, 1) for c in r] for r in rows]
            body.append(table(allrows, 5, widths, header=True, size=16, jc="left"))
            body.append(para([run("", size=8)], after=80))
    # references
    body.append(para([run("REFERENCES", size=20)], jc="center", before=160, after=80, keep_next=True))
    for i, r in enumerate(refs, 1):
        body.append(para([run("[%d]\t%s" % (i, r.replace("\"", "\"")), size=16)], jc="both", after=40,
                         left=360, hanging=360))
    xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
           '<w:document %s xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
           '<w:body>%s%s</w:body></w:document>') % (W, "".join(body), sect_pr(2, True))
    return xml


def build_footer():
    fld = ('<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
           '<w:r>%s<w:fldChar w:fldCharType="begin"/></w:r>'
           '<w:r>%s<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
           '<w:r>%s<w:fldChar w:fldCharType="separate"/></w:r>'
           '<w:r>%s<w:t>1</w:t></w:r>'
           '<w:r>%s<w:fldChar w:fldCharType="end"/></w:r></w:p>') % ((rpr(size=18),) * 5)
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr %s>%s</w:ftr>' % (W, fld)


STYLES = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles %s>'
          '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s" w:cs="%s"/>'
          '<w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>'
          '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>'
          '</w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
          '</w:styles>') % (W, FONT, FONT, FONT)

CONTENT_TYPES = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                 '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                 '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                 '<Default Extension="xml" ContentType="application/xml"/>'
                 '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
                 '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
                 '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
                 '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
                 '</Types>')

ROOT_RELS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
             '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
             '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
             '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
             '</Relationships>')

DOC_RELS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>'
            '</Relationships>')

CORE = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        '<dc:title>%s</dc:title><dc:creator>Occuaid team</dc:creator></cp:coreProperties>') % escape(TITLE)


def write_docx(blocks, refs):
    doc = build_document(blocks, refs, None)
    with zipfile.ZipFile(OUT_DOCX, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in (
            ("[Content_Types].xml", CONTENT_TYPES),
            ("_rels/.rels", ROOT_RELS),
            ("word/document.xml", doc),
            ("word/styles.xml", STYLES),
            ("word/footer1.xml", build_footer()),
            ("word/_rels/document.xml.rels", DOC_RELS),
            ("docProps/core.xml", CORE),
        ):
            zi = zipfile.ZipInfo(name, date_time=(2024, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(zi, data.encode("utf-8"))


def main():
    res = load_results()
    blocks, refs = build_content(res)
    write_docx(blocks, refs)
    print("wrote", OUT_DOCX)


if __name__ == "__main__":
    main()
