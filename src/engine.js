/**
 * แบบจำลอง Multi-Objective Optimization
 *
 * ไฟล์นี้ต้องไม่อ้างถึง document, window หรือ localStorage
 * ทุกฟังก์ชันรับ state เป็นพารามิเตอร์และคืนค่าใหม่ เพื่อให้เขียนเทสต์ได้
 *
 * สมการและรหัสกฎทั้งหมดอธิบายไว้ใน docs/model.md แก้โค้ดแล้วต้องแก้เอกสารด้วย
 */

import { PRODUCTS } from './data.js';
import { pairKey } from './format.js';

const LOADING_HOURS = 0.5;   // เวลาขนถ่ายต่อเที่ยว
const AVG_SPEED_KMH = 55;    // ความเร็วเฉลี่ย
const SAMPLE_BUNCHES = 10;   // จำนวนเครือที่สุ่มตรวจเม็ด ตามวิธีจริงของล้ง
const SCENARIO_SEED = 20261015;

/* ---------- ฟังก์ชันพื้นฐาน ---------- */

export function prodOf(farm) {
  return PRODUCTS[farm.product] ?? PRODUCTS.maliong;
}

/** ระยะทางถนนโดยประมาณจากพิกัดสมมติ คูณ 1.3 เป็นค่าอ้อมและบวก 5 กม. ช่วงปลายทาง */
export function dist(a, b) {
  return Math.round((Math.hypot(a.x - b.x, a.y - b.y) * 1.3 + 5) * 10) / 10;
}

export function hours(km) {
  return km / AVG_SPEED_KMH + LOADING_HOURS;
}

/** ค่าขนส่งต่อเที่ยว แบบเหมาบวกตามระยะ */
export function tripCost(params, km) {
  return params.tripBase + params.tripKm * km;
}

/** วันเก็บเกี่ยว คือวันหัวปลีออกบวกอายุของผลผลิต */
export function harvestDate(farm) {
  const d = new Date(`${farm.flower}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + prodOf(farm).ageDays);
  return d;
}

/** วันเริ่มรับของของผู้ซื้อ ถ้าไม่ได้ระบุ ถือว่ารับได้ 30 วันก่อนวันกำหนดส่ง */
export function windowStart(buyer) {
  if (buyer.from) return new Date(`${buyer.from}T00:00:00Z`);
  const d = new Date(`${buyer.due}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 30);
  return d;
}

/**
 * ตรวจกรอบเวลา N11 แบบสองด้าน
 * เก็บเกี่ยวต้องไม่ช้ากว่าวันกำหนดส่ง b และไม่เร็วกว่าวันเริ่มรับของ a ลบอายุรอส่ง shelfDays
 * คืน slackDays คือจำนวนวันเผื่อก่อนวันกำหนดส่ง ใช้เป็นความเสี่ยงส่งช้า
 */
export function deliveryWindow(farm, buyer) {
  const DAY = 86400000;
  const h = harvestDate(farm).getTime();
  const due = new Date(`${buyer.due}T00:00:00Z`).getTime();
  const earliest = windowStart(buyer).getTime() - prodOf(farm).shelfDays * DAY;
  return { ok: h <= due && h >= earliest, late: h > due, early: h < earliest, slackDays: (due - h) / DAY };
}

/** อุปทานพยากรณ์ของแปลง เนื้อที่คูณผลผลิตต่อไร่ */
export function supplyTons(farm) {
  return Math.round(farm.area * prodOf(farm).yieldRai * 10) / 10;
}

/** ต้นทุนถึงปลายทางต่อกิโลกรัม ราคา ณ สวนบวกค่าขนส่งเฉลี่ยต่อกิโลกรัม */
export function landedCost(params, farm, km) {
  return farm.ask + tripCost(params, km) / (params.cap * 1000);
}

