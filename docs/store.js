'use strict';
/* Occuaid in-browser data layer. Implements the same route contract and rules as
   php/index.php (php/validation.php, allocation.php, patients.php, rooms.php, auth.php)
   on top of localStorage, so the static app needs no server or database.

   Shared state (rooms, patients, admissions, accounts) lives in localStorage under
   STATE_KEY and is common to every tab and role in this browser. The signed-in
   session lives in sessionStorage, so each tab has its own login.

   request(method, path, body) resolves to { status, data } like the HTTP API. */
(function (root) {
  const STATE_KEY = 'occuaid.state';
  const SESSION_KEY = 'occuaid.session';
  // Version 3 starts blank (no sample patients, no maintenance rooms). Older local data is discarded once on first load.
  const DATA_VERSION = 3;

  const ROLE_ADMITTING = 'admitting_staff';
  const ROLE_NURSE = 'supervisor_nurse';
  const ROLE_ADMIN = 'hospital_admin';
  const ALL_ROLES = [ROLE_ADMITTING, ROLE_NURSE, ROLE_ADMIN];
  const SESSION_SECONDS = 8 * 3600;
  const LOGIN_MAX_FAILURES = 5;
  const LOGIN_LOCK_SECONDS = 30;
  const LOGIN_WINDOW_SECONDS = 900;
  // A stable patient aged 18 or younger uses only the sex-matched Pediatric Ward (or Private/Semi-Private); 19 and older never use a pediatric ward.
  const KID_MAX_AGE = 18;

  class HttpError extends Error {
    constructor(status, message, payload = {}) {
      super(message);
      this.status = status;
      this.payload = payload;
    }
  }

  // ------------------------------------------------------------------ time

  // Replaceable clock (milliseconds) so tests can move past the sign-in lock without waiting.
  let clock = () => Date.now();

  // Set only while the demo dataset is built, so the real rule functions stamp seeded rows in the past.
  let seedClock = null;

  const manilaFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  /** 'YYYY-MM-DD HH:MM:SS' in Asia/Manila. */
  function nowManila(ms = (seedClock || Date.now)()) {
    const p = {};
    for (const part of manilaFmt.formatToParts(new Date(ms))) p[part.type] = part.value;
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
  }
  const todayManila = () => nowManila(Date.now()).slice(0, 10);

  function ageOf(birthDate) {
    const [by, bm, bd] = birthDate.split('-').map(Number);
    const [ty, tm, td] = todayManila().split('-').map(Number);
    let age = ty - by;
    if (tm < bm || (tm === bm && td < bd)) age--;
    return Math.max(age, 0);
  }

  // ------------------------------------------------------------------ crypto

  function hex(buf) {
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function sha256(text) {
    const subtle = (root.crypto || {}).subtle;
    if (!subtle) throw new Error('Web Crypto is not available in this browser.');
    return hex(await subtle.digest('SHA-256', new TextEncoder().encode(text)));
  }
  function randomSalt() {
    const a = new Uint8Array(16);
    root.crypto.getRandomValues(a);
    return hex(a);
  }
  const hashPassword = (salt, password) => sha256(`${salt}:${password}`);

  // ------------------------------------------------------------------ seed and persistence

  const AMEN_ICU = 'Medical equipment and essential facilities';
  const AMEN_PRIV = 'Television, couch, private comfort room';
  const AMEN_WARD = 'Chairs, common comfort room';
  const AMEN_SEMI = 'Couch, common comfort room';
  // name, category, ward_kind, beds, amenities, isolation, prefix, first number, count
  const ROOM_TYPE_SEED = [
    ['ICU Single', 'ICU', null, 1, AMEN_ICU, 0, 'ICU-S', 1, 3],
    ['ICU Three-Bed', 'ICU', null, 3, AMEN_ICU, 0, 'ICU-T', 1, 3],
    ['Isolation', 'ISOLATION', null, 1, AMEN_PRIV, 1, 'ISO-', 1, 2],
    ['Private', 'PRIVATE', null, 1, AMEN_PRIV, 0, 'PVT-', 101, 10],
    ['Male Ward', 'WARD', 'MALE', 4, AMEN_WARD, 0, 'MW-', 1, 2],
    ['Female Ward', 'WARD', 'FEMALE', 4, AMEN_WARD, 0, 'FW-', 1, 2],
    ['Female Pediatric Ward', 'WARD', 'GIRL_KID', 4, AMEN_WARD, 0, 'GW-', 1, 2],
    ['Male Pediatric Ward', 'WARD', 'BOY_KID', 4, AMEN_WARD, 0, 'BW-', 1, 2],
    ['Semi-Private', 'SEMI_PRIVATE', null, 2, AMEN_SEMI, 0, 'SP-', 1, 6],
  ];

  async function seedState() {
    const now = nowManila();
    const s = {
      version: DATA_VERSION,
      seq: { user: 0, room_type: 0, room: 0, bed: 0, patient: 0, admission: 0, placement: 0 },
      users: [], room_types: [], rooms: [], beds: [], patients: [], admissions: [], placements: [], login_attempts: [], audit_log: [],
    };
    const accounts = [
      ['admitting', 'admitting@occuaid.local', 'Admitting Staff', ROLE_ADMITTING, 'Admitting2025!'],
      ['supervisor', 'supervisor@occuaid.local', 'Supervisor Nurse', ROLE_NURSE, 'Supervisor2025!'],
      ['admin', 'admin@occuaid.local', 'Administrative Officer', ROLE_ADMIN, 'Admin2025!'],
    ];
    for (const [username, email, full_name, role, password] of accounts) {
      const salt = randomSalt();
      s.users.push({
        id: ++s.seq.user, username, email, full_name, role, salt,
        password_hash: await hashPassword(salt, password), is_active: 1, created_at: now,
      });
    }
    for (const [name, category, ward_kind, beds, amen, iso, prefix, first, count] of ROOM_TYPE_SEED) {
      const t = { id: ++s.seq.room_type, name, category, ward_kind, default_beds: beds, default_amenities: amen, is_isolation_unit: iso };
      s.room_types.push(t);
      for (let i = 0; i < count; i++) addRoom(s, prefix + (first + i), t.id, beds, amen, now).seed_key = prefix + (first + i);
    }
    return s;
  }

  function addRoom(s, number, typeId, beds, amenities, now) {
    const room = {
      id: ++s.seq.room, room_number: number, room_type_id: typeId, bed_capacity: beds,
      amenities, is_maintenance: 0, is_active: 1, created_at: now,
    };
    s.rooms.push(room);
    for (let b = 1; b <= beds; b++) s.beds.push({ id: ++s.seq.bed, room_id: room.id, bed_number: b });
    return room;
  }


  // ------------------------------------------------------------------ demo dataset

  /**
   * name, sex, age in years, contact, flags, then the story as [days ago, hours, action, room, bed?] steps.
   * Actions: register, assign, move, discharge. register with 'again' is a readmission.
   * Every step goes through the real rule functions, so a seeded placement can never break a rule.
   */
  const DEMO_PATIENTS = [
    // Active (10)
    ['Ramon', 'Dela Cruz', 'M', 66, 40, '09171230001', { critical: 1 }, [[4, 3, 'register'], [4, 2, 'assign', 'ICU-T2', 1]]],
    ['Lourdes', 'Santos', 'F', 75, 200, '09171230002', { critical: 1 }, [[5, 5, 'register'], [5, 4, 'assign', 'ICU-T1', 1]]],
    ['Eduardo', 'Bautista', 'M', 53, 120, '09171230003', { critical: 1 }, [[2, 6, 'register'], [2, 5, 'assign', 'ICU-T1', 2]]],
    ['Marites', 'Villanueva', 'F', 34, 75, '09171230004', { contagious: 1 }, [[3, 8, 'register'], [3, 7, 'assign', 'ISO-1', 1]]],
    ['Jose', 'Mendoza', 'M', 40, 15, '09171230005', {}, [[3, 9, 'register'], [3, 8, 'assign', 'PVT-101', 1], [1, 6, 'move', 'MW-1', 1]]],
    ['Carlo', 'Aquino', 'M', 28, 160, '09171230006', {}, [[2, 4, 'register'], [2, 3, 'assign', 'MW-1', 2]]],
    ['Angelica', 'Reyes', 'F', 45, 90, '09171230007', {}, [[1, 9, 'register'], [1, 8, 'assign', 'FW-1', 1]]],
    ['Mika', 'Dizon', 'F', 8, 30, '09171230008', {}, [[2, 10, 'register'], [2, 9, 'assign', 'GW-1', 1]]],
    ['Paolo', 'Garcia', 'M', 59, 250, '09171230009', {}, [[6, 2, 'register'], [6, 1, 'assign', 'PVT-102', 1]]],
    ['Teresita', 'Cruz', 'F', 87, 20, '09171230010', {}, [[4, 6, 'register'], [4, 5, 'assign', 'SP-1', 1]]],
    // Awaiting placement (4); Nestor is a readmission, his first stay is below
    ['Nestor', 'Pascual', 'M', 50, 60, '09171230011', {}, [
      [6, 2, 'register'], [6, 1, 'assign', 'PVT-103', 1], [5, 4, 'move', 'SP-3', 1], [3, 5, 'discharge'],
      [0, 5, 'register', 'again'],
    ]],
    ['Rosario', 'Navarro', 'F', 24, 140, '09171230012', {}, [[0, 3, 'register']]],
    ['Joshua', 'Lim', 'M', 10, 100, '09171230013', {}, [[1, 2, 'register']]],
    ['Gloria', 'Ramos', 'F', 63, 10, '09171230014', { critical: 1 }, [[0, 1, 'register']]],
    // Discharged history (5)
    ['Felicidad', 'Ocampo', 'F', 71, 180, '09171230015', {}, [[6, 6, 'register'], [6, 5, 'assign', 'FW-2', 1], [2, 4, 'discharge']]],
    ['Antonio', 'Salazar', 'M', 37, 50, '09171230016', { contagious: 1, critical: 1 }, [[5, 9, 'register'], [5, 8, 'assign', 'ICU-S2', 1], [1, 11, 'discharge']]],
    ['Rhea', 'Castillo', 'F', 58, 220, '09171230017', { critical: 1 }, [[6, 10, 'register'], [6, 9, 'assign', 'ICU-T3', 1], [4, 6, 'discharge']]],
    ['Miguel', 'Fernandez', 'M', 31, 110, '09171230018', {}, [[5, 3, 'register'], [5, 2, 'assign', 'PVT-104', 1], [4, 3, 'move', 'MW-2', 1], [3, 2, 'discharge']]],
    ['Liza', 'Soriano', 'F', 17, 45, '09171230019', {}, [[4, 8, 'register'], [4, 7, 'assign', 'GW-2', 1], [2, 9, 'discharge']]],
  ];

  /** Birth date that gives exactly `years` of age today, `extraDays` after the last birthday (stays stable as years pass). */
  function demoBirth(years, extraDays) {
    const [y, m, d] = todayManila().split('-').map(Number);
    const dt = new Date(Date.UTC(y - years, m - 1, d - extraDays));
    return dt.toISOString().slice(0, 10);
  }

  /** The seeded room when it can take the seeded stay: present, active and not under maintenance. Otherwise null. */
  function demoRoom(s, key) {
    const room = s.rooms.find((r) => r.seed_key === key);
    return room && room.is_active === 1 && room.is_maintenance !== 1 ? room : null;
  }

  /** True when every room and bed a sample story uses can take a placement right now. */
  function demoStoryPossible(s, steps) {
    return steps.every(([, , action, roomKey, bed]) => {
      if (action !== 'assign' && action !== 'move') return true;
      const room = demoRoom(s, roomKey);
      return !!room && s.beds.some((b) => b.room_id === room.id && b.bed_number === bed);
    });
  }

  /**
   * Add the sample population to an empty hospital through the real rule functions with the clock set
   * in the past. Rooms, maintenance flags, users and the audit log are not touched. A story that needs
   * a room an administrator removed or put under maintenance is skipped whole, so no placement can
   * break a rule. Returns the number of skipped stories.
   */
  function seedDemoData(s) {
    const admitting = s.users.find((u) => u.role === ROLE_ADMITTING);
    const nurse = s.users.find((u) => u.role === ROLE_NURSE);
    const base = Date.now();
    let skipped = 0;
    try {
      for (const [first, last, sex, age, extraDays, contact, flags, steps] of DEMO_PATIENTS) {
        if (!demoStoryPossible(s, steps)) {
          skipped++;
          continue;
        }
        const body = {
          first_name: first, last_name: last, sex, birth_date: demoBirth(age, extraDays), contact_number: contact,
          is_stable: !flags.contagious && !flags.critical, is_contagious: !!flags.contagious, is_critical: !!flags.critical,
        };
        let admissionId = null;
        let patientId = null;
        for (const [days, hours, action, roomKey, bed] of steps) {
          seedClock = () => base - ((days * 24 + hours) * 3600 - 17 * 60) * 1000;
          if (action === 'register') {
            const res = patientsRegister(s, admitting, roomKey === 'again' ? { ...body, resolution: 'existing', existing_patient_id: patientId } : body);
            admissionId = res.admission_id;
            patientId = res.patient_id;
          } else if (action === 'discharge') {
            admissionsDischarge(s, admissionId);
          } else {
            const room = demoRoom(s, roomKey);
            const target = {
              room_id: room.id, bed_id: s.beds.find((b) => b.room_id === room.id && b.bed_number === bed).id,
              is_stable: body.is_stable, is_contagious: body.is_contagious, is_critical: body.is_critical,
            };
            (action === 'assign' ? admissionsAssign : admissionsMove)(s, nurse, admissionId, target);
          }
        }
      }
    } finally {
      seedClock = null;
    }
    return skipped;
  }

  const storage = (name) => root[name];
  let initPromise = null;

  function readState() {
    const raw = storage('localStorage').getItem(STATE_KEY);
    if (!raw) return null;
    try {
      const s = JSON.parse(raw);
      return s && s.version === DATA_VERSION ? s : null;
    } catch (e) {
      return null;
    }
  }
  function writeState(s) {
    try {
      storage('localStorage').setItem(STATE_KEY, JSON.stringify(s));
    } catch (e) {
      // Quota exceeded, storage disabled or private mode: say so instead of a generic server error.
      throw new HttpError(507, 'Changes could not be saved: browser storage is full or unavailable. Free up space or leave private browsing, then try again.');
    }
  }

  /** Create the seed on first use, or replace data written by an older version. */
  /** In-place migration of stored data from an earlier build. No DATA_VERSION bump, nothing is removed. */
  function migrateState() {
    const s = readState();
    if (!s) return;
    let changed = false;
    if (!Array.isArray(s.audit_log)) {
      s.audit_log = [];
      changed = true;
    }
    for (const u of s.users) {
      if (u.role === ROLE_ADMIN && u.full_name === 'Hospital Administrator') {
        u.full_name = 'Administrative Officer';
        changed = true;
      }
    }
    // Pediatric ward rename: only the name changes (ids, ward_kind keys, room numbers, beds and placements stay).
    for (const [oldName, newName, kind] of [['Girl Kid Ward', 'Female Pediatric Ward', 'GIRL_KID'], ['Boy Kid Ward', 'Male Pediatric Ward', 'BOY_KID']]) {
      const t = s.room_types.find((x) => x.name === oldName && x.ward_kind === kind);
      if (t && !s.room_types.some((x) => x.name === newName)) {
        t.name = newName;
        changed = true;
      }
    }
    if (changed) writeState(s);
  }

  function ensureSeeded() {
    if (readState()) {
      migrateState();
      return Promise.resolve();
    }
    if (!initPromise) {
      initPromise = seedState().then((s) => {
        if (!readState()) writeState(s);
      }).finally(() => { initPromise = null; });
    }
    return initPromise;
  }

  // ------------------------------------------------------------------ validation

  function vName(value, label, errors, field) {
    const s = typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
    if (s === '') errors[field] = `${label} is required.`;
    else if ([...s].length > 60) errors[field] = `${label} must be 60 characters or fewer.`;
    else if (!/^[\p{L}\p{M}][\p{L}\p{M}' \u2019.\-]*$/u.test(s)) errors[field] = `${label} may contain letters, spaces, periods, hyphens and apostrophes only.`;
    return s;
  }

  function vContact(value) {
    if (typeof value !== 'string' && !Number.isInteger(value)) return null;
    const s = String(value).trim().replace(/[\s\-().]/g, '');
    if (s === '' || !/^\+?\d+$/.test(s)) return null;
    let m = /^09(\d{9})$/.exec(s);
    if (m) return '09' + m[1];
    m = /^\+?639(\d{9})$/.exec(s);
    if (m) return '09' + m[1];
    return null;
  }

  function vBirthDate(value, errors) {
    const s = typeof value === 'string' ? value.trim() : '';
    if (s === '') {
      errors.birth_date = 'Birth date is required.';
      return '';
    }
    let ok = /^\d{4}-\d{2}-\d{2}$/.test(s);
    if (ok) {
      const [y, m, d] = s.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      ok = dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
    }
    if (!ok) errors.birth_date = 'Enter a valid birth date (YYYY-MM-DD).';
    else if (s > todayManila()) errors.birth_date = 'Birth date cannot be in the future.';
    else if (s < '1900-01-01') errors.birth_date = 'Birth date cannot be before 1900.';
    return s;
  }

  function vFlag(body, key, errors) {
    if (!(key in body) || body[key] === null) return 0;
    const v = body[key];
    if (v === true || v === 1 || v === '1' || v === 'true') return 1;
    if (v === false || v === 0 || v === '0' || v === 'false' || v === '') return 0;
    errors[key] = 'Must be true or false.';
    return 0;
  }

  function validateRegistration(body) {
    const errors = {};
    const clean = {
      first_name: vName(body.first_name, 'First name', errors, 'first_name'),
      last_name: vName(body.last_name, 'Last name', errors, 'last_name'),
      birth_date: vBirthDate(body.birth_date, errors),
    };
    const sexNorm = typeof body.sex === 'string' ? body.sex.trim().toLowerCase() : '';
    if (sexNorm === 'male' || sexNorm === 'm') clean.sex = 'M';
    else if (sexNorm === 'female' || sexNorm === 'f') clean.sex = 'F';
    else {
      clean.sex = '';
      errors.sex = 'Select Male or Female.';
    }
    const raw = body.contact_number;
    if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      clean.contact_number = '';
      errors.contact_number = 'Contact number is required.';
    } else {
      const contact = vContact(raw);
      clean.contact_number = contact || '';
      if (contact === null) errors.contact_number = 'Enter a valid mobile number, for example 09171234567. Digits only.';
    }
    [clean.is_contagious, clean.is_critical] = vCondition(body, errors);
    return [clean, errors];
  }

  /**
   * Validate the three-state condition: Stable, Contagious/Infectious, Critical. Stable excludes the other two,
   * both flags may be combined, and at least one must be chosen. Mirrors v_condition in php/validation.php.
   * Returns [contagious, critical]; records a 'condition' error otherwise.
   */
  function vCondition(body, errors) {
    const stable = vFlag(body, 'is_stable', errors);
    const contagious = vFlag(body, 'is_contagious', errors);
    const critical = vFlag(body, 'is_critical', errors);
    if (errors.is_stable || errors.is_contagious || errors.is_critical) return [contagious, critical];
    if (stable && (contagious || critical)) errors.condition = 'Stable cannot be combined with Contagious/Infectious or Critical.';
    else if (!stable && !contagious && !critical) errors.condition = "Select the patient's condition: Stable, Contagious/Infectious or Critical.";
    return [contagious, critical];
  }

  /** Label of a condition for history. Null when unknown (rows from before conditions were recorded). */
  function conditionLabel(contagious, critical) {
    if (contagious === null || contagious === undefined || critical === null || critical === undefined) return null;
    if (contagious === 1 && critical === 1) return 'Contagious/Infectious and Critical';
    if (contagious === 1) return 'Contagious/Infectious';
    if (critical === 1) return 'Critical';
    return 'Stable';
  }

  function vPositiveInt(value) {
    if (Number.isInteger(value)) return value > 0 ? value : null;
    if (typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value)) return Number(value);
    return null;
  }

  function vAmenities(value, errors, field = 'amenities') {
    const s = typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
    if (typeof value !== 'string') errors[field] = 'Amenities must be text.';
    else if ([...s].length > 255) errors[field] = 'Amenities must be 255 characters or fewer.';
    return s;
  }

  const routeId = (m, i = 1) => {
    const id = vPositiveInt(m[i]);
    if (!id) throw new HttpError(400, 'Invalid id.');
    return id;
  };
  const invalid = (errors) => new HttpError(422, 'Please correct the highlighted fields.', { errors });

  // ------------------------------------------------------------------ patients and rooms (reads)

  const sexLabel = (p) => (p.sex === 'F' ? 'Female' : 'Male');

  function patientPublic(p) {
    return {
      id: p.id, patient_code: patientCode(p.id), first_name: p.first_name, last_name: p.last_name, birth_date: p.birth_date,
      age: ageOf(p.birth_date), sex: sexLabel(p), contact_number: p.contact_number,
      is_contagious: p.is_contagious === 1, is_critical: p.is_critical === 1,
    };
  }

  function roomsStatus(capacity, occupied, maintenance) {
    if (maintenance) return 'Under Maintenance';
    if (occupied >= capacity) return 'Full';
    if (occupied > 0) return 'Near Full';
    return 'Available';
  }

  const activePlacements = (s) => s.placements.filter((pl) => pl.status === 'ACTIVE');
  const byId = (list, id) => list.find((x) => x.id === id);

  /** Active rooms with beds. With withOccupants each bed carries its patient (nurse only). */
  function roomsLoad(s, withOccupants, onlyId = null) {
    const active = activePlacements(s);
    const out = [];
    for (const r of s.rooms) {
      if (r.is_active !== 1 || (onlyId && r.id !== onlyId)) continue;
      const rt = byId(s.room_types, r.room_type_id);
      const occ = active.filter((pl) => pl.room_id === r.id).map((pl) => {
        const adm = byId(s.admissions, pl.admission_id);
        return { pl, patient: byId(s.patients, adm.patient_id) };
      });
      const beds = s.beds.filter((b) => b.room_id === r.id).sort((a, b) => a.bed_number - b.bed_number).map((b) => {
        const o = occ.find((x) => x.pl.bed_id === b.id);
        const bed = { id: b.id, bed_number: b.bed_number, occupied: !!o };
        if (withOccupants && o) {
          bed.occupant = {
            admission_id: o.pl.admission_id, patient_id: o.patient.id,
            name: `${o.patient.first_name} ${o.patient.last_name}`, sex: sexLabel(o.patient),
            age: ageOf(o.patient.birth_date), is_contagious: o.patient.is_contagious === 1, is_critical: o.patient.is_critical === 1,
          };
        }
        return bed;
      });
      const maintenance = r.is_maintenance === 1;
      const occupied = beds.filter((b) => b.occupied).length;
      out.push({
        id: r.id, room_number: r.room_number, room_type_id: r.room_type_id, type_name: rt.name, category: rt.category,
        ward_kind: rt.ward_kind, is_isolation_unit: rt.is_isolation_unit === 1, type_default_beds: rt.default_beds, bed_capacity: beds.length,
        amenities: r.amenities, is_maintenance: maintenance, occupied,
        free: maintenance ? 0 : beds.length - occupied, status: roomsStatus(beds.length, occupied, maintenance),
        beds, _occupants: occ.map((x) => x.patient),
      });
    }
    return out.sort(compareRooms);
  }
  const roomsStrip = (room) => {
    const { _occupants, ...rest } = room;
    return rest;
  };

  function roomsList(s, withOccupants, query) {
    const type = (query.get('type') || '').trim();
    const status = (query.get('status') || '').trim();
    const ci = (a, b) => a.toLowerCase() === b.toLowerCase();
    return roomsLoad(s, withOccupants).filter((r) => {
      if (type !== '' && type !== String(r.room_type_id) && !ci(type, r.type_name) && !ci(type, r.category)) return false;
      return status === '' || ci(status, r.status);
    }).map(roomsStrip);
  }

  function roomsSummary(s) {
    const rooms = roomsLoad(s, false);
    const out = { total_rooms: rooms.length, total_beds: 0, occupied_beds: 0, available_beds: 0, maintenance_rooms: 0 };
    for (const r of rooms) {
      out.total_beds += r.bed_capacity;
      out.occupied_beds += r.occupied;
      // Under Maintenance counts rooms, not beds. Toggling never changes bed capacity or bed rows.
      if (r.is_maintenance) out.maintenance_rooms++;
      else out.available_beds += r.free;
    }
    out.awaiting_placement = s.admissions.filter((a) => a.status === 'AWAITING_PLACEMENT').length;
    return out;
  }

  function roomTypesList(s) {
    return s.room_types.map((t) => ({
      id: t.id, name: t.name, category: t.category, ward_kind: t.ward_kind, default_beds: t.default_beds,
      default_amenities: t.default_amenities, is_isolation_unit: t.is_isolation_unit === 1,
    }));
  }

  // ------------------------------------------------------------------ placement rules

  const WARD_NAMES = { MALE: 'Male Ward', FEMALE: 'Female Ward', GIRL_KID: 'Female Pediatric Ward', BOY_KID: 'Male Pediatric Ward' };

  /**
   * ICU kind from the room type configuration, never from the room's own bed count: category ICU with
   * default_beds 1 is the single-bed ICU, 3 the three-bed ICU. Null for anything else.
   */
  function icuKind(room) {
    if (room.category !== 'ICU') return null;
    return room.type_default_beds === 1 ? 'SINGLE' : (room.type_default_beds === 3 ? 'THREE' : null);
  }

  /**
   * Hard blocks: reasons this patient may never be placed in room. Empty means permitted. Mirrors alloc_blocks.
   *   Stable (neither flag): Private, Semi-Private, and the sex-matched ward: the sex-matched Pediatric Ward up to age 18,
   *   the adult ward of that sex from age 19. The rule keys on room_types.ward_kind, never on display names.
   *   Critical only: ICU three-bed and Private. Contagious only: Isolation and Private. Both: ICU single-bed and Private.
   * Wards must always match the patient's sex.
   */
  function allocBlocks(patient, room) {
    const cat = room.category;
    const contagious = patient.is_contagious === 1;
    const critical = patient.is_critical === 1;
    const label = `${room.room_number} (${room.type_name})`;
    const b = [];
    let ok;
    let need;
    let what;
    if (contagious && critical) {
      ok = cat === 'PRIVATE' || icuKind(room) === 'SINGLE';
      need = 'ICU single-bed or Private rooms only';
      what = 'contagious and critical';
    } else if (critical) {
      ok = cat === 'PRIVATE' || icuKind(room) === 'THREE';
      need = 'ICU three-bed or Private rooms only';
      what = 'critical';
    } else if (contagious) {
      ok = cat === 'PRIVATE' || cat === 'ISOLATION';
      need = 'Isolation or Private rooms only';
      what = 'contagious';
    } else {
      ok = ['PRIVATE', 'SEMI_PRIVATE', 'WARD'].includes(cat);
      need = 'Private, Semi-Private or ward rooms only';
      what = 'stable';
    }
    if (!ok) b.push(`This patient is ${what} (${need}), so ${label} is not permitted.`);
    if (cat === 'WARD' && room.ward_kind !== null) {
      const wardSex = ['FEMALE', 'GIRL_KID'].includes(room.ward_kind) ? 'F' : 'M';
      if (wardSex !== patient.sex) {
        b.push(`${label} is a ${WARD_NAMES[room.ward_kind].toLowerCase()} and this patient is ${patient.sex === 'F' ? 'female' : 'male'}. Wards must match the patient's sex.`);
      } else {
        const age = ageOf(patient.birth_date);
        const pediatricWard = ['GIRL_KID', 'BOY_KID'].includes(room.ward_kind);
        if (pediatricWard && age > KID_MAX_AGE) {
          b.push(`${label} is a pediatric ward for patients aged ${KID_MAX_AGE} and under, and this patient is ${age}.`);
        } else if (!pediatricWard && !contagious && !critical && age <= KID_MAX_AGE) {
          const own = patient.sex === 'F' ? WARD_NAMES.GIRL_KID : WARD_NAMES.BOY_KID;
          b.push(`${label} is an adult ward. Patients aged ${KID_MAX_AGE} and under use the ${own}, Private or Semi-Private rooms, and this patient is ${age}.`);
        }
      }
    }
    return b;
  }

  /** Warnings (judgment calls) for a room that is not blocked, sorted by code. */
  function allocWarnings(patient, room, occupants) {
    const w = {};
    if (patient.is_contagious === 1) {
      if (occupants.some((o) => o.is_contagious !== 1)) {
        w.CONTAGIOUS_WITH_NON_CONTAGIOUS = `Room ${room.room_number} already has a non-contagious patient.`;
      }
    } else if (occupants.some((o) => o.is_contagious === 1)) {
      w.NON_CONTAGIOUS_WITH_CONTAGIOUS = `Room ${room.room_number} holds a contagious patient.`;
    }
    return Object.keys(w).sort().map((code) => ({ code, message: w[code] }));
  }

  function requirePermitted(patient, room) {
    const blocks = allocBlocks(patient, room);
    if (blocks.length) throw new HttpError(409, blocks.join(' '), { code: 'placement_blocked', blocked: true, reasons: blocks });
  }

  function requireConfirmation(warnings, body) {
    if (!warnings.length) return;
    const codes = warnings.map((x) => x.code);
    if (body.confirm_warnings === true && Array.isArray(body.warning_codes)) {
      const given = [...new Set(body.warning_codes.filter((c) => typeof c === 'string'))].sort();
      if (given.length === codes.length && given.every((c, i) => c === codes[i])) return;
    }
    throw new HttpError(409, 'confirmation_required', {
      message: 'Review the warnings and confirm to continue.', requires_confirmation: true, warnings,
    });
  }

  /** Room type name A to Z, then natural room number (ICU-2 before ICU-10), then id. */
  const roomCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  const compareRooms = (a, b) => roomCollator.compare(a.type_name, b.type_name) || roomCollator.compare(a.room_number, b.room_number) || a.id - b.id;
  const ROOM_DUPLICATE_MESSAGE = 'This room number already exists. Please enter a unique room number.';
  const roomKey = (n) => n.trim().toLowerCase();

  /** Validate the target room and bed. Hard blocks throw 409/404. Returns [room, bed, occupants]. */
  function lockTarget(s, roomId, bedId, exceptAdmission) {
    const raw = byId(s.rooms, roomId);
    if (!raw) throw new HttpError(404, 'Room not found.');
    if (raw.is_active !== 1) throw new HttpError(409, `Room ${raw.room_number} has been removed and cannot accept patients.`);
    if (raw.is_maintenance === 1) {
      throw new HttpError(409, `Room ${raw.room_number} is under maintenance and cannot accept patients. Choose another room.`);
    }
    const type = byId(s.room_types, raw.room_type_id);
    const room = { ...raw, type_name: type.name, category: type.category, ward_kind: type.ward_kind, type_default_beds: type.default_beds };
    const bed = byId(s.beds, bedId);
    if (!bed) throw new HttpError(404, 'Bed not found.');
    if (bed.room_id !== roomId) throw new HttpError(409, `That bed is not in room ${room.room_number}. Select a bed from the selected room.`);
    if (activePlacements(s).some((pl) => pl.bed_id === bedId)) {
      throw new HttpError(409, `Bed ${bed.bed_number} in room ${room.room_number} is already occupied. Choose another bed.`);
    }
    const occupants = activePlacements(s)
      .filter((pl) => pl.room_id === roomId && pl.admission_id !== exceptAdmission)
      .map((pl) => byId(s.patients, byId(s.admissions, pl.admission_id).patient_id));
    return [room, bed, occupants];
  }

  function roomsEligible(s, query) {
    const admissionId = vPositiveInt(query.get('admission_id'));
    const patientId = vPositiveInt(query.get('patient_id'));
    let patient = null;
    if (admissionId) {
      const a = byId(s.admissions, admissionId);
      patient = a ? byId(s.patients, a.patient_id) : null;
    } else if (patientId) {
      const open = s.admissions.some((a) => a.patient_id === patientId && a.status !== 'DISCHARGED');
      patient = open ? byId(s.patients, patientId) : null;
    } else {
      throw new HttpError(422, 'Validation failed.', { errors: { patient_id: 'patient_id or admission_id is required.' } });
    }
    if (!patient) throw new HttpError(404, 'Patient has no open admission.');
    // A move reassessment sends the candidate condition. Validated like registration; it replaces the saved flags for this request only.
    if (query.has('is_stable') || query.has('is_contagious') || query.has('is_critical')) {
      const errors = {};
      const cand = {};
      for (const k of ['is_stable', 'is_contagious', 'is_critical']) if (query.has(k)) cand[k] = query.get(k);
      const [c, k] = vCondition(cand, errors);
      if (Object.keys(errors).length) throw invalid(errors);
      patient = { ...patient, is_contagious: c, is_critical: k };
    }
    const out = [];
    for (const room of roomsLoad(s, false)) {
      if (room.is_maintenance || room.free < 1) continue;
      if (allocBlocks(patient, room).length) continue;
      const warnings = allocWarnings(patient, room, room._occupants);
      out.push({ ...roomsStrip(room), warnings, recommended: warnings.length === 0 });
    }
    out.sort((a, b) => (a.recommended === b.recommended ? compareRooms(a, b) : a.recommended ? -1 : 1));
    return out;
  }

  // ------------------------------------------------------------------ patients and admissions

  function admissionRow(s, a) {
    const p = byId(s.patients, a.patient_id);
    const pls = s.placements.filter((pl) => pl.admission_id === a.id);
    const act = pls.find((pl) => pl.status === 'ACTIVE');
    const room = act ? byId(s.rooms, act.room_id) : null;
    const bed = act ? byId(s.beds, act.bed_id) : null;
    const type = room ? byId(s.room_types, room.room_type_id) : null;
    const lastPlaced = pls.reduce((m, pl) => (pl.placed_at > m ? pl.placed_at : m), '');
    const lastEnded = pls.reduce((m, pl) => ((pl.ended_at || '') > m ? pl.ended_at : m), '');
    const last = [a.admitted_at, a.discharged_at || '', lastPlaced, lastEnded].reduce((m, x) => (x > m ? x : m), '');
    return {
      id: a.id, status: a.status, admitted_at: a.admitted_at, discharged_at: a.discharged_at,
      admissions_count: s.admissions.filter((x) => x.patient_id === p.id).length,
      patient: patientPublic(p),
      room_id: act ? act.room_id : null, bed_id: act ? act.bed_id : null,
      room_number: room ? room.room_number : null, bed_number: bed ? bed.bed_number : null,
      room_type: type ? type.name : null, placed_at: act ? act.placed_at : null,
      moved_count: pls.filter((pl) => pl.status === 'MOVED').length, last_activity: last,
    };
  }
  const newestFirst = (a, b) => (a.last_activity === b.last_activity ? b.id - a.id : a.last_activity < b.last_activity ? 1 : -1);

  function admissionsList(s, query) {
    const status = (query.get('status') || '').trim().toUpperCase();
    if (status !== '' && !['AWAITING_PLACEMENT', 'ADMITTED', 'DISCHARGED'].includes(status)) {
      throw new HttpError(422, 'Unknown status filter.', { errors: { status: 'Use AWAITING_PLACEMENT, ADMITTED or DISCHARGED.' } });
    }
    return s.admissions.filter((a) => status === '' || a.status === status).map((a) => admissionRow(s, a)).sort(newestFirst);
  }

  function patientsList(s, query) {
    const rows = [];
    for (const p of s.patients) {
      const latest = s.admissions.filter((a) => a.patient_id === p.id).reduce((m, a) => (!m || a.id > m.id ? a : m), null);
      if (!latest) continue;
      const adm = admissionRow(s, latest);
      rows.push({
        ...adm.patient, admissions_count: adm.admissions_count, status: adm.status, admission_id: adm.id,
        admitted_at: adm.admitted_at, discharged_at: adm.discharged_at, room_number: adm.room_number,
        bed_number: adm.bed_number, last_activity: adm.last_activity,
      });
    }
    const needle = (query.get('q') || '').trim().toLowerCase();
    const status = (query.get('status') || '').trim().toUpperCase();
    return rows.filter((p) => {
      if (status !== '' && p.status !== status) return false;
      if (needle === '') return true;
      return `${p.first_name} ${p.last_name} ${p.contact_number}`.toLowerCase().includes(needle);
    }).sort(newestFirst);
  }

  /** Display Patient ID: the numeric id, zero-padded to six digits ("P-000123"). */
  const patientCode = (id) => `P-${String(id).padStart(6, '0')}`;
  const DUPLICATE_WARNING = 'A patient with the same name and date of birth already exists. Please verify whether this is an existing patient or a different individual.';

  function patientsRegister(s, user, body) {
    const [c, errors] = validateRegistration(body);
    const resolution = body.resolution === undefined ? null : body.resolution;
    let existingId = null;
    if (resolution !== null && resolution !== 'existing' && resolution !== 'new') {
      errors.resolution = 'Resolution must be "existing" or "new".';
    } else if (resolution === 'existing') {
      existingId = vPositiveInt(body.existing_patient_id);
      if (!existingId) errors.existing_patient_id = 'Select the existing patient.';
    } else if (resolution === 'new' && body.existing_patient_id !== undefined && body.existing_patient_id !== null && body.existing_patient_id !== '') {
      // A new patient never carries an existing patient id: reject the contradiction instead of guessing.
      errors.existing_patient_id = 'Registering as a new patient cannot include an existing patient ID.';
    }
    if (Object.keys(errors).length) throw invalid(errors);
    const now = nowManila();
    // Same first name, last name and birth date (trimmed, case-insensitive). The contact number is ignored.
    const first = c.first_name.trim().toLowerCase();
    const last = c.last_name.trim().toLowerCase();
    const matches = s.patients.filter((p) => p.birth_date === c.birth_date
      && p.first_name.trim().toLowerCase() === first && p.last_name.trim().toLowerCase() === last);
    const hasOpen = (id) => s.admissions.some((a) => a.patient_id === id && a.status !== 'DISCHARGED');
    if (matches.length && resolution === null) {
      throw new HttpError(409, DUPLICATE_WARNING, {
        code: 'duplicate_patient', requires_resolution: true, warning: DUPLICATE_WARNING,
        matches: matches.map((m) => ({
          patient_id: patientCode(m.id), id: m.id, first_name: m.first_name, last_name: m.last_name,
          birth_date: m.birth_date, contact_number: m.contact_number, has_open_admission: hasOpen(m.id),
        })),
      });
    }
    let patient;
    let existing = false;
    if (resolution === 'existing') {
      // The id must be one of the matches for this exact name and birth date. Anything else is a forged request.
      const match = matches.find((m) => m.id === existingId);
      if (!match) throw new HttpError(422, 'The selected patient does not match this name and date of birth.', { errors: { existing_patient_id: 'Select one of the listed patients.' } });
      const open = s.admissions.find((a) => a.patient_id === match.id && a.status !== 'DISCHARGED');
      if (open) {
        throw new HttpError(409, 'duplicate_active', {
          code: 'duplicate_active',
          message: `${match.first_name} ${match.last_name} (${patientCode(match.id)}) already has an open admission. Discharge it before admitting this patient again.`,
          patient: patientPublic(match), admission_id: open.id,
        });
      }
      // Name and birth date never change. Contact, sex and the condition flags come from this form.
      match.contact_number = c.contact_number;
      match.sex = c.sex;
      match.is_contagious = c.is_contagious;
      match.is_critical = c.is_critical;
      patient = match;
      existing = true;
    } else {
      patient = {
        id: ++s.seq.patient, first_name: c.first_name, last_name: c.last_name, birth_date: c.birth_date, sex: c.sex,
        contact_number: c.contact_number, is_contagious: c.is_contagious, is_critical: c.is_critical, created_at: now,
      };
      s.patients.push(patient);
    }
    const adm = { id: ++s.seq.admission, patient_id: patient.id, admitted_at: now, status: 'AWAITING_PLACEMENT', discharged_at: null, created_by: user.id };
    s.admissions.push(adm);
    s.placements.push({
      id: ++s.seq.placement, admission_id: adm.id, bed_id: null, room_id: null, status: 'AWAITING_PLACEMENT',
      placed_at: now, ended_at: null, created_by: user.id,
    });
    return {
      patient: patientPublic(patient), patient_id: patient.id, patient_code: patientCode(patient.id), admission_id: adm.id, status: 'AWAITING_PLACEMENT',
      admitted_at: now, admissions_count: s.admissions.filter((a) => a.patient_id === patient.id).length, existing_patient: existing,
    };
  }

  function parseTarget(body) {
    const errors = {};
    const roomId = vPositiveInt(body.room_id);
    const bedId = vPositiveInt(body.bed_id);
    if (!roomId) errors.room_id = 'Select a room first.';
    if (!bedId) errors.bed_id = roomId ? 'Select a vacant bed in the room.' : 'Select a room before selecting a bed.';
    if (Object.keys(errors).length) throw invalid(errors);
    return [roomId, bedId];
  }

  function admissionLock(s, id) {
    const a = byId(s.admissions, id);
    if (!a) throw new HttpError(404, 'Admission not found.');
    return a;
  }

  function admissionsAssign(s, user, id, body) {
    const [roomId, bedId] = parseTarget(body);
    const adm = admissionLock(s, id);
    if (adm.status !== 'AWAITING_PLACEMENT') {
      throw new HttpError(409, 'Only admissions awaiting placement can be assigned. Use move for admitted patients.');
    }
    const patient = byId(s.patients, adm.patient_id);
    const [room, , occupants] = lockTarget(s, roomId, bedId, id);
    requirePermitted(patient, room);
    requireConfirmation(allocWarnings(patient, room, occupants), body);
    const pl = s.placements.find((x) => x.admission_id === id && x.status === 'AWAITING_PLACEMENT');
    if (!pl) throw new HttpError(409, 'Admission is no longer awaiting placement.');
    Object.assign(pl, {
      bed_id: bedId, room_id: roomId, status: 'ACTIVE', placed_at: nowManila(), created_by: user.id,
      is_contagious: patient.is_contagious, is_critical: patient.is_critical,
    });
    adm.status = 'ADMITTED';
    return admissionRow(s, adm);
  }

  function admissionsMove(s, user, id, body) {
    const [roomId, bedId] = parseTarget(body);
    // Reassessment: the move carries the patient's condition, validated like registration.
    const condErrors = {};
    const [contagious, critical] = vCondition(body, condErrors);
    if (Object.keys(condErrors).length) throw invalid(condErrors);
    const adm = admissionLock(s, id);
    if (adm.status !== 'ADMITTED') throw new HttpError(409, 'Only admitted patients can be moved.');
    const cur = s.placements.find((x) => x.admission_id === id && x.status === 'ACTIVE');
    if (!cur) throw new HttpError(409, 'Admission has no active placement.');
    if (cur.bed_id === bedId) throw new HttpError(409, 'The patient is already in that bed.');
    const saved = byId(s.patients, adm.patient_id);
    // Validate against the candidate condition, then save it. A rejected move changes nothing.
    const patient = { ...saved, is_contagious: contagious, is_critical: critical };
    const [room, , occupants] = lockTarget(s, roomId, bedId, id);
    requirePermitted(patient, room);
    requireConfirmation(allocWarnings(patient, room, occupants), body);
    const now = nowManila();
    saved.is_contagious = contagious;
    saved.is_critical = critical;
    cur.status = 'MOVED';
    cur.ended_at = now;
    s.placements.push({
      id: ++s.seq.placement, admission_id: id, bed_id: bedId, room_id: roomId, status: 'ACTIVE',
      placed_at: now, ended_at: null, created_by: user.id, is_contagious: contagious, is_critical: critical,
    });
    return admissionRow(s, adm);
  }

  function admissionsDischarge(s, id) {
    const adm = admissionLock(s, id);
    if (adm.status !== 'ADMITTED') throw new HttpError(409, 'Only admitted patients can be discharged.');
    const cur = s.placements.find((x) => x.admission_id === id && x.status === 'ACTIVE');
    if (!cur) throw new HttpError(409, 'Admission has no active placement.');
    const now = nowManila();
    cur.status = 'DISCHARGED';
    cur.ended_at = now;
    adm.status = 'DISCHARGED';
    adm.discharged_at = now;
    return admissionRow(s, adm);
  }

  function admissionPlacements(s, id) {
    if (!byId(s.admissions, id)) throw new HttpError(404, 'Admission not found.');
    return s.placements.filter((pl) => pl.admission_id === id).sort((a, b) => a.id - b.id).map((pl) => {
      const room = pl.room_id === null ? null : byId(s.rooms, pl.room_id);
      const bed = pl.bed_id === null ? null : byId(s.beds, pl.bed_id);
      const type = room ? byId(s.room_types, room.room_type_id) : null;
      return {
        id: pl.id, admission_id: pl.admission_id, status: pl.status, placed_at: pl.placed_at, ended_at: pl.ended_at,
        room_id: pl.room_id, room_number: room ? room.room_number : null, room_type: type ? type.name : null,
        bed_id: pl.bed_id, bed_number: bed ? bed.bed_number : null,
        is_contagious: pl.is_contagious === undefined || pl.is_contagious === null ? null : pl.is_contagious === 1,
        is_critical: pl.is_critical === undefined || pl.is_critical === null ? null : pl.is_critical === 1,
        condition: conditionLabel(pl.is_contagious, pl.is_critical),
      };
    });
  }

  /** Every admission episode of one patient, oldest first, with its placement trail. */
  function patientHistory(s, patientId) {
    const p = byId(s.patients, patientId);
    if (!p) throw new HttpError(404, 'Patient not found.');
    const adms = s.admissions.filter((a) => a.patient_id === patientId).sort((a, b) => a.id - b.id);
    return adms.map((a, i) => {
      const placed = admissionPlacements(s, a.id).filter((pl) => pl.room_id !== null);
      const cur = placed.length ? placed[placed.length - 1] : null;
      return {
        episode_number: i + 1, admission_id: a.id, patient_id: p.id, patient_name: `${p.first_name} ${p.last_name}`,
        admitted_at: a.admitted_at, status: a.status, discharged_at: a.discharged_at,
        room_type: cur ? cur.room_type : null, room_number: cur ? cur.room_number : null, bed_number: cur ? cur.bed_number : null,
        placed_at: cur ? cur.placed_at : null,
        is_contagious: cur ? cur.is_contagious : null, is_critical: cur ? cur.is_critical : null, condition: cur ? cur.condition : null,
        previous_placements: placed.slice(0, -1),
        move_count: placed.filter((pl) => pl.status === 'MOVED').length,
      };
    });
  }

  // ------------------------------------------------------------------ room administration

  const roomActiveOccupants = (s, roomId) => activePlacements(s).filter((pl) => pl.room_id === roomId).length;
  function roomById(s, id) {
    const rows = roomsLoad(s, false, id);
    if (!rows.length) throw new HttpError(404, 'Room not found.');
    return roomsStrip(rows[0]);
  }
  function roomLock(s, id) {
    const r = byId(s.rooms, id);
    if (!r) throw new HttpError(404, 'Room not found.');
    return r;
  }

  function cleanRoomNumber(body, errors) {
    const number = typeof body.room_number === 'string' ? body.room_number.replace(/\s+/g, ' ').trim() : '';
    if (number === '') errors.room_number = 'Room number is required.';
    else if (number.length > 20 || !/^[A-Za-z0-9][A-Za-z0-9 \-]*$/.test(number)) errors.room_number = 'Use up to 20 letters, digits, spaces or hyphens.';
    return number;
  }

  /** Removed rooms and rooms that only exist in history stay in s.rooms, so their numbers stay reserved. */
  function assertRoomUnique(s, number, exceptId) {
    if (s.rooms.some((r) => r.id !== exceptId && roomKey(r.room_number) === roomKey(number))) {
      throw new HttpError(409, ROOM_DUPLICATE_MESSAGE, { errors: { room_number: ROOM_DUPLICATE_MESSAGE } });
    }
  }

  function roomsRename(s, user, id, body) {
    const errors = {};
    const number = cleanRoomNumber(body, errors);
    if (Object.keys(errors).length) throw invalid(errors);
    const room = roomLock(s, id);
    if (room.is_active !== 1) throw new HttpError(409, 'Room has been removed.');
    assertRoomUnique(s, number, id);
    const oldNumber = room.room_number;
    room.room_number = number;
    demoAudit(s, user, 'room_renamed', `Renamed room ${oldNumber} to ${number}.`, nowManila(clock()));
    return roomById(s, id);
  }

  function roomsCreate(s, user, body) {
    const errors = {};
    const number = cleanRoomNumber(body, errors);
    const typeId = vPositiveInt(body.room_type_id);
    if (!typeId) errors.room_type_id = 'Select a room type.';
    let capacity = null;
    if ('bed_capacity' in body && body.bed_capacity !== null && body.bed_capacity !== '') {
      capacity = vPositiveInt(body.bed_capacity);
      if (!capacity || capacity > 8) errors.bed_capacity = 'Bed capacity must be a whole number from 1 to 8.';
    }
    let amenities = null;
    if ('amenities' in body && body.amenities !== null) amenities = vAmenities(body.amenities, errors);
    if (Object.keys(errors).length) throw invalid(errors);

    const type = byId(s.room_types, typeId);
    if (!type) throw invalid({ room_type_id: 'Unknown room type.' });
    const beds = capacity ?? type.default_beds;
    if (type.default_beds === 1 && beds !== 1) throw invalid({ bed_capacity: 'This room type has exactly 1 bed.' });
    assertRoomUnique(s, number, null);
    const room = addRoom(s, number, typeId, beds, amenities === null || amenities === '' ? type.default_amenities : amenities, nowManila());
    demoAudit(s, user, 'room_added', `Added room ${number} with ${beds} bed${beds === 1 ? '' : 's'}.`, nowManila(clock()));
    return roomById(s, room.id);
  }

  function roomsSetAmenities(s, user, id, body) {
    const errors = {};
    let text = '';
    if (typeof body.amenities !== 'string') errors.amenities = 'Amenities are required.';
    else {
      text = vAmenities(body.amenities, errors);
      if (text === '' && !Object.keys(errors).length) errors.amenities = 'Amenities are required.';
    }
    if (Object.keys(errors).length) throw invalid(errors);
    const room = roomLock(s, id);
    if (room.is_active !== 1) throw new HttpError(409, 'Room has been removed.');
    room.amenities = text;
    demoAudit(s, user, 'room_amenities_updated', `Updated amenities of room ${room.room_number}.`, nowManila(clock()));
    return roomById(s, id);
  }

  function roomsSetStatus(s, user, id, body) {
    const status = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
    if (status !== 'available' && status !== 'maintenance') throw invalid({ status: "Status must be 'available' or 'maintenance'." });
    const room = roomLock(s, id);
    if (room.is_active !== 1) throw new HttpError(409, 'Room has been removed.');
    if (status === 'maintenance' && roomActiveOccupants(s, id) > 0) {
      throw new HttpError(409, `Room ${room.room_number} has patients in it. Move or discharge them before maintenance.`);
    }
    room.is_maintenance = status === 'maintenance' ? 1 : 0;
    demoAudit(s, user, 'room_status_changed', `Room ${room.room_number} set to ${status}.`, nowManila(clock()));
    return roomById(s, id);
  }

  /** Hard delete when the room never held anyone, otherwise deactivate it. */
  function roomsRemove(s, user, id) {
    const room = roomLock(s, id);
    if (room.is_active !== 1) throw new HttpError(409, 'Room has already been removed.');
    if (roomActiveOccupants(s, id) > 0) throw new HttpError(409, `Room ${room.room_number} has patients in it. Move or discharge them first.`);
    if (!s.placements.some((pl) => pl.room_id === id)) {
      s.beds = s.beds.filter((b) => b.room_id !== id);
      s.rooms = s.rooms.filter((r) => r.id !== id);
      demoAudit(s, user, 'room_deleted', `Deleted room ${room.room_number} (never held a patient).`, nowManila(clock()));
      return { ok: true, result: 'deleted' };
    }
    room.is_active = 0;
    demoAudit(s, user, 'room_deactivated', `Deactivated room ${room.room_number} (kept for patient history).`, nowManila(clock()));
    return { ok: true, result: 'deactivated' };
  }

  // ------------------------------------------------------------------ auth

  function readSession() {
    const ss = storage('sessionStorage');
    try {
      const sess = JSON.parse(ss.getItem(SESSION_KEY) || 'null');
      return sess && typeof sess.user_id === 'number' && sess.expires > Date.now() ? sess : null;
    } catch (e) {
      return null;
    }
  }
  function sessionUser(s) {
    const sess = readSession();
    if (!sess) return null;
    const u = byId(s.users, sess.user_id);
    return u && u.is_active === 1 ? u : null;
  }
  const publicUser = (u) => ({ id: u.id, username: u.username, email: u.email, full_name: u.full_name, role: u.role });

  const authIdent = (raw) => (typeof raw === 'string' ? raw.trim().toLowerCase() : '');

  /** Throttle key: one per resolved account, shared by the username and email forms. */
  async function throttleKey(s, ident) {
    const user = s.users.find((u) => u.username === ident || u.email === ident) || null;
    return { user, key: user ? `u${user.id}` : `n${(await sha256(ident)).slice(0, 40)}` };
  }

  /** Seconds left on the lock, 0 when not locked. Read-only. Only failures from the last LOGIN_WINDOW_SECONDS count; 5 of them lock for LOGIN_LOCK_SECONDS from the latest. */
  function lockRemaining(s, key, nowMs) {
    const mine = s.login_attempts.filter((a) => a.key === key && a.at >= nowMs - LOGIN_WINDOW_SECONDS * 1000);
    if (mine.length < LOGIN_MAX_FAILURES) return 0;
    const lastAt = Math.max(...mine.map((a) => a.at));
    const remaining = Math.ceil((lastAt + LOGIN_LOCK_SECONDS * 1000 - nowMs) / 1000);
    return remaining > 0 ? Math.min(remaining, LOGIN_LOCK_SECONDS) : 0;
  }
  const lockedError = (seconds) => new HttpError(429,
    `Too many failed sign-in attempts. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`, { retry_after_seconds: seconds });

  async function authLockoutStatus(s, query) {
    const ident = authIdent(query.get('username'));
    if (ident === '' || ident.length > 120) return { locked: false, retry_after_seconds: 0 };
    const { key } = await throttleKey(s, ident);
    const remaining = lockRemaining(s, key, clock());
    return { locked: remaining > 0, retry_after_seconds: remaining };
  }

  async function authLogin(s, body) {
    const ident = authIdent(body.username);
    const password = typeof body.password === 'string' ? body.password : '';
    const generic = new HttpError(401, 'Invalid username or password.');
    if (ident === '' || password === '' || ident.length > 120 || password.length > 200) throw generic;
    const nowMs = clock();
    const { user, key } = await throttleKey(s, ident);
    const remaining = lockRemaining(s, key, nowMs);
    if (remaining > 0) throw lockedError(remaining);
    const digest = await hashPassword(user ? user.salt : 'occuaid-timing-pad', password);
    const valid = user !== null && digest === user.password_hash;
    if (!user || !valid || user.is_active !== 1) {
      // Hashing yielded to other tabs, so apply the attempt to freshly read state, not the stale snapshot.
      const fresh = readState();
      if (!fresh) throw new Error('Stored data could not be read.');
      // Purge rows past the window for every key; a lock that has run out starts a new count.
      fresh.login_attempts = fresh.login_attempts.filter((a) => a.at >= nowMs - LOGIN_WINDOW_SECONDS * 1000);
      if (fresh.login_attempts.filter((a) => a.key === key).length >= LOGIN_MAX_FAILURES && !lockRemaining(fresh, key, nowMs)) {
        fresh.login_attempts = fresh.login_attempts.filter((a) => a.key !== key);
      }
      fresh.login_attempts.push({ key, at: nowMs });
      const left = lockRemaining(fresh, key, nowMs);
      writeState(fresh); // failed attempts must persist even though the request fails
      throw left > 0 ? lockedError(left) : generic;
    }
    const fresh = readState();
    if (!fresh) throw new Error('Stored data could not be read.');
    fresh.login_attempts = fresh.login_attempts.filter((a) => a.key !== key);
    writeState(fresh);
    storage('sessionStorage').setItem(SESSION_KEY, JSON.stringify({ user_id: user.id, expires: nowMs + SESSION_SECONDS * 1000 }));
    return { user: publicUser(user) };
  }

  // ------------------------------------------------------------------ demo reset

  /** True when this deployment declares itself a demo (docs/config.js: env: 'demo'). Mirrors OCCUAID_ENV=demo in PHP. */
  const isDemoEnv = () => String((root.OCCUAID_CONFIG && root.OCCUAID_CONFIG.env) || '').trim().toLowerCase() === 'demo';

  const demoCounts = (s) => ({ placements: s.placements.length, admissions: s.admissions.length, patients: s.patients.length });

  function demoAudit(s, user, action, detail, at) {
    s.audit_log = s.audit_log || [];
    s.audit_log.push({ id: s.audit_log.length + 1, action, user_id: user.id, username: user.username, created_at: at, detail });
  }

  /** Newest audit entries first (default 50, at most 200). Same fields as php/rooms.php audit_log_list(). */
  function auditLogList(s, query) {
    const n = Number.parseInt(query.get('limit'), 10);
    const limit = Math.min(200, Math.max(1, Number.isFinite(n) ? n : 50));
    return (s.audit_log || []).slice(-limit).reverse()
      .map((r) => ({ id: r.id, action: r.action, username: r.username, detail: r.detail, created_at: r.created_at }));
  }

  /** Clear patients, admissions and placements. Rooms, types, capacities, amenities, maintenance flags, users, sessions and the audit log stay. */
  function demoReset(s, user) {
    if (!isDemoEnv()) {
      throw new HttpError(403, 'Reset is disabled: this site is not a demo environment (config env is not "demo").');
    }
    const cleared = demoCounts(s);
    const at = nowManila(clock());
    s.placements = [];
    s.admissions = [];
    s.patients = [];
    s.seq.patient = s.seq.admission = s.seq.placement = 0;
    demoAudit(s, user, 'reset_demo_data', `Cleared ${cleared.patients} patients, ${cleared.admissions} admissions, ${cleared.placements} placements.`, at);
    return { ok: true, cleared, reset_at: at, reset_by: user.username };
  }

  /** Fill an empty hospital with the sample population. Any role. Refused when any patient exists. */
  function demoLoadSample(s, user) {
    if (!isDemoEnv()) {
      throw new HttpError(403, 'Loading simulated data is disabled: this site is not a demo environment (config env is not "demo").');
    }
    if (s.patients.length > 0) {
      throw new HttpError(409, 'Simulated data can only be loaded into an empty system. Reset the data first.');
    }
    const at = nowManila(clock());
    const skipped = seedDemoData(s);
    const loaded = demoCounts(s);
    demoAudit(s, user, 'load_sample_data',
      `Loaded ${loaded.patients} patients, ${loaded.admissions} admissions, ${loaded.placements} placements${skipped ? `; skipped ${skipped} whose rooms are unavailable` : ''}.`, at);
    return { ok: true, loaded, skipped, loaded_at: at, loaded_by: user.username };
  }

  // ------------------------------------------------------------------ routes

  const CLINICAL = [ROLE_ADMITTING, ROLE_NURSE];
  const NURSE = [ROLE_NURSE];
  const ADMIN = [ROLE_ADMIN];
  const isNurse = (u) => u.role === ROLE_NURSE;

  /** [method, regex, roles or null for public, handler(s, m, body, user, query)]. Same table as php/index.php. */
  const ROUTES = [
    ['GET', /^\/api\/health$/, null, () => ({ ok: true })],
    ['POST', /^\/api\/auth\/login$/, null, (s, m, body) => authLogin(s, body)],
    ['GET', /^\/api\/auth\/lockout$/, null, (s, m, body, user, q) => authLockoutStatus(s, q)],
    ['POST', /^\/api\/auth\/logout$/, ALL_ROLES, () => {
      storage('sessionStorage').removeItem(SESSION_KEY);
      return { ok: true };
    }],
    ['GET', /^\/api\/auth\/me$/, ALL_ROLES, (s, m, body, user) => ({ user: publicUser(user) })],

    ['GET', /^\/api\/summary$/, ALL_ROLES, (s) => roomsSummary(s)],
    ['GET', /^\/api\/room-types$/, ALL_ROLES, (s) => roomTypesList(s)],
    ['GET', /^\/api\/rooms$/, ALL_ROLES, (s, m, body, user, q) => roomsList(s, isNurse(user), q)],
    ['GET', /^\/api\/rooms\/eligible$/, NURSE, (s, m, body, user, q) => roomsEligible(s, q)],
    ['GET', /^\/api\/rooms\/([^/]+)\/beds$/, ALL_ROLES, (s, m, body, user) => {
      const rooms = roomsLoad(s, isNurse(user), routeId(m));
      if (!rooms.length) throw new HttpError(404, 'Room not found.');
      const room = roomsStrip(rooms[0]);
      return { room, beds: room.beds };
    }],
    ['POST', /^\/api\/rooms$/, ADMIN, (s, m, body, user) => [201, roomsCreate(s, user, body)]],
    ['PATCH', /^\/api\/rooms\/([^/]+)$/, ADMIN, (s, m, body, user) => roomsRename(s, user, routeId(m), body)],
    ['PATCH', /^\/api\/rooms\/([^/]+)\/amenities$/, ADMIN, (s, m, body, user) => roomsSetAmenities(s, user, routeId(m), body)],
    ['PATCH', /^\/api\/rooms\/([^/]+)\/status$/, ADMIN, (s, m, body, user) => roomsSetStatus(s, user, routeId(m), body)],
    ['DELETE', /^\/api\/rooms\/([^/]+)$/, ADMIN, (s, m, body, user) => roomsRemove(s, user, routeId(m))],

    ['GET', /^\/api\/admin\/audit-log$/, ADMIN, (s, m, body, user, q) => auditLogList(s, q)],
    ['POST', /^\/api\/admin\/reset-demo$/, ADMIN, (s, m, body, user) => demoReset(s, user)],
    ['POST', /^\/api\/demo\/load-sample$/, ALL_ROLES, (s, m, body, user) => demoLoadSample(s, user)],

    ['GET', /^\/api\/patients$/, CLINICAL, (s, m, body, user, q) => patientsList(s, q)],
    ['POST', /^\/api\/patients$/, [ROLE_ADMITTING], (s, m, body, user) => [201, patientsRegister(s, user, body)]],
    ['GET', /^\/api\/admissions$/, CLINICAL, (s, m, body, user, q) => admissionsList(s, q)],
    ['GET', /^\/api\/patients\/([^/]+)\/history$/, CLINICAL, (s, m) => patientHistory(s, routeId(m))],
    ['GET', /^\/api\/admissions\/([^/]+)\/placements$/, CLINICAL, (s, m) => admissionPlacements(s, routeId(m))],
    ['POST', /^\/api\/admissions\/([^/]+)\/assign$/, NURSE, (s, m, body, user) => admissionsAssign(s, user, routeId(m), body)],
    ['POST', /^\/api\/admissions\/([^/]+)\/move$/, NURSE, (s, m, body, user) => admissionsMove(s, user, routeId(m), body)],
    ['POST', /^\/api\/admissions\/([^/]+)\/discharge$/, NURSE, (s, m) => admissionsDischarge(s, routeId(m))],
  ];

  async function handle(method, rawPath, rawBody) {
    const url = new URL(rawPath, 'http://occuaid.invalid');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const query = url.searchParams;
    let body = {};
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && method !== 'DELETE' && rawBody !== undefined && rawBody !== null) {
      if (typeof rawBody !== 'object' || Array.isArray(rawBody)) throw new HttpError(400, 'Request body must be a JSON object.');
      body = JSON.parse(JSON.stringify(rawBody));
    }
    await ensureSeeded();
    for (const [verb, pattern, roles, handler] of ROUTES) {
      if (verb !== method) continue;
      const m = pattern.exec(path);
      if (!m) continue;
      const s = readState();
      if (!s) throw new Error('Stored data could not be read.');
      let user = null;
      if (roles !== null) {
        user = sessionUser(s);
        if (!user) throw new HttpError(401, 'Sign in required.');
        if (!roles.includes(user.role)) throw new HttpError(403, 'Your role is not allowed to do this.');
      }
      const result = await handler(s, m, body, user, query);
      // Handlers run synchronously on the loaded state, so the write below is the whole transaction.
      // Login persists its own change to freshly read state (it awaits, so s may be stale by then).
      if (method !== 'GET' && path !== '/api/auth/login') writeState(s);
      if (Array.isArray(result) && result.length === 2 && Number.isInteger(result[0])) return { status: result[0], data: result[1] };
      return { status: 200, data: result };
    }
    throw new HttpError(404, 'Not found.');
  }

  /** Resolves to { status, data } for every outcome, like a fetch against the API. */
  async function request(method, path, body) {
    try {
      const out = await handle(String(method).toUpperCase(), path, body);
      return { status: out.status, data: JSON.parse(JSON.stringify(out.data)) };
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, data: { error: e.message, ...e.payload } };
      if (typeof console !== 'undefined') console.error(e);
      return { status: 500, data: { error: 'Server error.' } };
    }
  }

  /** Erase all stored data so the next request re-seeds. Used by tests. */
  function reset() {
    storage('localStorage').removeItem(STATE_KEY);
    storage('sessionStorage').removeItem(SESSION_KEY);
  }

  /** Test hook: replace the clock used by the sign-in lock. Pass nothing to restore the real clock. */
  function setClock(fn) {
    clock = typeof fn === 'function' ? fn : () => Date.now();
  }

  const api = { request, reset, setClock, STATE_KEY, SESSION_KEY };
  root.OccuaidStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
