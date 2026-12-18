/**
 * ข้อมูลตั้งต้นและค่าคงที่ของแบบจำลอง
 * ตัวเลขที่มาจากการสัมภาษณ์จริงระบุไว้ใน README.md
 */

/** image คือภาพตัวอย่างบนการ์ดหน้าตลาด อยู่ใน assets/produce เปลี่ยนเป็นรูปถ่ายจริงได้โดยแก้พาธนี้ */
export const PRODUCTS = {
  // shelfDays คือจำนวนวันที่ผลผลิตรอส่งได้หลังเก็บเกี่ยวก่อนสุกเกินกว่าที่ผู้ซื้อรับได้ (ค่าประมาณ ต้องยืนยันกับล้ง)
  maliong: { name: 'กล้วยน้ำหว้า มะลิอ่อง', ageDays: 110, maxHours: 4.0, yieldRai: 1.55, shelfDays: 10, image: 'assets/produce/maliong.svg' },
  hom:     { name: 'กล้วยหอมทอง',          ageDays: 120, maxHours: 3.5, yieldRai: 2.10, shelfDays: 7, image: 'assets/produce/hom.svg' }
};

/** พิกัดอ้างอิงรายจังหวัด หน่วยเป็นกิโลเมตรบนระนาบสมมติ จุดกำเนิดอยู่ที่บางกระทุ่ม */
export const PROV = {
  'พิษณุโลก':  [8, 20],
  'สุโขทัย':   [-45, 46],
  'อุตรดิตถ์': [-4, 118],
  'พิจิตร':    [8, -55],
  'นครสวรรค์': [-10, -116],
  'ตาก':       [-126, 78]
};

/**
 * จุดอ้างอิงของระนาบพิกัด (อ.บางกระทุ่ม จ.พิษณุโลก) ใช้แปลงละติจูดลองจิจูดเป็นกิโลเมตร
 * 1 องศาลองจิจูดที่ละติจูด 16.6 องศาราว 106.7 กม. และ 1 องศาละติจูดราว 110.6 กม.
 */
export const GEO_ORIGIN = { lat: 16.578, lon: 100.302, kmPerLon: 106.7, kmPerLat: 110.6 };

/** แปลงละติจูดลองจิจูดเป็นพิกัดบนระนาบ หน่วยกิโลเมตร */
export function latLonToXY(lat, lon) {
  return {
    x: Math.round((lon - GEO_ORIGIN.lon) * GEO_ORIGIN.kmPerLon * 10) / 10,
    y: Math.round((lat - GEO_ORIGIN.lat) * GEO_ORIGIN.kmPerLat * 10) / 10
  };
}

/** แปลงพิกัดบนระนาบ (กม.) กลับเป็นละติจูดลองจิจูด ใช้กับแผนที่จริงเมื่อแปลงหรือผู้ซื้อไม่มีพิกัด GPS */
export function xyToLatLon(x, y) {
  return {
    lat: Math.round((GEO_ORIGIN.lat + y / GEO_ORIGIN.kmPerLat) * 1e5) / 1e5,
    lon: Math.round((GEO_ORIGIN.lon + x / GEO_ORIGIN.kmPerLon) * 1e5) / 1e5
  };
}

/** รหัสกฎคัดกรอง ต้องตรงกับ docs/model.md */
export const RULES = {
  R0:  'เกษตรกรปฏิเสธข้อเสนอนี้',
  C1:  'ชนิดหรือพันธุ์ไม่ตรงความต้องการ',
  C2:  'เวลาเดินทางเกินที่สินค้ารับได้',
  N5:  'ยังไม่ได้รับรอง GAP',
  N9:  'ขนาดผลไม่ถึงเกณฑ์ของโรงงาน',
  N8:  'โอกาสผ่านการสุ่มตรวจเม็ดต่ำกว่าเกณฑ์',
  N11: 'วันเก็บเกี่ยวไม่อยู่ในช่วงรับของ (ช้าเกิน หรือเร็วจนสุกก่อนส่ง)',
  C3:  'ต้นทุนถึงปลายทางเกินราคารับซื้อ'
};

export const DEFAULTS = {
  grid: 4,          // จำนวนช่วงตาราง ε ของ AUGMECON2
  scen: 30,         // จำนวนฉากทัศน์ผลผลิต
  alpha: 0.10,      // ระดับนัยสำคัญของ chance constraint
  beta: 0.90,       // ระดับของ CVaR
  cap: 4,           // ความจุรถกระบะ ตันต่อเที่ยว
  cv: 0.12,         // ความผันผวนผลผลิตรายจังหวัด
  tripBase: 2000,   // ค่าขนส่งคงที่ต่อเที่ยว บาท
  tripKm: 24,       // ค่าขนส่งเพิ่มตามระยะ บาทต่อกิโลเมตร
  includePrice: true
};

