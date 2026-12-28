# Occuaid

Hospital room and bed management for three staff roles. Admitting staff register patients, supervisor nurses place, move and discharge them, and administrative officers manage rooms.

OccuAid runs in three ways, and the same screens and rules are used in all of them:

- **Store mode (default).** A static web app. No server, no database: all data lives in the browser (see Limitations). This is what GitHub Pages serves, and what Vercel serves until storage is connected.
- **Shared mode.** On Vercel with an Upstash Redis database connected, a Node function runs the same rules on the server and every device sees one copy of the data.
- **API mode.** The reference PHP and SQL backend (SQLite or MySQL), started locally with `./start-occuaid.sh` or on any PHP host. Several devices on one network share it with `--lan`.

For step-by-step instructions see `SETUP_GUIDE.md`. For the 10-minute presentation script see `DEFENSE_SCRIPT.md`. For how AI agents plan, hand off and verify work on this repo see [`AI_ARCHITECTURE.md`](AI_ARCHITECTURE.md).

## Downloads

The paper, its screenshots, the scripts (10-minute and 6-minute) and the database files are listed with download links in [DOWNLOADS.md](DOWNLOADS.md). One zip with everything is `downloads/OccuAid_GC_Pack.zip`. Rebuild it with `python3 tools/build_download_pack.py`.

## The hospital process OccuAid supports

1. A patient asks Admitting Staff for admission.
2. Admitting Staff checks OccuAid (Home and Capacity) for available rooms and beds.
3. Admitting Staff coordinates with the Supervisor Nurse, who manages the floor plan and clinical placement.
4. If no suitable room exists for the patient's condition, the admission is held or declined.
5. On the go-signal, Admitting Staff discusses pricing and financial capacity with the patient. This happens outside OccuAid, which has no pricing or billing feature.
6. Admitting Staff checks for an existing hospital record (the duplicate verification flow) and registers the patient into Awaiting Placement. The Supervisor Nurse performs the exact room and bed assignment, and later the doctor-approved moves and discharges.
7. The Administrative Officer oversees departments, manages room and bed inventory and amenities, handles escalated room issues, and sets rooms Under Maintenance or Available.

## How it works

| Part | Where | Notes |
|---|---|---|
| Web app | `docs/` | `index.html`, `app.js`, `style.css`. No build step. Design rules in `DESIGN.md`. |
| In-browser data layer | `docs/store.js` | Implements the same routes, role checks, validation and placement rules as the PHP API, on top of `localStorage`. |
| Mode switch | `docs/config.js` | `mode: 'store'` (default) uses the in-browser data layer. `mode: 'api'` sends requests to the PHP backend. In store mode the app also asks `api/health` at start: if it answers `shared: true`, the app switches to shared mode by itself (see Shared mode on Vercel). |
| Shared function | `api/handler.js`, `server/shared-handler.js` | Vercel Node function. Runs `docs/store.js` on the server against Upstash Redis (REST), so all devices share one copy. Same routes and rules as the other modes. |
| PHP backend | `php/` | PHP 8.4, PDO, JSON. Reference backend for local or server use. `php/router.php` serves `docs/` in api mode. |
| Launchers | `start-occuaid.sh`, `run_occuaid.sh`, `start-occuaid.bat` | One command starts the PHP backend on SQLite (`data/occuaid.db`) and opens the browser. |
| PHP entry for Vercel | `deploy/vercel-php/index.php` | The old vercel-php entry, moved out of `api/`. Not deployed and never run on Vercel. |
| Schemas | `schema.mysql.sql`, `schema.sqlite.sql` | Used by the PHP backend only. |
| Tests | `tests/` | PHP API suites on throwaway SQLite databases, and `tests/store.test.mjs` for the in-browser data layer. |
| Paper | `docs/paper/`, `paper-screenshots/` | Condensed two-column manuscript: `python3 docs/paper/build_paper.py` writes `Occuaid_Paper.docx` from `test-results.txt` and the figures in `docs/paper/figures/`. Figures come from `tools/capture_screenshots.cjs` (screenshots, index in `paper-screenshots/FIGURES_INDEX.md`), `python3 tools/build_erd.py --paper`, `python3 tools/build_paper_figures.py` and `node tools/render_svgs.cjs`. |

All URLs are relative, so the site works at the root of a host or under a sub-path such as `https://user.github.io/repo/`.

Room status is worked out from beds: **Available** has no occupied beds, **Near Full** has some occupied beds and at least one open bed, **Full** has no open beds, **Under Maintenance** is set by an administrator. The Under Maintenance count on Home counts rooms, not beds (`maintenance_rooms` in `GET /api/summary`); a 4-bed room counts 1, and toggling maintenance never changes bed capacity or bed records.

On first load the browser creates 32 rooms with 68 beds, their amenities and the three test accounts. The system starts blank: no patients, no admissions, no placements and no room under maintenance. Data is stored under the `localStorage` key `occuaid.state` and the signed-in session under `sessionStorage`. Changes made in one tab show in other tabs of the same browser through the `storage` event, and views also refresh every 15 seconds. In shared mode the 15 second refresh is replaced by version polling (see Shared mode on Vercel).

## Deploy

**GitHub Pages:** in the repository settings choose Pages, source "Deploy from a branch", branch `main`, folder `/docs`.

**Vercel:** import the repository. `vercel.json` sets `outputDirectory` to `docs`, runs no build, adds security headers, and rewrites `/api/:path*` to the single function `api/handler.js` (route passed as `?__path=`, so nested routes like `/api/auth/me` always reach it), gives it a 10 second `maxDuration`, and makes the page, `app.js`, `store.js` and `style.css` revalidate on every load (the script tags carry a `?v=` version, bump it when they change). The site works with no environment variables, in two states:

