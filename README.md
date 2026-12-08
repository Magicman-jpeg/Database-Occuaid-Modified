# Occuaid

Hospital room and bed management for three staff roles. Admitting staff register patients, supervisor nurses place, move and discharge them, and hospital administrators manage rooms.

The deployed site is a static web app. It needs no server and no database: all data lives in the browser (see Limitations). A PHP and SQL backend is also included for running the same screens against a real database locally.

## How it works

| Part | Where | Notes |
|---|---|---|
| Web app | `docs/` | `index.html`, `app.js`, `style.css`. No build step. Design rules in `DESIGN.md`. |
| In-browser data layer | `docs/store.js` | Implements the same routes, role checks, validation and placement rules as the PHP API, on top of `localStorage`. |
| Mode switch | `docs/config.js` | `mode: 'store'` (default) uses the in-browser data layer. `mode: 'api'` sends requests to the PHP backend. |
| PHP backend | `php/`, `api/index.php` | PHP 8.4, PDO, JSON. Optional, for local or server use. `php/router.php` serves `docs/` in api mode. |
| Schemas | `schema.mysql.sql`, `schema.sqlite.sql` | Used by the PHP backend only. |
| Tests | `tests/` | PHP API suites on throwaway SQLite databases, and `tests/store.test.mjs` for the in-browser data layer. |
| Paper | `docs/paper/` | Project paper and its build script. |

All URLs are relative, so the site works at the root of a host or under a sub-path such as `https://user.github.io/repo/`.

Room status is worked out from beds: **Available** has no occupied beds, **Near Full** has some occupied beds and at least one open bed, **Full** has no open beds, **Under Maintenance** is set by an administrator.

On first load the browser creates 32 rooms with 68 beds, their amenities and the three test accounts. Seed data has no patients. Data is stored under the `localStorage` key `occuaid.state` and the signed-in session under `sessionStorage`. Changes made in one tab show in other tabs of the same browser through the `storage` event, and views also refresh every 15 seconds.

## Deploy

**GitHub Pages:** in the repository settings choose Pages, source "Deploy from a branch", branch `main`, folder `/docs`.

**Vercel:** import the repository. `vercel.json` sets `outputDirectory` to `docs`, runs no build, and adds security headers. No environment variables or database are needed.

Any other static host works too: publish the contents of `docs/`.

## Test accounts

Created automatically in each browser.

| Role | Username | Password |
|---|---|---|
| Admitting Staff | `admitting` | `Admitting2025!` |
| Supervisor Nurse | `supervisor` | `Supervisor2025!` |
| Hospital Admin | `admin` | `Admin2025!` |

Passwords are stored as SHA-256 hashes in the static site (PHP uses `password_hash`).

**Sign-in lockout.** Five consecutive failed sign-ins for one account lock it for 30 seconds. The fifth failure and every attempt during the lock (even with the correct password) answer `429` with `retry_after_seconds` and a `Retry-After` header. The login page shows a live countdown, keeps the sign-in button disabled until it ends, and resumes the countdown after a reload. The username and its email form share one count, a successful sign-in clears it, and `GET /api/auth/lockout?username=...` reports the seconds left. The PHP backend stores attempts in the database, so the lock holds across browsers and devices. The static site stores them in that browser only.

**Welcome banner.** Home greets the signed-in role: Welcome, Admitting Staff, Welcome, Supervisor Nurse or Welcome, Hospital Administrator.

## Role guide

| Capability | Admitting Staff | Supervisor Nurse | Hospital Admin |
|---|---|---|---|
| Home, Capacity | yes | yes | yes |
| See patient names on beds | no | yes | no |
| Register patient | yes | no | no |
| Patients and Admissions pages | yes (read) | yes | no |
| Assign room, move, discharge | no | yes | no |
| Add room, rename, edit amenities, maintenance, remove | no | no | yes |
| Reset Demo Data (demo environments only) | no | no | yes |
| Admission history (View History on Admissions) | yes | yes | no |

Every route checks the role: a missing session is rejected as 401 and a wrong role as 403, in both the in-browser data layer and the PHP backend. In the static site this check runs in the browser, so it guards the screens and not the data (see Limitations).

## Placement policy