/** น้ำหนักของ f1 เวลา f2 การกระจายรายได้ f3 ต้นทุน f4 ความเสี่ยง */
export const DEFAULT_WEIGHTS = { time: 15, fair: 20, cost: 45, risk: 20 };

/**
 * วันที่ในข้อมูลตัวอย่างเขียนไว้เทียบกับวันอ้างอิงนี้ แล้วเลื่อนให้สัมพันธ์กับวันนี้ตอนสร้างข้อมูล
 * ข้อมูลตัวอย่างจึงไม่ล้าสมัย ความสัมพันธ์ระหว่างวันหัวปลีออกกับวันส่งมอบยังเหมือนเดิมทุกครั้ง
 */
export const SAMPLE_REF_DATE = '2026-10-15';

/** วันนี้ในรูป YYYY-MM-DD ตามเวลาท้องถิ่นของเครื่อง */
export function todayISO(now = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** บวกจำนวนวันให้วันที่รูป YYYY-MM-DD */
export function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function shiftDays(base) {
  const a = Date.parse(`${SAMPLE_REF_DATE}T00:00:00Z`);
  const b = Date.parse(`${todayISO(base)}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

/** ผู้ประกอบการ ข้อมูลเงื่อนไขการรับซื้อมาจากบันทึกสัมภาษณ์ */
const BUYER_SEED = [
  { id: 'B1', name: 'จิราพร กล้วยตาก', place: 'อ.บางกระทุ่ม จ.พิษณุโลก', x: 0, y: 0,
    product: 'maliong', demand: 100, maxPrice: 8.50, from: '2026-10-16', due: '2026-11-15',
    needGap: true, needLarge: true, needSeedless: false,
    use: 'กล้วยตาก ต้องการผลใหญ่ อัตราแปลงสภาพ 20%' },
  { id: 'B2', name: 'พิมพ์พร บานาน่า อินเตอร์ฟู้ด', place: 'อ.เมือง จ.สุโขทัย', x: -48, y: 44,
    product: 'maliong', demand: 30, maxPrice: 8.00, from: '2026-10-22', due: '2026-11-05',
    needGap: true, needLarge: false, needSeedless: true,
    use: 'กล้วยฉาบ 3 รอบ รอบละ 10 วัน รอบละ 30 ตัน ต้องไม่มีเม็ด' },
  { id: 'B3', name: 'ตลาดกลางผักและผลไม้', place: 'อ.เมือง จ.พิษณุโลก', x: 4, y: 26,
    product: 'maliong', demand: 40, maxPrice: 7.90, from: '2026-10-16', due: '2026-11-30',
    needGap: false, needLarge: false, needSeedless: false,
    use: 'ขายสด รับได้ทุกเกรด ไม่บังคับ GAP' }
];

/** แปลงเพาะปลูก ข้อมูลสมมติเพื่อสาธิต ต้องแทนด้วยข้อมูลจริงก่อนใช้งาน */
const FARM_SEED = [
  ['F01', 'วิสาหกิจชุมชนเนินกุ่ม',    'อ.บางกระทุ่ม',     'พิษณุโลก',   6,   -6,  'maliong',  8, '2026-07-02', true,  'L', 0.004, 7.00],
  ['F02', 'กลุ่มแปลงใหญ่วังทอง',       'อ.วังทอง',         'พิษณุโลก',  22,   14,  'hom',     14, '2026-06-20', true,  'L', 0.010, 9.50],
  ['F03', 'สหกรณ์การเกษตรพรหมพิราม',   'อ.พรหมพิราม',      'พิษณุโลก',  -6,   58,  'maliong', 22, '2026-06-25', true,  'L', 0.006, 6.70],
  ['F04', 'กลุ่มเกษตรกรตรอน',          'อ.ตรอน',           'อุตรดิตถ์',   6,  112,  'maliong', 30, '2026-06-18', true,  'L', 0.003, 6.50],
  ['F05', 'วิสาหกิจชุมชนลับแล',        'อ.ลับแล',          'อุตรดิตถ์', -14,  126,  'maliong', 18, '2026-06-28', false, 'L', 0.008, 6.20],
  ['F06', 'กลุ่มเกษตรกรสามง่าม',       'อ.สามง่าม',        'พิจิตร',    14,  -48,  'maliong', 24, '2026-07-05', true,  'M', 0.012, 6.80],
  ['F07', 'สหกรณ์โพธิ์ประทับช้าง',     'อ.โพธิ์ประทับช้าง', 'พิจิตร',     2,  -62,  'maliong', 16, '2026-07-12', true,  'L', 0.002, 6.90],
  ['F08', 'กลุ่มเกษตรกรบรรพตพิสัย',    'อ.บรรพตพิสัย',     'นครสวรรค์', -10, -116,  'maliong', 20, '2026-06-22', true,  'L', 0.015, 6.20],
  ['F09', 'วิสาหกิจชุมชนบ้านตาก',      'อ.บ้านตาก',        'ตาก',     -126,   78,  'maliong', 26, '2026-06-30', false, 'L', 0.005, 6.00],
  ['F10', 'กลุ่มเกษตรกรกงไกรลาศ',      'อ.กงไกรลาศ',       'สุโขทัย',  -30,   40,  'maliong', 12, '2026-08-20', true,  'M', 0.004, 7.20],
  ['F11', 'สวนกล้วยศรีสำโรง',          'อ.ศรีสำโรง',       'สุโขทัย',  -62,   56,  'hom',     10, '2026-07-08', false, 'S', 0.020, 8.80],
  ['F12', 'กลุ่มเกษตรกรวัดโบสถ์',      'อ.วัดโบสถ์',       'พิษณุโลก',  10,   46,  'maliong', 15, '2026-07-01', true,  'L', 0.007, 7.40]
];

/** สร้างแปลงตัวอย่าง วันที่ถูกเลื่อนให้สัมพันธ์กับ base (ค่าตั้งต้นคือวันนี้) */
export function makeFarms(base = new Date()) {
  const k = shiftDays(base);
  return FARM_SEED.map(([id, name, district, province, x, y, product, area, flower, gap, size, seed, ask]) =>
    ({ id, name, district, province, x, y, product, area, flower: addDays(flower, k), gap, size, seed, ask }));
}

/** สร้างผู้ประกอบการตัวอย่าง วันที่ถูกเลื่อนแบบเดียวกับ makeFarms */
export function makeBuyers(base = new Date()) {
  const k = shiftDays(base);
  return BUYER_SEED.map(b => ({ ...b, from: addDays(b.from, k), due: addDays(b.due, k) }));
}

/** การแมป property ในออนโทโลยีเข้ากับสัญลักษณ์ในสมการ ใช้แสดงในหน้าฐานข้อมูล */
export const ONTOLOGY_MAP = [
  ['Farm', 'hasPlantedArea', 'Ã', 'ไร่', 'คำนวณอุปทานพยากรณ์'],
  ['Farm', 'hasFloweringDate', 'h', 'วันที่', 'N11 กรอบเก็บเกี่ยว'],
  ['Farm', 'hasGapCertificate', 'gap', '0 หรือ 1', 'N5 มาตรฐาน'],
  ['Farm', 'hasSeedRate', 'θ', 'สัดส่วน', 'N8 สุ่มตรวจเม็ด'],
  ['Farm', 'hasFruitSize', 'g', 'L M S', 'N9 ขนาดผล'],
  ['SupplyOffer', 'hasAskPrice', 'π', 'บาท/กก.', 'f3 และ C3'],
  ['SupplyOffer', 'hasQuantity', 'Ŝ', 'ตัน', 'K2 และ K5'],
  ['DemandRequest', 'hasQuantity', 'D', 'ตัน', 'K3 และ K6'],
  ['DemandRequest', 'hasMaxPrice', 'ρ', 'บาท/กก.', 'C3 ความสอดคล้องราคา'],
  ['DemandRequest', 'hasDueDate', 'b', 'วันที่', 'C4 และ N11'],
  ['DemandRequest', 'hasWindowStart', 'a', 'วันที่', 'N11 ช่วงรับของ'],
  ['AgriProduct', 'hasShelfLife', 'L', 'ชั่วโมง', 'C2 อายุการเก็บ'],
  ['AgriProduct', 'hasYieldRate', 'α', 'สัดส่วน', 'N10 แปลงสภาพ'],
  ['PackingHouse', 'hasGradeRatio', 'γ', 'สัดส่วน', 'N1 สมดุลการไหล'],
  ['Route', 'hasDistance', 'd', 'กม.', 'f3 และ C3'],
  ['Route', 'hasTravelTime', 't', 'ชั่วโมง', 'f1 และ C2'],
  ['Vehicle', 'hasCapacity', 'Q', 'ตัน/เที่ยว', 'K7 และ N14'],
  ['Vehicle', 'hasTripCost', 'F', 'บาท/เที่ยว', 'N15 ค่าขนส่งเหมารถ']
];
