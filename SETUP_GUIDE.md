# OccuAid Setup Guide

Pick the way that fits what you need:

| Goal | Use | Data is shared between devices? |
|---|---|---|
| Try it quickly, no install | The live Vercel site or GitHub Pages | No (per browser), until Upstash is connected on Vercel |
| Real database, one computer | Launcher (`start-occuaid.sh` or `start-occuaid.bat`) | Only that computer |
| Several devices, no cloud | Launcher with `--lan` | Yes, on the same Wi-Fi |
| Several devices over the internet | Vercel + Upstash Redis | Yes |

## 1. Run locally with the launcher

You need PHP 8 with the `pdo_sqlite` extension. Nothing else (no Composer, no npm, no MySQL).

Install PHP if you do not have it:

- Windows: install [XAMPP](https://www.apachefriends.org) or download PHP from [windows.php.net](https://windows.php.net/download).
- macOS: `brew install php`
- Linux: `sudo apt install php-cli php-sqlite3`

Start OccuAid:

```
# Linux and macOS (run_occuaid.sh does the same thing)
./start-occuaid.sh

# Windows: double-click start-occuaid.bat, or in a terminal
start-occuaid.bat
```

If the file is not executable on Linux or macOS, run `bash start-occuaid.sh`.

What the launcher does:

- Checks that PHP and `pdo_sqlite` exist and prints install hints if not.
- Starts the PHP built-in server on the first free port from 8000 (it tells you if 8000 was busy).
- Stores data in `data/occuaid.db` (created on the first request) and runs in demo mode (`OCCUAID_ENV=demo`).
- Opens your browser. Press Ctrl+C in the terminal to stop.

Options (Linux and macOS):

| Option | Effect |
|---|---|
| `--lan` or `LAN=1` | Listen on all network interfaces (see section 3) |
| `NO_BROWSER=1` | Do not open the browser |
| `PHP_BIN=/path/to/php` | Use this PHP program |
| `PORT=9000` | Start the port search at 9000 |

Example: `PHP_BIN=/opt/php/bin/php PORT=9000 NO_BROWSER=1 ./start-occuaid.sh --lan`

On Windows the options are `start-occuaid.bat lan`, and the environment variables `PHP_BIN`, `PORT` and `NO_BROWSER=1` (for example `set PHP_BIN=C:\php\php.exe` first). If `php` is not on the PATH, the batch file also tries `C:\xampp\php\php.exe`.

## 2. Run PHP by hand

Use this when you want to see exactly what the launcher runs. From the repository root:

```
OCCUAID_ENV=demo OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

Open `http://localhost:8000`.

| Variable | Meaning |
|---|---|
| `OCCUAID_ENV` | `demo` enables Load Simulated Data and Reset Demo Data. Unset or anything else refuses both. Do not set `demo` on a production server. |
| `OCCUAID_DB` | Path of the SQLite file. The schema and the three accounts are created on the first request. |
| `PHP_CLI_SERVER_WORKERS` | Optional. The launcher sets 4 so several devices can be served at once. |

The router serves `docs/` and its own `config.js` with `mode: 'api'`, so the screens talk to the PHP API. For MySQL 8, see "Run the PHP backend locally" in `README.md` (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS`, and the seed variables). The MySQL code path has never been run on a real MySQL server in this project, only on SQLite.

## 3. Several devices on one Wi-Fi (no cloud)

This is real multi-device mode: every phone, tablet and laptop talks to the one PHP server, so they all see the same data.

1. Connect the host computer and the other devices to the same Wi-Fi.
2. On the host run `./start-occuaid.sh --lan` (Windows: `start-occuaid.bat lan`).
3. Read the line `On your network: http://192.168.x.x:8000/` that the launcher prints and open that address on the other devices.
4. If the other devices cannot connect, allow PHP through the host computer's firewall (on Windows, accept the firewall prompt for private networks).

Everyone signs in with their own account and has their own session. The other devices see changes after the next refresh (every 15 seconds) or when they navigate. `--lan` exposes the demo accounts to anyone on that network, so use it only on a network you trust and do not enter real patient data.

## 4. Use the live Vercel site

Open the Vercel URL of the project. What you see depends on whether storage is connected.

**Before storage is connected.** `/api/health` answers `{"ok":true,"shared":false,"storage":"none"}`. The app runs in store mode: all data is in that browser. Another device or another browser starts with its own blank copy. This is the same as GitHub Pages.

**After storage is connected** (section 5). `/api/health` answers `{"ok":true,"shared":true,"storage":"redis"}`. The app switches to shared mode by itself, shows "Shared across devices" under the navigation, and every device uses the same data. The rules run in a Vercel function on the server, so they cannot be skipped from the browser. Changes on one device appear on the others within about 4 seconds (see the budget in section 6).

**GitHub Pages** can only serve static files. It stays per browser and never syncs.

Honest notes: PHP never ran on Vercel, because the free tier has no first-class PHP runtime. Vercel runs the same rules in JavaScript (`server/shared-handler.js`), using the same `docs/store.js` the browser uses. The Upstash connection was tested here only against a local fake server, so the first real connection is your check (section 5, step 9).

## 5. Connect Upstash Redis on Vercel, click by click

Vercel changes its labels from time to time, so a button may be named slightly differently from what is written here. The path is always: project, then Storage, then add an Upstash Redis database, then connect it to this project and redeploy.

1. Sign in at [vercel.com](https://vercel.com) and open the dashboard.
2. Click the OccuAid project.
3. Click the **Storage** tab in the project's top menu.
4. Click **Create Database** (or **Connect Database**, depending on your dashboard).
5. In the list of providers choose **Upstash for Redis** (it is listed under Marketplace). Click **Continue**. If asked to accept terms or to create an Upstash account, accept and continue.
6. Choose a region near your users (for the Philippines, a Singapore region is the closest) and choose the **Free** plan. Click **Continue** or **Create**.
7. When asked which projects and environments to connect, select this project and tick **Production**, **Preview** and **Development**. Click **Connect**. Vercel adds the environment variables `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`) to the project. OccuAid reads either pair.
8. Redeploy so the function sees the new variables: open the **Deployments** tab, click the three dots next to the latest deployment, click **Redeploy**, and confirm.
9. Confirm it worked:
   - Open `https://<your-site>/api/health`. It must show `"shared":true`. If it shows `"shared":false`, the variables are not on that deployment (check step 7 and redeploy again).
   - Open the site and sign in. "Shared across devices" appears under the navigation.
   - Open the site on a second device, register a patient on the first, and watch it appear on the second within a few seconds.

Starting state: the first request creates the blank dataset in Redis (32 rooms, 68 beds, amenities, three accounts). Use Load Simulated Data if you want the sample hospital.

If `/api/health` works but other `/api/*` calls answer `503 shared_storage_not_configured`, the variables are missing. A `503 shared_storage_unavailable` means Upstash could not be reached.

## 6. Free-tier budget

Upstash's free plan has limits on commands per period, storage and connections. These numbers change, so read the current figures on the Upstash pricing page before a demo. OccuAid's own cost, as an estimate:

- A visible, active tab sends one `GET /api/version` every 4 seconds: about 900 polls an hour. Each poll is one Redis read.
- After 2 minutes without clicking or typing, the tab slows to one poll every 30 seconds (about 120 an hour).
- A hidden tab (another browser tab in front, or a minimized window) sends no polls.
- The whole state is stored as one value. Writes larger than about 700 KB are refused (HTTP 507), which keeps each request under Upstash's 1 MB request limit.
- Each action (sign in, register, assign) costs a few more commands.

Five devices all active for one hour is about 4,500 polls plus actions. Before the demo, close extra tabs, and do not leave many tabs open overnight.

## 7. Accounts and roles

| Role | Username | Password |
|---|---|---|
| Admitting Staff | `admitting` | `Admitting2025!` |
| Supervisor Nurse | `supervisor` | `Supervisor2025!` |
| Administrative Officer (role key `hospital_admin`) | `admin` | `Admin2025!` |

The role used to be called Hospital Administrator. Only the label changed: the role key `hospital_admin`, the username and the password are the same.

Five wrong sign-ins for one account lock it for 30 seconds. A countdown shows and the **Sign in** button stays disabled. The correct password is also refused during the lock.

## 8. Sample data and reset

- **Load Simulated Data** (button on Home, every role, demo environments only): adds a sample hospital of fictional patients. It works only while no patient exists, and asks you to confirm.
- **Reset Demo Data** (button on Room Management, Administrative Officer only, demo environments only): clears all patients, admissions and placements after a two-step confirmation. Rooms, amenities, maintenance settings and accounts are kept.

Both buttons are hidden when the environment is not a demo.

## 9. Troubleshooting

| Problem | Fix |
|---|---|
| Port busy | The launcher moves to the next free port and says so. To choose the start, use `PORT=9000`. When running by hand, change the number in `localhost:8000`. |
| PHP missing ("PHP was not found") | Install PHP 8 (section 1) or point to it with `PHP_BIN`. |
| `pdo_sqlite` missing | Linux: `sudo apt install php-sqlite3`. Windows/XAMPP: in `php.ini` remove the `;` before `extension=pdo_sqlite` and `extension=sqlite3`. macOS: Homebrew PHP includes it. Check with `php -m`. |
| Male or Female Pediatric Ward does not show for a stable child | The child must be 18 or younger and the ward must match the sex. The ward is hidden when both of its rooms are Full or Under Maintenance: BW-1 and BW-2 for the Male Pediatric Ward, GW-1 and GW-2 for the Female Pediatric Ward. Discharge or move a patient, or mark a room Available in Room Management. |
| Locked out for 30 seconds | Wait for the countdown to end. It resumes after a reload. |
| GitHub Pages does not sync between devices | Expected. Pages is static and per browser. Use the launcher with `--lan`, or Vercel with Upstash. |
| `503 shared_storage_not_configured` | Upstash is not connected to the deployment. Do section 5 and redeploy. |
| `/api/health` says `shared:false` after connecting | The variables were added after the last deployment. Redeploy, and check that all three environments were ticked. |
| Another device does not update | Shared mode polls every 4 seconds while the tab is visible and every 30 seconds after 2 minutes idle. Click anywhere to wake it. In `--lan` mode the refresh is every 15 seconds. |
| Browser shows old behavior after an update | Reload with Ctrl+Shift+R. |
