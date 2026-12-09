/**
 * HTTP API ของระบบสมาชิก ทุกเส้นทางขึ้นต้นด้วย /api/
 * createApi(db) คืนฟังก์ชัน handle(req, res) ที่คืน true เมื่อจัดการคำขอแล้ว
 * ตรวจข้อมูลด้วย src/register.js ชุดเดียวกับฟอร์มในเบราว์เซอร์
 * รายการเส้นทางทั้งหมดอยู่ใน docs/accounts.md
 */

import {
  validateRegistration, displayNameOf, normalizePhone, normalizeEmail,
  ROLES, ACCOUNT_STATUS, STATUS_MOVES
} from '../src/register.js';
import {
  createUser, findLogin, getUser, listUsers, countByStatus, countAdmins, setStatus, touchLogin,
  createSession, sessionUser, deleteSession, audit, listAudit
} from './db.mjs';
import { marketData } from './market.mjs';
import { hashPassword, verifyPassword, burnTime, newToken, hashToken, createLimiter } from './auth.mjs';

export const COOKIE = 'agri_sid';
const SESSION_TTL = 7 * 24 * 3600 * 1000;
const MAX_BODY = 64 * 1024;

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  }).end(JSON.stringify(body));
}

async function readJson(req) {
  // บังคับ JSON กันฟอร์มจากเว็บอื่นยิงเข้ามาแบบ CSRF (ฟอร์ม HTML ส่ง application/json ไม่ได้)
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'ต้องส่งข้อมูลเป็น JSON');
  }
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'ข้อมูลใหญ่เกินไป');
    chunks.push(c);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new HttpError(400, 'อ่านข้อมูล JSON ไม่ได้');
  }
}

function cookieOf(req, name) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function sessionCookie(token, { secure }, maxAgeSec) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

const normalizeIdentifier = v => (String(v ?? '').includes('@') ? normalizeEmail(v) : normalizePhone(v));

/**
 * @param db ฐานข้อมูลจาก openDb()
 * @param opts.secureCookie ใส่ Secure ใน cookie (เปิดเมื่อให้บริการผ่าน HTTPS)
 */
