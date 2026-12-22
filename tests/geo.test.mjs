import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOsm, joinRings, buildIndexes, insideBuilding, roadAt, resolveSpots, nearestRoadPoint, makeProjector, AREA, overpassQuery, buildingHeight } from '../src/geo.js';

const proj = makeProjector(AREA);
// Small fake slice of Old Dhaka near the projection centre.
const lat0 = proj.lat0, lon0 = proj.lon0;
const d = 0.0002; // ~20 m
function square(id, lat, lon, tags) {
  return { type: 'way', id, tags, geometry: [
    { lat, lon }, { lat, lon: lon + d }, { lat: lat + d, lon: lon + d }, { lat: lat + d, lon }, { lat, lon },
  ] };
}
const sample = { elements: [
  square(1, lat0, lon0, { building: 'yes', 'building:levels': '5' }),
  square(2, lat0 + 0.001, lon0, { building: 'yes' }),
  square(3, lat0 + 0.002, lon0, { building: 'yes', historic: 'fort', name: 'Lalbagh Fort' }),
  { type: 'way', id: 10, tags: { highway: 'residential', name: 'Armanitola Road' }, geometry: [{ lat: lat0 - 0.0003, lon: lon0 - 0.001 }, { lat: lat0 - 0.0003, lon: lon0 + 0.001 }] },
  { type: 'way', id: 11, tags: { highway: 'footway' }, geometry: [{ lat: lat0, lon: lon0 - 0.0005 }, { lat: lat0 + 0.002, lon: lon0 - 0.0005 }] },
  { type: 'way', id: 12, tags: { highway: 'bus_stop' }, geometry: [{ lat: lat0, lon: lon0 }, { lat: lat0, lon: lon0 + 0.001 }] },
  { type: 'relation', id: 20, tags: { type: 'multipolygon', natural: 'water', name: 'Buriganga' }, members: [
    { type: 'way', role: 'outer', geometry: [{ lat: lat0 - 0.01, lon: lon0 - 0.02 }, { lat: lat0 - 0.01, lon: lon0 + 0.02 }] },
    { type: 'way', role: 'outer', geometry: [{ lat: lat0 - 0.006, lon: lon0 - 0.02 }, { lat: lat0 - 0.006, lon: lon0 + 0.02 }] },
    { type: 'way', role: 'outer', geometry: [{ lat: lat0 - 0.006, lon: lon0 + 0.02 }, { lat: lat0 - 0.01, lon: lon0 + 0.02 }] },
    { type: 'way', role: 'outer', geometry: [{ lat: lat0 - 0.01, lon: lon0 - 0.02 }, { lat: lat0 - 0.006, lon: lon0 - 0.02 }] },
  ] },
  { type: 'way', id: 30, tags: { waterway: 'river', name: 'Buriganga' }, geometry: [{ lat: lat0 - 0.008, lon: lon0 - 0.02 }, { lat: lat0 - 0.008, lon: lon0 + 0.02 }] },
  { type: 'node', id: 40, lat: lat0 + 0.0021, lon: lon0 + 0.0001, tags: { name: 'Star Mosque', 'name:bn': 'তারা মসজিদ', amenity: 'place_of_worship' } },
  { type: 'way', id: 1, tags: { building: 'yes' }, geometry: [] }, // duplicate id is skipped
] };

test('query covers the Old Dhaka box', () => {
  const q = overpassQuery();
  assert.match(q, /23\.7015,90\.383,23\.7225,90\.416/);
  assert.match(q, /out geom/);
});

test('parses buildings, roads, water and places', () => {
  const f = parseOsm(sample);
  assert.equal(f.buildings.length, 3);
  assert.equal(f.roads.length, 2, 'bus_stop is not a rideable road');
  assert.equal(f.water.length, 1, 'relation ring is joined');
  assert.equal(f.rivers.length, 0, 'river line dropped when a river area exists');
  assert.ok(f.places.some((p) => p.name === 'Star Mosque' && p.nameBn === 'তারা মসজিদ'));
  const b1 = f.buildings.find((b) => b.id === 'way/1');
  assert.ok(Math.abs(b1.height - (5 * 3.1 + 0.6)) < 1e-9);
  assert.equal(b1.guessed, false);
  const fort = f.buildings.find((b) => b.name === 'Lalbagh Fort');
  assert.deepEqual(fort.color, [0.72, 0.38, 0.30]);
  for (const b of f.buildings) for (const [x, z] of b.outer) assert.ok(Number.isFinite(x) && Number.isFinite(z));
});

test('guessed heights stay in a believable range and are stable', () => {
  for (let i = 0; i < 500; i++) {
    const h = buildingHeight({ building: 'yes' }, i).height;
    assert.ok(h >= 6 && h <= 23, `height ${h}`);
    assert.equal(h, buildingHeight({ building: 'yes' }, i).height);
  }
});

test('joins split rings in any direction', () => {
  const rings = joinRings([[[0, 0], [1, 0]], [[1, 1], [1, 0]], [[1, 1], [0, 1], [0, 0]]]);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 5);
});

test('collision and street lookup', () => {
  const f = parseOsm(sample);
  const idx = buildIndexes(f);
  const [cx, cz] = proj.toXZ(lat0 + d / 2, lon0 + d / 2);
  assert.ok(insideBuilding(idx, cx, cz), 'centre of building 1 is blocked');
  const [rx, rz] = proj.toXZ(lat0 - 0.0003, lon0);
  assert.equal(insideBuilding(idx, rx, rz), null);
  assert.equal(roadAt(idx, rx, rz + 1).road.name, 'Armanitola Road');
  const p = nearestRoadPoint(f, rx + 3, rz + 20);
  assert.ok(p.d < 25);
});

test('landing spots use names from the map when present', () => {
  const f = parseOsm(sample);
  const spots = resolveSpots(f);
  assert.equal(spots.find((s) => s.id === 'star').fromMap, true);
  assert.equal(spots.find((s) => s.id === 'lalbagh').fromMap, true);
  assert.equal(spots.find((s) => s.id === 'sadarghat').fromMap, false);
});

test('empty or broken input does not throw', () => {
  const f = parseOsm({});
  assert.equal(f.buildings.length, 0);
  parseOsm({ elements: [{ type: 'way', id: 5, tags: { building: 'yes' } }, { type: 'relation', id: 6, tags: { building: 'yes' } }] });
});
