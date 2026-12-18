/**
 * เทสต์ของเอนจิน รันด้วย `npm test` (node:test ไม่ต้องติดตั้งอะไร)
 *
 * เทสต์เหล่านี้ล็อกพฤติกรรมของกฎคัดกรองและการหา Pareto front ไว้
 * ถ้าแก้ src/engine.js แล้วเทสต์แดง ให้ตรวจว่าตั้งใจเปลี่ยนจริงหรือไม่
 * แล้วอัปเดตทั้งเทสต์และ docs/model.md ให้ตรงกัน
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { initialState } from '../src/state.js';
import {
  screen, solve, dominates, simplexGrid, supplyTons,
  harvestDate, seedPassProbability, landedCost, allocate, evaluate, deliveryWindow, recommendPlans
} from '../src/engine.js';
import { makeFarms, makeBuyers } from '../src/data.js';
import { farmsFromCsv, parseDate, restoreJson, backupJson, farmCsvTemplate } from '../src/io.js';

function ruleFor(S, farmId, buyerId) {
  const hit = screen(S).rejected.find(r => r.f.id === farmId && r.b.id === buyerId);
  return hit ? hit.rule : null;
}

test('ทุกคู่ต้องอยู่ในเซต A หรือในรายการที่ถูกตัด อย่างใดอย่างหนึ่ง', () => {
  const S = initialState();
  const { A, rejected } = screen(S);
  assert.equal(A.length + rejected.length, S.farms.length * S.buyers.length);
});

test('C1 ตัดคู่ที่พันธุ์ไม่ตรงกัน กล้วยหอมขายให้โรงงานกล้วยน้ำหว้าไม่ได้', () => {
  const S = initialState();
  for (const b of S.buyers) assert.equal(ruleFor(S, 'F02', b.id), 'C1');
});

test('N11 ตัดแปลงที่หัวปลีออกช้าจนเก็บเกี่ยวไม่ทันกำหนดส่งมอบ', () => {
  const S = initialState();
  const f10 = S.farms.find(f => f.id === 'F10');
  const b1 = S.buyers.find(b => b.id === 'B1');
  assert.ok(harvestDate(f10) > new Date(`${b1.due}T00:00:00Z`));
  assert.equal(ruleFor(S, 'F10', 'B3'), 'N11');
});

test('N5 ตัดแปลงที่ยังไม่มี GAP เฉพาะผู้ซื้อที่บังคับ GAP', () => {
  const S = initialState();
  assert.equal(ruleFor(S, 'F05', 'B1'), 'N5');          // จิราพรบังคับ GAP
  assert.equal(ruleFor(S, 'F05', 'B3'), null);          // ตลาดกลางไม่บังคับ
});

test('การได้รับรอง GAP เปิดผู้รับซื้อเพิ่มให้แปลงเดิม', () => {
  const S = initialState();
  const before = screen(S).A.filter(a => a.f.id === 'F05').length;
  S.farms.find(f => f.id === 'F05').gap = true;
  const after = screen(S).A.filter(a => a.f.id === 'F05').length;
  assert.ok(after > before, `คาดว่าจะเพิ่มขึ้น แต่ได้ ${before} เป็น ${after}`);
});

test('N8 ใช้เกณฑ์สุ่มตรวจ 10 เครือ ตามระดับความเชื่อมั่น alpha', () => {
  const S = initialState();
  // พิมพ์พร (B2) เป็นรายเดียวที่ต้องการกล้วยไม่มีเม็ด
  // F06 มี theta 0.012 โอกาสผ่านราว 88.6% ต่ำกว่าเกณฑ์ 90%
  assert.equal(ruleFor(S, 'F06', 'B2'), 'N8');

  const f06 = S.farms.find(f => f.id === 'F06');
  f06.seed = 0.001;
  assert.ok(seedPassProbability(f06) >= 1 - S.p.alpha);
  assert.notEqual(ruleFor(S, 'F06', 'B2'), 'N8');
});

test('C2 ถูกตรวจก่อน N8 แปลงที่ไกลเกินถูกตัดด้วยเวลาเดินทางก่อน', () => {
  const S = initialState();
  // F08 อยู่นครสวรรค์ ห่างจากสุโขทัยจนเวลาเดินทางเกิน 4 ชม. ของกล้วยน้ำหว้า
  assert.equal(ruleFor(S, 'F08', 'B2'), 'C2');
});

test('C3 ตัดคู่เมื่อต้นทุนถึงปลายทางเกินราคารับซื้อสูงสุด', () => {
  const S = initialState();
  const b3 = S.buyers.find(b => b.id === 'B3');
  b3.maxPrice = 5.00;                                    // ตั้งเพดานต่ำจนไม่มีใครผ่าน
  const rejects = screen(S).rejected.filter(r => r.b.id === 'B3' && r.rule === 'C3');
  assert.ok(rejects.length > 0);
  for (const r of rejects) assert.ok(landedCost(S.p, r.f, r.km) > b3.maxPrice);
});

test('R0 ตัดคู่ที่เกษตรกรปฏิเสธเอง', () => {
  const S = initialState();
  assert.equal(ruleFor(S, 'F01', 'B1'), null);
  S.blocked['F01|B1'] = 1;
  assert.equal(ruleFor(S, 'F01', 'B1'), 'R0');
});

test('อุปทานพยากรณ์คือเนื้อที่คูณผลผลิตต่อไร่', () => {
  const S = initialState();
  const f01 = S.farms.find(f => f.id === 'F01');          // 8 ไร่ มะลิอ่อง 1.55 ตัน/ไร่
  assert.equal(supplyTons(f01), 12.4);
});

test('simplexGrid คืนเวกเตอร์ที่ผลรวมเท่ากับ 1 ทุกชุด', () => {
  for (const g of [2, 4, 5]) {
    const vectors = simplexGrid(g);
    assert.ok(vectors.length > 0);
    for (const v of vectors) {
      assert.equal(v.length, 4);
      assert.ok(Math.abs(v.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    }
  }
});

test('dominates ถูกต้องตามนิยาม', () => {
  const a = { f1: 1, f2: 1, f3: 1, f4: 1 };
  const b = { f1: 2, f2: 2, f3: 2, f4: 2 };
  const c = { f1: 1, f2: 3, f3: 1, f4: 1 };
  assert.ok(dominates(a, b));
  assert.ok(!dominates(b, a));
  assert.ok(!dominates(a, a));      // เท่ากันทุกด้าน ไม่ถือว่าครอบงำ
  assert.ok(!dominates(c, a));      // ดีกว่าบางด้าน แย่กว่าบางด้าน
});

test('solve คืน Pareto front ที่ไม่มีแผนใดครอบงำกันเอง', () => {
  const S = initialState();
  const R = solve(S);
  assert.ok(R.front.length > 0);
  for (const p of R.front)
    for (const q of R.front)
      if (p !== q) assert.ok(!dominates(q, p), 'พบแผนที่ถูกครอบงำอยู่บน front');
});

test('ปริมาณที่จับคู่ไม่เกินความต้องการรวม และไม่เกินอุปทานรายแปลง', () => {
  const S = initialState();
  const R = solve(S);
  const demand = S.buyers.reduce((a, b) => a + b.demand, 0);

  for (const plan of R.front) {
    assert.ok(plan.matched <= demand + 1e-6);
    for (const [farmId, q] of plan.byFarm) {
      const f = S.farms.find(x => x.id === farmId);
      assert.ok(q <= supplyTons(f) + 1e-6, `${farmId} ส่งเกินอุปทาน`);
    }
    for (const [buyerId, q] of plan.byBuyer) {
      const b = S.buyers.find(x => x.id === buyerId);
      assert.ok(q <= b.demand + 1e-6, `${buyerId} รับเกินความต้องการ`);
    }
  }
});

test('ผลลัพธ์ซ้ำได้ เพราะการจำลองฉากทัศน์ใช้ seed คงที่', () => {
  const a = solve(initialState());
  const b = solve(initialState());
  assert.equal(a.front.length, b.front.length);
  for (let i = 0; i < a.front.length; i++) {
    assert.equal(a.front[i].f4.toFixed(6), b.front[i].f4.toFixed(6));
  }
});

test('การปิดราคาผลผลิตใน f3 ทำให้ต้นทุนรวมลดลงมาก', () => {
  const withPrice = solve(initialState()).front[0].f3;
  const S = initialState();
  S.p.includePrice = false;
  const withoutPrice = solve(S).front[0].f3;
  assert.ok(withoutPrice < withPrice * 0.2,
    'ค่าผลผลิตควรเป็นสัดส่วนหลักของต้นทุนรวม');
});

/* ---------- การปรับปรุงรอบ ธ.ค. 2569 ---------- */

