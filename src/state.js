/** รูปร่างของ state กลาง ทุกส่วนของแอปอ่านและเขียนผ่านวัตถุนี้ */

import { makeFarms, makeBuyers, DEFAULTS, DEFAULT_WEIGHTS } from './data.js';
import { viewerOf } from './members.js';

export function initialState() {
  return {
    farms: makeFarms(),
    buyers: makeBuyers(),

    /** พารามิเตอร์ของแบบจำลอง ปรับได้จากหน้าแอดมิน */
    p: { ...DEFAULTS },

    /** น้ำหนักความสำคัญสำหรับ TOPSIS ปรับได้จากหน้าผู้ประกอบการ */
    w: { ...DEFAULT_WEIGHTS },

    /** คู่ที่เกษตรกรปฏิเสธ คีย์คือ pairKey ถูกตัดด้วยกฎ R0 */
    blocked: {},

    /** คู่ที่เกษตรกรยืนยันรับข้อเสนอแล้ว ค่าเป็น { q: ตันที่ตกลง } เอนจินตรึงคู่เหล่านี้ไว้ก่อนจัดสรรส่วนที่เหลือ */
    accepted: {},

    /** สถานะการขนส่งรายคู่ ดู src/shipment.js */
    shipments: {},

    farmSel: 'F01',
    buyerSel: 'B1',

    /** ดัชนีแผนบน Pareto front ที่ผู้ใช้เลือกเอง null คือใช้แผนที่ TOPSIS แนะนำ */
    planSel: null,

    /** ผลลัพธ์ล่าสุดจาก solve() */
    result: null,

    /** ผู้ใช้ที่เข้าระบบและหน้าที่เห็นได้ ดู src/members.js ไม่บันทึกลง localStorage */
    viewer: viewerOf(null, false),

    /** บันทึกลง localStorage สำเร็จหรือไม่ */
    stored: false
  };
}

/** แผนที่กำลังแสดงอยู่ */
export function currentPlan(S) {
  if (!S.result || S.result.front.length === 0) return null;
  return S.result.front[currentPlanIndex(S)];
}

export function currentPlanIndex(S) {
  if (!S.result) return 0;
  if (S.planSel !== null && S.planSel < S.result.front.length) return S.planSel;
  return S.result.best;
}

export function selectedFarm(S) {
  return S.farms.find(f => f.id === S.farmSel) ?? S.farms[0];
}

export function selectedBuyer(S) {
  return S.buyers.find(b => b.id === S.buyerSel) ?? S.buyers[0];
}
