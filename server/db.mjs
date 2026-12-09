/**
 * ชั้นฐานข้อมูลของระบบสมาชิก ใช้ SQLite ที่มากับ Node.js (node:sqlite) จึงไม่ต้องติดตั้งอะไรเพิ่ม
 * ทุกฟังก์ชันรับ db เป็นพารามิเตอร์ ไม่อ่าน req หรือ res เพื่อให้เทสต์ได้ด้วยฐานข้อมูลในหน่วยความจำ
 * ตารางและความหมายของแต่ละคอลัมน์อยู่ใน docs/accounts.md แก้ schema ต้องแก้เอกสารด้วย
 */

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * migration เรียงตามลำดับ ห้ามแก้ข้อที่ปล่อยไปแล้ว ให้เพิ่มข้อใหม่ต่อท้าย
 * ระบบจดเลขรุ่นไว้ใน PRAGMA user_version
 */
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    role          TEXT NOT NULL CHECK (role IN ('farmer','business','admin')),
    phone         TEXT NOT NULL UNIQUE,
    email         TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','active','rejected','suspended')),
    status_note   TEXT,
    reviewed_by   INTEGER REFERENCES users(id),
    reviewed_at   TEXT,
    last_login_at TEXT,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX users_role_status ON users(role, status);

  CREATE TABLE farmer_profiles (
    user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    full_name     TEXT NOT NULL,
    group_name    TEXT,
    farmer_reg_no TEXT,
    district      TEXT NOT NULL,
    province      TEXT NOT NULL
  );

  -- แปลงปลูก หนึ่งเกษตรกรมีได้หลายแปลง แต่ละแปลงคือหนึ่ง farm ในแบบจำลอง (เซต I)
  CREATE TABLE farm_plots (
    id            INTEGER PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product       TEXT NOT NULL,
    area_rai      REAL NOT NULL CHECK (area_rai > 0),
    gap           INTEGER NOT NULL DEFAULT 0 CHECK (gap IN (0,1)),
    gap_cert_no   TEXT,
    gap_expiry    TEXT,
    flower_date   TEXT,
    lat           REAL,
    lon           REAL,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX farm_plots_user ON farm_plots(user_id);

  -- ผู้ประกอบการ หนึ่งบัญชีคือหนึ่ง buyer ในแบบจำลอง (เซต J)
  CREATE TABLE business_profiles (
    user_id             INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    company_name        TEXT NOT NULL,
    business_type       TEXT NOT NULL,
    juristic_id         TEXT UNIQUE,
    contact_name        TEXT NOT NULL,
    district            TEXT NOT NULL,
    province            TEXT NOT NULL,
    address             TEXT,
    products            TEXT NOT NULL,          -- JSON array ของรหัสผลผลิต เช่น ["maliong"]
    monthly_demand_tons REAL,
    max_price           REAL,
    require_gap         INTEGER NOT NULL DEFAULT 0 CHECK (require_gap IN (0,1)),
    lat                 REAL,
    lon                 REAL
  );

  CREATE TABLE admin_profiles (
    user_id   INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    position  TEXT
  );

  -- เก็บเฉพาะ SHA-256 ของ token ถ้าฐานข้อมูลรั่ว ก็เอาไปสวมสิทธิ์ไม่ได้
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    expires_at TEXT NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  -- บันทึกการกระทำของแอดมินและการสมัคร ไว้ตรวจย้อนหลัง
  CREATE TABLE audit_log (
    id         INTEGER PRIMARY KEY,
    actor_id   INTEGER REFERENCES users(id),
    action     TEXT NOT NULL,
    target_id  INTEGER REFERENCES users(id),
    detail     TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  `
];

/** เปิดฐานข้อมูล สร้างโฟลเดอร์ถ้ายังไม่มี และรัน migration ที่ยังไม่ได้รัน ใช้ ':memory:' ในเทสต์ */
export function openDb(path = ':memory:') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  migrate(db);
  return db;
}

export function migrate(db) {
  const { user_version: v } = db.prepare('PRAGMA user_version').get();
  for (let i = v; i < MIGRATIONS.length; i++) {
    tx(db, () => {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
    });
  }
}

export const schemaVersion = () => MIGRATIONS.length;

/** รันหลายคำสั่งเป็นธุรกรรมเดียว ถ้าพังให้ย้อนทั้งหมด */
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const nowIso = () => new Date().toISOString();
const bool = v => (v ? 1 : 0);

/* ---------- ผู้ใช้ ---------- */

/**
 * สร้างผู้ใช้พร้อมโปรไฟล์ตามบทบาทในธุรกรรมเดียว
 * value คือผลจาก validateRegistration() ส่วน passwordHash ต้อง hash มาแล้ว
 * โยน Error ที่มี code 'duplicate' และ field เมื่อเบอร์โทร อีเมล หรือเลขนิติบุคคลซ้ำ
 */
export function createUser(db, { account, profile }, passwordHash, { status = 'pending', displayName } = {}) {
  const dup = findDuplicate(db, account, profile);
  if (dup) {
    const e = new Error('duplicate');
    e.code = 'duplicate';
    e.field = dup;
    throw e;
  }
  return tx(db, () => {
    const { lastInsertRowid } = db.prepare(
      `INSERT INTO users (role, phone, email, password_hash, display_name, status)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(account.role, account.phone, account.email, passwordHash, displayName, status);
    const id = Number(lastInsertRowid);

    if (account.role === 'farmer') {
      db.prepare(
        `INSERT INTO farmer_profiles (user_id, full_name, group_name, farmer_reg_no, district, province)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, profile.fullName, profile.groupName, profile.farmerRegNo, profile.district, profile.province);
      addPlot(db, id, profile.plot);
    } else if (account.role === 'business') {
      db.prepare(
        `INSERT INTO business_profiles (user_id, company_name, business_type, juristic_id, contact_name,
           district, province, address, products, monthly_demand_tons, max_price, require_gap, lat, lon)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, profile.companyName, profile.businessType, profile.juristicId, profile.contactName,
        profile.district, profile.province, profile.address, JSON.stringify(profile.products),
        profile.monthlyDemandTons, profile.maxPrice, bool(profile.requireGap), profile.lat, profile.lon);
    } else if (account.role === 'admin') {
      db.prepare('INSERT INTO admin_profiles (user_id, full_name, position) VALUES (?, ?, ?)')
        .run(id, profile.fullName, profile.position);
    }
    return id;
  });
}

