/** เทสต์ระบบสมาชิกตั้งแต่ฐานข้อมูลถึง HTTP API (server/) ใช้ SQLite ในหน่วยความจำ */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { openDb, createUser, schemaVersion } from '../server/db.mjs';
import { createApi, COOKIE } from '../server/api.mjs';
import { hashPassword, verifyPassword, createLimiter } from '../server/auth.mjs';
import { validateRegistration } from '../src/register.js';
import { FARMER, BUSINESS } from './fixtures/accounts.mjs';

const ADMIN = { role: 'admin', fullName: 'ผู้ดูแลระบบ', phone: '0800000001', email: 'admin@example.com', password: 'admin1234' };

/** เปิดเซิร์ฟเวอร์ทดสอบบนพอร์ตสุ่ม พร้อมแอดมินหนึ่งคน คืนตัวช่วยยิงคำขอ */
async function setup() {
  const db = openDb(':memory:');
  const v = validateRegistration(ADMIN, { allowAdmin: true });
  createUser(db, v.value, await hashPassword(ADMIN.password), { status: 'active', displayName: ADMIN.fullName });

  const api = createApi(db, { limiter: createLimiter({ max: 3 }) });
  const server = createServer((req, res) => api(req, res).then(done => done || res.writeHead(404).end()));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  /** ยิงคำขอ ถ้าส่ง jar จะเก็บและส่ง cookie ให้อัตโนมัติ */
  async function call(method, path, body, jar = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(jar.cookie ? { Cookie: jar.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const set = res.headers.get('set-cookie');
    if (set) jar.cookie = set.split(';')[0];
    return { status: res.status, body: await res.json(), setCookie: set };
  }
  const login = async (identifier, password) => {
    const jar = {};
    const r = await call('POST', '/api/login', { identifier, password }, jar);
    return { ...r, jar };
  };
  return { db, base, call, login, close: () => new Promise(r => server.close(r)) };
}

test('migration สร้างตารางครบ และรันซ้ำได้', () => {
  const db = openDb(':memory:');
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all().map(r => r.name);
  for (const t of ['users', 'farmer_profiles', 'farm_plots', 'business_profiles', 'admin_profiles', 'sessions', 'audit_log']) {
    assert.ok(tables.includes(t), `ต้องมีตาราง ${t}`);
  }
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, schemaVersion());
});

test('hash รหัสผ่านไม่เก็บข้อความเดิม และตรวจได้', async () => {
  const h = await hashPassword('kluay2026');
  assert.doesNotMatch(h, /kluay2026/);
  assert.match(h, /^scrypt\$/);
  assert.equal(await verifyPassword('kluay2026', h), true);
  assert.equal(await verifyPassword('kluay2027', h), false);
  assert.notEqual(h, await hashPassword('kluay2026'), 'salt ต้องสุ่มใหม่ทุกครั้ง');
});

test('สมัครเกษตรกร ได้สถานะรออนุมัติ พร้อมแปลงแรก และเข้าระบบด้วยเบอร์โทรได้', async () => {
  const t = await setup();
  try {
    const jar = {};
    const r = await t.call('POST', '/api/register', FARMER, jar);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.user.status, 'pending');
    assert.equal(r.body.user.profile.plots.length, 1);
    assert.equal(r.body.user.profile.plots[0].product, 'maliong');
    assert.equal(r.body.user.password_hash, undefined, 'ห้ามส่ง hash ออกไป');
    assert.match(r.setCookie, new RegExp(`^${COOKIE}=.+HttpOnly; SameSite=Lax`));

    const me = await t.call('GET', '/api/me', undefined, jar);
    assert.equal(me.body.user.role, 'farmer');

    const l = await t.login('081 234 5678', FARMER.password);
    assert.equal(l.status, 200);
    assert.equal(l.body.user.displayName, FARMER.groupName);
  } finally { await t.close(); }
});

test('สมัครซ้ำด้วยเบอร์โทรหรืออีเมลเดิมไม่ได้', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('POST', '/api/register', BUSINESS)).status, 201);
    const again = await t.call('POST', '/api/register', { ...BUSINESS, juristicId: '' });
    assert.equal(again.status, 409);
    assert.ok(again.body.errors.phone);
    const sameEmail = await t.call('POST', '/api/register', { ...BUSINESS, phone: '0877777777', juristicId: '', email: 'BUY@example.com' });
    assert.equal(sameEmail.status, 409);
    assert.ok(sameEmail.body.errors.email);
  } finally { await t.close(); }
});

test('ข้อมูลไม่ครบได้ 422 พร้อมข้อผิดพลาดรายช่อง และสมัครเป็นแอดมินผ่านหน้าเว็บไม่ได้', async () => {
  const t = await setup();
  try {
    const bad = await t.call('POST', '/api/register', { ...FARMER, product: '' });
    assert.equal(bad.status, 422);
    assert.ok(bad.body.errors.product);
    const admin = await t.call('POST', '/api/register', { ...ADMIN, phone: '0800000002', email: 'b@example.com' });
    assert.equal(admin.status, 422);
    assert.ok(admin.body.errors.role);
  } finally { await t.close(); }
});

