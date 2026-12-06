/**
 * บันทึกและอ่าน state จาก localStorage
 * เก็บเฉพาะในเบราว์เซอร์เครื่องที่เปิด ไม่ส่งออกไปที่ใด
 * ทุกการเรียกต้องอยู่ใน try/catch เพราะโหมดส่วนตัวหรือการปิด site data จะโยน error
 */

import { DEFAULTS, DEFAULT_WEIGHTS } from './data.js';

export const STORE_KEY = 'agri-lnl-1';

export function save(S) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      farms: S.farms, buyers: S.buyers, p: S.p, w: S.w,
      blocked: S.blocked, accepted: S.accepted, shipments: S.shipments,
      farmSel: S.farmSel, buyerSel: S.buyerSel
    }));
    S.stored = true;
  } catch {
    S.stored = false;
  }
}

/** อ่านค่าที่บันทึกไว้ทับลงใน S คืน true เมื่ออ่านได้ */
export function load(S) {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return false;
    const d = JSON.parse(raw);
    if (!d?.farms?.length || !d?.buyers?.length) return false;

    S.farms = d.farms;
    S.buyers = d.buyers;
    S.p = { ...DEFAULTS, ...(d.p ?? {}) };
    // ข้อมูลรุ่นก่อนเก็บน้ำหนัก dist (ระยะทาง) ซึ่งถูกแทนด้วย fair (การกระจายรายได้)
    const w = { ...(d.w ?? {}) };
    delete w.dist;
    S.w = { ...DEFAULT_WEIGHTS, ...w };
    S.blocked = d.blocked ?? {};
    S.accepted = d.accepted ?? {};
    S.shipments = d.shipments ?? {};
    if (d.farmSel) S.farmSel = d.farmSel;
    if (d.buyerSel) S.buyerSel = d.buyerSel;
    S.stored = true;
    return true;
  } catch {
    return false;
  }
}

export function clearStore(S) {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    /* ไม่ต้องทำอะไร */
  }
  S.stored = false;
}
