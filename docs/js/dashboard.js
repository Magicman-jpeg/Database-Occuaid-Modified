// =============================================================
//  Dashboard page logic — uses shared Store + UI modules.
// =============================================================
import { UI, $, $$, escapeHTML, toast, statusStyle } from './ui.js';
import { Store } from './store.js';

UI.mountChrome('dashboard');

const filters = { department: '', type: '', status: '' };

function renderStats(rooms) {
  const usableRooms = rooms.filter(room => room.status !== 'Maintenance');
  const usableBeds = usableRooms.reduce((sum, room) => sum + room.max_capacity, 0);
  const occupied = usableRooms.reduce((sum, room) => sum + room.current_occupancy, 0);
  const admittable = usableRooms.reduce((sum, room) => sum + room.beds_available, 0);
  const fullRooms = usableRooms.filter(room => room.status === 'Full').length;
  const pct = usableBeds ? Math.round(occupied / usableBeds * 100) : 0;

  const tiles = [
    { label: 'Usable beds', value: usableBeds, tone: 'metric--blue' },
    { label: 'Occupied', value: occupied, tone: '' },
    { label: 'Admittable', value: admittable, tone: 'metric--green' },
    { label: 'Full rooms', value: fullRooms, tone: fullRooms ? 'metric--red' : '' },
  ];

  $('#stats').innerHTML = tiles.map((tile, index) => `
    <div class="metric ${tile.tone}">
      <div class="metric__top">
        <p class="metric__label">${tile.label}</p>
        <span class="metric__index">0${index + 1}</span>
      </div>
      <p class="metric__value">${tile.value}</p>
    </div>`).join('') + `
    <div class="occupancy-summary">
      <div class="occupancy-summary__meta"><span>Occupancy of usable beds</span><span>${pct}%</span></div>
      <div class="gauge-track" role="progressbar" aria-label="Occupancy of usable beds" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
        <div class="gauge-fill ${pct >= 100 ? 'gauge-fill--red' : pct >= 80 ? 'gauge-fill--amber' : 'gauge-fill--green'}" style="width:${pct}%"></div>
      </div>
    </div>`;
}

function renderRooms() {
  const rooms = Store.roomsView(filters);
  const admissions = Store.admissionsView({ activeOnly: true });
  renderStats(Store.roomsView());

  const byRoom = {};
  admissions.forEach(admission => (byRoom[admission.room_id] ||= []).push(admission));

  $('#rooms-empty').classList.toggle('hidden', rooms.length > 0);
  $('#rooms').innerHTML = rooms.map(room => {
    const beds = room.beds_available;
    const style = statusStyle(room.status, beds, room.current_occupancy);
    const disabled = room.status === 'Full' || room.status === 'Maintenance' || beds <= 0;
    const patients = byRoom[room.room_id] || [];
    const roomNumber = escapeHTML(room.room_number);
    const roomType = escapeHTML(room.room_type);
    const department = escapeHTML(room.department_name);

    const isolation = room.room_type === 'Isolation' || room.is_isolation_unit;
    const pips = Array.from({ length: room.max_capacity }, (_, i) =>
      `<span class="bed-pip${i < room.current_occupancy ? ' bed-pip--on' : ''}"></span>`).join('');

    return `
    <article class="room-card ${style.card}">
      <div class="room-card__header">
        <div>
          <h3 class="room-card__title">${roomNumber}</h3>
          <p class="room-card__meta">${department}</p>
        </div>
        <span class="status-badge ${style.badge}"><i class="${style.icon}" aria-hidden="true"></i> ${style.label}</span>
      </div>
      <div class="chip-row">
        <span class="chip">${roomType}</span>
        ${isolation ? '<span class="chip chip--isolation"><i class="ri-shield-cross-line" aria-hidden="true"></i> Isolation unit</span>' : ''}
      </div>
      <div class="capacity-line">
        <span class="capacity-count"><strong>${room.current_occupancy}</strong> / ${room.max_capacity} beds</span>
        <span>${room.occupancy_pct}% full</span>
      </div>
      <div class="bed-pips" aria-hidden="true">${pips}</div>
      <div class="gauge-track" role="progressbar" aria-valuenow="${room.occupancy_pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${roomNumber} occupancy">
        <div class="gauge-fill ${style.bar}" style="width:${room.occupancy_pct}%"></div>
      </div>
      <p class="capacity-note">${room.status === 'Maintenance' ? 'Unavailable during maintenance' : `${beds} bed${beds === 1 ? '' : 's'} can accept patients`}</p>
      ${patients.length ? `
      <ul class="patient-list" aria-label="Active patients in ${roomNumber}">
        ${patients.map(patient => {
          const patientName = `${escapeHTML(patient.first_name)} ${escapeHTML(patient.last_name)}`;
          return `
          <li class="patient-row">
            <span><i class="ri-user-line" aria-hidden="true"></i> ${patientName}${patient.is_contagious ? '<span class="contagion-badge"><i class="ri-virus-line" aria-hidden="true"></i> Contagious</span>' : ''}${patient.bed_number ? `<span class="bed-tag">Bed ${Number(patient.bed_number)}</span>` : ''}</span>
            <button data-discharge="${Number(patient.admission_id)}" aria-label="Discharge ${patientName} from ${roomNumber}" class="button button--quiet">Discharge</button>
          </li>`;
        }).join('')}
      </ul>` : `<p class="empty-note"><i class="ri-user-unfollow-line" aria-hidden="true"></i> No active patients</p>`}
      <button data-admit-room="${Number(room.room_id)}" ${disabled ? 'disabled' : ''} class="room-action">
        ${disabled ? (room.status === 'Maintenance' ? 'Under maintenance' : 'No beds available') : `Admit here · ${beds} open`}
      </button>
    </article>`;
  }).join('');
}