/** คืนชื่อช่องที่ซ้ำ หรือ null */
export function findDuplicate(db, account, profile) {
  if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(account.phone)) return 'phone';
  if (account.email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(account.email)) return 'email';
  if (account.role === 'business' && profile?.juristicId &&
      db.prepare('SELECT 1 FROM business_profiles WHERE juristic_id = ?').get(profile.juristicId)) return 'juristicId';
  return null;
}

export function addPlot(db, userId, plot) {
  const { lastInsertRowid } = db.prepare(
    `INSERT INTO farm_plots (user_id, product, area_rai, gap, gap_cert_no, gap_expiry, flower_date, lat, lon)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(userId, plot.product, plot.areaRai, bool(plot.gap), plot.gapCertNo ?? null, plot.gapExpiry ?? null,
    plot.flowerDate ?? null, plot.lat ?? null, plot.lon ?? null);
  return Number(lastInsertRowid);
}

/** หาผู้ใช้จากเบอร์โทรหรืออีเมล ใช้ตอนเข้าสู่ระบบ คืนแถวที่มี password_hash */
export function findLogin(db, identifier) {
  return db.prepare('SELECT * FROM users WHERE phone = ? OR email = ?').get(identifier, identifier) ?? null;
}

/** ข้อมูลผู้ใช้สำหรับส่งออกไปหน้าเว็บ ไม่มี password_hash */
export function getUser(db, id) {
  const u = db.prepare(
    `SELECT id, role, phone, email, display_name, status, status_note, reviewed_by, reviewed_at,
            last_login_at, created_at, updated_at FROM users WHERE id = ?`
  ).get(id);
  if (!u) return null;
  return { ...toUser(u), profile: profileOf(db, u.id, u.role) };
}

function toUser(u) {
  return {
    id: u.id, role: u.role, phone: u.phone, email: u.email, displayName: u.display_name,
    status: u.status, statusNote: u.status_note, reviewedBy: u.reviewed_by, reviewedAt: u.reviewed_at,
    lastLoginAt: u.last_login_at, createdAt: u.created_at
  };
}

export function profileOf(db, id, role) {
  if (role === 'farmer') {
    const p = db.prepare('SELECT * FROM farmer_profiles WHERE user_id = ?').get(id);
    if (!p) return null;
    const plots = db.prepare('SELECT * FROM farm_plots WHERE user_id = ? ORDER BY id').all(id).map(r => ({
      id: r.id, product: r.product, areaRai: r.area_rai, gap: r.gap === 1, gapCertNo: r.gap_cert_no,
      gapExpiry: r.gap_expiry, flowerDate: r.flower_date, lat: r.lat, lon: r.lon
    }));
    return {
      fullName: p.full_name, groupName: p.group_name, farmerRegNo: p.farmer_reg_no,
      district: p.district, province: p.province, plots
    };
  }
  if (role === 'business') {
    const p = db.prepare('SELECT * FROM business_profiles WHERE user_id = ?').get(id);
    if (!p) return null;
    return {
      companyName: p.company_name, businessType: p.business_type, juristicId: p.juristic_id,
      contactName: p.contact_name, district: p.district, province: p.province, address: p.address,
      products: JSON.parse(p.products), monthlyDemandTons: p.monthly_demand_tons, maxPrice: p.max_price,
      requireGap: p.require_gap === 1, lat: p.lat, lon: p.lon
    };
  }
  const p = db.prepare('SELECT * FROM admin_profiles WHERE user_id = ?').get(id);
  return p ? { fullName: p.full_name, position: p.position } : null;
}

/** รายชื่อผู้ใช้สำหรับหน้าแอดมิน กรองตามบทบาทและสถานะได้ */
export function listUsers(db, { role, status, limit = 200 } = {}) {
  const where = [], args = [];
  if (role) { where.push('role = ?'); args.push(role); }
  if (status) { where.push('status = ?'); args.push(status); }
  const sql = `SELECT * FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY (status = 'pending') DESC, created_at DESC LIMIT ?`;
  return db.prepare(sql).all(...args, Math.min(Math.max(1, Number(limit) || 200), 1000)).map(toUser);
}

export function countByStatus(db) {
  const out = {};
  for (const r of db.prepare('SELECT role, status, COUNT(*) AS n FROM users GROUP BY role, status').all()) {
    out[r.role] ??= {};
    out[r.role][r.status] = r.n;
  }
  return out;
}

export function countAdmins(db) {
  return db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'`).get().n;
}

