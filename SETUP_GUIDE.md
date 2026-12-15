# OccuAid Setup Guide

OccuAid is a website that helps hospital staff see which rooms and beds are free. This guide shows how to open it on your computer, on many devices, or online.

## Which way should I use?

Pick the row that fits what you need.

| What you want | What to use | Do all devices see the same data? |
|---|---|---|
| Try it fast, no install | The live Vercel site or GitHub Pages | No. Each browser keeps its own data. (Vercel shares data after Upstash is connected.) |
| A real database on one computer | The launcher (`start-occuaid.sh` or `start-occuaid.bat`) | Only that computer |
| Many devices, no internet service | The launcher with `--lan` | Yes, if they use the same Wi-Fi |
| Many devices over the internet | Vercel + Upstash Redis | Yes |

Words used in this guide:

- **Launcher**: a small file you run. It starts everything for you.
- **Server**: a program that runs OccuAid and answers the pages and buttons.
- **PHP**: the programming language the OccuAid server is written in.
- **Terminal**: the window where you type commands. On Windows it is called Command Prompt.
- **Vercel** and **GitHub Pages**: free websites that host OccuAid online.
- **Upstash Redis**: a small online storage that lets many devices share one copy of the data.

## 1. Run OccuAid on your computer with the launcher

You need PHP 8 with the `pdo_sqlite` part. `pdo_sqlite` lets PHP keep data in a small database file. You do not need anything else (no Composer, no npm, no MySQL).

**Step 1. Install PHP if you do not have it.**