- *Before storage is connected:* `GET /api/health` answers `{ok: true, shared: false, storage: "none"}`, it adds a `hint` listing the names (never values) of storage-looking variables it found, every other `/api/*` route answers `503 shared_storage_not_configured`, and the app runs in store mode. Data is per browser, exactly like GitHub Pages.
- *After an Upstash Redis database is connected* (any prefix works: a `...KV_REST_API_URL` / `...KV_REST_API_TOKEN` pair, a `...REDIS_REST_URL` / `...REDIS_REST_TOKEN` pair, or else a `...REDIS_URL` / `...KV_URL` that is a `redis://` or `rediss://` URL. An `.upstash.io` URL is turned into REST; any other host, such as Redis Cloud, uses a small built-in RESP client over TCP/TLS) and the project is redeployed: `/api/health` answers `shared: true` with `storage: "redis-rest"` (or `"redis-tcp"`), `source` (the variable name used, never its value) and `reachable` (a PING check), and the app switches to shared mode on its own and shows "Shared across devices". The click-by-click steps are in `SETUP_GUIDE.md`.

**Any other static host** works too: publish the contents of `docs/`. It runs in store mode.

## Shared mode on Vercel

`server/shared-handler.js` runs the same rule engine as the browser (`docs/store.js`) inside a Vercel function, so the rules are enforced on the server and cannot be skipped from the browser. State is kept in Upstash Redis under `occuaid:state` with a counter `occuaid:version`; sessions are `occuaid:sess:<token>` (8 hours) and the browser holds only an HttpOnly cookie `occuaid_sid`.

- **Concurrent writes.** Each changing request loads the state, applies the rules, and writes it back with a compare-and-set on `occuaid:version`. If another request wrote first, the request is replayed on the fresh state (up to 6 attempts), so two devices cannot take the same bed. If it still loses, the function answers 503 "The system is busy. Please try again in a moment."
- **Sync between devices.** The browser polls `GET /api/version`, which is one Redis read, every 4 seconds while the tab is visible and in use, every 30 seconds after 2 minutes without input, and not at all while the tab is hidden. When the number changes, the open view reloads.
- **Free-tier budget.** One visible, active tab makes about 900 version polls an hour (3600 / 4). Upstash free-plan limits (daily commands, storage, connections) change over time, so check the current figures on the Upstash pricing page before a large demo. A handful of devices for a presentation is a small load by this estimate; leaving many tabs open all day is not.
- **Honest limits.** Everything in Limitations about sign-in still applies to the data in Redis (it is a demo, do not enter real patient data). GitHub Pages cannot run a function, so it stays per browser.

PHP was never run on Vercel: the free tier has no first-class PHP runtime, so the Vercel deployment uses this JavaScript function instead of `php/`.

## Test accounts

Created automatically in each browser (store mode), in the shared Redis database (shared mode) and in the PHP database (api mode, SQLite always, MySQL only with the seed variables below).

The role formerly labelled Hospital Administrator is now Administrative Officer. Only the label changed; the role key, permissions, username and password are the same.

| Role | Username | Password | Employee ID | Work email |
|---|---|---|---|---|
| Admitting Staff | `admitting` | `Admitting2025!` | `EMP-2026-0001` | `admitting@occuaid-hospital.ph` |
| Supervisor Nurse | `supervisor` | `Supervisor2025!` | `EMP-2026-0002` | `supervisor@occuaid-hospital.ph` |
| Administrative Officer (role key `hospital_admin`) | `admin` | `Admin2025!` | `EMP-2026-0003` | `admin@occuaid-hospital.ph` |

The passwords did not change. The demo Supervisor Nurse also has PRC license `0087654` that expires `2035-12-31`. Existing databases get the new employee IDs and emails on the first request (rows that already have an employee ID are not touched).

Passwords are stored as SHA-256 hashes in the static site (PHP uses `password_hash`).

**Sign-in lockout.** Five consecutive failed sign-ins for one account lock it for 30 seconds. The fifth failure and every attempt during the lock (even with the correct password) answer `429` with `retry_after_seconds` and a `Retry-After` header. The login page shows a live countdown, keeps the sign-in button disabled until it ends, and resumes the countdown after a reload. The username and its email form share one count, a successful sign-in clears it, and `GET /api/auth/lockout?username=...` reports the seconds left. The PHP backend stores attempts in the database, so the lock holds across browsers and devices. The static site stores them in that browser only.

**Welcome banner.** Home greets the signed-in role: Welcome, Admitting Staff, Welcome, Supervisor Nurse or Welcome, Administrative Officer.

### Staff registration and approval

On the login page, **Register as staff** opens a simulated Philippine healthcare registration form. A new account is created as `pending` and cannot sign in until an Administrative Officer approves it under **Staff Approvals** (`GET /api/admin/staff`, `POST /api/admin/staff/:id/approve` or `reject`). Rejecting deletes the pending account. Audit rows keep the actor's role and employee ID as they were.

| Field | Rule |
|---|---|
| Employee ID | `EMP-YYYY-NNNN`, for example `EMP-2026-0004`. Must be unique. |
| Work email | Must end in `@occuaid-hospital.ph`. Must be unique. |
| PRC license and expiry | Required for Supervisor Nurse: exactly 7 digits and an expiry date that is not in the past. Not required for the other roles. |
| Government ID | One type and number. PhilHealth 12 digits, SSS 10 digits, Pag-IBIG 12 digits, TIN 9 or 12 digits, other types 6 to 20 letters or digits. Only the last 4 characters are shown (masked) after saving. |
| Two-factor | A saved flag only (`two_factor_enabled`). No second step is asked at sign-in. |
| Password | Same strength rule as before, shown or hidden with the eye button. |

All data is simulated. Do not enter real license or government ID numbers.

**Quick Tap (demo only).** In a demo environment the login page shows a Quick Tap button. It reads a simulated RFID badge (`04A3F21B01`, `04A3F21B02`, `04A3F21B03`) through `POST /api/auth/badge` and only fills in the username. The password is still required. Outside a demo environment the button and route are off.

### Sound feedback

`docs/audio.js` makes short click, pop, toggle, success, warning and error sounds with the Web Audio API. It has no files and no dependencies. The browser only starts audio after the first tap or key press. A speaker button in the header (and on the login page) mutes it. The choice is saved in `localStorage` as `occuaid.sound.muted`. Sound is on by default.

`docs/mascots.js` loads the mascot registry (`docs/assets/mascots/mascotRegistry.json`), draws mascots as a 3-frame ping-pong at 8 FPS (frozen under reduced motion), runs the Bog desktop pet, the `occuaid:event` bus and the fault boundary (offline, 5xx and 404 panels with a TRY AGAIN button). The artwork is not in the repo; until the owner adds it to `docs/assets/mascots/` (see the README there), each mascot is an inline SVG placeholder. Test it with `node tests/mascot.test.mjs` (56 checks).

