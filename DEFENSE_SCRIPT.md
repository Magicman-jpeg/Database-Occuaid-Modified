# OccuAid Defense Script (10 minutes)

How to read the cues:

- **Say:** words you speak out loud.
- **Click:** something you click, type or press.
- **Show:** what the audience should be looking at.
- **Pass:** hand over to the next speaker (skip it if you present alone).

## Timing plan

| # | Section | Time | Clock |
|---|---|---|---|
| 1 | Opening and the problem | 0:45 | 0:00 to 0:45 |
| 2 | Login, lockout and role-based access | 1:00 | 0:45 to 1:45 |
| 3 | The 7-step hospital flow, live | 3:15 | 1:45 to 5:00 |
| 4 | The three roles | 0:45 | 5:00 to 5:45 |
| 5 | How it is built (technical architecture) | 1:45 | 5:45 to 7:30 |
| 6 | Follow one click: assigning one bed from start to finish | 1:15 | 7:30 to 8:45 |
| 7 | Honest deployment note | 0:45 | 8:45 to 9:30 |
| 8 | Closing | 0:30 | 9:30 to 10:00 |
| | **Total** | **10:00** | |

Questions come after the 10 minutes.

## Before you start (demo checklist for the stage)

Open three browser windows, already signed in, so you do not have to sign in and out during the talk:

- Window A: `admitting` / `Admitting2025!` (Admitting Staff).
- Window B: `supervisor` / `Supervisor2025!` (Supervisor Nurse).
- Window C: `admin` / `Admin2025!` (Administrative Officer).

Also prepare these:

- Data: start empty, or press **Load Simulated Data** once on Home if you want some rooms to look occupied. Do it before the audience arrives.
- Use a mode where all windows share the same data: the launcher on one computer (`./start-occuaid.sh`), or the Vercel site after Upstash is connected (you will see "Shared across devices"). On a plain static site each browser keeps its own data, so use the launcher.
- One patient to register: a stable boy aged 10 (for example first name `Jun`, last name `Santos`). You will register the same name and birth date a second time to show the duplicate check.

---

## 1. Opening and the problem (0:45)

**Show:** a slide, or the login page before signing in.

**Say:** "Good day. We are presenting OccuAid, a hospital room and bed management system. In a hospital, the question 'where can this patient go?' is asked many times a day. Today the answer often comes from phone calls and paper lists. So a room can be given to two patients, a contagious patient can end up beside a weak one, and a room under repair can be offered by mistake."

**Say:** "OccuAid keeps one record of all rooms and beds. The server checks the placement rules, and each staff member sees only the screens their job needs. It follows the process our hospital contact described to us. I will show that process in seven steps."

## 2. Login, lockout and role-based access (1:00)

**Click:** In a new window, go to the login page. Enter `admitting` with a wrong password.

**Say:** "Accounts depend on the role. Five wrong passwords on one account lock it for 30 seconds."

**Click:** Enter four more wrong passwords. On the fifth, the countdown appears. Try the correct password. It is refused. Reload the page. The countdown continues.

**Say:** "Even the correct password is refused during the lock, and reloading does not reset it. This is checked on the server, in the PHP backend and in the shared Vercel mode. After 30 seconds the correct password works."

**Click:** Sign in as `admitting` when the countdown ends (or switch to Window A).

**Say:** "Every page checks the role. Not signed in gives error 401. The wrong role gives error 403. For example, if the Supervisor Nurse types `#rooms` in the address bar, the app sends her back to Home. The server would refuse the request anyway."

**Click:** In Window B, type `#rooms` at the end of the address and show that it returns to Home.

**Say (new features, 20 seconds):** "New staff register with an employee ID, a work email and, for the Supervisor Nurse, a PRC license. The account stays pending until the Administrative Officer approves it. Government ID numbers are checked and shown masked. The two-factor box is only a saved flag, and the badge button only fills the username. Every role can open the Audit Log tab to see who signed in, registered, placed, moved, discharged, or changed a room, and it updates on other devices. The speaker button turns sounds off."

**Click:** Open the Audit Log tab, then press the speaker button.

## 3. The 7-step hospital flow, live (3:15)

Go through the steps in order. First say the real-life step, then show the screen.

