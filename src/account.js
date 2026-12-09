/**
 * หน้าสมาชิก (account.html) สมัคร เข้าสู่ระบบ ดูสถานะบัญชี และหน้าจัดการสมาชิกของแอดมิน
 * คุยผ่านเส้นทาง /api/ เท่านั้น ตรวจข้อมูลด้วย src/register.js ชุดเดียวกับฝั่งเซิร์ฟเวอร์
 * บนหน้าออนไลน์ใช้บัญชี Claude แทนรหัสผ่าน จึงซ่อนหน้าเข้าสู่ระบบและช่องรหัสผ่าน
 */

import { PRODUCTS, PROV } from './data.js';
import { esc, thDateFull } from './format.js';
import { loadSession, callApi, backend } from './members.js';
import { DEMO_ACCOUNTS, resetLocal } from './local-backend.js';
import {
  validateRegistration, ROLES, ACCOUNT_STATUS, STATUS_MOVES, BUSINESS_TYPES
} from './register.js';

const $ = id => document.getElementById(id);
const VIEWS = ['login', 'register', 'me', 'admin'];

let me = null;
let online = true;
let selectedId = null;

/* ---------- เรียก API ---------- */

// ในเครื่องส่งไปที่ server.mjs บนหน้าออนไลน์ส่งไปที่ฐานข้อมูลของแพลตฟอร์ม (src/cloud.js) ผ่าน callApi ตัวเดียวกัน
const api = (method, path, body) => callApi(method, path, body);
const cloud = () => backend === 'cloud';

/* ---------- ตัวช่วย ---------- */

