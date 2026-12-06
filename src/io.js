/**
 * นำเข้าและส่งออกข้อมูล ฟังก์ชันในไฟล์นี้ไม่แตะ DOM เพื่อให้เขียนเทสต์ได้
 *
 * - farmsFromCsv  อ่านรายชื่อแปลงจากไฟล์ CSV (เช่น ส่งออกจาก Excel หรือ Google Sheets)
 * - backupJson / restoreJson  สำรองและกู้คืนข้อมูลทั้งระบบ
 * - planCsv  ส่งออกแผนจับคู่ทั้งหมด
 */

import { PRODUCTS, PROV, latLonToXY, todayISO, addDays } from './data.js';

export const FARM_CSV_HEADER = [
  'ชื่อกลุ่มหรือเจ้าของแปลง', 'อำเภอ', 'จังหวัด', 'ชนิดผลผลิต', 'เนื้อที่(ไร่)',
  'วันหัวปลีออก', 'GAP', 'ขนาดผล', 'สัดส่วนเครือมีเม็ด', 'ราคาที่ต้องการ(บาท/กก.)',
  'ละติจูด', 'ลองจิจูด'
];

/** แม่แบบ CSV วันหัวปลีออกตัวอย่างอิงจากวันนี้ แถวแรกเขียนแบบ พ.ศ. แถวที่สองแบบ ค.ศ. */
export function farmCsvTemplate(today = todayISO()) {
  const [y, m, d] = addDays(today, -90).split('-');
  return '\uFEFF' + [
    FARM_CSV_HEADER.join(','),
    `วิสาหกิจชุมชนตัวอย่าง,อ.วังทอง,พิษณุโลก,มะลิอ่อง,12,${d}/${m}/${Number(y) + 543},ใช่,L,0.005,7.00,16.83,100.43`,
    `นายสมชาย ใจดี,อ.ตรอน,อุตรดิตถ์,มะลิอ่อง,6,${addDays(today, -80)},ไม่,M,0.01,6.50,,`
  ].join('\n');
}

/** แยก CSV รองรับเครื่องหมายคำพูด จุลภาคในช่อง และ BOM ของ Excel */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c !== ''));
}