## Role guide

| Capability | Admitting Staff | Supervisor Nurse | Administrative Officer |
|---|---|---|---|
| Home, Capacity | yes | yes | yes |
| See patient names on beds | no | yes | no |
| Register patient | yes | no | no |
| Patients and Admissions pages | yes (read) | yes | no |
| Assign room, move, discharge | no | yes | no |
| Add room, rename, edit amenities, maintenance, remove | no | no | yes |
| Load Simulated Data (demo environments only, while no patient exists) | yes | yes | yes |
| Reset Demo Data (demo environments only) | no | no | yes |
| Admission history (View History on Admissions) | yes | yes | no |
| Audit Log tab (read only, filters, CSV export) | yes | yes | yes |
| Approve or reject staff registrations | no | no | yes |

Every route checks the role: a missing session is rejected as 401 and a wrong role as 403, in both the in-browser data layer and the PHP backend. In the static site this check runs in the browser, so it guards the screens and not the data (see Limitations).

## Placement policy

The nurse picks a room, then a vacant bed. Rooms a patient may never use are blocked and cannot be overridden. Judgment calls are warnings that need a confirmation naming the exact warning codes.

**Duplicate patients and Patient ID.** Every patient has a Patient ID shown as `P-` plus the numeric database id zero-padded to six digits (id 123 is `P-000123`). It appears in the duplicate list, the Patients tab, Patient Details and Admission History, and the API returns it as `patient_code`. Registration looks for patients with the same first name, last name and birth date, compared trimmed and case-insensitive. The contact number is ignored: a different contact does not hide a match and a shared contact alone is not a match. A same surname and birth date with a different first name, or the same name with a different birth date, registers with no warning. There is no unique constraint on (`first_name`, `last_name`, `birth_date`) in either schema, because two different people can share all three.

`POST /api/patients` takes an optional `resolution`:

| Request | Result |
|---|---|
| no `resolution`, no match | 201, a new patient |
| no `resolution`, one or more matches | 409 `code: duplicate_patient` with `warning` "A patient with the same name and date of birth already exists. Please verify whether this is an existing patient or a different individual." and `matches[]` (`patient_id` such as `P-000123`, `id`, `first_name`, `last_name`, `birth_date`, `contact_number`, `has_open_admission`). Nothing is created |
| `resolution: "existing"`, `existing_patient_id` | The id must be one of the matches for this name and birth date, otherwise 422 (a forged or stale id is refused). If that patient has an open admission: 409 `duplicate_active` with a clear message. Otherwise 201: a new admission episode under the same patient id; contact number, sex and condition flags are taken from the form (placement needs the current values), name and birth date are never changed |
| `resolution: "new"` | 201, always a new patient row with a new id, even when every field is identical. Nothing is merged or overwritten |

The older `confirm_duplicate` flag and the `possible_duplicate` warning were removed. `resolution: "new"` together with an `existing_patient_id` is rejected with 422 (`errors.existing_patient_id`) in both the PHP backend and the in-browser store, so a stale id can never reach a new registration. In the form the 409 opens a two-step resolution: the warning and the two choices Select an Existing Patient and Register as a New Patient, with neither chosen, the match list hidden and Confirm disabled. Register as a New Patient keeps the list hidden and Confirm sends only `resolution: "new"`. Select an Existing Patient shows the matches in a scrollable list (a match with an open admission carries an Open Admission badge and cannot be picked); one record must be picked before Confirm is enabled, and Confirm sends `resolution: "existing"` with that record's numeric `id` (not the `P-` code). Switching between the choices clears the selection. The submit button is disabled while a request is in flight, so a double click creates one record.

ID counters: the static store keeps its own counters in `localStorage`, so after Reset Demo Data the next patient is `P-000001` again. The PHP backend uses database auto-increment, which a reset does not rewind, so ids keep counting up. Both are expected.

**Condition.** Registration and every move carry the patient's condition: Stable, Contagious/Infectious, Critical. Stable excludes the other two and the two flags may be combined. Sending nothing, or Stable together with a flag, is rejected with 422 (`errors.condition`). Stable is not stored; it is the absence of both flags. The condition at each placement is recorded in `placements.is_contagious` and `placements.is_critical` (NULL on rows created before this change) and returned as `is_contagious`, `is_critical` and `condition` by the placement and history endpoints.

**Hard blocks by room type** (the saved condition applies to an assignment, the reassessed condition to a move):

| Condition | Rooms allowed |
|---|---|
| Stable, aged 18 or younger | Private, Semi-Private and only the sex-matched Pediatric Ward (Male Pediatric Ward for male, Female Pediatric Ward for female). Adult wards and the other-sex pediatric ward are blocked |
| Stable, aged 19 or older | Private, Semi-Private and the sex-matched adult ward. No pediatric ward |
| Critical only | ICU Three-Bed and Private |
| Contagious only | Isolation and Private |
| Contagious and critical | ICU Single and Private |

The ICU kind comes from the room type configuration (category ICU with `room_types.default_beds` 1 or 3), never from a room's own bed count. Wards must always match the patient's sex. Round 7 coverage confirms the Male Pediatric Ward is offered and accepted for stable males aged 18 or younger in assign and move, and excluded when the room is Full or Under Maintenance. Age is whole years in Asia/Manila calendar terms: a patient is 18 until the day before the 19th birthday, and on the 19th birthday every pediatric ward is closed and the adult ward of the patient's sex opens. Contagious or critical patients never get a pediatric or adult ward (the condition rows above apply, whatever the age). The rule is enforced in the PHP backend and the static store for assign, move and move reassessment, keys on `room_types.ward_kind` (`GIRL_KID`, `BOY_KID`, `MALE`, `FEMALE`), never on display names, and returns 409 `placement_blocked` with the reason. **Round 6 change:** round 5 let a stable minor use the adult ward of their sex; that is now blocked. `GET /api/rooms/eligible` accepts optional `is_stable`, `is_contagious` and `is_critical` query parameters (validated like registration) so a move can list rooms for the reassessed condition without saving it.

