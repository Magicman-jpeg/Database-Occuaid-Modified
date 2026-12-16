# OccuAid Defense Script (10 minutes)

How to read the cues:

- **Say:** words you speak out loud.
- **Click:** something you click, type or press.
- **Show:** what the audience should look at.
- **Pass:** hand over to the next speaker (skip it if you present alone).

## Timing plan

| # | Section | Time | Clock |
|---|---|---|---|
| 1 | Opening and the problem | 0:45 | 0:00 to 0:45 |
| 2 | Login, lock and roles | 1:00 | 0:45 to 1:45 |
| 3 | The 7-step hospital flow, live | 3:15 | 1:45 to 5:00 |
| 4 | The three roles | 0:45 | 5:00 to 5:45 |
| 5 | How it is built | 1:45 | 5:45 to 7:30 |
| 6 | Follow one click: assigning a bed | 1:15 | 7:30 to 8:45 |
| 7 | Honest note on where it runs | 0:45 | 8:45 to 9:30 |
| 8 | Closing | 0:30 | 9:30 to 10:00 |
| | **Total** | **10:00** | |

Questions come after the 10 minutes.

## Before you start (demo checklist for the stage)

Open three browser windows, already signed in. Then you do not need to sign in and out during the talk.

- Window A: `admitting` / `Admitting2025!` (Admitting Staff).
- Window B: `supervisor` / `Supervisor2025!` (Supervisor Nurse).
- Window C: `admin` / `Admin2025!` (Administrative Officer).

Also prepare these:

- Data: start empty. Or press **Load Simulated Data** once on Home so some rooms look occupied. Do it before the audience comes.
- All windows must share the same data. Use the launcher on one computer (`./start-occuaid.sh`), or the Vercel site (you will see "Shared across devices"). On a plain GitHub Pages site, each browser keeps its own data. So use the launcher there.
- One patient to register: a stable boy aged 10 (for example `Jun` `Santos`). You will register the same name and birth date twice, to show the duplicate check.

---

## 1. Opening and the problem (0:45)

**Show:** a slide, or the login page.

**Say:** "Good day. We are presenting OccuAid. It manages hospital rooms and beds. Every day, staff ask: where can this patient go? Today the answer often comes from phone calls and paper lists. So a room can be given to two patients. A contagious patient can end up beside a weak one. A room under repair can be offered by mistake."

**Say:** "OccuAid keeps one record of all rooms and beds. The server checks the rules. A server is the program that answers the screens. Each staff member sees only what their job needs. We follow the process our hospital contact told us. I will show it in seven steps."

## 2. Login, lock and roles (1:00)

**Click:** In a new window, open the login page. Enter `admitting` with a wrong password.

**Say:** "Each person has an account and a role. Five wrong passwords lock the account for 30 seconds."

**Click:** Enter four more wrong passwords. On the fifth, a countdown shows. Try the correct password. It is refused. Reload the page. The countdown goes on.

**Say:** "Even the right password is refused during the lock. Reloading does not reset it. After 30 seconds it works again."

**Click:** Sign in as `admitting` when the countdown ends (or go to Window A).

**Say:** "Every page checks the role. Not signed in gives error 401. Wrong role gives error 403. For example, if the Supervisor Nurse types `#rooms` in the address bar, the app sends her back to Home."

**Click:** In Window B, type `#rooms` at the end of the address. Show that it returns to Home.

**Say (20 seconds):** "New staff register with an employee ID and a work email. A nurse also gives a license number. The account waits until the Administrative Officer approves it. Every role can open the Audit Log tab. It shows who signed in, registered, placed, moved or discharged a patient, or changed a room. The speaker button turns sounds off."

**Click:** Open the Audit Log tab, then press the speaker button.

## 3. The 7-step hospital flow, live (3:15)

Go in order. First say the real-life step. Then show the screen.

| Part | Time | Window | Real-life step |
|---|---|---|---|
| 3.1 | 0:30 | A | 1. A patient asks Admitting Staff for admission. 2. Admitting checks which rooms and beds are free. |
| 3.2 | 0:35 | B | 3. Admitting talks with the Supervisor Nurse. 4. Hold or decline if no room fits. |
| 3.3 | 0:20 | A | 5. Price and ability to pay (done outside the system). |
| 3.4 | 0:50 | A | 6a. Check for a duplicate, then register the patient as Awaiting Placement. |
| 3.5 | 0:50 | B | 6b. The Supervisor Nurse assigns the exact bed. Later she moves or discharges the patient. |
| 3.6 | 0:10 | C | 7. Administrative Officer (see section 4). |