/** โอกาสที่ล็อตจะผ่านการสุ่มตรวจเม็ด 10 เครือ */
export function seedPassProbability(farm) {
  return (1 - farm.seed) ** SAMPLE_BUNCHES;
}

/* ---------- การคัดกรองคู่ซื้อขาย ---------- */

/**
 * สร้างเซต A คือคู่ที่ผ่านกฎทั้งหมด และรายการคู่ที่ถูกตัดพร้อมรหัสกฎ
 * ลำดับการตรวจมีผลต่อเหตุผลที่รายงาน ตรวจจากโครงสร้างไปหาราคา
 */
export function screen(S) {
  const A = [];
  const rejected = [];

  for (const f of S.farms) {
    for (const b of S.buyers) {
      const km = dist(f, b);
      const hr = hours(km);
      const landed = landedCost(S.p, f, km);
      const passProb = seedPassProbability(f);
      const win = deliveryWindow(f, b);

      let rule = null;
      if (S.blocked[pairKey(f.id, b.id)]) rule = 'R0';
      else if (f.product !== b.product) rule = 'C1';
      else if (hr > prodOf(f).maxHours) rule = 'C2';
      else if (b.needGap && !f.gap) rule = 'N5';
      else if (b.needLarge && f.size !== 'L') rule = 'N9';
      else if (b.needSeedless && passProb < 1 - S.p.alpha) rule = 'N8';
      else if (!win.ok) rule = 'N11';
      else if (landed > b.maxPrice) rule = 'C3';

      const row = { f, b, km, hr, landed, passProb, slackDays: win.slackDays };
      if (rule) rejected.push({ ...row, rule });
      else A.push(row);
    }
  }
  return { A, rejected };
}

/* ---------- การจัดสรรและประเมินแผน ---------- */

function minMax(values) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  return values.map(v => (v - lo) / span);
}

/** ความเสี่ยงคงที่ของคู่ (i, j) ช่วง 0 ถึง 1 จากโอกาสตกการสุ่มตรวจเม็ดและวันเผื่อก่อนกำหนดส่ง */
export function pairRisk(c) {
  const seedFail = 1 - c.passProb;                                  // โอกาสล็อตถูกตีกลับ
  const tight = Math.max(0, 1 - (c.slackDays ?? 14) / 14);          // เผื่อน้อยกว่า 14 วัน เสี่ยงส่งช้าเมื่อฝนตกหรือผลสุกช้า
  return Math.min(1, 0.5 * Math.min(1, seedFail * 5) + 0.5 * tight);
}

/** ปริมาณที่เกษตรกรยืนยันไว้ ค่าเก่าที่เก็บเป็น 1 ถือว่ายืนยันเต็มจำนวนที่จัดได้ */
function lockedQty(v) {
  if (v && typeof v === 'object' && v.q > 0) return v.q;
  return Infinity;
}

/**
 * จัดสรรปริมาณทีละเที่ยวรถ ตามคะแนนถ่วงน้ำหนัก
 * w = [เวลา, การกระจายรายได้, ต้นทุน, ความเสี่ยง] ผลรวมเท่ากับ 1
 *
 * 1. คู่ที่เกษตรกรยืนยันแล้ว (S.accepted) ถูกจัดสรรก่อนเสมอ แผนใหม่จึงไม่ย้ายของออกจากคู่ที่ตกลงกันแล้ว
 * 2. ส่วนที่เหลือจัดทีละไม่เกินหนึ่งคันรถ เลือกคู่ที่คะแนนต่ำสุดในแต่ละรอบ
 *    คะแนนมีส่วนที่เปลี่ยนตามสิ่งที่จัดไปแล้ว
 *    - การกระจายรายได้ ลงโทษแปลงที่ขายไปแล้วมาก เพื่อให้รายย่อยได้ขายด้วย
 *    - ความเสี่ยง ลงโทษการพึ่งจังหวัดเดียวมากเกินไป เพราะภัยแล้งกระทบทั้งจังหวัดพร้อมกัน
 */