**Move.** `POST /api/admissions/{id}/move` requires the condition body (`is_stable`, `is_contagious`, `is_critical`) with `room_id` and `bed_id`. The target is validated against that condition in the same transaction. On success the patient's condition is saved, the old placement becomes Moved and a new Active placement is created under the same admission, so the admissions count does not change and nothing is deleted. A violation returns 409 `placement_blocked` and changes nothing.

**Other blocks (no override):** room under maintenance or removed, bed already taken, bed not in the chosen room, and a patient who already has an open admission (`duplicate_active`).

**Warnings (confirm to continue):**

| Situation | Code |
|---|---|
| Contagious patient into a room holding a non-contagious patient | `CONTAGIOUS_WITH_NON_CONTAGIOUS` |
| Non-contagious patient into a room holding a contagious patient | `NON_CONTAGIOUS_WITH_CONTAGIOUS` |

Age is now a hard block (a pediatric ward is closed from the 19th birthday), so `WARD_AGE_MISMATCH`, `CONTAGIOUS_IN_ICU` and `CRITICAL_IN_ISOLATION` no longer exist. The constant `PRIVATE_PERMITTED_FOR_FLAGGED` was removed: Private is part of every flagged condition's list. The two contagion mixing warnings stay as a safeguard; the policy keeps flagged patients out of shared rooms, so they appear only if stored data was changed outside the app.

## Admission history, sorting and room numbers

- **History view.** On Admissions, View History lists every admission episode for that patient (episode number, status, admitted and discharged times) with its placement trail, so repeat admissions can be told apart.
- **Natural sorting.** Room lists sort by room type name A to Z, then by room number in natural order (`ICU-S2` before `ICU-S10`), then by id. Every room list returned by the API (Capacity, Room Management and the room picker) uses this order.
- **Unique room numbers.** A room number is unique ignoring case and surrounding spaces. Adding or renaming onto an existing number returns 409, and a deactivated room keeps its number reserved. An administrator can rename a room (`PATCH /api/rooms/{id}` with `room_number`).

## Blank default and Load Simulated Data

The app starts **blank**: the 32 rooms, 68 beds, amenities and the three accounts exist, but there are no patients, admissions or placements, every room is Available, and no room is under maintenance. This holds for the static site and for the PHP backend. `OCCUAID_SEED_DEMO` no longer seeds anything and is ignored.

**Load Simulated Data.** In a demo environment (`env: 'demo'` in `docs/config.js`, or `OCCUAID_ENV=demo` for PHP) Home shows a **Load Simulated Data** button to every role. It asks for confirmation and then adds an optional sample hospital. Route: `POST /api/demo/load-sample`, any signed-in role. It answers 401 signed out, 403 outside a demo environment, and 409 when any patient already exists (reset first). A successful load writes a `load_sample_data` row to `audit_log`. The response has `loaded` and `skipped` counts.

All names are fictional Filipino names with `09XXXXXXXXX` mobile numbers, and every row is created through the real registration, assign, move and discharge rules, so no sample placement can break the placement policy.

- **10 active patients:** three critical in ICU (ICU-S1, and two in the three-bed ICU-T1), one contagious in Isolation (ISO-1), Private (PVT-102), Semi-Private (SP-1), male and female wards (MW-1 holds two, FW-1 one), and a child, Mika Dizon (8), in the Female Pediatric Ward (GW-1). Jose Mendoza was placed in PVT-101 and moved to MW-1 yesterday.
- **4 awaiting placement:** Nestor Pascual (a readmission, see below), Rosario Navarro, Joshua Lim (a 10 year old boy) and Gloria Ramos (critical).
- **5 discharged history patients:** Felicidad Ocampo, Antonio Salazar (contagious, Isolation), Rhea Castillo (critical, ICU), Miguel Fernandez (moved from Private to a ward before discharge) and Liza Soriano (a child in the Female Pediatric Ward).
- **Readmission:** Nestor Pascual has two admissions. The first was Private, then Semi-Private (Moved, then Discharged); the second is awaiting placement. History shows both episodes.
- **Capacity mix:** Available, Near Full and Full rooms all appear. The load never changes maintenance settings.
- **Unavailable rooms:** a sample patient whose room was removed, is under maintenance, was renamed (PHP matches by room number) or lacks the bed is skipped whole. Rooms are never re-created or reactivated. The response and audit detail report the skipped count.
- **Timestamps:** relative to the moment of loading, in Asia/Manila. Admissions are 0 to 6 days old, the move is yesterday and discharges are 1 to 5 days ago, always in chronological order.

The dataset lives in `DEMO_PATIENTS` in `docs/store.js` and `demo_patients()` in `php/demo.php`. The two lists are identical.

**Upgrade note (DATA_VERSION 3).** The stored state carries a version (`DATA_VERSION` in `docs/store.js`, now 3). A browser that holds data from an older version, including the version 2 sample dataset, discards its local data once on the first load and starts blank. Data already at version 3 is left alone, so work done in a browser is never replaced except by Reset Demo Data. Use Load Simulated Data afterwards if you want the sample.

## Reset Demo Data

Administrative Officer only. Room Management shows a Reset Demo Data button when the site is a demo. It opens a two-step confirmation that names what is cleared and what is kept.

- **Cleared:** all patients, admissions and bed placements, including placement history. Every bed becomes free. The system is blank again.
- **Kept:** rooms, room types, bed capacities, amenities, maintenance settings, user accounts, sessions and the audit log.
- **Audit:** the reset writes a `reset_demo_data` row to the `audit_log` table (action, admin user, Asia/Manila time, cleared counts) in the same transaction as the deletes. The table survives resets.
- **Afterwards:** Load Simulated Data works again.

The API route is `POST /api/admin/reset-demo`. It answers 401 signed out, 403 for other roles, and 403 when the environment is not a demo. The response is `{ok, cleared, reset_at, reset_by}`. The gate is the environment variable `OCCUAID_ENV`: only `OCCUAID_ENV=demo` allows a reset or a load. Unset or `production` refuses both. Do not set it on a production server.

