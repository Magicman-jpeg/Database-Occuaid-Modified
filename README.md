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

Passwords are stored as SHA-256 hashes. Five failed sign-ins for one account within 15 minutes lock that account for the rest of the window.

## Role guide

| Capability | Admitting Staff | Supervisor Nurse | Hospital Admin |
|---|---|---|---|
| Home, Capacity | yes | yes | yes |
| See patient names on beds | no | yes | no |
| Register patient | yes | no | no |
| Patients and Admissions pages | yes (read) | yes | no |
| Assign room, move, discharge | no | yes | no |
| Add room, edit amenities, maintenance, remove | no | no | yes |

Every route checks the role: a missing session is rejected as 401 and a wrong role as 403, in both the in-browser data layer and the PHP backend. In the static site this check runs in the browser, so it guards the screens and not the data (see Limitations).

## Placement warnings and blocks

| Situation | Result |
|---|---|
| Room under maintenance, removed, bed taken, bed not in room | Blocked, cannot be overridden |
| Patient already has an open admission | Blocked (`duplicate_active`) |
| Same patient discharged earlier | Warning, confirm to start a new admission |
| Contagious patient in a non Isolation or Private room | Warning, confirm |
| Contagious and non-contagious patients sharing a room | Warning, confirm |
| Non-contagious patient in an Isolation room | Warning, confirm |
| Critical patient outside ICU, or non-critical patient in ICU | Warning, confirm |
| Ward room that does not match sex and age (under 13 is a kid ward) | Warning, confirm |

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

## Limitations

- State is per browser and per device. Nothing is shared between people or computers. Clearing site data, using private windows or switching browsers gives a fresh seed.
- Sign-in is client-side. Accounts, password hashes and every role check ship to the browser and can be read or edited with the browser developer tools. It separates roles for testing and training, and is not real security. Do not enter real patient data.
- Login throttling in the static site is stored in the browser and can be reset by clearing site data.
- Hospital admins cannot see patients or admissions by design.
- Admitting staff see room and bed numbers (not names on beds) in the Patients and Admissions lists. Only the Capacity view hides occupants.
- New rooms of a single-bed type (Isolation, Private, ICU Single) must have exactly 1 bed. Other types accept 1 to 8.
- Fonts load from Google Fonts. If blocked, the system font is used.
- The PHP backend is optional. Its MySQL code path (`schema.mysql.sql`, `FOR UPDATE` locks, generated-column guards, `GET_LOCK`) was never executed in the build environment, which had no MySQL server. All automated checks run on the SQLite mirror.
- `docs/paper/Occuaid_Paper.docx` and `docs/paper/build_paper.py` describe an earlier version of the project and are not regenerated here.

## Run the PHP backend locally

Needs PHP 8.4 with `pdo_sqlite`.

```
OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

Open http://localhost:8000. The router serves `docs/` and its own `config.js` with `mode: 'api'`, so the same screens talk to the PHP API and the SQLite file. The schema and seed data are created on the first request. Sessions use an HttpOnly cookie, and changing requests need the header `X-Requested-With: occuaid` and a JSON body.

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

