/**
 * ตัวเชื่อมฐานข้อมูลของหน้าออนไลน์ (artifact บน claude.ai) ไม่แตะ DOM
 * หน้าออนไลน์ไม่มี server.mjs จึงจำลองเส้นทาง /api/ ชุดเดียวกับ server/api.mjs ด้วยความสามารถ db และ user ของแพลตฟอร์ม
 * ทำให้ ui.js และ account.js ใช้โค้ดเดียวกันได้ทั้งในเครื่องและออนไลน์
 *
 * ต่างจากเวอร์ชันในเครื่อง
 * - ยืนยันตัวตนด้วยบัญชี Claude ที่เข้าระบบอยู่แล้ว ไม่มีรหัสผ่านของระบบเอง ไม่มีหน้าเข้าสู่ระบบ
 * - แอดมินคือเจ้าของหน้าและคนที่ได้สิทธิ์ Editor ไม่ได้สร้างจากฟอร์ม
 * - ตรวจเบอร์โทรซ้ำไม่ได้ เพราะสมาชิกอ่านเบอร์ของคนอื่นไม่ได้
 *
 * โครงข้อมูล (กฎสิทธิ์ประกาศไว้ใน declaration ของหน้า ดู docs/accounts.md)
 *   members/<uid>    { role, displayName, profile, createdAt }   ทุกคนอ่านได้ เจ้าของบัญชีเขียนของตัวเอง
 *   contacts/<uid>   { phone, email }                            เฉพาะเจ้าของบัญชีและแอดมิน
 *   approvals/<uid>  { status, note, by, at }                    ทุกคนอ่านได้ แอดมินเขียน
 */

import { validateRegistration, displayNameOf, ACCOUNT_STATUS, STATUS_MOVES, ROLES } from './register.js';
import { membersToMarket } from './market-shape.js';

/** ถามแพลตฟอร์มว่ามีฐานข้อมูลและผู้ใช้ไหม คืน null เมื่อไม่ใช่หน้าออนไลน์หรือยังไม่เข้าสู่ระบบ */
export async function connectCloud(host = globalThis.claude) {
  if (!host?.use) return null;
  try {
    const [db, user] = await Promise.all([host.use('db'), host.use('user')]);
    if (!db || !user) return null;
    const id = await user.id();
    if (!id) return null;
    const isAdmin = Boolean(await user.canEdit());
    let name = '';
    try { name = (await user.me())?.name || ''; } catch { /* ไม่มีชื่อก็ได้ */ }
    return { db, user, id: String(id), isAdmin, name };
  } catch {
    return null;
  }
}

const ok = (status, body) => ({ status, body });
const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

/** แปลงเอกสารเป็นผู้ใช้รูปแบบเดียวกับ getUser() ของเซิร์ฟเวอร์ */
function toUser(id, m, approval, contact) {
  return {
    id, role: m.role, displayName: m.displayName,
    phone: contact?.phone ?? null, email: contact?.email ?? null,
    status: approval?.status ?? 'pending', statusNote: approval?.note ?? null,
    reviewedBy: approval?.by ?? null, reviewedAt: approval?.at ?? null,
    createdAt: m.createdAt, profile: m.profile
  };
}

/** แปลงข้อมูลสมัครเป็นโปรไฟล์ที่เก็บ เกษตรกรเก็บแปลงเป็นรายการเหมือนตาราง farm_plots */
function storedProfile(role, profile) {
  if (role !== 'farmer') return profile;
  const { plot, ...rest } = profile;
  return { ...rest, plots: [{ id: 1, ...plot }] };
}

/**
 * คืนฟังก์ชัน api(method, path, body) ที่ตอบ { status, body } แบบเดียวกับ server/api.mjs
 * c คือผลจาก connectCloud()
 */
