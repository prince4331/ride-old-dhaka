// Builds the 3D world in Node (no screen) to catch broken geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'three') return next(new URL('../vendor/three/three.module.js', ${JSON.stringify(import.meta.url)}).href, ctx);
  return next(spec, ctx);
}`));

const { parseOsm, makeProjector, AREA } = await import('../src/geo.js');
const { buildWorld, buildBuildingsGeometry } = await import('../src/world.js');

function city(n) {
  const proj = makeProjector(AREA);
  const els = [];
  let id = 1;
  for (let i = 0; i < n; i++) {
    const lat = proj.lat0 + (i % 40) * 0.0003, lon = proj.lon0 + Math.floor(i / 40) * 0.0003;
    const e = 0.0002;
    els.push({ type: 'way', id: id++, tags: { building: 'yes' }, geometry: [
      { lat, lon }, { lat, lon: lon + e }, { lat: lat + e * 1.3, lon: lon + e * 0.6 }, { lat: lat + e, lon }, { lat, lon }] });
  }
  for (let r = 0; r < 20; r++) {
    els.push({ type: 'way', id: id++, tags: { highway: r % 3 ? 'residential' : 'footway', name: 'Lane ' + r },
      geometry: [{ lat: proj.lat0 + r * 0.0006, lon: proj.lon0 - 0.001 }, { lat: proj.lat0 + r * 0.0006 + 0.0001, lon: proj.lon0 + 0.002 }, { lat: proj.lat0 + r * 0.0006, lon: proj.lon0 + 0.005 }] });
  }
  return { elements: els };
}

test('world builds with finite geometry', () => {
  const f = parseOsm(city(400));
  const w = buildWorld(f);
  assert.ok(w.stats.buildingVertices > 400 * 24);
  let meshes = 0;
  w.group.traverse((o) => {
    if (!o.geometry) return;
    meshes++;
    const a = o.geometry.attributes.position.array;
    for (let i = 0; i < a.length; i++) assert.ok(Number.isFinite(a[i]), 'finite position');
  });
  assert.ok(meshes >= 8);
  w.traffic.update(0.5);
  w.traffic.update(30);
});

test('a building with a courtyard gets walls on both rings and a roof', () => {
  const sq = (s) => [[-s, -s], [s, -s], [s, s], [-s, s]];
  const geo = buildBuildingsGeometry([{ id: 'way/9', outer: sq(10), holes: [sq(4)], height: 12, minHeight: 0, color: [1, 1, 1] }]);
  const n = geo.attributes.position.count;
  assert.equal(n, (4 + 4) * 6 + 8 * 3, 'walls for 8 edges, roof of 8 triangles');
  const ny = geo.attributes.normal.array;
  let up = 0;
  for (let i = 0; i < n; i++) if (ny[i * 3 + 1] === 1) up++;
  assert.equal(up, 24);
});
