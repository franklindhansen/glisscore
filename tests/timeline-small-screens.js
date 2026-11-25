// The timeline on small screens, and two wording fixes. At every width from 1300px down to 300px the timeline header is one row with the zoom slider while that fits, then the zoom is only a pill (minus, plus, Fit), then Undo, Redo, and History turn to icons (each
// change only when the row would otherwise wrap, which the check proves by forcing the wider form back), and below that the header is rows, with no slider. A short audio lane draws each part's label alone and, with no room for that, nothing; the × shows only beside a drawn label.
// A finger grabs an edge from further in than a mouse does; the edge tag never covers a part's label while pointing or dragging; a phone opens in Fit with the whole piece in view; a pinch stops where the buttons stop; the add toast has no file extension; a video marker drag leaves no toast.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/timeline-small-screens.js
const { chromium } = require('playwright-core'), fs = require('fs'), os = require('os'), path = require('path');
const { PDFDocument } = require('../vendor/pdf-lib.min.js'), { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
const URL = 'http://localhost:' + (process.env.PORT || 8123) + '/index.html';
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 8; i++) doc.addPage([612, 792]);
  const pdf = path.join(os.tmpdir(), 'kf-small-screens.pdf'); fs.writeFileSync(pdf, await doc.save());
  const mk = sec => [wavFile('A.wav', { sr: 8000, sec, freq: 440 }), wavFile('B.wav', { sr: 8000, sec, freq: 660 }), wavFile('C.wav', { sr: 8000, sec, freq: 880 })];
  const b = await chromium.launch(); const errs = [];
  // every text the timeline's two canvases paint is kept (with where), so what is drawn can be read
  const spy = () => { const f = CanvasRenderingContext2D.prototype.fillText; window.__ft = []; CanvasRenderingContext2D.prototype.fillText = function (t, x, y, ...r) { try { if (typeof TL !== 'undefined') { const s = this.canvas === TL.sc ? 's' : this.canvas === TL.canvas ? 'o' : ''; if (s) window.__ft.push({ s, t: String(t), x, y, w: this.measureText(String(t)).width }); } } catch (e) {} return f.call(this, t, x, y, ...r); }; };
  const open = async (w, h, o = {}) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: o.dark ? 'dark' : 'light', hasTouch: !!o.touch, isMobile: !!o.mobile }), p = await ctx.newPage(); p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(spy); await p.goto(URL + '?disk=' + (o.disk || 0)); if (o.dark) await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await p.setInputFiles('#pdfIn', pdf); await p.waitForFunction(() => S.pdf && S.spreads.length);
    await p.setInputFiles('#audioIn', (o.files || mk(90)).map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && S.audio.duration > 100 && !document.body.classList.contains('busy'), null, { timeout: 60000 }); await p.waitForTimeout(1200); return p;
  };
  const geo = p => p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { left: r.left, top: r.top, y: TL.waveY + TL.waveH / 2, waveY: TL.waveY, waveH: TL.waveH, parts: audLive().map(({ it, j }) => { const [a, z] = audPartSpan(it); return { j, x0: t2x(a), x1: t2x(z) }; }) }; });
  const draw = async p => { await p.evaluate(() => { window.__ft.length = 0; TL.staticDirty = true; TL.overlayDirty = true; }); await p.waitForTimeout(260); };
  const lane = p => p.evaluate(() => window.__ft.filter(q => q.s === 's' && q.y >= TL.waveY - 1));
  const pointAt = async (p, x, y) => { const g = await geo(p); await p.mouse.move(g.left + x, g.top + y); await p.waitForTimeout(260); return g; };

  // ---------- the header at every width ----------
  {
    const p = await open(1300, 860);
    const look = () => { const bar = document.querySelector('.tl-bar'), vis = e => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none', cs = getComputedStyle(bar), h = bar.getBoundingClientRect().height, flex = cs.display === 'flex';
      const was = ['tl-pill', 'tl-ico'].filter(k => bar.classList.contains(k)), without = ks => { ks.forEach(k => bar.classList.remove(k)); const wraps = bar.getBoundingClientRect().height > 38.5; was.forEach(k => bar.classList.add(k)); return wraps; };
      const zoom = document.querySelector('#zoom'), hw = document.querySelector('.hist-wrap .hw'), r = {};
      r.flex = flex; r.h = Math.round(h); r.slider = vis(zoom); r.words = vis(hw);
      if (flex && !r.slider) r.sliderWraps = without(['tl-pill', 'tl-ico']);          // the wider form put back: would the row wrap?
      if (flex && !r.words) r.wordsWraps = without(['tl-ico']);
      const box = document.querySelector('.tl-bar .zoom').getBoundingClientRect(), inside = id => { const q = document.querySelector(id).getBoundingClientRect(); return q.width > 0 && q.left >= box.left - 0.5 && q.right <= box.right + 0.5; };
      r.pill = ['#zoomOut', '#zoomIn', '#bFit'].every(inside);
      r.names = ['bUndo', 'bRedo', 'bHist', 'zoomOut', 'zoomIn'].every(id => { const e = document.getElementById(id); return e.getAttribute('aria-label') && e.title; });
      return r; };
    const rows = []; for (let w = 1300; w >= 300; w -= 10) { await p.setViewportSize({ width: w, height: 860 }); await p.waitForTimeout(140); rows.push(Object.assign({ w }, await p.evaluate(look))); }
    const first = (k, v) => { const r = rows.find(q => q[k] === v); return r ? r.w : 0; };
    ok('wide: one row with the slider and the words', rows[0].flex && rows[0].h <= 38 && rows[0].slider && rows[0].words, JSON.stringify(rows[0]));
    const two = rows.filter(r => r.slider && (!r.flex || r.h > 38)); ok('the slider shows only while the header is one row', !two.length, two.slice(0, 4).map(r => r.w + 'px').join(' '));
    const wrap = rows.filter(r => r.flex && r.h > 38); ok('a one-row header never wraps', !wrap.length, wrap.slice(0, 4).map(r => r.w + 'px h' + r.h).join(' '));
    const cut = rows.findIndex(r => !r.slider), back = rows.slice(cut).filter(r => r.slider); ok('once the slider is gone it stays gone, and it does go', cut > 0 && !back.length, 'gone at ' + first('slider', false) + 'px');
    const wcut = rows.findIndex(r => !r.words), wback = rows.slice(wcut).filter(r => r.words); ok('once the words are icons they stay icons, and they do turn to icons', wcut > 0 && !wback.length, 'icons at ' + first('words', false) + 'px');
    ok('the words turn to icons only after the slider is gone', rows.every(r => r.words || !r.slider));
    const early = rows.filter(r => r.flex && !r.slider && r.sliderWraps === false); ok('the slider goes only when it would wrap the row (measured)', !early.length && rows.some(r => r.sliderWraps), early.slice(0, 4).map(r => r.w + 'px').join(' '));
    const earlyW = rows.filter(r => r.flex && !r.words && r.wordsWraps === false); ok('the words turn to icons only when they would wrap the row (measured)', !earlyW.length && rows.some(r => r.wordsWraps), earlyW.slice(0, 4).map(r => r.w + 'px').join(' '));
    const rowsMode = rows.filter(r => !r.flex); ok('below the one-row widths the header is rows, with the pill and icons', rowsMode.length > 3 && rowsMode.every(r => !r.slider && !r.words), rowsMode.slice(0, 3).map(r => r.w + 'px').join(' '));
    const nopill = rows.filter(r => !r.slider && !r.pill); ok('without the slider, minus, plus, and Fit sit in one pill', !nopill.length, nopill.slice(0, 4).map(r => r.w + 'px').join(' '));
    ok('every button keeps its tooltip and accessible name in icon form', rows.every(r => r.names));
    await p.context().close();
  }

  // ---------- a short lane: a label alone, or nothing, and the × only beside a label ----------
  for (const [w, what] of [[1300, 'full'], [420, 'label'], [300, 'none']]) {
    const p = await open(w, 860), g0 = await geo(p), mid = g0.parts[1]; await draw(p);
    const t = (await lane(p)).map(q => q.t), parts = t.filter(s => /^\d\. [ABC]$/.test(s)), times = t.filter(s => /–/.test(s));
    if (what === 'full') ok('a tall lane draws each part\'s label and its time range', parts.length >= 3 && times.length >= 3, t.join('|'));
    if (what === 'label') ok('a short lane draws each part\'s label alone ("2. B")', parts.includes('2. B') && parts.length >= 3 && !times.length, t.join('|'));
    if (what === 'none') ok('with no room even for a label, nothing is drawn', !parts.length && !times.length, t.join('|'));
    const g = await pointAt(p, (mid.x0 + mid.x1) / 2, g0.y); await draw(p); await p.mouse.move(g.left + (mid.x0 + mid.x1) / 2 + 1, g.top + g0.y); await p.waitForTimeout(300);
    const x = await p.evaluate(() => { const e = document.querySelector('#partX'), q = e.getBoundingClientRect(); return { shown: !e.hidden, l: q.left }; }), labels = (await lane(p)).filter(q => /^2\. B$/.test(q.t)), lab = labels[labels.length - 1];
    ok('the × shows only beside a drawn label (' + what + ')', x.shown === !!lab && (!x.shown || x.l >= g.left + lab.x + lab.w - 1), JSON.stringify({ x, lab: lab && [lab.x, lab.w] }));
    await p.context().close();
  }

  // ---------- touch edges are wider than a mouse's ----------
  {
    const p = await open(1300, 860, { touch: true }), cdp = await p.context().newCDPSession(p), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const g = await geo(p), edge = g.parts[0].x1, y = g.top + g.y, z = await p.evaluate(() => ({ mouse: TL_BAR.zone, touch: TL_BAR.zoneTouch, tok: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--edge-zone-touch')) }));
    ok('the touch edge zone is a named token, wider than the mouse zone', z.touch > z.mouse && z.touch === z.tok && z.mouse === 9.5, JSON.stringify(z));
    const kind = () => p.evaluate(() => TL.drag && TL.drag.kind);
    const inFrom = z.mouse + 4;          // beyond the mouse's reach, within a finger's
    await touch('touchStart', [[g.left + edge - inFrom, y]]); await touch('touchMove', [[g.left + edge - inFrom - 12, y]]); const tk = await kind(); await touch('touchEnd', []); await p.waitForTimeout(300);
    ok('a finger grabs the edge from beyond the mouse\'s reach', tk === 'seam', String(tk));
    const g2 = await geo(p); await p.mouse.move(g2.left + g2.parts[0].x1 - inFrom, g2.top + g2.y); await p.mouse.down(); await p.mouse.move(g2.left + g2.parts[0].x1 - inFrom - 12, g2.top + g2.y, { steps: 3 }); const mk = await kind(); await p.mouse.up();
    ok('the mouse still needs its own zone (unchanged)', mk !== 'seam', String(mk));
    await p.context().close();
  }

  // ---------- the edge tag never covers a label ----------
  for (const [w, what] of [[1300, 'a tall lane'], [420, 'a short lane']]) {
    const p = await open(w, 860); let g = await geo(p); const e = g.parts[1].x1, y = g.y;
    const overlap = async () => p.evaluate(() => { const pad = cvNum('--gap-head'), th = tlTagH(), cap = cvNum('--type-caption'), o = window.__ft, tags = o.filter(q => q.s === 'o' && /^\d+\.\ds$/.test(q.t)), labs = o.filter(q => q.s === 's' && /^\d\. [ABC]$/.test(q.t) && q.y >= TL.waveY - 1);
      const hit = []; for (const t of tags) { const a = { x0: t.x - pad, x1: t.x - pad + t.w + 2 * pad, y0: t.y - th / 2 - 0.5, y1: t.y + th / 2 - 0.5 }; for (const l of labs) if (a.x0 < l.x + l.w && a.x1 > l.x && a.y0 < l.y + cap && a.y1 > l.y) hit.push(l.t); } return { tags: tags.length, labs: labs.length, hit: [...new Set(hit)] }; });
    await p.mouse.move(g.left + e - 3, g.top + y); await p.mouse.down(); await p.mouse.move(g.left + e - 40, g.top + y, { steps: 6 }); await draw(p); let r = await overlap();
    ok('an edge held shows its tag over no label (' + what + ')', r.tags > 0 && !r.hit.length, JSON.stringify(r));
    await p.mouse.up(); await p.waitForTimeout(600); g = await geo(p); const e2 = g.parts[1].x1; await p.mouse.move(g.left + e2 - 40, g.top + y); await p.mouse.move(g.left + e2 - 4, g.top + y, { steps: 4 }); await draw(p); r = await overlap();
    ok('an edge pointed at shows its tag over no label (' + what + ')', r.tags > 0 && !r.hit.length, JSON.stringify(r));
    await p.context().close();
  }

  // ---------- a phone opens in Fit, with the whole piece in view ----------
  for (const disk of [0, 1]) {
    const p = await open(390, 800, { touch: true, mobile: true, disk, files: mk(200) });
    const r = await p.evaluate(() => ({ fit: S.fitMode, pps: S.pxPerSec, want: fitPps(), x0: t2x(0), x1: t2x(S.audio.duration), vw: TL.vw }));
    ok('a phone opens the timeline in Fit with the whole piece in view (' + (disk ? 'disk' : 'memory') + ')', r.fit && Math.abs(r.pps / r.want - 1) < 0.02 && r.x0 >= -1 && r.x1 <= r.vw + 1, JSON.stringify(r));
    await p.context().close();
  }

  // ---------- pinch stops where the buttons stop ----------
  {
    const p = await open(700, 860, { touch: true }), cdp = await p.context().newCDPSession(p), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const g = await geo(p), y = g.top + 100, cx = g.left + 350, pps = () => p.evaluate(() => S.pxPerSec);
    const pinch = async (from, to) => { await touch('touchStart', [[cx - from, y], [cx + from, y]]); for (let i = 1; i <= 8; i++) await touch('touchMove', [[cx - from - (to - from) * i / 8, y], [cx + from + (to - from) * i / 8, y]]); await touch('touchEnd', []); await p.waitForTimeout(120); };
    for (let i = 0; i < 40; i++) await p.click('#zoomOut'); const lo = await pps(); await p.click('#bFit'); for (let i = 0; i < 6; i++) await pinch(160, 8); const plo = await pps();
    ok('a pinch in stops at the same zoom as the minus button', Math.abs(plo / lo - 1) < 1e-6, lo + ' vs ' + plo);
    for (let i = 0; i < 40; i++) await p.click('#zoomIn'); const hi = await pps(); await p.click('#bFit'); for (let i = 0; i < 6; i++) await pinch(10, 170); const phi = await pps();
    ok('a pinch out stops at the same zoom as the plus button', Math.abs(phi / hi - 1) < 1e-6, hi + ' vs ' + phi);
    ok('the buttons reach a zoom that shows more than the old floor', lo < 1, String(lo));
    await p.context().close();
  }

  // ---------- wording: the add toast, and a marker drag with no toast ----------
  {
    const p = await open(1300, 860), D = wavFile('D.wav', { sr: 8000, sec: 20, freq: 990 });
    await p.evaluate(async f => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { type: f.type })); const r = TL.canvas.getBoundingClientRect(); TL.canvas.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: r.left + 200, clientY: r.top + TL.waveY + TL.waveH / 2, bubbles: true, cancelable: true })); }, { name: D.name, type: D.mimeType, b64: D.buffer.toString('base64') });
    await p.waitForFunction(() => S.set.parts.length === 4 && !document.body.classList.contains('busy'), null, { timeout: 30000 }); await p.waitForTimeout(600);
    const t = await p.evaluate(() => document.querySelector('#toast').textContent);
    ok('the add toast names the part without its extension', t.startsWith('Added 4. D') && !/\.wav/.test(t), t);
    for (const side of ['start', 'end']) {
      await p.evaluate(() => { const e = document.querySelector('#toast'); e.textContent = ''; e.classList.remove('show'); }); await p.click('#bFit'); await p.waitForTimeout(500);
      const g = await geo(p), x = await p.evaluate(s => s === 'start' ? t2x(S.vStart) : t2x(vEnd()), side), dir = side === 'start' ? 1 : -1;
      await p.mouse.move(g.left + x + dir * 6, g.top + 12); await p.mouse.down(); await p.mouse.move(g.left + x + dir * 70, g.top + 12, { steps: 6 }); const moved = await p.evaluate(s => s === 'start' ? S.vStart > 0.3 : S.vEndSet != null, side); await p.mouse.up(); await p.waitForTimeout(400);
      const q = await p.evaluate(() => ({ t: document.querySelector('#toast').textContent, on: document.querySelector('#toast').classList.contains('show') }));
      ok('dragging the video ' + side + ' marker leaves no toast', moved && !q.on && q.t === '', JSON.stringify({ moved, q }));
    }
    await p.context().close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})();
