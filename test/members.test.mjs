/** เทสต์การนำสมาชิกที่อนุมัติแล้วเข้าหน้าตลาดและแบบจำลอง (server/market.mjs และ src/members.js) */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, createUser, setStatus } from '../server/db.mjs';
import { marketData } from '../server/market.mjs';
import { validateRegistration, displayNameOf } from '../src/register.js';
import { viewerOf, mergeMembers, ownsFarm, ownsBuyer, selectOwn, canSee } from '../src/members.js';
import { initialState } from '../src/state.js';
import { solve } from '../src/engine.js';
import { FARMER, BUSINESS } from './fixtures/accounts.mjs';

function add(db, input, status) {
  const v = validateRegistration(input);
  assert.ok(v.ok, JSON.stringify(v.errors));
  return createUser(db, v.value, 'x', { status, displayName: displayNameOf(input.role, v.value.profile) });
}

function seeded() {
  const db = openDb(':memory:');
  const farmer = add(db, FARMER, 'active');
  const buyer = add(db, BUSINESS, 'active');
  add(db, { ...FARMER, phone: '0855555555', fullName: 'รออนุมัติ', groupName: '' }, 'pending');
  return { db, farmer, buyer };
}

test('ตลาดมีเฉพาะสมาชิกที่อนุมัติแล้ว และไม่มีข้อมูลติดต่อ', () => {
  const { db, farmer, buyer } = seeded();
  const m = marketData(db, new Date('2026-12-09T00:00:00Z'));
  assert.equal(m.farms.length, 1);
  assert.equal(m.buyers.length, 1);
  const f = m.farms[0];
  assert.equal(f.ownerId, farmer);
  assert.equal(f.product, 'maliong');
  assert.equal(f.area, 12);
  assert.equal(f.gap, true);
  assert.ok(f.estimated.includes('flower'), 'วันหัวปลีออกเป็นค่าประมาณ');
  assert.equal(m.buyers[0].ownerId, buyer);
  assert.equal(m.buyers[0].demand, 100);
  assert.doesNotMatch(JSON.stringify(m), /0812345678|0899999999|example\.com/);
});

test('ถูกระงับแล้วหายจากตลาด และ mergeMembers ตัดออกจาก state', () => {
  const { db, farmer } = seeded();
  const S = initialState();
  const sample = S.farms.length;
  mergeMembers(S, marketData(db));
  assert.equal(S.farms.length, sample + 1);
  setStatus(db, farmer, 'suspended', null, 'ทดสอบ');
  mergeMembers(S, marketData(db));
  assert.equal(S.farms.length, sample);
  assert.ok(S.farms.every(f => !f.member));
});

test('รวมรายการซ้ำไม่ทับค่าที่เกษตรกรแก้ไว้ในเครื่อง', () => {
  const { db } = seeded();
  const S = initialState();
  mergeMembers(S, marketData(db));
  S.farms.find(f => f.member).ask = 9.25;
  mergeMembers(S, marketData(db));
  assert.equal(S.farms.filter(f => f.member).length, 1);
  assert.equal(S.farms.find(f => f.member).ask, 9.25);
});

test('แบบจำลองรันได้กับรายการของสมาชิก และจับคู่แปลงสมาชิกกับผู้ซื้อสมาชิกได้', () => {
  const { db } = seeded();
  const S = initialState();
  mergeMembers(S, marketData(db));
  S.result = solve(S);
  assert.ok(S.result.front.length > 0);
  const pairs = [...S.result.A, ...S.result.rejected].map(p => `${p.f?.id ?? p.fid}|${p.b?.id ?? p.bid}`);
  assert.ok(pairs.some(k => k.startsWith('M')), 'คู่ของสมาชิกต้องเข้าการคัดกรอง');
});

test('สิทธิ์ตามบทบาท', () => {
  const { db, farmer, buyer } = seeded();
  const S = initialState();
  mergeMembers(S, marketData(db));
  const mine = S.farms.find(f => f.member);
  const sample = S.farms.find(f => !f.member);

  const fv = viewerOf({ id: farmer, role: 'farmer', status: 'active' });
  assert.deepEqual(fv.views, ['market', 'farmer']);
  assert.equal(ownsFarm(fv, mine), true);
  assert.equal(ownsFarm(fv, sample), false);
  selectOwn(S, fv);
  assert.equal(S.farmSel, mine.id);

  const bv = viewerOf({ id: buyer, role: 'business', status: 'active' });
  assert.equal(canSee(bv, 'farmer'), false);
  assert.equal(ownsBuyer(bv, S.buyers.find(b => b.member)), true);

  assert.equal(viewerOf({ id: 9, role: 'farmer', status: 'pending' }).mode, 'pending');
  assert.deepEqual(viewerOf(null).views, ['market']);
  assert.equal(viewerOf(null, false).mode, 'demo', 'ไม่มีเซิร์ฟเวอร์ใช้โหมดสาธิต');
  assert.equal(ownsFarm(viewerOf({ id: 1, role: 'admin', status: 'active' }), sample), true);
});
