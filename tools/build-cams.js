#!/usr/bin/env node
/* Build cams.json for 騎士工具箱 from Taiwan open data.
 *
 *   node tools/build-cams.js              download every source, write cams.json
 *   node tools/build-cams.js --offline    reuse the files downloaded last time
 *   node tools/build-cams.js --report     also print every county row that was skipped
 *
 * Output: {src, at, sources:[…], rows:[[lat, lon, limit, dirDeg, type, address]]}
 *   dirDeg = travel heading the device enforces (0 = northbound, 90 = eastbound …), -1 = all directions
 *   type   = f fixed speed camera, s average-speed section (start point), r intersection device
 *
 * The national 警政署 list (data.gov.tw 7320) is kept whole. County lists add only
 * section (s) and intersection (r) devices; a county point within DEDUPE_M of a national
 * point (or of a county point already added) of a compatible direction is dropped.
 * Source list and how to add a county: tools/README.md.
 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'cams.json');
const CACHE = path.join(os.tmpdir(), 'rider-toolkit-cams-cache');
const DEDUPE_M = 30;
const args = new Set(process.argv.slice(2));
const OFFLINE = args.has('--offline'), REPORT = args.has('--report');

/* ---------- sources (data.gov.tw dataset ids) ----------
   pick: 'latest' = the CSV whose description has the highest 「第N次公告」 (高雄市 keeps all four
   announcements of the year in one dataset); a number array = those distribution indexes; default = first CSV.
   type: device type when a row has no 種類/取締項目 text to classify it by. */
const NATIONAL = { ds: '7320', county: '全國' };
const SOURCES = [
  { ds: '135957', county: '臺北市' },                 // 智慧管理科技執法設備資料表
  { ds: '130111', county: '臺北市' },                 // 固定式違規照相設備及區間測速裝置 (區間 + 闖紅燈 rows)
  { ds: '126156', county: '新北市', type: 's' },      // 區間平均速率執法設備設置地點 (start/end coordinates)
  { ds: '178168', county: '桃園市' },                 // 科技執法設備地點
  { ds: '25935', county: '桃園市' },                  // 測速照相設備地點 (闖紅燈 rows)
  { ds: '172725', county: '臺中市', type: 's' },      // 科技執法設備(區間平均速率執法)
  { ds: '170673', county: '臺中市' },                 // 科技執法取締地點
  { ds: '83881', county: '臺中市', pick: [0] },       // 科學儀器執法設備取締地點(固定式) (闖紅燈 rows)
  { ds: '176559', county: '高雄市', type: 's', pick: 'latest' }, // 115年區間平均速率執法設備
  { ds: '176561', county: '高雄市', type: 'r', pick: 'latest' }, // 115年路口科技執法監測系統
  { ds: '176549', county: '高雄市', pick: 'latest' },            // 115年固定式違規照相科技執法設備 (闖紅燈 rows)
  { ds: '176558', county: '高雄市', type: 'r', pick: 'latest' }, // 115年交通局建置科技執法設備
  { ds: '176560', county: '高雄市', type: 'r', pick: 'latest' }, // 115年捷運局輕軌沿線科技執法設備
  { ds: '176555', county: '高雄市', type: 'r', pick: 'latest' }, // 115年不停讓行人科技執法監測系統
  { ds: '177827', county: '高雄市', type: 'r', pick: 'latest' }, // 115年租賃式車不停讓行人科技執法
  { ds: '166874', county: '高雄市', type: 'r' },                 // 租賃式闖紅燈科技執法照相設備 (2026-09 updated)
  { ds: '178159', county: '基隆市', pick: [0, 1, 2] },           // 科技執法 / 區間 / 固定式
  { ds: '178144', county: '新竹市' },                 // 科技執法點位資訊
  { ds: '109336', county: '新竹縣' },                 // 固定式科學儀器執法設備 (路口多功能)
  { ds: '172950', county: '新竹縣', type: 's' },      // 區間平均速率裝置
  { ds: '173211', county: '新竹縣' },                 // 固定測速設置地點 (闖紅燈 rows)
  { ds: '172178', county: '苗栗縣' },                 // 科技執法設備取締地點
  { ds: '178412', county: '苗栗縣', type: 's' },      // 區間平均速率執法設備取締地點
  { ds: '172905', county: '彰化縣' },                 // 固定式科技執法設備設置地點
  { ds: '178161', county: '彰化縣', type: 's' },      // 區間測速設備設置地點
  { ds: '27969', county: '彰化縣' },                  // 固定式取締違規照相及區間測速設備
  { ds: '171261', county: '南投縣', type: 's', pick: 'last' }, // 固定式區間平均速率執法設備 (newest half-year file)
  { ds: '38357', county: '南投縣' },                  // 固定式自動測速照相桿 (闖紅燈 rows)
  { ds: '178357', county: '雲林縣' },                 // 1150817 科技執法設備設置地點一覽表
  { ds: '178358', county: '雲林縣' },                 // 1150817 固定式測速照相設備 (闖紅燈 rows)
  { ds: '52544', county: '嘉義市' },                  // 固定式測速照相及闖紅燈照相設置地點
  { ds: '178140', county: '嘉義縣' },                 // 固定式科技執法設置地點
  { ds: '178143', county: '嘉義縣' },                 // 固定式測速照相設置地點 (闖紅燈 rows)
  { ds: '159972', county: '屏東縣', type: 'r' },      // 科技執法路段及項目
  { ds: '128438', county: '宜蘭縣' },                 // 固定式科學儀器執法設備設置地點一覽表
  { ds: '179389', county: '臺東縣', pick: [1, 2] },   // 科技執法偵測 / 區間平均速率 (自115.12.1更新)
  { ds: '172940', county: '澎湖縣' },                 // 科技執法地點
  { ds: '178120', county: '金門縣', type: 's' },      // 固定式科學儀器執法設備-區間測速
  { ds: '178121', county: '金門縣', type: 'r' },      // 固定式科學儀器執法設備-科技執法
  { ds: '100856', county: '國道', type: 'r' },        // 國道公路警察局闖紅燈照相地點 (交流道匝道)
];

