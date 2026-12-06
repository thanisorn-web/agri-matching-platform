/**
 * สถานะการขนส่งของแต่ละคู่ซื้อขายในแผน
 * ไฟล์นี้ไม่แตะ DOM ทุกฟังก์ชันรับเวลาปัจจุบันเป็นพารามิเตอร์เพื่อให้เขียนเทสต์ได้
 *
 * S.shipments[pairKey] = { done, departedAt, problem, log: [{ at, text }] }
 *   done        จำนวนเที่ยวที่ส่งถึงแล้ว
 *   departedAt  เวลาออกรถของเที่ยวที่กำลังวิ่ง (ms) หรือ null
 *   problem     ข้อความแจ้งปัญหา หรือ null
 */

import { pairKey } from './format.js';

export const STATUS = {
  planned:   { label: 'รอเกษตรกรยืนยัน', tone: 'mut' },
  ready:     { label: 'ยืนยันแล้ว รอออกรถ', tone: 'ink' },
  transit:   { label: 'กำลังขนส่ง', tone: 'warn' },
  delivered: { label: 'ส่งครบแล้ว', tone: 'ok' },
  problem:   { label: 'มีปัญหา', tone: 'crit' }
};

const HOUR = 3600000;

/** สถานะของแถวในแผน (row มาจาก plan.alloc) */
export function shipmentOf(S, row, now = Date.now()) {
  const key = pairKey(row.f.id, row.b.id);
  const rec = S.shipments?.[key] ?? {};
  const done = Math.min(rec.done ?? 0, row.trips);
  const accepted = Boolean(S.accepted?.[key]);

  let status;
  if (rec.problem) status = 'problem';
  else if (done >= row.trips) status = 'delivered';
  else if (rec.departedAt != null) status = 'transit';
  else if (accepted) status = 'ready';
  else status = 'planned';

  // ความคืบหน้าของเที่ยวที่กำลังวิ่ง เทียบเวลาที่ผ่านไปกับเวลาเดินทางโดยประมาณ
  let progress = 0, eta = null, overdue = false;
  if (rec.departedAt != null) {
    const travel = row.hr * HOUR;
    progress = Math.max(0, Math.min(1, (now - rec.departedAt) / travel));
    eta = rec.departedAt + travel;
    overdue = now > eta;
  }

  const tonsPerTrip = row.trips ? row.q / row.trips : 0;
  return {
    key, status, done, trips: row.trips, accepted, progress, eta, overdue,
    deliveredTons: Math.min(row.q, done * tonsPerTrip),
    problem: rec.problem ?? null,
    log: rec.log ?? []
  };
}

function record(S, key) {
  S.shipments ??= {};
  S.shipments[key] ??= { done: 0, departedAt: null, problem: null, log: [] };
  return S.shipments[key];
}

function note(rec, now, text) {
  rec.log = [...(rec.log ?? []), { at: now, text }].slice(-20);
}

/** ออกรถเที่ยวถัดไป ทำได้เมื่อเกษตรกรยืนยันแล้วและยังไม่มีเที่ยวที่กำลังวิ่ง */
export function dispatchTrip(S, row, now = Date.now()) {
  const s = shipmentOf(S, row, now);
  if (!s.accepted || s.status === 'transit' || s.status === 'delivered' || s.status === 'problem') return false;
  const rec = record(S, s.key);
  rec.departedAt = now;
  note(rec, now, `ออกรถเที่ยวที่ ${s.done + 1} จาก ${s.trips}`);
  return true;
}

/** ยืนยันว่าเที่ยวที่กำลังวิ่งถึงปลายทางแล้ว */
export function arriveTrip(S, row, now = Date.now()) {
  const s = shipmentOf(S, row, now);
  if (s.status !== 'transit') return false;
  const rec = record(S, s.key);
  rec.done = s.done + 1;
  rec.departedAt = null;
  note(rec, now, `รับของเที่ยวที่ ${rec.done} แล้ว`);
  return true;
}

/** แจ้งปัญหา (เช่น รถเสีย ผลผลิตไม่ผ่านตรวจ) หรือส่ง null เพื่อเคลียร์ */
export function setProblem(S, row, text, now = Date.now()) {
  const rec = record(S, pairKey(row.f.id, row.b.id));
  rec.problem = text || null;
  note(rec, now, text ? `แจ้งปัญหา: ${text}` : 'แก้ปัญหาแล้ว');
  return true;
}

/** สรุปของผู้ซื้อหนึ่งราย */
export function shipmentSummary(S, rows, now = Date.now()) {
  const out = { delivered: 0, transit: 0, problem: 0, tripsDone: 0, trips: 0 };
  for (const r of rows) {
    const s = shipmentOf(S, r, now);
    out.delivered += s.deliveredTons;
    out.tripsDone += s.done;
    out.trips += s.trips;
    if (s.status === 'transit') out.transit++;
    if (s.status === 'problem') out.problem++;
  }
  return out;
}
