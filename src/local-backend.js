/**
 * ระบบสมาชิกโหมดทดลองในเบราว์เซอร์ สำหรับหน้าออนไลน์แบบไฟล์สถิต (GitHub Pages) ไม่แตะ DOM
 * จำลองเส้นทาง /api/ ชุดเดียวกับ server/api.mjs แต่เก็บข้อมูลใน localStorage ของเบราว์เซอร์เครื่องนั้น
 * จึงใช้ทดลองขั้นตอนสมัคร เข้าสู่ระบบ และอนุมัติได้ครบ แต่คนละเครื่องไม่เห็นข้อมูลกัน
 * ถ้าจะใช้จริงหลายคน ต้องใช้ server.mjs หรือฐานข้อมูลออนไลน์ ดู docs/accounts.md
 *
 * เริ่มต้นมีบัญชีตัวอย่างตาม DEMO_ACCOUNTS เพื่อให้ลองแต่ละบทบาทได้ทันที
 */

import {
  validateRegistration, displayNameOf, normalizePhone, normalizeEmail,
  ROLES, ACCOUNT_STATUS, STATUS_MOVES
} from './register.js';
import { membersToMarket } from './market-shape.js';

export const LOCAL_KEY = 'agri-members-demo-1';

/** บัญชีตัวอย่าง รหัสผ่านแสดงบนหน้าเข้าสู่ระบบ เพราะเป็นข้อมูลทดลองเท่านั้น */
export const DEMO_ACCOUNTS = [
  { label: 'แอดมิน', login: 'admin@example.com', password: 'admin1234', status: 'active',
    input: { role: 'admin', fullName: 'ผู้ดูแลระบบทดลอง', position: 'แอดมิน', phone: '0800000001', email: 'admin@example.com' } },
  { label: 'เกษตรกร (อนุมัติแล้ว)', login: '0812345678', password: 'kluay2026', status: 'active',
    input: { role: 'farmer', fullName: 'สมชาย ใจดี', groupName: 'วิสาหกิจชุมชนกล้วยบางระกำ', phone: '0812345678',
      consent: true, district: 'บางระกำ', province: 'พิษณุโลก', product: 'maliong', areaRai: 20, gap: true,
      gapCertNo: 'GAP-65-0001', lat: 16.75, lon: 100.12 } },
  { label: 'ผู้ประกอบการ (อนุมัติแล้ว)', login: 'buy@example.com', password: 'banana123', status: 'active',
    input: { role: 'business', companyName: 'บ้านกล้วยอบเนย สุโขทัย', businessType: 'processor', contactName: 'มานี รักดี',
      phone: '0899999999', email: 'buy@example.com', consent: true, district: 'เมือง', province: 'สุโขทัย',
      products: ['maliong'], monthlyDemandTons: 40, maxPrice: 8.2, requireGap: true } },
  { label: 'เกษตรกร (รออนุมัติ)', login: '0855555555', password: 'kluay2026', status: 'pending',
    input: { role: 'farmer', fullName: 'บุญมี ปลูกดี', phone: '0855555555', consent: true, district: 'ตรอน',
      province: 'อุตรดิตถ์', product: 'maliong', areaRai: 8 } },
  { label: 'ผู้ประกอบการ (รออนุมัติ)', login: 'lhong@example.com', password: 'banana123', status: 'pending',
    input: { role: 'business', companyName: 'ล้งกล้วยพิจิตร', businessType: 'lhong', contactName: 'ชัย', phone: '0866666666',
      email: 'lhong@example.com', consent: true, district: 'เมือง', province: 'พิจิตร', products: ['maliong'] } }
];

/* ---------- รหัสผ่าน (PBKDF2 ของเบราว์เซอร์) ---------- */

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password).normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

