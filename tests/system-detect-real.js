// Systems on real scores: with SCORES_DIR set to a folder of PDFs, finds the systems on the first pages of each, prints what it found, and (with OUT set) saves a picture of each page with its systems outlined.
// Two files in the same folder, outside the project, make it a report: answers.json (the hand count: for each score's file name and 0-based page, each system's selection as fractions of the page, {top, bottom, left, right})
// and baseline.json (the numbers before a fix, same keys, saved with SAVE_BASELINE=1). For each page with a hand count it prints, as numbers only, the systems found against the hand count and the counts of
// clipped tops, clipped bottoms, clipped right edges (the detected edge inside the hand one by more than 0.5 staff space), labels left out (left edge inside by more than 0.5 staff space), and
// headers taken in (top or bottom outside the hand one by more than 2 staff spaces). A detected system is matched to the hand one it overlaps most. It fails when a page is worse than its baseline on any count (a page that finds more of its hand-counted systems than before passes, with its numbers printed).
// A third file, accepted.json (same keys, true), lists pages that are worse in one count and were looked at one by one: they print as ACCEPTED with their numbers and do not fail.
// Without SCORES_DIR it only says it was skipped. Nothing here names any score.
// Run with the app served on port 8123:  SCORES_DIR=/path/to/pdfs OUT=/path/to/pictures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/system-detect-real.js
const { chromium } = require('playwright-core');
const fs = require('fs'), path = require('path');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const KEYS = ['clipTop', 'clipBottom', 'clipRight', 'labelsOut', 'headersIn'];
// one page's numbers: det (detected systems), hand (hand-counted systems), dy and dx (a staff space as a fraction of the page's height and width)
function measure(det, hand, dy, dx) {
  const n = { found: det.length, hand: hand.length, clipTop: 0, clipBottom: 0, clipRight: 0, labelsOut: 0, headersIn: 0 }, area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  for (const s of det) {
    let best = null, ba = 0; for (const h of hand) { const a = area(s, h); if (a > ba) { ba = a; best = h; } }
    if (!best) continue;
    if (s.top > best.top + 0.5 * dy) n.clipTop++;
    if (s.bottom < best.bottom - 0.5 * dy) n.clipBottom++;
    if (s.right < best.right - 0.5 * dx) n.clipRight++;
    if (s.left > best.left + 0.5 * dx) n.labelsOut++;
    if (s.top < best.top - 2 * dy || s.bottom > best.bottom + 2 * dy) n.headersIn++;
  }
  return n;
}
// a page that finds more of its hand-counted systems is better on what matters most: the edges of the systems found only now have nothing before to be compared with
const gap = n => Math.abs(n.found - n.hand), more = (n, b) => gap(n) < gap(b), worse = (n, b) => gap(n) > gap(b) || (!more(n, b) && KEYS.some(k => n[k] > b[k]));
const line = n => n.found + '/' + n.hand + ' sys, top ' + n.clipTop + ', bottom ' + n.clipBottom + ', right ' + n.clipRight + ', labels ' + n.labelsOut + ', headers ' + n.headersIn;
(async () => {
  const dir = process.env.SCORES_DIR; if (!dir) { ok('skipped: SCORES_DIR is not set', true); return; }
  const files = fs.readdirSync(dir).filter(f => /\.pdf$/i.test(f)).sort(), out = process.env.OUT;
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; } };
  const answers = read('answers.json') || {}, base = read('baseline.json') || {}, accepted = read('accepted.json') || {}, save = !!process.env.SAVE_BASELINE, saved = {};
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(120000); const errs = []; p.on('pageerror', e => errs.push(e.message));
  for (const [k, f] of files.entries()) {
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0'); await p.setInputFiles('#pdfIn', path.join(dir, f));
    await p.waitForFunction(() => S.pdf && S.pdf.keep.length, null, { timeout: 120000 }); await p.waitForTimeout(500);
    const n = await p.evaluate(() => S.pdf.keep.length), hand = answers[f] || {}, pages = [...new Set([...Array(Math.min(n, 6)).keys(), ...Object.keys(hand).map(Number).filter(i => i < n)])].sort((a, c) => a - c);
    const res = await p.evaluate(async pages => {
      const o = [];
      for (const i of pages) {
        const t = performance.now(), r = await sysDetectPage(i), ms = Math.round(performance.now() - t), pg = await S.pdf.doc.getPage(i + 1), v = pg.getViewport({ scale: 1 }), stv = r.stv || [];
        // a staff space as a fraction of the page: a staff's height is four of them
        const sp = stv.length ? stv.map(q => (q.bot - q.top) / 4).sort((a, c) => a - c)[stv.length >> 1] : 0.01;
        o.push({ i, ms, n: r.systems.length, staves: r.staves, tilt: r.tilt, sys: r.systems.map(s => ({ top: s.top, bottom: s.bottom, left: s.left, right: s.right })), dy: sp, dx: sp * v.height / v.width });
      }
      return o;
    }, pages);
    ok('score ' + (k + 1) + ' (' + n + ' pages)', res.every(r => r.ms < 8000), res.map(r => 'p' + (r.i + 1) + ' ' + r.n + 's/' + r.staves + 'st/' + r.tilt + 'deg/' + r.ms + 'ms').join('  '));
    for (const r of res) {
      if (!hand[r.i]) continue;
      const m = measure(r.sys, hand[r.i], r.dy, r.dx); (saved[f] = saved[f] || {})[r.i] = m;
      const bl = (base[f] || {})[r.i];
      if (save) ok('score ' + (k + 1) + ' p' + (r.i + 1) + ' saved as the baseline', true, line(m));
      else if (!bl) ok('score ' + (k + 1) + ' p' + (r.i + 1) + ': no baseline yet', true, line(m));
      else if (worse(m, bl) && (accepted[f] || {})[r.i]) ok('score ' + (k + 1) + ' p' + (r.i + 1) + ': ACCEPTED, worse in one count', true, line(m) + '  (before: ' + line(bl) + ')');
      else if (more(m, bl)) ok('score ' + (k + 1) + ' p' + (r.i + 1) + ': more systems found than before', true, line(m) + '  (before: ' + line(bl) + ')');
      else ok('score ' + (k + 1) + ' p' + (r.i + 1) + ': no worse than before', !worse(m, bl), line(m) + '  (before: ' + line(bl) + ')');
    }
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      for (const i of pages) {
        const url = await p.evaluate(async i => {
          const r = SYS.byPage.get(i), pg = await S.pdf.doc.getPage(i + 1), v = pg.getViewport({ scale: 1 }), w = 700, h = Math.round(w * v.height / v.width), cv = await renderPdfPage(S.pdf.doc, i, w, h, 0, null, null), c = cv.getContext('2d');
          c.lineWidth = 2; r.systems.forEach((s, k) => { c.strokeStyle = k % 2 ? '#d22' : '#27c'; c.strokeRect(s.left * w, s.top * h, (s.right - s.left) * w, (s.bottom - s.top) * h); });
          c.lineWidth = 1; c.font = '11px sans-serif'; for (let q = 1; q < 20; q++) { const f = q / 20, big = q % 2 === 0; c.strokeStyle = big ? 'rgba(0,150,0,0.45)' : 'rgba(0,150,0,0.18)'; c.beginPath(); c.moveTo(f * w, 0); c.lineTo(f * w, h); c.moveTo(0, f * h); c.lineTo(w, f * h); c.stroke(); if (big) { c.fillStyle = '#060'; c.fillText(f.toFixed(1), f * w + 2, 10); c.fillText(f.toFixed(1), 2, f * h - 2); } }          // a ruler for the hand count: a line every 0.05 of the page, labeled every 0.1
          return cv.toDataURL('image/png');
        }, i);
        fs.writeFileSync(path.join(out, 'score-' + (k + 1) + '-p' + (i + 1) + '.png'), Buffer.from(url.split(',')[1], 'base64'));
      }
    }
  }
  if (save) { fs.writeFileSync(path.join(dir, 'baseline.json'), JSON.stringify(saved, null, 1)); ok('baseline.json written', true); }
  ok('no page errors', errs.length === 0, errs.join('; '));
  await b.close();
})();