The nurse picks a room, then a vacant bed. Rooms a patient may never use are blocked and cannot be overridden. Judgment calls are warnings that need a confirmation naming the exact warning codes.

**Hard blocks by room type** (patient flags are set at registration):

| Patient | ICU | Isolation | Private | Semi-Private | Ward |
|---|---|---|---|---|---|
| Neither contagious nor critical | blocked | blocked | allowed | allowed | allowed if sex matches |
| Contagious only | blocked | allowed | allowed | blocked | blocked |
| Critical only | allowed | blocked | allowed | blocked | blocked |
| Contagious and critical | allowed (warning) | allowed (warning) | allowed | blocked | blocked |

Private rooms are open to flagged patients through the constant `PRIVATE_PERMITTED_FOR_FLAGGED` (`php/allocation.php`, mirrored in `docs/store.js`). Set it to `false` to close Private rooms to contagious or critical patients. Wards must also match the patient's sex: a male cannot be placed in a female or girl kid ward and the reverse.

**Other blocks (no override):** room under maintenance or removed, bed already taken, bed not in the chosen room, and a patient who already has an open admission (`duplicate_active`).

**Warnings (confirm to continue):**

| Situation | Code |
|---|---|
| Patient discharged earlier is admitted again | confirm to start a new admission |
| Contagious and critical patient in ICU | `CONTAGIOUS_IN_ICU` |
| Contagious and critical patient in Isolation | `CRITICAL_IN_ISOLATION` |
| Contagious patient into a room holding a non-contagious patient | `CONTAGIOUS_WITH_NON_CONTAGIOUS` |
| Non-contagious patient into a room holding a contagious patient | `NON_CONTAGIOUS_WITH_CONTAGIOUS` |
| Age outside the usual ward (under 13 is a kid) | `WARD_AGE_MISMATCH` |

Decision on the age rule: sex is a hard block but age is only a warning. A 12 year old boy can be placed in the Male Ward, and a 30 year old man in the Boy Kid Ward, after confirmation, because wards sometimes mix ages when beds run short. If your policy needs age to block, change the `WARD_AGE_MISMATCH` warning in `alloc_warnings` and `docs/store.js` into a block in `alloc_blocks`.

## Admission history, sorting and room numbers

- **History view.** On Admissions, View History lists every admission episode for that patient (episode number, status, admitted and discharged times) with its placement trail, so repeat admissions can be told apart.
- **Natural sorting.** Room lists sort by room type name A to Z, then by room number in natural order (`ICU-S2` before `ICU-S10`), then by id. Every room list returned by the API (Capacity, Room Management and the room picker) uses this order.
- **Unique room numbers.** A room number is unique ignoring case and surrounding spaces. Adding or renaming onto an existing number returns 409, and a deactivated room keeps its number reserved. An administrator can rename a room (`PATCH /api/rooms/{id}` with `room_number`).

## Demo dataset

A fresh static site (and a PHP server with the opt-in below) starts with a realistic sample hospital instead of an empty one. All names are fictional Filipino names with `09XXXXXXXXX` mobile numbers, and every row is created through the real registration, assign, move and discharge rules, so no seeded placement can break the placement policy.

- **10 active patients:** three critical in ICU (ICU-S1, and two in the three-bed ICU-T1), one contagious in Isolation (ISO-1), Private (PVT-102), Semi-Private (SP-1), male and female wards (MW-1 holds two, FW-1 one), and a child, Mika Dizon (8), in the Girl Kid Ward (GW-1). Jose Mendoza was placed in PVT-101 and moved to MW-1 yesterday.
- **4 awaiting placement:** Nestor Pascual (a readmission, see below), Rosario Navarro, Joshua Lim (a 10 year old boy) and Gloria Ramos (critical).
- **5 discharged history patients:** Felicidad Ocampo, Antonio Salazar (contagious, Isolation), Rhea Castillo (critical, ICU), Miguel Fernandez (moved from Private to a ward before discharge) and Liza Soriano (a child in a kid ward).
- **Readmission:** Nestor Pascual has two admissions. The first was Private, then Semi-Private (Moved, then Discharged); the second is awaiting placement. History shows both episodes.
- **Capacity mix:** Available, Near Full and Full rooms all appear, and PVT-109 and SP-6 are empty and Under Maintenance.
- **Timestamps:** relative to the moment of seeding, in Asia/Manila. Admissions are 0 to 6 days old, the move is yesterday and discharges are 1 to 5 days ago, always in chronological order.