const isoDateTh = iso => (iso ? thDateFull(new Date(iso)) : '–');
const statusPill = s => `<span class="pill ${ACCOUNT_STATUS[s]?.pill ?? 'p-mut'}">${esc(ACCOUNT_STATUS[s]?.name ?? s)}</span>`;
const options = (pairs, selected = '') =>
  pairs.map(([v, t]) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(t)}</option>`).join('');

function showErrors(form, errors = {}) {
  for (const el of form.querySelectorAll('[data-err]')) {
    const msg = errors[el.dataset.err];
    el.textContent = msg ?? '';
    const input = form.querySelector(`[name="${el.dataset.err}"]`);
    if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }
  const first = Object.keys(errors).map(k => form.querySelector(`[data-err="${k}"]`)).find(Boolean);
  first?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function note(el, text, kind = 'note-warn') {
  el.hidden = !text;
  el.className = `note ${kind}`;
  el.textContent = text ?? '';
}

/* ---------- เปลี่ยนหน้า ---------- */

function route() {
  const start = cloud() ? 'register' : 'login';
  let view = location.hash.replace('#', '') || (me ? (me.role === 'admin' ? 'admin' : 'me') : start);
  if (!VIEWS.includes(view)) view = start;
  if (view === 'login' && cloud()) view = 'register';
  if ((view === 'me' || view === 'admin') && !me) view = start;
  if (view === 'admin' && me?.role !== 'admin') view = 'me';
  if ((view === 'login' || view === 'register') && me) view = me.role === 'admin' ? 'admin' : 'me';

  for (const v of VIEWS) $('v-' + v).hidden = v !== view;
  for (const a of document.querySelectorAll('.acc-tab')) {
    const v = a.dataset.view;
    a.hidden = me ? (v === 'login' || v === 'register' || (v === 'admin' && me.role !== 'admin')) : (v === 'me' || v === 'admin' || (v === 'login' && cloud()));
    a.setAttribute('aria-current', v === view ? 'page' : 'false');
    a.setAttribute('aria-selected', v === view ? 'true' : 'false');
  }
  $('logout').hidden = !me || cloud();
  $('who').textContent = me ? `${me.displayName} · ${ROLES[me.role].name}` : '';

  if (view === 'me') renderMe();
  if (view === 'admin') loadAdmin();
}

async function refreshMe() {
  const s = await loadSession();
  online = s.online;
  $('offline').hidden = online;
  me = online ? s.user : null;
  if (backend === 'local') showDemo();
  if (cloud()) {
    // ไม่มีรหัสผ่านของระบบเอง ตัวตนมาจากบัญชี Claude
    for (const id of ['r-pw', 'r-pw2']) $(id).closest('.field').hidden = true;
    $('ad-new').closest('.panel').innerHTML = '<div class="phead"><h2>เพิ่มแอดมิน</h2></div>' +
      '<p class="sub">หน้าออนไลน์เพิ่มแอดมินโดยแชร์หน้านี้ให้คนนั้นเป็น Editor แอดมินคือเจ้าของหน้าและ Editor ทุกคน</p>';
  }
}

/** โหมดทดลองบนหน้าไฟล์สถิต แสดงบัญชีตัวอย่างให้กดกรอกได้ทันที */
function showDemo() {
  $('demo-note').hidden = false;
  $('demo-box').hidden = false;
  $('demo-accounts').innerHTML = '<thead><tr><th>บทบาท</th><th>เบอร์โทรหรืออีเมล</th><th>รหัสผ่าน</th><th></th></tr></thead><tbody>' +
    DEMO_ACCOUNTS.map((a, i) => `<tr><td>${esc(a.label)}</td><td class="code">${esc(a.login)}</td><td class="code">${esc(a.password)}</td>` +
      `<td><button class="btn btn-sm" type="button" data-demo="${i}">ใช้บัญชีนี้</button></td></tr>`).join('') + '</tbody>';
  $('demo-accounts').addEventListener('click', e => {
    const a = DEMO_ACCOUNTS[e.target.closest('[data-demo]')?.dataset.demo];
    if (!a) return;
    $('l-id').value = a.login;
    $('l-pw').value = a.password;
    $('l-id').scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
  $('demo-reset').addEventListener('click', () => {
    resetLocal();
    location.hash = '#login';
    location.reload();
  });
}

/* ---------- เข้าสู่ระบบ ---------- */

function bindLogin() {
  $('login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const r = await api('POST', '/api/login', { identifier: $('l-id').value, password: $('l-pw').value });
    if (r.status !== 200) return note($('l-msg'), r.body.error);
    note($('l-msg'), '');
    $('l-pw').value = '';
    me = r.body.user;
    location.hash = me.role === 'admin' ? '#admin' : '#me';
    route();
  });
  $('logout').addEventListener('click', async () => {
    await api('POST', '/api/logout');
    me = null;
    location.hash = '#login';
    route();
  });
}

/* ---------- สมัครสมาชิก ---------- */

const regForm = () => $('reg-form');
// ปุ่มเลือกบทบาทอยู่นอก <form> (ผูกด้วย attribute form) จึงต้องค้นจากทั้งหน้า
const currentRole = () => document.querySelector('input[name="role"]:checked')?.value ?? 'farmer';

function applyRole() {
  const role = currentRole();
  for (const el of document.querySelectorAll('#v-register [data-only]')) el.hidden = el.dataset.only !== role;
  // จังหวัดของเกษตรกรต้องอยู่ในพื้นที่โครงการ ส่วนผู้ประกอบการอยู่นอกพื้นที่ได้
  const sel = $('r-prov');
  const cur = sel.value;
  const provs = Object.keys(PROV).map(p => [p, p]);
  if (role === 'business') provs.push(['อื่น ๆ', 'นอกพื้นที่โครงการ']);
  sel.innerHTML = options([['', 'เลือกจังหวัด'], ...provs], cur);
  showErrors(regForm(), {});
}

/** อ่านค่าจากฟอร์มเป็นวัตถุเดียวกับที่ API รับ */
function readRegForm() {
  const form = regForm();
  const fd = new FormData(form);
  const role = currentRole();
  const out = { role };
  for (const [k, v] of fd.entries()) if (k !== 'products' && k !== 'role') out[k] = v;
  for (const cb of form.querySelectorAll('input[type=checkbox][name]')) {
    if (cb.name !== 'products') out[cb.name] = cb.checked;
  }
  out.products = fd.getAll('products');
  const [lat, lon] = $('r-geo').value.split(/[,\s]+/).filter(Boolean);
  out.lat = lat ?? '';
  out.lon = lon ?? '';
  // ส่งเฉพาะช่องที่เกี่ยวกับบทบาทนี้ ช่องที่ซ่อนอยู่ไม่ส่ง
  for (const el of form.querySelectorAll(`[data-only]:not([data-only="${role}"]) [name]`)) delete out[el.name];
  if (role === 'business') delete out.gap;
  return out;
}

function bindRegister() {
  $('r-btype').innerHTML = options([['', 'เลือกประเภทกิจการ'], ...Object.entries(BUSINESS_TYPES)]);
  $('r-prod').innerHTML = options([['', 'เลือกชนิดผลผลิต'], ...Object.entries(PRODUCTS).map(([k, p]) => [k, p.name])]);
  $('r-products').innerHTML = Object.entries(PRODUCTS).map(([k, p]) =>
    `<div class="check"><input type="checkbox" id="rp-${k}" name="products" value="${k}"><label for="rp-${k}">${esc(p.name)}</label></div>`).join('');

  for (const r of document.querySelectorAll('[name="role"]')) r.addEventListener('change', applyRole);
  $('r-gap').addEventListener('change', () => { $('r-gapbox').hidden = !$('r-gap').checked; });
  $('r-locate').addEventListener('click', () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      p => { $('r-geo').value = `${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)}`; },
      () => showErrors(regForm(), { lat: 'อ่านตำแหน่งปัจจุบันไม่ได้ กรอกพิกัดเองได้' })
    );
  });

  regForm().addEventListener('submit', async e => {
    e.preventDefault();
    const input = readRegForm();
    const v = validateRegistration(input, { noPassword: cloud() });
    if (!v.ok) {
      showErrors(regForm(), v.errors);
      return note($('r-msg'), 'กรุณาแก้ไขช่องที่มีข้อความสีแดง');
    }
    $('r-submit').disabled = true;
    const r = await api('POST', '/api/register', input);
    $('r-submit').disabled = false;
    if (r.status !== 201) {
      showErrors(regForm(), r.body.errors ?? {});
      return note($('r-msg'), r.body.error);
    }
    note($('r-msg'), '');
    regForm().reset();
    applyRole();
    me = r.body.user;
    location.hash = '#me';
    route();
  });
  applyRole();
}

/* ---------- บัญชีของฉัน ---------- */

function profileRows(u) {
  const p = u.profile ?? {};
  const rows = [['บทบาท', ROLES[u.role].name], ['เบอร์โทรศัพท์', u.phone], ['อีเมล', u.email ?? '–']];
  if (u.role === 'farmer') {
    rows.push(['ชื่อ นามสกุล', p.fullName], ['กลุ่ม', p.groupName ?? '–'], ['ที่ตั้ง', `อ.${p.district} จ.${p.province}`]);
    for (const [i, pl] of (p.plots ?? []).entries()) {
      rows.push([`แปลงที่ ${i + 1}`, `${PRODUCTS[pl.product]?.name ?? pl.product} ${pl.areaRai} ไร่ ${pl.gap ? 'GAP ' + (pl.gapCertNo ?? '') : 'ยังไม่มี GAP'}`]);
    }
  } else if (u.role === 'business') {
    rows.push(['กิจการ', `${p.companyName} (${BUSINESS_TYPES[p.businessType] ?? p.businessType})`],
      ['เลขนิติบุคคล', p.juristicId ?? '–'], ['ผู้ติดต่อ', p.contactName], ['ที่ตั้ง', `อ.${p.district} จ.${p.province}`],
      ['รับซื้อ', (p.products ?? []).map(k => PRODUCTS[k]?.name ?? k).join(', ')],
      ['ปริมาณต่อเดือน', p.monthlyDemandTons ? `${p.monthlyDemandTons} ตัน` : '–'],
      ['ราคาสูงสุด', p.maxPrice ? `${p.maxPrice} บาท/กก.` : '–'], ['ต้อง GAP', p.requireGap ? 'ใช่' : 'ไม่จำเป็น']);
  } else {
    rows.push(['ชื่อ นามสกุล', p.fullName], ['ตำแหน่ง', p.position ?? '–']);
  }
  rows.push(['สมัครเมื่อ', isoDateTh(u.createdAt)]);
  return rows.map(([k, v]) => `<div class="kv"><span class="lbl">${esc(k)}</span><span>${esc(v ?? '–')}</span></div>`).join('');
}

function renderMe() {
  if (!me) return;
  const msg = {
    pending: ['note-warn', 'บัญชีอยู่ระหว่างรอแอดมินตรวจสอบ เมื่ออนุมัติแล้วจะเริ่มจับคู่ซื้อขายได้'],
    active: ['note-ok', 'บัญชีใช้งานได้แล้ว'],
    rejected: ['note-warn', 'บัญชีไม่ได้รับการอนุมัติ'],
    suspended: ['note-warn', 'บัญชีถูกระงับการใช้งาน']
  }[me.status];
  $('me-box').innerHTML =
    `<div class="phead"><h2>${esc(me.displayName)}</h2>${statusPill(me.status)}</div>` +
    `<div class="note ${msg[0]}">${esc(msg[1])}${me.statusNote ? ` เหตุผล: ${esc(me.statusNote)}` : ''}</div>` +
    `<div>${profileRows(me)}</div>` +
    `<div class="btnrow"><a class="btn btn-sm" href="./index.html">ไปหน้าตลาดผลผลิต</a></div>`;
}

/* ---------- แอดมิน ---------- */

async function loadAdmin() {
  const [sum, users, log] = await Promise.all([
    api('GET', '/api/admin/summary'),
    api('GET', `/api/admin/users?role=${encodeURIComponent($('ad-role').value)}&status=${encodeURIComponent($('ad-status').value)}`),
    api('GET', '/api/admin/audit?limit=30')
  ]);
  if (users.status !== 200) {
    $('ad-users').innerHTML = `<tbody><tr><td>${esc(users.body.error)}</td></tr></tbody>`;
    return;
  }
  const c = sum.body.counts ?? {};
  const n = (role, st) => c[role]?.[st] ?? 0;
  const total = role => Object.values(c[role] ?? {}).reduce((a, b) => a + b, 0);
  $('ad-tiles').innerHTML = [
    ['รออนุมัติ', n('farmer', 'pending') + n('business', 'pending'), 'บัญชี', 'เกษตรกรและผู้ประกอบการ'],
    ['เกษตรกร', total('farmer'), 'ราย', `ใช้งานได้ ${n('farmer', 'active')} ราย`],
    ['ผู้ประกอบการ', total('business'), 'ราย', `ใช้งานได้ ${n('business', 'active')} ราย`],
    ['แอดมิน', total('admin'), 'คน', 'ผู้ดูแลระบบ']
  ].map(([k, v, u, s]) => `<div class="tile"><span class="k">${esc(k)}</span><span class="v">${v} <span class="u">${esc(u)}</span></span><span class="s">${esc(s)}</span></div>`).join('');

  const list = users.body.users;
  $('ad-users').innerHTML = list.length === 0
    ? '<tbody><tr><td class="sub">ไม่มีสมาชิกตามเงื่อนไขนี้</td></tr></tbody>'
    : '<thead><tr><th>ชื่อ</th><th>บทบาท</th><th>ติดต่อ</th><th>สมัครเมื่อ</th><th>สถานะ</th><th></th></tr></thead><tbody>' +
      list.map(u => `<tr><td><b>${esc(u.displayName)}</b></td><td>${esc(ROLES[u.role].name)}</td>` +
        `<td>${esc(u.phone ?? '–')}<div class="sub">${esc(u.email ?? '')}</div></td><td>${isoDateTh(u.createdAt)}</td>` +
        `<td>${statusPill(u.status)}</td><td><button class="btn btn-sm" data-open="${esc(String(u.id))}" type="button">ตรวจสอบ</button></td></tr>`).join('') +
      '</tbody>';

  $('ad-audit').innerHTML = (log.body.entries ?? []).map(e =>
    `<div class="kv"><span class="lbl">${esc(auditText(e))}</span><span class="sub">${isoDateTh(e.createdAt)}</span></div>`).join('') ||
    '<p class="sub">ยังไม่มีรายการ</p>';

  if (selectedId) openUser(selectedId);
}

function auditText(e) {
  if (e.action === 'register') return `${e.targetName} สมัครสมาชิก`;
  if (e.action === 'admin:create') return `${e.actorName} สร้างแอดมิน ${e.targetName}`;
  const st = e.action.startsWith('status:') ? ACCOUNT_STATUS[e.action.slice(7)]?.name : e.action;
  return `${e.actorName} เปลี่ยน ${e.targetName} เป็น${st}${e.detail ? ` (${e.detail})` : ''}`;
}

const MOVE_LABEL = { active: 'อนุมัติ / เปิดใช้งาน', rejected: 'ไม่อนุมัติ', suspended: 'ระงับการใช้งาน' };

async function openUser(id) {
  selectedId = id;
  const r = await api('GET', `/api/admin/users/${encodeURIComponent(id)}`);
  const box = $('ad-detail');
  if (r.status !== 200) { box.hidden = true; return; }
  const u = r.body.user;
  const moves = u.id === me.id ? [] : (STATUS_MOVES[u.status] ?? []);
  box.hidden = false;
  box.innerHTML =
    `<div class="phead"><h2>${esc(u.displayName)}</h2>${statusPill(u.status)}</div>` +
    `<div>${profileRows(u)}</div>` +
    (u.reviewedAt ? `<p class="sub">ตรวจล่าสุด ${isoDateTh(u.reviewedAt)}${u.statusNote ? ` เหตุผล: ${esc(u.statusNote)}` : ''}</p>` : '') +
    (moves.length
      ? `<div class="field"><label for="ad-note">เหตุผล (ต้องกรอกเมื่อไม่อนุมัติหรือระงับ)</label><input type="text" id="ad-note" maxlength="300"></div>` +
        `<div class="note" id="ad-msg" hidden></div>` +
        `<div class="btnrow">${moves.map(s =>
          `<button class="btn btn-sm ${s === 'active' ? 'btn-pri' : 'btn-warn'}" data-move="${s}" type="button">${MOVE_LABEL[s]}</button>`).join('')}</div>`
      : '');
}

function bindAdmin() {
  $('ad-role').innerHTML = options([['', 'ทุกบทบาท'], ...Object.entries(ROLES).map(([k, r]) => [k, r.name])]);
  $('ad-status').innerHTML = options([['', 'ทุกสถานะ'], ...Object.entries(ACCOUNT_STATUS).map(([k, s]) => [k, s.name])], 'pending');
  $('ad-role').addEventListener('change', loadAdmin);
  $('ad-status').addEventListener('change', loadAdmin);

  $('ad-users').addEventListener('click', e => {
    const id = e.target.closest('[data-open]')?.dataset.open;
    if (id) openUser(id).then(() => $('ad-detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  });

  $('ad-detail').addEventListener('click', async e => {
    const status = e.target.closest('[data-move]')?.dataset.move;
    if (!status) return;
    const r = await api('POST', `/api/admin/users/${encodeURIComponent(selectedId)}/status`, { status, note: $('ad-note')?.value ?? '' });
    if (r.status !== 200) return note($('ad-msg'), r.body.error);
    loadAdmin();
  });

  $('ad-new').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const input = { role: 'admin', ...Object.fromEntries(new FormData(form).entries()) };
    const v = validateRegistration(input, { allowAdmin: true });
    if (!v.ok) return showErrors(form, v.errors);
    const r = await api('POST', '/api/admin/admins', input);
    if (r.status !== 201) {
      showErrors(form, r.body.errors ?? {});
      return note($('n-msg'), r.body.error);
    }
    showErrors(form, {});
    form.reset();
    note($('n-msg'), `สร้างบัญชีแอดมิน ${r.body.user.displayName} แล้ว`, 'note-ok');
    loadAdmin();
  });
}

/* ---------- เริ่มต้น ---------- */

bindLogin();
bindRegister();
bindAdmin();
window.addEventListener('hashchange', route);
await refreshMe();
route();