```
OCCUAID_ENV=demo OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

The static site declares itself a demo in `docs/config.js` (`env: 'demo'`). Set `env` to anything else to remove both actions.

## Audit log

The `audit_log` table records who did what and when. Every role sees it in the **Audit Log** tab (read only): admitting staff, supervisor nurse and administrative officer. Each entry shows the time (Asia/Manila), the person (name, role and employee ID), the action, the target and a short detail. The tab can filter by role, action and text, and can download the shown rows as CSV. It updates by itself: other devices in shared and API mode through the normal polling, other tabs of the same browser in static mode. A row is written in the same transaction as the change it records, so a refused or failed action leaves no row. Rows hold no patient data beyond the patient code and no secrets.

| Action type | Written when |
| --- | --- |
| `LOGIN`, `LOGOUT` | A successful sign-in and a sign-out |
| `REGISTER_STAFF`, `APPROVE_STAFF`, `REJECT_STAFF` | A staff registration and the administrator's decision |
| `ADMIT_PATIENT`, `ASSIGN_ROOM`, `MOVE_PATIENT`, `DISCHARGE` | Patient registration, placement, move and discharge (patient code only) |
| `ROOM_ADD`, `ROOM_UPDATE`, `ROOM_MAINTENANCE`, `ROOM_REMOVE` | Room changes by the Administrative Officer |
| `RESET_DEMO`, `LOAD_SAMPLE` | Demo reset and sample load, with counts |

**Failed sign-ins are not logged.** Anyone can send them without signing in, and they would push real entries out of the capped log. `login_attempts` (and the lockout counter) is the record of failed attempts.

**Routes.** `GET /api/audit-log` (every signed-in role; optional `limit`, `action_type`, `actor_role`, `since_id`, `q`). `GET /api/admin/audit-log` stays administrator only and feeds the older audit list in Room Management. Reset Demo Data never deletes audit rows.

**Retention.** The static site and shared mode keep the newest 2000 entries (plus a 450 KB size guard). When the cap is reached, the oldest sign-in and sign-out rows are dropped first, so repeated sign-ins cannot push out action rows in the stored state. At 2000 entries the per-browser state is about 377 KB and the shared state about 476 KB. The PHP database keeps every row.

## Database design documents

The database design is in the `database/` folder. It is generated from the two schema files, so it matches them.

- [ERD with data dictionary](database/ERD.md): Mermaid diagram (GitHub draws it), every column and key, cardinality in plain words, CHECK rules, indexes.
- ERD picture: [SVG](database/OccuAid_ERD.svg) and [PNG](database/OccuAid_ERD.png). Editable in draw.io: [OccuAid_ERD.drawio](database/OccuAid_ERD.drawio).
- Copy into draw.io (details in [ERD.md](database/ERD.md#copy-into-drawio)), best first:
  1. Fully drawn with connectors: open [OccuAid_ERD_paste.xml](https://github.com/Magicman-jpeg/Database-Occuaid-Modified/blob/main/database/OccuAid_ERD_paste.xml), click Raw ([raw link](https://raw.githubusercontent.com/Magicman-jpeg/Database-Occuaid-Modified/main/database/OccuAid_ERD_paste.xml)), select all, copy, click the empty draw.io canvas and press Ctrl+V.
  2. Entity boxes from SQL: copy [OccuAid_ERD_drawio.sql](https://github.com/Magicman-jpeg/Database-Occuaid-Modified/blob/main/database/OccuAid_ERD_drawio.sql), then Arrange > Insert > Advanced > SQL, paste, Insert, and draw the connectors from the relationship list in ERD.md.
  3. Mermaid: copy [OccuAid_ERD.mmd](https://github.com/Magicman-jpeg/Database-Occuaid-Modified/blob/main/database/OccuAid_ERD.mmd), then Arrange > Insert > Mermaid, paste. It becomes one shape.
- [CRUD reference](database/CRUD.md): role by table matrix, and for each operation the route, allowed roles, exact SQL, locking and the constraints that protect it.
- Word version of both: `OccuAid_ERD_and_CRUD.docx`.
- **ERD downloads, all in `database/`:** `OccuAid_ERD.png` and `OccuAid_ERD.svg` (pictures, open in any browser or image viewer), `OccuAid_ERD.drawio` (File > Open from > Device in draw.io), `OccuAid_ERD_paste.xml` (copy the text, paste on the draw.io canvas), `OccuAid_ERD_drawio.sql` (Arrange > Insert > Advanced > SQL), `OccuAid_ERD.mmd` (Mermaid text, paste into draw.io or mermaid.live) and `ERD.md` (the diagram plus the data dictionary, which GitHub draws). On GitHub open a file and use the download button, or click Raw and save.

Rebuild after a schema change: `python3 tools/build_erd.py` (diagram files and generated tables, with a consistency check), then `python3 tools/build_word_docs.py`. The PNG is rendered from the SVG with a browser.

## Database design notes

- **Indexes.** `ix_patients_identity (birth_date, last_name, first_name)` serves the duplicate check, which is `WHERE birth_date = ?` followed by a case-insensitive, trimmed name comparison in PHP (the contact number is not part of matching). It replaces `ix_patients_lookup`, which led with a column the query no longer uses. Both schemas have the same secondary indexes: `ix_sessions_user`, `ix_sessions_expires`, `ix_login_attempts_user`, `ix_rooms_type`, `ix_patients_identity`, `ix_admissions_patient`, `ix_admissions_status`, `ix_placements_admission`, `ix_placements_bed`, `ix_placements_room` and `ix_audit_log_created`. MySQL also creates indexes for foreign keys by itself (for example on `created_by`). SQLite does not, and those two small tables do not need them.
- **Room and bed always agree.** `placements.room_id` can be derived from `bed_id`. The database now enforces it: `beds` has `UNIQUE (id, room_id)` (`uq_beds_id_room`) and `placements` has `FOREIGN KEY (bed_id, room_id) REFERENCES beds (id, room_id)` (`fk_placements_bed_room`). A placement whose room is not the bed's room is rejected. Both MySQL (InnoDB) and SQLite use MATCH SIMPLE, so the check is skipped while either column is NULL, which is exactly an `AWAITING_PLACEMENT` row (the existing CHECK already requires both or neither). The single-column foreign keys to `beds` and `rooms` are kept: they stay valid, existing databases already have them, and removing them would need extra migration for no gain.
- **Write paths.** Assign and move set `bed_id` and `room_id` together from the locked bed and room. Discharge changes only status and `ended_at`. The demo seed goes through the same assign and move functions. Reset deletes `placements` first, then `admissions`, then `patients`, and never touches `beds`. Removing a room deletes beds only when the room has no placement rows.

**Existing SQLite databases.** The bootstrap migrates in place on the first request: it drops `ix_patients_lookup`, adds the new indexes with `CREATE INDEX IF NOT EXISTS`, creates `audit_log` when missing, and adds two named triggers, `trg_placements_bed_room_ins` and `trg_placements_bed_room_upd`, that abort a placement whose room is not its bed's room. SQLite cannot add a foreign key to an existing table without rebuilding it (the 12-step procedure with foreign keys off and a table copy), which risks data and locks. The triggers give the same rule on the same columns, are idempotent, and are not created on a database that already has the composite foreign key. They check only new and changed placements, so rows already in the database are never touched.

## Existing MySQL databases

The MySQL path was not run in this repository (no MySQL server was available). The bootstrap runs the steps below once, each guarded by `information_schema`, logs and skips a step it is not allowed to run, and never deletes or edits rows. To run them by hand, start with the pre-check, which must return no rows:

```sql
-- Placements whose room is not the room of their bed (each row is a clash to review by hand).
SELECT p.id, p.bed_id, p.room_id AS placement_room, b.room_id AS bed_room
  FROM placements p JOIN beds b ON b.id = p.bed_id
 WHERE p.room_id <> b.room_id;
