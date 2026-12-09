/**
 * กติกาการลงทะเบียนสมาชิกสามบทบาท ใช้ร่วมกันทั้งฟอร์มในเบราว์เซอร์และ API ฝั่งเซิร์ฟเวอร์
 * ไฟล์นี้ไม่แตะ DOM ไม่แตะฐานข้อมูล รับข้อมูลดิบแล้วคืน { ok, errors, value }
 * รายละเอียด schema อยู่ใน docs/accounts.md
 */

import { PRODUCTS, PROV } from './data.js';

export const ROLES = {
  farmer:   { name: 'เกษตรกร', selfRegister: true },
  business: { name: 'ผู้ประกอบการสินค้าเกษตร', selfRegister: true },
  // แอดมินสมัครเองไม่ได้ สร้างด้วย npm run admin:create หรือให้แอดมินคนอื่นสร้าง
  admin:    { name: 'แอดมิน', selfRegister: false }
};

/** สถานะบัญชี เกษตรกรและผู้ประกอบการเริ่มที่ pending จนแอดมินอนุมัติ */
export const ACCOUNT_STATUS = {
  pending:   { name: 'รออนุมัติ', pill: 'p-warn' },
  active:    { name: 'ใช้งานได้', pill: 'p-ok' },
  rejected:  { name: 'ไม่อนุมัติ', pill: 'p-crit' },
  suspended: { name: 'ระงับการใช้งาน', pill: 'p-mut' }
};

/** การเปลี่ยนสถานะที่แอดมินทำได้ */
export const STATUS_MOVES = {
  pending:   ['active', 'rejected'],
  active:    ['suspended'],
  rejected:  ['active'],
  suspended: ['active']
};

export const BUSINESS_TYPES = {
  processor:  'โรงงานแปรรูป',
  lhong:      'ล้ง หรือโรงคัดแยก',
  wholesaler: 'ผู้ค้าส่ง',
  retailer:   'ผู้ค้าปลีกหรือร้านค้า',
  exporter:   'ผู้ส่งออก',
  other:      'อื่น ๆ'
};

export const PASSWORD_MIN = 8;

/* ---------- ตัวช่วยทำความสะอาดข้อมูล ---------- */

const str = v => (v === undefined || v === null ? '' : String(v).trim());

/** ตัดขีดและช่องว่างออกจากเบอร์โทร รับ 0812345678 หรือ +66812345678 */
export function normalizePhone(v) {
  let s = str(v).replace(/[\s\-().]/g, '');
  if (s.startsWith('+66')) s = '0' + s.slice(3);
  return s;
}

export function normalizeEmail(v) {
  return str(v).toLowerCase();
}

