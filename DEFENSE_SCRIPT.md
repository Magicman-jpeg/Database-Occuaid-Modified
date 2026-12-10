# OccuAid Defense Script (10 minutes)

Speaker cues: **[SAY]** is spoken. **[DO]** is a click or key press. **[SHOW]** is what the audience should be looking at. **[PASS]** hands over to the next speaker (skip if you present alone).

## Timing plan

| # | Section | Time | Clock |
|---|---|---|---|
| 1 | Opening and the problem | 0:45 | 0:00 to 0:45 |
| 2 | Login, lockout and role-based access | 1:00 | 0:45 to 1:45 |
| 3 | The 7-step hospital flow, live | 3:15 | 1:45 to 5:00 |
| 4 | The three roles | 0:45 | 5:00 to 5:45 |
| 5 | Technical architecture | 1:45 | 5:45 to 7:30 |
| 6 | Trace: assigning one bed end to end | 1:15 | 7:30 to 8:45 |
| 7 | Honest deployment note | 0:45 | 8:45 to 9:30 |
| 8 | Closing | 0:30 | 9:30 to 10:00 |
| | **Total** | **10:00** | |

Q&A comes after the 10 minutes.

## Before you start (demo run sheet)

Have these ready, signed out, in three browser windows or profiles so you do not have to log in and out:

- Window A: signed in as `admitting` / `Admitting2025!` (Admitting Staff).
- Window B: signed in as `supervisor` / `Supervisor2025!` (Supervisor Nurse).
- Window C: signed in as `admin` / `Admin2025!` (Administrative Officer).
- Data: blank system, or press **Load Simulated Data** once on Home if you want occupied rooms to show. Do it before the audience arrives.
- Run it in a mode that shares data between windows: the launcher on one computer (`./start-occuaid.sh`), or the Vercel site after Upstash is connected ("Shared across devices" visible). On a plain static site each browser profile has its own data, so use the launcher.
- Prepare one patient to register: a stable boy aged 10 (for example first name `Jun`, last name `Santos`). Add a second registration of the same name and birth date for the duplicate step.

---

## 1. Opening and the problem (0:45)

**[SHOW]** Slide or the signed-out login page.

**[SAY]** "Good day. We are presenting OccuAid, a hospital room and bed management system. In a hospital, the question 'where can this patient go?' is asked many times a day. Today the answer often comes from phone calls and paper lists, so rooms can be double-booked, a contagious patient can end up beside a vulnerable one, and a room under repair can be offered by mistake."

**[SAY]** "OccuAid keeps one source of truth for rooms and beds, enforces placement rules on the server, and gives each staff member only the screens their job needs. It follows how our hospital contact described the real process. I will show that process in seven steps."

## 2. Login, lockout and role-based access (1:00)

**[DO]** In a fresh window, go to the login page. Enter `admitting` with a wrong password.

**[SAY]** "Accounts are role based. Five wrong passwords on one account lock it for 30 seconds."

**[DO]** Enter four more wrong passwords. On the fifth, the countdown appears. Try the correct password: refused. Reload the page: the countdown resumes.

**[SAY]** "Even the correct password is refused during the lock, and reloading does not reset it. This brute-force guard is enforced on the server in the PHP backend and in the shared Vercel mode. After 30 seconds the correct password works."

**[DO]** Sign in as `admitting` once the countdown ends (or switch to Window A).

**[SAY]** "Every route checks the role. Signed out is 401. The wrong role is 403. For example, if the Supervisor Nurse types `#rooms` in the address bar, the app sends her back to Home, and the server would refuse the request anyway."

**[DO]** In Window B type `#rooms` after the hash and show it returning to Home.

## 3. The 7-step hospital flow, live (3:15)

Work through the steps in order. Say the real-world step, then show the screen.

| Step | Time | Window | Real-world step |
|---|---|---|---|
| 3.1 | 0:30 | A | 1. A patient asks Admitting Staff for admission. 2. Admitting checks available rooms and beds. |
| 3.2 | 0:35 | B | 3. Coordinates with the Supervisor Nurse. 4. Hold or decline if no suitable room. |
| 3.3 | 0:20 | A | 5. Pricing and financial capacity (outside the system). |
| 3.4 | 0:50 | A | 6a. Duplicate check, then register into Awaiting Placement. |
| 3.5 | 0:50 | B | 6b. The Supervisor Nurse assigns the exact bed, later moves and discharges. |
| 3.6 | 0:10 | C | 7. Administrative Officer (details in section 4). |

Total: 3:15.

### 3.1 Steps 1 and 2 (0:30), Window A

**[SAY]** "Step 1: a family brings a 10-year-old boy and asks for admission. Admitting Staff do not guess. Step 2: they check OccuAid."