```

If it returns rows, the bootstrap logs a message and does not add the foreign key. Fix those rows yourself, then:

```sql
-- Indexes (skip any that already exist: SHOW INDEX FROM <table>).
ALTER TABLE patients ADD KEY ix_patients_identity (birth_date, last_name, first_name);
ALTER TABLE patients DROP INDEX ix_patients_lookup;
ALTER TABLE sessions ADD KEY ix_sessions_expires (expires_at);
ALTER TABLE admissions ADD KEY ix_admissions_patient (patient_id);
ALTER TABLE placements ADD KEY ix_placements_bed (bed_id);
ALTER TABLE audit_log ADD KEY ix_audit_log_created (created_at);
-- Parent key first, then the composite foreign key.
ALTER TABLE beds ADD UNIQUE KEY uq_beds_id_room (id, room_id);
ALTER TABLE placements ADD CONSTRAINT fk_placements_bed_room FOREIGN KEY (bed_id, room_id) REFERENCES beds (id, room_id);
```

**Staff registration and audit trail (v2).** The migration was reviewed by hand and never executed on MySQL. The bootstrap runs each statement only when the column or key is missing and skips a step it is not allowed to run. Add the columns first, then the keys and checks. Existing rows are not changed, so seeded accounts get their employee IDs from the bootstrap on the next request (or set them yourself).

```sql
ALTER TABLE users ADD COLUMN employee_id VARCHAR(16) NULL;
ALTER TABLE users ADD COLUMN prc_license_no VARCHAR(7) NULL;
ALTER TABLE users ADD COLUMN prc_expiry_date DATE NULL;
ALTER TABLE users ADD COLUMN gov_id_type VARCHAR(20) NULL;
ALTER TABLE users ADD COLUMN gov_id_number VARCHAR(20) NULL;
ALTER TABLE users ADD COLUMN badge_rfid_uid VARCHAR(40) NULL;
ALTER TABLE users ADD COLUMN two_factor_enabled TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN status VARCHAR(10) NOT NULL DEFAULT 'active';
ALTER TABLE users ADD UNIQUE KEY uq_users_employee_id (employee_id);
ALTER TABLE users ADD UNIQUE KEY uq_users_badge_rfid (badge_rfid_uid);
ALTER TABLE users ADD CONSTRAINT ck_users_2fa CHECK (two_factor_enabled IN (0, 1));
ALTER TABLE users ADD CONSTRAINT ck_users_status CHECK (status IN ('active', 'pending'));
ALTER TABLE audit_log ADD COLUMN actor_role VARCHAR(30) NULL;
ALTER TABLE audit_log ADD COLUMN employee_id VARCHAR(16) NULL;
ALTER TABLE audit_log ADD COLUMN action_type VARCHAR(30) NULL;
ALTER TABLE audit_log ADD COLUMN target_entity VARCHAR(80) NULL;
```

The bootstrap also creates `audit_log` when it is missing. The database user needs ALTER and CREATE for this. Without them the application still runs, and the messages appear in the PHP error log.

## Step-by-step QA

1. Open the site signed out (a fresh browser profile or cleared site data). Only the login page shows. Enter a wrong password and see the error. Submit empty fields and see inline messages.
2. Sign in as `admitting`. The nav shows Home, Capacity, Patients, Admissions, Audit Log. Home shows six totals. Capacity shows no occupant names.
3. Register a patient: submit empty and see each field error. Enter an invalid contact number and see the error. Leave every condition box unchecked and see the condition error. Register a valid contagious patient (Contagious / Infectious checked). The patient appears on Patients as Awaiting Placement, room and bed Not Assigned. The Home Awaiting Placement count rises.
4. Register the same patient again (try upper case or extra spaces in the name and another contact number). The duplicate step shows the warning and the patient with its Patient ID, birthday, contact and an Open Admission badge; it cannot be selected. Choose Register as a New Patient and confirm: a second patient with a new Patient ID appears. Register the same surname and birth date with another first name, and the same name with another birth date: neither shows a warning. Discharge the first patient, register the name again, pick that patient under Select an Existing Patient and confirm: the Patients row keeps its Patient ID and Admissions rises to 2.
5. Open a second tab of the same browser and sign in as `supervisor`. Each tab keeps its own session, and both share the data. The patient is in Patients. Choose Assign Room, pick an ICU room and a bed. Warnings appear. Cancel and confirm nothing changed. Repeat and confirm with the warning button. The patient is Admitted.
6. Assign a second patient to a vacant Private room and see no warning. Place a patient in a ward and watch its status go to Near Full while a bed is open, and Full when the last bed is taken.
7. Move a patient to another room. The old bed is free, Admissions shows the Moved badge, and View Details lists the placement history.
8. Discharge: cancel first, then confirm. Status is Discharged and the bed is free. Admissions shows the discharge time.
9. Sign in as `admin`. The nav has Room Management and no Patients page. Add a room (the type fills in beds and amenities). Edit its amenities. Set it Under Maintenance and see it unavailable in the nurse's room list. Try maintenance on an occupied room: the button is disabled with a reason. Remove the new room.
10. As the nurse open `#rooms` directly. The app returns to Home. The nurse role cannot call room administration routes (403 in the PHP API, covered by `tests/store.test.mjs`).
11. Confirm that a change made in one tab shows in the other tab within a second or two (storage event), and that reloading a tab keeps you signed in with the data intact.
12. Log out. The login page returns and data requests are rejected with 401.
13. Lockout: enter five wrong passwords for one account. The fifth shows a 30 second countdown with the button disabled. Reload during the countdown and see it resume. Try the correct password during the lock: still refused. After the countdown the correct password signs in. Repeat for each role and check the welcome banner names that role.
14. Placement policy: register a Stable patient and see ICU and Isolation rooms missing from the room list. Register a contagious patient and see Isolation and Private only. Register a critical patient and see ICU Three-Bed and Private only. Register a patient with both flags and see ICU Single and Private only. Register a male patient and confirm female wards are missing.
15. Age rule: a stable boy aged 18 sees the Male Pediatric Ward; the same boy aged 19 (birth date one day earlier) does not, and an adult never sees a pediatric ward. A stable minor (18 or younger) does not see the adult ward of his sex at all, and a girl aged 18 sees the Female Pediatric Ward and no Male Pediatric Ward or adult ward. Contagious or critical minors see no ward.
16. Sorting and uniqueness: on Room Management check the order (`PVT-101` before `PVT-110`, `ICU-S2` before any `ICU-S10`). Add a room using an existing number in another letter case and see the 409 message. Rename a room onto a taken number and see the same message.
17. History: discharge a patient, register them again and place them. On Admissions open View History and see two episodes.
18. Blank start: in a fresh browser profile (or after Reset) every role sees Occupied 0, Awaiting Placement 0 and Under Maintenance 0 on Home, every room Available on Capacity, and empty Patients and Admissions lists.
19. Load Simulated Data: as any role press Load Simulated Data on Home and confirm. Home shows 10 occupied beds and 4 awaiting placement, Patients lists 19 patients, and Capacity shows Available, Near Full and Full rooms. Press the button again and see that it is refused while patients exist.
20. Reset: as `admin` open Room Management, press Reset Demo Data, read the cleared and kept lists, continue, and confirm. Every role now sees a blank system again (0 occupied, 0 awaiting, empty Patients and Admissions), rooms, amenities and maintenance settings are unchanged, and the button is not visible to the other roles. Against the PHP server started without `OCCUAID_ENV=demo` both buttons are hidden and the API refuses the calls.
21. Second tab: with the nurse on Patients in one tab, reset as admin in another. The static site updates the first tab through the storage event within a second. With the PHP backend each browser has its own session cookie, so the other tab updates on the 15 second refresh or when you navigate.
22. Condition checkboxes (round 5): on Register Patient and on the Move dialog, check Stable and see the other two disabled; uncheck it, check Critical and see Stable disabled; check Contagious as well (both together are allowed). Nothing is preselected, and submitting with nothing checked shows an inline error. Each box has a text label and an icon, in green, orange and red.
23. Transfer reassessment: open Move for an admitted patient. The condition is prefilled from the saved flags. Change it (for example Stable to Critical) and see the room list reload with only ICU Three-Bed and Private rooms. Confirm the move, then open View History and see the condition recorded at each placement. The admissions count does not change.
24. Maintenance by rooms: as `admin` put an empty 4-bed ward room under maintenance. Under Maintenance on Home rises by 1 Room (not 4); restore it and the count returns.
25. Role name and cards: the admin account shows Administrative Officer (badge Admin Officer, welcome Administrative Officer). On Home all three roles see the same order, with Under Maintenance as the 4th card (left column of the second row at desktop width, 4th in the single column on narrow screens) followed by Available and Awaiting Placement.
26. Pediatric ward names: Capacity, Rooms, the filters and the room chooser show Female Pediatric Ward and Male Pediatric Ward (rooms GW-1, GW-2, BW-1, BW-2); no older label appears anywhere.