export function allocate(S, A, w) {
  if (A.length === 0) return [];
  const cap = S.p.cap;

  const uTime = minMax(A.map(c => c.hr));
  const uCost = minMax(A.map(c => c.landed));
  const uRisk = A.map(pairRisk);

  const supplyLeft = new Map(S.farms.map(f => [f.id, supplyTons(f)]));
  const supply0 = new Map(supplyLeft);
  const demandLeft = new Map(S.buyers.map(b => [b.id, b.demand]));
  const provToBuyer = new Map();        // ตันที่ผู้ซื้อ j ได้จากจังหวัด p
  const byPair = new Map();             // ดัชนีใน A → ตันรวม
  const locked = new Set();

  const give = (i, q) => {
    const c = A[i];
    supplyLeft.set(c.f.id, supplyLeft.get(c.f.id) - q);
    demandLeft.set(c.b.id, demandLeft.get(c.b.id) - q);
    const pk = `${c.f.province}|${c.b.id}`;
    provToBuyer.set(pk, (provToBuyer.get(pk) ?? 0) + q);
    byPair.set(i, (byPair.get(i) ?? 0) + q);
  };

  // 1. ตรึงคู่ที่ยืนยันแล้ว
  const accepted = S.accepted ?? {};
  A.forEach((c, i) => {
    const v = accepted[pairKey(c.f.id, c.b.id)];
    if (!v) return;
    const q = Math.min(lockedQty(v), supplyLeft.get(c.f.id), demandLeft.get(c.b.id));
    if (q > 0.05) { give(i, q); locked.add(i); }
  });

  // 2. จัดสรรส่วนที่เหลือทีละเที่ยวรถ
  for (let guard = 0; guard < 10000; guard++) {
    let bestI = -1, bestScore = Infinity;
    for (let i = 0; i < A.length; i++) {
      const c = A[i];
      const sLeft = supplyLeft.get(c.f.id), dLeft = demandLeft.get(c.b.id);
      if (sLeft <= 0.05 || dLeft <= 0.05) continue;
      const sold = 1 - sLeft / (supply0.get(c.f.id) || 1);
      const conc = (provToBuyer.get(`${c.f.province}|${c.b.id}`) ?? 0) / (c.b.demand || 1);
      const score = w[0] * uTime[i] + w[1] * sold + w[2] * uCost[i] +
                    w[3] * (0.5 * uRisk[i] + 0.5 * Math.min(1, conc));
      if (score < bestScore - 1e-12) { bestScore = score; bestI = i; }
    }
    if (bestI < 0) break;
    const c = A[bestI];
    give(bestI, Math.min(cap, supplyLeft.get(c.f.id), demandLeft.get(c.b.id)));
  }

  const alloc = [];
  for (const [i, qRaw] of byPair) {
    const c = A[i];
    const q = Math.round(qRaw * 100) / 100;
    alloc.push({
      f: c.f, b: c.b, km: c.km, hr: c.hr, landed: c.landed, q,
      trips: Math.ceil(q / cap - 1e-9),
      locked: locked.has(i)
    });
  }
  return alloc;
}

