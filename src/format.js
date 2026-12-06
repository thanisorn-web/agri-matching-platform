/** ฟังก์ชันจัดรูปแบบ ไม่มีผลข้างเคียง ใช้ได้ทั้งใน UI และเทสต์ */

const MONTHS_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
                   'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** จัดรูปแบบตัวเลขไทย พร้อมคั่นหลักพันและทศนิยมตามที่กำหนด */
export function fmt(n, d = 0) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '–';
  return Number(n).toLocaleString('th-TH', {
    minimumFractionDigits: d,
    maximumFractionDigits: d
  });
}

/** escape ข้อความก่อนใส่ใน innerHTML */
export function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** แสดงวันที่เป็นพุทธศักราช รับ Date ที่เป็น UTC */
export function thDateFull(d) {
  return `${d.getUTCDate()} ${MONTHS_TH[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}`;
}

/** คีย์ของคู่ซื้อขาย ใช้ใน S.blocked และ S.accepted */
export function pairKey(farmId, buyerId) {
  return `${farmId}|${buyerId}`;
}