- Windows: install [XAMPP](https://www.apachefriends.org), or download PHP from [windows.php.net](https://windows.php.net/download).
- macOS: type `brew install php`
- Linux: type `sudo apt install php-cli php-sqlite3`

**Step 2. Start OccuAid.**

```
# Linux and macOS (run_occuaid.sh does the same thing)
./start-occuaid.sh

# Windows: double-click start-occuaid.bat, or in a terminal
start-occuaid.bat
```

If Linux or macOS says the file cannot run, type `bash start-occuaid.sh` instead.

**What the launcher does for you:**

- It checks that PHP and `pdo_sqlite` are installed. If not, it tells you how to install them.
- It starts the PHP server on a port. A port is like a door number on your computer. The launcher starts at 8000 and uses the next free one if 8000 is busy. It tells you which one it used.
- It keeps the data in the file `data/occuaid.db`. The file is created the first time you open the site. It runs in demo mode (`OCCUAID_ENV=demo`).
- It opens your browser. To stop OccuAid, press Ctrl+C in the terminal.

**Extra options (Linux and macOS):**

| Option | What it does |
|---|---|
| `--lan` or `LAN=1` | Lets other devices connect (see section 3) |
| `NO_BROWSER=1` | Does not open the browser |
| `PHP_BIN=/path/to/php` | Uses the PHP program at that path |
| `PORT=9000` | Starts looking for a free port at 9000 |

Example: `PHP_BIN=/opt/php/bin/php PORT=9000 NO_BROWSER=1 ./start-occuaid.sh --lan`

**On Windows:**

- Use `start-occuaid.bat lan` to let other devices connect.
- You can also set `PHP_BIN`, `PORT` and `NO_BROWSER=1`. For example, type `set PHP_BIN=C:\php\php.exe` first.
- If `php` is not found, the batch file also tries `C:\xampp\php\php.exe`.

## 2. Run PHP by hand (optional)

Use this only if you want to see exactly what the launcher runs. Open a terminal in the OccuAid folder and type:

```
OCCUAID_ENV=demo OCCUAID_DB=./hospital.db php -S localhost:8000 php/router.php
```

Then open `http://localhost:8000` in your browser.

| Setting | What it means |
|---|---|
| `OCCUAID_ENV` | Set it to `demo` to turn on the Load Simulated Data and Reset Demo Data buttons. If it is not set, or set to anything else, both buttons are refused. Never use `demo` on a real hospital server. |
| `OCCUAID_DB` | The path of the database file. The tables and the three accounts are created the first time you open the site. |
| `PHP_CLI_SERVER_WORKERS` | Optional. The launcher sets it to 4 so several devices can be served at the same time. |

For MySQL 8, see "Run the PHP backend locally" in `README.md`. Note: the MySQL part was never run on a real MySQL server in this project. Only SQLite was tested.

## 3. Many devices on one Wi-Fi (no internet service)

All phones, tablets and laptops connect to one computer, so they all see the same data.

1. Connect the host computer and the other devices to the same Wi-Fi.
2. On the host computer, run `./start-occuaid.sh --lan` (Windows: `start-occuaid.bat lan`).
3. The launcher prints a line like `On your network: http://192.168.x.x:8000/`. Type that address in the browser of the other devices.
4. If the other devices cannot open it, allow PHP in the host computer's firewall. A firewall is the program that blocks unknown connections. On Windows, click Allow when it asks (choose private networks).

Each person signs in with their own account. Other devices see new changes after the next refresh, which happens every 15 seconds, or when they open another page.

**Safety:** `--lan` lets everyone on that Wi-Fi reach the demo accounts. Use it only on a network you trust. Never type real patient data.

## 4. Use the live Vercel site

Open the Vercel link of the project. What you see depends on whether Upstash is connected.

**Before Upstash is connected.** The page `/api/health` shows `"shared":false` and `"storage":"none"`, plus a `hint` that says what is missing. All data stays inside that one browser. Another device or browser starts with its own empty copy. GitHub Pages works the same way.

**After Upstash is connected** (see section 5). `/api/health` shows `"shared":true` (with `"storage":"redis-rest"` or `"redis-tcp"`, and `"reachable":true`). The app switches to shared mode by itself. You will see "Shared across devices" under the menu. All devices use the same data. Changes on one device show on the others in about 4 seconds.

**GitHub Pages** only shows fixed files. It always keeps data per browser and never syncs.

**Please note:**

- PHP never ran on Vercel, because the free plan has no ready-made PHP support.
- Vercel runs the same rules in JavaScript instead (`server/shared-handler.js`). The rules are still checked on the server, not in the browser.
- The Upstash connection was only tested against a local fake server. So the first real connection is your own test (section 5, step 9).

## 5. Connect Upstash Redis on Vercel, click by click

Vercel sometimes renames its buttons, so yours may look a little different. The path is always the same: your project, then Storage, then add a Redis database (**Upstash for Redis** or **Redis**), then connect it to this project and redeploy. "Redeploy" means publish the site again so it picks up the new settings.

1. Sign in at [vercel.com](https://vercel.com) and open the dashboard.
2. Click the OccuAid project.
3. Click the **Storage** tab at the top.
4. Click **Create Database** (or **Connect Database**).
5. Choose **Upstash for Redis** (best choice, found under Marketplace) or **Redis**. Both work. Click **Continue**. If it asks you to accept terms or make an Upstash account, accept and continue.
6. Choose a region near your users. For the Philippines, Singapore is the closest. Choose the **Free** plan. Click **Continue** or **Create**.
7. When it asks which projects to connect, select this project. Tick **Production**, **Preview** and **Development**. Click **Connect**. If Vercel asks for a **Custom Prefix** for the settings, you can leave it empty or type any word. OccuAid finds the settings with any prefix. Vercel now adds settings to the project, for example `KV_REST_API_URL` and `KV_REST_API_TOKEN`, or `REDIS_URL`. OccuAid understands all of these.
8. **Redeploy. This step is required.** Settings only reach new deployments, so a site that was published before you connected the database will not see them. Redeploy: open the **Deployments** tab, click the three dots next to the latest deployment, click **Redeploy**, and confirm.
9. Check that it worked:
   - Open `https://<your-site>/api/health`. Good: `"shared":true` and `"reachable":true`. If it shows `"shared":false`, read the `hint` line. It lists the names of the storage settings Vercel gave this site, or says there are none. Fix that and redeploy again.
   - If it shows `"shared":true` but `"reachable":false`, the database was found but cannot be reached. The `error` word tells why: `redis_auth_failed` means a wrong password, `redis_unreachable` means the address is wrong or the database is paused or deleted.
   - Open the site and sign in. "Shared across devices" must appear under the menu.
   - Open the site on a second device. Register a patient on the first device. The patient should appear on the second device within a few seconds.

First use: the first request creates the empty data in Redis (32 rooms, 68 beds, amenities and three accounts). Press Load Simulated Data if you want a sample hospital.

If `/api/health` works but other pages say `503 shared_storage_not_configured`, the settings are missing. If they say `503 shared_storage_unavailable`, Upstash cannot be reached right now.

## 6. How much of the free plan OccuAid uses

Upstash's free plan has limits. The numbers change, so check the current limits on the Upstash pricing page before your demo. Here is OccuAid's own usage, as an estimate:

- A tab that is open and in use asks "did anything change?" every 4 seconds. That is about 900 times an hour.
- If you do not click or type for 2 minutes, the tab asks only every 30 seconds (about 120 times an hour).
- A hidden tab (another tab is in front, or the window is minimized) does not ask at all.
- All data is saved as one block. A save bigger than about 700 KB is refused (HTTP 507). This keeps each request under Upstash's 1 MB limit.
- Each action (sign in, register, assign) adds a few more requests.

Example: five devices in use for one hour make about 4,500 checks plus the actions. Before the demo, close extra tabs. Do not leave many tabs open overnight.

## 7. Accounts and roles

| Role | Username | Password |
|---|---|---|
| Admitting Staff | `admitting` | `Admitting2025!` |
| Supervisor Nurse | `supervisor` | `Supervisor2025!` |
| Administrative Officer (role key `hospital_admin`) | `admin` | `Admin2025!` |

Each account also has an employee ID (`EMP-2026-0001` for admitting, `EMP-2026-0002` for supervisor, `EMP-2026-0003` for admin) and a work email like `admin@occuaid-hospital.ph`. The passwords are the same as before.

New staff can use **Register as staff** on the login page. The account waits as pending until the Administrative Officer approves it in **Staff Approvals**. Quick Tap (demo only) fills in the username from a simulated badge, but you still type the password. The eye button shows or hides the password.

Every role can open the **Audit Log** tab to see who did what. The speaker button in the header turns the sounds on or off, and the browser remembers your choice.

The ERD pictures and draw.io files are in the `database/` folder (see the README for how to open each one).

The Administrative Officer used to be called Hospital Administrator. Only the label changed. The role key `hospital_admin`, the username and the password are the same.

Five wrong sign-ins on one account lock it for 30 seconds. A countdown shows and the **Sign in** button stays off. Even the correct password is refused until the countdown ends.

## 8. Sample data and reset

- **Load Simulated Data** (button on Home, all roles, demo mode only): adds a sample hospital with made-up patients. It works only when there are no patients yet, and it asks you to confirm.
- **Reset Demo Data** (button on Room Management, Administrative Officer only, demo mode only): clears all patients, admissions and placements after two confirmations. Rooms, amenities, maintenance settings and accounts stay.

Both buttons are hidden when the system is not in demo mode.

**Database design documents.** The ERD (diagram and data dictionary) and the CRUD reference are in the `database/` folder and in `OccuAid_ERD_and_CRUD.docx`.

## 9. Troubleshooting

| Problem | What to do |
|---|---|
| Port is busy | The launcher moves to the next free port and tells you. To choose where it starts, use `PORT=9000`. If you run PHP by hand, change the number in `localhost:8000`. |
| "PHP was not found" | Install PHP 8 (section 1), or give its path with `PHP_BIN`. |
| `pdo_sqlite` is missing | Linux: `sudo apt install php-sqlite3`. Windows with XAMPP: open `php.ini` and remove the `;` in front of `extension=pdo_sqlite` and `extension=sqlite3`. macOS: Homebrew PHP already has it. Check with `php -m`. |
| The Male or Female Pediatric Ward does not show for a stable child | The child must be 18 or younger, and the ward must match the child's sex. The ward is hidden when both of its rooms are Full or Under Maintenance: BW-1 and BW-2 for the Male Pediatric Ward, GW-1 and GW-2 for the Female Pediatric Ward. Discharge or move a patient, or set a room to Available in Room Management. |
| Locked out for 30 seconds | Wait for the countdown to end. It continues even after you reload the page. |
| GitHub Pages does not sync between devices | This is normal. Pages keeps data per browser. Use the launcher with `--lan`, or Vercel with Upstash. |
| `503 shared_storage_not_configured` | Upstash is not connected to this deployment. Do section 5 and redeploy. |
| `/api/health` shows `{"ok":true,"shared":false,"storage":"none"}` | The site cannot see any storage setting. Read the `hint` line on that page. If it says none were found, connect a database (section 5, steps 3 to 7), make sure this project is ticked, then **redeploy** (step 8). If it lists names, the database is connected but the values are not usable. Disconnect it and connect again, then redeploy. |
| `/api/health` says `shared:false` after connecting | The settings were added after the last deployment. Redeploy, and check that all three environments were ticked. |
| "Cannot load Occuaid. Error 404: the server route was not found" | The site is running an old deployment or an old copy of the page. Redeploy in Vercel, wait until it says Ready, then reload with Ctrl+Shift+R. Then open `/api/auth/me` on your site. It should show a short JSON message such as `{"error":"Sign in required.","code":"unauthorized"}`, not a "404 Not Found" page. |
| "Cannot load Occuaid" in shared mode | Open `/api/health?deep=1` on your site and read the `deep` part. It shows the step that failed and a `code`. `crypto_unavailable` or `internal_error`: in Vercel open Settings, then General, then Node.js Version, choose 22.x, save, and redeploy. `redis_error`: Upstash is not reachable, so check the Storage tab and redeploy. `seed_failed` or `state_load_failed`: send the code to the developer. |
| Another device does not update | In shared mode, a visible tab checks every 4 seconds, and every 30 seconds after 2 minutes of no activity. Click anywhere to wake it. In `--lan` mode the refresh is every 15 seconds. |
| The browser shows old behavior after an update | Reload with Ctrl+Shift+R. |

## Buod sa Taglish

Ang OccuAid ay website para makita ng staff ng ospital kung aling kwarto at kama ang bakante. Pinakamadaling paraan: i-install ang PHP, tapos patakbuhin ang `start-occuaid.sh` (Linux at macOS) o i-double-click ang `start-occuaid.bat` (Windows). Kung gusto ninyo ng maraming device sa iisang Wi-Fi, gamitin ang `--lan` (Windows: `start-occuaid.bat lan`) at buksan ang address na ipinapakita sa ibang device. Kung gusto naman ng maraming device sa internet, i-connect ang Upstash Redis sa Vercel (section 5), tapos i-redeploy at tingnan kung `"shared":true` ang `/api/health`. Ang GitHub Pages ay per-browser lang, kaya hindi nagsi-sync. Para sa demo, gamitin ang tatlong account sa section 7, at huwag maglagay ng totoong datos ng pasyente.