The dataset lives in `DEMO_PATIENTS` in `docs/store.js` and `demo_patients()` in `php/demo.php`. The two lists are identical.

**Upgrade behavior for existing browsers.** The stored state carries a version (`DATA_VERSION` in `docs/store.js`, now 2). A browser that holds data from an older version, for example the old empty start, discards it on the first load and receives the populated dataset. Data that is already at the current version is left alone, so work done in a browser is never replaced except by Reset Demo Data.

**PHP opt-in.** The PHP backend seeds the dataset only when both `OCCUAID_ENV=demo` and `OCCUAID_SEED_DEMO=1` are set. It seeds on the first request when the patients table is empty and both the admitting and nurse accounts exist, and never twice. With only one of the two variables, or on MySQL production without them, nothing is seeded.

```
OCCUAID_ENV=demo OCCUAID_SEED_DEMO=1 OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

## Reset Demo Data

Hospital Admin only. Room Management shows a Reset Demo Data button when the site is a demo. It opens a two-step confirmation that names what is replaced and what is kept.

- **Restored:** the full demo dataset above. Current patients, admissions and placements (all history) are replaced, and the two seeded maintenance flags (PVT-109, SP-6) are restored. Any other maintenance change made by an administrator is reverted, and a seeded room that was removed comes back.
- **Kept:** rooms, room types, capacities, amenities, user accounts, sessions and the audit log.
- **Audit:** the reset writes a `reset_demo_data` row to the `audit_log` table (action, admin user, Asia/Manila time, cleared and restored counts) in the same transaction as the deletes and the reseed. The table survives resets.
- **Without the PHP opt-in:** a PHP demo server that has `OCCUAID_ENV=demo` but not `OCCUAID_SEED_DEMO=1` keeps the earlier behavior: the reset clears patients, admissions and placements and leaves the hospital empty. The response then has no `restored` field.

The API route is `POST /api/admin/reset-demo`. It answers 401 signed out, 403 for other roles, and 403 when the environment is not a demo. The response has `cleared` counts and, when the dataset was restored, `restored` counts. The gate is the environment variable `OCCUAID_ENV`: only `OCCUAID_ENV=demo` allows a reset. Unset or `production` refuses it. Do not set it on a production server.

```
OCCUAID_ENV=demo OCCUAID_SEED_DEMO=1 OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

The static site declares itself a demo in `docs/config.js` (`env: 'demo'`). Set `env` to anything else to remove the action.

## Step-by-step QA