| Part | Time | Window | Real-life step |
|---|---|---|---|
| 3.1 | 0:30 | A | 1. A patient asks Admitting Staff for admission. 2. Admitting checks which rooms and beds are free. |
| 3.2 | 0:35 | B | 3. Admitting talks with the Supervisor Nurse. 4. Hold or decline if there is no suitable room. |
| 3.3 | 0:20 | A | 5. Price and ability to pay (done outside the system). |
| 3.4 | 0:50 | A | 6a. Check for a duplicate, then register the patient as Awaiting Placement. |
| 3.5 | 0:50 | B | 6b. The Supervisor Nurse assigns the exact bed. Later she moves or discharges the patient. |
| 3.6 | 0:10 | C | 7. Administrative Officer (details in section 4). |

Total: 3:15.

### 3.1 Steps 1 and 2 (0:30), Window A

**Say:** "Step 1: a family brings a 10-year-old boy and asks for admission. Admitting Staff do not guess. Step 2: they check OccuAid."

**Click:** Open **Home** (six totals), then **Capacity**.

**Say:** "Capacity shows every room and its status: Available, Near Full, Full or Under Maintenance. It also shows the beds and amenities. Admitting staff see which rooms and beds are free, but not the patient names. This protects privacy."

### 3.2 Steps 3 and 4 (0:35), Window B

**Say:** "Step 3: Admitting talks with the Supervisor Nurse. She manages the floor plan and decides where patients go. She sees the same Capacity page, and on Patients she also sees names and beds."

**Click:** In Window B, open **Patients**. Then open **Capacity** and filter by the Male Pediatric Ward.

**Say:** "Step 4: if there is no suitable room, the admission is held or declined. The system backs this up with fixed rules. For example, a stable child aged 18 or younger can use Private and Semi-Private rooms, and only the pediatric ward of the same sex. If both Male Pediatric Ward rooms, BW-1 and BW-2, are Full or Under Maintenance, the ward does not appear for a boy. The answer is then hold or decline."

### 3.3 Step 5 (0:20), Window A

**Say:** "Step 5: when the hospital gives the go signal, Admitting Staff talk with the family about the price and whether they can pay. This talk happens outside OccuAid. OccuAid has no pricing or billing feature, on purpose. It manages rooms and beds, not money."

### 3.4 Step 6, registration (0:50), Window A

**Say:** "Step 6: before registering, Admitting checks if the patient already has a hospital record."

**Click:** Click **Register Patient**. Submit with empty fields to show the error messages. Then enter the boy's details, choose **Stable**, and submit.

**Show:** The patient appears under Patients as **Awaiting Placement**, with room and bed **Not Assigned**.

**Click:** Register the same name and birth date again.

**Show:** The "Possible duplicate patient" step with its warning. It has two choices: **Select an Existing Patient** and **Register as a New Patient**. It also shows the Patient ID, such as `P-000001`. The old record has an **Open Admission** badge and cannot be picked.

**Say:** "The system compares first name, last name and birth date. It ignores capital letters and extra spaces. It never merges or overwrites records. A returning patient keeps the same Patient ID and gets a new admission. A different person with the same name is registered as new. Registration puts the patient in Awaiting Placement. The condition (Stable, Contagious or Critical) is required."

### 3.5 Step 6, placement (0:50), Window B

**Click:** In Window B, open **Patients**. In shared mode it refreshes by itself within about 4 seconds. Click **Assign Room** on the boy.

**Say:** "Only the Supervisor Nurse can assign. The room list is already filtered by the patient's condition and age. A blocked room cannot be forced."

**Click:** Choose the Male Pediatric Ward, pick an empty bed, and confirm.

**Show:** The message "... assigned to Room BW-1, Bed ..." and the status changing to Admitted. In Window A, Capacity shows the room as Near Full, without the patient's name.

**Click:** Open **Move Patient**. Show that the condition is already filled in and checked again. Close it, then open the discharge window (titled **Discharge Patient**) and show its confirm step. Do both quickly, or only mention them if time is short.

**Say:** "The Supervisor Nurse moves and discharges patients after the doctor approves. Nothing is deleted. The old placement is marked Moved, and **View History** shows every stay."

### 3.6 Step 7 (0:10), Window C

