# OccuAid Presentation Script (6 minutes)

Two parts, 3 minutes each. Read the plain lines out loud. Lines in brackets are cues, not words to say.

## Before you present

- Open the app in two windows. Window 1 signed in as `admitting` / `Admitting2025!`. Window 2 on the login page.
- The other accounts are `supervisor` / `Supervisor2025!` and `admin` / `Admin2025!`.
- Start with empty data. Do not press Load Simulated Data until Part 2.
- Practice the lock demo once. Use the 30 seconds to keep talking.
- Keep a short screen recording as a backup in case the internet fails.

## Part 1: The problem and how it works (0:00 to 3:00)

### [0:00–1:00] The problem and the three roles

[Screen: login page]

"Good day. We are OccuAid, a system that manages hospital rooms and beds."

"Many hospitals answer 'where can this patient go?' by phone calls and paper lists. So two patients can get the same bed, or a room under repair can be offered by mistake."

"OccuAid keeps one shared record of every room and bed. There are three roles."

"The Admitting Staff register the patient and check which rooms are free. The Supervisor Nurse picks the exact bed, moves the patient, and discharges the patient. The Administrative Officer looks after the rooms."

"We follow seven steps. One, the patient asks for admission. Two, Admitting checks free beds. Three, Admitting talks with the Supervisor Nurse. Four, if no room fits, the request is held or declined. Five, price and ability to pay. This happens outside the system, on purpose. Six, the patient is registered and placed in a bed. Seven, the Administrative Officer keeps the rooms ready."

### [1:00–2:00] What we built

[Screen / Click: sign in as admitting, open Capacity]

"Here is what we built."

"First, login by role. Each person sees only their own screens."

"Second, room-first placement. The nurse starts from the room, then picks a free bed in it."

"Third, rules by condition, age and sex. A stable child aged 18 or younger can only go to the pediatric ward of the same sex. A room under maintenance cannot be chosen at all."

[Click: open Patients, then Register Patient]

"Fourth, shared updates across devices. When one person makes a change, other devices see it within a few seconds. This works on our Vercel online version. Vercel is a free website host."

### [2:00–3:00] How the pieces talk to each other

[Screen: slide with four boxes, or point at the parts]

"Inside, there are four parts."

"One: what the person sees. This is HTML and CSS. HTML is the content of the page. CSS is the colors and layout."

"Two: what reacts and sends the request. This is JavaScript. It runs in the browser."

"Three: the server that checks the rules. We wrote it in PHP. A server is a program that waits for requests and answers them."

"Four: where the records are kept. This is the database."

"Let us follow one click. The nurse presses Assign Room and picks bed 1. JavaScript packs the choice and sends it to the server. PHP checks who she is and whether her role is allowed. PHP checks the rules: is the bed free, is the room allowed? If all is well, it saves the choice in the database. Then it answers 'done', and JavaScript updates the screen."

"One note. The main version runs PHP with a small database called SQLite, on one computer. The Vercel online version runs the same rules in JavaScript, because Vercel's free plan cannot run PHP."

## Part 2: Live walkthrough of the Administrative Officer (3:00 to 6:00)

### [3:00–4:00] Login and Home

[Screen / Click: Window 2, login page. Type `admin` with a wrong password five times]

"Now the Administrative Officer. First, a quick safety check. I type a wrong password. Five wrong tries lock the account for 30 seconds."

[Screen: the message "Too many failed sign-in attempts. Try again in ... seconds."]

"While we wait, note that even the right password is refused now. Reloading the page does not reset the timer."

[Click: after the countdown, sign in as `admin` / `Admin2025!`]

[Screen: "Welcome, Administrative Officer!"]

"We see 'Welcome, Administrative Officer!' The Home cards show totals. Look at Under Maintenance. It counts rooms, not beds. A room with four beds counts as one."

[Click: open Room Management]

"Room Management is where this role works. The list is sorted by room type, then by room number."

[Click: Add Room. Enter a new room number, pick a type, press Add Room]

"I add a new room. The number of beds and the amenities fill in from the room type. A message says the room was added, and it shows in the list in the right place."

[Click: Add Room again, type the same number]

"If I use the same room number, it says 'This room number already exists. Please enter a unique room number.' Two rooms cannot share a number."

### [4:00–5:00] Maintenance and the Audit Log

[Click: on the empty room, press Set Under Maintenance]

"Now the room is empty, so I press Set Under Maintenance. The badge changes right away. Nurses can no longer choose this room. A room with patients in it cannot be set. That button is greyed out and says to move or discharge first."

[Click: Mark Available]

"I press Mark Available to bring it back."

[Click: open Audit Log]

"Every change is written in the Audit Log: who did it, when, and what. All three roles can read it. This is for accountability. The log never shows patient names."

[Screen: point at the newest rows: Room added, Room maintenance]

"Here are the actions we just did, with the admin's name. If a nurse changed a patient's bed, that would show here too."

### [5:00–6:00] Limits, demo data, and closing

[Screen: the top menu]

"Look at the menu. This role has no Patients tab and no Admissions tab. It cannot assign a bed, and it cannot discharge anyone. Patient privacy comes first."

[Click: Home, then Load Simulated Data, then confirm]

"For the demo, I press Load Simulated Data and confirm. It fills the system with sample patients. Rooms and accounts stay the same. The Home cards update. It only works while there are no patients."

[Click: Room Management, then Reset Demo Data]

"To start again, I press Reset Demo Data. It has two steps. Step one tells me what is cleared and what is kept. I press Continue. Step two warns that it cannot be undone. Then I press 'Yes, reset demo data'. Rooms and the Audit Log stay."

"Two honest limits. We have no pricing feature. And we have not yet run our MySQL setup on a real MySQL server. This is a training system, so do not enter real patient data."

"That is OccuAid. Thank you. We are ready for your questions."
