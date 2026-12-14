// Kill-feed capture. Runs in the admin's own browser: it reads the Call of Duty kill feed
// from a screen share, matches names to the roster, learns weapon icons, and saves kills.
// No AI service is involved; OCR runs locally with Tesseract.
(() => {
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const TESS = LOCAL
  ? { script: '/vendor/tesseract.js/dist/tesseract.min.js', opts: { workerPath: '/vendor/tesseract.js/dist/worker.min.js', corePath: '/vendor/tesseract.js-core', langPath: '/vendor/@tesseract.js-data/eng/4.0.0_best_int' } }
  : { script: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js', opts: {} };
const SCALE = 3, SIG_W = 40, SIG_H = 14, MATCH = 0.18, DEDUPE_MS = 12000;
let MIN_SAT = 0.6, GREEN = false; // pass 1: green friends-list names (even faint) plus the other strong colors; pass 2: everything, looser
// MW kill-feed names use fixed colors (blue, orange-red, yellow) that fade with age; weapon icons are white.
function hue(r, g, b, mx, mn) {
  const d = mx - mn; if (!d) return 0;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60; return h < 0 ? h + 360 : h;
}
// Name colors aren't fixed (team colors, color-blind settings), so each read finds the main strong colors
// inside the box and treats those as text. If the names are white, it falls back to bright, colorless pixels.
function palette(d) {
  const bins = new Array(36).fill(0); let sat = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx < 85 || (mx - mn) / mx < MIN_SAT) continue;
    bins[Math.floor(hue(r, g, b, mx, mn) / 10) % 36]++; sat++;
  }
  if (sat < d.length / 4 * 0.004) return { white: true };
  const top = Math.max(...bins), keep = new Set();
  bins.forEach((n, i) => { if (n >= top * 0.25) { keep.add(i); keep.add((i + 1) % 36); keep.add((i + 35) % 36); } });
  return { keep };
}
function isText(r, g, b, pal) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (GREEN && mx >= 90 && (mx - mn) / mx >= 0.2) { const h = hue(r, g, b, mx, mn); if (h >= 90 && h <= 150) return true; }
  if (pal.white) return mx >= 200 && (mx - mn) / mx < 0.15;
  if (mx < 85 || (mx - mn) / mx < MIN_SAT) return false;
  const h = hue(r, g, b, mx, mn);
  // current MW kill-feed colors (blue, orange-red, yellow), plus whatever strong colors this box shows
  return (h >= 172 && h <= 198) || (h >= 6 && h <= 22) || (h >= 34 && h <= 50) || pal.keep.has(Math.floor(h / 10) % 36);
}
// icons are white; on a light wall they're still brighter than what's behind them, so the cutoff adapts
let ICON_MIN = 165;
const isIcon = (r, g, b) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx >= ICON_MIN && (mx - mn) / mx < 0.38; };

const C = {
  stream: null, track: null, video: null, frame: null, region: null, thr: 170, every: 4,
  running: false, ticker: null, busy: false, ocr: null, ocrLoading: null,
  data: null, nightId: null, loadingData: false, recent: new Map(),
  stats: { reads: 0, lines: 0, saved: 0, review: 0 }, lastText: '', parsed: [], status: '', black: false, drag: null, newReview: 0
};
const G = () => window.CGT;
const $ = id => document.getElementById(id);
const esc = s => G().esc(s);

// ---------- OCR ----------
function loadScript(src) {
  return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => bad(new Error('Could not load the text reader. Check your internet connection.')); document.head.appendChild(s); });
}
async function ocr() {
  if (C.ocr) return C.ocr;
  if (!C.ocrLoading) C.ocrLoading = (async () => {
    setStatus('Loading the text reader (first time takes a few seconds)…');
    if (!window.Tesseract) await loadScript(TESS.script);
    const w = await Tesseract.createWorker('eng', 1, TESS.opts);
    await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    C.ocr = w; setStatus('Text reader ready.');
    return w;
  })();
  try { return await C.ocrLoading; } catch (e) { C.ocrLoading = null; throw e; }
}

// ---------- capture ----------
async function share() {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('This browser can\'t share the screen. Use Chrome or Edge on your PC.');
  stopShare();
  C.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5, displaySurface: 'monitor' }, audio: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include' });
  C.track = C.stream.getVideoTracks()[0];
  C.track.addEventListener('ended', () => { stopShare(); setStatus('Screen sharing stopped.'); G().render(); });
  C.video = document.createElement('video');
  C.video.muted = true; C.video.playsInline = true; C.video.srcObject = C.stream;
  await C.video.play();
  await new Promise(r => setTimeout(r, 500));
  await grab();
}
function stopShare() {
  stop();
  if (C.stream) C.stream.getTracks().forEach(t => t.stop());
  C.stream = C.track = null;
  if (C.video) { C.video.srcObject = null; C.video = null; }
}
async function grab() {
  if (!C.track) return !!C.frame;
  let src = null;
  try { if (window.ImageCapture) src = await new ImageCapture(C.track).grabFrame(); } catch (e) { src = null; }
  if (!src && C.video && C.video.videoWidth) src = C.video;
  if (!src) return false;
  const w = src.width || src.videoWidth, h = src.height || src.videoHeight;
  if (!C.frame) C.frame = document.createElement('canvas');
  if (C.frame.width !== w || C.frame.height !== h) { C.frame.width = w; C.frame.height = h; }
  const x = C.frame.getContext('2d', { willReadFrequently: true });
  x.drawImage(src, 0, 0, w, h);
  if (src.close) src.close();
  const d = x.getImageData(0, 0, w, h).data; let sum = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 997) { sum += d[i] + d[i + 1] + d[i + 2]; n++; }
  C.black = sum / (n * 3) < 3;
  return true;
}
function loadFile(file) {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => { stopShare(); C.frame = document.createElement('canvas'); C.frame.width = img.naturalWidth; C.frame.height = img.naturalHeight; C.frame.getContext('2d').drawImage(img, 0, 0); C.black = false; URL.revokeObjectURL(img.src); ok(); };
    img.onerror = () => bad(new Error('That file isn\'t an image the browser can open. Use a PNG or JPG.'));
    img.src = URL.createObjectURL(file);
  });
}