**Say:** "Step 7 belongs to the Administrative Officer. I will show that next."

## 4. The three roles (0:45)

**Show:** Window C, **Room Management**.

| Role | Can do | Cannot do |
|---|---|---|
| Admitting Staff | See Home and Capacity (no names on beds). Register patients. Read Patients and Admissions. | Assign, move or discharge patients. Change rooms. |
| Supervisor Nurse | See patient names and beds. Assign, move and discharge. | Register patients. Change rooms. |
| Administrative Officer (role key `hospital_admin`) | Add Room, rename, **Edit Amenities**, **Set Under Maintenance**, **Mark Available**, **Remove**, **Reset Demo Data**. | See patients or admissions. Place anyone. |

**Say:** "The Administrative Officer looks after the departments and manages the rooms, beds and amenities. She handles room problems that are passed up to her, and sets rooms to Under Maintenance or Available. On Home, Under Maintenance counts rooms, not beds."

**Click:** Set an empty room to Under Maintenance. Switch to Window B and show that the room is gone from the room list. Put it back with **Mark Available**. Point to the disabled button on an occupied room and read the reason shown.

**Say:** "The admin cannot see patients. Nurses cannot edit rooms. Every page checks the role."

## 5. How it is built (technical architecture) (1:45)

**Show:** A diagram, or this list.

**Say:** "OccuAid has four layers."

1. **Screens: HTML and CSS (folder `docs/`).** One page with one style file, `style.css`. No framework and no build step. Every field has a label, and every status uses words and an icon, not only color.
2. **Browser code: JavaScript (`docs/app.js`).** It asks the server for data, draws the screens, and keeps devices in sync. In shared mode the browser asks `GET /api/version` every 4 seconds ("did anything change?"). It asks every 30 seconds after 2 minutes of no activity, and stops when the tab is hidden. It reloads the open screen only when the version number changed.
3. **Server: PHP (folder `php/`), the main backend.** PHP is the language the server is written in. The file `php/index.php` is the controller. It sends each request to the right handler, and each handler lists the roles allowed. `auth.php` handles sign-in sessions, hashed passwords (`password_hash`), the lockout and the role check (`require_role`). `validation.php` checks every field. `allocation.php` holds the placement rules (condition, age, ward by sex, maintenance, contagion warnings). Requests that change data must carry the header `X-Requested-With: occuaid` and a JSON body. All business times use one clock, Asia/Manila time. **Why the rules are on the server:** the browser cannot be trusted. Anyone can edit what they see in the page. So the rules must run where the user cannot reach them.
4. **Database: SQLite or MySQL (`schema.sqlite.sql`, `schema.mysql.sql`).** A database is where the data is stored. Tables: `users`, `sessions`, `login_attempts`, `room_types`, `rooms`, `beds`, `patients`, `admissions`, `placements`, `audit_log`. Tables are linked: beds to rooms, admissions to patients, placements to admissions and beds. The database also protects the rules: a room number cannot repeat (capital letters ignored), a bed number cannot repeat inside a room, a patient can have only one open admission, and a bed can have only one active placement. A placement's room must be the room its bed is in: the database checks the pair (bed, room) with a composite foreign key. The duplicate-patient search is backed by an index on birth date, last name and first name, the same order the query uses. Every room change by the Administrative Officer is written to the audit log in the same transaction. Each save runs as one transaction, and the rows it checks are locked while it runs. So two nurses cannot take the same bed. (The lock is `FOR UPDATE` on MySQL and `BEGIN IMMEDIATE` on SQLite.)

**If the panel asks for the ERD or the CRUD:** open `database/ERD.md` (or `database/OccuAid_ERD.png`) and `database/CRUD.md`, also in `OccuAid_ERD_and_CRUD.docx`. The ERD shows 10 tables in four areas. The CRUD file lists, for each action, the route, the roles, the exact SQL and the constraints behind it.

## 6. Follow one click: assigning a bed from start to finish (1:15)

**Say:** "Let me follow one click. The Supervisor Nurse assigns Jun Santos to bed 1 of BW-1."

