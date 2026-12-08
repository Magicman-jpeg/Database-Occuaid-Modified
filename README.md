# Occuaid

Hospital room and bed management for three staff roles. Admitting staff register patients, supervisor nurses place, move and discharge them, and hospital administrators manage rooms. Every action is stored in a MySQL database and checked on the server.

## Architecture

| Part | Where | Notes |
|---|---|---|
| Front end | `public/` | One single page app (`index.html`, `app.js`, `style.css`). No build step. Design rules in `DESIGN.md`. |
| API | `php/` | PHP 8.4, PDO, JSON. Routed by `php/index.php`. |
| Vercel entry | `api/index.php` | Serverless function (`vercel-php@0.7.4`), see `vercel.json`. |
| Database | `schema.mysql.sql` | MySQL 8 is the primary target. `schema.sqlite.sql` is a mirror used only for tests and local runs. |
| Tests | `tests/` | Node scripts against the PHP server on throwaway SQLite databases. |
| Paper | `docs/paper/` | Project paper and its build script. `docs/index.html` is a small landing page. |

Tables: `users`, `sessions`, `login_attempts`, `room_types`, `rooms`, `beds`, `patients`, `admissions`, `placements`.

Room status is worked out from beds: **Available** has no occupied beds, **Near Full** has some occupied beds and at least one open bed, **Full** has no open beds, **Under Maintenance** is set by an administrator.

## Run locally

Needs PHP 8.4 with `pdo_sqlite` and Node 20 or later (tests only).