/** แอดมินเปลี่ยนสถานะบัญชี บันทึกผู้ตรวจและเหตุผล พร้อมลง audit_log */
export function setStatus(db, targetId, status, actorId, note = null) {
  return tx(db, () => {
    const r = db.prepare(
      `UPDATE users SET status = ?, status_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(status, note, actorId, nowIso(), nowIso(), targetId);
    if (r.changes === 0) return false;
    // บัญชีที่ถูกระงับต้องหลุดออกจากระบบทันที
    if (status !== 'active' && status !== 'pending') {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    }
    audit(db, actorId, `status:${status}`, targetId, note);
    return true;
  });
}

export function touchLogin(db, id) {
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), id);
}

/* ---------- session ---------- */

export function createSession(db, tokenHash, userId, ttlMs) {
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(tokenHash, userId, new Date(Date.now() + ttlMs).toISOString());
}

/** คืนผู้ใช้เจ้าของ session ที่ยังไม่หมดอายุ หรือ null */
export function sessionUser(db, tokenHash) {
  const s = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(tokenHash);
  if (!s) return null;
  if (s.expires_at <= nowIso()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return getUser(db, s.user_id);
}

export function deleteSession(db, tokenHash) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function purgeExpiredSessions(db) {
  return db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso()).changes;
}

/* ---------- audit ---------- */

export function audit(db, actorId, action, targetId = null, detail = null) {
  db.prepare('INSERT INTO audit_log (actor_id, action, target_id, detail) VALUES (?, ?, ?, ?)')
    .run(actorId, action, targetId, detail);
}

export function listAudit(db, limit = 100) {
  return db.prepare(
    `SELECT a.id, a.action, a.detail, a.created_at AS createdAt,
            a.actor_id AS actorId, ua.display_name AS actorName,
            a.target_id AS targetId, ut.display_name AS targetName
     FROM audit_log a
     LEFT JOIN users ua ON ua.id = a.actor_id
     LEFT JOIN users ut ON ut.id = a.target_id
     ORDER BY a.id DESC LIMIT ?`
  ).all(Math.min(Math.max(1, Number(limit) || 100), 500));
}
