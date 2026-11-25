// Holding a part's edge near the side of the timeline in Fit view keeps the whole picture in step: the ruler, the page lane, the markers, and the audio lane are drawn again each frame while the view moves,
// at the same edge-scroll speed as the video start marker held at the same place. Outside Fit view the scroll is unchanged.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/timeline-fit-edge-hold.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 8; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save()), files = [1, 2, 3].map(i => wavFile('P' + i + '.wav', { sr: 8000, ch: 1, sec: 200, freq: 200 * i, amp: 0.5, seed: i }));
  const b = await chromium.launch(), errs = [];
  const p = await b.newPage({ viewport: { width: 1300, height: 860 } }); p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0');
  await p.setInputFiles('#pdfIn', { name: 'eight.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length > 2);
  await p.setInputFiles('#audioIn', files.map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 60000 }); await p.waitForTimeout(1000);
  const fit = async () => { await p.evaluate(() => zoomFit()); await p.waitForTimeout(600); };
  const geo = () => p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { l: r.left, t: r.top, lane: TL.waveY + TL.waveH / 2, strip: TL.trackY + TL.trackH / 2, vw: TL.vw, xs: t2x(S.vStart), es: t2x(seamEdges()[0].t), ee: t2x(seamEdges()[5].t) }; });
  const snap = () => p.evaluate(() => { const c = TL.sc, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return Array.from(d); });          // the drawn-once layer: ruler, page lane, audio lane
  const lo = () => p.evaluate(() => ({ lo: TL.drag ? TL.drag.lo : null, hi: TL.drag ? TL.drag.hi : null, pps: S.pxPerSec, fit: S.fitMode }));
  // the picture mid-hold is the same as the one drawn from scratch
  const upToDate = async () => { const a = await snap(); await p.evaluate(() => { TL.staticDirty = true; TL.overlayDirty = true; }); await p.waitForTimeout(250); const f = await snap(); let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - f[i]) + Math.abs(a[i + 1] - f[i + 1]) + Math.abs(a[i + 2] - f[i + 2]) > 36) n++; return n < 150 ? true : n; };          // the layer mid-hold is the layer drawn from scratch (a hair of difference is a marker's spring settling)
  const grabs = { start: g => [g.xs, g.strip], seamS: g => [g.es + 4, g.lane], seamE: g => [g.ee - 4, g.lane] };
  const run = async (name, side) => {
    await fit(); const g = await geo(), [x0, y] = grabs[name](g), dir = side === 'left' ? -1 : 1, x1 = side === 'left' ? Math.max(4, x0 - 28) : Math.min(g.vw - 4, x0 + 28 + (g.vw - x0));
    await p.mouse.move(g.l + x0, g.t + y); await p.mouse.down(); await p.mouse.move(g.l + (side === 'left' ? 12 : g.vw - 12), g.t + y, { steps: 6 }); await p.waitForTimeout(900);
    const l0 = await lo(); await p.waitForTimeout(500); const l1 = await lo(), speed = side === 'left' ? (l0.lo - l1.lo) / 0.5 : (l1.hi - l0.hi) / 0.5;
    await p.mouse.move(g.l + g.vw / 2, g.t + y, { steps: 8 }); await p.waitForTimeout(700);          // the pointer leaves the edge zone: the view stops, still held
    const fresh = await upToDate();
    await p.mouse.up(); await p.waitForTimeout(1300); await p.evaluate(() => undo()); await p.waitForTimeout(1500);
    return { fresh, speed, fit: l1.fit };
  };
  const r = {};
  for (const [name, side] of [['start', 'left'], ['seamS', 'left'], ['seamE', 'right'], ['seamS', 'right']]) { r[name + side] = await run(name, side); }
  ok('a held video start marker keeps the picture in step in Fit view (control)', r.startleft.fresh === true && r.startleft.fit, String(r.startleft.fresh));
  ok('a held start edge near the left keeps the ruler, pages, and audio in step in Fit view', r.seamSleft.fresh === true && r.seamSleft.fit, String(r.seamSleft.fresh));
  ok('a held end edge near the right keeps the picture in step in Fit view', r.seamEright.fresh === true, String(r.seamEright.fresh));
  ok('a held start edge near the right keeps the picture in step in Fit view', r.seamSright.fresh === true, String(r.seamSright.fresh));
  ok('the space grows at the video start marker\'s edge-scroll speed', r.startleft.speed > 20 && near(r.seamSleft.speed / r.startleft.speed, 1, 0.2), JSON.stringify([r.startleft.speed, r.seamSleft.speed]));
  // outside Fit the held edge scrolls the zoomed view as before: the axis grows to the left, the zoom stays, and the picture stays in step
  await p.evaluate(() => { setZoom(8, 0); TL.scroller.scrollLeft = 0; }); await p.waitForTimeout(500);
  { const g = await geo(), x0 = g.es + 4; await p.mouse.move(g.l + x0, g.t + g.lane); await p.mouse.down(); await p.mouse.move(g.l + 12, g.t + g.lane, { steps: 6 }); await p.waitForTimeout(700);
    const a = await lo(); await p.waitForTimeout(400); const c = await lo(); await p.mouse.move(g.l + g.vw / 2, g.t + g.lane, { steps: 8 }); await p.waitForTimeout(700); const fresh = await upToDate(); await p.mouse.up(); await p.waitForTimeout(800); await p.evaluate(() => undo()); await p.waitForTimeout(1200);
    ok('outside Fit, a held start edge still grows the axis to the left at a steady zoom, and the picture stays in step', c.fit === false && c.lo < a.lo - 1 && near(c.pps, a.pps, 1e-9) && fresh === true, JSON.stringify([a, c, fresh])); }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