**[DO]** Open **Home** (six totals), then **Capacity**.

**[SAY]** "Capacity shows every room with its status: Available, Near Full, Full or Under Maintenance, plus beds and amenities. Admitting staff see room and bed availability but no patient names on beds, which protects privacy."

### 3.2 Steps 3 and 4 (0:35), Window B

**[SAY]** "Step 3: Admitting coordinates with the Supervisor Nurse, who manages the floor plan and clinical placement. She sees the same Capacity page, and on Patients she sees names and beds."

**[DO]** In Window B open **Patients**, then **Capacity** and filter by the Male Pediatric Ward.

**[SAY]** "Step 4: if there is no suitable room, the admission is held or declined. The system backs that with hard rules. For example, a stable child aged 18 or younger can use Private, Semi-Private and only the pediatric ward of the same sex. If both Male Pediatric Ward rooms, BW-1 and BW-2, are Full or Under Maintenance, the ward simply does not appear for a boy, and the answer is hold or decline."

### 3.3 Step 5 (0:20), Window A

**[SAY]** "Step 5: on the go-signal, Admitting Staff discuss pricing and financial capacity with the family. That conversation happens outside OccuAid. OccuAid has no pricing or billing feature, by design: it manages rooms and beds, not money."

### 3.4 Step 6, registration (0:50), Window A

**[SAY]** "Step 6: before registering, Admitting checks whether the patient already has a hospital record."

**[DO]** Click **Register Patient**. Submit empty to show field errors. Enter the boy's details, check **Stable**, submit.

**[SHOW]** The patient appears under Patients as **Awaiting Placement**, room and bed **Not Assigned**.

**[DO]** Register the same name and birth date again.

**[SHOW]** The "Possible duplicate patient" step with its warning, the two choices **Select an Existing Patient** and **Register as a New Patient**, and the Patient ID such as `P-000001`. The existing record shows an **Open Admission** badge and cannot be picked.

**[SAY]** "The system compares first name, last name and birth date, ignoring case and spaces. It never merges or overwrites. A returning patient keeps the same Patient ID with a new admission. A different person with the same name is registered as new. Registration puts the patient into Awaiting Placement. Condition (Stable, Contagious or Critical) is required."

### 3.5 Step 6, placement (0:50), Window B

**[DO]** In Window B open **Patients** (it refreshes by itself in shared mode, within about 4 seconds). Click **Assign Room** on the boy.

**[SAY]** "Only the Supervisor Nurse can assign. The room list is already filtered by the patient's condition and age. A blocked room cannot be overridden."

**[DO]** Choose the Male Pediatric Ward, pick a vacant bed, confirm.

**[SHOW]** The toast "... assigned to Room BW-1, Bed ..." and the status changing to Admitted. In Window A, Capacity shows the room as Near Full without the patient's name.

**[DO]** Open **Move Patient** and show that the condition is prefilled and re-checked. Close it, then open the discharge dialog (titled **Discharge Patient**) and show its confirm step. Do both quickly, or only mention them if time is short.

**[SAY]** "Moves and discharges are done by the Supervisor Nurse after the doctor approves. Nothing is deleted: the old placement becomes Moved, and **View History** shows every episode."

### 3.6 Step 7 (0:10), Window C

**[SAY]** "Step 7 belongs to the Administrative Officer, shown next."

## 4. The three roles (0:45)

**[SHOW]** Window C, **Room Management**.

| Role | Can do | Cannot do |
|---|---|---|
| Admitting Staff | View Home and Capacity (no names on beds). Register patients. Read Patients and Admissions. | Assign, move, discharge, or change rooms. |
| Supervisor Nurse | See patient names and beds. Assign, move and discharge. | Register patients, or change rooms. |
| Administrative Officer (role key `hospital_admin`) | Add Room, rename, **Edit Amenities**, set **Set Under Maintenance** or **Mark Available**, **Remove**, **Reset Demo Data**. | See patients or admissions, or place anyone. |

**[SAY]** "The Administrative Officer oversees departments, manages room and bed inventory and amenities, handles escalated room issues, and toggles rooms Under Maintenance or Available. On Home, Under Maintenance counts rooms, not beds."

**[DO]** Set an empty room Under Maintenance. Switch to Window B and show the room is gone from the room list. Restore it with **Mark Available**. Point to the disabled button on an occupied room and its reason.

**[SAY]** "Admins cannot see patients. Nurses cannot edit rooms. The role check is on every route."

## 5. Technical architecture (1:45)

**[SHOW]** A diagram or this list.

**[SAY]** "Four layers."

