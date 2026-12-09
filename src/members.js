/**
 * เชื่อมระบบสมาชิกเข้ากับหน้าตลาด ไม่แตะ DOM
 * - viewerOf() บอกว่าผู้ใช้ปัจจุบันเห็นหน้าไหนและแก้ข้อมูลของใครได้
 * - mergeMembers() เอารายการของสมาชิกที่อนุมัติแล้วจาก /api/market มารวมกับข้อมูลตัวอย่าง
 * - loadSession() เรียก API ครั้งเดียวตอนเปิดหน้า
 *   บนหน้าออนไลน์ (artifact บน claude.ai) ใช้ฐานข้อมูลของแพลตฟอร์มผ่าน src/cloud.js
 *   ในเครื่องใช้ server.mjs
 *   หน้าไฟล์สถิต (GitHub Pages) ไม่มีทั้งสองอย่าง ใช้โหมดทดลองที่เก็บใน localStorage (src/local-backend.js)
 *   ถ้าเก็บข้อมูลในเบราว์เซอร์ไม่ได้ด้วย เข้าโหมดสาธิต
 */

import { connectCloud, cloudApi } from './cloud.js';
import { localApi } from './local-backend.js';

/** ตัวส่งคำขอที่ใช้อยู่ ค่าตั้งต้นคือ fetch ไปที่ server.mjs หน้าออนไลน์เปลี่ยนเป็น cloudApi */
let transport = null;
/** 'server' | 'cloud' | 'local' | null */
export let backend = null;

/** หน้าที่แต่ละบทบาทเห็น โหมดสาธิตคือไม่มีเซิร์ฟเวอร์ เห็นทุกหน้าเหมือนต้นแบบเดิม */
export const ROLE_VIEWS = {
  demo:     ['market', 'farmer', 'buyer', 'admin', 'db'],
  guest:    ['market'],
  pending:  ['market'],
  farmer:   ['market', 'farmer'],
  business: ['market', 'buyer'],
  admin:    ['market', 'farmer', 'buyer', 'admin', 'db']
};

/**
 * @param user ผลจาก /api/me (null เมื่อยังไม่เข้าระบบ)
 * @param online เซิร์ฟเวอร์ตอบหรือไม่
 */
export function viewerOf(user, online = true) {
  let mode;
  if (!online) mode = 'demo';
  else if (!user) mode = 'guest';
  else if (user.role === 'admin') mode = 'admin';
  else if (user.status !== 'active') mode = 'pending';
  else mode = user.role;
  return { mode, user: user ?? null, views: ROLE_VIEWS[mode] };
}

export const canSee = (viewer, view) => viewer.views.includes(view);

/** แก้หรือเลือกแปลงนี้ได้ไหม เกษตรกรได้เฉพาะแปลงตัวเอง แอดมินและโหมดสาธิตได้ทุกแปลง */
export function ownsFarm(viewer, farm) {
  if (viewer.mode === 'admin' || viewer.mode === 'demo') return true;
  return viewer.mode === 'farmer' && farm?.ownerId === viewer.user.id;
}

export function ownsBuyer(viewer, buyer) {
  if (viewer.mode === 'admin' || viewer.mode === 'demo') return true;
  return viewer.mode === 'business' && buyer?.ownerId === viewer.user.id;
}

/**
 * รวมรายการสมาชิกเข้า S.farms และ S.buyers
 * รายการสมาชิกที่เคยโหลดไว้แล้วใช้ฉบับในเครื่อง เพราะอาจแก้วันหัวปลีออกหรือราคาไว้ในหน้าเกษตรกร
 * รายการที่ไม่อยู่ใน market แล้ว (ถูกระงับ) ถูกตัดออก
 */
export function mergeMembers(S, market) {
  const keep = (local, incoming) => {
    const byId = new Map(local.filter(x => x.member).map(x => [x.id, x]));
    return [...local.filter(x => !x.member), ...incoming.map(x => byId.get(x.id) ?? x)];
  };
  S.farms = keep(S.farms, market.farms ?? []);
  S.buyers = keep(S.buyers, market.buyers ?? []);
}

/** เลือกแปลงและผู้ซื้อเริ่มต้นให้ตรงกับเจ้าของบัญชี */
export function selectOwn(S, viewer) {
  if (viewer.mode === 'farmer') {
    const own = S.farms.find(f => ownsFarm(viewer, f));
    if (own && !ownsFarm(viewer, S.farms.find(f => f.id === S.farmSel))) S.farmSel = own.id;
  }
  if (viewer.mode === 'business') {
    const own = S.buyers.find(b => ownsBuyer(viewer, b));
    if (own) S.buyerSel = own.id;
  }
}

/** ถามเซิร์ฟเวอร์ว่าใครเข้าระบบอยู่ และดึงรายการตลาดของสมาชิก */
export async function loadSession(fetchFn = globalThis.fetch) {
  // หน้าออนไลน์มี globalThis.claude ใช้ฐานข้อมูลของแพลตฟอร์มแทนเซิร์ฟเวอร์
  if (globalThis.claude?.use) {
    const c = await connectCloud();
    if (!c) return { online: false, user: null, market: null };
    transport = cloudApi(c);
    backend = 'cloud';
    const [me, market] = await Promise.all([callApi('GET', '/api/me'), callApi('GET', '/api/market')]);
    if (me.status !== 200 || market.status !== 200) return { online: false, user: null, market: null };
    return { online: true, user: me.body.user, market: market.body };
  }
  try {
    const [me, market] = await Promise.all([
      fetchFn('/api/me', { credentials: 'same-origin' }),
      fetchFn('/api/market', { credentials: 'same-origin' })
    ]);
    if (me.ok && market.ok) {
      const session = { online: true, user: (await me.json()).user, market: await market.json() };
      backend = 'server';
      return session;
    }
  } catch {
    /* ไม่มีเซิร์ฟเวอร์ ลองโหมดทดลองต่อ */
  }
  return loadLocal();
}

/** โหมดทดลองในเบราว์เซอร์ สำหรับหน้าไฟล์สถิต */
async function loadLocal() {
  try {
    if (!globalThis.localStorage || !globalThis.crypto?.subtle) throw new Error('no storage');
    transport = localApi(globalThis.localStorage);
    const [me, market] = await Promise.all([callApi('GET', '/api/me'), callApi('GET', '/api/market')]);
    if (me.status !== 200 || market.status !== 200) throw new Error('local failed');
    backend = 'local';
    return { online: true, user: me.body.user, market: market.body };
  } catch {
    transport = null;
    backend = null;
    return { online: false, user: null, market: null };
  }
}

/** เรียก API ของแอดมินจากหน้าหลัก คืน { status, body } */
export async function callApi(method, path, body, fetchFn = globalThis.fetch) {
  if (transport) return transport(method, path, body);
  try {
    const res = await fetchFn(path, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json() };
  } catch {
    return { status: 0, body: { error: 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้' } };
  }
}
