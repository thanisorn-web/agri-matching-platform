/**
 * ข้อมูลหน้าตลาดจากสมาชิกที่อนุมัติแล้วในฐานข้อมูล SQLite
 * การแปลงเป็น farm และ buyer อยู่ใน src/market-shape.js ซึ่งหน้าออนไลน์ใช้ชุดเดียวกัน
 */

import { getUser } from './db.mjs';
import { membersToMarket } from '../src/market-shape.js';

export { MEMBER_DEFAULTS } from '../src/market-shape.js';

export function marketData(db, now = new Date()) {
  const ids = db.prepare(
    `SELECT id FROM users WHERE status = 'active' AND role IN ('farmer','business') ORDER BY id`
  ).all().map(r => r.id);
  return membersToMarket(ids.map(id => getUser(db, id)), now);
}