// ---------- image work ----------
function cropRegion() {
  const r = C.region, f = C.frame;
  const sx = Math.round(r.x * f.width), sy = Math.round(r.y * f.height), sw = Math.max(8, Math.round(r.w * f.width)), sh = Math.max(8, Math.round(r.h * f.height));
  const col = document.createElement('canvas'); col.width = sw * SCALE; col.height = sh * SCALE;
  const cx = col.getContext('2d', { willReadFrequently: true }); cx.imageSmoothingQuality = 'high';
  cx.drawImage(f, sx, sy, sw, sh, 0, 0, col.width, col.height);
  const proc = document.createElement('canvas'); proc.width = col.width; proc.height = col.height;
  const img = cx.getImageData(0, 0, col.width, col.height), d = img.data;
  const pal = palette(d);
  for (let i = 0; i < d.length; i += 4) { const v = isText(d[i], d[i + 1], d[i + 2], pal) ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  proc.getContext('2d').putImageData(img, 0, 0);
  return { col, proc };
}
function signature(col, x0, y0, x1, y1) {
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(col.width, Math.ceil(x1)); y1 = Math.min(col.height, Math.ceil(y1));
  const w = x1 - x0, h = y1 - y0;
  if (w < 6 || h < 6) return null;
  const d = col.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, h).data;
  { const br = []; for (let i = 0; i < d.length; i += 16) br.push(Math.max(d[i], d[i + 1], d[i + 2])); br.sort((p, q) => p - q);
    ICON_MIN = Math.max(165, Math.min(238, br[Math.floor(br.length * 0.25)] + 22)); }
  const v = new Uint8Array(w * h);
  let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, b = isIcon(d[i], d[i + 1], d[i + 2]) ? 255 : 0;
    v[y * w + x] = b;
    if (b) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
  }
  if (bx1 - bx0 < 4 || by1 - by0 < 3) return null;
  {
    const cols = new Array(w).fill(0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (v[y * w + x]) cols[x]++;
    const gapMax = 2 * SCALE; let best = null, run = null, blank = 0; const runs = [];
    for (let x = 0; x <= w; x++) {
      const on = x < w && cols[x] > 0;
      if (on) { if (!run) run = { a: x, b: x, n: 0 }; run.b = x; run.n += cols[x]; blank = 0; }
      else if (run) { blank++; if (blank > gapMax || x === w) { runs.push(run); run = null; blank = 0; } }
    }
    // the weapon is the first real icon after the killer's name; a headshot skull may follow it
    const big = Math.max(0, ...runs.map(r => r.n));
    best = runs.find(r => r.n >= big * 0.2) || null;
    if (best) {
      bx0 = best.a; bx1 = best.b;
      // keep the heaviest solid band of rows, so specks above or below the icon don't stretch it
      const rows = new Array(h).fill(0);
      for (let y = 0; y < h; y++) for (let x = bx0; x <= bx1; x++) if (v[y * w + x]) rows[y]++;
      let rb = null, rr = null, rgap = 0;
      for (let y = 0; y <= h; y++) {
        if (y < h && rows[y] > 1) { if (!rr) rr = { a: y, b: y, n: 0 }; rr.b = y; rr.n += rows[y]; rgap = 0; }
        else if (rr) { rgap++; if (rgap > SCALE || y === h) { if (!rb || rr.n > rb.n) rb = rr; rr = null; rgap = 0; } }
      }
      if (!rb) return null;
      by0 = rb.a; by1 = rb.b;
      // trim thin columns at the ends (edges of neighbouring letters)
      const colN = x => { let n = 0; for (let y = by0; y <= by1; y++) if (v[y * w + x]) n++; return n; };
      while (bx0 < bx1 && colN(bx0) < 2) bx0++;
      while (bx1 > bx0 && colN(bx1) < 2) bx1--;
      if (bx1 - bx0 < 4 || by1 - by0 < 3) return null;
    }
  }
  const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1, out = new Uint8Array(SIG_W * SIG_H);
  let mx = 1;
  for (let gy = 0; gy < SIG_H; gy++) for (let gx = 0; gx < SIG_W; gx++) {
    const ya = by0 + Math.floor(gy * bh / SIG_H), yb = by0 + Math.max(Math.floor((gy + 1) * bh / SIG_H), Math.floor(gy * bh / SIG_H) + 1);
    const xa = bx0 + Math.floor(gx * bw / SIG_W), xb = bx0 + Math.max(Math.floor((gx + 1) * bw / SIG_W), Math.floor(gx * bw / SIG_W) + 1);
    let s = 0, n = 0;
    for (let y = ya; y < yb && y < h; y++) for (let x = xa; x < xb && x < w; x++) { s += v[y * w + x]; n++; }
    out[gy * SIG_W + gx] = n ? s / n : 0; if (out[gy * SIG_W + gx] > mx) mx = out[gy * SIG_W + gx];
  }
  let bin = ''; for (const b of out) bin += String.fromCharCode(b);
  const ic = document.createElement('canvas'); const sc = 32 / bh; ic.width = Math.max(8, Math.round(bw * sc)); ic.height = 32;
  ic.getContext('2d').drawImage(col, x0 + bx0, y0 + by0, bw, bh, 0, 0, ic.width, ic.height);
  return { sig: btoa(bin), icon: ic.toDataURL('image/png') };
}
// shape difference, allowing the icon to sit one cell off in any direction
function sigDist(a, b) {
  const x = atob(a), y = atob(b);
  if (x.length !== y.length || x.length !== SIG_W * SIG_H) return 1;
  let best = 1;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    let s = 0, n = 0;
    for (let r = Math.max(0, dy); r < SIG_H + Math.min(0, dy); r++) for (let c = Math.max(0, dx); c < SIG_W + Math.min(0, dx); c++) {
      s += Math.abs(x.charCodeAt(r * SIG_W + c) - y.charCodeAt((r - dy) * SIG_W + (c - dx))); n++;
    }
    best = Math.min(best, s / (n * 255));
  }
  return best;
}
function matchIcon(sig) {
  let best = null;
  for (const t of C.data?.templates || []) { const dd = sigDist(sig, t.sig); if (!best || dd < best.d) best = { d: dd, weapon: t.weapon }; }
  return best && best.d <= MATCH ? best : null;
}

