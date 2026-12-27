// OccuLayout pure helpers (no DOM). Run: node tests/layout.test.mjs
import { createRequire } from 'node:module';
import { check, finish } from './helpers.mjs';
const require = createRequire(import.meta.url);
const L = require('../docs/layout.js');

const ALL = ['admitting_staff', 'supervisor_nurse', 'hospital_admin'];
const routes = {
  home: { label: 'Home', roles: ALL }, capacity: { label: 'Capacity', roles: ALL },
  patients: { label: 'Patients', roles: ['admitting_staff', 'supervisor_nurse'] },
  admissions: { label: 'Admissions', roles: ['admitting_staff', 'supervisor_nurse'] },
  rooms: { label: 'Room Management', roles: ['hospital_admin'] },
  staff: { label: 'Staff Accounts', roles: ['hospital_admin'] }, audit: { label: 'Audit Log', roles: ALL },
};
const names = (role) => L.tabsFor(role, routes).map((t) => t.route).join(',');
check('admitting sees overview, beds, admissions', names('admitting_staff') === 'home,capacity,admissions', names('admitting_staff'));
check('nurse sees overview, beds, admissions', names('supervisor_nurse') === 'home,capacity,admissions');
check('admin sees overview, beds, maintenance', names('hospital_admin') === 'home,capacity,rooms');
check('unknown role sees no tabs', names('x') === '');
check('tabs carry data-tab keys', L.tabsFor('hospital_admin', routes).map((t) => t.tab).join() === 'overview,beds,maintenance');

check('breadcrumbs for capacity', L.breadcrumbs('capacity', routes).map((c) => c.label).join(' / ') === 'Occuaid / Operations / Capacity');
check('breadcrumbs for audit still render', L.breadcrumbs('audit', routes).map((c) => c.label).join(' / ') === 'Occuaid / Records / Audit Log');
check('breadcrumbs for unknown route keep the root', L.breadcrumbs(null, routes).length === 1);

check('shortTime trims to MM-DD HH:MM', L.shortTime('2025-06-09 14:05:33') === '06-09 14:05');
check('shortTime of junk is empty', L.shortTime('nope') === '' && L.shortTime(null) === '');

const adm = [
  { patient: { first_name: 'Ana', last_name: 'Cruz' }, status: 'ADMITTED', admitted_at: '2025-06-09 08:00:00', placed_at: '2025-06-09 09:00:00', room_number: 'R101', bed_number: 2 },
  { patient: { first_name: 'Ben', last_name: 'Lim' }, status: 'DISCHARGED', admitted_at: '2025-06-08 08:00:00', placed_at: '2025-06-08 09:00:00', discharged_at: '2025-06-09 10:30:00', room_number: 'R102' },
  { patient: { first_name: 'Cy', last_name: 'Tan' }, status: 'AWAITING_PLACEMENT', admitted_at: '2025-06-09 11:00:00', placed_at: null },
];
const feed = L.buildActivity({ admissions: adm });
check('feed is newest first', feed[0].text === 'Cy Tan is waiting for a room' && feed[1].text === 'Ben Lim discharged from R102', JSON.stringify(feed));
check('feed has 4 events for 3 admissions', feed.length === 4);
check('feed times are short Manila stamps', feed[0].when === '06-09 11:00');
check('feed limit applies', L.buildActivity({ admissions: adm }, 2).length === 2);
check('feed merges audit', L.buildActivity({ audit: [{ created_at: '2025-06-10 01:00:00', username: 'admin', action: 'SET_MAINTENANCE', detail: 'R5' }], admissions: adm })[0].text === 'admin: set maintenance (R5)');
check('empty data gives empty feed', L.buildActivity({}).length === 0 && L.buildActivity().length === 0);
check('feed never invents names without admissions', !JSON.stringify(L.buildActivity({ rooms: [{ room_number: 'R1' }] })).includes('Ana'));

const rooms = [
  { room_number: 'R10', type_name: 'ICU', status: 'Full', occupied: 2, bed_capacity: 2, is_maintenance: 0 },
  { room_number: 'R2', type_name: 'ICU', status: 'Available', occupied: 0, bed_capacity: 2, is_maintenance: 0 },
  { room_number: 'R3', type_name: 'Ward', status: 'Under Maintenance', occupied: 0, bed_capacity: 4, is_maintenance: 1 },
  { room_number: 'R4', type_name: 'Ward', status: 'Near Full', occupied: 3, bed_capacity: 4, is_maintenance: 0 },
  { room_number: 'R9', type_name: 'Ward', status: 'Full', occupied: 4, bed_capacity: 4, is_maintenance: 0 },
];
const q = L.buildQueue(rooms);
check('queue orders maintenance, full, near full and skips available', q.map((x) => x.room).join() === 'R3,R9,R10,R4', q.map((x) => x.room).join());
check('queue tags', q[0].tag === 'Under Maintenance' && q[3].tag === 'Near Full');
check('queue empty for no rooms', L.buildQueue(null).length === 0 && L.buildQueue([]).length === 0);

const qf = (role) => L.quickFilters(role, routes).map((f) => `${f.route}:${f.value}`).join();
check('admin filters cover capacity only', qf('hospital_admin') === 'capacity:Available,capacity:Near Full,capacity:Full,capacity:Under Maintenance');
check('nurse also gets awaiting placement on admissions', qf('supervisor_nurse').endsWith('admissions:AWAITING_PLACEMENT'));

check('view mode defaults: capacity card, patients/admissions list', L.resolveMode(null, 'capacity') === 'card' && L.resolveMode(null, 'patients') === 'list' && L.resolveMode('x', 'admissions') === 'list');
check('stored view mode wins everywhere', L.resolveMode('list', 'capacity') === 'list' && L.resolveMode('card', 'patients') === 'card');
finish();