/* ---------- download ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getBuf(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'rider-toolkit-cams-builder' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (i === 2) {
        // some county servers send a certificate chain Node rejects; curl uses the OS store
        try { return execFileSync('curl', ['-sSfL', '-m', '60', '-A', 'rider-toolkit-cams-builder', url], { maxBuffer: 64 << 20 }); }
        catch (e2) { throw new Error(e.message + ' / curl: ' + e2.message.split('\n')[0]); }
      }
      await sleep(1500);
    }
  }
}
async function cached(name, url) {
  const f = path.join(CACHE, name);
  if (OFFLINE && fs.existsSync(f)) return fs.readFileSync(f);
  const b = await getBuf(url);
  fs.writeFileSync(f, b);
  return b;
}
async function meta(ds) {
  const b = await cached(ds + '.meta.json', 'https://data.gov.tw/api/v2/rest/dataset/' + ds);
  const j = JSON.parse(b.toString('utf8'));
  if (!j.success) throw new Error('data.gov.tw has no dataset ' + ds);
  return j.result;
}
function pickDists(m, pick) {
  const all = (m.distribution || []).map((d, i) => ({ ...d, i }));
  const csv = all.filter(d => /CSV/i.test(d.resourceFormat));
  if (Array.isArray(pick)) return pick.map(i => all[i]).filter(Boolean);
  if (pick === 'latest') {
    const n = d => +((d.resourceDescription || '').match(/第\s*(\d+)\s*次/) || [0, 0])[1];
    return [csv.slice().sort((a, b) => n(b) - n(a))[0]].filter(Boolean);
  }
  if (pick === 'last') return csv.slice(-1);
  return csv.slice(0, 1);
}

/* ---------- text / CSV ---------- */
function decode(buf) {
  const u = buf.toString('utf8');
  const t = /�/.test(u) ? new TextDecoder('big5').decode(buf) : u;
  return t.replace(/﻿/g, '').replace(/\r\n?/g, '\n');
}
function parseCSV(s) {
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++ } else q = false } else f += c }
    else if (c === '"') q = true;
    else if (c === ',') { r.push(f); f = '' }
    else if (c === '\n') { r.push(f); rows.push(r); r = []; f = '' }
    else f += c;
  }
  if (f || r.length) { r.push(f); rows.push(r) }
  return rows.filter(r => r.some(c => c.trim()));
}
const clean = s => (s || '').replace(/\s+/g, ' ').replace(/[　]/g, ' ').trim();
const nums = s => ((s || '').match(/(?<![\d.])-?\d+(?:\.\d+)?/g) || []).map(Number);   // 「121.3,23.0-121.2,22.9」: that - is a range, not a sign