// ---------- names ----------
const norm = s => String(s).toLowerCase().replace(/^[^\]]{0,10}\]/, '').replace(/\[[^\]]*\]/g, '').replace(/[0o]/g, 'o').replace(/[1il|!]/g, 'i').replace(/5/g, 's').replace(/8/g, 'b').replace(/[^a-z0-9]/g, '');
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let p = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
  return p[n];
}
const sim = (a, b) => (a && b) ? 1 - lev(a, b) / Math.max(a.length, b.length) : 0;
function parseLine(line) {
  const words = (line.words || []).filter(w => w.text && w.text.trim());
  const players = G().S.data.players, cands = [];
  for (const p of players) {
    const target = norm(p.gamertag);
    for (let i = 0; i < words.length; i++) for (let j = i; j < Math.min(words.length, i + 3); j++) {
      if (!norm(words[i].text) || !norm(words[j].text)) continue;
      const t = norm(words.slice(i, j + 1).map(w => w.text).join(''));
      const s = Math.max(sim(t, target), t.length > target.length && t.endsWith(target) ? 0.9 : 0) - (j - i) * 0.001;
      if (s >= 0.7) cands.push({ p: p.id, s, i, j, x0: words[i].bbox.x0, x1: words[j].bbox.x1 });
    }
  }
  let best = null;
  for (const a of cands) for (const b of cands) {
    if (a.p === b.p || a.j >= b.i) continue;
    const score = a.s + b.s;
    if (!best || score > best.score) best = { a, b, score };
  }
  if (!best) {
    // no killer we know: a death on its own (suicide, fall, or a killer name we couldn't read).
    // Only the name furthest right can be the one who died, and nothing readable may follow it.
    const v = cands.filter(c => c.s >= 0.85).sort((a, b) => b.j - a.j || b.s - a.s)[0];
    if (!v || words.slice(v.j + 1).some(w => norm(w.text).length > 2)) return null;
    return { single: true, killer: null, victim: v.p, ks: 1, vs: 1, nx0: v.x0, y0: line.bbox.y0, y1: line.bbox.y1, raw: line.text.trim() };
  }
  // a slightly misread name still counts as sure if no other player comes close
  const sure = c => c.s >= 0.85 || (c.s >= 0.75 && !cands.some(o => o.p !== c.p && o.i <= c.j && o.j >= c.i && o.s > c.s - 0.2));
  return { killer: best.a.p, victim: best.b.p, ks: sure(best.a) ? 1 : best.a.s, vs: sure(best.b) ? 1 : best.b.s, ix0: best.a.x1, ix1: best.b.x0, y0: line.bbox.y0, y1: line.bbox.y1, raw: line.text.trim() };
}

// ---------- read ----------
async function read(send) {
  if (!C.frame) throw new Error('Share your screen or load a screenshot first.');
  if (!C.region) throw new Error('Drag a box around the kill feed first.');
  const w = await ocr();
  const passes = [];
  for (const green of [true, false]) {
    GREEN = green; MIN_SAT = green ? 0.6 : 0.3;
    const { col, proc } = cropRegion();
    if (green) drawProc(proc);
    const { data } = await w.recognize(proc);
    passes.push({ col, data });
  }
  GREEN = false; MIN_SAT = 0.6;
  C.stats.reads++;
  C.lastText = passes.map(p => (p.data.text || '').trim()).filter(Boolean).join('\n');
  const found = [], seen = new Set();
  const lines = [];
  for (const { col, data } of passes) for (const line of data.lines || []) { const k = parseLine(line); if (k) lines.push({ col, k }); }
  lines.sort((a, b) => !!a.k.single - !!b.k.single);
  for (const { col, k } of lines) {
    if (seen.has(k.killer + '-' + k.victim)) continue;
    if (k.single && [...seen].some(x => x.endsWith('-' + k.victim))) continue;
    const pad = (k.y1 - k.y0) * 0.25;
    if (k.single) { const h = k.y1 - k.y0; k.ix0 = Math.max(0, k.nx0 - h * 4.5); k.ix1 = k.nx0; }
    const s = signature(col, k.ix0 + 2, k.y0 - pad, k.ix1 - 2, k.y1 + pad);
    if (k.single && !s) continue; // no icon in front of the name: not a kill-feed line
    seen.add(k.killer + '-' + k.victim);
    C.stats.lines++;
    const m = s ? matchIcon(s.sig) : null;
    // the kill counts as soon as both names are sure; an unknown icon just waits for you to name the weapon
    const sure = k.ks >= 0.85 && k.vs >= 0.85;
    found.push({ y0: k.y0, y1: k.y1, killer: k.killer, victim: k.victim, weapon: m ? m.weapon : null, status: sure ? 'confirmed' : 'review', raw: k.raw, sig: s?.sig || null, icon: m ? null : (s?.icon || null), conf: Math.round(Math.min(k.ks, k.vs, m ? 1 - m.d : 0.5) * 100) / 100 });
  }
  if (found.some(f => f.status === 'review' || f.icon)) {
    const shot = snapshot(found);
    found.forEach(f => { if (f.status === 'review' || f.icon) f.shot = shot(f); });
  }
  C.parsed = found;
  let fresh = found;
  if (send) {
    const now = Date.now();
    for (const [key, t] of C.recent) if (now - t > DEDUPE_MS) C.recent.delete(key);
    fresh = found.filter(f => { const key = f.killer + '-' + f.victim; if (C.recent.has(key)) return false; C.recent.set(key, now); return true; });
    if (fresh.length) {
      await G().rpc('admin_add_kills', { ...G().auth(), p_night: C.nightId, p: fresh });
      C.stats.saved += fresh.length;
      const rv = fresh.filter(f => f.status === 'review').length;
      C.stats.review += rv; C.newReview += rv;
      if (fresh.some(f => f.status === 'confirmed')) { refreshData(true); G().load().catch(() => {}); }
    }
  }
  showResults();
  return fresh;
}