export async function hashLocal(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 100000;
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(await pbkdf2(password, salt, iterations))}`;
}

export async function verifyLocal(password, stored) {
  const [kind, it, salt, hash] = String(stored ?? '').split('$');
  if (kind !== 'pbkdf2') return false;
  const got = new Uint8Array(await pbkdf2(password, unb64(salt), Number(it)));
  const want = unb64(hash);
  return got.length === want.length && got.every((v, i) => v === want[i]);
}

/* ---------- ที่เก็บข้อมูล ---------- */

const nowIso = () => new Date().toISOString();

function storedProfile(role, profile) {
  if (role !== 'farmer') return profile;
  const { plot, ...rest } = profile;
  return { ...rest, plots: [{ id: 1, ...plot }] };
}

const publicUser = ({ passwordHash, ...u }) => u;

/**
 * สร้าง api(method, path, body) ที่ตอบ { status, body } แบบเดียวกับ server/api.mjs
 * storage ต้องมี getItem setItem removeItem (localStorage หรือของจำลองในเทสต์)
 */
export function localApi(storage = globalThis.localStorage) {
  let cache = null;
  const read = () => {
    if (cache) return cache;
    try { cache = JSON.parse(storage.getItem(LOCAL_KEY) || 'null'); } catch { cache = null; }
    return cache;
  };
  const write = () => storage.setItem(LOCAL_KEY, JSON.stringify(cache));

  function addUser(st, v, passwordHash, status) {
    const id = st.nextId++;
    const u = {
      id, role: v.account.role, phone: v.account.phone, email: v.account.email,
      displayName: displayNameOf(v.account.role, v.value?.profile ?? v.profile),
      status, statusNote: null, reviewedBy: null, reviewedAt: null, lastLoginAt: null, createdAt: nowIso(),
      profile: storedProfile(v.account.role, v.profile), passwordHash
    };
    st.users.push(u);
    return u;
  }

  /** ครั้งแรกที่เปิด สร้างบัญชีตัวอย่าง คำขอที่มาพร้อมกันรอการสร้างครั้งเดียวกัน */
  let seeding = null;
  function state() {
    const st = read();
    if (st?.users) return Promise.resolve(st);
    seeding ??= seed();
    return seeding;
  }

  async function seed() {
    const st = { users: [], nextId: 1, session: null, audit: [] };
    for (const a of DEMO_ACCOUNTS) {
      const v = validateRegistration({ ...a.input, password: a.password }, { allowAdmin: true });
      const u = addUser(st, v.value, await hashLocal(a.password), a.status);
      st.audit.push({ action: 'register', targetId: u.id, createdAt: u.createdAt });
      if (a.status === 'active' && u.role !== 'admin') {
        Object.assign(u, { reviewedBy: 1, reviewedAt: nowIso() });
        st.audit.push({ action: 'status:active', actorId: 1, targetId: u.id, createdAt: u.reviewedAt });
      }
    }
    cache = st;
    write();
    return st;
  }

  const ok = (status, body) => ({ status, body });
  const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });
  const byId = (st, id) => st.users.find(u => String(u.id) === String(id));
  const current = st => (st.session ? byId(st, st.session) ?? null : null);

  async function register(st, body, { allowAdmin = false, actor = null } = {}) {
    const v = validateRegistration(body ?? {}, { allowAdmin });
    if (!v.ok) return fail(422, 'ข้อมูลไม่ครบหรือไม่ถูกต้อง', { errors: v.errors });
    const { account } = v.value;
    const dup = st.users.some(u => u.phone === account.phone) ? 'phone'
      : account.email && st.users.some(u => u.email === account.email) ? 'email'
      : account.role === 'business' && v.value.profile.juristicId &&
        st.users.some(u => u.profile?.juristicId === v.value.profile.juristicId) ? 'juristicId' : null;
    if (dup) {
      const msg = { phone: 'เบอร์โทรนี้ลงทะเบียนแล้ว', email: 'อีเมลนี้ลงทะเบียนแล้ว', juristicId: 'เลขนิติบุคคลนี้ลงทะเบียนแล้ว' }[dup];
      return fail(409, msg, { errors: { [dup]: msg } });
    }
    const u = addUser(st, v.value, await hashLocal(account.password), account.role === 'admin' ? 'active' : 'pending');
    st.audit.push({ action: actor ? 'admin:create' : 'register', actorId: actor?.id ?? u.id, targetId: u.id, createdAt: nowIso() });
    return u;
  }

  const routes = {
    'GET /api/me': async st => ok(200, { user: current(st) ? publicUser(current(st)) : null }),

    'POST /api/register': async (st, body) => {
      const u = await register(st, body);
      if (u.status && u.body) return u;
      st.session = u.id;
      return ok(201, { user: publicUser(u) });
    },

    'POST /api/login': async (st, body) => {
      const raw = String(body?.identifier ?? '');
      const key = raw.includes('@') ? normalizeEmail(raw) : normalizePhone(raw);
      if (!key || !body?.password) return fail(400, 'กรุณากรอกเบอร์โทรหรืออีเมล และรหัสผ่าน');
      const u = st.users.find(x => x.phone === key || x.email === key);
      if (!u || !(await verifyLocal(body.password, u.passwordHash))) return fail(401, 'เบอร์โทร อีเมล หรือรหัสผ่านไม่ถูกต้อง');
      if (u.status === 'rejected' || u.status === 'suspended') {
        return fail(403, `บัญชีนี้${ACCOUNT_STATUS[u.status].name}` + (u.statusNote ? ` เหตุผล: ${u.statusNote}` : ''));
      }
      st.session = u.id;
      u.lastLoginAt = nowIso();
      return ok(200, { user: publicUser(u) });
    },

    'POST /api/logout': async st => { st.session = null; return ok(200, { ok: true }); },

    'GET /api/market': async st => ok(200, membersToMarket(st.users))
  };

  async function adminRoute(st, method, url, body) {
    const me = current(st);
    if (!me) return fail(401, 'กรุณาเข้าสู่ระบบ');
    if (me.role !== 'admin' || me.status !== 'active') return fail(403, 'เฉพาะแอดมินเท่านั้น');
    const key = `${method} ${url.pathname}`;
    if (key === 'GET /api/admin/summary') {
      const counts = {};
      for (const u of st.users) { counts[u.role] ??= {}; counts[u.role][u.status] = (counts[u.role][u.status] ?? 0) + 1; }
      return ok(200, { counts });
    }
    if (key === 'GET /api/admin/users') {
      const role = url.searchParams.get('role'), status = url.searchParams.get('status');
      if (role && !ROLES[role]) return fail(400, 'ไม่รู้จักบทบาทนี้');
      if (status && !ACCOUNT_STATUS[status]) return fail(400, 'ไม่รู้จักสถานะนี้');
      const list = st.users.filter(u => (!role || u.role === role) && (!status || u.status === status))
        .sort((a, b) => (b.status === 'pending') - (a.status === 'pending') || b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
      return ok(200, { users: list.map(({ profile, passwordHash, ...u }) => u) });
    }
    if (key === 'GET /api/admin/audit') {
      const name = id => byId(st, id)?.displayName ?? '–';
      return ok(200, { entries: [...st.audit].reverse().slice(0, 50).map(e => ({
        ...e, actorName: name(e.actorId), targetName: name(e.targetId) })) });
    }
    if (key === 'POST /api/admin/admins') {
      const u = await register(st, body, { allowAdmin: true, actor: me });
      return u.status && u.body ? u : ok(201, { user: publicUser(u) });
    }
    const m = url.pathname.match(/^\/api\/admin\/users\/([^/]+)(\/status)?$/);
    const target = m && byId(st, decodeURIComponent(m[1]));
    if (m && !target) return fail(404, 'ไม่พบผู้ใช้');
    if (m && !m[2] && method === 'GET') return ok(200, { user: publicUser(target) });
    if (m && m[2] && method === 'POST') {
      const { status, note } = body ?? {};
      if (target.id === me.id) return fail(400, 'เปลี่ยนสถานะบัญชีของตัวเองไม่ได้');
      if (!(STATUS_MOVES[target.status] ?? []).includes(status)) {
        return fail(400, `เปลี่ยนจาก${ACCOUNT_STATUS[target.status].name}เป็นสถานะนี้ไม่ได้`);
      }
      const text = String(note ?? '').trim().slice(0, 300);
      if ((status === 'rejected' || status === 'suspended') && !text) {
        return fail(422, 'กรุณาระบุเหตุผล', { errors: { note: 'กรุณาระบุเหตุผล' } });
      }
      if (target.role === 'admin' && status === 'suspended' &&
          st.users.filter(u => u.role === 'admin' && u.status === 'active').length <= 1) {
        return fail(400, 'ต้องเหลือแอดมินที่ใช้งานได้อย่างน้อยหนึ่งคน');
      }
      Object.assign(target, { status, statusNote: text || null, reviewedBy: me.id, reviewedAt: nowIso() });
      st.audit.push({ action: `status:${status}`, actorId: me.id, targetId: target.id, detail: text || null, createdAt: nowIso() });
      return ok(200, { user: publicUser(target) });
    }
    return fail(404, 'ไม่พบเส้นทาง API นี้');
  }

  return async function api(method, path, body) {
    try {
      const st = await state();
      const url = new URL(path, 'https://local.invalid');
      const handler = routes[`${method} ${url.pathname}`];
      const res = handler ? await handler(st, body)
        : url.pathname.startsWith('/api/admin/') ? await adminRoute(st, method, url, body)
        : fail(404, 'ไม่พบเส้นทาง API นี้');
      if (method !== 'GET') write();
      return res;
    } catch {
      return fail(500, 'บันทึกข้อมูลในเบราว์เซอร์นี้ไม่ได้ (อาจเปิดโหมดส่วนตัวหรือปิดการเก็บข้อมูลไว้)');
    }
  };
}

/** ล้างข้อมูลทดลองทั้งหมด ครั้งหน้าจะสร้างบัญชีตัวอย่างใหม่ */
export function resetLocal(storage = globalThis.localStorage) {
  try { storage.removeItem(LOCAL_KEY); } catch { /* ไม่ต้องทำอะไร */ }
}
