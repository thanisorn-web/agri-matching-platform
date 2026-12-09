/** เทสต์ตัวเชื่อมฐานข้อมูลของหน้าออนไลน์ (src/cloud.js) ด้วยฐานข้อมูลจำลองในหน่วยความจำ */

import test from 'node:test';
import assert from 'node:assert/strict';

import { connectCloud, cloudApi } from '../src/cloud.js';
import { FARMER, BUSINESS } from './fixtures/accounts.mjs';

/** ฐานข้อมูลจำลองที่มีเมธอดเท่าที่ cloud.js ใช้ (doc get/set และ collection get) */
function fakeDb() {
  const store = new Map();
  const snap = (path) => {
    const id = path.split('/').at(-1);
    const v = store.get(path);
    return { id, exists: v !== undefined, data: () => (v === undefined ? undefined : structuredClone(v)) };
  };
  return {
    store,
    doc: path => ({ get: async () => snap(path), set: async v => { store.set(path, structuredClone(v)); } }),
    collection: name => ({
      get: async () => ({ docs: [...store.keys()].filter(k => k.startsWith(name + '/') && k.split('/').length === 2).map(snap) })
    })
  };
}

function host(db, id, admin = false, name = '') {
  return { use: async n => (n === 'db' ? db : n === 'user' ? { id: async () => id, canEdit: async () => admin, me: async () => ({ name }) } : null) };
}

const NO_PW = ({ password, password2, ...rest }) => rest;

test('ไม่มี claude หรือยังไม่เข้าสู่ระบบ คืน null', async () => {
  assert.equal(await connectCloud(undefined), null);
  assert.equal(await connectCloud({ use: async () => null }), null);
});

test('สมัครด้วยบัญชี Claude โดยไม่ต้องมีรหัสผ่าน แล้วรออนุมัติ', async () => {
  const db = fakeDb();
  const api = cloudApi(await connectCloud(host(db, 'u-farmer')));
  assert.equal((await api('GET', '/api/me')).body.user, null);
  const r = await api('POST', '/api/register', NO_PW(FARMER));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.user.status, 'pending');
  assert.equal(r.body.user.profile.plots[0].areaRai, 12);
  assert.equal((await api('POST', '/api/register', NO_PW(FARMER))).status, 409, 'สมัครซ้ำไม่ได้');
  assert.deepEqual(db.store.get('contacts/u-farmer'), { phone: '0812345678', email: null });
  assert.equal(db.store.get('members/u-farmer').profile.plots.length, 1);
  assert.equal(JSON.stringify(db.store.get('members/u-farmer')).includes('0812345678'), false, 'เบอร์โทรไม่อยู่ในเอกสารที่ทุกคนอ่านได้');
  assert.equal((await api('GET', '/api/admin/users')).status, 403);
});

test('แอดมิน (Editor) อนุมัติแล้วรายการขึ้นตลาด', async () => {
  const db = fakeDb();
  await cloudApi(await connectCloud(host(db, 'u-farmer'))) ('POST', '/api/register', NO_PW(FARMER));
  await cloudApi(await connectCloud(host(db, 'u-biz'))) ('POST', '/api/register', NO_PW(BUSINESS));
  const admin = cloudApi(await connectCloud(host(db, 'u-admin', true, 'สมศรี')));

  const me = (await admin('GET', '/api/me')).body.user;
  assert.equal(me.role, 'admin');
  assert.equal(me.displayName, 'สมศรี');

  assert.equal((await admin('GET', '/api/market')).body.farms.length, 0, 'ยังไม่อนุมัติ ยังไม่ขึ้นตลาด');
  const pending = (await admin('GET', '/api/admin/users?status=pending')).body.users;
  assert.equal(pending.length, 2);
  assert.ok(pending.every(u => u.phone), 'แอดมินเห็นเบอร์โทร');

  assert.equal((await admin('POST', '/api/admin/users/u-farmer/status', { status: 'rejected' })).status, 422);
  const okr = await admin('POST', '/api/admin/users/u-farmer/status', { status: 'active' });
  assert.equal(okr.body.user.status, 'active');
  assert.equal(okr.body.user.reviewedBy, 'u-admin');
  await admin('POST', '/api/admin/users/u-biz/status', { status: 'active' });

  const market = (await admin('GET', '/api/market')).body;
  assert.equal(market.farms.length, 1);
  assert.equal(market.farms[0].ownerId, 'u-farmer');
  assert.equal(market.buyers[0].ownerId, 'u-biz');

  const sum = (await admin('GET', '/api/admin/summary')).body.counts;
  assert.equal(sum.farmer.active, 1);
  const log = (await admin('GET', '/api/admin/audit')).body.entries;
  assert.ok(log.some(e => e.action === 'status:active' && e.actorName === 'แอดมิน'));
});

test('เพิ่มแอดมินและเข้าสู่ระบบแยกไม่มีบนหน้าออนไลน์', async () => {
  const api = cloudApi(await connectCloud(host(fakeDb(), 'u-admin', true)));
  assert.equal((await api('POST', '/api/login', {})).status, 400);
  assert.equal((await api('POST', '/api/admin/admins', {})).status, 400);
});
