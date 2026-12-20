# Paper figures index

Screenshots were taken with `tools/capture_screenshots.cjs` (headless Chromium, 1440x900) against the PHP backend in a demo environment on a throwaway SQLite database. Simulated data was loaded with **Load Simulated Data** on Home, so the screens show a mix of Available and Near Full rooms and awaiting, admitted and discharged patients. Reset Demo Data was never used.

**Limitation.** The sandbox has no internet, so the web font and any icon fonts from external hosts did not load. Screens use the system fallback font and may lack some icons. To retake them with the real fonts and icons, run the PHP server on a networked machine and run `BASE_URL=http://127.0.0.1:8200/ node tools/capture_screenshots.cjs` (see the header of that file).

| File | Suggested caption | Role and route |
|---|---|---|
| 01-login.png | Sign-in page | Signed out, login page |
| 02-staff-registration.png | Staff registration form (nurse role shows the license fields) | Signed out, Register staff account |
| 03-home-admitting.png | Home with hospital totals | Admitting Staff, Home |
| 04-capacity.png | Capacity room cards with status badges and bed squares | All roles, Capacity |
| 05-patients-admitting.png | Patients list | Admitting Staff, Patients |
| 06-register-patient.png | Register Patient dialog with the three condition checkboxes | Admitting Staff, Patients, Register Patient |
| 07-duplicate-found.png | Duplicate warning with the two choices | Admitting Staff, Register Patient |
| 08-duplicate-select-existing.png | Matching existing patient list | Admitting Staff, Register Patient |
| 09-home-nurse.png | Home for the Supervisor Nurse | Supervisor Nurse, Home |
| 10-patients-nurse.png | Patients with Assign Room, Move and Discharge buttons | Supervisor Nurse, Patients |
| 11-assign-room.png | Assign Room, step one: choose a suitable room | Supervisor Nurse, Patients, Assign Room |
| 12-assign-bed.png | Assign Room, step two: choose a vacant bed | Supervisor Nurse, Patients, Assign Room |
| 13-move-patient.png | Move Patient with condition reassessment | Supervisor Nurse, Patients, Move |
| 14-admissions.png | Admissions list | Supervisor Nurse, Admissions |
| 15-view-history.png | Admission history keeping the previous placement | Supervisor Nurse, Admissions, View History |
| 16-audit-log.png | Audit log | All roles, Audit Log |
| 17-home-admin.png | Home for the Administrative Officer | Administrative Officer, Home |
| 18-room-management.png | Room Management | Administrative Officer, Room Management |
| 19-add-room.png | Add Room dialog | Administrative Officer, Room Management, Add Room |
| 20-staff-accounts.png | Staff Accounts with a pending registration | Administrative Officer, Staff Accounts |

Figures drawn by script are in `docs/paper/figures/`: `OccuAid_ERD_paper` (`python3 tools/build_erd.py --paper`), `architecture` and `placement-matrix` (`python3 tools/build_paper_figures.py`), each rendered to PNG by `node tools/render_svgs.cjs`.