1. **Click.** She clicks **Assign Room**, picks the room and bed, and presses the submit button. `app.js` builds `{ room_id, bed_id }` and turns the button off while it waits.
2. **Send.** The browser sends `fetch('api/admissions/<id>/assign', { method: 'POST', headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json' }, body })`. The address is relative so it also works under a sub-path.
3. **Router.** On PHP, `php/router.php` passes the request to `php/index.php`. It matches `POST #^/api/admissions/([^/]+)/assign$#` in its list of routes. On Vercel, `api/handler.js` passes it to `server/shared-handler.js`, which runs the same rules.
4. **Who are you? Are you allowed?** The server reads the session cookie and loads the user. `require_role` allows only the Supervisor Nurse. No session gives 401. The wrong role gives 403.
5. **Check the data.** `parse_target` checks that the room and bed ids are valid.
6. **Lock and check.** Inside a transaction, the server reads the admission, the room and the bed, and locks them. The admission must still be Awaiting Placement. `alloc_require_permitted` applies the hard blocks: room under maintenance, bed already taken, wrong ward for the sex or age, wrong room type for the condition. `alloc_require_confirmation` asks for an explicit confirmation of any warning.
7. **Save.** The `placements` row becomes Active with the bed, the room, the Asia/Manila time and the user who did it. The admission becomes Admitted. A unique rule on active beds makes a lost race fail safely, instead of giving the bed to two people. Then the server commits (finishes the save).
8. **Reply.** The server sends back the updated admission with the bed number. Errors have a clear code: 409 means blocked or needs confirmation, 422 means a field is wrong.
9. **Update the screen.** The window closes, a message says "Jun Santos assigned to Room BW-1, Bed 1.", and the list reloads.
10. **Other devices.** In shared mode the version number went up. Within 4 seconds each other device sees the new version and reloads its open screen. In PHP mode, other devices refresh every 15 seconds.

**Say:** "In shared mode on Vercel, step 6 works differently. The server saves only if the stored version is still the one it read. If another device saved first, the request is run again on the fresh data. The second nurse then sees that the bed is taken."

## 7. Honest deployment note (0:45)

**Say:** "Our main backend is PHP with MySQL or SQLite. It runs on one computer with one command, and on any PHP host. Several devices on one Wi-Fi can share it with `--lan`."

**Say:** "Vercel's free plan has no ready-made PHP support, so PHP never ran on Vercel. For the online demo, Vercel runs the same rules in a JavaScript function, and the data is in Upstash Redis, an online storage. It is still checked on the server, so the rules cannot be skipped from the browser, and all devices share one copy. GitHub Pages can only show fixed files, so there the data stays in each browser."

**Say:** "Two limits we want to be clear about. First, the MySQL schema was never run on a real MySQL server in our build environment. Every automatic test ran on SQLite. Second, the Upstash connection was tested only against a local fake server. This is a training and demo system, so we do not use real patient data."

## 8. Closing (0:30)

**Say:** "OccuAid turns the seven-step process into one shared view. Admitting sees what is available. The supervisor decides where patients go. The administrative officer keeps the rooms ready. The server checks the rules, history is never deleted, and every role sees only what it needs. Pricing stays a human conversation outside the system. Thank you. We are ready for your questions."

---

## HCI talking points (optional, 1 minute)

**Say:** "We applied basic human-computer interaction principles. Feedback: every press gives a sound and a visible sink, and slow actions show a spinner so nobody double-clicks. Affordance: buttons look pressable and respond like it. Consistency: every control in all three roles behaves the same. Error prevention: disabled buttons give a quiet denied tick, risky actions ask for confirmation, and the registration form shows the exact format for each field. Fitts's law: targets are at least 44 pixels. Accessibility: keyboard works, focus is visible, dialogs close with Esc, screen readers hear toasts, and reduced motion is respected. Sound and vibration can be switched off."

## Likely questions and answers

**Why does the server check the rules if the browser already does?** Anyone can edit the browser. The browser checks give quick feedback. The server checks are the real protection.

**What stops two nurses from taking the same bed at the same time?** In PHP, the transaction locks the rows, and a unique rule allows only one active placement per bed. In shared mode, the server saves only if the stored version is unchanged. The later request is run again on fresh data and sees that the bed is taken.