export function createApi(db, { secureCookie = false, limiter = createLimiter() } = {}) {
  const cookieOpts = { secure: secureCookie };

  function currentUser(req) {
    const token = cookieOf(req, COOKIE);
    return token ? sessionUser(db, hashToken(token)) : null;
  }

  function requireAdmin(req) {
    const u = currentUser(req);
    if (!u) throw new HttpError(401, 'กรุณาเข้าสู่ระบบ');
    if (u.role !== 'admin' || u.status !== 'active') throw new HttpError(403, 'เฉพาะแอดมินเท่านั้น');
    return u;
  }

  function startSession(userId) {
    const token = newToken();
    createSession(db, hashToken(token), userId, SESSION_TTL);
    touchLogin(db, userId);
    return sessionCookie(token, cookieOpts, SESSION_TTL / 1000);
  }

  async function register(req, { allowAdmin = false, actor = null } = {}) {
    const input = await readJson(req);
    const v = validateRegistration(input, { allowAdmin });
    if (!v.ok) throw new HttpError(422, 'ข้อมูลไม่ครบหรือไม่ถูกต้อง', { errors: v.errors });
    const hash = await hashPassword(v.value.account.password);
    try {
      const id = createUser(db, v.value, hash, {
        // แอดมินที่แอดมินสร้างให้ใช้งานได้ทันที ส่วนสมาชิกทั่วไปต้องรออนุมัติ
        status: v.value.account.role === 'admin' ? 'active' : 'pending',
        displayName: displayNameOf(v.value.account.role, v.value.profile)
      });
      audit(db, actor?.id ?? id, actor ? 'admin:create' : 'register', id, v.value.account.role);
      return id;
    } catch (e) {
      if (e.code === 'duplicate') {
        const msg = { phone: 'เบอร์โทรนี้ลงทะเบียนแล้ว', email: 'อีเมลนี้ลงทะเบียนแล้ว', juristicId: 'เลขนิติบุคคลนี้ลงทะเบียนแล้ว' }[e.field];
        throw new HttpError(409, msg, { errors: { [e.field]: msg } });
      }
      throw e;
    }
  }

  const routes = [
    ['POST', /^\/api\/register$/, async req => {
      const id = await register(req);
      return [201, { user: getUser(db, id) }, { 'Set-Cookie': startSession(id) }];
    }],

    ['POST', /^\/api\/login$/, async req => {
      const { identifier, password } = await readJson(req);
      const key = normalizeIdentifier(identifier);
      if (!key || !password) throw new HttpError(400, 'กรุณากรอกเบอร์โทรหรืออีเมล และรหัสผ่าน');
      if (limiter.blocked(key)) throw new HttpError(429, 'ลองรหัสผิดหลายครั้งเกินไป รอ 15 นาทีแล้วลองใหม่');

      const row = findLogin(db, key);
      const ok = row ? await verifyPassword(password, row.password_hash) : (await burnTime(password), false);
      if (!ok) {
        limiter.fail(key);
        throw new HttpError(401, 'เบอร์โทร อีเมล หรือรหัสผ่านไม่ถูกต้อง');
      }
      limiter.reset(key);
      if (row.status === 'rejected' || row.status === 'suspended') {
        throw new HttpError(403, `บัญชีนี้${ACCOUNT_STATUS[row.status].name}` + (row.status_note ? ` เหตุผล: ${row.status_note}` : ''));
      }
      return [200, { user: getUser(db, row.id) }, { 'Set-Cookie': startSession(row.id) }];
    }],

    ['POST', /^\/api\/logout$/, async req => {
      const token = cookieOf(req, COOKIE);
      if (token) deleteSession(db, hashToken(token));
      return [200, { ok: true }, { 'Set-Cookie': sessionCookie('', cookieOpts, 0) }];
    }],

    ['GET', /^\/api\/me$/, async req => {
      return [200, { user: currentUser(req) }];
    }],

    // ข้อมูลตลาดจากสมาชิกที่อนุมัติแล้ว เปิดให้ทุกคนอ่าน ไม่มีข้อมูลติดต่อ
    ['GET', /^\/api\/market$/, async () => {
      return [200, marketData(db)];
    }],

    ['GET', /^\/api\/admin\/summary$/, async req => {
      requireAdmin(req);
      return [200, { counts: countByStatus(db) }];
    }],

    ['GET', /^\/api\/admin\/users$/, async (req, _m, url) => {
      requireAdmin(req);
      const role = url.searchParams.get('role') || undefined;
      const status = url.searchParams.get('status') || undefined;
      if (role && !ROLES[role]) throw new HttpError(400, 'ไม่รู้จักบทบาทนี้');
      if (status && !ACCOUNT_STATUS[status]) throw new HttpError(400, 'ไม่รู้จักสถานะนี้');
      return [200, { users: listUsers(db, { role, status, limit: url.searchParams.get('limit') }) }];
    }],

    ['GET', /^\/api\/admin\/users\/(\d+)$/, async (req, m) => {
      requireAdmin(req);
      const u = getUser(db, Number(m[1]));
      if (!u) throw new HttpError(404, 'ไม่พบผู้ใช้');
      return [200, { user: u }];
    }],

    ['POST', /^\/api\/admin\/users\/(\d+)\/status$/, async (req, m) => {
      const admin = requireAdmin(req);
      const { status, note } = await readJson(req);
      const target = getUser(db, Number(m[1]));
      if (!target) throw new HttpError(404, 'ไม่พบผู้ใช้');
      if (target.id === admin.id) throw new HttpError(400, 'เปลี่ยนสถานะบัญชีของตัวเองไม่ได้');
      if (!(STATUS_MOVES[target.status] ?? []).includes(status)) {
        throw new HttpError(400, `เปลี่ยนจาก${ACCOUNT_STATUS[target.status].name}เป็นสถานะนี้ไม่ได้`);
      }
      if ((status === 'rejected' || status === 'suspended') && !String(note ?? '').trim()) {
        throw new HttpError(422, 'กรุณาระบุเหตุผล', { errors: { note: 'กรุณาระบุเหตุผล' } });
      }
      if (target.role === 'admin' && status === 'suspended' && countAdmins(db) <= 1) {
        throw new HttpError(400, 'ต้องเหลือแอดมินที่ใช้งานได้อย่างน้อยหนึ่งคน');
      }
      setStatus(db, target.id, status, admin.id, String(note ?? '').trim().slice(0, 300) || null);
      return [200, { user: getUser(db, target.id) }];
    }],

    ['POST', /^\/api\/admin\/admins$/, async req => {
      const admin = requireAdmin(req);
      const id = await register(req, { allowAdmin: true, actor: admin });
      return [201, { user: getUser(db, id) }];
    }],

    ['GET', /^\/api\/admin\/audit$/, async (req, _m, url) => {
      requireAdmin(req);
      return [200, { entries: listAudit(db, url.searchParams.get('limit')) }];
    }]
  ];

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return false;

    const matches = routes.filter(([, re]) => re.test(url.pathname));
    const route = matches.find(([method]) => method === req.method);
    try {
      if (!matches.length) throw new HttpError(404, 'ไม่พบเส้นทาง API นี้');
      if (!route) throw new HttpError(405, 'ไม่รองรับเมธอดนี้');
      const [status, body, headers] = await route[2](req, url.pathname.match(route[1]), url);
      send(res, status, body, headers);
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.message, ...e.extra });
      else {
        console.error(e);
        send(res, 500, { error: 'เซิร์ฟเวอร์ขัดข้อง' });
      }
    }
    return true;
  };
}