```
OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

Open http://localhost:8000. The schema and seed data are created on the first request. Tests:

```
PHP_BIN=/path/to/php bash tests/run-php-tests.sh
```

## MySQL schema setup

Run `schema.mysql.sql` once against an empty MySQL 8 database (any client: `mysql -h HOST -u USER -p DBNAME < schema.mysql.sql`). The app also creates missing tables on its first request and seeds the rooms when the tables are empty. On MySQL it seeds the three test accounts only when you opt in (see Test accounts).

## MySQL hosting and Vercel setup

Vercel does not host databases, so the MySQL database lives elsewhere.

1. Create a free MySQL 8 compatible database, for example TiDB Cloud Serverless or the Aiven free tier. Check each provider's current free-tier terms before relying on them. Keep the Vercel project on the free Hobby plan.
2. Create a database (for example `occuaid`) and a user with access to it. Download the provider's CA certificate if TLS is required.
3. Apply `schema.mysql.sql` to that database.
4. In the Vercel project, open Settings, Environment Variables, and add:

| Variable | Meaning |
|---|---|
| `DB_HOST` | Database host name |
| `DB_PORT` | Port (default 3306, TiDB Cloud uses 4000) |
| `DB_NAME` | Database name |
| `DB_USER` | Database user |
| `DB_PASS` | Database password |
| `DB_SSL_CA` | The CA certificate as PEM text (paste it, with `\n` or real line breaks), or a path to a CA file that is bundled with the function. When set, the server certificate is verified. Set it for any provider that requires TLS, such as TiDB Cloud |
| `OCCUAID_SEED_PASSWORD` | One password (8+ characters) for all three seeded accounts. Recommended |
| `OCCUAID_SEED_ACCOUNTS` | Set to `1` to seed the three accounts with the documented default passwords below instead |

5. Set `OCCUAID_SEED_PASSWORD` or `OCCUAID_SEED_ACCOUNTS=1`, then redeploy. The first request creates any missing tables and seeds rooms and, because of that setting, the three accounts when the users table is empty. Without either setting no accounts are created and sign-in is impossible.
6. Open the site and sign in with a test account.

If `DB_HOST` is missing, or the connection fails (unreachable host, wrong credentials, failed TLS check), every API call returns `503 {"error":"database_not_configured"}` and the app shows a setup page listing the variables above.

`vercel.json` serves `public/`, sends `/api/*` to `api/index.php`, bundles `php/**` and `schema.mysql.sql` with the function, and sets security headers and `Cache-Control: no-store` for the API.

## Test accounts

Local development and the SQLite tests always create these accounts. On MySQL they are created only when `OCCUAID_SEED_PASSWORD` (all three accounts get that password) or `OCCUAID_SEED_ACCOUNTS=1` (the passwords below) is set before the first request, so a fresh public deployment never ships published credentials by default. The defaults below are public: if you use `OCCUAID_SEED_ACCOUNTS=1`, change them as soon as you have signed in, or prefer `OCCUAID_SEED_PASSWORD`.

| Role | Username | Password |
|---|---|---|
| Admitting Staff | `admitting` | `Admitting2025!` |
| Supervisor Nurse | `supervisor` | `Supervisor2025!` |
| Hospital Admin | `admin` | `Admin2025!` |

## Role guide

| Capability | Admitting Staff | Supervisor Nurse | Hospital Admin |
|---|---|---|---|
| Home, Capacity | yes | yes | yes |
| See patient names on beds | no | yes | no |
| Register patient | yes | no | no |
| Patients and Admissions pages | yes (read) | yes | no |
| Assign room, move, discharge | no | yes | no |
| Add room, edit amenities, maintenance, remove | no | no | yes |

The server enforces this: a missing session returns 401 and a wrong role returns 403. Sessions use an HttpOnly cookie. Changing requests need the header `X-Requested-With: occuaid` and a JSON body.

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

1. Open the site signed out. Only the login page shows. Enter a wrong password and see the error. Submit empty fields and see inline messages.
2. Sign in as `admitting`. The nav shows Home, Capacity, Patients, Admissions. Home shows six totals. Capacity shows no occupant names.
3. Register a patient: submit empty and see each field error. Enter an invalid contact number and see the error. Register a valid contagious patient. The patient appears on Patients as Awaiting Placement, room and bed Not Assigned. The Home Awaiting Placement count rises.
4. Register the same patient again. The app blocks it because of the open admission.
5. Sign in as `supervisor` in another browser. The patient is in Patients. Choose Assign Room, pick an ICU room and a bed. Warnings appear. Cancel and confirm nothing changed. Repeat and confirm with the warning button. The patient is Admitted.
6. Assign a second patient to a vacant Private room and see no warning. Place a patient in a ward and watch its status go to Near Full while a bed is open, and Full when the last bed is taken.
7. Move a patient to another room. The old bed is free, Admissions shows the Moved badge, and View Details lists the placement history.
8. Discharge: cancel first, then confirm. Status is Discharged and the bed is free. Admissions shows the discharge time.
9. Sign in as `admin`. The nav has Room Management and no Patients page. Add a room (the type fills in beds and amenities). Edit its amenities. Set it Under Maintenance and see it unavailable in the nurse's room list. Try maintenance on an occupied room: the button is disabled with a reason. Remove the new room.
10. As the nurse open `#rooms` directly. The app returns to Home. Calling an admin endpoint as the nurse returns 403.
11. Confirm that changes made in one browser show in the other within 15 seconds or on the next page change.
12. Log out. The login page returns and API calls return 401.

## Known limitations

- The MySQL SQL (`schema.mysql.sql`, `FOR UPDATE` locks, generated-column guards, duplicate-key handling) was never executed in the build sandbox, which had no MySQL server. All automated checks (four HTTP suites plus `tests/policy.test.php`) ran on the SQLite mirror. Review the MySQL path on first deploy.
- The Vercel PHP runtime (`vercel-php@0.7.4`) was not run in the sandbox. Only the PHP built-in server was used.
- You must create the MySQL host and add the environment variables yourself. Until then the site shows the setup page.
- Hospital admins cannot see patients or admissions by design.
- The default seeded passwords are published here. Use `OCCUAID_SEED_PASSWORD` for anything public.
- Login throttling counts 5 failures in 15 minutes per account and client address. The username and email forms of an account share one budget. An attacker behind the same address as a user can still lock that user out for 15 minutes.
- Admitting staff see room and bed numbers (not names on beds) in the Patients and Admissions lists, so the front desk can tell families where a patient is. Only the Capacity view hides occupants.
- New rooms of a single-bed type (Isolation, Private, ICU Single) must have exactly 1 bed. Other types accept 1 to 8.
- Registration of the same new patient is serialised with a MySQL named lock (`GET_LOCK`). That code path runs only on MySQL and was not executed.
- `docs/paper/Occuaid_Paper.docx` and `docs/paper/build_paper.py` still describe the earlier SQLite and Node version, including the word "demo". They are not regenerated here and need a rewrite by the author. `docs/index.html` is a redirect page to the previously deployed site outside the Vercel output and can be deleted when that site is retired.
- The database user needs CREATE rights for first-run schema creation. To avoid that, apply `schema.mysql.sql` yourself and use a user with data rights only.
- Fonts load from Google Fonts. If blocked, the system font is used.