// ---- Modal ----
const modal = $('#modal');
let returnFocus = null;
let isolatedElements = [];

function setBackgroundInert(enabled) {
  if (enabled) {
    if (isolatedElements.length) return;
    isolatedElements = [...document.body.children]
      .filter(element => element !== modal && element.tagName !== 'SCRIPT')
      .map(element => ({
        element,
        ariaHidden: element.getAttribute('aria-hidden'),
        inert: 'inert' in element ? element.inert : null,
      }));
    isolatedElements.forEach(({ element }) => {
      if ('inert' in element) element.inert = true;
      element.setAttribute('aria-hidden', 'true');
    });
  } else {
    isolatedElements.forEach(({ element, ariaHidden, inert }) => {
      if ('inert' in element && inert !== null) element.inert = inert;
      if (ariaHidden === null) element.removeAttribute('aria-hidden');
      else element.setAttribute('aria-hidden', ariaHidden);
    });
    isolatedElements = [];
  }
}

// ---- Room-first allocation: room (step 1) -> bed (step 2) -> admit ----
const roomSelect = $('#room_id');
const bedSelect = $('#bed_id');
const bedHint = $('#bed-label-hint');
const contagiousBox = $('#is_contagious');

function showModalError(message) {
  $('#modal-error').textContent = message;
  $('#modal-error').classList.remove('hidden');
}
function clearModalError() {
  $('#modal-error').textContent = '';
  $('#modal-error').classList.add('hidden');
}

/** Lock the bed select whenever there is no valid room. */
function resetBedSelect(placeholder = 'Select a room first…', hint = '(select a room first)') {
  bedSelect.innerHTML = `<option value="">${escapeHTML(placeholder)}</option>`;
  bedSelect.value = '';
  bedSelect.disabled = true;
  bedHint.textContent = hint;
}

/** Step 1: list rooms this patient may enter. Keeps the room if still eligible. */
function loadEligibleRooms(keep = roomSelect.value) {
  const rooms = Store.eligibleRooms(contagiousBox.checked);
  roomSelect.innerHTML = rooms.length
    ? '<option value="">Select a room…</option>' + rooms.map(room =>
      `<option value="${Number(room.room_id)}">${escapeHTML(room.room_number)} — ${escapeHTML(room.room_type)} (${room.beds_available} open)</option>`).join('')
    : `<option value="">${contagiousBox.checked ? 'No empty Isolation room available' : 'No room has a free bed'}</option>`;
  roomSelect.value = rooms.some(room => String(room.room_id) === String(keep)) ? String(keep) : '';
  onRoomChange();
}