/* ---------- coordinates ---------- */
const inLat = v => v > 21.8 && v < 26.5, inLon = v => v > 118 && v < 122.1;
function fixPair(a, b) {             // returns [lat, lon] or null; swaps when the columns are mixed up
  if (inLat(a) && inLon(b)) return [a, b];
  if (inLon(a) && inLat(b)) return [b, a];
  return null;
}
function pairsFrom(text) {           // every lat/lon pair in a free-text cell, in order
  const n = nums(text).filter(v => v > 20), out = [];
  for (let i = 0; i + 1 < n.length; i += 2) { const p = fixPair(n[i], n[i + 1]); if (p) out.push(p) }
  return out;
}
const D2R = Math.PI / 180;
function hav(a, b) {
  const dLat = (b[0] - a[0]) * D2R, dLon = (b[1] - a[1]) * D2R;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * D2R) * Math.cos(b[0] * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(x));
}
function bearing(a, b) {
  const y = Math.sin((b[1] - a[1]) * D2R) * Math.cos(b[0] * D2R);
  const x = Math.cos(a[0] * D2R) * Math.sin(b[0] * D2R) - Math.sin(a[0] * D2R) * Math.cos(b[0] * D2R) * Math.cos((b[1] - a[1]) * D2R);
  return Math.round((Math.atan2(y, x) / D2R + 360) % 360);
}
const adiff = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);

/* ---------- direction text → travel heading ----------
   「A向B」「A往B」= coming from A, so the heading is the opposite of A (for 北向南 that is 南 = 180;
   for a turn like 北往西 it is the approach heading 180, which is what the rider is doing when the
   alert fires). 「往X」「X向」「南下」「北上」= heading X. Two different headings, 雙向, 多向 or a
   place name only (往大溪方向) give -1. */
const CARD = { 北: 0, 東北: 45, 東: 90, 東南: 135, 南: 180, 西南: 225, 西: 270, 西北: 315 };
const C = '(東北|東南|西北|西南|北|南|東|西)';
const BOTH = /雙向|多向|各向|單向|路口|側|南北向|東西向|^南北$|^東西$/;
function dirDeg(text, strictSingle) {
  let t = clean(text).replace(/\s/g, '').replace(/[（]/g, '(').replace(/[）]/g, ')');
  if (!t) return -1;
  if (BOTH.test(t)) return -1;
  const hs = new Set();
  t = t.replace(new RegExp(C + '(?:向|往|至|到|→|->)' + C, 'g'), (m, a) => { hs.add((CARD[a] + 180) % 360); return '|' });
  t = t.replace(new RegExp('往' + C, 'g'), (m, a) => { hs.add(CARD[a]); return '|' });
  t = t.replace(/南下/g, () => { hs.add(180); return '|' }).replace(/北上/g, () => { hs.add(0); return '|' });
  if (!strictSingle) t.replace(new RegExp(C + '(?:向|行|側車道)', 'g'), (m, a) => { hs.add(CARD[a]); return '|' });
  return hs.size === 1 ? [...hs][0] : -1;
}
// direction written into the address, e.g. 「臺61線157.8K至151.6K(南向北)」「(西向)」「(往南)」
function dirFromAddr(addr) {
  const ps = (clean(addr).match(/\(([^()]*)\)/g) || []).map(s => s.slice(1, -1));
  const hs = new Set(ps.map(p => dirDeg(p.replace(/[-－].*$/, ''))).filter(h => h >= 0));
  return hs.size === 1 ? [...hs][0] : -1;
}

/* ---------- speed limit ---------- */
function limitOf(text, itemText) {
  let n = nums(text).filter(v => v >= 10 && v <= 130 && v % 5 === 0);
  if (!n.length) n = nums(((itemText || '').match(/速限\s*\d+/) || [''])[0]);
  if (!n.length) return 0;
  return /大貨車|大車|噸/.test(text || '') ? Math.max(...n) : Math.min(...n);  // trucks get the lower limit; riders the other
}

