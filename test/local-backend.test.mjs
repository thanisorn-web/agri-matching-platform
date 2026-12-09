/** เทสต์โหมดทดลองในเบราว์เซอร์ (src/local-backend.js) ด้วยที่เก็บจำลองแทน localStorage */

import test from 'node:test';
import assert from 'node:assert/strict';

import { localApi, resetLocal, DEMO_ACCOUNTS, hashLocal, verifyLocal } from '../src/local-backend.js';
import { FARMER } from './fixtures/accounts.mjs';

function memoryStorage() {
  const m = new Map();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m };
}

test('รหัสผ่าน hash แล้วตรวจได้', async () => {
  const h = await hashLocal('kluay2026');
  assert.doesNotMatch(h, /kluay2026/);
  assert.equal(await verifyLocal('kluay2026', h), true);
  assert.equal(await verifyLocal('kluay2027', h), false);
});

test('เปิดครั้งแรกมีบัญชีตัวอย่าง และตลาดมีเฉพาะที่อนุมัติแล้ว', async () => {
  const api = localApi(memoryStorage());
  const [me, market] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/market')]);
  assert.equal(me.body.user, null);
  assert.equal(market.body.farms.length, 1);
  assert.equal(market.body.buyers.length, 1);
  for (const a of DEMO_ACCOUNTS) {
    const r = await api('POST', '/api/login', { identifier: a.login, password: a.password });
    assert.equal(r.status, 200, a.label);
  }
});

test('สมัคร เข้าระบบ อนุมัติ และข้อมูลคงอยู่หลังเปิดใหม่', async () => {
  const storage = memoryStorage();
  let api = localApi(storage);
  const reg = await api('POST', '/api/register', { ...FARMER, phone: '0877777777' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  assert.equal(reg.body.user.status, 'pending');
  assert.equal(reg.body.user.passwordHash, undefined, 'ห้ามส่ง hash ออกไป');
  assert.equal((await api('POST', '/api/register', { ...FARMER, phone: '0877777777' })).status, 409);
  assert.equal((await api('GET', '/api/admin/users')).status, 403, 'เกษตรกรเรียก API แอดมินไม่ได้');

  api = localApi(storage); // เหมือนเปิดหน้าใหม่
  assert.equal((await api('GET', '/api/me')).body.user.id, reg.body.user.id);
  await api('POST', '/api/logout');
  assert.equal((await api('POST', '/api/login', { identifier: 'admin@example.com', password: 'wrong' })).status, 401);
  await api('POST', '/api/login', { identifier: 'admin@example.com', password: 'admin1234' });
  const pending = (await api('GET', '/api/admin/users?status=pending')).body.users;
  assert.equal(pending[0].id, reg.body.user.id, 'สมัครล่าสุดขึ้นก่อน');
  const r = await api('POST', `/api/admin/users/${reg.body.user.id}/status`, { status: 'active' });
  assert.equal(r.body.user.status, 'active');
  assert.equal((await api('GET', '/api/market')).body.farms.length, 2);
  const log = (await api('GET', '/api/admin/audit')).body.entries;
  assert.equal(log[0].action, 'status:active');
});

test('ล้างข้อมูลทดลองแล้วกลับเป็นบัญชีตัวอย่าง', async () => {
  const storage = memoryStorage();
  await localApi(storage)('POST', '/api/register', { ...FARMER, phone: '0877777777' });
  resetLocal(storage);
  const users = await (async () => {
    const api = localApi(storage);
    await api('POST', '/api/login', { identifier: 'admin@example.com', password: 'admin1234' });
    return (await api('GET', '/api/admin/users')).body.users;
  })();
  assert.equal(users.length, DEMO_ACCOUNTS.length);
});
