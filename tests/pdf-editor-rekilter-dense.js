// Re-kilter on a dense page: a scan with a wide black border and staff lines tilted 0.8 degrees has more ink than the leveling reads in full, so it thins what it reads (the turn reads every row, the lean every column).
// Thinning the rows put every dot of a level page into a few of the rows' bins and made level look sharpest, so a dense tilted page read as level. The tilt must be found on such a page.
// Run with the app served on port 8123:  NODE_PATH=$HOME/keyframes-tests/node_modules node tests/pdf-editor-rekilter-dense.js
const { chromium } = require('playwright-core');
const ok = (n, c, x) => console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : ''));
(async () => {
  const b = await chromium.launch(), p = await b.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0'); await p.waitForFunction(() => typeof peFit === 'function');
  const r = await p.evaluate(() => {
    // a 760 by 1000 page: staff lines tilted by deg, in a black border of the given width (the border makes the page dense)
    const page = (deg, border) => {
      const w = 760, h = 1000, ink = new Uint8Array(w * h), a = deg * Math.PI / 180, cx = w / 2, cy = h / 2; let n = 0;
      const dot = (x, y) => { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < w && y < h && !ink[y * w + x]) { ink[y * w + x] = 1; n++; } };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < border || y < border || x >= w - border || y >= h - border) dot(x, y);
      for (let s = 0; s < 8; s++) for (let j = 0; j < 5; j++) { const v = 220 + s * 72 + j * 7; for (let x = 200; x < 560; x += 0.5) dot(cx + (x - cx) * Math.cos(a) - (v - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (v - cy) * Math.cos(a)); }
      return { w, h, ink, n };
    };
    // upright strokes (bar lines) leaning by deg, in the same border
    const strokes = (deg, border) => {
      const sc = page(0, border), { w, ink } = sc, t = Math.tan(deg * Math.PI / 180);
      for (let s = 0; s < 14; s++) for (let y = 240; y < 760; y += 0.5) { const x = Math.round(200 + s * 26 + (y - 500) * t), yy = Math.round(y); if (!ink[yy * w + x]) { ink[yy * w + x] = 1; sc.n++; } }
      return sc;
    };
    const lean = sc => { const l = peLean(sc, 0, peInkBox(sc, 0.01)); return { deg: l.deg, n: sc.n }; };
    const fit = sc => { const f = peFit(sc, peInkBox(sc, 0.01)); return { a: f.a, gain: +f.gain.toFixed(3), n: sc.n, step: Math.max(1, Math.floor(Math.sqrt(sc.n / 50000))) }; };
    return { light: fit(page(0.8, 0)), dense: fit(page(0.8, 170)), level: fit(page(0, 170)), leanDense: lean(strokes(1, 170)), leanLevel: lean(strokes(0, 170)) };
  });
  ok('a light tilted page reads its tilt', Math.abs(Math.abs(r.light.a) - 0.8) < 0.15, JSON.stringify(r.light));
  ok('a dense tilted page (thinned reading) reads its tilt', r.dense.step > 1 && Math.abs(Math.abs(r.dense.a) - 0.8) < 0.15, JSON.stringify(r.dense));
  ok('a dense level page reads level', Math.abs(r.level.a) < 0.15, JSON.stringify(r.level));
  ok('a dense page with leaning bar lines reads their lean', Math.abs(Math.abs(r.leanDense.deg) - 1) < 0.15, JSON.stringify(r.leanDense));
  ok('a dense page with upright bar lines reads upright', Math.abs(r.leanLevel.deg) < 0.15, JSON.stringify(r.leanLevel));
  ok('No script errors', !errs.length, errs.join(' | ')); await b.close();
})();
