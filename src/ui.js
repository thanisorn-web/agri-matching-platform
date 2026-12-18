/**
 * การวาดหน้าจอและการผูก event ทั้งหมด
 * ไฟล์นี้เป็นที่เดียวที่แตะ DOM ตรรกะของแบบจำลองอยู่ใน engine.js
 */

import {
  PRODUCTS, PROV, RULES, DEFAULTS, DEFAULT_WEIGHTS, ONTOLOGY_MAP, makeFarms, makeBuyers,
  todayISO, addDays, latLonToXY
} from './data.js';
import { farmCsvTemplate, farmsFromCsv, backupJson, restoreJson, planCsv } from './io.js';
import {
  STATUS, shipmentOf, dispatchTrip, arriveTrip, setProblem, shipmentSummary, farmDeleteImpact, removeFarm
} from './shipment.js';
import { fmt, esc, thDateFull, pairKey } from './format.js';
import { createTerrainMap } from './terrain-map.js';
import { save, clearStore } from './store.js';
import { currentPlan, currentPlanIndex, selectedFarm, selectedBuyer } from './state.js';
import { canSee, ownsFarm, ownsBuyer, mergeMembers, callApi, backend } from './members.js';
import { ROLES, ACCOUNT_STATUS } from './register.js';
import {
  solve, topsis, recommendPlans, prodOf, harvestDate, supplyTons, tripCost, seedPassProbability, windowStart
} from './engine.js';

const $ = id => document.getElementById(id);
const VIEWS = ['market', 'farmer', 'buyer', 'admin', 'db'];
const PARAM_FIELDS = [
  ['p-grid', 'grid', true], ['p-scen', 'scen', true],
  ['p-alpha', 'alpha', false], ['p-beta', 'beta', false],
  ['p-cap', 'cap', false], ['p-cv', 'cv', false],
  ['p-tb', 'tripBase', true], ['p-tk', 'tripKm', true]
];

let S = null;

/* ---------- ดาวน์โหลดไฟล์ ---------- */

/**
 * เสนอไฟล์ให้ผู้ใช้ดาวน์โหลด
 * บนหน้าออนไลน์ใช้ความสามารถ downloads ของแพลตฟอร์ม ถ้าไม่มีให้ใช้ลิงก์ดาวน์โหลดของเบราว์เซอร์
 * คืนข้อความสถานะภาษาไทย
 */