// A small picture of the kill-feed box with the line in question outlined, for the review list.
function snapshot() {
  const r = C.region, f = C.frame;
  const sx = Math.round(r.x * f.width), sy = Math.round(r.y * f.height), sw = Math.max(8, Math.round(r.w * f.width)), sh = Math.max(8, Math.round(r.h * f.height));
  const k = Math.min(1, 640 / sw);
  return line => {
    const cv = document.createElement('canvas'); cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
    const x = cv.getContext('2d'); x.drawImage(f, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    const pad = 3, y0 = line.y0 / SCALE * k - pad, y1 = line.y1 / SCALE * k + pad;
    x.strokeStyle = '#FF7A1A'; x.lineWidth = 3; x.strokeRect(2, Math.max(2, y0), cv.width - 4, Math.min(cv.height - 4, y1 - y0));
    return cv.toDataURL('image/jpeg', 0.7);
  };
}

// ---------- loop ----------
function start() {
  if (C.running) return;
  if (!C.track) throw new Error('Share your screen first. Live reading needs a screen share, not a screenshot.');
  if (!C.region) throw new Error('Drag a box around the kill feed first.');
  C.running = true;
  const src = 'let t;onmessage=e=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(1),e.data)}';
  C.ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  C.ticker.onmessage = tick;
  C.ticker.postMessage(C.every * 1000);
  setStatus('Reading the kill feed every ' + C.every + ' seconds. Leave this tab open; you can play in fullscreen.');
  tick();
}
function stop() {
  C.running = false;
  if (C.ticker) { C.ticker.postMessage(0); C.ticker.terminate(); C.ticker = null; }
}
async function tick() {
  if (!C.running || C.busy) return;
  C.busy = true;
  try {
    await grab();
    if (C.black) setStatus('The capture is coming through black. See the note under "Share screen".');
    else await read(true);
    drawPreview();
  } catch (e) { setStatus('Problem: ' + e.message); }
  finally { C.busy = false; }
}

// ---------- data ----------
async function refreshData(quiet) {
  if (C.loadingData) return;
  C.loadingData = true;
  try {
    C.data = await G().rpc('admin_kills', { ...G().auth(), p_night: C.nightId });
    const cap = C.data.capture || {};
    if (!C.region && cap.region) C.region = cap.region;
    if (cap.thr && !C.thrSet) C.thr = cap.thr;
    if (cap.every && !C.everySet) C.every = cap.every;
  } catch (e) { setStatus('Problem: ' + e.message); }
  finally { C.loadingData = false; }
  if (!quiet || !C.running) G().render();
  else updateCounters();
}

// ---------- drawing ----------
function setStatus(t) { C.status = t; const el = $('cap_status'); if (el) el.textContent = t; }
function updateCounters() {
  const el = $('cap_counts');
  if (el) el.textContent = `${C.stats.reads} reads · ${C.stats.saved} kills saved · ${C.stats.review} sent to review`;
  const nr = $('cap_newreview');
  if (nr) { nr.style.display = C.newReview ? '' : 'none'; nr.textContent = `${C.newReview} new to review. Show them`; }
}
function drawPreview() {
  const cv = $('cap_prev'); if (!cv || !C.frame) return;
  const W = cv.clientWidth || 640, H = Math.round(W * C.frame.height / C.frame.width);
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d'); x.drawImage(C.frame, 0, 0, W, H);
  const r = C.drag || C.region;
  if (r) { x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(0, 0, W, H); x.drawImage(C.frame, r.x * C.frame.width, r.y * C.frame.height, r.w * C.frame.width, r.h * C.frame.height, r.x * W, r.y * H, r.w * W, r.h * H); x.strokeStyle = '#FF7A1A'; x.lineWidth = 2; x.strokeRect(r.x * W, r.y * H, r.w * W, r.h * H); }
}
function drawProc(proc) {
  const cv = $('cap_proc'); if (!cv) return;
  if (!proc) { if (!C.frame || !C.region) return; proc = cropRegion().proc; }
  const W = Math.min(cv.parentElement.clientWidth || 600, proc.width);
  cv.width = W; cv.height = Math.round(W * proc.height / proc.width);
  cv.getContext('2d').drawImage(proc, 0, 0, cv.width, cv.height);
}
function showResults() {
  const t = $('cap_text'); if (t) t.textContent = C.lastText || '(no text read)';
  const p = $('cap_parsed'); if (p) p.innerHTML = C.parsed.length ? C.parsed.map(f => `<li>${f.killer ? esc(G().name(f.killer)) : '<span class="mute">No killer</span>'} <span class="mute">${f.weapon ? esc(wname(f.weapon)) : 'unknown icon'}</span> <span class="or">▸</span> ${esc(G().name(f.victim))} · <span class="${f.status === 'confirmed' ? 'or' : 'mute'}">${f.status === 'confirmed' ? 'counted' : 'needs review'}</span></li>`).join('') : '<li class="mute">No kills matched to roster names in this read.</li>';
  updateCounters();
}
const wname = id => (G().S.admin?.weapons || []).find(w => w.id === id)?.name || 'Unknown weapon';
const okIcon = s => typeof s === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s);
const okShot = s => typeof s === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s);

