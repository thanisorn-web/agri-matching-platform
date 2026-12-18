/** เทสต์ส่วน pure ของแผนที่ภูมิประเทศ (src/terrain-map.js) และการแปลงพิกัดกลับ (src/data.js) */

import test from 'node:test';
import assert from 'node:assert/strict';

import { latLonToXY, xyToLatLon, GEO_ORIGIN } from '../src/data.js';
import { lngLatOf, truckLngLat, shipGeoJSON, shipBounds } from '../src/terrain-map.js';

test('แปลงพิกัดระนาบกลับเป็นละติจูดลองจิจูดได้ตรงกับค่าเดิม', () => {
  assert.deepEqual(xyToLatLon(0, 0), { lat: GEO_ORIGIN.lat, lon: GEO_ORIGIN.lon });
  const { lat, lon } = xyToLatLon(-48, 44);
  const back = latLonToXY(lat, lon);
  assert.ok(Math.abs(back.x + 48) < 0.2 && Math.abs(back.y - 44) < 0.2);
});

test('ใช้พิกัด GPS ก่อน ถ้าไม่มีจึงแปลงจากพิกัดระนาบ', () => {
  assert.deepEqual(lngLatOf({ lat: 16.75, lon: 100.12, x: 99, y: 99 }), [100.12, 16.75]);
  assert.deepEqual(lngLatOf({ x: 0, y: 0 }), [GEO_ORIGIN.lon, GEO_ORIGIN.lat]);
});

test('ตำแหน่งรถอยู่บนเส้นตรงระหว่างแปลงกับผู้ซื้อ และไม่เลยปลายทาง', () => {
  const f = { lat: 17, lon: 100 }, b = { lat: 16, lon: 101 };
  assert.deepEqual(truckLngLat(f, b, 0), [100, 17]);
  assert.deepEqual(truckLngLat(f, b, 0.5), [100.5, 16.5]);
  assert.deepEqual(truckLngLat(f, b, 1.7), [101, 16]);
});

test('GeoJSON มีหนึ่งเส้นต่อหนึ่งคู่ และบอกสถานะกับเส้นที่เลือก', () => {
  const b = { x: 0, y: 0 };
  const ships = [
    { r: { f: { lat: 17, lon: 100 } }, s: { key: 'F1|B1', status: 'transit' } },
    { r: { f: { x: 10, y: 10 } }, s: { key: 'F2|B1', status: 'planned' } }
  ];
  const gj = shipGeoJSON(b, ships, 'F2|B1');
  assert.equal(gj.features.length, 2);
  assert.deepEqual(gj.features.map(f => f.properties.status), ['transit', 'planned']);
  assert.deepEqual(gj.features.map(f => f.properties.sel), [false, true]);
  assert.deepEqual(gj.features[0].geometry.coordinates[1], lngLatOf(b));

  const [[w, s], [e, n]] = shipBounds(b, ships);
  for (const [x, y] of [lngLatOf(b), [100, 17]]) assert.ok(x >= w - 1e-9 && x <= e + 1e-9 && y >= s - 1e-9 && y <= n + 1e-9);
  const [[w1], [e1]] = shipBounds(b, []);
  assert.ok(e1 - w1 >= 0.25, 'จุดเดียวต้องมีกรอบกว้างพอ ไม่ซูมลึกเกิน');
});

test('รถจอดที่แปลงเมื่อรอออกรถ วิ่งตามสัดส่วนเวลาเมื่อกำลังส่ง และไม่แสดงเมื่อยังไม่มีรถ', async () => {
  const { truckPlacement } = await import('../src/terrain-map.js');
  const f = { lat: 17, lon: 101 }, b = { lat: 16, lon: 100 };
  assert.equal(truckPlacement(f, b, { status: 'planned', progress: 0 }), null);
  assert.equal(truckPlacement(f, b, { status: 'delivered', progress: 0 }), null);

  const ready = truckPlacement(f, b, { status: 'ready', progress: 0 });
  assert.deepEqual(ready.at, [101, 17]);
  assert.equal(ready.parked, true);
  assert.equal(ready.west, true, 'ปลายทางอยู่ทางตะวันตก ไอคอนต้องหันซ้าย');

  const moving = truckPlacement(f, b, { status: 'transit', progress: 0.5 });
  assert.deepEqual(moving.at, [100.5, 16.5]);
  assert.equal(moving.parked, false);

  const stuck = truckPlacement(f, b, { status: 'problem', progress: 0.25 });
  assert.deepEqual(stuck.at, [100.75, 16.75]);
});