Browser E2E: `tests/e2e.browser.cjs` runs these flows in headless Chromium (it needs `playwright-core`, set `PLAYWRIGHT_CORE` and `CHROME` if the defaults do not match). Set `BASE_URL` (with a trailing slash, for example `http://localhost:8100/` or a sub-path such as `http://localhost:8101/occuaid/`) and `MODE=static` or `MODE=api`. In api mode start the PHP server on an empty database with `OCCUAID_ENV=demo` first. It reads the test account passwords from this file, takes about two minutes because it waits out the 30 second lockout, and exits non-zero on any failed check.

## Interaction and feedback (HCI)

Every button, link-button, nav tab, checkbox and radio row plays a sound and shows a pressed state (a small sink, inset shadow and darker fill) from one delegated listener. Disabled controls give a quiet denied tick. API actions show a spinner and `aria-busy` until the server answers. Sound has a header toggle that also controls haptics (`navigator.vibrate`, supported browsers only). Details and the principle-to-place table are in DESIGN.md section 5b. `tests/e2e.browser.cjs` group S9 covers it in all three modes.

## Limitations

- In store mode (GitHub Pages, Vercel before storage is connected, any static host) state is per browser and per device. Nothing is shared between people or computers. Clearing site data, using private windows or switching browsers gives a fresh blank copy. Shared mode (Vercel with Upstash) and api mode (PHP, including `--lan`) are the ways to share data between devices.
- Sign-in is client-side. Accounts, password hashes and every role check ship to the browser and can be read or edited with the browser developer tools. It separates roles for testing and training, and is not real security. Do not enter real patient data.
- On GitHub Pages, and on Vercel before storage is connected, the site is the static app, so state stays per-browser `localStorage`. The sign-in lockout and Reset Demo Data are enforced in the browser there: clearing site data removes a lock, and the environment gate is a setting in `docs/config.js`. They are server-enforced under the PHP backend (attempts, the `OCCUAID_ENV` gate and the audit log live in the database) and in shared mode (the same rules run in the Vercel function against Redis).
- PHP was never executed on Vercel (no first-class PHP runtime on the free tier). The MySQL schema was never run on a real MySQL server in the build environment. Upstash and Redis Cloud were exercised only against local fake REST and RESP servers in tests, not against the real service.
- **Pediatric ward missing.** If the Male Pediatric Ward does not appear for an eligible stable child (18 or younger, male), both BW-1 and BW-2 are Full or Under Maintenance. For the Female Pediatric Ward the rooms are GW-1 and GW-2. Free a bed or mark a room Available in Room Management and the ward returns.
- Hospital admins cannot see patients or admissions by design.
- Admitting staff see room and bed numbers (not names on beds) in the Patients and Admissions lists. Only the Capacity view hides occupants.
- New rooms of a single-bed type (Isolation, Private, ICU Single) must have exactly 1 bed. Other types accept 1 to 8.
- Fonts load from Google Fonts. If blocked, the system font is used.
- The PHP backend is optional. Its MySQL code path (`schema.mysql.sql`, `FOR UPDATE` locks, generated-column guards, `GET_LOCK`) was never executed in the build environment, which had no MySQL server. All automated checks run on the SQLite mirror.

