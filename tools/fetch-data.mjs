// Saves Old Dhaka's map next to the app, so the page opens without downloading it.
// Run on your own computer:  node tools/fetch-data.mjs
import { writeFile, mkdir } from 'node:fs/promises';
import { overpassQuery } from '../src/geo.js';

const servers = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const body = 'data=' + encodeURIComponent(overpassQuery());
for (const url of servers) {
  try {
    console.log('Downloading from', new URL(url).host, '…');
    const res = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (!res.ok) throw new Error('answered ' + res.status);
    const text = await res.text();
    const json = JSON.parse(text);
    if (!Array.isArray(json.elements) || json.elements.length < 100) throw new Error('reply looks empty');
    await mkdir(new URL('../data/', import.meta.url), { recursive: true });
    await writeFile(new URL('../data/old-dhaka.json', import.meta.url), text);
    console.log(`Saved data/old-dhaka.json: ${json.elements.length} map items, ${(text.length / 1e6).toFixed(1)} MB`);
    process.exit(0);
  } catch (e) {
    console.log('  failed:', e.message);
  }
}
console.log('All map servers failed. Check the internet connection and try again.');
process.exit(1);