/** ตรวจเลขประจำตัว 13 หลักด้วยหลักตรวจสอบ ใช้ได้ทั้งบัตรประชาชนและเลขนิติบุคคล */
export function validThaiId13(v) {
  const s = str(v).replace(/[\s-]/g, '');
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(s[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(s[12]);
}

/** แปลงข้อความ "16.83, 100.43" หรือค่า lat lon แยก เป็นตัวเลข คืน null ถ้าไม่ได้กรอก */
function latLon(input, errors) {
  const lat = str(input.lat), lon = str(input.lon);
  if (!lat && !lon) return { lat: null, lon: null };
  const a = Number(lat), b = Number(lon);
  // กรอบกว้าง ๆ ของประเทศไทย กันการสลับ lat กับ lon
  if (!(a >= 5 && a <= 21 && b >= 97 && b <= 106)) {
    errors.lat = 'พิกัดต้องอยู่ในประเทศไทย เช่น 16.83, 100.43';
    return { lat: null, lon: null };
  }
  return { lat: a, lon: b };
}

function num(v, { min, max, label }, key, errors, required = true) {
  const s = str(v);
  if (!s) {
    if (required) errors[key] = `กรุณากรอก${label}`;
    return null;
  }
  const n = Number(s);
  if (!Number.isFinite(n) || n < min || n > max) {
    errors[key] = `${label}ต้องอยู่ระหว่าง ${min} ถึง ${max}`;
    return null;
  }
  return n;
}

function text(v, { label, max = 120 }, key, errors, required = true) {
  const s = str(v);
  if (!s) {
    if (required) errors[key] = `กรุณากรอก${label}`;
    return null;
  }
  if (s.length > max) errors[key] = `${label}ยาวเกิน ${max} ตัวอักษร`;
  return s;
}

function isoDate(v, label, key, errors) {
  const s = str(v);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) {
    errors[key] = `${label}ไม่ถูกต้อง`;
    return null;
  }
  return s;
}

/* ---------- ตรวจข้อมูลบัญชี (ทุกบทบาท) ---------- */

/** ตรวจส่วนที่ทุกบทบาทมีเหมือนกัน คืนค่าที่จะเขียนลงตาราง users */
export function validateAccount(input, errors, { noPassword = false } = {}) {
  const role = str(input.role);
  if (!ROLES[role]) errors.role = 'กรุณาเลือกประเภทสมาชิก';

  const phone = normalizePhone(input.phone);
  const email = normalizeEmail(input.email);

  // เกษตรกรหลายรายไม่มีอีเมล จึงใช้เบอร์โทรเป็นชื่อเข้าระบบหลัก
  if (!phone) errors.phone = 'กรุณากรอกเบอร์โทรศัพท์';
  else if (!/^0\d{8,9}$/.test(phone)) errors.phone = 'เบอร์โทรศัพท์ต้องเป็นตัวเลข 9 หรือ 10 หลัก ขึ้นต้นด้วย 0';

  const emailRequired = role === 'business' || role === 'admin';
  if (!email) {
    if (emailRequired) errors.email = 'กรุณากรอกอีเมล';
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    errors.email = 'รูปแบบอีเมลไม่ถูกต้อง';
  }

  const password = input.password === undefined || input.password === null ? '' : String(input.password);
  // หน้าออนไลน์ใช้บัญชี Claude ที่เข้าระบบอยู่แล้ว จึงไม่มีรหัสผ่านของระบบเอง
  if (noPassword) { /* ไม่ตรวจรหัสผ่าน */ }
  else if (password.length < PASSWORD_MIN) errors.password = `รหัสผ่านต้องยาวอย่างน้อย ${PASSWORD_MIN} ตัวอักษร`;
  else if (password.length > 200) errors.password = 'รหัสผ่านยาวเกินไป';
  else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) errors.password = 'รหัสผ่านต้องมีทั้งตัวอักษรและตัวเลข';
  if (!noPassword && input.password2 !== undefined && String(input.password2) !== password) {
    errors.password2 = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';
  }

  if (role !== 'admin' && input.consent !== true && input.consent !== 'on' && input.consent !== 'true') {
    errors.consent = 'ต้องยินยอมให้ใช้ข้อมูลเพื่อการจับคู่ซื้อขายก่อนสมัคร';
  }

  return { role, phone, email: email || null, password: noPassword ? null : password };
}

/* ---------- โปรไฟล์ตามบทบาท ---------- */

export function validateFarmer(input, errors) {
  const geo = latLon(input, errors);
  const product = str(input.product);
  if (!PRODUCTS[product]) errors.product = 'กรุณาเลือกชนิดผลผลิต';
  const province = str(input.province);
  if (!PROV[province]) errors.province = 'กรุณาเลือกจังหวัดในพื้นที่โครงการ';

  const regNo = str(input.farmerRegNo).replace(/[\s-]/g, '');
  if (regNo && !/^\d{6,20}$/.test(regNo)) errors.farmerRegNo = 'เลขทะเบียนเกษตรกรต้องเป็นตัวเลข';

  const gap = input.gap === true || input.gap === 'on' || input.gap === 'true';
  const gapCertNo = text(input.gapCertNo, { label: 'เลขที่ใบรับรอง GAP', max: 40 }, 'gapCertNo', errors, false);
  if (gap && !gapCertNo) errors.gapCertNo = 'ถ้ารับรอง GAP แล้ว กรุณากรอกเลขที่ใบรับรอง';

  return {
    fullName: text(input.fullName, { label: 'ชื่อ นามสกุล' }, 'fullName', errors),
    groupName: text(input.groupName, { label: 'ชื่อกลุ่มหรือวิสาหกิจชุมชน' }, 'groupName', errors, false),
    farmerRegNo: regNo || null,
    district: text(input.district, { label: 'อำเภอ', max: 60 }, 'district', errors),
    province,
    // แปลงแรกที่แจ้งตอนสมัคร เพิ่มแปลงอื่นได้ภายหลังในตาราง farm_plots
    plot: {
      product,
      areaRai: num(input.areaRai, { min: 1, max: 500, label: 'เนื้อที่ปลูก (ไร่)' }, 'areaRai', errors),
      gap,
      gapCertNo: gap ? gapCertNo : null,
      gapExpiry: gap ? isoDate(input.gapExpiry, 'วันหมดอายุใบรับรอง', 'gapExpiry', errors) : null,
      lat: geo.lat,
      lon: geo.lon
    }
  };
}

