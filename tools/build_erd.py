#!/usr/bin/env python3
"""Build the OccuAid ERD files from schema.mysql.sql and schema.sqlite.sql.

Standard library only, no network. Writes:
  database/OccuAid_ERD.svg     visual ERD (deterministic layout, 4 domain clusters)
  database/OccuAid_ERD.drawio  the same diagram as editable draw.io XML (uncompressed mxGraphModel)
  database/OccuAid_ERD_paste.xml  bare mxGraphModel to paste onto a draw.io canvas
  database/OccuAid_ERD.mmd        the Mermaid source alone (draw.io: Arrange > Insert > Mermaid)
  database/ERD.md              the generated regions between <!-- BEGIN GENERATED:name --> markers
                               (Mermaid diagram, relationships, dictionary, keys, checks, indexes)

Then runs the consistency checks (also available alone as --check):
  * every table and column of schema.mysql.sql is in ERD.md, the SVG and the draw.io file
  * the SVG and draw.io file parse as XML, and no two boxes overlap, no connector crosses a box
  * every SQL statement in database/CRUD.md appears verbatim in php/*.php

The PNG (database/OccuAid_ERD.png) is rendered from the SVG with headless Chromium (not done by this script).
Run from anywhere:  python3 tools/build_erd.py [--check | --paper]

--paper writes only docs/paper/figures/OccuAid_ERD_paper.svg: the same 10 tables reduced to names, primary keys and
foreign-key columns, laid out to stay readable at the width of a page of the paper. It is rendered to PNG by
tools/render_svgs.cjs. The full ERD above is not touched.
"""
import os
import re
import sys
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape, quoteattr

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_DIR = os.path.join(ROOT, "database")
MYSQL = os.path.join(ROOT, "schema.mysql.sql")
SQLITE = os.path.join(ROOT, "schema.sqlite.sql")

# ------------------------------------------------------------------ schema parsing


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def strip_comments(sql):
    return "\n".join(l for l in sql.split("\n") if not l.strip().startswith("--"))


def create_bodies(sql):
    """Yield (table, [items]) where each item is one comma-separated definition joined onto one line."""
    sql = strip_comments(sql)
    for m in re.finditer(r"CREATE TABLE IF NOT EXISTS (\w+) \(\n(.*?)\n\)[^\n]*;", sql, re.S):
        items = []
        for line in m.group(2).split("\n"):
            if re.match(r"^  \S", line):
                items.append(line.strip())
            else:
                items[-1] += " " + line.strip()
        yield m.group(1), [i[:-1] if i.endswith(",") else i for i in items]


def balanced(text, start):
    """Text inside the parentheses that open at text[start]."""
    depth = 0
    for i in range(start, len(text)):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                return text[start + 1:i]
    raise ValueError("unbalanced: " + text)


def cols_of(s):
    return [c.strip() for c in s.split(",")]


def parse_mysql(path=MYSQL):
    tables = {}
    for name, items in create_bodies(read(path)):
        t = {"cols": [], "pk": [], "uk": [], "fk": [], "checks": [], "index": []}
        for it in items:
            first = it.split()[0]
            if first == "PRIMARY":
                t["pk"] = cols_of(balanced(it, it.index("(")))
            elif first == "UNIQUE":
                m = re.match(r"UNIQUE KEY (\w+) \((.*)\)", it)
                t["uk"].append((m.group(1), cols_of(m.group(2))))
            elif first == "KEY":
                m = re.match(r"KEY (\w+) \((.*)\)", it)
                t["index"].append((m.group(1), cols_of(m.group(2))))
            elif first == "CONSTRAINT":
                cname = it.split()[1]
                if " FOREIGN KEY " in it:
                    m = re.match(r"CONSTRAINT (\w+) FOREIGN KEY \((.*?)\) REFERENCES (\w+) \((.*?)\)(?: ON DELETE (.*))?$", it)
                    t["fk"].append({"name": m.group(1), "cols": cols_of(m.group(2)), "ref": m.group(3),
                                    "refcols": cols_of(m.group(4)), "on_delete": m.group(5) or ""})
                else:
                    t["checks"].append((cname, re.sub(r"\s+", " ", balanced(it, it.index("(")))))
            else:
                m = re.match(r"^(\w+)\s+(ENUM\([^)]*\)|\w+(?:\(\d+\))?(?:\s+UNSIGNED)?)\s*(.*)$", it)
                rest = m.group(3)
                gen = re.search(r"GENERATED ALWAYS AS \((.*)\) STORED", rest)
                t["cols"].append({"name": m.group(1), "type": m.group(2), "null": "NOT NULL" not in rest,
                                  "gen": gen.group(1) if gen else None})
        tables[name] = t
    return tables


def parse_sqlite(path=SQLITE):
    tables = {}
    sql = read(path)
    for name, items in create_bodies(sql):
        t = {"types": {}, "index": [], "partial": []}
        for it in items:
            if it.split()[0] in ("UNIQUE", "CONSTRAINT", "CHECK", "FOREIGN", "PRIMARY"):
                continue
            m = re.match(r"^(\w+)\s+(INTEGER|TEXT)\b", it)
            t["types"][m.group(1)] = m.group(2)
        tables[name] = t
    for m in re.finditer(r"CREATE (UNIQUE )?INDEX IF NOT EXISTS (\w+) ON (\w+) \((.*?)\)( WHERE (.*?))?;", strip_comments(sql)):
        tables[m.group(3)]["index"].append({"name": m.group(2), "unique": bool(m.group(1)), "on": m.group(4), "where": m.group(6)})
    return tables


# ------------------------------------------------------------------ model

DOMAINS = [
    ("Auth & Security", "#2F5496", "#EAF0FA", ["users", "sessions", "login_attempts"]),
    ("Governance", "#B45F06", "#FDF1E3", ["audit_log"]),
    ("Clinical", "#7B3F8F", "#F4ECF7", ["patients", "admissions", "placements"]),
    ("Facility", "#2E7D32", "#EAF5EA", ["room_types", "rooms", "beds"]),
]
DOMAIN_OF = {t: d[0] for d in DOMAINS for t in d[3]}
COLOR_OF = {t: d[1] for d in DOMAINS for t in d[3]}
TABLE_ORDER = ["users", "sessions", "login_attempts", "room_types", "rooms", "beds", "patients", "admissions", "placements", "audit_log"]

