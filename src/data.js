// Gets Old Dhaka's map: a saved copy next to the app if there is one,
// else this browser's own saved copy, else a fresh download from OpenStreetMap.
import { overpassQuery, AREA } from './geo.js';

const CACHE_KEY = 'old-dhaka-osm-v1';
const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no storage'));
    const req = indexedDB.open('ride-old-dhaka', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('maps');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function cacheGet() {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const r = db.transaction('maps').objectStore('maps').get(CACHE_KEY);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => resolve(null);
    });
  } catch { return null; }
}

async function cachePut(text) {
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction('maps', 'readwrite');
      tx.objectStore('maps').put({ text, savedAt: Date.now() }, CACHE_KEY);
      tx.oncomplete = resolve; tx.onerror = resolve;
    });
  } catch { /* storage full or blocked: fine, it just downloads again next time */ }
}

export async function clearCache() {
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction('maps', 'readwrite');
      tx.objectStore('maps').delete(CACHE_KEY);
      tx.oncomplete = resolve; tx.onerror = resolve;
    });
  } catch { /* nothing saved */ }
}

async function readWithProgress(res, onProgress) {
  if (!res.body || !res.body.getReader) return res.text();
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(dec.decode(value, { stream: true }));
    got += value.length;
    onProgress(got);
  }
  chunks.push(dec.decode());
  return chunks.join('');
}

function looksValid(text) {
  return typeof text === 'string' && text.length > 1000 && text.trimStart().startsWith('{') && text.includes('"elements"');
}

export async function loadOsm(onStatus = () => {}) {
  // 1. A copy saved next to the app (made with tools/fetch-data.mjs).
  try {
    onStatus('Looking for a saved map…');
    const res = await fetch('data/old-dhaka.json', { cache: 'no-cache' });
    if (res.ok) {
      const text = await readWithProgress(res, (n) => onStatus(`Opening the saved map… ${(n / 1e6).toFixed(1)} MB`));
      if (looksValid(text)) return { json: JSON.parse(text), source: 'saved file' };
    }
  } catch { /* opened from disk or no file: carry on */ }

  // 2. This browser's copy from an earlier visit.
  const cached = await cacheGet();
  if (cached && looksValid(cached.text)) {
    onStatus('Opening the map from your last visit…');
    return { json: JSON.parse(cached.text), source: 'this browser', savedAt: cached.savedAt };
  }

  // 3. Fresh from OpenStreetMap.
  const body = 'data=' + encodeURIComponent(overpassQuery(AREA));
  let lastErr = null;
  for (const url of SERVERS) {
    try {
      onStatus('Downloading the real map of Old Dhaka from OpenStreetMap…');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 150000);
      const res = await fetch(url, {
        method: 'POST', body, signal: ctrl.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      if (!res.ok) { clearTimeout(timer); throw new Error(`map server answered ${res.status}`); }
      const text = await readWithProgress(res, (n) => onStatus(`Downloading the real map of Old Dhaka… ${(n / 1e6).toFixed(1)} MB`));
      clearTimeout(timer);
      if (!looksValid(text)) throw new Error('map server sent an unexpected reply');
      cachePut(text);
      return { json: JSON.parse(text), source: 'OpenStreetMap' };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`Couldn't download the map (${lastErr ? lastErr.message : 'no answer'}). Check the internet connection and try again.`);
}