const sumQ = alloc => alloc.reduce((a, x) => a + x.q, 0);
const signature = alloc => alloc.map(a => `${a.f.id}>${a.b.id}:${a.q}`).sort().join(' ');

test('น้ำหนักความเสี่ยงเปลี่ยนแผนการจัดสรรได้จริง ไม่ใช่ศูนย์ทุกคู่', () => {
  const S = initialState();
  const { A } = screen(S);
  const costOnly = allocate(S, A, [0, 0, 1, 0]);
  const riskOnly = allocate(S, A, [0, 0, 0, 1]);
  assert.notEqual(signature(costOnly), signature(riskOnly));
  // แผนที่เน้นความเสี่ยงต้องมี CVaR ขาดส่งไม่มากกว่าแผนที่เน้นต้นทุน
  assert.ok(evaluate(S, riskOnly).f4 <= evaluate(S, costOnly).f4 + 1e-9);
});

test('คู่ที่เกษตรกรยืนยันแล้วถูกตรึงไว้ในทุกแผน แม้น้ำหนักเปลี่ยน', () => {
  const S = initialState();
  const { A } = screen(S);
  // เลือกคู่ที่แผนเน้นต้นทุนไม่ได้เลือก แล้วให้เกษตรกรยืนยัน 4 ตัน
  const chosen = new Set(allocate(S, A, [0, 0, 1, 0]).map(a => `${a.f.id}|${a.b.id}`));
  const pick = A.find(c => !chosen.has(`${c.f.id}|${c.b.id}`));
  assert.ok(pick, 'ต้องมีคู่ที่ไม่ได้ถูกเลือก');
  const key = `${pick.f.id}|${pick.b.id}`;
  S.accepted[key] = { q: 4 };
  for (const w of simplexGrid(3)) {
    const hit = allocate(S, A, w).find(a => `${a.f.id}|${a.b.id}` === key);
    assert.ok(hit && hit.q >= 4 - 1e-9 && hit.locked, `น้ำหนัก ${w} ทำให้คู่ที่ยืนยันหายไป`);
  }
});