DESC = {
    ("users", "id"): "Surrogate key of the account.",
    ("users", "username"): "Sign-in name, unique.",
    ("users", "email"): "Sign-in email, unique. Either username or email signs in.",
    ("users", "password_hash"): "Password hash from PHP password_hash. The password itself is never stored.",
    ("users", "full_name"): "Display name, for example Supervisor Nurse.",
    ("users", "role"): "Role key: admitting_staff, supervisor_nurse or hospital_admin (Administrative Officer).",
    ("users", "is_active"): "1 = may sign in, 0 = blocked. No screen changes it, accounts are seeded.",
    ("users", "created_at"): "When the account was created (Asia/Manila).",
    ("users", "employee_id"): "Hospital employee number such as EMP-2026-0001, unique. NULL only for accounts created before staff registration existed.",
    ("users", "prc_license_no"): "PRC license number, 7 digits. Required for a Supervisor Nurse. Simulated data.",
    ("users", "prc_expiry_date"): "PRC license expiry date. Must not be in the past when the registration is made.",
    ("users", "gov_id_type"): "Government ID type: PhilHealth, SSS, Pag-IBIG, TIN, National ID, Passport or Driver's License.",
    ("users", "gov_id_number"): "Government ID number, checked against the pattern of its type. Screens and the audit log show only the last 4 characters.",
    ("users", "badge_rfid_uid"): "RFID badge UID for the demo Quick Tap helper, unique when set. It only fills in a username and never signs anyone in.",
    ("users", "two_factor_enabled"): "1 = the account chose two-factor sign-in. A stored flag only: no second factor is checked yet.",
    ("users", "status"): "active, or pending while an Administrative Officer has not approved the registration. A pending account has is_active 0.",
    ("sessions", "token_hash"): "SHA-256 of the session cookie token. The raw token is never stored.",
    ("sessions", "user_id"): "Account the session belongs to. Deleting the user deletes its sessions.",
    ("sessions", "created_at"): "When the session started.",
    ("sessions", "expires_at"): "When the session stops working (8 hours after login).",
    ("login_attempts", "id"): "Surrogate key of one failed sign-in.",
    ("login_attempts", "username"): "Throttle key, not a user id: account id or hashed name plus client address. No foreign key.",
    ("login_attempts", "attempted_at"): "When the failure happened. Five failures within 15 minutes lock the key for 30 seconds.",
    ("room_types", "id"): "Surrogate key of the room type.",
    ("room_types", "name"): "Type name such as ICU Single or Female Pediatric Ward, unique.",
    ("room_types", "category"): "Policy category the placement rules use: ICU, PRIVATE, ISOLATION, WARD or SEMI_PRIVATE.",
    ("room_types", "ward_kind"): "For wards only: MALE, FEMALE, GIRL_KID or BOY_KID. NULL for other categories.",
    ("room_types", "default_beds"): "Beds a new room of this type gets (1 to 8). 1 means single occupancy.",
    ("room_types", "default_amenities"): "Amenities text copied to a new room of this type.",
    ("room_types", "is_isolation_unit"): "1 for the isolation type.",
    ("rooms", "id"): "Surrogate key of the room.",
    ("rooms", "room_number"): "Number as typed, up to 20 characters, for example PVT-101.",
    ("rooms", "room_number_key"): "Generated: lower-case, trimmed room_number. Unique, so a number is never reused, even by a removed room.",
    ("rooms", "room_type_id"): "Type of the room.",
    ("rooms", "bed_capacity"): "Number of beds, 1 to 8.",
    ("rooms", "amenities"): "Amenities text, editable by the Administrative Officer.",
    ("rooms", "is_maintenance"): "1 = under maintenance, no placements allowed. Bed rows are kept.",
    ("rooms", "is_active"): "0 = removed (soft delete). The row stays because placements refer to it.",
    ("rooms", "created_at"): "When the room was added.",
    ("beds", "id"): "Surrogate key of the bed.",
    ("beds", "room_id"): "Room the bed is in.",
    ("beds", "bed_number"): "Position inside the room, 1 up to the capacity. Unique per room.",
    ("patients", "id"): "Surrogate key. The screen shows it as P-000123.",
    ("patients", "first_name"): "First name.",
    ("patients", "last_name"): "Last name.",
    ("patients", "birth_date"): "Date of birth. Age is computed from it, never stored.",
    ("patients", "sex"): "M or F. Wards must match it.",
    ("patients", "contact_number"): "Contact number. Not used for duplicate matching.",
    ("patients", "is_contagious"): "Current condition flag: contagious.",
    ("patients", "is_critical"): "Current condition flag: critical.",
    ("patients", "created_at"): "When the patient was first registered.",
    ("admissions", "id"): "Surrogate key of one hospital stay (admission episode).",
    ("admissions", "patient_id"): "Patient of this stay. A patient can have many stays over time.",
    ("admissions", "admitted_at"): "When the stay started (registration).",
    ("admissions", "status"): "AWAITING_PLACEMENT, ADMITTED or DISCHARGED.",
    ("admissions", "discharged_at"): "Set when status is DISCHARGED, NULL otherwise (CHECK).",
    ("admissions", "created_by"): "Admitting Staff account that registered the stay.",
    ("admissions", "open_patient_id"): "Generated: patient_id while the stay is not discharged, else NULL. Its unique key allows one open stay per patient.",
    ("placements", "id"): "Surrogate key of one placement (one bed during one stretch of the stay).",
    ("placements", "admission_id"): "Stay this placement belongs to.",
    ("placements", "bed_id"): "Bed used. NULL while awaiting placement.",
    ("placements", "room_id"): "Room of that bed. NULL while awaiting placement. Must be the bed's room (composite foreign key).",
    ("placements", "status"): "AWAITING_PLACEMENT, ACTIVE, MOVED or DISCHARGED.",
    ("placements", "placed_at"): "When the placement started (for AWAITING_PLACEMENT, when the patient was registered).",
    ("placements", "ended_at"): "When it ended (moved or discharged). NULL while open.",
    ("placements", "created_by"): "Account that made the placement: Admitting Staff for the waiting row, Supervisor Nurse for assign and move.",
    ("placements", "is_contagious"): "Patient condition recorded at this placement. NULL for older rows and waiting rows.",
    ("placements", "is_critical"): "Patient condition recorded at this placement. NULL for older rows and waiting rows.",
    ("placements", "active_bed_id"): "Generated: bed_id while status is ACTIVE, else NULL. Its unique key allows one active patient per bed.",
    ("placements", "open_admission_id"): "Generated: admission_id while status is AWAITING_PLACEMENT or ACTIVE, else NULL. Its unique key allows one open placement per stay.",
    ("audit_log", "id"): "Surrogate key of the entry.",
    ("audit_log", "action"): "Action code, for example room_added or reset_demo_data.",
    ("audit_log", "user_id"): "Account that acted. Becomes NULL if that account is deleted.",
    ("audit_log", "username"): "Username copied at the time, so the entry stays readable if user_id is NULL.",
    ("audit_log", "detail"): "Short text. Never patient data or secrets.",
    ("audit_log", "created_at"): "When it happened.",
    ("audit_log", "actor_role"): "Role of the account when it acted, copied so the entry stays readable if the account is deleted.",
    ("audit_log", "employee_id"): "Employee ID of the actor, copied the same way.",
    ("audit_log", "action_type"): "Upper-case action code, for example LOGIN, ADMIT_PATIENT, ASSIGN_ROOM, ROOM_ADD or APPROVE_STAFF. The screen shows the id as AUD-000123.",
    ("audit_log", "target_entity"): "What was acted on, for example Patient P-000123 or Room ICU-S1. Patient codes and room numbers only, never names.",
}

# SQLite has no stored generated columns in this schema. Partial or expression indexes do the same job.
SQLITE_ALT = {
    ("rooms", "room_number_key"): "none, unique expression index uq_rooms_number_key on lower(trim(room_number))",
    ("admissions", "open_patient_id"): "none, partial unique index uq_admissions_one_open on patient_id WHERE status <> 'DISCHARGED'",
    ("placements", "active_bed_id"): "none, partial unique index uq_placements_one_active_bed on bed_id WHERE status = 'ACTIVE'",
    ("placements", "open_admission_id"): "none, partial unique index uq_placements_one_open on admission_id WHERE status IN ('AWAITING_PLACEMENT', 'ACTIVE')",
}

REL_WORDS = {
    ("sessions", "user_id"): "A user can have many sessions (several devices). Each session belongs to one user. Deleting a user deletes its sessions.",
    ("admissions", "created_by"): "A user registers many admissions. Each admission records who registered it.",
    ("placements", "created_by"): "A user makes many placements. Each placement records who made it.",
    ("audit_log", "user_id"): "A user has many audit entries. An entry may have no user: if the user is deleted the column becomes NULL and the entry stays.",
    ("rooms", "room_type_id"): "A room type has many rooms. Each room has exactly one type.",
    ("beds", "room_id"): "A room has many beds. Each bed is in exactly one room.",
    ("placements", "bed_id"): "A bed can appear in many placements over time, but only one can be ACTIVE. A placement has zero beds only while awaiting placement.",
    ("placements", "room_id"): "A room can appear in many placements. A placement has zero rooms only while awaiting placement.",
    ("admissions", "patient_id"): "A patient has many admissions over time, only one open. Each admission is for exactly one patient.",
    ("placements", "admission_id"): "An admission has one or more placements. The first is created with the admission, and every move adds one. Each placement belongs to exactly one admission.",
}

CHECK_WORDS = {
    "ck_users_active": "is_active is 0 or 1.",
    "ck_users_2fa": "two_factor_enabled is 0 or 1.",
    "ck_users_status": "status is active or pending.",
    "ck_room_types_beds": "A type has 1 to 8 default beds.",
    "ck_room_types_iso": "is_isolation_unit is 0 or 1.",
    "ck_rooms_capacity": "A room has 1 to 8 beds.",
    "ck_rooms_flags": "is_maintenance and is_active are 0 or 1.",
    "ck_patients_flags": "is_contagious and is_critical are 0 or 1.",
    "ck_admissions_discharge": "discharged_at is filled exactly when status is DISCHARGED.",
    "ck_placements_target": "A waiting row has no bed and no room. Every other row has both.",
}