async function offerDownload(filename, data) {
  const host = globalThis.claude;
  if (host?.use) {
    try {
      const dl = await host.use('downloads');
      if (dl) {
        await dl.save({ filename, data });
        return `บันทึกไฟล์ ${filename} แล้ว`;
      }
    } catch (e) {
      if (e?.code === 'declined') return 'ยกเลิกการบันทึกไฟล์';
      if (e?.code === 'rate_limited') return 'มีหน้าต่างบันทึกไฟล์เปิดอยู่ ลองอีกครั้งในอีกสักครู่';
    }
  }
  // หน้าที่ฝังอยู่ในกรอบ (เช่น ลิงก์ออนไลน์) ดาวน์โหลดด้วยลิงก์ไม่ได้ จึงวางข้อมูลไว้ให้คัดลอกแทน
  if (globalThis.self !== globalThis.top) {
    $('io-paste').value = data;
    return 'ดาวน์โหลดไม่ได้ในหน้านี้ ข้อมูลอยู่ในช่องด้านบนแล้ว คัดลอกไปวางใน Excel หรือไฟล์ข้อความได้';
  }
  try {
    const url = URL.createObjectURL(new Blob([data], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return `ดาวน์โหลด ${filename} แล้ว`;
  } catch {
    return 'ดาวน์โหลดไม่ได้ในหน้านี้';
  }
}

const isoDate = iso => thDateFull(new Date(`${iso}T00:00:00Z`));

/* ---------- ตัวช่วยสร้าง HTML ---------- */

const tile = (k, v, u, s) =>
  `<div class="tile"><span class="k">${esc(k)}</span>` +
  `<span class="v">${v} <span class="u">${esc(u)}</span></span><span class="s">${esc(s)}</span></div>`;

const kv = (k, v) => `<div class="kv"><span class="lbl">${esc(k)}</span><b>${v}</b></div>`;

const options = (list, selected) => list
  .map(([value, label]) =>
    `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`)
  .join('');

/* ---------- วงจรหลัก ---------- */

function recompute() {
  S.result = solve(S);
  S.planSel = null;
  save(S);
  renderAll();
}

function renderAll() {
  renderAccount();
  renderHeader();
  renderMarket();
  renderFarmer();
  renderBuyer();
  renderAdmin();
  renderDatabase();
}

/* ---------- สมาชิกและสิทธิ์ตามบทบาท (src/members.js) ---------- */

/** หน้าที่ผู้ใช้นี้เปิดได้ เกษตรกรที่ยังไม่มีแปลงในตลาดไม่เห็นหน้าเกษตรกร */
function visibleViews() {
  const v = S.viewer;
  return VIEWS.filter(view => canSee(v, view) &&
    !(view === 'farmer' && !S.farms.some(f => ownsFarm(v, f))) &&
    !(view === 'buyer' && !S.buyers.some(b => ownsBuyer(v, b))));
}

function renderAccount() {
  const v = S.viewer;
  const views = visibleViews();
  for (const view of VIEWS) $(`tab-${view}`).hidden = !views.includes(view);
  // มีหน้าเดียวก็ไม่ต้องแสดงแถบเมนู
  $('tabs').hidden = views.length <= 1;
  // รันรอบจับคู่และค่าเป้าหมาย f1–f4 เป็นงานของแอดมิน ผู้ใช้ทั่วไปดูสรุปในหน้าตลาดแทน
  $('run').hidden = !canSee(v, 'admin');
  $('statband').hidden = !canSee(v, 'admin');
  const own = v.mode === 'farmer' || v.mode === 'business';
  for (const id of ['f-add', 'f-del', 'b-add', 'b-del']) $(id).hidden = own;

  if (v.mode === 'demo') {
    $('acct').innerHTML = '<span class="sub">โหมดสาธิต</span>';
  } else if (!v.user) {
    // หน้าออนไลน์รู้ตัวตนจากบัญชี Claude แล้ว เหลือแค่สมัคร
    $('acct').innerHTML = (backend === 'cloud' ? '' : '<a class="btn btn-sm" href="./account.html#login">เข้าสู่ระบบ</a>') +
      '<a class="btn btn-sm btn-pri" href="./account.html#register">สมัครสมาชิก</a>';
  } else {
    const st = ACCOUNT_STATUS[v.user.status];
    $('acct').innerHTML =
      `<a class="acct-me" href="./account.html#${v.mode === 'admin' ? 'admin' : 'me'}">` +
      `<b>${esc(v.user.displayName)}</b><span class="sub">${esc(ROLES[v.user.role].name)}` +
      (v.user.status !== 'active' ? ` · ${esc(st.name)}` : '') + '</span></a>' +
      (backend === 'cloud' ? '' : '<button class="btn btn-sm" type="button" id="acct-out">ออกจากระบบ</button>');
  }

  $('m-demo').hidden = backend !== 'local';
  const notice = {
    pending: ['note-warn', 'บัญชีของคุณรอแอดมินอนุมัติ เมื่ออนุมัติแล้วรายการของคุณจะขึ้นในตลาดและเข้ารอบจับคู่'],
    farmer: ['note-ok', 'แปลงของคุณอยู่ในตลาดแล้ว กดที่การ์ดที่มีป้าย "ของคุณ" หรือแท็บเกษตรกร เพื่อแจ้งวันหัวปลีออกและราคา'],
    business: ['note-ok', 'ความต้องการซื้อของคุณอยู่ในตลาดแล้ว ดูแผนจัดซื้อได้ที่แท็บผู้ซื้อ']
  }[v.mode];
  $('m-notice').hidden = !notice;
  if (notice) { $('m-notice').className = `note ${notice[0]}`; $('m-notice').textContent = notice[1]; }

  // ปุ่มบนแบนเนอร์เปลี่ยนตามบทบาท
  const cta = {
    guest: '<a class="btn btn-lg btn-pri" href="./account.html#register">สมัครเพื่อลงขายผลผลิต</a>',
    pending: '<a class="btn btn-lg btn-pri" href="./account.html#me">ดูสถานะบัญชี</a>',
    business: '<button class="btn btn-lg btn-pri" type="button" data-goto="buyer">ดูแผนจัดซื้อของฉัน</button>'
  }[v.mode] ?? '<button class="btn btn-lg btn-pri" type="button" data-goto="farmer">ลงขายผลผลิต</button>';
  $('m-cta').innerHTML = cta + '<a class="btn btn-lg btn-light" href="#m-listings">ดูผลผลิตที่พร้อมขาย</a>';
}

/** แผงอนุมัติสมาชิกในหน้าแอดมิน อนุมัติแล้วรายการขึ้นตลาดและเข้ารอบจับคู่ทันที */
let membersBusy = false;
async function renderMembers() {
  const box = $('a-members');
  box.hidden = S.viewer.mode !== 'admin';
  if (box.hidden || membersBusy) return;
  membersBusy = true;
  const r = await callApi('GET', '/api/admin/users?status=pending');
  membersBusy = false;
  const list = r.body.users ?? [];
  $('a-memsum').textContent = `${list.length} บัญชี`;
  $('a-memtable').innerHTML = list.length === 0
    ? '<tbody><tr><td class="sub">ไม่มีบัญชีที่รออนุมัติ</td></tr></tbody>'
    : '<thead><tr><th>ชื่อ</th><th>บทบาท</th><th>สมัครเมื่อ</th><th></th></tr></thead><tbody>' +
      list.map(u => `<tr><td><b>${esc(u.displayName)}</b><div class="sub">${esc(u.phone ?? '')}</div></td>` +
        `<td>${esc(ROLES[u.role].name)}</td><td>${esc(thDateFull(new Date(u.createdAt)))}</td>` +
        `<td><div class="acts"><button class="btn btn-sm btn-pri" type="button" data-approve="${esc(String(u.id))}">อนุมัติ</button>` +
        `<a class="btn btn-sm" href="./account.html#admin">ดูรายละเอียด</a></div></td></tr>`).join('') +
      '</tbody>';
}

async function approveMember(id) {
  const r = await callApi('POST', `/api/admin/users/${encodeURIComponent(id)}/status`, { status: 'active' });
  const msg = $('a-memmsg');
  msg.hidden = false;
  if (r.status !== 200) { msg.className = 'note note-warn'; msg.textContent = r.body.error; return; }
  const market = await callApi('GET', '/api/market');
  if (market.status === 200) mergeMembers(S, market.body);
  msg.className = 'note note-ok';
  msg.textContent = `อนุมัติ ${r.body.user.displayName} แล้ว รายการขึ้นหน้าตลาดและรันรอบจับคู่ใหม่ให้แล้ว`;
  recompute();
  renderMembers();
}

/* ---------- แถบสรุปด้านบน ---------- */

function renderHeader() {
  const p = currentPlan(S);
  const demand = S.buyers.reduce((a, b) => a + b.demand, 0);
  $('hd-match').textContent = p ? `${fmt(p.matched)} / ${fmt(demand)} ตัน` : '–';
  $('hd-f1').textContent = p ? `${fmt(p.f1, 1)} ชม.` : '–';
  $('hd-f2').textContent = p ? `${fmt(p.f2)}%` : '–';
  $('hd-f3').textContent = p ? `${fmt(p.f3 / 1000)}k บาท` : '–';
  $('hd-f4').textContent = p ? `${fmt(p.f4, 1)} ตัน` : '–';
}

/* ---------- หน้าตลาดผลผลิต ---------- */

const CHIPS = [
  ['all', 'ทั้งหมด', () => true],
  ...Object.keys(PRODUCTS).map(k => [k, PRODUCTS[k].name, f => f.product === k]),
  ['gap', 'เฉพาะ GAP', f => Boolean(f.gap)]
];
let marketChip = 'all';
let marketProv = 'all';

/** ไอคอนใบไม้ แสดงเมื่อไม่มีภาพตัวอย่างหรือโหลดภาพไม่ได้ (ภาพจะทับไอคอนนี้) */
const LEAF = '<svg class="pleaf" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/>' +
  '<path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>';

const mini = (k, v, u) =>
  `<div class="mini"><span class="k">${esc(k)}</span><span class="v">${v} <span class="u">${esc(u)}</span></span></div>`;

function renderMarket() {
  const plan = currentPlan(S);
  const demand = S.buyers.reduce((a, b) => a + b.demand, 0);
  const maxPrice = S.buyers.length ? Math.max(...S.buyers.map(b => b.maxPrice)) : 0;
  const provinces = new Set(S.farms.map(f => f.province)).size;
  $('m-overview').innerHTML =
    mini('ผู้ซื้อต้องการรวม', fmt(demand), 'ตัน') +
    mini('แปลงที่ลงขาย', fmt(S.farms.length), 'แปลง') +
    mini('ราคารับซื้อสูงสุด', fmt(maxPrice, 2), 'บ./กก.') +
    mini('จังหวัด', fmt(provinces), 'จังหวัด');

  $('m-chips').innerHTML = CHIPS.map(([id, label]) =>
    `<button type="button" class="chip" data-chip="${esc(id)}" aria-pressed="${id === marketChip}">${esc(label)}</button>`
  ).join('');

  const provs = [...new Set(S.farms.map(f => f.province))].sort((a, b) => a.localeCompare(b, 'th'));
  if (marketProv !== 'all' && !provs.includes(marketProv)) marketProv = 'all';
  $('m-prov').innerHTML = options([['all', 'ทุกจังหวัด'], ...provs.map(p => [p, p])], marketProv);

  const chipTest = (CHIPS.find(c => c[0] === marketChip) ?? CHIPS[0])[2];
  const test = f => chipTest(f) && (marketProv === 'all' || f.province === marketProv);
  const soldOf = id => plan ? plan.alloc.filter(a => a.f.id === id).reduce((t, a) => t + a.q, 0) : 0;
  const farms = S.farms.filter(test)
    .map(f => ({ f, h: harvestDate(f), sold: soldOf(f.id) }))
    .sort((a, b) => a.h - b.h);
  const tons = farms.reduce((t, x) => t + supplyTons(x.f), 0);
  $('m-count').textContent = farms.length
    ? `พบ ${fmt(farms.length)} แปลง รวมประมาณ ${fmt(tons, 1)} ตัน` : '';

  $('m-farms').innerHTML = farms.length
    ? farms.map(({ f, h, sold }) =>
      `<button type="button" class="pcard" data-farm="${esc(f.id)}">` +
      `<span class="pimg p-${esc(f.product)}">` +
      (prodOf(f).image
        ? `<img src="${esc(prodOf(f).image)}" alt="${esc(`ภาพตัวอย่าง${prodOf(f).name}`)}" loading="lazy" onerror="this.remove()">`
        : '') +
      LEAF + (f.gap ? '<span class="badge">รับรอง GAP</span>' : '') +
      (f.member ? `<span class="badge badge-r">${f.ownerId === S.viewer.user?.id ? 'ของคุณ' : 'สมาชิก'}</span>` : '') + '</span>' +
      `<span class="pbody"><span class="sub">${esc(prodOf(f).name)}</span>` +
      `<b class="pname">${esc(f.name)}</b>` +
      `<span class="sub">${esc(`${f.district} จ.${f.province}`)}</span>` +
      `<span class="prow"><span class="pask"><span class="sub">ราคาที่ขอ</span><span><b class="price">${fmt(f.ask, 2)}</b> <span class="sub">บ./กก.</span></span></span>` +
      `<span class="pqty"><span class="sub">ปริมาณ</span><b>~${fmt(supplyTons(f), 1)} ตัน</b></span></span>` +
      `<span class="tags"><span class="pill p-warn">เก็บได้ ${esc(thDateFull(h))}</span>` +
      (sold > 0 ? `<span class="pill p-ok">จับคู่แล้ว ${fmt(sold, 1)} ตัน</span>` : '') +
      `</span></span></button>`).join('')
    : '<p class="empty">ไม่มีผลผลิตที่ตรงกับตัวกรองนี้ ลองเลือก "ทั้งหมด" หรือ "ทุกจังหวัด"</p>';

  $('m-buyers').innerHTML = S.buyers.map(b => {
    const got = plan ? plan.alloc.filter(a => a.b.id === b.id).reduce((t, a) => t + a.q, 0) : 0;
    const tags = [
      b.needGap ? 'ต้องมี GAP' : 'ไม่บังคับ GAP',
      b.needLarge ? 'ผลใหญ่' : '',
      b.needSeedless ? 'ไม่มีเม็ด' : ''
    ].filter(Boolean);
    const pct = b.demand > 0 ? Math.min(100, (got / b.demand) * 100) : 0;
    return `<div class="panel bcard">` +
      `<div class="bhead"><h3>${esc(b.name)}${b.member ? ` <span class="pill p-ok">${b.ownerId === S.viewer.user?.id ? 'ของคุณ' : 'สมาชิก'}</span>` : ''}</h3><b class="bprice">≤ ${fmt(b.maxPrice, 2)} บ./กก.</b></div>` +
      `<span class="sub">${esc(b.place)} · ${esc(prodOf(b).name)}</span>` +
      `<p>${esc(b.use)}</p>` +
      `<span class="tags">${tags.map(t => `<span class="pill p-mut">${esc(t)}</span>`).join('')}</span>` +
      `<div class="meter" aria-hidden="true"><i style="width:${pct.toFixed(0)}%"></i></div>` +
      `<div class="bfoot"><span>ต้องการ <b>${fmt(b.demand)} ตัน</b> · จับคู่ได้ ${fmt(got, 1)} ตัน</span>` +
      `<button type="button" class="btn btn-sm btn-line" data-buyer="${esc(b.id)}">ดูแผนจัดซื้อ</button></div></div>`;
  }).join('');
}

/* ---------- หน้าเกษตรกร ---------- */

function renderFarmer() {
  const f = selectedFarm(S);
  $('f-delbox').hidden = true;

  $('f-pick').innerHTML = options(S.farms.filter(x => ownsFarm(S.viewer, x)).map(x => [x.id, `${x.name} · ${x.district}`]), f.id);
  $('f-prov').innerHTML = options(Object.keys(PROV).map(p => [p, p]), f.province);
  $('f-prod').innerHTML = options(Object.keys(PRODUCTS).map(k => [k, PRODUCTS[k].name]), f.product);
  $('f-name').value = f.name;
  $('f-dist').value = f.district;
  $('f-area').value = f.area;
  $('f-price').value = f.ask;
  $('f-flower').value = f.flower;
  $('f-size').value = f.size;
  $('f-seed').value = f.seed;
  $('f-gap').checked = Boolean(f.gap);
  if (document.activeElement !== $('f-geo')) {
    $('f-geo').value = Number.isFinite(f.lat) && Number.isFinite(f.lon) ? `${f.lat}, ${f.lon}` : '';
  }
  $('f-geohint').textContent = Number.isFinite(f.lat)
    ? 'ใช้พิกัดจริงของแปลงในการคำนวณระยะทาง'
    : 'ยังไม่มีพิกัด ระบบใช้จุดกลางจังหวัดแทน ระยะทางจึงคลาดเคลื่อนได้';

  $('f-harvest').textContent =
    `ครบอายุ ${prodOf(f).ageDays} วัน วันที่ ${thDateFull(harvestDate(f))}`;
  $('f-seedhint').textContent =
    `โอกาสผ่านการสุ่มตรวจ 10 เครือ ${fmt(seedPassProbability(f) * 100, 1)}% · ` +
    `เกณฑ์ขั้นต่ำ ${fmt((1 - S.p.alpha) * 100)}%`;
  $('f-supply').innerHTML =
    `<b>${esc(prodOf(f).name)}</b> · ประมาณการผลผลิต <b>${fmt(supplyTons(f), 1)} ตัน</b> ` +
    `จากเนื้อที่ ${fmt(f.area)} ไร่ คูณผลผลิตต่อไร่พยากรณ์ ${fmt(prodOf(f).yieldRai, 2)} ตัน/ไร่`;

  const plan = currentPlan(S);
  const mine = plan ? plan.alloc.filter(a => a.f.id === f.id) : [];
  const total = mine.reduce((a, b) => a + b.q, 0);

  $('f-offersum').textContent = mine.length
    ? `รวม ${fmt(total, 1)} ตัน เป็นเงิน ${fmt(total * f.ask * 1000)} บาท`
    : 'ยังไม่มีผู้รับซื้อในรอบนี้';

  $('f-offers').innerHTML = mine.length
    ? '<thead><tr><th>ผู้รับซื้อ</th><th class="r">ตัน</th><th class="r">กม.</th>' +
      '<th class="r">เที่ยว</th><th class="r">เป็นเงิน</th><th>การตอบรับ</th></tr></thead><tbody>' +
      mine.map(a => {
        const k = pairKey(f.id, a.b.id);
        const sh = shipmentOf(S, a);
        const started = sh.done > 0 || sh.status === 'transit' || sh.status === 'delivered';
        const actions = started
          ? `<span class="pill p-${STATUS[sh.status].tone}">${esc(STATUS[sh.status].label)} ${sh.done}/${sh.trips} เที่ยว</span>`
          : S.accepted[k]
          ? `<span class="pill p-ok">ยืนยันแล้ว · ล็อกในแผน</span> <button class="btn btn-sm" data-un="${esc(k)}">ยกเลิก</button>`
          : `<button class="btn btn-sm btn-pri" data-acc="${esc(k)}" data-q="${a.q}">ยอมรับ</button> ` +
            `<button class="btn btn-sm btn-warn" data-rej="${esc(k)}">ปฏิเสธ</button>`;
        return `<tr><td>${esc(a.b.name)}<div class="sub">${esc(a.b.place)}</div></td>` +
          `<td class="r num">${fmt(a.q, 1)}</td><td class="r num">${fmt(a.km)}</td>` +
          `<td class="r num">${a.trips}</td><td class="r num">${fmt(a.q * f.ask * 1000)}</td>` +
          `<td><div class="acts">${actions}</div></td></tr>`;
      }).join('') + '</tbody>'
    : '<tbody><tr><td class="sub">ยังไม่ถูกจับคู่ในรอบนี้ ดูเหตุผลในตารางด้านล่าง ' +
      'หรือลองปรับราคาและสถานะ GAP</td></tr></tbody>';

  const rejects = S.result ? S.result.rejected.filter(r => r.f.id === f.id) : [];
  $('f-rejects').innerHTML = rejects.length
    ? '<thead><tr><th>ผู้รับซื้อ</th><th>กฎ</th><th>เหตุผล</th>' +
      '<th class="r">ต้นทุน / เพดาน</th><th></th></tr></thead><tbody>' +
      rejects.map(r => {
        const k = pairKey(f.id, r.b.id);
        const undo = r.rule === 'R0'
          ? `<button class="btn btn-sm" data-un="${esc(k)}">เปิดรับอีกครั้ง</button>` : '';
        return `<tr><td>${esc(r.b.name)}</td>` +
          `<td><span class="pill p-crit code">${r.rule}</span></td>` +
          `<td>${esc(RULES[r.rule])}</td>` +
          `<td class="r num">${fmt(r.landed, 2)} / ${fmt(r.b.maxPrice, 2)}</td>` +
          `<td>${undo}</td></tr>`;
      }).join('') + '</tbody>'
    : '<tbody><tr><td class="sub">ผ่านเกณฑ์ของผู้รับซื้อทุกรายในระบบ</td></tr></tbody>';
}

/* ---------- หน้าผู้ประกอบการ ---------- */

function renderBuyer() {
  const b = selectedBuyer(S);

  $('b-pick').innerHTML = options(S.buyers.filter(x => ownsBuyer(S.viewer, x)).map(x => [x.id, x.name]), b.id);
  $('b-bname').value = b.name;
  $('b-demand').value = b.demand;
  $('b-max').value = b.maxPrice;
  $('b-due').value = b.due;
  $('b-from').value = windowStart(b).toISOString().slice(0, 10);
  $('b-gap').checked = Boolean(b.needGap);
  $('b-large').checked = Boolean(b.needLarge);
  $('b-seed').checked = Boolean(b.needSeedless);
  $('b-name').textContent = b.name;
  $('b-meta').textContent =
    `${b.place} · ต้องการ ${fmt(b.demand)} ตัน รับของ ` +
    `${thDateFull(windowStart(b))} ถึง ${isoDate(b.due)} · ${b.use}`;

  const plan = currentPlan(S);
  if (!plan) return;

  const rows = plan.alloc.filter(a => a.b.id === b.id);
  const got = rows.reduce((a, r) => a + r.q, 0);
  const trips = rows.reduce((a, r) => a + r.trips, 0);
  const km = rows.reduce((a, r) => a + r.km * r.trips, 0);
  const freight = rows.reduce((a, r) => a + tripCost(S.p, r.km) * r.trips, 0);
  const goods = rows.reduce((a, r) => a + r.f.ask * 1000 * r.q, 0);
  const landedAvg = got > 0 ? (goods + freight) / (got * 1000) : 0;
  const confirmed = rows.reduce((a, r) => a + (S.accepted[pairKey(r.f.id, b.id)] ? r.q : 0), 0);

  $('b-tiles').innerHTML =
    tile('ความต้องการรอบนี้', fmt(b.demand), 'ตัน', b.use.split(' ')[0]) +
    tile('จับคู่ได้', fmt(got, 1), 'ตัน',
      got >= b.demand - 0.05 ? 'ครบตามต้องการ' : `ขาดอีก ${fmt(b.demand - got, 1)} ตัน`) +
    tile('ผู้ขายยืนยันแล้ว', fmt(confirmed, 1), 'ตัน', `${rows.length} รายในแผน`) +
    tile('ต้นทุนเฉลี่ยถึงโรงงาน', fmt(landedAvg, 2), 'บาท/กก.', `เพดานรับซื้อ ${fmt(b.maxPrice, 2)}`) +
    tile('ค่าขนส่งรวม', fmt(freight), 'บาท', `${trips} เที่ยว · ${fmt(km)} กม.`);

  renderPlanPicker();

  $('b-plantag').textContent =
    `คัดมาจาก ${S.result.front.length} ทางเลือก · แถบยิ่งยาวยิ่งดี · ตัวเลขเทียบกับแผนสมดุล`;

  $('b-plan').innerHTML = rows.length
    ? '<thead><tr><th>ผู้ขาย</th><th class="r">ตัน</th><th class="r">ราคา ณ สวน</th>' +
      '<th class="r">กม.</th><th class="r">เที่ยว</th><th class="r">ถึงโรงงาน</th>' +
      '<th>สถานะ</th></tr></thead><tbody>' +
      rows.map(r => {
        const acc = S.accepted[pairKey(r.f.id, b.id)];
        return `<tr><td>${esc(r.f.name)}<div class="sub">` +
          `${esc(`${r.f.district} ${r.f.province}`)}${r.f.gap ? ' · GAP' : ''}</div></td>` +
          `<td class="r num">${fmt(r.q, 1)}</td><td class="r num">${fmt(r.f.ask, 2)}</td>` +
          `<td class="r num">${fmt(r.km)}</td><td class="r num">${r.trips}</td>` +
          `<td class="r num">${fmt(r.landed, 2)}</td>` +
          `<td><span class="pill ${acc ? 'p-ok' : 'p-warn'}">${acc ? 'ยืนยันแล้ว' : 'รอยืนยัน'}</span></td></tr>`;
      }).join('') +
      `<tr class="tot"><td>รวม</td><td class="r num">${fmt(got, 1)}</td><td></td>` +
      `<td class="r num">${fmt(km)}</td><td class="r num">${trips}</td>` +
      `<td class="r num">${fmt(landedAvg, 2)}</td><td></td></tr></tbody>`
    : '<tbody><tr><td class="sub">ไม่มีผู้ขายที่ผ่านเกณฑ์ของโรงงานนี้ในรอบนี้</td></tr></tbody>';

  const shortQ = b.demand - got;
  const rejects = S.result.rejected.filter(r => r.b.id === b.id);
  const byRule = new Map();
  for (const r of rejects) {
    const e = byRule.get(r.rule) ?? { n: 0, t: 0 };
    e.n += 1; e.t += supplyTons(r.f);
    byRule.set(r.rule, e);
  }
  const reasons = [...byRule.entries()]
    .sort((a, c) => c[1].t - a[1].t)
    .map(([k, v]) => `${k} ${RULES[k]} (${v.n} ราย ${fmt(v.t)} ตัน)`)
    .join(' · ');

  $('b-short').innerHTML = shortQ > 0.05
    ? `<div class="note note-warn"><b>ยังขาดอีก ${fmt(shortQ, 1)} ตัน</b><br>` +
      `ผู้ขายที่เหลือถูกตัดออกด้วยกฎ ${esc(reasons)}</div>`
    : `<div class="note note-ok"><b>จับคู่ได้ครบตามความต้องการ</b> ` +
      `ผู้ขายที่ถูกตัดออกด้วยกฎต่าง ๆ มี ${rejects.length} ราย</div>`;

  const totalW = (S.w.time + S.w.fair + S.w.cost + S.w.risk) || 1;
  for (const [field, id] of [['time', 'w-time'], ['fair', 'w-fair'], ['cost', 'w-cost'], ['risk', 'w-risk']]) {
    $(id).value = S.w[field];
    $(`${id}-v`).textContent = `${Math.round((S.w[field] / totalW) * 100)}%`;
  }

  $('b-fvals').innerHTML =
    kv('f1 เวลาขนส่งรวม', `${fmt(plan.f1, 1)} ชม.`) +
    kv('f2 แปลงที่ผ่านเกณฑ์แต่ไม่ได้ขาย', `${fmt(plan.f2)}%`) +
    kv('ระยะทางรวม', `${fmt(plan.km)} กม.`) +
    kv('f3 ต้นทุนรวม', `${fmt(plan.f3)} บาท`) +
    kv('f4 CVaR ขาดส่ง', `${fmt(plan.f4, 1)} ตัน`) +
    kv('คะแนน TOPSIS', `${fmt(S.result.scores[currentPlanIndex(S)] * 100, 1)}%`);

  renderShipping();
}

/* ---------- การ์ดเลือกแผน ---------- */

const PLAN_INFO = {
  balanced: { name: 'สมดุล', desc: 'ดีที่สุดเมื่อชั่งทุกด้านตามน้ำหนักความสำคัญที่ตั้งไว้' },
  cheap:    { name: 'ประหยัดที่สุด', desc: 'ต้นทุนรวมต่ำที่สุด แลกกับเวลาขนส่งที่นานขึ้น' },
  fast:     { name: 'เร็วที่สุด', desc: 'เวลาขนส่งรวมสั้นที่สุด ผลผลิตถึงโรงงานสดกว่า' },
  safe:     { name: 'เสี่ยงน้อยที่สุด', desc: 'โอกาสขาดส่งต่ำที่สุดเมื่อผลผลิตออกน้อยกว่าคาด' }
};
const PLAN_ICON = {
  balanced: '<path d="M12 4v16M5 8h14M5 8l-3 6a3 3 0 0 0 6 0zM19 8l-3 6a3 3 0 0 0 6 0zM8 20h8"/>',
  cheap:    '<circle cx="12" cy="12" r="8"/><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.4 0-2.5.8-2.5 2s1.1 1.6 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2c-1 0-2-.5-2.5-1.5M12 6.5V8M12 16v1.5"/>',
  fast:     '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  safe:     '<path d="M12 3 5 6v5c0 4.5 3 8.2 7 10 4-1.8 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/>'
};
const planIcon = kind =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" ` +
  `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PLAN_ICON[kind]}</svg>`;

/** ตัววัดสามด้านบนการ์ดแผน ค่าน้อยดีกว่าทุกตัว */
const PLAN_METRICS = [
  { key: 'f3', label: 'ต้นทุนรวม', val: v => `${fmt(v)} บาท`, diff: d => `${fmt(Math.abs(d))} บาท`, better: 'ถูกกว่า', worse: 'แพงกว่า', eps: 1 },
  { key: 'f1', label: 'เวลาขนส่งรวม', val: v => `${fmt(v, 1)} ชม.`, diff: d => `${fmt(Math.abs(d), 1)} ชม.`, better: 'เร็วกว่า', worse: 'ช้ากว่า', eps: 0.05 },
  { key: 'f4', label: 'เสี่ยงขาดส่ง', val: v => `${fmt(v, 1)} ตัน`, diff: d => `${fmt(Math.abs(d), 1)} ตัน`, better: 'น้อยกว่า', worse: 'มากกว่า', eps: 0.05 }
];

/** การ์ดแผนแนะนำ แผนสมดุลขึ้นก่อน ทุกตัวเลขของแผนอื่นเทียบกับแผนสมดุล */
function renderPlanPicker() {
  const F = S.result?.front ?? [];
  if (!F.length) { $('b-plans').innerHTML = ''; $('b-allplans').innerHTML = ''; return; }
  const cur = currentPlanIndex(S);
  const base = F[S.result.best];
  const range = Object.fromEntries(PLAN_METRICS.map(m => {
    const vs = F.map(p => p[m.key]);
    return [m.key, [Math.min(...vs), Math.max(...vs)]];
  }));
  // แถบยาวคือดี วัดจากตำแหน่งของแผนระหว่างค่าดีที่สุดกับแย่ที่สุดบน front
  const good = (key, v) => {
    const [lo, hi] = range[key];
    return hi - lo < 1e-9 ? 1 : 1 - (v - lo) / (hi - lo);
  };

  $('b-plans').innerHTML = recommendPlans(S.result).map(({ i, kinds }) => {
    const plan = F[i];
    const main = kinds[0];
    const isRec = kinds.includes('balanced');
    const on = i === cur;
    const also = kinds.slice(1).map(k => `<span class="pill p-mut">${esc(PLAN_INFO[k].name)}ด้วย</span>`).join('');
    const metrics = PLAN_METRICS.map(m => {
      const d = plan[m.key] - base[m.key];
      const cmp = isRec ? '<span class="cmp" aria-hidden="true">&nbsp;</span>'
        : Math.abs(d) < m.eps ? '<span class="cmp down">เท่ากับแผนสมดุล</span>'
        : `<span class="cmp ${d < 0 ? 'up' : 'down'}">${d < 0 ? m.better : m.worse} ${m.diff(d)}</span>`;
      return `<span class="pm"><span class="pm-l">${esc(m.label)}</span><b class="num">${m.val(plan[m.key])}</b>` +
        `<span class="pm-bar" aria-hidden="true"><i style="width:${Math.round(12 + good(m.key, plan[m.key]) * 88)}%"></i></span>${cmp}</span>`;
    }).join('');
    return `<button type="button" class="plan plan-${main}" data-plan="${i}" aria-pressed="${on}">` +
      `<span class="plan-h"><span class="plan-ic">${planIcon(main)}</span><b>${esc(PLAN_INFO[main].name)}</b>` +
      `${isRec ? '<span class="pill p-ok">แนะนำ</span>' : ''}</span>` +
      `<span class="plan-d">${esc(PLAN_INFO[main].desc)}</span>` +
      (also ? `<span class="plan-also">${also}</span>` : '') +
      `<span class="plan-m">${metrics}</span>` +
      `<span class="plan-cta">${on ? '✓ ใช้แผนนี้อยู่' : 'เลือกแผนนี้'}</span></button>`;
  }).join('');

  // รายการทุกแผนบน front สำหรับคนที่อยากเลือกเอง เรียงจากคะแนนรวมสูงไปต่ำ
  const scores = S.result.scores;
  const order = F.map((_, i) => i).sort((a, c) => scores[c] - scores[a]);
  $('b-allsum').textContent = `ดูทางเลือกทั้งหมด ${F.length} แผน`;
  $('b-allplans').innerHTML =
    '<thead><tr><th>อันดับ</th><th class="r">ต้นทุนรวม (บาท)</th><th class="r">เวลาขนส่ง (ชม.)</th>' +
    '<th class="r">เสี่ยงขาดส่ง (ตัน)</th><th class="r">คะแนนรวม</th><th></th></tr></thead><tbody>' +
    order.map((i, rank) => {
      const p = F[i];
      return `<tr data-plan="${i}"${i === cur ? ' class="sel"' : ''}><td class="num">${rank + 1}</td>` +
        `<td class="r num">${fmt(p.f3)}</td><td class="r num">${fmt(p.f1, 1)}</td>` +
        `<td class="r num">${fmt(p.f4, 1)}</td><td class="r num">${fmt(scores[i] * 100)}%</td>` +
        `<td class="r">${i === cur ? '<span class="pill p-ok">ใช้อยู่</span>' : '<button type="button" class="btn btn-sm">เลือก</button>'}</td></tr>`;
    }).join('') + '</tbody>';
}

/* ---------- ติดตามการขนส่ง ---------- */

const PROBLEMS = ['รถเสียระหว่างทาง', 'ผลผลิตไม่ผ่านตรวจคุณภาพ', 'ผลผลิตไม่พอตามที่ตกลง', 'ล่าช้าจากสภาพอากาศ'];
const ROUTE_STYLE = {
  planned:   { c: 'var(--ink-3)', w: 1.6, dash: '2 4' },
  ready:     { c: 'var(--ink-2)', w: 2, dash: '7 5' },
  transit:   { c: 'var(--warn)', w: 3, dash: '' },
  delivered: { c: 'var(--accent)', w: 3, dash: '' },
  problem:   { c: 'var(--crit)', w: 3, dash: '' }
};
const thTime = ms => new Date(ms).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const shortName = n => (n.length > 16 ? `${n.slice(0, 15)}…` : n);

function buyerRows() {
  const plan = currentPlan(S);
  const b = selectedBuyer(S);
  return plan ? plan.alloc.filter(a => a.b.id === b.id) : [];
}

function renderShipping() {
  const b = selectedBuyer(S);
  const rows = buyerRows();
  const now = Date.now();
  const ships = rows.map(r => ({ r, s: shipmentOf(S, r, now) }));
  const sum = shipmentSummary(S, rows, now);

  $('b-shipsum').textContent = rows.length
    ? `ส่งถึงแล้ว ${fmt(sum.delivered, 1)} ตัน · ${sum.tripsDone}/${sum.trips} เที่ยว` +
      (sum.transit ? ` · กำลังวิ่ง ${sum.transit} คัน` : '') +
      (sum.problem ? ` · มีปัญหา ${sum.problem} ราย` : '')
    : 'ยังไม่มีผู้ขายในแผน';

  drawShipMap(b, ships);

  $('b-ship').innerHTML = rows.length
    ? '<thead><tr><th>ผู้ขาย</th><th>สถานะ</th><th class="r">เที่ยว</th><th>ถึงโดยประมาณ</th><th>การดำเนินการ</th></tr></thead><tbody>' +
      ships.map(({ r, s }) => {
        const st = STATUS[s.status];
        const last = s.log.length ? s.log[s.log.length - 1] : null;
        const acts = [];
        if (s.status === 'ready') acts.push(`<button class="btn btn-sm btn-pri" data-go="${esc(s.key)}">ออกรถเที่ยวที่ ${s.done + 1}</button>`);
        if (s.status === 'transit') acts.push(`<button class="btn btn-sm btn-pri" data-arrive="${esc(s.key)}">ถึงแล้ว รับของ</button>`);
        if (s.status === 'problem') acts.push(`<button class="btn btn-sm" data-fix="${esc(s.key)}">แก้ปัญหาแล้ว</button>`);
        else if (s.status !== 'delivered' && s.status !== 'planned') {
          acts.push(`<select class="btn btn-sm" data-prob="${esc(s.key)}" aria-label="แจ้งปัญหา"><option value="">แจ้งปัญหา…</option>` +
            PROBLEMS.map(p => `<option>${esc(p)}</option>`).join('') + '</select>');
        }
        const eta = s.status === 'transit'
          ? `${thTime(s.eta)}${s.overdue ? ' <span class="pill p-warn">เลยเวลา</span>' : ''}` +
            `<div class="bar" title="${fmt(s.progress * 100)}%"><i style="width:${(s.progress * 100).toFixed(0)}%"></i></div>`
          : s.status === 'planned' || s.status === 'ready'
            ? `<span class="sub">เก็บเกี่ยว ${thDateFull(harvestDate(r.f))}</span>` : '–';
        return `<tr data-ship="${esc(s.key)}"${S.shipSel === s.key ? ' class="sel"' : ''}>` +
          `<td>${esc(r.f.name)}<div class="sub">${esc(r.f.province)} · ${fmt(r.km)} กม. · ${fmt(r.q, 1)} ตัน</div></td>` +
          `<td><span class="pill p-${st.tone}">${esc(st.label)}</span>` +
          (last ? `<div class="sub">${esc(last.text)} · ${thTime(last.at)}</div>` : '') + '</td>' +
          `<td class="r num">${s.done}/${s.trips}</td><td>${eta}</td>` +
          `<td><div class="acts">${acts.join(' ') || '<span class="sub">–</span>'}</div></td></tr>`;
      }).join('') + '</tbody>'
    : '<tbody><tr><td class="sub">ยังไม่มีเที่ยวขนส่งในแผนนี้</td></tr></tbody>';
}

// แผนที่ภูมิประเทศ (MapLibre) สร้างครั้งแรกที่วาด ถ้าใช้ไม่ได้จะสลับไปแสดงแผนผัง SVG ด้านล่าง
let terrainMap = null;
let lastShipMap = null;

function drawShipMap(b, ships) {
  lastShipMap = [b, ships];
  terrainMap ??= createTerrainMap($('b-terrain'), {
    onFail: () => {
      $('b-terrain').hidden = true;
      $('b-map').removeAttribute('hidden');   // SVGElement ไม่มีพร็อพเพอร์ตี hidden ต้องลบแอตทริบิวต์เอง
      if (lastShipMap) drawShipSchematic(...lastShipMap);
    }
  });
  if (terrainMap.failed) drawShipSchematic(b, ships);
  else terrainMap.update(b, ships, S.shipSel, status => STATUS[status].label);
}

/** แผนผังจากพิกัดระนาบ ใช้เมื่อโหลดแผนที่ภูมิประเทศไม่ได้ */
function drawShipSchematic(b, ships) {
  const svg = $('b-map');
  const pts = [{ x: b.x, y: b.y }, ...ships.map(({ r }) => r.f)];
  let x0 = Math.min(...pts.map(p => p.x)) - 30, x1 = Math.max(...pts.map(p => p.x)) + 60;
  let y0 = Math.min(...pts.map(p => p.y)) - 25, y1 = Math.max(...pts.map(p => p.y)) + 25;
  // ขยายกรอบให้สัดส่วนอยู่ระหว่าง 16:9 ถึง 4:3 โดยคงมาตราส่วนกิโลเมตรเท่ากันทั้งสองแกน
  const grow = (lo, hi, span) => { const m = (lo + hi) / 2; return [m - span / 2, m + span / 2]; };
  if (x1 - x0 < 140) [x0, x1] = grow(x0, x1, 140);
  if ((y1 - y0) < (x1 - x0) * 0.56) [y0, y1] = grow(y0, y1, (x1 - x0) * 0.56);
  if ((x1 - x0) < (y1 - y0) * 1.33) [x0, x1] = grow(x0, x1, (y1 - y0) * 1.33);
  const W = 640, k = W / (x1 - x0), H = Math.round((y1 - y0) * k);
  const X = x => ((x - x0) * k).toFixed(1);
  const Y = y => ((y1 - y) * k).toFixed(1);

  const prov = Object.entries(PROV)
    .filter(([, [x, y]]) => x > x0 && x < x1 && y > y0 && y < y1)
    .map(([name, [x, y]]) =>
      `<circle cx="${X(x)}" cy="${Y(y)}" r="${(22 * k).toFixed(1)}" fill="var(--surface-2)" opacity=".7"/>` +
      `<text x="${X(x)}" y="${(Number(Y(y)) + 22 * k - 6).toFixed(1)}" font-size="11" text-anchor="middle" fill="var(--ink-3)">${esc(name)}</text>`)
    .join('');

  const routes = ships.map(({ r, s }) => {
    const st = ROUTE_STYLE[s.status];
    const sel = S.shipSel === s.key;
    return `<line x1="${X(r.f.x)}" y1="${Y(r.f.y)}" x2="${X(b.x)}" y2="${Y(b.y)}" stroke="${st.c}" ` +
      `stroke-width="${sel ? st.w + 2 : st.w}" stroke-linecap="round"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}/>`;
  }).join('');

  const farms = ships.map(({ r, s }) => {
    const st = ROUTE_STYLE[s.status];
    const left = r.f.x > b.x;
    return `<g data-ship="${esc(s.key)}" style="cursor:pointer"><title>${esc(r.f.name)} · ${esc(STATUS[s.status].label)}</title>` +
      `<circle cx="${X(r.f.x)}" cy="${Y(r.f.y)}" r="12" fill="transparent"/>` +
      `<circle cx="${X(r.f.x)}" cy="${Y(r.f.y)}" r="6" fill="var(--surface)" stroke="${st.c}" stroke-width="2.5"/>` +
      `<text x="${Number(X(r.f.x)) + (left ? 10 : -10)}" y="${Number(Y(r.f.y)) + 4}" font-size="12" ` +
      `text-anchor="${left ? 'start' : 'end'}" fill="var(--ink)" paint-order="stroke" stroke="var(--sunk)" stroke-width="3">` +
      `${esc(shortName(r.f.name))}</text></g>`;
  }).join('');

  const trucks = ships.filter(({ s }) => s.status === 'transit').map(({ r, s }) => {
    const tx = r.f.x + (b.x - r.f.x) * s.progress, ty = r.f.y + (b.y - r.f.y) * s.progress;
    return `<g class="truck" transform="translate(${X(tx)} ${Y(ty)})"><title>${esc(r.f.name)} · ${fmt(s.progress * 100)}% ของเส้นทาง</title>` +
      `<rect x="-11" y="-8" width="22" height="16" rx="4" fill="var(--warn)"/>` +
      `<rect x="-7" y="-4" width="9" height="7" rx="1" fill="var(--surface)"/>` +
      `<circle cx="-5" cy="9" r="2.6" fill="var(--ink)"/><circle cx="6" cy="9" r="2.6" fill="var(--ink)"/></g>`;
  }).join('');

  const bx = Number(X(b.x)), by = Number(Y(b.y));
  const buyer = `<g><title>${esc(b.name)}</title>` +
    `<rect x="${bx - 9}" y="${by - 9}" width="18" height="18" rx="3" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/>` +
    `<text x="${bx}" y="${by + 26}" font-size="13" font-weight="600" text-anchor="middle" fill="var(--accent-ink)" paint-order="stroke" stroke="var(--sunk)" stroke-width="4">${esc(shortName(b.name))}</text></g>`;

  const bar = 50 * k;
  const scale = `<g transform="translate(14 ${H - 16})"><line x1="0" y1="0" x2="${bar.toFixed(1)}" y2="0" stroke="var(--ink-2)" stroke-width="2"/>` +
    `<line x1="0" y1="-4" x2="0" y2="4" stroke="var(--ink-2)"/><line x1="${bar.toFixed(1)}" y1="-4" x2="${bar.toFixed(1)}" y2="4" stroke="var(--ink-2)"/>` +
    `<text x="${(bar / 2).toFixed(1)}" y="-6" font-size="11" text-anchor="middle" fill="var(--ink-2)">50 กม.</text></g>` +
    `<text x="${W - 14}" y="22" font-size="12" text-anchor="end" fill="var(--ink-3)">↑ เหนือ</text>`;

  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = prov + routes + farms + buyer + trucks + scale;
}

/* ---------- หน้าแอดมิน ---------- */

function renderAdmin() {
  if (!S.result) return;
  const plan = currentPlan(S);
  const gapCount = S.farms.filter(f => f.gap).length;
  const demand = S.buyers.reduce((a, b) => a + b.demand, 0) || 1;
  const pairs = S.result.A.length + S.result.rejected.length;

  $('a-tiles').innerHTML =
    tile('เกษตรกรในระบบ', S.farms.length, 'ราย', `ได้รับรอง GAP ${gapCount} ราย`) +
    tile('ผู้ประกอบการ', S.buyers.length, 'ราย', `เปิดความต้องการรวม ${fmt(demand)} ตัน`) +
    tile('คู่ที่ผ่านเข้าสมการ', S.result.A.length, 'คู่', `จากทั้งหมด ${pairs} คู่`) +
    tile('อัตราจับคู่', plan ? fmt((plan.matched / demand) * 100) : '–', '%',
      plan ? `${fmt(plan.matched, 1)} จาก ${fmt(demand)} ตัน` : '–');

  const byRule = new Map();
  for (const r of S.result.rejected) {
    const e = byRule.get(r.rule) ?? { n: 0, t: 0 };
    e.n += 1; e.t += supplyTons(r.f);
    byRule.set(r.rule, e);
  }
  const ordered = [...byRule.entries()].sort((a, b) => b[1].t - a[1].t);

  $('a-rejsum').textContent = `${S.result.rejected.length} คู่จาก ${pairs} คู่`;
  $('a-rejects').innerHTML =
    '<thead><tr><th>กฎ</th><th>เหตุผล</th><th class="r">จำนวนคู่</th>' +
    '<th class="r">ปริมาณ (ตัน)</th></tr></thead><tbody>' +
    (ordered.length
      ? ordered.map(([k, v]) =>
          `<tr><td><span class="pill p-crit code">${k}</span></td><td>${esc(RULES[k])}</td>` +
          `<td class="r num">${v.n}</td><td class="r num">${fmt(v.t)}</td></tr>`).join('')
      : '<tr><td colspan="4" class="sub">ไม่มีคู่ที่ถูกตัดออก</td></tr>') + '</tbody>';

  $('a-solve').innerHTML =
    kv('เวกเตอร์น้ำหนักที่สำรวจ', `${S.result.vectors} ชุด`) +
    kv('แผนที่ประเมิน', `${S.result.plans} แผน`) +
    kv('แผนบน Pareto front', `${S.result.front.length} แผน`) +
    kv('ฉากทัศน์ผลผลิต', `${S.p.scen} ชุด`) +
    kv('เวลาประมวลผล', `${S.result.ms} มิลลิวินาที`);

  $('a-store').textContent = S.stored
    ? 'ข้อมูลถูกบันทึกไว้ในเบราว์เซอร์เครื่องนี้เท่านั้น เครื่องอื่นจะไม่เห็น ใช้ปุ่มสำรองข้อมูลด้านล่างเพื่อย้ายหรือส่งต่อ'
    : 'เบราว์เซอร์นี้ไม่อนุญาตให้บันทึกข้อมูล สิ่งที่แก้ไขจะหายเมื่อรีเฟรช ควรสำรองข้อมูลเป็นไฟล์ไว้';

  const issues = [];
  const today = new Date(`${todayISO()}T00:00:00Z`);
  const DAY = 86400000;
  for (const f of S.farms) {
    if (!(f.area > 0)) issues.push([f.id, 'เนื้อที่ปลูกต้องมากกว่าศูนย์']);
    if (f.ask < 5 || f.ask > 8) issues.push([f.id, 'ราคานอกช่วงอ้างอิง 5.00–8.00 บาท/กก.']);
    if (f.seed > 0.05) issues.push([f.id, 'สัดส่วนเครือมีเม็ดสูงผิดปกติ']);
    const h = harvestDate(f).getTime();
    if (h < today.getTime() - prodOf(f).shelfDays * DAY) issues.push([f.id, `เก็บเกี่ยวไปแล้วตั้งแต่ ${thDateFull(harvestDate(f))} ควรอัปเดตวันหัวปลีออกรอบใหม่`]);
    if (h > today.getTime() + 365 * DAY) issues.push([f.id, 'วันเก็บเกี่ยวห่างจากวันนี้เกินหนึ่งปี']);
  }
  const noGeo = S.farms.filter(f => !Number.isFinite(f.lat)).map(f => f.id);
  if (noGeo.length) issues.push([`${noGeo.length} แปลง`, `ยังไม่มีพิกัด GPS ระยะทางคิดจากจุดกลางจังหวัด (${noGeo.join(' ')})`]);
  for (const b of S.buyers) {
    if (new Date(`${b.due}T00:00:00Z`) < today) issues.push([b.id, `วันกำหนดรับของ ${isoDate(b.due)} ผ่านไปแล้ว`]);
    if (windowStart(b) > new Date(`${b.due}T00:00:00Z`)) issues.push([b.id, 'วันเริ่มรับของอยู่หลังวันกำหนดส่ง']);
  }

  $('a-shacl').innerHTML = issues.length
    ? `<div class="note note-warn"><b>ไม่ผ่าน SHACL ${issues.length} รายการ</b></div>` +
      '<div class="scroll"><table><tbody>' +
      issues.map(([id, msg]) => `<tr><td class="code">${id}</td><td>${esc(msg)}</td></tr>`).join('') +
      '</tbody></table></div>'
    : '<div class="note note-ok">ข้อมูลนำเข้าผ่าน SHACL ทุกรายการ</div>';
}

/* ---------- หน้าฐานข้อมูล ---------- */

function renderDatabase() {
  const table = $('d-map');
  if (!table.dataset.done) {
    table.innerHTML =
      '<thead><tr><th>คลาส</th><th>property</th><th>สัญลักษณ์</th><th>หน่วย</th>' +
      '<th>ใช้ในสมการ</th></tr></thead><tbody>' +
      ONTOLOGY_MAP.map(([cls, prop, sym, unit, use]) =>
        `<tr><td class="code">${cls}</td><td class="code">${prop}</td>` +
        `<td class="code"><b>${sym}</b></td><td>${esc(unit)}</td><td>${esc(use)}</td></tr>`).join('') +
      '</tbody>';
    table.dataset.done = '1';
  }

  if (!S.result) return;
  const f = selectedFarm(S);
  const ok = S.result.A.filter(a => a.f.id === f.id);
  const no = S.result.rejected.filter(a => a.f.id === f.id);

  const lines = ['@prefix agri: <http://lnagri.org/onto#> .', ''];
  for (const a of ok.slice(0, 4)) lines.push(`agri:${f.id} agri:canSupply agri:${a.b.id} .`);
  if (ok.length) lines.push('');
  for (const a of no.slice(0, 3)) {
    lines.push(`agri:${f.id} agri:rejectedFor agri:${a.b.id} ;`);
    lines.push(`  agri:rejectRule   "${a.rule}" ;`);
    lines.push(`  agri:rejectReason "${RULES[a.rule]}" .`);
  }
  if (!ok.length && !no.length) lines.push('# ไม่มี triple สำหรับแปลงนี้');

  $('d-triples').textContent = lines.join('\n');
  $('d-triplesum').textContent = `${f.id} · ผ่าน ${ok.length} คู่ ถูกตัด ${no.length} คู่`;
}

/* ---------- การผูก event ---------- */

function on(id, event, handler) {
  $(id).addEventListener(event, handler);
}

function showView(view) {
  if (!visibleViews().includes(view)) {
    // ยังไม่ได้เข้าระบบ พาไปสมัคร ส่วนบทบาทอื่นอยู่หน้าเดิม
    if (S.viewer.mode === 'guest') location.href = './account.html#register';
    return;
  }
  for (const other of VIEWS) {
    const active = other === view;
    $(`tab-${other}`).setAttribute('aria-selected', String(active));
    $(`v-${other}`).hidden = !active;
  }
  window.scrollTo({ top: 0 });
}

function bindTabs() {
  for (const view of VIEWS) on(`tab-${view}`, 'click', () => showView(view));
  on('brand-home', 'click', e => { e.preventDefault(); showView('market'); });
}

function bindMarket() {
  on('m-prov', 'change', e => { marketProv = e.target.value; renderMarket(); });
  $('v-market').addEventListener('click', e => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const chip = t.closest('[data-chip]');
    if (chip) { marketChip = chip.getAttribute('data-chip'); renderMarket(); return; }
    const farm = t.closest('[data-farm]');
    if (farm) {
      const id = farm.getAttribute('data-farm');
      if (!ownsFarm(S.viewer, S.farms.find(x => x.id === id))) { if (S.viewer.mode === 'guest') showView('farmer'); return; }
      S.farmSel = id; save(S); renderAll(); showView('farmer'); return;
    }
    const buyer = t.closest('[data-buyer]');
    if (buyer) {
      const id = buyer.getAttribute('data-buyer');
      if (!ownsBuyer(S.viewer, S.buyers.find(x => x.id === id))) { if (S.viewer.mode === 'guest') showView('buyer'); return; }
      S.buyerSel = id; save(S); renderAll(); showView('buyer'); return;
    }
    const go = t.closest('[data-goto]');
    if (go) showView(go.getAttribute('data-goto'));
  });
}

function bindFarmer() {
  on('f-pick', 'change', e => { S.farmSel = e.target.value; save(S); renderAll(); });
  on('f-name', 'input', e => { selectedFarm(S).name = e.target.value; save(S); renderFarmer(); });
  on('f-dist', 'input', e => { selectedFarm(S).district = e.target.value; save(S); });

  on('f-prov', 'change', e => {
    const f = selectedFarm(S);
    f.province = e.target.value;
    const [cx, cy] = PROV[f.province] ?? [0, 0];
    const jitter = (parseInt(f.id.replace(/\D/g, ''), 10) || 1) % 7 - 3;
    f.x = cx + jitter * 3;
    f.y = cy + jitter * 4;
    recompute();
  });

  on('f-prod', 'change', e => { selectedFarm(S).product = e.target.value; recompute(); });
  on('f-area', 'input', e => {
    const v = parseFloat(e.target.value);
    if (v > 0) { selectedFarm(S).area = v; recompute(); }
  });
  on('f-price', 'input', e => {
    const v = parseFloat(e.target.value);
    if (v > 0) { selectedFarm(S).ask = v; recompute(); }
  });
  on('f-flower', 'change', e => {
    if (e.target.value) { selectedFarm(S).flower = e.target.value; recompute(); }
  });
  on('f-size', 'change', e => { selectedFarm(S).size = e.target.value; recompute(); });
  on('f-seed', 'input', e => {
    const v = parseFloat(e.target.value);
    if (v >= 0) { selectedFarm(S).seed = v; recompute(); }
  });
  on('f-gap', 'change', e => { selectedFarm(S).gap = e.target.checked; recompute(); });

  const setGeo = (f, lat, lon) => {
    f.lat = Math.round(lat * 1e5) / 1e5;
    f.lon = Math.round(lon * 1e5) / 1e5;
    Object.assign(f, latLonToXY(f.lat, f.lon));
  };
  on('f-geo', 'change', e => {
    const f = selectedFarm(S);
    const t = e.target.value.trim();
    if (!t) {
      delete f.lat; delete f.lon;
      const [cx, cy] = PROV[f.province] ?? [0, 0];
      f.x = cx; f.y = cy;
      recompute();
      return;
    }
    const m = t.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
    const lat = m ? parseFloat(m[1]) : NaN, lon = m ? parseFloat(m[2]) : NaN;
    if (!(lat >= 14 && lat <= 19 && lon >= 98 && lon <= 102)) {
      $('f-geohint').textContent = 'อ่านพิกัดไม่ได้ หรืออยู่นอกพื้นที่ ใส่แบบ 16.83, 100.43 (คัดลอกจาก Google Maps ได้)';
      return;
    }
    setGeo(f, lat, lon);
    recompute();
  });
  // เบราว์เซอร์ไม่ให้หน้าที่ฝังอยู่ในกรอบเข้าถึงตำแหน่ง จึงซ่อนปุ่มนี้ในกรณีนั้น
  if (globalThis.self !== globalThis.top) $('f-locate').hidden = true;
  on('f-locate', 'click', () => {
    const hint = $('f-geohint');
    if (!navigator.geolocation) { hint.textContent = 'อุปกรณ์นี้ไม่รองรับการหาตำแหน่ง'; return; }
    hint.textContent = 'กำลังหาตำแหน่ง...';
    navigator.geolocation.getCurrentPosition(pos => {
      const { latitude: lat, longitude: lon } = pos.coords;
      if (!(lat >= 14 && lat <= 19 && lon >= 98 && lon <= 102)) {
        hint.textContent = 'ตำแหน่งปัจจุบันอยู่นอกภาคเหนือตอนล่าง ใส่พิกัดแปลงเองแทน';
        return;
      }
      setGeo(selectedFarm(S), lat, lon);
      recompute();
    }, () => { hint.textContent = 'หาตำแหน่งไม่ได้ อาจไม่ได้อนุญาตให้เข้าถึงตำแหน่ง ใส่พิกัดเองแทน'; },
    { enableHighAccuracy: true, timeout: 15000 });
  });

  on('f-add', 'click', () => {
    let n = 1;
    while (S.farms.some(x => x.id === `F${String(n).padStart(2, '0')}`)) n++;
    const id = `F${String(n).padStart(2, '0')}`;
    const [cx, cy] = PROV['พิษณุโลก'];
    S.farms.push({
      id, name: `แปลงใหม่ ${id}`, district: 'อ.เมือง', province: 'พิษณุโลก',
      x: cx + (n % 5), y: cy + (n % 7), product: 'maliong', area: 10,
      flower: addDays(todayISO(), -80), gap: false, size: 'L', seed: 0.005, ask: 7.00
    });
    S.farmSel = id;
    recompute();
  });

  // ลบแปลง ถามยืนยันในหน้าก่อน (หน้าออนไลน์ที่ฝังในกรอบเปิดกล่อง confirm ของเบราว์เซอร์ไม่ได้)
  on('f-del', 'click', () => {
    const f = selectedFarm(S);
    const plan = currentPlan(S);
    const imp = farmDeleteImpact(S, f.id, plan ? plan.alloc : []);
    const box = $('f-delbox');
    $('f-delgo').hidden = !imp.canDelete;
    if (imp.lastFarm) {
      $('f-deltitle').textContent = 'ลบไม่ได้ ต้องมีแปลงในระบบอย่างน้อย 1 แปลง';
      $('f-deltext').textContent = 'เพิ่มแปลงใหม่ก่อน แล้วจึงลบแปลงนี้';
    } else if (imp.transit > 0) {
      $('f-deltitle').textContent = `ลบ ${f.name} ไม่ได้ตอนนี้`;
      $('f-deltext').textContent = `มีรถกำลังขนส่งผลผลิตของแปลงนี้ ${imp.transit} คัน ` +
        'ให้ผู้ซื้อกดรับของหรือแจ้งปัญหาในหน้าผู้ซื้อก่อน แล้วจึงลบแปลง';
    } else {
      const items = [];
      if (imp.accepted) items.push(`ข้อเสนอที่ยืนยันไว้ ${imp.accepted} รายการจะถูกยกเลิก ผู้ซื้อจะได้แผนใหม่ทันที`);
      else if (imp.offers) items.push(`ข้อเสนอรอบนี้ ${imp.offers} รายการจะหายไป ระบบจะจัดแผนใหม่ให้ผู้ซื้อ`);
      if (imp.deliveredTons > 0) items.push(`ประวัติการส่งของ ${fmt(imp.deliveredTons, 1)} ตันจะถูกลบด้วย`);
      if (imp.problem) items.push(`รายการที่แจ้งปัญหาไว้ ${imp.problem} รายการจะถูกลบด้วย`);
      items.push('ลบแล้วกู้คืนไม่ได้ ถ้าต้องการเก็บไว้ ให้สำรองข้อมูลในหน้าแอดมินก่อน');
      $('f-deltitle').textContent = `ลบ ${f.name} (${f.district} ${f.province}) ใช่ไหม`;
      $('f-deltext').innerHTML = `<ul>${items.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
    }
    box.hidden = false;
    $('f-delno').focus();
  });
  on('f-delno', 'click', () => { $('f-delbox').hidden = true; $('f-del').focus(); });
  on('f-delgo', 'click', () => {
    const f = selectedFarm(S);
    $('f-delbox').hidden = true;
    if (removeFarm(S, f.id)) recompute();
  });
  on('f-pick', 'change', () => { $('f-delbox').hidden = true; });

  // ปุ่มยอมรับ ปฏิเสธ และยกเลิก ใช้ event delegation เพราะตารางถูกวาดใหม่ทุกครั้ง
  $('v-farmer').addEventListener('click', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const accept = t.getAttribute('data-acc');
    const reject = t.getAttribute('data-rej');
    const undo = t.getAttribute('data-un');
    if (accept) {
      // เก็บปริมาณที่ตกลงไว้ เอนจินจะตรึงคู่นี้ไว้ในทุกแผนถัดไป
      S.accepted[accept] = { q: parseFloat(t.getAttribute('data-q')) || 0, at: todayISO() };
      save(S); renderAll();
    }
    else if (reject) { S.blocked[reject] = 1; delete S.accepted[reject]; recompute(); }
    else if (undo) { delete S.blocked[undo]; delete S.accepted[undo]; recompute(); }
  });
}

function bindBuyer() {
  on('b-pick', 'change', e => { S.buyerSel = e.target.value; save(S); renderAll(); });
  on('b-bname', 'input', e => { selectedBuyer(S).name = e.target.value; save(S); renderBuyer(); });
  on('b-demand', 'input', e => {
    const v = parseFloat(e.target.value);
    if (v > 0) { selectedBuyer(S).demand = v; recompute(); }
  });
  on('b-max', 'input', e => {
    const v = parseFloat(e.target.value);
    if (v > 0) { selectedBuyer(S).maxPrice = v; recompute(); }
  });
  on('b-due', 'change', e => {
    if (e.target.value) { selectedBuyer(S).due = e.target.value; recompute(); }
  });
  on('b-from', 'change', e => {
    if (e.target.value) { selectedBuyer(S).from = e.target.value; recompute(); }
  });
  on('b-gap', 'change', e => { selectedBuyer(S).needGap = e.target.checked; recompute(); });
  on('b-large', 'change', e => { selectedBuyer(S).needLarge = e.target.checked; recompute(); });
  on('b-seed', 'change', e => { selectedBuyer(S).needSeedless = e.target.checked; recompute(); });

  on('b-add', 'click', () => {
    let n = 1;
    while (S.buyers.some(x => x.id === `B${n}`)) n++;
    const id = `B${n}`;
    S.buyers.push({
      id, name: `ผู้ประกอบการใหม่ ${id}`, place: 'อ.เมือง จ.พิษณุโลก', x: 4, y: 26,
      product: 'maliong', demand: 30, maxPrice: 8.00,
      from: addDays(todayISO(), 14), due: addDays(todayISO(), 44),
      needGap: false, needLarge: false, needSeedless: false,
      use: 'ตั้งค่าความต้องการได้ที่แผงด้านขวา'
    });
    S.buyerSel = id;
    recompute();
  });

  on('b-del', 'click', () => {
    if (S.buyers.length <= 1) return;
    const id = selectedBuyer(S).id;
    S.buyers = S.buyers.filter(x => x.id !== id);
    for (const k of Object.keys(S.blocked)) if (k.endsWith(`|${id}`)) delete S.blocked[k];
    for (const k of Object.keys(S.accepted)) if (k.endsWith(`|${id}`)) delete S.accepted[k];
    for (const k of Object.keys(S.shipments ?? {})) if (k.endsWith(`|${id}`)) delete S.shipments[k];
    S.buyerSel = S.buyers[0].id;
    recompute();
  });

  on('b-copy', 'click', () => {
    const plan = currentPlan(S);
    if (!plan) return;
    const b = selectedBuyer(S);
    const rows = plan.alloc.filter(a => a.b.id === b.id);
    const csv = [
      'ผู้ขาย,อำเภอ,จังหวัด,ปริมาณ(ตัน),ราคา ณ สวน(บาท/กก.),ระยะทาง(กม.),เที่ยวรถ,ต้นทุนถึงโรงงาน(บาท/กก.)',
      ...rows.map(r => [r.f.name, r.f.district, r.f.province, r.q, r.f.ask, r.km, r.trips,
        r.landed.toFixed(2)].join(','))
    ].join('\n');

    const pre = $('b-csv');
    const btn = $('b-copy');
    const fallback = () => {
      pre.textContent = csv;
      pre.hidden = false;
      btn.textContent = 'คัดลอกไม่ได้ เลือกข้อความด้านล่างแทน';
    };
    try {
      navigator.clipboard.writeText(csv).then(() => {
        pre.hidden = true;
        btn.textContent = 'คัดลอกแล้ว';
        setTimeout(() => { btn.textContent = 'คัดลอกแผนเป็น CSV'; }, 2000);
      }, fallback);
    } catch {
      fallback();
    }
  });

  for (const [id, field] of [['w-time', 'time'], ['w-fair', 'fair'], ['w-cost', 'cost'], ['w-risk', 'risk']]) {
    on(id, 'input', e => {
      S.w[field] = parseInt(e.target.value, 10);
      S.result.scores = topsis(S.result.front, S.w);
      let best = 0;
      S.result.scores.forEach((v, i) => { if (v > S.result.scores[best]) best = i; });
      S.result.best = best;
      S.planSel = null;
      save(S);
      renderAll();
    });
  }

  const rowByKey = key => buyerRows().find(r => pairKey(r.f.id, r.b.id) === key);
  const afterShip = () => { save(S); renderShipping(); renderFarmer(); };
  $('v-buyer').addEventListener('click', e => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const go = t.getAttribute('data-go'), arrive = t.getAttribute('data-arrive'), fix = t.getAttribute('data-fix');
    if (go) { const r = rowByKey(go); if (r && dispatchTrip(S, r)) afterShip(); return; }
    if (arrive) { const r = rowByKey(arrive); if (r && arriveTrip(S, r)) afterShip(); return; }
    if (fix) { const r = rowByKey(fix); if (r) { setProblem(S, r, null); afterShip(); } return; }
    if (t.closest('select, button')) return;
    const pick = t.closest('[data-ship]');
    if (pick) { S.shipSel = S.shipSel === pick.getAttribute('data-ship') ? null : pick.getAttribute('data-ship'); renderShipping(); }
  });
  $('v-buyer').addEventListener('change', e => {
    const t = e.target;
    if (!(t instanceof HTMLSelectElement) || !t.hasAttribute('data-prob') || !t.value) return;
    const r = rowByKey(t.getAttribute('data-prob'));
    if (r) { setProblem(S, r, t.value); afterShip(); }
  });
  // ขยับตำแหน่งรถบนแผนที่ทุก 30 วินาทีเมื่อมีรถกำลังวิ่ง
  setInterval(() => {
    if ($('v-buyer').hidden) return;
    if (buyerRows().some(r => shipmentOf(S, r).status === 'transit')) renderShipping();
  }, 30000);

  on('b-plans', 'click', e => {
    const btn = e.target instanceof Element ? e.target.closest('[data-plan]') : null;
    if (!btn) return;
    S.planSel = parseInt(btn.getAttribute('data-plan'), 10);
    renderAll();
  });

  on('b-allplans', 'click', e => {
    const row = e.target instanceof Element ? e.target.closest('[data-plan]') : null;
    if (!row) return;
    S.planSel = parseInt(row.getAttribute('data-plan'), 10);
    renderAll();
  });
}

function fillParams() {
  for (const [id, field] of PARAM_FIELDS) $(id).value = S.p[field];
  $('p-price').checked = S.p.includePrice;
}

function bindAdmin() {
  for (const [id, field, isInt] of PARAM_FIELDS) {
    on(id, 'input', e => {
      const v = parseFloat(e.target.value);
      if (Number.isNaN(v)) return;
      S.p[field] = isInt ? Math.round(v) : v;
      recompute();
    });
  }
  on('p-price', 'change', e => { S.p.includePrice = e.target.checked; recompute(); });

  on('p-reset', 'click', () => {
    clearStore(S);
    S.farms = makeFarms();
    S.buyers = makeBuyers();
    S.p = { ...DEFAULTS };
    S.w = { ...DEFAULT_WEIGHTS };
    S.blocked = {};
    S.accepted = {};
    S.shipments = {};
    S.farmSel = 'F01';
    S.buyerSel = 'B1';
    fillParams();
    recompute();
  });

  on('run', 'click', recompute);
  bindData();
}

/* ---------- นำเข้าและส่งออก ---------- */

function bindData() {
  const msg = (text, ok = true) => {
    const el = $('io-msg');
    el.className = `note ${ok ? 'note-ok' : 'note-warn'}`;
    el.textContent = text;
    el.hidden = false;
  };

  on('io-template', 'click', async () => msg(await offerDownload('แม่แบบรายชื่อแปลง.csv', farmCsvTemplate())));
  on('io-backup', 'click', async () =>
    msg(await offerDownload(`สำรองข้อมูลจับคู่เกษตร-${todayISO()}.json`, backupJson(S))));
  on('io-plan', 'click', async () => {
    const plan = currentPlan(S);
    if (!plan) { msg('ยังไม่มีแผนให้ส่งออก', false); return; }
    msg(await offerDownload(`แผนจับคู่-${todayISO()}.csv`, planCsv(plan, S.accepted)));
  });

  const importText = (text, name = '') => {
    const t = String(text ?? '').trim();
    if (!t) { msg('ยังไม่มีข้อมูลให้นำเข้า', false); return; }
    if (t.startsWith('{') || /\.json$/i.test(name)) {
      try {
        const d = restoreJson(t);
        S.farms = d.farms; S.buyers = d.buyers;
        S.p = { ...DEFAULTS, ...d.p }; S.w = { ...DEFAULT_WEIGHTS, ...d.w };
        S.blocked = d.blocked; S.accepted = d.accepted; S.shipments = d.shipments;
        S.farmSel = S.farms[0].id; S.buyerSel = S.buyers[0].id;
        fillParams();
        recompute();
        msg(`กู้คืนข้อมูลแล้ว แปลง ${S.farms.length} ราย ผู้ประกอบการ ${S.buyers.length} ราย`);
      } catch (e) {
        msg(e.message, false);
      }
      return;
    }
    const { farms, errors } = farmsFromCsv(t);
    if (!farms.length) {
      msg(`นำเข้าไม่ได้ ${errors.map(e => `แถว ${e.line}: ${e.msg}`).join(' / ')}`, false);
      return;
    }
    S.farms = farms;
    S.blocked = {}; S.accepted = {}; S.shipments = {};
    S.farmSel = farms[0].id;
    recompute();
    msg(`นำเข้าแปลง ${farms.length} ราย แทนข้อมูลเดิม` +
      (errors.length ? ` · ข้าม ${errors.length} แถว: ${errors.map(e => `แถว ${e.line} ${e.msg}`).join(' / ')}` : ''),
      errors.length === 0);
  };

  on('io-file', 'change', e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { importText(reader.result, file.name); e.target.value = ''; };
    reader.onerror = () => msg('อ่านไฟล์ไม่ได้', false);
    reader.readAsText(file, 'utf-8');
  });
  on('io-paste-go', 'click', () => importText($('io-paste').value));
}

/* ---------- จุดเริ่มต้น ---------- */

function bindAccount() {
  $('acct').addEventListener('click', async e => {
    if (!(e.target instanceof Element) || !e.target.closest('#acct-out')) return;
    await callApi('POST', '/api/logout');
    location.reload();
  });
  $('a-members').addEventListener('click', e => {
    const id = e.target instanceof Element ? e.target.closest('[data-approve]')?.getAttribute('data-approve') : null;
    if (id) approveMember(id);
  });
  renderMembers();
}

export function mount(state) {
  S = state;
  bindAccount();
  bindTabs();
  bindMarket();
  bindFarmer();
  bindBuyer();
  bindAdmin();
  fillParams();
  recompute();
}
