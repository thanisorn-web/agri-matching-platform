/**
 * กันลืมขึ้นเลขรุ่น ทุกที่ที่อ้างเลขรุ่นต้องตรงกับ package.json
 * และทุกไฟล์ใน src/ ต้องอยู่ใน import map ไม่อย่างนั้นเบราว์เซอร์อาจใช้ไฟล์เก่าในแคชปนกับไฟล์ใหม่
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { versionLabel, importMap, HTML_PAGES } from '../scripts/version-lib.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const pkg = JSON.parse(read('package.json'));
const modules = readdirSync(new URL('../src/', import.meta.url)).filter(f => f.endsWith('.js')).sort();

test('package.json มีเลขรุ่นและวันที่อัปเดต', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.match(pkg.released, /^\d{4}-\d{2}-\d{2}$/);
});

test('CHANGELOG มีหัวข้อของรุ่นปัจจุบันอยู่บนสุด', () => {
  const first = read('CHANGELOG.md').match(/^## (.+)$/m);
  assert.ok(first, 'CHANGELOG.md ไม่มีหัวข้อรุ่น');
  assert.equal(first[1], `${pkg.version} · ${pkg.released}`);
});

for (const page of HTML_PAGES) {
  test(`${page} ใช้ import map และ ?v= ของรุ่นปัจจุบันทุกไฟล์`, () => {
    const html = read(page);
    assert.ok(html.includes(importMap(modules, pkg.version)), 'import map ไม่ตรงกับไฟล์ใน src/ หรือเลขรุ่น');
    const versions = new Set([...html.matchAll(/\?v=([\d.]+)/g)].map(m => m[1]));
    assert.deepEqual([...versions], [pkg.version]);
    assert.match(html, /href="\.\/src\/styles\.css\?v=/);
    assert.match(html, /<script type="module" src="\.\/src\/[a-z-]+\.js\?v=/);
    // import map ต้องมาก่อนสคริปต์โมดูล ไม่อย่างนั้นเบราว์เซอร์จะไม่ใช้
    assert.ok(html.indexOf('type="importmap"') < html.indexOf('<script type="module"'));
    assert.ok(html.includes(`<p class="appver" title="เลขรุ่นและวันที่อัปเดตล่าสุด">${versionLabel(pkg.version, pkg.released)}</p>`));
  });
}

test('versionLabel แสดงวันที่เป็นพุทธศักราช', () => {
  assert.equal(versionLabel('0.2.0', '2026-12-19'), 'รุ่น 0.2.0 · อัปเดต 19 ธ.ค. 2569');
});