# ------------------------------------------------------------------ derived facts


def facts(my):
    """Per table: ordered rows with key badges, from the MySQL schema."""
    out = {}
    for name in TABLE_ORDER:
        t = my[name]
        fkcols = {}
        for fk in t["fk"]:
            for c in fk["cols"]:
                fkcols.setdefault(c, fk["ref"])
        ukcols = {c for _, cs in t["uk"] for c in cs}
        rows = []
        for c in t["cols"]:
            keys = []
            if c["name"] in t["pk"]:
                keys.append("PK")
            if c["name"] in fkcols:
                keys.append("FK")
            if c["name"] in ukcols:
                keys.append("UK")
            rows.append({"name": c["name"], "type": c["type"], "null": c["null"] and c["name"] not in t["pk"],
                         "gen": c["gen"], "keys": keys, "ref": fkcols.get(c["name"])})
        out[name] = rows
    return out


def single_fks(my):
    """Single-column foreign keys in schema order: (child, col, parent, refcol, nullable, on_delete)."""
    res = []
    for name in TABLE_ORDER:
        nullable = {c["name"]: c["null"] for c in my[name]["cols"]}
        for fk in my[name]["fk"]:
            if len(fk["cols"]) == 1:
                res.append((name, fk["cols"][0], fk["ref"], fk["refcols"][0], nullable[fk["cols"][0]], fk["on_delete"]))
    return res


def short_type(t):
    if t.startswith("ENUM"):
        return "ENUM"
    return t


# ------------------------------------------------------------------ Mermaid and markdown regions


def gen_mermaid(my):
    f = facts(my)
    lines = ["```mermaid", "erDiagram"]
    for child, col, parent, refcol, nullable, on_delete in single_fks(my):
        pside = "|o" if nullable else "||"
        lines.append('    %s %s--o{ %s : "%s"' % (parent, pside, child, col))
    lines.append("")
    for name in TABLE_ORDER:
        lines.append("    %s {" % name)
        for r in f[name]:
            typ = short_type(r["type"]).replace(" ", "_")
            keys = ", ".join(r["keys"])
            note = "generated" if r["gen"] else ("NULL" if r["null"] else "")
            lines.append("        %s %s%s%s" % (typ, r["name"], " " + keys if keys else "", ' "%s"' % note if note else ""))
        lines.append("    }")
    lines.append("```")
    return "\n".join(lines)


def md_cell(s):
    return s.replace("|", "\\|")


def gen_relationships(my):
    rows = ["| Parent | Child | Foreign key | Parent side | Child side | ON DELETE | In plain words |", "|---|---|---|---|---|---|---|"]
    for child, col, parent, refcol, nullable, on_delete in single_fks(my):
        rows.append("| `%s` | `%s` | `%s.%s` to `%s.%s` | %s | zero or many | %s | %s |" % (
            parent, child, child, col, parent, refcol, "zero or one" if nullable else "exactly one",
            on_delete if on_delete else "no action (delete refused)", REL_WORDS[(child, col)]))
    rows.append("")
    rows.append("`login_attempts` has no foreign key and no relationship. Its `username` column holds a throttle key, not a user id, "
                "so failed sign-ins for names that do not exist can be counted too.")
    comp = [fk for n in TABLE_ORDER for fk in my[n]["fk"] if len(fk["cols"]) > 1]
    for fk in comp:
        rows.append("")
        rows.append("The composite foreign key `%s` (`placements.(%s)` to `%s.(%s)`) is not drawn as a separate line. It adds one rule on top of the two lines above: "
                    "the room of a placement must be the room of its bed. It is skipped while either column is NULL (MATCH SIMPLE), which is the awaiting-placement row."
                    % (fk["name"], ", ".join(fk["cols"]), fk["ref"], ", ".join(fk["refcols"])))
    return "\n".join(rows)


def gen_dictionary(my, lite):
    f = facts(my)
    out = []
    for name in TABLE_ORDER:
        out.append("### `%s` (%s)\n" % (name, DOMAIN_OF[name]))
        out.append("| Column | Type (MySQL) | Type (SQLite) | Null | Key | Description |")
        out.append("|---|---|---|---|---|---|")
        for r in f[name]:
            if r["gen"]:
                mytype = "%s, generated stored: `%s`" % (r["type"], r["gen"])
                lt = SQLITE_ALT[(name, r["name"])]
            else:
                mytype = r["type"]
                lt = lite[name]["types"][r["name"]]
            key = ", ".join(("FK to `%s`" % r["ref"]) if k == "FK" else k for k in r["keys"])
            out.append("| `%s` | %s | %s | %s | %s | %s |" % (r["name"], md_cell(mytype), md_cell(lt), "YES" if r["null"] else "NO", key or "", DESC[(name, r["name"])]))
        out.append("")
    return "\n".join(out).rstrip()


def gen_unique(my, lite):
    rows = ["| Table | Unique key | Columns | What it guarantees |", "|---|---|---|---|"]
    words = {
        "uq_users_username": "No two accounts share a username.",
        "uq_users_email": "No two accounts share an email.",
        "uq_users_employee_id": "No two accounts share an employee ID. Many NULLs are allowed.",
        "uq_users_badge_rfid": "No two accounts share a badge UID. Many NULLs are allowed.",
        "uq_room_types_name": "Room type names are unique.",
        "uq_rooms_number_key": "One room per normalised number (trimmed, case-insensitive). Removed rooms keep their number.",
        "uq_beds_room_number": "Bed numbers do not repeat inside a room.",
        "uq_beds_id_room": "Parent key for the composite foreign key from `placements (bed_id, room_id)`.",
        "uq_admissions_one_open": "A patient has at most one open admission (status not DISCHARGED).",
        "uq_placements_one_active_bed": "A bed has at most one ACTIVE placement.",
        "uq_placements_one_open": "An admission has at most one open placement (AWAITING_PLACEMENT or ACTIVE).",
    }
    for n in TABLE_ORDER:
        for name, cols in my[n]["uk"]:
            rows.append("| `%s` | `%s` | %s | %s |" % (n, name, ", ".join("`%s`" % c for c in cols), words[name]))
    rows.append("")
    rows.append("`PRIMARY KEY` columns are unique as well: `id` on every table except `sessions`, whose primary key is `token_hash`.")
    return "\n".join(rows)


def gen_checks(my, lite):
    rows = ["| Table | Constraint | Rule in SQL | In plain words |", "|---|---|---|---|"]
    for n in TABLE_ORDER:
        for name, expr in my[n]["checks"]:
            rows.append("| `%s` | `%s` | `%s` | %s |" % (n, name, md_cell(expr), CHECK_WORDS[name]))
    rows.append("")
    rows.append("MySQL `ENUM` columns (`users.role`, `room_types.category`, `room_types.ward_kind`, `patients.sex`, `admissions.status`, `placements.status`) "
                "limit a column to a fixed list. SQLite has no ENUM, so `schema.sqlite.sql` uses `CHECK (... IN (...))` on the same columns, "
                "and also `CHECK (is_contagious IN (0, 1))` and `CHECK (is_critical IN (0, 1))` on `placements`.")
    return "\n".join(rows)


def gen_generated(my, lite):
    rows = ["| Rule | MySQL 8 (generated column + unique key) | SQLite (index) |", "|---|---|---|"]
    for n in TABLE_ORDER:
        for c in my[n]["cols"]:
            if not c["gen"]:
                continue
            uk = [k for k, cs in my[n]["uk"] if cs == [c["name"]]][0]
            ix = [i for i in lite[n]["index"] if i["name"] == uk][0]
            sq = "`%s` on `%s`%s" % (ix["name"], ix["on"], " WHERE `%s`" % ix["where"] if ix["where"] else "")
            rows.append("| `%s` (%s) | `%s %s GENERATED ALWAYS AS (%s) STORED` + `UNIQUE KEY %s (%s)` | %s |" % (
                uk, n, c["name"], c["type"], md_cell(c["gen"]), uk, c["name"], md_cell(sq)))
    rows.append("")
    rows.append("MySQL unique keys ignore NULL, so a generated column that is NULL for closed rows lets many closed rows exist while open rows stay unique. "
                "SQLite gets the same effect with a partial unique index. The SVG and draw.io diagrams show the generated columns in italics, and they exist only in the MySQL schema.")
    return "\n".join(rows)