1. Open the site signed out (a fresh browser profile or cleared site data). Only the login page shows. Enter a wrong password and see the error. Submit empty fields and see inline messages.
2. Sign in as `admitting`. The nav shows Home, Capacity, Patients, Admissions. Home shows six totals. Capacity shows no occupant names.
3. Register a patient: submit empty and see each field error. Enter an invalid contact number and see the error. Register a valid contagious patient. The patient appears on Patients as Awaiting Placement, room and bed Not Assigned. The Home Awaiting Placement count rises.
4. Register the same patient again. The app blocks it because of the open admission.
5. Open a second tab of the same browser and sign in as `supervisor`. Each tab keeps its own session, and both share the data. The patient is in Patients. Choose Assign Room, pick an ICU room and a bed. Warnings appear. Cancel and confirm nothing changed. Repeat and confirm with the warning button. The patient is Admitted.
6. Assign a second patient to a vacant Private room and see no warning. Place a patient in a ward and watch its status go to Near Full while a bed is open, and Full when the last bed is taken.
7. Move a patient to another room. The old bed is free, Admissions shows the Moved badge, and View Details lists the placement history.
8. Discharge: cancel first, then confirm. Status is Discharged and the bed is free. Admissions shows the discharge time.
9. Sign in as `admin`. The nav has Room Management and no Patients page. Add a room (the type fills in beds and amenities). Edit its amenities. Set it Under Maintenance and see it unavailable in the nurse's room list. Try maintenance on an occupied room: the button is disabled with a reason. Remove the new room.
10. As the nurse open `#rooms` directly. The app returns to Home. The nurse role cannot call room administration routes (403 in the PHP API, covered by `tests/store.test.mjs`).
11. Confirm that a change made in one tab shows in the other tab within a second or two (storage event), and that reloading a tab keeps you signed in with the data intact.
12. Log out. The login page returns and data requests are rejected with 401.
13. Lockout: enter five wrong passwords for one account. The fifth shows a 30 second countdown with the button disabled. Reload during the countdown and see it resume. Try the correct password during the lock: still refused. After the countdown the correct password signs in. Repeat for each role and check the welcome banner names that role.
14. Placement policy: register a patient with neither flag and see ICU and Isolation rooms missing from the room list. Register a contagious patient and see Isolation and Private only. Register a critical patient and see ICU and Private only. Register a male patient and confirm female wards are missing.
15. Age warning: register a 10 year old boy and choose the Male Ward. The `WARD_AGE_MISMATCH` warning must ask for confirmation.
16. Sorting and uniqueness: on Room Management check the order (`PVT-101` before `PVT-110`, `ICU-S2` before any `ICU-S10`). Add a room using an existing number in another letter case and see the 409 message. Rename a room onto a taken number and see the same message.
17. History: discharge a patient, register them again and place them. On Admissions open View History and see two episodes.
18. Reset: as `admin` open Room Management, press Reset Demo Data, read the cleared and kept lists, continue, and confirm. The sample dataset returns (10 occupied beds, 4 awaiting placement, 5 discharged patients), PVT-109 and SP-6 are Under Maintenance again, rooms and amenities are unchanged, and the button is not visible to the other roles. Against the PHP server started without `OCCUAID_ENV=demo` the button is hidden and the API refuses the call.

## Limitations

- State is per browser and per device. Nothing is shared between people or computers. Clearing site data, using private windows or switching browsers gives a fresh copy of the demo dataset.
- Sign-in is client-side. Accounts, password hashes and every role check ship to the browser and can be read or edited with the browser developer tools. It separates roles for testing and training, and is not real security. Do not enter real patient data.
- On GitHub Pages and Vercel the site is the static app, so state stays per-browser `localStorage`. The sign-in lockout and Reset Demo Data are enforced in the browser there: clearing site data removes a lock, and the environment gate is a setting in `docs/config.js`. They are only truly server-enforced under the PHP backend, where attempts, the `OCCUAID_ENV` gate and the audit log live in the database.
- Hospital admins cannot see patients or admissions by design.
- Admitting staff see room and bed numbers (not names on beds) in the Patients and Admissions lists. Only the Capacity view hides occupants.
- New rooms of a single-bed type (Isolation, Private, ICU Single) must have exactly 1 bed. Other types accept 1 to 8.
- Fonts load from Google Fonts. If blocked, the system font is used.
- The PHP backend is optional. Its MySQL code path (`schema.mysql.sql`, `FOR UPDATE` locks, generated-column guards, `GET_LOCK`) was never executed in the build environment, which had no MySQL server. All automated checks run on the SQLite mirror.

## Run the PHP backend locally

Needs PHP 8.4 with `pdo_sqlite`.

```
OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

Open `http://localhost:8000`. The router serves `docs/` and its own `config.js` with `mode: 'api'`, so the same screens talk to the PHP API and the SQLite file. The schema and seed data are created on the first request. Add `OCCUAID_ENV=demo` to enable Reset Demo Data, and `OCCUAID_SEED_DEMO=1` as well to start with (and reset to) the demo dataset. Sessions use an HttpOnly cookie, and changing requests need the header `X-Requested-With: occuaid` and a JSON body.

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

The PHP run includes `tests/demo-seed.test.mjs` (55 checks) against a server started with both opt-in variables: dataset counts, history, room status mix, policy validity of every placement, timestamps, Reset Demo Data restoring the dataset, and three fresh servers (demo without opt-in, production with opt-in, opt-in without environment) that must stay empty. The other PHP suites run unseeded. Latest run: rbac 131, validation 41, workflow 106, rooms-admin 62, reset 23, demo-seed 55 on SQLite; store 348. The MySQL path is not executed here.