Total: 3:15.

### 3.1 Steps 1 and 2 (0:30), Window A

**Say:** "Step 1: a family brings a 10-year-old boy and asks for admission. Step 2: Admitting checks OccuAid."

**Click:** Open **Home** (six totals), then **Capacity**.

**Say:** "Capacity shows every room and its status: Available, Near Full, Full or Under Maintenance. It also shows beds and amenities. Admitting staff see which beds are free, but not the patient names. This protects privacy."

### 3.2 Steps 3 and 4 (0:35), Window B

**Say:** "Step 3: Admitting talks with the Supervisor Nurse. She decides where patients go. She sees the same Capacity page. On Patients she also sees names and beds."

**Click:** In Window B, open **Patients**. Then open **Capacity** and filter by the Male Pediatric Ward.

**Say:** "Step 4: if no room fits, the admission is held or declined. The system backs this with fixed rules. A stable child aged 18 or younger can only use the pediatric ward of the same sex, or a Private or Semi-Private room. If both Male Pediatric Ward rooms, BW-1 and BW-2, are Full or Under Maintenance, the ward does not show for a boy. The answer is then hold or decline."

### 3.3 Step 5 (0:20), Window A

**Say:** "Step 5: when the hospital says go, Admitting talks with the family about the price and if they can pay. This talk happens outside OccuAid. OccuAid has no pricing or billing feature, on purpose. It manages rooms and beds, not money."

### 3.4 Step 6, registration (0:50), Window A

**Say:** "Step 6: first, Admitting checks if the patient already has a hospital record."

**Click:** Click **Register Patient**. Submit with empty fields to show the error messages. Then enter the boy's details, choose **Stable**, and submit.

**Show:** The patient appears under Patients as **Awaiting Placement**, with room and bed **Not Assigned**.

**Click:** Register the same name and birth date again.

**Show:** The "Possible duplicate patient" step with a warning. It has two choices: **Select an Existing Patient** and **Register as a New Patient**. It also shows the Patient ID, such as `P-000001`. An old record with an **Open Admission** badge cannot be picked.

**Say:** "The system compares first name, last name and birth date. It ignores capital letters and extra spaces. It never merges or overwrites records. A returning patient keeps the same Patient ID and gets a new admission. A different person with the same name is registered as new. The condition (Stable, Contagious or Critical) is required."

### 3.5 Step 6, placement (0:50), Window B

**Click:** In Window B, open **Patients**. In shared mode it refreshes by itself within about 4 seconds. Click **Assign Room** on the boy.

**Say:** "Only the Supervisor Nurse can assign. The room list is already filtered by the patient's condition and age. A blocked room cannot be forced."

**Click:** Choose the Male Pediatric Ward, pick an empty bed, and confirm.

**Show:** The message "... assigned to Room BW-1, Bed ..." and the status changing to Admitted. In Window A, Capacity shows the room as Near Full, without the patient's name.

**Click:** Open **Move Patient**. Show that the condition is already filled in and checked again. Close it. Then open **Discharge Patient** and show its confirm step. Do both quickly, or only mention them if time is short.

**Say:** "The Supervisor Nurse moves and discharges patients after the doctor approves. Nothing is deleted. The old placement is marked Moved. **View History** shows every stay."

### 3.6 Step 7 (0:10), Window C

**Say:** "Step 7 belongs to the Administrative Officer. I will show that next."

## 4. The three roles (0:45)

**Show:** Window C, **Room Management**.

| Role | Can do | Cannot do |
|---|---|---|
| Admitting Staff | See Home and Capacity (no names on beds). Register patients. Read Patients and Admissions. | Assign, move or discharge patients. Change rooms. |
| Supervisor Nurse | See patient names and beds. Assign, move and discharge. | Register patients. Change rooms. |
| Administrative Officer | Add Room, rename, **Edit Amenities**, **Set Under Maintenance**, **Mark Available**, **Remove**, **Reset Demo Data**. | See patients or admissions. Place anyone. |

**Say:** "The Administrative Officer looks after the rooms, beds and amenities. She sets rooms to Under Maintenance or back to Available. On Home, Under Maintenance counts rooms, not beds."

**Click:** Set an empty room to Under Maintenance. Switch to Window B and show that the room is gone from the room list. Put it back with **Mark Available**. Point to the greyed-out button on an occupied room and read the reason shown.

**Say:** "The admin cannot see patients. Nurses cannot edit rooms. Every page checks the role."

## 5. How it is built (1:45)