def gen_ondelete(my, lite):
    rows = ["| Child column | Parent | ON DELETE | Effect |", "|---|---|---|---|"]
    for n in TABLE_ORDER:
        for fk in my[n]["fk"]:
            od = fk["on_delete"]
            eff = {"CASCADE": "Deleting the parent deletes the child rows.",
                   "SET NULL": "Deleting the parent keeps the child row and sets the column to NULL."}.get(od, "Deleting a parent row that still has children is refused (default, same as RESTRICT or NO ACTION).")
            rows.append("| `%s.(%s)` | `%s` | %s | %s |" % (n, ", ".join(fk["cols"]), fk["ref"], od or "none (default)", eff))
    rows.append("")
    rows.append("In practice the application never deletes `users`, `patients`, `admissions` or `placements` rows, except Reset Demo Data (see `database/CRUD.md`).")
    return "\n".join(rows)


def gen_indexes(my, lite):
    rows = ["| Table | Index | Columns | Purpose | MySQL | SQLite |", "|---|---|---|---|---|---|"]
    purpose = {
        "ix_sessions_user": "Find the sessions of one user.",
        "ix_sessions_expires": "Purge expired sessions.",
        "ix_login_attempts_user": "Count recent failures per throttle key.",
        "ix_rooms_type": "Rooms of one type (also the foreign key index).",
        "ix_patients_identity": "Duplicate check: `WHERE birth_date = ?`, names compared in PHP.",
        "ix_admissions_patient": "Admissions of one patient.",
        "ix_admissions_status": "Filter admissions by status.",
        "ix_placements_admission": "Placements of one admission.",
        "ix_placements_bed": "Placements of one bed.",
        "ix_placements_room": "Placements of one room.",
        "ix_audit_log_created": "Order and limit the audit log by time.",
    }
    for n in TABLE_ORDER:
        for name, cols in my[n]["index"]:
            sq = "yes" if any(i["name"] == name and not i["unique"] for i in lite[n]["index"]) else "MISSING"
            rows.append("| `%s` | `%s` | %s | %s | yes | %s |" % (n, name, ", ".join("`%s`" % c for c in cols), purpose[name], sq))
    rows.append("")
    rows.append("Unique keys (listed above) are indexes too. MySQL also creates an index for each foreign key by itself, for example on `created_by`.")
    return "\n".join(rows)


REGIONS = ["mermaid", "relationships", "dictionary", "unique", "checks", "generated", "ondelete", "indexes"]


def region_text(name, my, lite):
    return {"mermaid": lambda: gen_mermaid(my), "relationships": lambda: gen_relationships(my),
            "dictionary": lambda: gen_dictionary(my, lite), "unique": lambda: gen_unique(my, lite),
            "checks": lambda: gen_checks(my, lite), "generated": lambda: gen_generated(my, lite),
            "ondelete": lambda: gen_ondelete(my, lite), "indexes": lambda: gen_indexes(my, lite)}[name]()


def write_erd_md(my, lite):
    path = os.path.join(DB_DIR, "ERD.md")
    text = read(path)
    for name in REGIONS:
        pat = re.compile(r"(<!-- BEGIN GENERATED:%s -->\n).*?(<!-- END GENERATED:%s -->)" % (name, name), re.S)
        if not pat.search(text):
            raise SystemExit("ERD.md is missing the generated region: " + name)
        body = region_text(name, my, lite)
        text = pat.sub(lambda m: m.group(1) + body + "\n" + m.group(2), text)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


# ------------------------------------------------------------------ layout (shared by SVG and draw.io)

BOX_W = 350
HEAD_H = 32
ROW_H = 23
COL_X = [110, 620, 1130]  # box left edge of the three columns
PANEL_PAD = 18
PANEL_TITLE = 32
TOP = 62
WIDTH = 1626
GAP = 52  # vertical gap between boxes of one panel

LANES = {  # x of vertical connector segments
    "L1": 78, "L2": 50,                       # left of column 1
    "A_b": 500, "A_a": 524, "A_d": 548, "A_c": 572,  # gutter between column 1 and 2
    "B1": 1036, "B2": 1066,                    # gutter between column 2 and 3
    "R1": 1536, "R2": 1566,                    # right of column 3
}
assert WIDTH == LANES["R2"] + 60


def box_h(n_rows):
    return HEAD_H + n_rows * ROW_H


