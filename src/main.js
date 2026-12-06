/** จุดเริ่มต้นของแอป สร้าง state อ่านค่าที่บันทึกไว้ แล้วผูกกับหน้าจอ */

import { initialState } from './state.js';
import { load } from './store.js';
import { mount } from './ui.js';

const S = initialState();
load(S);
mount(S);

// เปิดให้เรียกจาก console ตอนพัฒนา เช่น ตรวจค่า window.__agri.result.front
globalThis.__agri = S;