/** PRNG แบบกำหนด seed เพื่อให้ผลการจำลองซ้ำได้ ห้ามเปลี่ยนไปใช้ Math.random */
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function standardNormal(rand) {
  const u = 1 - rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * ประเมินแผนหนึ่งแผน คืนค่า f1 f2 f3 f4 และข้อมูลประกอบ
 *
 * f2 คือร้อยละของแปลงที่ผ่านกฎคัดกรองแล้ว แต่ไม่ได้ขายในแผนนี้
 * eligible คือเซตรหัสแปลงที่อยู่ในเซต A ถ้าไม่ส่งมา ใช้แปลงทั้งหมด
 *
 * f4 คือ CVaR ของปริมาณขาดส่ง จากการจำลองฉากทัศน์ผลผลิต
 * ความคลาดเคลื่อนสุ่มครั้งเดียวต่อจังหวัด เพราะภัยแล้งกระทบทั้งพื้นที่พร้อมกัน
 * ถ้าสุ่มแยกรายแปลง ความเสี่ยงจะหักล้างกันเองและ f4 จะต่ำกว่าความจริงมาก
 */
export function evaluate(S, alloc, eligible = null) {
  let f1 = 0, f3 = 0;
  const byFarm = new Map();
  const byBuyer = new Map();

  for (const a of alloc) {
    f1 += a.hr * a.trips;
    f3 += tripCost(S.p, a.km) * a.trips + (S.p.includePrice ? a.f.ask * 1000 * a.q : 0);
    byFarm.set(a.f.id, (byFarm.get(a.f.id) ?? 0) + a.q);
    byBuyer.set(a.b.id, (byBuyer.get(a.b.id) ?? 0) + a.q);
  }

  const pool = eligible ?? new Set(S.farms.map(f => f.id));
  let left = 0;
  for (const id of pool) if (!((byFarm.get(id) ?? 0) > 0.05)) left++;
  const f2 = pool.size ? (left / pool.size) * 100 : 0;
  const km = alloc.reduce((a, x) => a + x.km * x.trips, 0);

  const matched = S.buyers.reduce((sum, b) => sum + (byBuyer.get(b.id) ?? 0), 0);

  const rand = mulberry32(SCENARIO_SEED);
  const shortfalls = [];
  for (let s = 0; s < S.p.scen; s++) {
    const provinceError = new Map();
    for (const f of S.farms) {
      if (!provinceError.has(f.province)) {
        provinceError.set(f.province, standardNormal(rand) * S.p.cv - (S.p.cv ** 2) / 2);
      }
    }
    const delivered = new Map();
    for (const f of S.farms) {
      const planned = byFarm.get(f.id) ?? 0;
      if (planned <= 0) continue;
      const actual = supplyTons(f) * Math.exp(provinceError.get(f.province));
      const ratio = actual < planned ? actual / planned : 1;
      for (const a of alloc) {
        if (a.f.id !== f.id) continue;
        delivered.set(a.b.id, (delivered.get(a.b.id) ?? 0) + a.q * ratio);
      }
    }
    shortfalls.push(
      S.buyers.reduce((sum, b) => sum + Math.max(0, b.demand - (delivered.get(b.id) ?? 0)), 0)
    );
  }

  shortfalls.sort((a, b) => b - a);
  const tail = Math.max(1, Math.ceil((1 - S.p.beta) * S.p.scen));
  const f4 = shortfalls.slice(0, tail).reduce((a, b) => a + b, 0) / tail;

  return { f1, f2, f3, f4, km, matched, alloc, byBuyer, byFarm };
}

/* ---------- Pareto front และ TOPSIS ---------- */

/** เวกเตอร์น้ำหนักทุกชุดบนตารางซิมเพล็กซ์ที่มี g ช่วง สำหรับ 4 วัตถุประสงค์ */
export function simplexGrid(g) {
  const out = [];
  for (let a = 0; a <= g; a++)
    for (let b = 0; b <= g - a; b++)
      for (let c = 0; c <= g - a - b; c++)
        out.push([a / g, b / g, c / g, (g - a - b - c) / g]);
  return out;
}

/** p ครอบงำ q หรือไม่ ทุกวัตถุประสงค์ต้องการค่าต่ำ */
export function dominates(p, q) {
  return p.f1 <= q.f1 && p.f2 <= q.f2 && p.f3 <= q.f3 && p.f4 <= q.f4 &&
        (p.f1 < q.f1 || p.f2 < q.f2 || p.f3 < q.f3 || p.f4 < q.f4);
}

/** คะแนน TOPSIS ของแต่ละแผน ยิ่งสูงยิ่งดี เกณฑ์ทุกตัวเป็นประเภทต้นทุน */
export function topsis(front, weights) {
  const keys = ['f1', 'f2', 'f3', 'f4'];
  const raw = [weights.time, weights.fair ?? 0, weights.cost, weights.risk];
  const total = raw.reduce((a, b) => a + b, 0) || 1;
  const w = raw.map(v => v / total);

  const norms = keys.map(k => Math.sqrt(front.reduce((a, p) => a + p[k] ** 2, 0)) || 1);
  const V = front.map(p => keys.map((k, j) => (p[k] / norms[j]) * w[j]));
  const best = keys.map((_, j) => Math.min(...V.map(v => v[j])));
  const worst = keys.map((_, j) => Math.max(...V.map(v => v[j])));

  return V.map(v => {
    let db = 0, dw = 0;
    for (let j = 0; j < 4; j++) {
      db += (v[j] - best[j]) ** 2;
      dw += (v[j] - worst[j]) ** 2;
    }
    db = Math.sqrt(db);
    dw = Math.sqrt(dw);
    return db + dw === 0 ? 1 : dw / (db + dw);
  });
}

/**
 * รันแบบจำลองทั้งชุด
 * คัดกรอง สร้างแผนจากทุกเวกเตอร์น้ำหนัก คัดเหลือ Pareto front แล้วให้คะแนน TOPSIS
 */
export function solve(S) {
  const t0 = Date.now();
  const { A, rejected } = screen(S);
  const vectors = simplexGrid(S.p.grid);

  const eligible = new Set(A.map(c => c.f.id));
  const plans = [];
  const seen = new Set();
  for (const w of vectors) {
    const plan = evaluate(S, allocate(S, A, w), eligible);
    const key = [plan.f1.toFixed(2), plan.f2.toFixed(1), plan.f3.toFixed(0), plan.f4.toFixed(2)].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    plans.push(plan);
  }

  let front = plans.filter(p => !plans.some(q => q !== p && dominates(q, p)));
  if (front.length === 0) front = plans.slice(0, 1);
  front.sort((a, b) => a.f1 - b.f1);

  const scores = topsis(front, S.w);
  let best = 0;
  scores.forEach((v, i) => { if (v > scores[best]) best = i; });

  return {
    A, rejected, front, scores, best,
    vectors: vectors.length,
    plans: plans.length,
    ms: Math.max(1, Date.now() - t0)
  };
}

/* ---------- แผนแนะนำ ---------- */

/** ทางเลือกที่แนะนำให้ผู้ซื้อ เรียงตามลำดับที่แสดง แต่ละแบบชี้ไปที่แผนเดียวบน Pareto front */
export const PLAN_KINDS = [
  { kind: 'balanced', key: null },
  { kind: 'cheap', key: 'f3' },
  { kind: 'fast', key: 'f1' },
  { kind: 'safe', key: 'f4' }
];

/**
 * สรุป Pareto front เป็นแผนแนะนำไม่เกินสี่แผน แผนสมดุลคือแผนที่ TOPSIS ให้คะแนนสูงสุด
 * ส่วนแผนอื่นคือแผนที่ดีที่สุดในวัตถุประสงค์เดียว ถ้าหลายแบบได้แผนเดียวกันจะรวมเป็นการ์ดเดียว
 * @returns {{ i: number, kinds: string[] }[]}
 */
export function recommendPlans(result) {
  const F = result?.front ?? [];
  if (!F.length) return [];
  const argmin = key => F.reduce((bi, p, i) => (p[key] < F[bi][key] - 1e-9 ? i : bi), 0);
  const out = [];
  for (const { kind, key } of PLAN_KINDS) {
    const i = key ? argmin(key) : result.best;
    const hit = out.find(o => o.i === i);
    if (hit) hit.kinds.push(kind);
    else out.push({ i, kinds: [kind] });
  }
  return out;
}