export function cloudApi(c) {
  const { db } = c;
  const docs = async name => {
    const snap = await db.collection(name).get();
    return new Map(snap.docs.filter(d => d.exists).map(d => [d.id, d.data()]));
  };

  async function allUsers({ withContacts = false } = {}) {
    const [members, approvals, contacts] = await Promise.all([
      docs('members'), docs('approvals'), withContacts ? docs('contacts') : new Map()
    ]);
    return [...members].map(([id, m]) => toUser(id, m, approvals.get(id), contacts.get(id)))
      // รออนุมัติขึ้นก่อน แล้วเรียงจากสมัครล่าสุด
      .sort((a, b) => (b.status === 'pending') - (a.status === 'pending') ||
        String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async function oneUser(id, withContact) {
    const [m, a, ct] = await Promise.all([
      db.doc(`members/${id}`).get(), db.doc(`approvals/${id}`).get(),
      withContact ? db.doc(`contacts/${id}`).get() : null
    ]);
    if (!m.exists) return null;
    return toUser(id, m.data(), a.exists ? a.data() : null, ct?.exists ? ct.data() : null);
  }

  async function me() {
    const u = await oneUser(c.id, true);
    if (u) return u;
    // เจ้าของหน้าและ Editor เป็นแอดมินโดยไม่ต้องสมัคร
    if (c.isAdmin) {
      return { id: c.id, role: 'admin', displayName: c.name || 'แอดมิน', status: 'active', phone: null, email: null,
        createdAt: null, profile: { fullName: c.name || 'แอดมิน', position: 'เจ้าของหรือผู้แก้ไขหน้านี้' } };
    }
    return null;
  }

  const routes = {
    'GET /api/me': async () => ok(200, { user: await me() }),

    'POST /api/register': async body => {
      if (await oneUser(c.id)) return fail(409, 'บัญชี Claude นี้สมัครสมาชิกไว้แล้ว');
      const v = validateRegistration(body ?? {}, { noPassword: true });
      if (!v.ok) return fail(422, 'ข้อมูลไม่ครบหรือไม่ถูกต้อง', { errors: v.errors });
      const { account, profile } = v.value;
      // เขียนช่องทางติดต่อก่อน ถ้าเขียนโปรไฟล์ไม่สำเร็จ ก็ยังไม่มีชื่อขึ้นในรายการ
      await db.doc(`contacts/${c.id}`).set({ phone: account.phone, email: account.email });
      await db.doc(`members/${c.id}`).set({
        role: account.role,
        displayName: displayNameOf(account.role, profile),
        profile: storedProfile(account.role, profile),
        createdAt: new Date().toISOString()
      });
      return ok(201, { user: await me() });
    },

    'GET /api/market': async () => ok(200, membersToMarket(await allUsers())),

    'POST /api/login': async () => fail(400, 'หน้าออนไลน์ใช้บัญชี Claude ที่เข้าระบบอยู่แล้ว ไม่ต้องเข้าสู่ระบบแยก'),
    'POST /api/logout': async () => fail(400, 'ออกจากระบบได้ที่บัญชี Claude'),
    'POST /api/admin/admins': async () => fail(400, 'หน้าออนไลน์เพิ่มแอดมินโดยแชร์หน้านี้ให้คนนั้นเป็น Editor')
  };

  const admin = {
    summary: async () => {
      const counts = {};
      for (const u of await allUsers()) {
        counts[u.role] ??= {};
        counts[u.role][u.status] = (counts[u.role][u.status] ?? 0) + 1;
      }
      return ok(200, { counts });
    },
    users: async q => {
      const role = q.get('role'), status = q.get('status');
      if (role && !ROLES[role]) return fail(400, 'ไม่รู้จักบทบาทนี้');
      if (status && !ACCOUNT_STATUS[status]) return fail(400, 'ไม่รู้จักสถานะนี้');
      const list = (await allUsers({ withContacts: true }))
        .filter(u => (!role || u.role === role) && (!status || u.status === status));
      return ok(200, { users: list.map(({ profile, ...u }) => u) });
    },
    user: async id => {
      const u = await oneUser(id, true);
      return u ? ok(200, { user: u }) : fail(404, 'ไม่พบผู้ใช้');
    },
    status: async (id, body) => {
      const { status, note } = body ?? {};
      const target = await oneUser(id);
      if (!target) return fail(404, 'ไม่พบผู้ใช้');
      if (!(STATUS_MOVES[target.status] ?? []).includes(status)) {
        return fail(400, `เปลี่ยนจาก${ACCOUNT_STATUS[target.status].name}เป็นสถานะนี้ไม่ได้`);
      }
      const text = String(note ?? '').trim().slice(0, 300);
      if ((status === 'rejected' || status === 'suspended') && !text) {
        return fail(422, 'กรุณาระบุเหตุผล', { errors: { note: 'กรุณาระบุเหตุผล' } });
      }
      await db.doc(`approvals/${id}`).set({ status, note: text || null, by: c.id, at: new Date().toISOString() });
      return ok(200, { user: await oneUser(id, true) });
    },
    // ประวัติสร้างจากวันสมัครและการตรวจล่าสุดของแต่ละบัญชี
    audit: async () => {
      const users = await allUsers();
      const names = new Map(users.map(u => [u.id, u.displayName]));
      const entries = [];
      for (const u of users) {
        entries.push({ action: 'register', targetName: u.displayName, createdAt: u.createdAt });
        if (u.reviewedAt) {
          entries.push({ action: `status:${u.status}`, actorName: names.get(u.reviewedBy) || 'แอดมิน',
            targetName: u.displayName, detail: u.statusNote, createdAt: u.reviewedAt });
        }
      }
      return ok(200, { entries: entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 50) });
    }
  };

  return async function api(method, path, body) {
    try {
      const url = new URL(path, 'https://local.invalid');
      const key = `${method} ${url.pathname}`;
      if (routes[key]) return await routes[key](body);
      if (url.pathname.startsWith('/api/admin/')) {
        if (!c.isAdmin) return fail(403, 'เฉพาะแอดมินเท่านั้น');
        const m = url.pathname.match(/^\/api\/admin\/users\/([^/]+)(\/status)?$/);
        if (key === 'GET /api/admin/summary') return await admin.summary();
        if (key === 'GET /api/admin/users') return await admin.users(url.searchParams);
        if (key === 'GET /api/admin/audit') return await admin.audit();
        if (m && !m[2] && method === 'GET') return await admin.user(decodeURIComponent(m[1]));
        if (m && m[2] && method === 'POST') return await admin.status(decodeURIComponent(m[1]), body);
      }
      return fail(404, 'ไม่พบเส้นทาง API นี้');
    } catch (e) {
      if (e?.code === 'invalid_argument') return fail(403, 'บัญชีนี้ยังไม่มีสิทธิ์บันทึกข้อมูลในหน้านี้ ขอให้เจ้าของแชร์แบบ Contributor ขึ้นไป');
      if (e?.code === 'quota_exceeded') return fail(507, 'ฐานข้อมูลของหน้านี้เต็มแล้ว');
      return fail(503, 'เชื่อมต่อฐานข้อมูลไม่ได้ ลองใหม่อีกครั้ง');
    }
  };
}