**Why does the Male Pediatric Ward not show for a boy?** The rule: a stable child aged 18 or younger can use only the pediatric ward of the same sex. The ward must have an open bed and must not be Under Maintenance. If BW-1 and BW-2 are both Full or Under Maintenance, it is hidden. For girls the rooms are GW-1 and GW-2.

**Is there pricing or billing?** No. Step 5 of the process (price and ability to pay) is a talk outside the system. We did not invent a feature the hospital did not describe.

**How do you handle duplicate patients?** When registering, we compare first name, last name and birth date (extra spaces removed, capital letters ignored). If there is a match, the staff chooses Select an Existing Patient (same Patient ID, new admission) or Register as a New Patient. A patient with an open admission cannot be picked. We never merge or overwrite.

**Why do you not delete placements?** A hospital needs a history. A move marks the old placement Moved and adds a new one. A discharge keeps the record.

**Is it safe enough for real patients?** No. It is a training and demo system. Passwords are hashed and roles are checked on the server in PHP and shared modes. But the static modes check in the browser, and no outside expert has audited the system. Do not enter real patient data.

**Why did you not put PHP on Vercel?** The free plan has no ready-made PHP support. We kept PHP as the main backend, and the online version runs the same rules in JavaScript.

**Did you run MySQL?** No. The MySQL code (row locks and schema) was written but never run on a real MySQL server here. SQLite ran every test.

**What happens when the free Upstash limit runs out?** Check the current limit at Upstash. Our own estimate is about 900 checks an hour for each visible, active tab, about 120 when idle, and none when hidden. If Redis cannot be reached, the server answers 503 and the app shows an error instead of wrong data.

**What if two devices use GitHub Pages?** They will not share data, because Pages only shows fixed files. Use the launcher with `--lan`, or the Vercel site with Upstash.

**What time zone do you use?** Asia/Manila for all business times.

**Who can see the audit log?** All three roles, read only. Failed sign-ins are not logged, because anyone could flood the log. They are in `login_attempts`. The browser and shared copy keep the newest 2000 entries. PHP keeps all of them.

**Can the administrator see patients?** No. This is on purpose.

## Demo-day checklist

- [ ] Laptop charged, charger and spare cable packed, notifications turned off.
- [ ] PHP installed and `php -m` lists `pdo_sqlite`, or the Vercel site checked: `/api/health` shows `"shared":true`.
- [ ] Start the launcher once beforehand. Confirm it opens, then stop and restart it so you know it is quick.
- [ ] For many devices: phone and laptop on the same Wi-Fi, the address printed by `--lan` tested, firewall allowed.
- [ ] The three accounts tested: admitting, supervisor, admin (sign in at least once each).
- [ ] Data empty, or Load Simulated Data pressed once. Reset Demo Data tested.
- [ ] Windows A, B and C already signed in, zoom set so the back row can read.
- [ ] Patient details written on a note (first name, last name, birth date).
- [ ] Lockout demo planned (30 seconds, use the time to talk).
- [ ] Backup: screenshots or a short screen recording in case the internet or Wi-Fi fails.
- [ ] Timer visible, rehearsed to 10:00.
- [ ] Upstash limit checked, extra browser tabs closed.
- [ ] Source code open in a second window for questions about the build (`php/index.php`, `php/allocation.php`, `schema.sqlite.sql`, `server/shared-handler.js`).

## Buod sa Taglish

Ang OccuAid ay system para sa kwarto at kama ng ospital. May tatlong role: Admitting Staff (nagche-check ng bakanteng kwarto at nagre-register), Supervisor Nurse (siya ang nag-a-assign ng eksaktong kama, naglilipat at nagdi-discharge) at Administrative Officer (nag-aayos ng rooms, amenities at Under Maintenance). Ang presyo at kakayahang magbayad ay pinag-uusapan sa labas ng system, kasi walang pricing feature ang OccuAid. Ang mga rules ay sa server chine-check (PHP na may MySQL o SQLite), kaya hindi ito mapapalusot sa browser. Totoo naman na hindi tumakbo ang PHP sa Vercel at hindi pa nasubukan ang MySQL sa totoong MySQL server. Kaya sa Vercel, JavaScript function na may Upstash Redis ang gamit, at ang GitHub Pages ay per-browser lang. Para sa maraming device na walang cloud, gamitin ang launcher na may `--lan`.