## Run the PHP backend locally

Easiest: `./start-occuaid.sh` (Linux and macOS), `run_occuaid.sh` (same, wrapper) or `start-occuaid.bat` (Windows). It checks for PHP and `pdo_sqlite`, picks the first free port from 8000, stores data in `data/occuaid.db` with `OCCUAID_ENV=demo`, and opens the browser. `--lan` (or `LAN=1`, on Windows `start-occuaid.bat lan`) listens on all interfaces so other devices on the same Wi-Fi share the one server. `NO_BROWSER=1`, `PHP_BIN` and `PORT` are also read. See `SETUP_GUIDE.md`.

Manually, with PHP 8.4 and `pdo_sqlite`:

```
OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

Open `http://localhost:8000`. The router serves `docs/` and its own `config.js` with `mode: 'api'`, so the same screens talk to the PHP API and the SQLite file. The schema and seed data are created on the first request. Add `OCCUAID_ENV=demo` to enable Load Simulated Data and Reset Demo Data. The server always starts blank. Sessions use an HttpOnly cookie, and changing requests need the header `X-Requested-With: occuaid` and a JSON body.

**Upgrading an existing database.** The PHP bootstrap migrates SQLite and MySQL in place on the first request: it adds `placements.is_contagious` and `placements.is_critical` when they are missing and relabels `users.full_name` from Hospital Administrator to Administrative Officer for role `hospital_admin`. Nothing is dropped and older placements keep NULL conditions. The MySQL statements are below if the application user cannot alter tables. The MySQL path was not executed here (no MySQL server was available); only the SQLite migration is covered by tests.

```sql
ALTER TABLE placements ADD COLUMN is_contagious TINYINT(1) NULL;
ALTER TABLE placements ADD COLUMN is_critical TINYINT(1) NULL;
UPDATE users SET full_name = 'Administrative Officer' WHERE role = 'hospital_admin' AND full_name = 'Hospital Administrator';
```

```sql
-- Pediatric ward rename (round 6). Only the display name changes: ids, ward_kind keys, room numbers (GW-1, GW-2, BW-1, BW-2), beds, capacities, amenities, maintenance flags and placements stay.
UPDATE room_types SET name = 'Female Pediatric Ward' WHERE ward_kind = 'GIRL_KID' AND name = 'Girl Kid Ward';
UPDATE room_types SET name = 'Male Pediatric Ward' WHERE ward_kind = 'BOY_KID' AND name = 'Boy Kid Ward';
```

The bootstrap runs the same rename idempotently and skips it when the new name already exists (the unique name index would otherwise reject it). The internal `ward_kind` keys `GIRL_KID` and `BOY_KID` are stable keys and were deliberately not renamed.

The static site upgrades its stored data in place on load (no data version change), including the pediatric ward rename.

For MySQL 8, load `schema.mysql.sql` into an empty database and set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` and, if TLS is required, `DB_SSL_CA` (PEM text or a CA file path). Set `OCCUAID_SEED_PASSWORD` (one password of 8+ characters for all three accounts) or `OCCUAID_SEED_ACCOUNTS=1` (the default passwords above) before the first request, otherwise no accounts are created on MySQL. If the database cannot be reached, API calls return `503 {"error":"database_not_configured"}` and the app shows a setup page. SQLite runs always create the test accounts.

## Run the tests

PHP API suites (needs Node 20 or later for the HTTP test scripts):

```
PHP_BIN=/path/to/php bash tests/run-php-tests.sh
```

In-browser data layer (Node only, no PHP):

```
node tests/store.test.mjs
```

The PHP run includes `tests/demo-seed.test.mjs` (67 checks): a fresh server is blank, `OCCUAID_SEED_DEMO=1` is ignored, Load Simulated Data works for every role in a demo environment and is refused (403) elsewhere and (409) when patients exist, the sample composition, policy validity of every placement and timestamps, and Reset Demo Data clearing back to blank. Latest run: rbac 133, validation 73, workflow 263, rooms-admin 64, reset 23, demo-seed 67, audit 49 on SQLite; policy, demo-reset and schema scripts 120; store 755; shared 286; audio 24; mascot 56. Browser E2E (`tests/e2e.browser.cjs`): 250 checks per mode (266 in shared mode), passing on the static site, the PHP backend on SQLite and the shared (Vercel-style) handler. The MySQL path is not executed here.

`tests/schema.test.php` checks the indexes and the placement rule directly in SQL on a fresh database and on a database built from the earlier schema (`tests/fixtures/schema.sqlite.before-dba-review.sql`). `tests/audit.test.mjs` checks the audit rows written by each room action.

Shared mode: `node tests/shared.test.mjs` runs the Vercel function against a local fake Upstash REST server (`tests/fake-upstash.mjs`) and a fake RESP TCP server (`startFakeResp`), including storage-name detection, including two devices racing for one bed. It does not touch the real Upstash service.
