/**
 * เซิร์ฟเวอร์แบบไม่มี dependency ให้บริการไฟล์ของหน้าเว็บ และ API ระบบสมาชิกที่ /api/
 * ใช้: npm start  แล้วเปิด http://localhost:8080  (หน้าสมัครสมาชิกอยู่ที่ /account.html)
 * ฐานข้อมูล SQLite อยู่ที่ data/agri.db เปลี่ยนได้ด้วยตัวแปร DB_PATH
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 8080;
const DB_PATH = process.env.DB_PATH || join(ROOT, 'data', 'agri.db');

// node:sqlite มีใน Node.js 22.13 ขึ้นไป ถ้าเครื่องเก่ากว่า หน้าเว็บหลักยังใช้ได้ แต่ระบบสมาชิกปิด
let api = null;
try {
  const { openDb } = await import('./server/db.mjs');
  const { createApi } = await import('./server/api.mjs');
  api = createApi(openDb(DB_PATH), { secureCookie: process.env.COOKIE_SECURE === '1' });
} catch (e) {
  console.warn('  ระบบสมาชิกปิดอยู่: ' + e.message);
  console.warn('  ต้องใช้ Node.js 22.13 ขึ้นไป');
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8'
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    if (api) await api(req, res);
    else res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
            .end(JSON.stringify({ error: 'ระบบสมาชิกต้องใช้ Node.js 22.13 ขึ้นไป' }));
    return;
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end('Bad Request');
    return;
  }
  if (rel === '/' || rel.endsWith('/')) rel += 'index.html';

  // กันการไต่ออกนอกโฟลเดอร์โปรเจกต์
  const target = normalize(join(ROOT, rel));
  // ห้ามเปิดไฟล์ฐานข้อมูล โค้ดฝั่งเซิร์ฟเวอร์ และไฟล์ซ่อนผ่านเว็บ
  // ตรวจจาก path ที่ normalize แล้ว เพราะ Windows ไม่แยกตัวพิมพ์เล็กใหญ่และรับ \\ เป็นตัวคั่น
  const parts = relative(ROOT, target).toLowerCase().split(sep);
  if (!target.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep) ||
      ['data', 'server'].includes(parts[0]) || parts.some(p => p.startsWith('.')) || /\.db(-wal|-shm)?$/.test(parts.at(-1))) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  try {
    const body = await readFile(target);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-store'
    }).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
       .end('ไม่พบไฟล์: ' + rel);
  }
});

server.listen(PORT, () => {
  console.log('');
  console.log('  ตลาดจับคู่เกษตร ภาคเหนือตอนล่าง');
  console.log('  เปิดที่  http://localhost:' + PORT);
  if (api) console.log('  สมัครสมาชิก  http://localhost:' + PORT + '/account.html');
  console.log('  หยุดด้วย Ctrl+C');
  console.log('');
});