/** อ่านวันที่ได้ทั้ง YYYY-MM-DD และ วว/ดด/ปปปป (ปี พ.ศ. หรือ ค.ศ.) */
export function parseDate(v) {
  const t = String(v ?? '').trim();
  let y, m, d;
  let hit = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (hit) [, y, m, d] = hit.map(Number);
  else if ((hit = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [, d, m, y] = hit.map(Number);
  else return null;
  if (y > 2400) y -= 543;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function parseProduct(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t) return 'maliong';
  if (PRODUCTS[t]) return t;
  if (t.includes('หอม')) return 'hom';
  if (t.includes('มะลิ') || t.includes('น้ำหว้า')) return 'maliong';
  return null;
}

function parseBool(v) {
  return /^(ใช่|มี|ได้|y|yes|true|1|✓)$/i.test(String(v ?? '').trim());
}

function normProvince(v) {
  const t = String(v ?? '').replace(/^จ\.?\s*|^จังหวัด\s*/, '').trim();
  return PROV[t] ? t : null;
}

/**
 * แปลงข้อความ CSV เป็นรายการแปลง
 * คืน { farms, errors } errors เป็นรายการ { line, msg } ของแถวที่ข้ามไป
 * startNo ใช้กำหนดเลขรหัสแปลงแรก (F01, F02, ...)
 */
export function farmsFromCsv(text, startNo = 1) {
  const rows = parseCsv(text);
  const farms = [];
  const errors = [];
  if (!rows.length) return { farms, errors: [{ line: 0, msg: 'ไฟล์ว่าง' }] };

  // ข้ามแถวหัวตารางถ้าคอลัมน์เนื้อที่ไม่ใช่ตัวเลข
  const first = Number.isNaN(parseFloat(rows[0][4])) ? 1 : 0;
  let n = startNo;

  for (let r = first; r < rows.length; r++) {
    const c = rows[r];
    const line = r + 1;
    const [name, district, provRaw, prodRaw, areaRaw, flowerRaw, gapRaw, sizeRaw, seedRaw, askRaw, latRaw, lonRaw] = c;
    const province = normProvince(provRaw);
    const product = parseProduct(prodRaw);
    const area = parseFloat(areaRaw);
    const flower = parseDate(flowerRaw);
    const size = String(sizeRaw ?? 'L').trim().toUpperCase() || 'L';
    const seed = seedRaw ? parseFloat(seedRaw) : 0.005;
    const ask = parseFloat(askRaw);
    const lat = parseFloat(latRaw), lon = parseFloat(lonRaw);

    const bad = [];
    if (!name) bad.push('ไม่มีชื่อ');
    if (!province) bad.push(`จังหวัด "${provRaw ?? ''}" ไม่อยู่ในพื้นที่ (${Object.keys(PROV).join(' ')})`);
    if (!product) bad.push(`ไม่รู้จักชนิดผลผลิต "${prodRaw}"`);
    if (!(area > 0)) bad.push('เนื้อที่ต้องเป็นตัวเลขมากกว่าศูนย์');
    if (!flower) bad.push('วันหัวปลีออกต้องเป็น 2026-07-15 หรือ 15/07/2569');
    if (!['L', 'M', 'S'].includes(size)) bad.push('ขนาดผลต้องเป็น L M หรือ S');
    if (!(seed >= 0 && seed < 1)) bad.push('สัดส่วนเครือมีเม็ดต้องอยู่ระหว่าง 0 ถึง 1');
    if (!(ask > 0)) bad.push('ราคาต้องเป็นตัวเลขมากกว่าศูนย์');
    const hasGeo = Number.isFinite(lat) && Number.isFinite(lon);
    if (hasGeo && (lat < 14 || lat > 19 || lon < 98 || lon > 102)) bad.push('พิกัดอยู่นอกภาคเหนือตอนล่าง');
    if (bad.length) { errors.push({ line, msg: bad.join(' · ') }); continue; }

    const id = `F${String(n++).padStart(2, '0')}`;
    let x, y;
    if (hasGeo) ({ x, y } = latLonToXY(lat, lon));
    else {
      const [cx, cy] = PROV[province];
      const jitter = (n % 7) - 3;
      x = cx + jitter * 3; y = cy + jitter * 4;
    }
    farms.push({
      id, name, district: district || '-', province, x, y, product, area, flower,
      gap: parseBool(gapRaw), size, seed, ask,
      ...(hasGeo ? { lat, lon } : {})
    });
  }
  return { farms, errors };
}

/** สำรองข้อมูลทั้งระบบเป็น JSON */
export function backupJson(S) {
  return JSON.stringify({
    app: 'agri-matching', version: 2, savedAt: new Date().toISOString(),
    farms: S.farms, buyers: S.buyers, p: S.p, w: S.w,
    blocked: S.blocked, accepted: S.accepted, shipments: S.shipments ?? {}
  }, null, 2);
}

/** อ่านไฟล์สำรอง คืนข้อมูลที่ตรวจแล้ว หรือโยน Error พร้อมข้อความภาษาไทย */
export function restoreJson(text) {
  let d;
  try { d = JSON.parse(String(text).replace(/^\uFEFF/, '')); }
  catch { throw new Error('ไฟล์ไม่ใช่ JSON ที่อ่านได้'); }
  if (!Array.isArray(d?.farms) || !d.farms.length) throw new Error('ไม่พบรายการแปลงในไฟล์');
  if (!Array.isArray(d?.buyers) || !d.buyers.length) throw new Error('ไม่พบรายการผู้ประกอบการในไฟล์');
  for (const f of d.farms) {
    if (!f.id || !(f.area > 0) || !f.flower || !Number.isFinite(f.x) || !Number.isFinite(f.y))
      throw new Error(`ข้อมูลแปลง ${f.id ?? '(ไม่มีรหัส)'} ไม่ครบ`);
  }
  for (const b of d.buyers) {
    if (!b.id || !(b.demand > 0) || !b.due || !Number.isFinite(b.x) || !Number.isFinite(b.y))
      throw new Error(`ข้อมูลผู้ประกอบการ ${b.id ?? '(ไม่มีรหัส)'} ไม่ครบ`);
  }
  const w = { ...(d.w ?? {}) };
  delete w.dist;
  return {
    farms: d.farms, buyers: d.buyers, p: d.p ?? {}, w,
    blocked: d.blocked ?? {}, accepted: d.accepted ?? {}, shipments: d.shipments ?? {}
  };
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** แผนจับคู่ทั้งหมดเป็น CSV เปิดใน Excel ได้ภาษาไทยไม่เพี้ยน */
export function planCsv(plan, accepted = {}) {
  const head = ['ผู้ประกอบการ', 'ผู้ขาย', 'อำเภอ', 'จังหวัด', 'ปริมาณ(ตัน)', 'ราคา ณ สวน(บาท/กก.)',
    'ระยะทาง(กม.)', 'เที่ยวรถ', 'ต้นทุนถึงโรงงาน(บาท/กก.)', 'สถานะ'];
  const rows = plan.alloc.map(r => [
    r.b.name, r.f.name, r.f.district, r.f.province, r.q, r.f.ask, r.km, r.trips,
    r.landed.toFixed(2), accepted[`${r.f.id}|${r.b.id}`] ? 'ยืนยันแล้ว' : 'รอยืนยัน'
  ]);
  return '\uFEFF' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n');
}
