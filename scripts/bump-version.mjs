/**
 * ขึ้นเลขรุ่นใหม่ทุกครั้งที่อัปเดตหน้าเว็บ
 *   npm run bump -- 0.3.0 "สรุปสิ่งที่เปลี่ยน"
 * แก้ package.json (version, released) เปลี่ยน ?v= ของทุกไฟล์ใน index.html และ account.html
 * แก้ป้ายรุ่นท้ายหน้า และเพิ่มหัวข้อใหม่บนสุดของ CHANGELOG.md
 * เบราว์เซอร์จะเห็นชื่อไฟล์ใหม่ทั้งชุด จึงไม่โหลดไฟล์เก่าจากแคชมาปนกับไฟล์ใหม่
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { versionLabel, importMap, HTML_PAGES } from './version-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [next, ...note] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(next ?? '')) {
  console.error('ใช้แบบนี้: npm run bump -- 0.3.0 "สรุปสิ่งที่เปลี่ยน"');
  process.exit(1);
}

// วันที่ตามเวลาประเทศไทย
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());

const pkgPath = join(ROOT, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
pkg.version = next;
pkg.released = today;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

const modules = readdirSync(join(ROOT, 'src')).filter(f => f.endsWith('.js')).sort();
for (const page of HTML_PAGES) {
  const p = join(ROOT, page);
  let html = readFileSync(p, 'utf8');
  html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/, importMap(modules, next));
  html = html.replace(/\?v=\d+\.\d+\.\d+/g, `?v=${next}`);
  html = html.replace(/(<p class="appver"[^>]*>)[^<]*(<\/p>)/, `$1${versionLabel(next, today)}$2`);
  writeFileSync(p, html);
}

const logPath = join(ROOT, 'CHANGELOG.md');
const log = readFileSync(logPath, 'utf8');
const head = `## ${next} · ${today}\n\n- ${note.join(' ') || 'สรุปสิ่งที่เปลี่ยนในรุ่นนี้'}\n\n`;
const at = log.indexOf('\n## ');
writeFileSync(logPath, at < 0 ? `${log.trimEnd()}\n\n${head}` : log.slice(0, at + 1) + head + log.slice(at + 1));

console.log(`ขึ้นรุ่น ${next} วันที่ ${today} แล้ว อย่าลืมเขียนรายละเอียดใน CHANGELOG.md`);