/* ---------- classify ---------- */
const R_RE = /闖紅燈|紅燈|轉彎|迴轉|左轉|右轉|讓行人|禮讓|行人優先|淨空|越線|雙白|逆向|人行穿越|路口多功能|路口各項|路口科技|路口監測/;
const S_RE = /區間/;
const F_RE = /超速|測速|雷達|雷射|速限/;
// lane / sidewalk / 號誌 offences count as an intersection device only when the place is an intersection
const R2_RE = /號誌|行駛人行道|行穿道|人行道|違左|違右/, CROSS_RE = /路口|與|、|\/|口$|口\(|口（/;
const OTHER_RE = /停車|禁行|禁駛|車種|路肩|行駛|上下客|攬客/;
// items = 取締項目 (what it tickets), kind = 科技執法種類 / 型式. Items decide when they say anything we know,
// so a 「路口多功能執法」 that only tickets 違規停車 is skipped; 臺中市 puts the address in 取締項目, so then kind decides.
function classify(items, kind, addr, srcType) {
  if (S_RE.test(items + kind) || (S_RE.test(addr) && !R_RE.test(items))) return 's';
  const t = R_RE.test(items) || R2_RE.test(items) || F_RE.test(items) || OTHER_RE.test(items) ? items : kind;
  if (R_RE.test(t) || (R2_RE.test(t) && CROSS_RE.test(addr))) return 'r';
  if (F_RE.test(t)) return srcType === 's' ? 's' : 'f';
  if (OTHER_RE.test(t)) return null;                     // parking / banned-vehicle / lane-only devices
  return srcType || null;
}

/* ---------- header mapping ---------- */
const COLS = {
  lat: h => /緯|^lat|latitude/i.test(h) && !/經緯/.test(h) && !/end/i.test(h),
  lon: h => /經\(?E?\)?度|^lon|longitude|座標經/i.test(h) && !/經緯/.test(h) && !/end/i.test(h),
  elat: h => /end\s*lat/i.test(h), elon: h => /end\s*lon/i.test(h),
  pair: h => /^座標$|經緯度|^座標\(/.test(h),
  dir: h => /方向|行向|^direct/i.test(h),
  limit: h => /速限|限速|^limit$|speedlimit/i.test(h),
  items: h => /取締項目|^項目|^ban$|^item$|功能|測照型式|設備型式/i.test(h),
  kind: h => /種類|^型\s*式$/i.test(h),
  road: h => /道路編號/.test(h),
  addr: h => /設置地點|設置位置|^地點$|設置路段|測\s*照\s*地\s*點|^address$|^location$|^position$|地點_範圍|設置地點_路口/i.test(h),
  region: h => /^行政區$|regionname/i.test(h),
};
function findHeader(rows) {
  let best = -1, bi = 0;
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    const r = rows[i].map(clean);
    const s = Object.values(COLS).reduce((n, f) => n + (r.some(f) ? 1 : 0), 0);
    if (s > best) { best = s; bi = i }
  }
  const h = rows[bi].map(clean);
  const idx = {};
  for (const [k, f] of Object.entries(COLS)) idx[k] = h.map((x, i) => f(x) ? i : -1).filter(i => i >= 0);
  // 高雄市 第4次公告 files: 「座標」 header with the longitude in the next, unnamed column
  if (!idx.lat.length && idx.pair.length === 1 && h[idx.pair[0] + 1] === '') { idx.lat = [idx.pair[0]]; idx.lon = [idx.pair[0] + 1]; idx.pair = [] }
  return { at: bi, h, idx };
}

/* ---------- per-row → points ---------- */
function rowsToPoints(text, src) {
  const rows = parseCSV(text), { at, h, idx } = findHeader(rows), out = [], skipped = [];
  const get = (r, k) => idx[k].map(i => clean(r[i])).filter(Boolean);
  for (const r of rows.slice(at + 1)) {
    const addr0 = get(r, 'road').concat(get(r, 'addr')).join(' '), items = get(r, 'items').join(' '), kind = get(r, 'kind').join(' ');
    if (!addr0 && !items) continue;
    if (/^(設置地點|地點|編號|行向編號)$/.test(addr0)) continue;        // repeated header row
    const type = classify(items, kind, addr0, src.type);
    if (!type) { skipped.push({ why: 'not-r/s', addr: addr0, kind: kind + ' ' + items }); continue }
    const limit = limitOf(get(r, 'limit').join(' '), items + ' ' + addr0);
    const dirText = get(r, 'dir').join(' ');
    let dir = dirDeg(dirText);
    if (dir < 0 && !BOTH.test(clean(dirText).replace(/\s/g, ''))) dir = dirFromAddr(addr0);   // an explicit 雙向 wins over the address
    // coordinates
    let pts = [];
    const la = get(r, 'lat').join(' '), lo = get(r, 'lon').join(' ');
    const laN = nums(la), loN = nums(lo);
    if (laN.length && loN.length) {
      const ela = nums(get(r, 'elat').join(' ')), elo = nums(get(r, 'elon').join(' '));
      for (let i = 0; i < Math.min(laN.length, loN.length); i++) {
        const p = fixPair(laN[i], loN[i]); if (!p) continue;
        const e = ela[i] != null && elo[i] != null ? fixPair(ela[i], elo[i]) : null;
        pts.push({ p, dir: e && hav(p, e) > 100 ? bearing(p, e) : dir });   // section with start+end: heading from the geometry
      }
    } else {
      const ps = pairsFrom(get(r, 'pair').join(' ') || la || lo);
      if (ps.length === 2 && type === 's' && hav(ps[0], ps[1]) > 300) {     // 臺東縣: one segment「A-B」, enforced both ways
        pts.push({ p: ps[0], dir: bearing(ps[0], ps[1]) }, { p: ps[1], dir: bearing(ps[1], ps[0]) });
      } else if (ps.length) pts.push({ p: ps[0], dir });
    }
    if (!pts.length) { skipped.push({ why: 'no-coordinates', addr: addr0, kind: kind + ' ' + items }); continue }
    if (type === 'f') { skipped.push({ why: 'speed-only', addr: addr0, kind: kind + ' ' + items, p: pts[0].p }); continue }
    const region = get(r, 'region')[0] || '';
    let addr = addr0.replace(/\s+/g, '').replace(/^1、/, '').replace(/。?2、.*$/, '');   // 「1、A。2、B」 lists: keep A
    if (addr.length > 40) addr = addr.replace(/^(.{12,}?)[-－，。；、]?(北往南|南往北|東往西|西往東|偵測|一、|二、).*$/, '$1');   // long notes → place name only
    if (src.county !== '國道' && region && !addr.includes(region.replace(/[、,].*/, ''))) addr = region.replace(/[、,].*/, '') + addr;
    const cty = src.county.replace(/^台/, '臺');
    if (src.county === '國道') addr = '國道' + (addr.startsWith('國道') ? addr.slice(2) : addr);
    else if (!addr.replace(/^台/, '臺').startsWith(cty)) addr = cty + addr;
    for (const { p, dir: d } of pts) out.push({ lat: p[0], lon: p[1], limit, dir: d, type, addr, ds: src.ds, county: src.county });
  }
  return { out, skipped, header: h };
}

/* ---------- national CSV ---------- */
function nationalPoints(text) {
  const rows = parseCSV(text), h = rows[0].map(clean), I = k => h.indexOf(k), out = [];
  for (const r of rows.slice(1)) {
    if (!/^\d/.test(clean(r[I('Longitude')]))) continue;               // second header row (Chinese names)
    const p = fixPair(+r[I('Latitude')], +r[I('Longitude')]); if (!p) continue;
    const d = clean(r[I('direct')]), a = clean(r[I('CityName')]) + clean(r[I('Address')]);
    const type = /區間/.test(d + a) ? 's' : /闖紅燈/.test(d + a) ? 'r' : 'f';
    let dir = dirDeg(d); if (dir < 0 && !BOTH.test(d.replace(/\s/g, ''))) dir = dirFromAddr(a);
    out.push({ lat: p[0], lon: p[1], limit: limitOf(clean(r[I('limit')])), dir, type, addr: a, ds: '7320', county: clean(r[I('CityName')]) });
  }
  return out;
}

/* ---------- dedupe ---------- */
class Grid {
  constructor() { this.m = new Map() }
  key(lat, lon) { return Math.floor(lat * 2000) + ':' + Math.floor(lon * 2000) }   // ~55 m cells
  add(pt) { const k = this.key(pt.lat, pt.lon); (this.m.get(k) || this.m.set(k, []).get(k)).push(pt) }
  near(pt, m) {
    const a = Math.floor(pt.lat * 2000), b = Math.floor(pt.lon * 2000), res = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const q of this.m.get((a + i) + ':' + (b + j)) || []) if (hav([pt.lat, pt.lon], [q.lat, q.lon]) <= m) res.push(q);
    return res;
  }
}
const sameWay = (a, b) => a < 0 || b < 0 || adiff(a, b) <= 60;

