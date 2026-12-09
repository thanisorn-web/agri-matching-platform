/** เทสต์กติกาการลงทะเบียน (src/register.js) ไม่ต้องใช้ฐานข้อมูล */

import test from 'node:test';
import assert from 'node:assert/strict';

import { validateRegistration, validThaiId13, normalizePhone, displayNameOf } from '../src/register.js';
import { FARMER, BUSINESS } from './fixtures/accounts.mjs';

test('เกษตรกรกรอกครบผ่าน และเบอร์โทรถูกจัดรูปแบบ', () => {
  const v = validateRegistration(FARMER);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.account.phone, '0812345678');
  assert.equal(v.value.account.email, null, 'เกษตรกรไม่ต้องมีอีเมล');
  assert.equal(v.value.profile.plot.areaRai, 12);
  assert.equal(v.value.profile.plot.gap, true);
  assert.equal(displayNameOf('farmer', v.value.profile), 'วิสาหกิจชุมชนกล้วยบางกระทุ่ม');
});

test('ผู้ประกอบการต้องมีอีเมล และอีเมลถูกแปลงเป็นตัวเล็ก', () => {
  const v = validateRegistration(BUSINESS);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.value.account.email, 'buy@example.com');
  assert.deepEqual(v.value.profile.products, ['maliong']);
  const noEmail = validateRegistration({ ...BUSINESS, email: '' });
  assert.ok(noEmail.errors.email);
});

test('สมัครเป็นแอดมินเองไม่ได้ ต้องให้แอดมินสร้าง', () => {
  const input = { role: 'admin', fullName: 'ผู้ดูแล', phone: '0811111111', email: 'a@x.th', password: 'admin1234' };
  assert.ok(validateRegistration(input).errors.role);
  assert.equal(validateRegistration(input, { allowAdmin: true }).ok, true);
});

test('ข้อมูลผิดได้ข้อความภาษาไทยรายช่อง', () => {
  const v = validateRegistration({
    ...FARMER, phone: '12345', password: 'short', password2: 'x', province: 'กรุงเทพมหานคร',
    product: 'durian', areaRai: '0', consent: false, gapCertNo: '', lat: '100.3', lon: '16.5'
  });
  assert.equal(v.ok, false);
  for (const k of ['phone', 'password', 'password2', 'province', 'product', 'areaRai', 'consent', 'gapCertNo', 'lat']) {
    assert.ok(v.errors[k], `ควรมีข้อผิดพลาดที่ช่อง ${k}`);
    assert.match(v.errors[k], /[฀-๿]/, 'ข้อความต้องเป็นภาษาไทย');
  }
});

test('รหัสผ่านต้องมีทั้งตัวอักษรและตัวเลข', () => {
  assert.ok(validateRegistration({ ...FARMER, password: '12345678', password2: undefined }).errors.password);
  assert.ok(validateRegistration({ ...FARMER, password: 'abcdefgh', password2: undefined }).errors.password);
});

test('ตรวจหลักตรวจสอบเลข 13 หลัก', () => {
  assert.equal(validThaiId13('0105536000313'), true);
  assert.equal(validThaiId13('0105536000314'), false);
  assert.equal(validThaiId13('12345'), false);
  assert.ok(validateRegistration({ ...BUSINESS, juristicId: '0105536000314' }).errors.juristicId);
  assert.equal(validateRegistration({ ...BUSINESS, juristicId: '' }).ok, true, 'เลขนิติบุคคลเว้นว่างได้');
});

test('เบอร์ +66 แปลงเป็น 0', () => {
  assert.equal(normalizePhone('+66 81 234 5678'), '0812345678');
});