/** Room changed or cleared: reset the bed select, then load beds for that room only. */
function onRoomChange() {
  clearModalError();
  resetBedSelect();
  if (!roomSelect.value) return;
  try {
    const beds = Store.bedsForRoom(roomSelect.value, contagiousBox.checked);
    const free = beds.filter(bed => bed.available);
    if (!free.length) { resetBedSelect('No free bed in this room', '(room is full)'); return; }
    bedSelect.innerHTML = '<option value="">Select a bed…</option>' +
      free.map(bed => `<option value="${Number(bed.bed_id)}">${escapeHTML(bed.label)}</option>`).join('');
    if (free.length === 1) bedSelect.value = String(free[0].bed_id);
    bedSelect.disabled = false;
    bedHint.textContent = `(${free.length} of ${beds.length} free)`;
  } catch (error) {
    resetBedSelect('Choose another room', '(room not allowed)');
    showModalError(error.message);
  }
}

function openModal(presetRoomId = '') {
  if (!modal.classList.contains('hidden')) return;
  returnFocus = document.activeElement;
  $('#admit-form').reset();
  loadEligibleRooms(presetRoomId);
  if (presetRoomId && !roomSelect.value) showModalError('That room cannot take this patient right now. Choose another room.');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  modal.setAttribute('aria-hidden', 'false');
  $('#first_name').focus();
  setBackgroundInert(true);
}

function closeModal(restoreFocus = true) {
  if (modal.classList.contains('hidden')) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  modal.setAttribute('aria-hidden', 'true');
  setBackgroundInert(false);
  if (restoreFocus && returnFocus?.isConnected) returnFocus.focus();
}

function handleModalKeys(event) {
  if (modal.classList.contains('hidden')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeModal();
    return;
  }
  if (event.key !== 'Tab') return;

  const focusable = $$('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]', modal);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// ---- Events ----
$('#admit-btn').addEventListener('click', () => openModal());
$('#reset-btn').addEventListener('click', () => {
  if (!window.confirm('Reset all demo patients, admissions, and room occupancy?')) return;
  Store.reset();
  renderRooms();
  toast('Demo reset');
});
$$('[data-close]').forEach(element => element.addEventListener('click', closeModal));
document.addEventListener('keydown', handleModalKeys);

$('#f-department').addEventListener('change', event => { filters.department = event.target.value; renderRooms(); });
$('#f-type').addEventListener('change', event => { filters.type = event.target.value; renderRooms(); });
$('#f-status').addEventListener('change', event => { filters.status = event.target.value; renderRooms(); });
$('#f-clear').addEventListener('click', () => {
  filters.department = filters.type = filters.status = '';
  $('#f-department').value = '';
  $('#f-type').value = '';
  $('#f-status').value = '';
  renderRooms();
  $('#f-department').focus();
});

$('#rooms').addEventListener('click', event => {
  const dischargeBtn = event.target.closest('[data-discharge]');
  const admitBtn = event.target.closest('[data-admit-room]');
  try {
    if (dischargeBtn) {
      Store.discharge(dischargeBtn.dataset.discharge);
      toast('Patient discharged');
      renderRooms();
    } else if (admitBtn && !admitBtn.disabled) {
      openModal(admitBtn.dataset.admitRoom);
    }
  } catch (error) {
    toast(error.message, 'err');
  }
});

roomSelect.addEventListener('change', onRoomChange);
// The isolation rule depends on the patient: re-filter rooms and re-check the bed.
contagiousBox.addEventListener('change', () => loadEligibleRooms());

$('#admit-form').addEventListener('submit', event => {
  event.preventDefault();
  clearModalError();
  if (!roomSelect.value) { showModalError('Select a room first.'); roomSelect.focus(); return; }
  if (!bedSelect.value || bedSelect.disabled) { showModalError('Select a bed in the selected room.'); bedSelect.focus(); return; }
  try {
    const admission = Store.admit({
      first_name: $('#first_name').value,
      last_name: $('#last_name').value,
      contact_number: $('#contact_number').value,
      is_contagious: contagiousBox.checked,
      room_id: roomSelect.value,
      bed_id: bedSelect.value,
    });
    closeModal(false);
    toast(`Patient admitted · Bed ${admission.bed_number}`);
    renderRooms();
    $('#admit-btn').focus();
  } catch (error) {
    const errorMessage = $('#modal-error');
    errorMessage.textContent = error.message;
    errorMessage.classList.remove('hidden');
  }
});

// ---- Boot ----
$('#f-department').innerHTML = '<option value="">All departments</option>' +
  Store.departments().map(department => `<option value="${Number(department.department_id)}">${escapeHTML(department.department_name)}</option>`).join('');
renderRooms();