**Show:** A diagram, or this list.

**Say:** "OccuAid has four parts."

1. **What the person sees: HTML and CSS (folder `docs/`).** HTML is the content of the page. CSS is the colors and layout. We used no extra tools. Every field has a label. Every status uses words and an icon, not only color.
2. **What reacts and sends requests: JavaScript (`docs/app.js`).** It runs in the browser. It asks the server for data and draws the screens. In shared mode it asks every 4 seconds: "did anything change?" It reloads the open screen only if something did.
3. **The server that checks the rules: PHP (folder `php/`).** PHP is the language we used to write the server. This is our main version. The file `php/index.php` sends each request to the right handler. Each handler lists the roles allowed. `auth.php` handles sign-in, scrambled (hashed) passwords and the lock. `validation.php` checks every field. `allocation.php` holds the placement rules. Times use one clock: Manila time. **Why the rules are on the server:** anyone can edit what they see in the browser. So the rules must run where the user cannot reach them.
4. **Where the records are kept: the database (SQLite or MySQL).** A database is an organized store of data. Our tables are users, rooms, beds, patients, admissions, placements and the audit log. The tables are linked: beds to rooms, admissions to patients, placements to beds. The database also guards the rules. A room number cannot repeat. A bed number cannot repeat inside a room. A patient can have only one open admission. A bed can have only one active placement. Each save is all-or-nothing, and the rows being checked are locked. So two nurses cannot take the same bed.

**If the panel asks for the ERD or the CRUD:** open `database/ERD.md` (or `database/OccuAid_ERD.png`) and `database/CRUD.md`. Both are also in `OccuAid_ERD_and_CRUD.docx`. The ERD is a picture of the tables and how they link. The CRUD file lists, for each action, who may do it and what it does in the database.

## 6. Follow one click: assigning a bed (1:15)

**Say:** "Let me follow one click. The Supervisor Nurse assigns Jun Santos to bed 1 of BW-1."

1. **Click.** She presses **Assign Room**, picks the room and bed, and presses submit. The button turns off while it waits.
2. **Send.** JavaScript sends the choice to the server.
3. **Route.** On PHP, `php/index.php` finds the right handler. On Vercel, a JavaScript file runs the same rules.
4. **Who are you? Are you allowed?** The server reads the sign-in cookie and loads the user. Only the Supervisor Nurse may continue. No sign-in gives 401. Wrong role gives 403.
5. **Check the data.** The server checks that the room and bed numbers are valid.
6. **Lock and check.** The server reads the admission, the room and the bed, and locks them. The admission must still be Awaiting Placement. Hard blocks are applied: room under maintenance, bed already taken, wrong ward for the sex or age, wrong room type for the condition. Any warning needs an explicit "yes".
7. **Save.** The placement is saved as Active, with the bed, the room, the Manila time and the user. The admission becomes Admitted. If two people race for one bed, the database lets only one win.
8. **Reply.** The server sends back the updated admission. A clear code explains any error: 409 means blocked or needs confirmation, 422 means a field is wrong.
9. **Update the screen.** The window closes. A message says "Jun Santos assigned to Room BW-1, Bed 1." The list reloads.
10. **Other devices.** Within 4 seconds, each other device sees the change and reloads its open screen. In PHP mode, other devices refresh every 15 seconds.

**Say:** "On Vercel, step 6 works a little differently. The server saves only if nobody else saved first. If someone did, it runs again on fresh data. The second nurse then sees that the bed is taken."

## 7. Honest note on where it runs (0:45)

**Say:** "Our main version is PHP with SQLite or MySQL. It runs on one computer with one command, and on any PHP host. Several devices on one Wi-Fi can share it with `--lan`."

**Say:** "Vercel's free plan cannot run PHP. So PHP never ran on Vercel. For the online demo, Vercel runs the same rules in a JavaScript function. The data is kept in Upstash, an online storage service. The rules are still checked on the server, and all devices share one copy. GitHub Pages can only show fixed files, so there the data stays in each browser."

**Say:** "Two limits. First, we never ran the MySQL setup on a real MySQL server. All automatic tests ran on SQLite. Second, we tested Upstash only against a fake local copy. This is a training and demo system. Do not use real patient data."

## 8. Closing (0:30)

**Say:** "OccuAid turns the seven steps into one shared view. Admitting sees what is free. The supervisor decides where patients go. The administrative officer keeps rooms ready. The server checks the rules. History is never deleted. Each role sees only what it needs. Price stays a human talk outside the system. Thank you. We are ready for your questions."

---