export function validateBusiness(input, errors) {
  const geo = latLon(input, errors);
  const businessType = str(input.businessType);
  if (!BUSINESS_TYPES[businessType]) errors.businessType = 'กรุณาเลือกประเภทกิจการ';

  const juristicId = str(input.juristicId).replace(/[\s-]/g, '');
  if (juristicId && !validThaiId13(juristicId)) errors.juristicId = 'เลขประจำตัวผู้เสียภาษีหรือเลขนิติบุคคลไม่ถูกต้อง';

  const province = str(input.province);
  if (!province) errors.province = 'กรุณาเลือกจังหวัด';
  else if (province.length > 40) errors.province = 'ชื่อจังหวัดยาวเกินไป';

  let products = input.products ?? [];
  if (!Array.isArray(products)) products = [products];
  products = [...new Set(products.map(str).filter(Boolean))];
  if (products.length === 0) errors.products = 'เลือกผลผลิตที่ต้องการรับซื้ออย่างน้อยหนึ่งชนิด';
  else if (products.some(p => !PRODUCTS[p])) errors.products = 'มีชนิดผลผลิตที่ระบบไม่รู้จัก';

  return {
    companyName: text(input.companyName, { label: 'ชื่อกิจการ' }, 'companyName', errors),
    businessType,
    juristicId: juristicId || null,
    contactName: text(input.contactName, { label: 'ชื่อผู้ติดต่อ' }, 'contactName', errors),
    district: text(input.district, { label: 'อำเภอ', max: 60 }, 'district', errors),
    province,
    address: text(input.address, { label: 'ที่อยู่', max: 300 }, 'address', errors, false),
    products,
    monthlyDemandTons: num(input.monthlyDemandTons, { min: 1, max: 5000, label: 'ปริมาณรับซื้อต่อเดือน (ตัน)' }, 'monthlyDemandTons', errors, false),
    maxPrice: num(input.maxPrice, { min: 1, max: 100, label: 'ราคารับซื้อสูงสุด (บาท/กก.)' }, 'maxPrice', errors, false),
    requireGap: input.requireGap === true || input.requireGap === 'on' || input.requireGap === 'true',
    lat: geo.lat,
    lon: geo.lon
  };
}

export function validateAdmin(input, errors) {
  return {
    fullName: text(input.fullName, { label: 'ชื่อ นามสกุล' }, 'fullName', errors),
    position: text(input.position, { label: 'ตำแหน่งหรือหน่วยงาน' }, 'position', errors, false)
  };
}

/**
 * ตรวจข้อมูลสมัครสมาชิกทั้งชุด
 * allowAdmin เป็น true เฉพาะเมื่อแอดมินที่เข้าระบบแล้วสร้างบัญชีแอดมินใหม่
 * noPassword เป็น true บนหน้าออนไลน์ ซึ่งยืนยันตัวตนด้วยบัญชี Claude แทนรหัสผ่าน
 * คืน { ok, errors: { ชื่อช่อง: ข้อความไทย }, value: { account, profile } }
 */
export function validateRegistration(input = {}, { allowAdmin = false, noPassword = false } = {}) {
  const errors = {};
  const account = validateAccount(input, errors, { noPassword });
  let profile = null;
  if (account.role === 'farmer') profile = validateFarmer(input, errors);
  else if (account.role === 'business') profile = validateBusiness(input, errors);
  else if (account.role === 'admin') {
    if (!allowAdmin) errors.role = 'สมัครเป็นแอดมินเองไม่ได้ ติดต่อผู้ดูแลระบบ';
    else profile = validateAdmin(input, errors);
  }
  return { ok: Object.keys(errors).length === 0, errors, value: { account, profile } };
}

/** ชื่อที่แสดงในระบบ ใช้ชื่อกลุ่มหรือชื่อกิจการก่อนชื่อบุคคล */
export function displayNameOf(role, profile) {
  if (!profile) return '';
  if (role === 'farmer') return profile.groupName || profile.fullName;
  if (role === 'business') return profile.companyName;
  return profile.fullName;
}