/* ---------- main ---------- */
(async () => {
  fs.mkdirSync(CACHE, { recursive: true });
  const used = [], problems = [];

  const nm = await meta(NATIONAL.ds), nd = pickDists(nm)[0];
  const nat = nationalPoints(decode(await cached('7320_' + nd.i + '.csv', nd.resourceDownloadUrl)));
  used.push({ id: 7320, county: '全國', title: nm.title, org: '內政部警政署', updated: nm.modifiedDate.slice(0, 10), url: 'https://data.gov.tw/dataset/7320', n: nat.length });

  const grid = new Grid(); nat.forEach(p => grid.add(p));
  const added = [], stats = {}, skippedAll = [];
  for (const src of SOURCES) {
    let m;
    try { m = await meta(src.ds) } catch (e) { problems.push(`${src.county} ${src.ds}: ${e.message}`); continue }
    if (m.license !== '1' && !/政府資料開放授權條款/.test(m.license)) { problems.push(`${src.county} ${src.ds}: licence ${m.license}, skipped`); continue }
    const st = stats[src.county] || (stats[src.county] = { s: 0, r: 0, dupNat: 0, dupCounty: 0, skipped: 0, noCoord: 0 });
    let srcAdded = 0;
    for (const d of pickDists(m, src.pick)) {
      let text;
      try { text = decode(await cached(`${src.ds}_${d.i}.csv`, d.resourceDownloadUrl)) }
      catch (e) { problems.push(`${src.county} ${src.ds} #${d.i}: ${e.message}`); continue }
      if (/^\s*</.test(text)) { problems.push(`${src.county} ${src.ds} #${d.i}: got an HTML page, not CSV`); continue }
      const { out, skipped, header } = rowsToPoints(text, src);
      if (!out.length && !skipped.length) problems.push(`${src.county} ${src.ds} #${d.i}: no rows understood (header: ${header.join('|')})`);
      skipped.forEach(s => {
        st.skipped++; if (s.why === 'no-coordinates') st.noCoord++;
        if (s.why === 'speed-only' && !grid.near({ lat: s.p[0], lon: s.p[1] }, 60).some(q => q.ds === '7320')) { st.fNotNat = (st.fNotNat || 0) + 1; s.why = 'speed-only, not in national list' }
        skippedAll.push({ src: src.county + ' ' + src.ds, ...s });
      });
      for (const p of out) {
        if (grid.near(p, DEDUPE_M).some(q => q.ds === '7320' && sameWay(p.dir, q.dir))) { st.dupNat++; continue }
        const twin = grid.near(p, DEDUPE_M).find(q => q.ds !== '7320' && q.type === p.type && sameWay(p.dir, q.dir));
        if (twin) { if (!twin.limit && p.limit) twin.limit = p.limit; st.dupCounty++; continue }
        grid.add(p); added.push(p); st[p.type]++; srcAdded++;
      }
    }
    used.push({ id: +src.ds, county: src.county, title: clean(m.title), updated: m.modifiedDate.slice(0, 10), url: 'https://data.gov.tw/dataset/' + src.ds, n: srcAdded });
  }

  const all = nat.concat(added);
  const r5 = v => Math.round(v * 1e5) / 1e5;
  const counties = [...new Set(used.filter(u => u.id !== 7320 && u.n > 0).map(u => u.county === '國道' ? '國道公路警察局' : u.county))];
  const doc = {
    src: `內政部警政署「測速執法設置點」＋各縣市警察局區間測速與路口科技執法開放資料（${counties.join('、')}），政府資料開放授權條款第1版`,
    at: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }),
    sources: used.map(({ id, county, title, updated, url, n }) => ({ id, county, title, updated, url, n })),
    rows: all.map(p => [r5(p.lat), r5(p.lon), p.limit, p.dir, p.type, p.addr]),
  };
  fs.writeFileSync(OUT, JSON.stringify(doc));

  // ---------- report ----------
  const tc = {}; all.forEach(p => tc[p.type] = (tc[p.type] || 0) + 1);
  console.log(`cams.json: ${all.length} points  f ${tc.f || 0}  s ${tc.s || 0}  r ${tc.r || 0}  (national ${nat.length}, county +${added.length})`);
  console.log('\ncounty            +s    +r   dup-national  dup-county  skipped(no-coords)  speed-only-not-national');
  for (const [c, s] of Object.entries(stats))
    console.log(`${c.padEnd(8, '　')}  ${String(s.s).padStart(5)} ${String(s.r).padStart(5)} ${String(s.dupNat).padStart(13)} ${String(s.dupCounty).padStart(11)}  ${(s.skipped + '(' + s.noCoord + ')').padEnd(18)} ${s.fNotNat || 0}`);
  if (problems.length) console.log('\nproblems:\n  ' + problems.join('\n  '));
  if (REPORT) {
    console.log('\nskipped rows:');
    skippedAll.forEach(s => console.log(`  [${s.why}] ${s.src}: ${s.addr} | ${s.kind}`));
  }
})().catch(e => { console.error(e); process.exit(1) });