// ---------- views ----------
function view() {
  const S = G().S;
  const open = S.admin.nights.find(n => n.status === 'open');
  const head = '<div><p class="eyebrow">KILL-FEED CAPTURE</p><h1>Kill-feed capture</h1></div>';
  if (!open) return head + '<div class="empty"><b>Start a night first</b>Kills are saved to the running match night. Start one on the Match night page (use test mode for setup sessions), then come back here.</div>';
  if (C.nightId !== open.id) { C.nightId = open.id; C.data = null; C.recent.clear(); }
  if (!C.data) { refreshData(); return head + '<div class="boot">Loading…</div>'; }
  const players = S.data.players, weapons = (S.admin.weapons || []).filter(w => w.active && w.category !== 'any');
  const review = C.data.kills.filter(k => k.status === 'review' || (k.status === 'confirmed' && !k.weapon && okIcon(k.icon)));
  const done = C.data.kills.filter(k => k.status === 'confirmed').slice(0, 40);
  const kOpts = sel => '<option value="">Pick</option><option value="0" ' + (sel === null ? 'selected' : '') + '>No one (suicide, fall, or not a player)</option>' + players.map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.gamertag)}</option>`).join('');
  const pOpts = sel => '<option value="">Pick</option>' + players.map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.gamertag)}</option>`).join('');
  const wOpts = sel => '<option value="">Unknown / skip weapon</option>' + weapons.map(w => `<option value="${w.id}" ${w.id === sel ? 'selected' : ''}>${esc(w.name)}</option>`).join('');
  return `${head}
  ${open.test ? '<div class="testbar"><b>TEST MODE: NOTHING COUNTS</b>Kills read during a test session are wiped when you end it. Icons you teach the site are kept.<div style="margin-top:10px"><button class="btn light" data-act="exittest" data-v="' + open.id + '">Exit test mode</button></div></div>' : ''}
  <section class="card stack">
    <h3>1. Pick what to read</h3>
    <p class="note">Use Chrome or Edge on the PC you play on. Click Share screen and pick your <strong>entire screen</strong> (not a window), then start the game as normal. Keep this tab open; it keeps reading while you play in fullscreen.</p>
    <div class="btns"><button class="btn pri" data-act="cap-share">${C.track ? 'Share a different screen' : 'Share screen'}</button>
      ${C.track ? '<button class="btn ghost" data-act="cap-unshare">Stop sharing</button>' : ''}
      <label class="btn ghost" style="cursor:pointer">Test with a screenshot<input type="file" id="cap_file" accept="image/*" hidden></label></div>
    ${C.black ? '<p class="err">The capture is coming through black. Windows is blocking capture of the game in fullscreen. Fixes, easiest first: in the game\'s .exe Properties → Compatibility, make sure "Disable fullscreen optimizations" is NOT ticked; turn off HDR while capturing; or use the game\'s borderless option.</p>' : ''}
  </section>
  <section class="card stack">
    <h3>2. Box the kill feed</h3>
    <p class="note">${C.frame ? 'Drag a box around where kill-feed lines show up on screen. Leave a little room for the longest names, and box only the kill feed.' : 'Share your screen or load a screenshot to see it here.'}</p>
    <canvas id="cap_prev" style="width:100%;border-radius:8px;background:#000;cursor:crosshair;${C.frame ? '' : 'display:none'}"></canvas>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr));align-items:end">
      <label class="f">Read every (seconds)<select id="cap_every">${[2, 3, 4, 5, 6].map(s => `<option ${s === C.every ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <div class="btns"><button class="btn light" data-act="cap-save">Save box & settings</button><button class="btn ghost" data-act="cap-test">Test read</button></div>
    </div>
    <div class="stack" style="gap:6px"><span class="label">Kills it found</span><ul id="cap_parsed" style="margin:0;padding-left:18px"></ul></div>
    <details><summary class="mute small" style="cursor:pointer">Show what the reader sees (only needed for troubleshooting)</summary><canvas id="cap_proc" style="width:100%;max-height:220px;object-fit:contain;background:#fff;border-radius:6px;margin-top:8px"></canvas><pre id="cap_text" class="mono small" style="white-space:pre-wrap;color:var(--soft)">${esc(C.lastText || '—')}</pre></details>
  </section>
  <section class="card stack">
    <h3>3. Run it</h3>
    <div class="btns">${C.running ? '<button class="btn danger" data-act="cap-stop">Stop reading</button>' : '<button class="btn pri" data-act="cap-start">Start reading</button>'}</div>
    <p class="mono small" id="cap_counts"></p>
    <p class="note" id="cap_status">${esc(C.status)}</p>
    <p class="note">Kills where both names are read clearly count right away. If it doesn't know the weapon icon yet, it asks you below. Kills it isn't sure about wait in the review list. The same kill seen in back-to-back reads is only saved once. Nothing is stored for kills it reads clearly. For anything in review it keeps a small picture of the kill-feed box, with the line outlined, until you review it.</p>
  </section>
  <section class="sec">
    <div class="sechead"><div><h3>Review (${review.length})</h3><p>Kills it wasn't sure about, plus kills that already count but have a weapon icon it hasn't learned yet. Fix names if needed, pick the weapon, and save. Leave "Remember this icon" on and it recognizes that icon by itself next time. Every gun goes under Any gun; equipment and launchers get their own entry.</p></div>
      <div class="btns"><button class="btn ghost" id="cap_newreview" data-act="cap-refresh" style="${C.newReview ? '' : 'display:none'}">${C.newReview} new to review. Show them</button><button class="btn ghost" data-act="cap-refresh">Refresh</button></div></div>
    ${review.length ? review.map(k => `<div class="bounty" style="align-items:flex-end">
      ${okShot(k.shot) ? `<img src="${k.shot}" alt="The kill feed when this kill was read; the line in question is outlined in orange" style="flex-basis:100%;max-width:640px;width:100%;border-radius:6px">` : ''}
      <div class="stack" style="gap:4px;min-width:120px">${okIcon(k.icon) ? `<img src="${k.icon}" alt="Weapon icon from the kill feed" style="height:32px;image-rendering:pixelated;background:#000;padding:4px;border-radius:4px;align-self:flex-start">` : '<span class="dim small">No icon</span>'}</div>
      <label class="f" style="flex:1 1 140px">Got the kill<select id="rk_k_${k.id}">${kOpts(k.killer)}</select></label>
      <label class="f" style="flex:1 1 140px">Died<select id="rk_v_${k.id}">${pOpts(k.victim)}</select></label>
      <label class="f" style="flex:1 1 170px">Weapon<select id="rk_w_${k.id}">${wOpts(k.weapon)}</select></label>
      <label style="display:flex;gap:8px;align-items:center;font-size:13px;color:var(--mute)"><input type="checkbox" id="rk_l_${k.id}" ${k.sig && !k.weapon ? 'checked' : ''} ${k.sig ? '' : 'disabled'}>Remember this icon</label>
      <div class="btns"><button class="btn light" data-act="cap-ok" data-v="${k.id}">${k.status === 'confirmed' ? 'Save weapon' : 'Confirm'}</button><button class="btn danger" data-act="cap-no" data-v="${k.id}">Not a kill</button></div></div>`).join('') : '<p class="note">Nothing waiting.</p>'}
  </section>
  <section class="sec"><h3>Counted tonight (${C.data.kills.filter(k => k.status === 'confirmed').length})</h3>
    ${done.length ? `<div class="scroll"><table class="t" style="min-width:560px"><thead><tr><th>Got the kill</th><th>Weapon</th><th>Died</th><th class="r"></th></tr></thead><tbody>${done.map(k => `<tr><th>${k.killer ? esc(G().name(k.killer)) : '<span class="mute">No killer</span>'}</th><td class="mute">${k.weapon ? esc(wname(k.weapon)) : '—'}</td><td>${esc(G().name(k.victim))}</td><td class="r"><button class="btn danger" style="min-height:36px" data-act="cap-no" data-v="${k.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="note">No kills counted yet tonight.</p>'}
  </section>
  <section class="card" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px">
    <span class="mute small">Icons the site has learned: <strong style="color:var(--ink)">${C.data.templates.length}</strong></span>
    ${C.data.templates.length ? '<button class="btn danger" data-act="cap-forget">Forget all learned icons</button>' : ''}
  </section>`;
}
function after() {
  drawPreview(); drawProc(); showResults();
  const cv = $('cap_prev');
  if (cv && !cv.dataset.bound) {
    cv.dataset.bound = 1;
    const pt = e => { const b = cv.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) }; };
    let st = null;
    cv.addEventListener('pointerdown', e => { st = pt(e); cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => { if (!st) return; const p = pt(e); C.drag = { x: Math.min(st.x, p.x), y: Math.min(st.y, p.y), w: Math.abs(p.x - st.x), h: Math.abs(p.y - st.y) }; drawPreview(); });
    cv.addEventListener('pointerup', () => { if (C.drag && C.drag.w > 0.01 && C.drag.h > 0.01) { C.region = C.drag; setStatus('Box set. Click "Save box & settings" to keep it.'); } C.drag = null; st = null; drawPreview(); drawProc(); });
  }
  const th = $('cap_thr');
  if (th && !th.dataset.bound) { th.dataset.bound = 1; th.addEventListener('input', () => { C.thr = +th.value; C.thrSet = true; $('cap_thr_v').textContent = C.thr; drawProc(); }); }
  const ev = $('cap_every');
  if (ev && !ev.dataset.bound) { ev.dataset.bound = 1; ev.addEventListener('change', () => { C.every = +ev.value; C.everySet = true; if (C.running && C.ticker) C.ticker.postMessage(C.every * 1000); }); }
  const fi = $('cap_file');
  if (fi && !fi.dataset.bound) { fi.dataset.bound = 1; fi.addEventListener('change', async () => { if (!fi.files[0]) return; try { await loadFile(fi.files[0]); setStatus('Screenshot loaded. Drag a box around the kill feed, then click Test read.'); G().render(); } catch (e) { G().toast(e.message, true); } }); }
}

// ---------- Kill feed icons tab ----------
const I = { data: null, loading: false };
function sigImg(sig) {
  const b = atob(sig), cv = document.createElement('canvas'); cv.width = SIG_W; cv.height = SIG_H;
  const x = cv.getContext('2d'), im = x.createImageData(SIG_W, SIG_H);
  for (let i = 0; i < b.length && i < SIG_W * SIG_H; i++) { const v = b.charCodeAt(i); im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  x.putImageData(im, 0, 0); return cv.toDataURL('image/png');
}
async function loadIcons() {
  if (I.loading) return; I.loading = true;
  try { I.data = (await G().rpc('admin_kills', { ...G().auth(), p_night: 0 })).templates; }
  catch (e) { G().toast(e.message, true); I.data = []; }
  finally { I.loading = false; }
  G().render();
}
const TYPES = [['gun', 'Any gun'], ['equipment', 'Equipment'], ['launcher', 'Launcher'], ['melee', 'Melee']];
function iconsView() {
  const S = G().S;
  const head = '<div><p class="eyebrow">KILL FEED ICONS</p><h1>Kill feed icons</h1></div>';
  if (!I.data) { loadIcons(); return head + '<div class="boot">Loading…</div>'; }
  const ws = (S.admin.weapons || []).filter(w => w.active && w.category !== 'any');
  const tname = c => (TYPES.find(t => t[0] === c) || [0, c])[1];
  const by = {}; for (const t of I.data) (by[t.weapon] ||= []).push(t);
  const move = t => `<select data-cap-move="${t.id}" aria-label="Move this icon to another weapon" style="width:auto;min-height:32px;font-size:13px;padding:0 6px">${ws.map(w => `<option value="${w.id}" ${w.id === t.weapon ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>`;
  return `${head}
  <p class="note" style="max-width:760px">Everything the kill feed can show. When you review a kill on the capture page and pick one of these, the site remembers that icon and recognizes it by itself next time. You can also teach it ahead of time: take a screenshot cropped tight around one icon (Windows key + Shift + S) and use Upload icon picture on that weapon. If something you use isn't here, add it below.</p>
  <form class="card" data-form="cap-addweapon" style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end">
    <label class="f" style="flex:2 1 220px">Weapon or equipment name<input id="ci_name" placeholder="e.g. Stun grenade" autocomplete="off"></label>
    <label class="f" style="flex:1 1 150px">Type<select id="ci_type">${TYPES.map(([v, l]) => `<option value="${v}" ${v === 'equipment' ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f" style="flex:1 1 150px">Bounty price in Dog Tags (optional)<input id="ci_pay" inputmode="numeric" placeholder="Leave blank"></label>
    <button class="btn pri">Add</button>
    <p class="note" style="flex-basis:100%">Every gun can share "Any gun", since guns count the same. Give equipment, launchers and melee their own entry. Leave the price blank to keep it off the bounty list; it only becomes a bounty option once it has a Dog Tags price (set it on Bounty claims & payouts).</p>
  </form>
  <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">
  ${ws.map(w => { const ts = by[w.id] || []; return `<div class="card stack" style="gap:10px;padding:16px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><h3 style="font-size:18px">${esc(w.name)}</h3><span class="mute small">${tname(w.category)}</span></div>
    <span class="small" style="color:${w.payout > 0 ? 'var(--or3)' : 'var(--dim)'}">${w.payout > 0 ? 'Bounty option · ' + w.payout + ' Dog Tags' : 'Not a bounty option (no price)'}</span>
    ${ts.length ? `<details data-iconsw="${w.id}" ${I.open && I.open.has(w.id) ? 'open' : ''}><summary class="mute small" style="cursor:pointer">${ts.length} learned icon${ts.length === 1 ? '' : 's'}</summary><div class="stack" style="gap:8px;margin-top:8px">${ts.map(t => `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><img src="${sigImg(t.sig)}" alt="Learned icon" style="width:80px;height:28px;image-rendering:pixelated;background:#000;border-radius:4px">${move(t)}<button class="btn danger" style="min-height:32px;padding:0 10px" data-act="cap-forget1" data-v="${t.id}" aria-label="Forget this icon">Forget</button></div>`).join('')}</div></details>` : '<span class="mute small">No icons learned yet</span>'}
    <div style="margin-top:auto;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px"><label class="btn sub" style="cursor:pointer;min-height:36px">Upload icon picture<input type="file" accept="image/*" multiple hidden data-cap-iconup="${w.id}"></label><button class="linkbtn small" style="padding:0" data-act="delweapon" data-v="${w.id}">Remove from list</button></div>
  </div>`; }).join('')}
  </div>`;
}
// keep a weapon's icon list open across re-renders
document.addEventListener('toggle', e => {
  const d = e.target; if (!d.dataset || !d.dataset.iconsw) return;
  I.open = I.open || new Set(); const id = +d.dataset.iconsw; d.open ? I.open.add(id) : I.open.delete(id);
}, true);
// Learn an icon from an uploaded picture cropped around it
function iconFromFile(file) {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(img.src);
      const cv = document.createElement('canvas'); cv.width = img.naturalWidth * SCALE; cv.height = img.naturalHeight * SCALE;
      const x = cv.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, cv.width, cv.height);
      const s = signature(cv, 0, 0, cv.width, cv.height);
      s ? ok(s.sig) : bad(new Error('Couldn\'t find a white icon in ' + file.name + '. Crop closer around the icon.'));
    };
    img.onerror = () => bad(new Error(file.name + ' isn\'t a picture the browser can open. Use PNG or JPG.'));
    img.src = URL.createObjectURL(file);
  });
}
document.addEventListener('change', async e => {
  const up = e.target.closest('[data-cap-iconup]'); if (!up) return;
  const weapon = +up.dataset.capIconup; let added = 0;
  for (const f of up.files) {
    try { const sig = await iconFromFile(f); await G().rpc('admin_capture_misc', { ...G().auth(), p: { add_template: { sig, weapon } } }); added++; }
    catch (err) { G().toast(err.message, true); }
  }
  if (added) { G().toast(added + ' icon' + (added === 1 ? '' : 's') + ' learned'); C.data = null; await loadIcons(); }
});
document.addEventListener('change', async e => {
  const sel = e.target.closest('[data-cap-move]'); if (!sel) return;
  try { await G().rpc('admin_capture_misc', { ...G().auth(), p: { retag_template: { id: +sel.dataset.capMove, weapon: +sel.value } } }); G().toast('Icon moved'); await loadIcons(); }
  catch (err) { G().toast(err.message, true); }
});
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-form="cap-addweapon"]'); if (!f) return;
  e.preventDefault();
  const name = $('ci_name').value.trim();
  if (!name) { G().toast('Enter a name.', true); return; }
  try {
    await G().rpc('admin_save_weapon', { ...G().auth(), p: { name, category: $('ci_type').value, payout: parseInt($('ci_pay').value, 10) > 0 ? parseInt($('ci_pay').value, 10) : null } });
    await G().load(); G().toast(name + ' added'); G().render();
  } catch (err) { G().toast(err.message, true); }
});

// ---------- bounty hints (shown on the Bounty claims page) ----------
function bountyHints() {
  const S = G().S;
  const open = S.admin?.nights.find(n => n.status === 'open');
  if (!open) return '';
  if (C.nightId !== open.id || !C.data) { if (!C.loadingData) { C.nightId = open.id; refreshData(); } return ''; }
  const ws = S.data.weapons, all = S.admin.weapons || [];
  const posterCan = S.data.settings?.poster_can_claim === true;
  const hits = [];
  for (const b of S.data.bounties.filter(x => x.status === 'open')) {
    const bw = ws.find(w => w.name === b.weapon);
    for (const k of C.data.kills.filter(x => x.status === 'confirmed' && x.killer && x.victim === b.target && x.killer !== b.target && (posterCan || x.killer !== b.poster))) {
      const kw = all.find(w => w.id === k.weapon);
      const fits = !bw || bw.category === 'any' || (bw.category === 'gun' && kw?.category === 'gun') || (kw && kw.id === bw.id);
      if (fits) { hits.push({ b, k }); break; }
    }
  }
  if (!hits.length) return '';
  return `<section class="sec"><h3>Kill-feed matches</h3><p class="note">Kills read tonight that fit an open bounty. Check it, then pay it out below.</p>
    ${hits.map(({ b, k }) => `<div class="bounty mine-b"><div class="who"><span><strong>${esc(G().name(k.killer))}</strong> killed <strong>${esc(G().name(b.target))}</strong>${k.weapon ? ' with ' + esc(wname(k.weapon)) : ''}</span><span class="mute small">Fits the bounty by ${esc(G().name(b.poster))} (${esc(b.weapon)}) · ${b.payout} Dog Tags</span></div>
      <button class="btn light" data-act="cap-pick" data-v="${b.id}:${k.killer}">Select ${esc(G().name(k.killer))} below</button></div>`).join('')}</section>`;
}

// ---------- events ----------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act^="cap-"]'); if (!el) return;
  const a = el.dataset.act, v = el.dataset.v || '';
  const g = window.CGT;
  try {
    if (a === 'cap-share') { await share(); setStatus(C.black ? 'Sharing, but the picture is black.' : 'Sharing your screen. Drag a box around the kill feed.'); g.render(); }
    else if (a === 'cap-unshare') { stopShare(); g.render(); }
    else if (a === 'cap-save') { if (!C.region) throw new Error('Drag a box around the kill feed first.'); await g.rpc('admin_capture_misc', { ...g.auth(), p: { capture: { region: C.region, thr: C.thr, every: C.every } } }); g.toast('Saved'); }
    else if (a === 'cap-test') { el.disabled = true; if (C.track) await grab(); drawPreview(); await read(false); setStatus('Test read done. Nothing was saved.'); }
    else if (a === 'cap-start') { start(); g.render(); }
    else if (a === 'cap-stop') { stop(); setStatus('Stopped.'); g.render(); }
    else if (a === 'cap-refresh') { C.newReview = 0; await refreshData(); }
    else if (a === 'cap-ok') {
      const id = +v, gv = p => { const x = document.getElementById(p + id)?.value; return x ? +x : null; };
      await g.rpc('admin_review_kill', { ...g.auth(), p_kill: id, p: { status: 'confirmed', killer: gv('rk_k_'), victim: gv('rk_v_'), weapon: gv('rk_w_'), learn: !!document.getElementById('rk_l_' + id)?.checked } });
      await g.load(); C.newReview = 0; I.data = null; await refreshData(); g.toast('Kill counted');
    }
    else if (a === 'cap-no') { await g.rpc('admin_review_kill', { ...g.auth(), p_kill: +v, p: { status: 'rejected' } }); await g.load(); await refreshData(); g.toast('Removed'); }
    else if (a === 'cap-forget') { if (confirm('Forget every weapon icon the site has learned? It will ask you about each icon again.')) { await g.rpc('admin_capture_misc', { ...g.auth(), p: { forget_all: true } }); I.data = null; await refreshData(); } }
    else if (a === 'cap-forget1') { if (confirm('Forget this icon? The site will ask about it again next time it shows up.')) { await g.rpc('admin_capture_misc', { ...g.auth(), p: { forget_template: +v } }); C.data = null; await loadIcons(); } }
    else if (a === 'cap-pick') { const [b, k] = v.split(':'); const s = document.getElementById('k_' + b); if (s) { s.value = k; s.scrollIntoView({ block: 'center' }); s.focus(); } }
  } catch (err) { g.toast(err.message, true); setStatus('Problem: ' + err.message); }
  finally { if (el.isConnected) el.disabled = false; }
});
addEventListener('beforeunload', e => { if (C.running) { e.preventDefault(); e.returnValue = ''; } });

window.CGT_CAPTURE = { view, after, bountyHints, iconsView, _iconFromFile: iconFromFile, _C: C, _read: read, _parseLine: parseLine, _sigDist: sigDist };
})();
