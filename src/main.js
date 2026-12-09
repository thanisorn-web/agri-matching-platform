/** จุดเริ่มต้นของแอป สร้าง state อ่านค่าที่บันทึกไว้ ถามเซิร์ฟเวอร์ว่าใครเข้าระบบ แล้วผูกกับหน้าจอ */

import { initialState } from './state.js';
import { load } from './store.js';
import { mount } from './ui.js';
import { loadSession, viewerOf, mergeMembers, selectOwn } from './members.js';

const S = initialState();
load(S);

// ไม่มีเซิร์ฟเวอร์ (เช่นหน้าออนไลน์แบบไฟล์สถิต) จะได้โหมดสาธิต เห็นทุกหน้าเหมือนเดิม
const session = await loadSession();
S.viewer = viewerOf(session.user, session.online);
if (session.market) mergeMembers(S, session.market);
selectOwn(S, S.viewer);

mount(S);

// เปิดให้เรียกจาก console ตอนพัฒนา เช่น ตรวจค่า window.__agri.result.front
globalThis.__agri = S;