test('ต้องส่ง JSON เท่านั้น กันฟอร์มข้ามเว็บ (CSRF)', async () => {
  const t = await setup();
  try {
    const res = await fetch(t.base + '/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'role=farmer&phone=0812345678'
    });
    assert.equal(res.status, 415);
    assert.equal((await t.call('GET', '/api/me')).body.user, null, 'ยังไม่เข้าระบบ');
    assert.equal((await t.call('GET', '/api/nothing')).status, 404);
    assert.equal((await t.call('GET', '/api/login')).status, 405);
  } finally { await t.close(); }
});

test('แอดมินอนุมัติ ไม่อนุมัติ และระงับบัญชีได้ พร้อมบันทึก audit', async () => {
  const t = await setup();
  try {
    const reg = await t.call('POST', '/api/register', BUSINESS);
    const id = reg.body.user.id;
    const { jar } = await t.login(ADMIN.email, ADMIN.password);

    const pending = await t.call('GET', '/api/admin/users?status=pending', undefined, jar);
    assert.deepEqual(pending.body.users.map(u => u.id), [id]);

    const ok = await t.call('POST', `/api/admin/users/${id}/status`, { status: 'active' }, jar);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.status, 'active');
    assert.equal(ok.body.user.reviewedBy, 1);

    const noReason = await t.call('POST', `/api/admin/users/${id}/status`, { status: 'suspended' }, jar);
    assert.equal(noReason.status, 422, 'ระงับต้องมีเหตุผล');
    const bad = await t.call('POST', `/api/admin/users/${id}/status`, { status: 'pending' }, jar);
    assert.equal(bad.status, 400, 'ย้อนกลับไปรออนุมัติไม่ได้');

    const sus = await t.call('POST', `/api/admin/users/${id}/status`, { status: 'suspended', note: 'เอกสารไม่ครบ' }, jar);
    assert.equal(sus.body.user.status, 'suspended');

    const blocked = await t.login(BUSINESS.email, BUSINESS.password);
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error, /เอกสารไม่ครบ/);

    const log = await t.call('GET', '/api/admin/audit', undefined, jar);
    assert.deepEqual(log.body.entries.map(e => e.action).slice(0, 3), ['status:suspended', 'status:active', 'register']);

    const sum = await t.call('GET', '/api/admin/summary', undefined, jar);
    assert.equal(sum.body.counts.business.suspended, 1);
  } finally { await t.close(); }
});

test('ระงับบัญชีแล้ว session เดิมใช้ต่อไม่ได้', async () => {
  const t = await setup();
  try {
    const userJar = {};
    const reg = await t.call('POST', '/api/register', FARMER, userJar);
    const { jar } = await t.login(ADMIN.phone, ADMIN.password);
    await t.call('POST', `/api/admin/users/${reg.body.user.id}/status`, { status: 'rejected', note: 'ไม่อยู่ในพื้นที่' }, jar);
    const me = await t.call('GET', '/api/me', undefined, userJar);
    assert.equal(me.body.user, null);
  } finally { await t.close(); }
});

test('ผู้ใช้ทั่วไปและคนที่ไม่ได้เข้าระบบเรียก API แอดมินไม่ได้', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('GET', '/api/admin/users')).status, 401);
    const jar = {};
    const reg = await t.call('POST', '/api/register', FARMER, jar);
    assert.equal((await t.call('GET', '/api/admin/users', undefined, jar)).status, 403);
    assert.equal((await t.call('POST', `/api/admin/users/${reg.body.user.id}/status`, { status: 'active' }, jar)).status, 403);
  } finally { await t.close(); }
});

test('แอดมินสร้างแอดมินใหม่ได้ ใช้งานได้ทันที แต่เปลี่ยนสถานะตัวเองไม่ได้', async () => {
  const t = await setup();
  try {
    const { jar } = await t.login(ADMIN.email, ADMIN.password);
    const r = await t.call('POST', '/api/admin/admins',
      { role: 'admin', fullName: 'แอดมินสอง', phone: '0800000002', email: 'two@example.com', password: 'second123' }, jar);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.user.status, 'active');
    const self = await t.call('POST', '/api/admin/users/1/status', { status: 'suspended', note: 'ทดสอบ' }, jar);
    assert.equal(self.status, 400);
  } finally { await t.close(); }
});

test('เดารหัสผิดเกินกำหนดถูกล็อกชั่วคราว', async () => {
  const t = await setup();
  try {
    for (let i = 0; i < 3; i++) assert.equal((await t.login(ADMIN.email, 'wrong-pass1')).status, 401);
    assert.equal((await t.login(ADMIN.email, ADMIN.password)).status, 429);
    assert.equal((await t.login('nobody@example.com', 'x')).status, 401, 'ไม่บอกว่าบัญชีมีอยู่หรือไม่');
  } finally { await t.close(); }
});
