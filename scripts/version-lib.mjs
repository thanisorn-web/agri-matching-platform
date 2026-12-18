/** ส่วนที่ใช้ร่วมกันระหว่างสคริปต์ขึ้นรุ่นกับเทสต์ */

const MONTHS_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
                   'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** หน้าที่โหลดโค้ดจาก src/ ทุกหน้าต้องมี import map ของรุ่นปัจจุบัน */
export const HTML_PAGES = ['index.html', 'account.html'];

/** ป้ายรุ่นท้ายหน้า เช่น "รุ่น 0.2.0 · อัปเดต 19 ธ.ค. 2569" */
export function versionLabel(version, isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return `รุ่น ${version} · อัปเดต ${d} ${MONTHS_TH[m - 1]} ${y + 543}`;
}

/**
 * import map ที่ต่อ ?v=รุ่น ให้ทุกไฟล์ใน src/
 * โมดูลยังเขียน import './engine.js' ตามเดิม เบราว์เซอร์จะแปลงเป็น engine.js?v=รุ่น ให้เอง
 */
export function importMap(modules, version) {
  const entries = modules.map(f => `    "./src/${f}": "./src/${f}?v=${version}"`).join(',\n');
  return `<script type="importmap">\n{\n  "imports": {\n${entries}\n  }\n}\n</script>`;
}