test('ค่ายืนยันรูปแบบเก่า (1) ยังถูกตรึงไว้', () => {
  const S = initialState();
  const { A } = screen(S);
  const c = A[0];
  S.accepted[`${c.f.id}|${c.b.id}`] = 1;
  const hit = allocate(S, A, [1, 0, 0, 0]).find(a => a.f === c.f && a.b === c.b);
  assert.ok(hit?.locked);
});

test('f2 คือร้อยละแปลงที่ผ่านเกณฑ์แต่ไม่ได้ขาย และน้ำหนักกระจายรายได้ช่วยลดค่านี้', () => {
  const S = initialState();
  const { A } = screen(S);
  const eligible = new Set(A.map(c => c.f.id));
  const cost = evaluate(S, allocate(S, A, [0, 0, 1, 0]), eligible);
  const fair = evaluate(S, allocate(S, A, [0, 1, 0, 0]), eligible);
  assert.ok(fair.f2 >= 0 && fair.f2 <= 100);
  assert.ok(fair.f2 < cost.f2, `กระจาย ${fair.f2} ควรน้อยกว่าเน้นต้นทุน ${cost.f2}`);
  // จำนวนที่จับคู่ได้รวมไม่ลดลงเพราะการกระจาย
  assert.ok(sumQ(fair.alloc) >= sumQ(cost.alloc) - 1e-6);
});

test('จัดสรรทีละเที่ยวรถ ไม่มีคู่ใดเกินอุปทานหรือความต้องการ', () => {
  const S = initialState();
  const { A } = screen(S);
  for (const w of simplexGrid(3)) {
    const alloc = allocate(S, A, w);
    for (const a of alloc) assert.equal(a.trips, Math.ceil(a.q / S.p.cap - 1e-9));
    const plan = evaluate(S, alloc);
    for (const [id, q] of plan.byFarm) assert.ok(q <= supplyTons(S.farms.find(f => f.id === id)) + 1e-6);
    for (const [id, q] of plan.byBuyer) assert.ok(q <= S.buyers.find(b => b.id === id).demand + 1e-6);
  }
});

