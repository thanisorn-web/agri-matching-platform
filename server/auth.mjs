/**
 * hash รหัสผ่านและสร้าง token ของ session ใช้ node:crypto อย่างเดียว
 * รูปแบบที่เก็บ: scrypt$N$r$p$saltBase64$hashBase64 เปลี่ยนค่า N ภายหลังได้โดยไม่ทำให้รหัสเดิมใช้ไม่ได้
 */

import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const PARAMS = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

function scryptAsync(password, salt, keylen, opts) {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, keylen, { ...opts, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(String(password).normalize('NFC'), salt, KEYLEN, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = String(stored ?? '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const key = await scryptAsync(String(password).normalize('NFC'), Buffer.from(saltB64, 'base64'), expected.length,
    { N: Number(N), r: Number(r), p: Number(p) });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** hash จำลองไว้เทียบเมื่อไม่พบผู้ใช้ ให้เวลาตอบสนองใกล้เคียงกับกรณีรหัสผิด */
let dummyHash = null;
export async function burnTime(password) {
  dummyHash ??= await hashPassword('dummy-password-0');
  await verifyPassword(password, dummyHash);
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = token => createHash('sha256').update(String(token)).digest('hex');

/**
 * จำกัดการเดารหัสผ่าน ผิดเกิน max ครั้งภายใน windowMs จะล็อกชั่วคราว
 * เก็บในหน่วยความจำ รีสตาร์ตเซิร์ฟเวอร์แล้วนับใหม่ ซึ่งพอสำหรับเซิร์ฟเวอร์เครื่องเดียว
 */
export function createLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const hits = new Map();
  const live = (key, now) => (hits.get(key) ?? []).filter(t => now - t < windowMs);
  return {
    blocked(key, now = Date.now()) {
      return live(key, now).length >= max;
    },
    fail(key, now = Date.now()) {
      const list = live(key, now);
      list.push(now);
      hits.set(key, list);
    },
    reset(key) {
      hits.delete(key);
    }
  };
}