## Good design points (optional, 1 minute)

**Say:** "We followed basic rules of good screen design. Feedback: every press gives a sound and a visible change, and slow actions show a spinner. Consistency: controls work the same in all three roles. Error prevention: disabled buttons say why, risky actions ask for confirmation, and forms show the format needed. Buttons are at least 44 pixels big, so they are easy to hit. Keyboard works, focus is visible, and dialogs close with Esc. Sound and vibration can be switched off."

## Likely questions and answers

**Why does the server check the rules if the browser already does?** Anyone can edit the browser. Browser checks give quick feedback. Server checks are the real protection.

**What stops two nurses from taking the same bed?** The server locks the bed while it checks, and the database allows only one active placement per bed. On Vercel, the later request runs again and sees the bed is taken.

**Why does the Male Pediatric Ward not show for a boy?** A stable child aged 18 or younger can use only the pediatric ward of the same sex. If BW-1 and BW-2 are both Full or Under Maintenance, it is hidden. For girls the rooms are GW-1 and GW-2.

**Is there pricing or billing?** No. Step 5 (price and ability to pay) is a talk outside the system. We did not invent a feature the hospital did not describe.

**How do you handle duplicate patients?** We compare first name, last name and birth date. If there is a match, staff choose Select an Existing Patient or Register as a New Patient. We never merge or overwrite.

**Why do you not delete placements?** A hospital needs a history. A move marks the old placement Moved and adds a new one. A discharge keeps the record.

**Is it safe enough for real patients?** No. It is for training and demo. Passwords are scrambled and roles are checked on the server. But no outside expert has checked it. Do not enter real patient data.

**Why did you not put PHP on Vercel?** The free plan cannot run PHP. We kept PHP as the main version. The online version runs the same rules in JavaScript.

**Did you run MySQL?** No. We wrote the MySQL setup but never ran it on a real MySQL server. SQLite ran every test.

**What if the free Upstash limit runs out?** Check the current limit at Upstash. If it cannot be reached, the app shows an error instead of wrong data.

**What if two devices use GitHub Pages?** They will not share data. Use the launcher with `--lan`, or the Vercel site.

**What time zone do you use?** Manila time (Asia/Manila).

**Who can see the audit log?** All three roles, read only. Failed sign-ins are not in it. PHP keeps all entries. The browser and online copies keep the newest 2000.

**Can the administrator see patients?** No. This is on purpose.

## Demo-day checklist

- [ ] Laptop charged. Charger and spare cable packed. Notifications off.
- [ ] PHP installed and `php -m` lists `pdo_sqlite`, or the Vercel site checked: `/api/health` shows `"shared":true`.
- [ ] Start the launcher once beforehand. Stop it and start it again, so you know it is quick.
- [ ] For many devices: phone and laptop on the same Wi-Fi, the `--lan` address tested, firewall allowed.
- [ ] The three accounts tested: admitting, supervisor, admin.
- [ ] Data empty, or Load Simulated Data pressed once. Reset Demo Data tested.
- [ ] Windows A, B and C already signed in. Zoom set so the back row can read.
- [ ] Patient details written on a note (first name, last name, birth date).
- [ ] Lock demo planned (30 seconds, use the time to talk).
- [ ] Backup: screenshots or a short screen recording in case the internet or Wi-Fi fails.
- [ ] Timer visible. Rehearsed to 10:00.
- [ ] Upstash limit checked. Extra browser tabs closed.
- [ ] Source code open in a second window (`php/index.php`, `php/allocation.php`, `schema.sqlite.sql`).

## Buod sa Taglish

Ang OccuAid ay system para sa kwarto at kama ng ospital. May tatlong role: Admitting Staff (nagche-check ng bakanteng kwarto at nagre-register), Supervisor Nurse (siya ang nag-a-assign ng eksaktong kama, naglilipat at nagdi-discharge) at Administrative Officer (nag-aayos ng rooms, amenities at Under Maintenance). Ang presyo at kakayahang magbayad ay pinag-uusapan sa labas ng system, kasi walang pricing feature ang OccuAid. Ang mga rules ay sa server chine-check (PHP na may MySQL o SQLite), kaya hindi ito mapapalusot sa browser. Totoo naman na hindi tumakbo ang PHP sa Vercel at hindi pa nasubukan ang MySQL sa totoong MySQL server. Kaya sa Vercel, JavaScript function na may Upstash ang gamit, at ang GitHub Pages ay per-browser lang. Para sa maraming device na walang cloud, gamitin ang launcher na may `--lan`.
