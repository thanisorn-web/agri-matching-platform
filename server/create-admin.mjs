/**
 * สร้างบัญชีแอดมินคนแรกจากบรรทัดคำสั่ง (หน้าเว็บไม่เปิดให้สมัครเป็นแอดมินเอง)
 * ใช้: npm run admin:create
 * แล้วตอบคำถามทีละข้อ หรือส่งผ่านตัวแปรแวดล้อม ADMIN_PHONE ADMIN_EMAIL ADMIN_NAME ADMIN_PASSWORD
 */

import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, createUser, audit } from './db.mjs';
import { hashPassword } from './auth.mjs';
import { validateRegistration, displayNameOf } from '../src/register.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DB_PATH = process.env.DB_PATH || join(ROOT, 'data', 'agri.db');

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, env) => process.env[env] ?? (await rl.question(q));

try {
  const input = {
    role: 'admin',
    fullName: await ask('ชื่อ นามสกุล: ', 'ADMIN_NAME'),
    phone: await ask('เบอร์โทรศัพท์: ', 'ADMIN_PHONE'),
    email: await ask('อีเมล: ', 'ADMIN_EMAIL'),
    password: await ask('รหัสผ่าน (อย่างน้อย 8 ตัว มีตัวอักษรและตัวเลข): ', 'ADMIN_PASSWORD')
  };
  const v = validateRegistration(input, { allowAdmin: true });
  if (!v.ok) {
    for (const msg of Object.values(v.errors)) console.error('  ' + msg);
    process.exitCode = 1;
  } else {
    const db = openDb(DB_PATH);
    const id = createUser(db, v.value, await hashPassword(v.value.account.password), {
      status: 'active', displayName: displayNameOf('admin', v.value.profile)
    });
    audit(db, id, 'admin:create', id, 'cli');
    console.log(`สร้างแอดมินแล้ว (id ${id}) เข้าสู่ระบบได้ที่ /account.html`);
  }
} catch (e) {
  console.error(e.code === 'duplicate' ? `ข้อมูลซ้ำกับบัญชีที่มีอยู่ (${e.field})` : e.message);
  process.exitCode = 1;
} finally {
  rl.close();
}
