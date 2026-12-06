/** เทสต์สถานะการขนส่ง (src/shipment.js) */

import test from 'node:test';
import assert from 'node:assert/strict';

import { initialState } from '../src/state.js';
import { solve } from '../src/engine.js';
import { shipmentOf, dispatchTrip, arriveTrip, setProblem, shipmentSummary } from '../src/shipment.js';
import { backupJson, restoreJson } from '../src/io.js';

const HOUR = 3600000;

function firstRow() {
  const S = initialState();
  S.result = solve(S);
  const row = S.result.front[S.result.best].alloc.find(a => a.trips >= 2) ?? S.result.front[S.result.best].alloc[0];
  return { S, row, key: `${row.f.id}|${row.b.id}` };
}

test('ออกรถไม่ได้จนกว่าเกษตรกรจะยืนยัน', () => {
  const { S, row, key } = firstRow();
  assert.equal(shipmentOf(S, row).status, 'planned');
  assert.equal(dispatchTrip(S, row, 0), false);
  S.accepted[key] = { q: row.q };
  assert.equal(shipmentOf(S, row).status, 'ready');
  assert.equal(dispatchTrip(S, row, 0), true);
  assert.equal(dispatchTrip(S, row, 0), false, 'ออกรถซ้ำขณะกำลังวิ่งไม่ได้');
});

test('ตำแหน่งรถและเวลาถึงคำนวณจากเวลาเดินทาง', () => {
  const { S, row, key } = firstRow();
  S.accepted[key] = { q: row.q };
  dispatchTrip(S, row, 1000);
  const half = shipmentOf(S, row, 1000 + (row.hr * HOUR) / 2);
  assert.equal(half.status, 'transit');
  assert.ok(Math.abs(half.progress - 0.5) < 1e-9);
  assert.equal(half.eta, 1000 + row.hr * HOUR);
  assert.equal(half.overdue, false);
  const late = shipmentOf(S, row, 1000 + row.hr * HOUR * 2);
  assert.equal(late.progress, 1);
  assert.equal(late.overdue, true);
});

test('รับของครบทุกเที่ยวแล้วสถานะเป็นส่งครบ และนับตันที่ส่งถึง', () => {
  const { S, row, key } = firstRow();
  S.accepted[key] = { q: row.q };
  for (let i = 0; i < row.trips; i++) {
    assert.ok(dispatchTrip(S, row, i * 10));
    assert.ok(arriveTrip(S, row, i * 10 + 5));
  }
  const s = shipmentOf(S, row);
  assert.equal(s.status, 'delivered');
  assert.ok(Math.abs(s.deliveredTons - row.q) < 1e-9);
  assert.equal(dispatchTrip(S, row), false);
  const sum = shipmentSummary(S, [row]);
  assert.equal(sum.tripsDone, row.trips);
});

test('แจ้งปัญหาแล้วหยุดการออกรถ จนกว่าจะแก้ปัญหา', () => {
  const { S, row, key } = firstRow();
  S.accepted[key] = { q: row.q };
  setProblem(S, row, 'รถเสียระหว่างทาง');
  assert.equal(shipmentOf(S, row).status, 'problem');
  assert.equal(dispatchTrip(S, row), false);
  setProblem(S, row, null);
  assert.equal(shipmentOf(S, row).status, 'ready');
  assert.equal(shipmentOf(S, row).log.length, 2);
});

test('สถานะการขนส่งอยู่ในไฟล์สำรองด้วย', () => {
  const { S, row, key } = firstRow();
  S.accepted[key] = { q: row.q };
  dispatchTrip(S, row, 5);
  assert.deepEqual(restoreJson(backupJson(S)).shipments, S.shipments);
});