def layout(my):
    f = facts(my)
    boxes = {}
    panels = []

    def stack(col, names, y):
        top = y
        for n in names:
            h = box_h(len(f[n]))
            boxes[n] = {"x": COL_X[col], "y": y, "w": BOX_W, "h": h, "name": n}
            y += h + GAP
        return top, y - GAP

    def panel(title, color, tint, names, top, bottom, col):
        panels.append({"title": title, "color": color, "tint": tint, "x": COL_X[col] - PANEL_PAD, "y": top - PANEL_TITLE - PANEL_PAD // 2,
                       "w": BOX_W + 2 * PANEL_PAD, "h": bottom - top + PANEL_TITLE + PANEL_PAD // 2 + PANEL_PAD})

    y0 = TOP + PANEL_TITLE + PANEL_PAD // 2
    t, b = stack(0, DOMAINS[0][3], y0)
    panel(DOMAINS[0][0], DOMAINS[0][1], DOMAINS[0][2], DOMAINS[0][3], t, b, 0)
    y1 = b + PANEL_PAD + 30 + PANEL_TITLE + PANEL_PAD // 2
    t, b = stack(0, DOMAINS[1][3], y1)
    panel(DOMAINS[1][0], DOMAINS[1][1], DOMAINS[1][2], DOMAINS[1][3], t, b, 0)
    t, b = stack(1, DOMAINS[2][3], y0)
    panel(DOMAINS[2][0], DOMAINS[2][1], DOMAINS[2][2], DOMAINS[2][3], t, b, 1)
    t, b = stack(2, DOMAINS[3][3], y0)
    panel(DOMAINS[3][0], DOMAINS[3][1], DOMAINS[3][2], DOMAINS[3][3], t, b, 2)
    bottom = max(p["y"] + p["h"] for p in panels)
    legend = {"x": 40, "y": bottom + 26, "w": WIDTH - 80, "h": 108}
    return f, boxes, panels, legend


def row_y(box, f, col):
    """Vertical centre of a column's row."""
    names = [r["name"] for r in f[box["name"]]]
    return box["y"] + HEAD_H + names.index(col) * ROW_H + ROW_H // 2


# connection: (parent, parent col, child, child col, parent side, child side, lane key)
CONNECTIONS = [
    ("users", "id", "sessions", "user_id", "L", "L", "L1"),
    ("users", "id", "audit_log", "user_id", "L", "L", "L2"),
    ("users", "id", "placements", "created_by", "R", "L", "A_b"),
    ("users", "id", "admissions", "created_by", "R", "L", "A_a"),
    ("admissions", "id", "placements", "admission_id", "L", "L", "A_d"),
    ("patients", "id", "admissions", "patient_id", "L", "L", "A_c"),
    ("rooms", "id", "placements", "room_id", "L", "R", "B1"),
    ("beds", "id", "placements", "bed_id", "L", "R", "B2"),
    ("room_types", "id", "rooms", "room_type_id", "R", "R", "R1"),
    ("rooms", "id", "beds", "room_id", "R", "R", "R2"),
]


def edge_x(box, side):
    return box["x"] if side == "L" else box["x"] + box["w"]


def routes(my, f, boxes):
    """Each route: dict with points [(x, y)...] and the end styles. The first and last segments are horizontal."""
    nullable = {(c, col): nl for c, col, p, rc, nl, od in single_fks(my)}
    out = []
    for parent, pcol, child, ccol, pside, cside, lane in CONNECTIONS:
        pb, cb = boxes[parent], boxes[child]
        x1, y1 = edge_x(pb, pside), row_y(pb, f, pcol) + START_DY.get((parent, child), 0)
        x2, y2 = edge_x(cb, cside), row_y(cb, f, ccol)
        lx = LANES[lane]
        out.append({"parent": parent, "pcol": pcol, "child": child, "ccol": ccol, "pside": pside, "cside": cside,
                    "points": [(x1, y1), (lx, y1), (lx, y2), (x2, y2)],
                    "optional": nullable[(child, ccol)]})
    return out


# Two lines leave users.id on the left, and two lines reach placements on the right, one row apart.
# Offsets and label positions keep their symbols and labels from printing over each other.
START_DY = {("users", "sessions"): -5, ("users", "audit_log"): 5}
PARENT_LABEL_BELOW = {("users", "audit_log")}
CHILD_LABEL_BELOW = {("placements", "room_id")}


def direction(side):
    """+1 when the line leaves the box edge to the right, -1 to the left."""
    return 1 if side == "R" else -1


# ------------------------------------------------------------------ SVG

FONT = "'Noto Sans', 'DejaVu Sans', Calibri, Arial, sans-serif"
BADGE = {"PK": ("#F2C94C", "#4A3A00"), "FK": ("#9DC3E6", "#0B2E4F"), "UK": ("#A9D18E", "#1E3B0E")}


def svg_symbols(x, y, d, optional_parent, parent_end, label_dy=-11, show_label=True):
    """Crow's foot symbols at a box edge x, line running in direction d."""
    s = []
    st = 'stroke="#333" stroke-width="1.6" fill="none"'
    if parent_end:
        if optional_parent:  # zero or one: bar and circle
            s.append('<line x1="%d" y1="%d" x2="%d" y2="%d" %s/>' % (x + d * 9, y - 7, x + d * 9, y + 7, st))
            s.append('<circle cx="%d" cy="%d" r="4.5" fill="#fff" stroke="#333" stroke-width="1.6"/>' % (x + d * 19, y))
            label = "0..1"
        else:  # exactly one: two bars
            s.append('<line x1="%d" y1="%d" x2="%d" y2="%d" %s/>' % (x + d * 8, y - 7, x + d * 8, y + 7, st))
            s.append('<line x1="%d" y1="%d" x2="%d" y2="%d" %s/>' % (x + d * 14, y - 7, x + d * 14, y + 7, st))
            label = "1"
    else:  # zero or many: foot and circle
        s.append('<line x1="%d" y1="%d" x2="%d" y2="%d" %s/>' % (x, y - 8, x + d * 14, y, st))
        s.append('<line x1="%d" y1="%d" x2="%d" y2="%d" %s/>' % (x, y + 8, x + d * 14, y, st))
        s.append('<line x1="%d" y1="%d" x2="%d" y2="%d" %s/>' % (x, y, x + d * 14, y, st))
        s.append('<circle cx="%d" cy="%d" r="4.5" fill="#fff" stroke="#333" stroke-width="1.6"/>' % (x + d * 22, y))
        label = "0..N"
    if show_label:
        s.append('<text x="%d" y="%d" text-anchor="middle" font-size="11" font-weight="700" fill="#222" '
                 'stroke="#fff" stroke-width="3" paint-order="stroke">%s</text>' % (x + d * 17, y + label_dy, label))
    return "".join(s)


def svg_box(b, rows, color):
    n = b["name"]
    g = ['<g id="tbl-%s" class="table">' % n]
    g.append('<rect x="%d" y="%d" width="%d" height="%d" rx="6" fill="#fff" stroke="%s" stroke-width="1.8"/>' % (b["x"], b["y"], b["w"], b["h"], color))
    g.append('<path d="M%d %d a6 6 0 0 1 6 -6 h%d a6 6 0 0 1 6 6 v%d h-%d z" fill="%s"/>' % (
        b["x"], b["y"] + 6, b["w"] - 12, HEAD_H - 6, b["w"], color))
    g.append('<text x="%d" y="%d" font-size="16" font-weight="700" fill="#fff">%s</text>' % (b["x"] + 12, b["y"] + 21, n))
    for i, r in enumerate(rows):
        y = b["y"] + HEAD_H + i * ROW_H
        if i % 2 == 1:
            g.append('<rect x="%d" y="%d" width="%d" height="%d" fill="#F6F7F9"/>' % (b["x"] + 1, y, b["w"] - 2, ROW_H))
        for k, key in enumerate(r["keys"]):
            fill, ink = BADGE[key]
            bx = b["x"] + 8 + k * 27
            g.append('<rect x="%d" y="%d" width="25" height="15" rx="3" fill="%s"/>' % (bx, y + 4, fill))
            g.append('<text x="%.1f" y="%d" font-size="10" font-weight="700" text-anchor="middle" fill="%s">%s</text>' % (bx + 12.5, y + 15, ink, key))
        label = r["name"] + ("?" if r["null"] else "")
        style = ' font-style="italic"' if r["gen"] else ""
        g.append('<text class="col" x="%d" y="%d" font-size="13.5"%s fill="#1b1b1b">%s</text>' % (b["x"] + 92, y + 16, style, escape(label)))
        g.append('<text class="type" x="%d" y="%d" font-size="11.5" text-anchor="end" fill="#555">%s</text>' % (b["x"] + b["w"] - 10, y + 16, escape(short_type(r["type"]))))
    g.append("</g>")
    return "".join(g)


def svg_legend(lg):
    x, y = lg["x"], lg["y"]
    g = ['<g id="legend">', '<rect x="%d" y="%d" width="%d" height="%d" rx="10" fill="#fff" stroke="#999" stroke-width="1.2"/>' % (x, y, lg["w"], lg["h"]),
         '<text x="%d" y="%d" font-size="15" font-weight="700" fill="#222">Legend</text>' % (x + 20, y + 26)]
    yy = y + 52
    for k, label in (("PK", "primary key"), ("FK", "foreign key"), ("UK", "in a unique key")):
        fill, ink = BADGE[k]
        g.append('<rect x="%d" y="%d" width="25" height="15" rx="3" fill="%s"/>' % (x + 20, yy - 12, fill))
        g.append('<text x="%.1f" y="%d" font-size="10" font-weight="700" text-anchor="middle" fill="%s">%s</text>' % (x + 32.5, yy - 1, ink, k))
        g.append('<text x="%d" y="%d" font-size="12.5" fill="#222">%s</text>' % (x + 56, yy, label))
        yy += 24
        if k == "FK":
            yy -= 0
    bx = x + 300
    g.append('<text x="%d" y="%d" font-size="12.5" fill="#222"><tspan font-weight="700">name?</tspan> = column allows NULL</text>' % (bx, y + 52))
    g.append('<text x="%d" y="%d" font-size="12.5" font-style="italic" fill="#222">italic name</text>'
             '<text x="%d" y="%d" font-size="12.5" fill="#222">= generated column (MySQL only)</text>' % (bx, y + 76, bx + 84, y + 76))
    g.append('<text x="%d" y="%d" font-size="12.5" fill="#222">Lines join the parent key to the foreign key.</text>' % (bx, y + 100))
    cx = x + 760
    for i, (label, kind) in enumerate((("exactly one", "one"), ("zero or one (nullable foreign key)", "zero_one"), ("zero or many", "many"))):
        yy = y + 48 + i * 24
        g.append('<line x1="%d" y1="%d" x2="%d" y2="%d" stroke="#333" stroke-width="1.6"/>' % (cx, yy, cx + 60, yy))
        g.append(svg_symbols(cx, yy, 1, kind == "zero_one", kind != "many", show_label=False))
        g.append('<text x="%d" y="%d" font-size="12.5" fill="#222">%s</text>' % (cx + 76, yy + 4, label))
    g.append('<text x="%d" y="%d" font-size="12.5" fill="#222">login_attempts has no foreign key, so no line.</text>' % (cx + 330, y + 52))
    g.append("</g>")
    return "".join(g)


def build_svg(my):
    f, boxes, panels, legend = layout(my)
    rts = routes(my, f, boxes)
    width = WIDTH
    height = legend["y"] + legend["h"] + 30
    check_geometry(boxes, panels, legend, rts, width, height)
    s = ['<?xml version="1.0" encoding="UTF-8"?>',
         '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d" font-family="%s">' % (width, height, width, height, FONT),
         '<title>OccuAid database ERD</title>',
         '<rect width="%d" height="%d" fill="#fff"/>' % (width, height),
         '<text x="40" y="38" font-size="24" font-weight="700" fill="#1F3864">OccuAid database ERD</text>',
         '<text x="%d" y="38" font-size="13" text-anchor="end" fill="#555">10 tables, MySQL 8 schema (schema.mysql.sql). Crow\'s foot notation.</text>' % (width - 40)]
    for p in panels:
        s.append('<g class="panel"><rect x="%d" y="%d" width="%d" height="%d" rx="12" fill="%s" stroke="%s" stroke-width="1.4" stroke-dasharray="6 4"/>'
                 '<text x="%d" y="%d" font-size="16" font-weight="700" fill="%s">%s</text></g>' % (
                     p["x"], p["y"], p["w"], p["h"], p["tint"], p["color"], p["x"] + 16, p["y"] + 26, p["color"], escape(p["title"])))
    s.append('<g id="connectors" fill="none">')
    for r in rts:
        pts = " ".join("%d,%d" % p for p in r["points"])
        s.append('<g class="rel" data-parent="%s" data-child="%s"><polyline points="%s" stroke="#333" stroke-width="1.6" stroke-linejoin="round"/>%s%s</g>' % (
            r["parent"], r["child"], pts,
            svg_symbols(r["points"][0][0], r["points"][0][1], direction(r["pside"]), r["optional"], True,
                        label_dy=21 if (r["parent"], r["child"]) in PARENT_LABEL_BELOW else -11),
            svg_symbols(r["points"][-1][0], r["points"][-1][1], direction(r["cside"]), False, False,
                        label_dy=21 if (r["child"], r["ccol"]) in CHILD_LABEL_BELOW else -11)))
    s.append("</g>")
    for n in TABLE_ORDER:
        s.append(svg_box(boxes[n], f[n], COLOR_OF[n]))
    s.append(svg_legend(legend))
    s.append("</svg>")
    return "\n".join(s) + "\n", boxes, panels, rts


# ------------------------------------------------------------------ geometry checks


def rect_of(b):
    return (b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"])


def overlap(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def seg_hits_rect(p, q, r):
    """True if the axis-parallel segment p-q passes through the interior of rect r (touching the edge is fine)."""
    x0, x1 = sorted((p[0], q[0]))
    y0, y1 = sorted((p[1], q[1]))
    return x0 < r[2] and x1 > r[0] and y0 < r[3] and y1 > r[1] and not (x0 == x1 and (x0 <= r[0] or x0 >= r[2])) and not (y0 == y1 and (y0 <= r[1] or y0 >= r[3]))


def check_geometry(boxes, panels, legend, rts, width, height):
    names = list(boxes)
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            assert not overlap(rect_of(boxes[a]), rect_of(boxes[b])), "boxes overlap: %s and %s" % (a, b)
    for p in panels:
        assert p["x"] >= 0 and p["y"] >= 0 and p["x"] + p["w"] <= width and p["y"] + p["h"] <= height, "panel outside canvas: " + p["title"]
    prects = [(p["x"], p["y"], p["x"] + p["w"], p["y"] + p["h"]) for p in panels]
    for i, a in enumerate(prects):
        for b in prects[i + 1:]:
            assert not overlap(a, b), "panels overlap"
    lr = (legend["x"], legend["y"], legend["x"] + legend["w"], legend["y"] + legend["h"])
    assert not any(overlap(lr, pr) for pr in prects), "legend overlaps a panel"
    for n, b in boxes.items():
        r = rect_of(b)
        assert any(r[0] >= pr[0] and r[1] >= pr[1] and r[2] <= pr[2] and r[3] <= pr[3] for pr in prects), "box outside its panel: " + n
    for rt in rts:
        pts = rt["points"]
        for k in range(len(pts) - 1):
            assert pts[k][0] == pts[k + 1][0] or pts[k][1] == pts[k + 1][1], "diagonal segment"
            for n, b in boxes.items():
                assert not seg_hits_rect(pts[k], pts[k + 1], rect_of(b)), "connector %s->%s crosses box %s" % (rt["parent"], rt["child"], n)
            assert not seg_hits_rect(pts[k], pts[k + 1], lr), "connector crosses the legend"
        for x, y in pts:
            assert 0 <= x <= width and 0 <= y <= height, "connector outside canvas"
    # Vertical segments of different connectors must not share a lane over the same y range.
    verts = []
    for rt in rts:
        (_, _), (lx, y1), (_, y2), _ = rt["points"]
        verts.append((lx, min(y1, y2), max(y1, y2), rt))
    for i, a in enumerate(verts):
        for b in verts[i + 1:]:
            if a[0] == b[0] and a[1] < b[2] and b[1] < a[2]:
                assert False, "two connectors share lane x=%d" % a[0]


# ------------------------------------------------------------------ draw.io


def build_drawio(my):
    f, boxes, panels, legend = layout(my)
    rts = routes(my, f, boxes)
    cid = [1]

    def nid():
        cid[0] += 1
        return str(cid[0])

    cells = []
    for p in panels:
        cells.append('<mxCell id="%s" value=%s style="rounded=1;whiteSpace=wrap;html=1;fillColor=%s;strokeColor=%s;dashed=1;verticalAlign=top;align=left;spacingLeft=14;spacingTop=4;fontStyle=1;fontSize=16;fontColor=%s;" vertex="1" parent="1">'
                     '<mxGeometry x="%d" y="%d" width="%d" height="%d" as="geometry"/></mxCell>' % (
                         nid(), quoteattr(p["title"]), p["tint"], p["color"], p["color"], p["x"], p["y"], p["w"], p["h"]))
    rowid = {}
    for n in TABLE_ORDER:
        b = boxes[n]
        tid = nid()
        cells.append('<mxCell id="%s" value=%s style="swimlane;fontStyle=1;fontSize=15;startSize=%d;horizontal=1;collapsible=0;marginBottom=0;fillColor=%s;fontColor=#FFFFFF;strokeColor=%s;swimlaneFillColor=#FFFFFF;rounded=1;" vertex="1" parent="1">'
                     '<mxGeometry x="%d" y="%d" width="%d" height="%d" as="geometry"/></mxCell>' % (tid, quoteattr(n), HEAD_H, COLOR_OF[n], COLOR_OF[n], b["x"], b["y"], b["w"], b["h"]))
        for i, r in enumerate(f[n]):
            rid = nid()
            rowid[(n, r["name"])] = rid
            keys = " ".join(r["keys"])
            value = "%s%s%s : %s" % ((keys + "  ") if keys else "", r["name"], "?" if r["null"] else "", short_type(r["type"]))
            style = "text;strokeColor=none;fillColor=%s;align=left;verticalAlign=middle;spacingLeft=8;spacingRight=6;overflow=hidden;rotatable=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;fontSize=12;%s" % (
                "#F6F7F9" if i % 2 else "none", "fontStyle=2;" if r["gen"] else "")
            cells.append('<mxCell id="%s" value=%s style="%s" vertex="1" parent="%s"><mxGeometry y="%d" width="%d" height="%d" as="geometry"/></mxCell>' % (
                rid, quoteattr(value), style, tid, HEAD_H + i * ROW_H, b["w"], ROW_H))
    for r in rts:
        start = "ERzeroToOne" if r["optional"] else "ERmandOne"
        ex = 1 if r["pside"] == "R" else 0
        nx = 1 if r["cside"] == "R" else 0
        style = ("edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endFill=0;startFill=0;strokeWidth=1.6;startArrow=%s;endArrow=ERzeroToMany;"
                 "exitX=%d;exitY=0.5;exitDx=0;exitDy=0;entryX=%d;entryY=0.5;entryDx=0;entryDy=0;" % (start, ex, nx))
        cells.append('<mxCell id="%s" value="" style="%s" edge="1" parent="1" source="%s" target="%s"><mxGeometry relative="1" as="geometry"/></mxCell>' % (
            nid(), style, rowid[(r["parent"], r["pcol"])], rowid[(r["child"], r["ccol"])]))
    note = ("Legend: PK primary key, FK foreign key, UK in a unique key, name? allows NULL, italic = generated column (MySQL only). "
            "Line ends: exactly one, zero or one (nullable FK), zero or many. login_attempts has no foreign key.")
    cells.append('<mxCell id="%s" value=%s style="text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;fontSize=12;strokeColor=#999999;fillColor=#FFFFFF;spacing=8;rounded=1;" vertex="1" parent="1">'
                 '<mxGeometry x="%d" y="%d" width="%d" height="%d" as="geometry"/></mxCell>' % (nid(), quoteattr(note), legend["x"], legend["y"], legend["w"], 130))
    width = WIDTH
    height = legend["y"] + legend["h"] + 30
    return ('<mxfile host="app.diagrams.net"><diagram name="OccuAid ERD" id="occuaid-erd"><mxGraphModel dx="%d" dy="%d" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="%d" pageHeight="%d" math="0" shadow="0">'
            '<root><mxCell id="0"/><mxCell id="1" parent="0"/>%s</root></mxGraphModel></diagram></mxfile>\n' % (width, height, width, height, "".join(cells)))


# ------------------------------------------------------------------ draw.io SQL import

SQL_TYPES = {"INT", "TINYINT", "DATE", "DATETIME"}
SQL_FORBIDDEN = ["ENGINE", "CHARSET", "COLLATE", "CHECK", "GENERATED", "AUTO_INCREMENT", "UNSIGNED", "DEFAULT",
                 "KEY", "UNIQUE", "CONSTRAINT", "FOREIGN", "REFERENCES", "ENUM", "IF NOT EXISTS", "--", "/*", "`"]


def drawio_sql_type(t):
    """Plain type for draw.io's SQL import: no UNSIGNED, no display width, ENUM as VARCHAR(20)."""
    if t.startswith("ENUM"):
        return "VARCHAR(20)"
    t = t.replace(" UNSIGNED", "")
    return re.sub(r"^TINYINT\(\d+\)$", "TINYINT", t)


def gen_drawio_sql(my):
    out = []
    for n in TABLE_ORDER:
        t = my[n]
        lines = []
        for c in t["cols"]:
            lines.append("  %s %s%s" % (c["name"], drawio_sql_type(c["type"]), "" if c["null"] else " NOT NULL"))
        lines.append("  PRIMARY KEY (%s)" % ", ".join(t["pk"]))
        out.append("CREATE TABLE %s (\n%s\n);\n" % (n, ",\n".join(lines)))
    return "\n".join(out)


def parse_drawio_sql(text):
    """A tiny parser like draw.io's: statements split on ';', CREATE TABLE name ( ... ), one 'name TYPE' per column line."""
    tables = {}
    for stmt in [s.strip() for s in text.split(";") if s.strip()]:
        m = re.match(r"^CREATE TABLE (\w+) \(\n(.*)\n\)$", stmt, re.S)
        assert m, "not a plain CREATE TABLE statement: " + stmt[:60]
        cols = []
        for line in m.group(2).split("\n"):
            line = line.strip().rstrip(",")
            if line.startswith("PRIMARY KEY ("):
                assert re.match(r"^PRIMARY KEY \(\w+(, \w+)*\)$", line), line
                continue
            mc = re.match(r"^(\w+) (INT|TINYINT|DATE|DATETIME|VARCHAR\(\d+\)|CHAR\(\d+\))( NOT NULL)?$", line)
            assert mc, "column line draw.io may not read: " + line
            cols.append(mc.group(1))
        tables[m.group(1)] = cols
    return tables


# ------------------------------------------------------------------ checks


def sql_statements(md):
    """Statements in ```sql blocks of CRUD.md: blank-line separated, comment lines dropped."""
    out = []
    for block in re.findall(r"```sql\n(.*?)```", md, re.S):
        for stmt in re.split(r"\n\s*\n", block):
            lines = [l for l in stmt.split("\n") if l.strip()]
            comments = [l for l in lines if l.strip().startswith("--")]
            body = " ".join(l.strip() for l in lines if not l.strip().startswith("--"))
            if body:
                out.append((body.rstrip(";").strip(), " ".join(comments)))
    return out


def norm(s):
    return re.sub(r"\s+", " ", s).strip()


def run_checks():
    my = parse_mysql()
    lite = parse_sqlite()
    assert list(my) == TABLE_ORDER, "table list changed: update TABLE_ORDER and DOMAINS: %s" % list(my)
    assert sorted(lite) == sorted(my), "SQLite and MySQL schemas have different tables"
    for n in TABLE_ORDER:
        mc = [c["name"] for c in my[n]["cols"] if not c["gen"]]
        assert mc == list(lite[n]["types"]), "column mismatch between schemas in %s: %s vs %s" % (n, mc, list(lite[n]["types"]))
        for c in my[n]["cols"]:
            assert (n, c["name"]) in DESC, "missing description for %s.%s" % (n, c["name"])
    erd = read(os.path.join(DB_DIR, "ERD.md"))
    mer = re.search(r"```mermaid\n(.*?)```", erd, re.S).group(1)
    svg = read(os.path.join(DB_DIR, "OccuAid_ERD.svg"))
    drawio = read(os.path.join(DB_DIR, "OccuAid_ERD.drawio"))
    root = ET.fromstring(svg.encode("utf-8"))
    ET.fromstring(drawio.encode("utf-8"))
    ns = "{http://www.w3.org/2000/svg}"
    drawio_values = [c.get("value") or "" for c in ET.fromstring(drawio.encode("utf-8")).iter("mxCell")]
    for n in TABLE_ORDER:
        assert re.search(r"^    %s \{$" % n, mer, re.M), "table %s missing from the Mermaid diagram" % n
        assert "### `%s`" % n in erd, "table %s missing from the data dictionary" % n
        g = [e for e in root.iter(ns + "g") if e.get("id") == "tbl-" + n]
        assert len(g) == 1, "table %s missing from the SVG" % n
        svg_cols = [t.text.rstrip("?") for t in g[0].iter(ns + "text") if t.get("class") == "col"]
        assert n in [t.text for t in g[0].iter(ns + "text")], "table title missing in SVG for " + n
        assert n in drawio_values, "table %s missing from draw.io" % n
        for c in my[n]["cols"]:
            assert re.search(r"^        \S+ %s( |$)" % c["name"], mer.split("    %s {" % n)[1].split("    }")[0], re.M), "%s.%s missing in Mermaid" % (n, c["name"])
            assert "| `%s` |" % c["name"] in erd.split("### `%s`" % n)[1].split("### `")[0], "%s.%s missing in the dictionary" % (n, c["name"])
            assert c["name"] in svg_cols, "%s.%s missing in the SVG" % (n, c["name"])
            assert any(v.split(" : ")[0].split()[-1].rstrip("?") == c["name"] for v in drawio_values if " : " in v), "%s.%s missing in draw.io" % (n, c["name"])
    sqltxt = read(os.path.join(DB_DIR, "OccuAid_ERD_drawio.sql"))
    assert sqltxt == gen_drawio_sql(my), "OccuAid_ERD_drawio.sql is out of date: run python3 tools/build_erd.py"
    parsed = parse_drawio_sql(sqltxt)
    assert list(parsed) == TABLE_ORDER, "draw.io SQL tables differ from the schema"
    for n in TABLE_ORDER:
        assert parsed[n] == [c["name"] for c in my[n]["cols"]], "draw.io SQL columns differ from the schema in " + n
    bare = sqltxt.replace("PRIMARY KEY", "PRIMARY")
    for w in SQL_FORBIDDEN:
        assert w not in bare, "draw.io SQL contains excluded text: " + w
    pasted = read(os.path.join(DB_DIR, "OccuAid_ERD_paste.xml"))
    assert pasted.startswith("<mxGraphModel ") and pasted.endswith("</mxGraphModel>\n") and pasted.count("\n") == 1, "paste file must be one bare mxGraphModel line"
    assert ET.fromstring(pasted.encode("utf-8")).tag == "mxGraphModel"
    ncols = sum(len(my[n]["cols"]) for n in TABLE_ORDER)
    assert len(list(root.iter(ns + "g"))) > 0
    rels = [g for g in root.iter(ns + "g") if g.get("class") == "rel"]
    assert len(rels) == len(CONNECTIONS) == len(single_fks(my)), "connector count differs from the single-column foreign keys"
    declared = {(c, col, p) for c, col, p, rc, nl, od in single_fks(my)}
    drawn = {(c, cc, p) for p, pc, c, cc, ps, cs, ln in CONNECTIONS}
    assert declared == drawn, "drawn connectors differ from the schema foreign keys: %s" % (declared ^ drawn)
    # CRUD.md: every SQL statement must be a verbatim substring of the PHP code.
    crud = read(os.path.join(DB_DIR, "CRUD.md"))
    php = ""
    for fn in sorted(os.listdir(os.path.join(ROOT, "php"))):
        if fn.endswith(".php"):
            php += read(os.path.join(ROOT, "php", fn)) + "\n"
    php_n = norm(php)
    checked = skipped = 0
    for body, comments in sql_statements(crud):
        if "(not in php)" in comments or "(dynamic)" in comments:
            skipped += 1
            continue
        assert norm(body) in php_n, "CRUD.md statement not found verbatim in php/: " + body[:120]
        checked += 1
    assert checked >= 40, "too few SQL statements checked: %d" % checked
    print("checks passed: %d tables, %d columns in ERD.md, SVG and draw.io; %d relationships; %d CRUD statements verbatim in php/ (%d marked dynamic or not in php)" % (
        len(TABLE_ORDER), ncols, len(rels), checked, skipped))


# ------------------------------------------------------------------ simplified ERD for the paper (--paper)

PAPER_GRID = [  # (table, column 0-2, row 0-3)
    ("room_types", 0, 0), ("rooms", 0, 1), ("beds", 0, 2),
    ("patients", 1, 0), ("admissions", 1, 1), ("placements", 1, 2),
    ("sessions", 2, 0), ("users", 2, 1), ("audit_log", 2, 2), ("login_attempts", 2, 3),
]
# Row order inside a box is chosen so that connector lines do not cross.
PAPER_ROW_ORDER = {"placements": ["id", "admission_id", "room_id", "bed_id", "created_by"]}
P_BW, P_GAP, P_MARGIN, P_HEAD, P_ROW, P_VGAP = 310, 130, 25, 40, 32, 56


def build_paper_svg(my):
    f = facts(my)
    rows_of = {}
    for t in TABLE_ORDER:
        keep = [r for r in f[t] if "PK" in r["keys"] or "FK" in r["keys"]]
        order = PAPER_ROW_ORDER.get(t)
        if order:
            keep.sort(key=lambda r: order.index(r["name"]))
        rows_of[t] = keep
    nrows = 4
    row_h = [max(P_HEAD + P_ROW * len(rows_of[t]) for t, c, r in PAPER_GRID if r == i) for i in range(nrows)]
    row_y = [P_MARGIN]
    for i in range(1, nrows):
        row_y.append(row_y[-1] + row_h[i - 1] + P_VGAP)
    box = {}
    for t, c, r in PAPER_GRID:
        box[t] = (P_MARGIN + c * (P_BW + P_GAP), row_y[r], P_BW, P_HEAD + P_ROW * len(rows_of[t]))
    width = 2 * P_MARGIN + 3 * P_BW + 2 * P_GAP
    height = row_y[-1] + row_h[-1] + P_MARGIN + 44  # legend line

    def row_mid(t, col):
        x, y, w, h = box[t]
        i = [r["name"] for r in rows_of[t]].index(col)
        return y + P_HEAD + P_ROW * i + P_ROW // 2

    out = ['<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d" font-family="%s">' % (width, height, width, height, "Times New Roman, Liberation Serif, serif")]
    out.append('<rect width="100%" height="100%" fill="#FFFFFF"/>')
    lines = []
    labels = []

    def link(child, col, parent, optional):
        cx, cy, cw, ch = box[child]
        px, py, pw, ph = box[parent]
        dash = ' stroke-dasharray="9 6"' if optional else ""
        if cx == px:  # same column: vertical link, parent above or below child
            xm = cx + cw // 2 + (30 if child == "audit_log" else 0)
            if cy > py:
                y1, y2 = cy, py + ph
                labels.append((xm + 10, y1 - 8, "N"))
                labels.append((xm + 10, y2 + 24, "1"))
            else:
                y1, y2 = cy + ch, py
                labels.append((xm + 10, y1 + 24, "N"))
                labels.append((xm + 10, y2 - 8, "1"))
            lines.append((xm, y1, xm, y2, dash))
            return
        y1 = row_mid(child, col)
        pid = [r["name"] for r in rows_of[parent] if "PK" in r["keys"]][0]
        y2 = row_mid(parent, pid)
        if px < cx:  # parent to the left of child
            x1, x2 = cx, px + pw
            labels.append((x1 - 22, y1 - 6, "N"))
            labels.append((x2 + 8, y2 - 6, "1"))
        else:
            x1, x2 = cx + cw, px
            labels.append((x1 + 8, y1 - 6, "N"))
            labels.append((x2 - 22, y2 - 6, "1"))
        lines.append((x1, y1, x2, y2, dash))

    for child, col, parent, refcol, nullable, ondel in single_fks(my):
        link(child, col, parent, nullable)
    for x1, y1, x2, y2, dash in lines:
        out.append('<line x1="%d" y1="%d" x2="%d" y2="%d" stroke="#333333" stroke-width="2.5"%s/>' % (x1, y1, x2, y2, dash))
    for t in TABLE_ORDER:
        x, y, w, h = box[t]
        color = COLOR_OF[t]
        out.append('<rect x="%d" y="%d" width="%d" height="%d" fill="#FFFFFF" stroke="%s" stroke-width="2.5"/>' % (x, y, w, h, color))
        out.append('<rect x="%d" y="%d" width="%d" height="%d" fill="%s"/>' % (x, y, w, P_HEAD, color))
        out.append('<text x="%d" y="%d" font-size="24" font-weight="bold" fill="#FFFFFF" text-anchor="middle">%s</text>' % (x + w // 2, y + 28, t))
        for i, r in enumerate(rows_of[t]):
            ry = y + P_HEAD + P_ROW * i + 23
            tag = "PK" if "PK" in r["keys"] else "FK"
            fill, ink = BADGE[tag]
            out.append('<rect x="%d" y="%d" width="38" height="22" rx="4" fill="%s"/>' % (x + 10, ry - 17, fill))
            out.append('<text x="%d" y="%d" font-size="16" font-weight="bold" fill="%s" text-anchor="middle">%s</text>' % (x + 29, ry - 1, ink, tag))
            out.append('<text x="%d" y="%d" font-size="22" fill="#111111">%s</text>' % (x + 58, ry, r["name"]))
    for lx, ly, txt in labels:
        out.append('<text x="%d" y="%d" font-size="20" font-weight="bold" fill="#333333">%s</text>' % (lx, ly, txt))
    ly = height - 14
    out.append('<text x="%d" y="%d" font-size="19" fill="#333333">PK = primary key, FK = foreign key. 1 and N mark the one side and the many side of a link. Dashed line = the link may be empty.</text>' % (P_MARGIN, ly))
    out.append("</svg>")
    return "\n".join(out) + "\n"


# ------------------------------------------------------------------ main


def main():
    if "--paper" in sys.argv:
        out_dir = os.path.join(ROOT, "docs", "paper", "figures")
        os.makedirs(out_dir, exist_ok=True)
        with open(os.path.join(out_dir, "OccuAid_ERD_paper.svg"), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(build_paper_svg(parse_mysql()))
        print("wrote docs/paper/figures/OccuAid_ERD_paper.svg")
        return
    if "--check" in sys.argv:
        run_checks()
        return
    my = parse_mysql()
    lite = parse_sqlite()
    os.makedirs(DB_DIR, exist_ok=True)
    svg, boxes, panels, rts = build_svg(my)
    with open(os.path.join(DB_DIR, "OccuAid_ERD.svg"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(svg)
    with open(os.path.join(DB_DIR, "OccuAid_ERD.drawio"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(build_drawio(my))
    drawio = read(os.path.join(DB_DIR, "OccuAid_ERD.drawio"))
    model = re.search(r"<mxGraphModel.*</mxGraphModel>", drawio, re.S).group(0)
    with open(os.path.join(DB_DIR, "OccuAid_ERD_paste.xml"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(model + "\n")  # bare mxGraphModel: select all, copy, paste onto a draw.io canvas
    mer = re.search(r"```mermaid\n(.*?)```", region_text("mermaid", my, lite), re.S).group(1)
    with open(os.path.join(DB_DIR, "OccuAid_ERD.mmd"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(mer)  # for draw.io Arrange > Insert > Mermaid
    with open(os.path.join(DB_DIR, "OccuAid_ERD_drawio.sql"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(gen_drawio_sql(my))  # for draw.io Arrange > Insert > Advanced > SQL
    write_erd_md(my, lite)
    print("wrote database/OccuAid_ERD.svg, database/OccuAid_ERD.drawio, OccuAid_ERD_paste.xml, OccuAid_ERD.mmd, OccuAid_ERD_drawio.sql and the generated parts of database/ERD.md")
    run_checks()


if __name__ == "__main__":
    main()