1. **HTML and CSS (docs/).** One page, a design system in `style.css`, no framework and no build step. Accessible labels, and every status has text plus an icon, not just a color.
2. **JavaScript (docs/app.js).** Uses `fetch` to call the API, builds the screens by updating the DOM, and keeps devices in sync. In shared mode the browser polls `GET /api/version` every 4 seconds, slows to 30 seconds after 2 minutes idle, and stops while the tab is hidden. The page only reloads the open view when the version number changed.
3. **PHP (php/), the reference backend.** `php/index.php` is the controller: it routes `METHOD /api/...` with a route table to handlers, each listing the roles allowed. `auth.php` handles sessions (HttpOnly cookie), `password_hash`, lockout and `require_role`. `validation.php` checks every field. `allocation.php` holds the placement rules (condition, age, ward by sex, maintenance, contagion warnings). Changing requests need the header `X-Requested-With: occuaid` and a JSON body. All business timestamps come from one clock in Asia/Manila time. **Why server-side:** the browser is untrusted. A user can edit anything in the page, so the rules must be enforced where the user cannot reach them.
4. **Database: SQLite or MySQL (schema.sqlite.sql, schema.mysql.sql).** Tables: `users`, `sessions`, `login_attempts`, `room_types`, `rooms`, `beds`, `patients`, `admissions`, `placements`, `audit_log`. Foreign keys link beds to rooms, admissions to patients and placements to admissions and beds. Unique keys protect the rules: room number unique ignoring case, bed number unique within a room, one open admission per patient, one active placement per bed. Writes run in a transaction that locks the rows it checks (`FOR UPDATE` on MySQL, `BEGIN IMMEDIATE` on SQLite), so two nurses cannot take the same bed.

## 6. Trace: assigning a bed, end to end (1:15)

**[SAY]** "Let me follow one click: the Supervisor Nurse assigns Jun Santos to bed 1 of BW-1."

1. **Click.** She clicks **Assign Room**, picks the room and bed, and presses the submit button. `app.js` builds `{ room_id, bed_id }` and disables the button while the request is in flight.
2. **fetch.** `fetch('api/admissions/<id>/assign', { method: 'POST', headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json' }, body })`. The URL is relative so it works under a sub-path.
3. **Router.** On PHP, `php/router.php` hands the request to `php/index.php`, which matches `POST #^/api/admissions/([^/]+)/assign$#` in the route table. On Vercel, `api/[...path].js` hands it to `server/shared-handler.js`, which runs the same rules.
4. **Auth and RBAC.** The session cookie is read, the user is loaded, and `require_role` allows only the Supervisor Nurse. A missing session returns 401, a wrong role returns 403.
5. **Validation.** `parse_target` checks that room and bed are valid ids.
6. **Transaction with row lock.** The admission, the room and the bed are read with a lock inside a transaction. The admission must still be Awaiting Placement. `alloc_require_permitted` applies the hard blocks (room under maintenance, bed already taken, wrong ward for the sex or age, wrong room type for the condition). `alloc_require_confirmation` demands an explicit confirmation of any warning.
7. **Database.** The `placements` row is updated to Active with the bed, the room, the Asia/Manila time and the user who did it. The admission becomes Admitted. A unique index on active beds makes a lost race fail safely instead of double-booking. Commit.
8. **JSON.** The server returns the updated admission with the bed number. Errors return a clear status (409 blocked or needs confirmation, 422 field errors).
9. **DOM update.** The dialog closes, a toast says "Jun Santos assigned to Room BW-1, Bed 1.", and the list reloads.
10. **Other devices.** In shared mode the version counter went up. Each other device, within 4 seconds, sees the new version on its next poll and reloads its open view. In PHP mode other devices refresh every 15 seconds.

**[SAY]** "In shared mode on Vercel, step 6 is a compare-and-set on the stored version: if another device wrote first, the request is replayed on fresh data. The second nurse then sees the bed is taken."

## 7. Honest deployment note (0:45)

**[SAY]** "The reference backend is PHP with MySQL or SQLite. It runs locally with one command and on any PHP host, and several devices on one Wi-Fi can share it with `--lan`."

**[SAY]** "Vercel's free tier has no first-class PHP runtime, so PHP never ran on Vercel. For the online demo, Vercel runs the same rule engine in a JavaScript function, with the data in Upstash Redis. It is still server-side: the rules cannot be bypassed from the browser, and all devices share one copy. GitHub Pages can only serve static files, so it stays per browser."

**[SAY]** "Two limits to be clear about. First, the MySQL schema was never run on a real MySQL server in our build environment; every automated check ran on SQLite. Second, the Upstash connection was tested against a local fake server. It is a training and demo system, so no real patient data."

## 8. Closing (0:30)