test('N11 ตัดแปลงที่เก็บเกี่ยวเร็วเกินจนผลสุกก่อนถึงช่วงรับของ', () => {
  const S = initialState();
  const b3 = S.buyers.find(b => b.id === 'B3');
  const f01 = S.farms.find(f => f.id === 'F01');
  assert.equal(ruleFor(S, 'F01', 'B3'), null);
  // เลื่อนช่วงรับของออกไป 60 วัน แปลงเดิมจะเก็บเกี่ยวเร็วเกินไป
  const shift = iso => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 60); return d.toISOString().slice(0, 10); };
  b3.from = shift(b3.from);
  b3.due = shift(b3.due);
  assert.ok(deliveryWindow(f01, b3).early);
  assert.equal(ruleFor(S, 'F01', 'B3'), 'N11');
});

test('ข้อมูลตัวอย่างเลื่อนวันที่ตามวันนี้ แต่ผลคัดกรองเหมือนเดิมทุกวัน', () => {
  const rules = base => {
    const S = initialState();
    S.farms = makeFarms(base);
    S.buyers = makeBuyers(base);
    return screen(S).rejected.map(r => `${r.f.id}${r.b.id}${r.rule}`).join(' ');
  };
  assert.equal(rules(new Date('2026-10-15')), rules(new Date('2027-05-01')));
  const b = makeBuyers(new Date('2027-05-01')).find(x => x.id === 'B1');
  assert.ok(b.due > '2027-05-01');
});

test('นำเข้า CSV รองรับปี พ.ศ. ชื่อพันธุ์ภาษาไทย พิกัด GPS และรายงานแถวที่ผิด', () => {
  const { farms, errors } = farmsFromCsv(farmCsvTemplate('2026-10-13') +
    '\nแปลงผิด,อ.เมือง,เชียงใหม่,มะลิอ่อง,5,2026-07-01,ใช่,L,0.01,7');
  assert.equal(farms.length, 2);
  assert.equal(errors.length, 1);
  assert.match(errors[0].msg, /จังหวัด/);
  const [a, b] = farms;
  assert.equal(a.flower, '2026-07-15');
  assert.equal(a.product, 'maliong');
  assert.equal(a.gap, true);
  assert.ok(Number.isFinite(a.lat) && Math.abs(a.x - 13.9) < 1 && Math.abs(a.y - 27.9) < 1);
  assert.equal(b.gap, false);
  assert.equal(b.lat, undefined);
  assert.equal(parseDate('31/02/2569'), null);
});

test('สำรองแล้วกู้คืนได้ข้อมูลเดิม และปฏิเสธไฟล์ที่ไม่ครบ', () => {
  const S = initialState();
  S.accepted['F01|B1'] = { q: 4 };
  const d = restoreJson(backupJson(S));
  assert.equal(d.farms.length, S.farms.length);
  assert.deepEqual(d.accepted, S.accepted);
  assert.throws(() => restoreJson('{"farms":[]}'), /แปลง/);
  assert.throws(() => restoreJson('ไม่ใช่ json'), /JSON/);
});

test('recommendPlans ให้แผนสมดุลก่อน และรวมแบบที่ชี้แผนเดียวกัน', () => {
  const front = [
    { f1: 10, f2: 0, f3: 300, f4: 5 },
    { f1: 20, f2: 0, f3: 200, f4: 5 },
    { f1: 30, f2: 0, f3: 100, f4: 1 }
  ];
  const recs = recommendPlans({ front, best: 1 });
  assert.deepEqual(recs, [
    { i: 1, kinds: ['balanced'] },
    { i: 2, kinds: ['cheap', 'safe'] },
    { i: 0, kinds: ['fast'] }
  ]);
  assert.deepEqual(recommendPlans({ front: [], best: 0 }), []);
});

test('recommendPlans ทุกแผนที่แนะนำอยู่บน front ของ solve จริง', () => {
  const S = initialState();
  const result = solve(S);
  const recs = recommendPlans(result);
  assert.ok(recs.length >= 1 && recs.length <= 4);
  assert.equal(recs[0].i, result.best);
  for (const r of recs) assert.ok(r.i >= 0 && r.i < result.front.length);
  const kinds = recs.flatMap(r => r.kinds).sort();
  assert.deepEqual(kinds, ['balanced', 'cheap', 'fast', 'safe']);
});
