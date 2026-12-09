/**
 * แปลงสมาชิกที่อนุมัติแล้วเป็น farm และ buyer รูปแบบเดียวกับ makeFarms() makeBuyers()
 * ใช้ร่วมกันทั้งเซิร์ฟเวอร์ (server/market.mjs) และหน้าออนไลน์ (src/cloud.js) ไม่แตะ DOM
 * รับผู้ใช้รูปแบบเดียวกับ getUser() คือ { id, role, displayName, profile }
 * ค่าที่ตอนสมัครยังไม่ถาม (วันหัวปลีออก ราคา ขนาดผล สัดส่วนเม็ด) ใช้ค่าตั้งต้นและติดธง estimated
 */

import { PRODUCTS, PROV, latLonToXY, todayISO, addDays } from './data.js';
import { BUSINESS_TYPES } from './register.js';

/** ค่าตั้งต้นของช่องที่ยังไม่ได้ถามตอนสมัคร เกษตรกรแก้ได้ในหน้าเกษตรกร */
export const MEMBER_DEFAULTS = { ask: 7.0, size: 'M', seed: 0.01, harvestInDays: 14, buyDays: 30, demand: 30, maxPrice: 8.0 };

/** ตัวเลขคงที่จาก id ใช้ขยับจุดที่ไม่มีพิกัดไม่ให้ทับกัน id อาจเป็นตัวเลขหรือข้อความ */
function jitterOf(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return (h % 11) - 5;
}

function xyOf(lat, lon, province, id) {
  if (Number.isFinite(lat) && Number.isFinite(lon)) return latLonToXY(lat, lon);
  const [x, y] = PROV[province] ?? PROV['พิษณุโลก'];
  const j = jitterOf(id);
  return { x: x + j, y: y - j };
}

const amphoe = d => (String(d).startsWith('อ.') ? String(d) : `อ.${d}`);

export function farmsOf(u, today) {
  const p = u.profile ?? {};
  return (p.plots ?? []).filter(pl => PRODUCTS[pl.product]).map((pl, i) => ({
    id: `M${u.id}-${pl.id ?? i + 1}`,
    name: u.displayName,
    district: amphoe(p.district),
    province: p.province,
    ...xyOf(pl.lat, pl.lon, p.province, `${u.id}-${i}`),
    ...(Number.isFinite(pl.lat) ? { lat: pl.lat, lon: pl.lon } : {}),
    product: pl.product,
    area: pl.areaRai,
    // ยังไม่รู้วันหัวปลีออก สมมติว่าเก็บได้ในอีกสองสัปดาห์
    flower: pl.flowerDate ?? addDays(today, MEMBER_DEFAULTS.harvestInDays - PRODUCTS[pl.product].ageDays),
    gap: Boolean(pl.gap),
    size: MEMBER_DEFAULTS.size,
    seed: MEMBER_DEFAULTS.seed,
    ask: MEMBER_DEFAULTS.ask,
    member: true,
    ownerId: u.id,
    estimated: pl.flowerDate ? ['ask', 'size', 'seed'] : ['flower', 'ask', 'size', 'seed']
  }));
}

export function buyerOf(u, today) {
  const p = u.profile ?? {};
  const product = (p.products ?? []).find(k => PRODUCTS[k]);
  if (!product) return null;
  return {
    id: `M${u.id}`,
    name: u.displayName,
    place: `${amphoe(p.district)} จ.${p.province}`,
    ...xyOf(p.lat, p.lon, p.province, u.id),
    // แบบจำลองรับผลผลิตได้ชนิดเดียวต่อผู้ซื้อ ใช้ชนิดแรกที่เลือก
    product,
    demand: p.monthlyDemandTons ?? MEMBER_DEFAULTS.demand,
    maxPrice: p.maxPrice ?? MEMBER_DEFAULTS.maxPrice,
    from: today,
    due: addDays(today, MEMBER_DEFAULTS.buyDays),
    needGap: Boolean(p.requireGap),
    needLarge: false,
    needSeedless: false,
    use: `${BUSINESS_TYPES[p.businessType] ?? 'ผู้ประกอบการ'} สมาชิกที่ลงทะเบียนในระบบ`,
    member: true,
    ownerId: u.id
  };
}

/** รับรายชื่อผู้ใช้ที่อนุมัติแล้ว คืน { farms, buyers } ไม่มีเบอร์โทรหรืออีเมลในผลลัพธ์ */
export function membersToMarket(users, now = new Date()) {
  const today = todayISO(now);
  const active = users.filter(u => u.status === 'active');
  return {
    farms: active.filter(u => u.role === 'farmer').flatMap(u => farmsOf(u, today)),
    buyers: active.filter(u => u.role === 'business').map(u => buyerOf(u, today)).filter(Boolean)
  };
}