**[SAY]** "OccuAid turns the seven-step process into one shared view: admitting sees availability, the supervisor decides placement, and the administrative officer keeps the rooms ready. Rules are enforced on the server, history is never deleted, and every role sees only what it needs. Pricing stays a human conversation outside the system. Thank you. We are ready for questions."

---

## Likely questions and answers

**Why is the server checking the rules if the browser already does?** The browser can be edited by anyone. The browser checks give fast feedback. The server checks are the real protection.

**What stops two nurses taking the same bed at once?** In PHP, the transaction locks the rows and a unique index allows only one active placement per bed. In shared mode, a compare-and-set on the stored version makes the later request replay on fresh data and see the bed taken.

**Why does the Male Pediatric Ward not show for a boy?** Rule: a stable child aged 18 or younger can use only the pediatric ward of the same sex, and it must have an open bed and not be Under Maintenance. If BW-1 and BW-2 are both Full or Under Maintenance, it is hidden. For girls the rooms are GW-1 and GW-2.

**Is there pricing or billing?** No. Step 5 of the process, pricing and financial capacity, is a conversation outside the system. We did not invent a feature the hospital did not describe.

**How do you handle duplicate patients?** On registration we compare first name, last name and birth date (trimmed, ignoring case). On a match the staff chooses Select an Existing Patient (same Patient ID, new admission) or Register as a New Patient. A patient with an open admission cannot be picked. We never merge or overwrite.

**Why not delete placements?** A hospital needs a history. A move marks the old placement Moved and adds a new one, and a discharge keeps the record.

**Is it secure enough for real patients?** No. It is a training and demo system. Passwords are hashed and roles are enforced on the server in PHP and shared modes, but the static modes do their checks in the browser, and we have no audit by a third party. Do not enter real patient data.

**Why did you not deploy PHP on Vercel?** The free tier has no first-class PHP runtime. We kept PHP as the reference backend and made the online version run the same rules in JavaScript.

**Did you run MySQL?** No. MySQL code (row locks, schema) was written but never executed on a real MySQL server here. SQLite ran every test.

**What happens when the free Upstash quota runs out?** Check the current quota at Upstash. Our own estimate is about 900 version polls an hour per active visible tab, about 120 when idle and none when hidden. If Redis is not reachable the API answers 503 and the app shows an error instead of wrong data.

**What if two devices use GitHub Pages?** They will not share data. Pages is static. Use the launcher with `--lan` or the Vercel site with Upstash.

**What time zone do you use?** Asia/Manila for all business timestamps.

**Can the administrator see patients?** No, by design.

## Demo-day checklist

- [ ] Laptop charged, charger and spare cable packed, notifications turned off.
- [ ] PHP installed and `php -m` lists `pdo_sqlite`, or Vercel site checked: `/api/health` shows `"shared":true`.
- [ ] Start the launcher once beforehand; confirm it opens, then stop and restart it so you know it is quick.
- [ ] For multi-device: phone and laptop on the same Wi-Fi, `--lan` printed address tested, firewall allowed.
- [ ] Three accounts tested: admitting, supervisor, admin (sign in at least once each).
- [ ] Data blank, or Load Simulated Data pressed once. Reset Demo Data tested.
- [ ] Windows A, B and C already signed in, zoom set so the back row can read.
- [ ] Prepared patient details written on a note (first name, last name, birth date).
- [ ] Lockout demonstration planned (30 seconds, use the time to talk).
- [ ] Backup: screenshots or a short screen recording in case the network or Wi-Fi fails.
- [ ] Timer visible; rehearsed to 10:00.
- [ ] Upstash quota checked, extra browser tabs closed.
- [ ] Source code open in a second window for the architecture questions (`php/index.php`, `php/allocation.php`, `schema.sqlite.sql`, `server/shared-handler.js`).

## Buod sa Taglish

Ang OccuAid ay system para sa kwarto at kama ng ospital, may tatlong role: Admitting Staff (nagche-check ng available na kwarto at nagre-register), Supervisor Nurse (siya ang nag-a-assign ng eksaktong kama, naglilipat at nagdi-discharge) at Administrative Officer (nag-aayos ng rooms, amenities at Under Maintenance). Ang presyo at kakayahang magbayad ay pinag-uusapan sa labas ng system, kasi walang pricing feature ang OccuAid. Ang mga rules ay sa server naka-check (PHP na may MySQL o SQLite), kaya hindi ito mapapalusot sa browser. Totoo naman na hindi tumakbo ang PHP sa Vercel at hindi pa nasubukan ang MySQL sa totoong MySQL server, kaya sa Vercel ay JavaScript function na may Upstash Redis ang gamit, at ang GitHub Pages ay per-browser lang. Para sa maraming device na walang cloud, gamitin ang launcher na may `--lan`.
