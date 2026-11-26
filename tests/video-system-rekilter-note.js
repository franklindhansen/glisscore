// Video, System layout: the note that names tilted pages carries a Re-kilter button. It stays long enough to press once finding ends (the long toast time,
// and as long as the pointer is on it), and pressing it levels the named pages with the PDF Editor's Re-kilter, finds them again, and is one step in Undo.
// Run with the app served on port 8123:  NODE_PATH=$HOME/keyframes-tests/node_modules node tests/video-system-rekilter-note.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const PW = 595, PH = 842;
function page(doc, deg) {          // two grand staves, the whole page turned by deg
  const pg = doc.addPage([PW, PH]), a = deg * Math.PI / 180, R = (x, y) => ({ x: 297 + (x - 297) * Math.cos(a) - (y - 421) * Math.sin(a), y: 421 + (x - 297) * Math.sin(a) + (y - 421) * Math.cos(a) });
  for (let k = 0; k < 2; k++) {
    const y = 150 + k * 300;
    for (const off of [0, 62]) for (let j = 0; j < 5; j++) pg.drawLine({ start: R(50, PH - (y + off + j * 7)), end: R(545, PH - (y + off + j * 7)), thickness: 0.7 });
    [50, 300, 545].forEach(x => pg.drawLine({ start: R(x, PH - y), end: R(x, PH - (y + 90)), thickness: 0.9 }));
    for (let q = 0; q < 8; q++) pg.drawEllipse({ ...R(70 + q * 60, PH - (y + (q % 5) * 7)), xScale: 4, yScale: 3 });
  }
}
(async () => {
  const doc = await PDFDocument.create(); page(doc, 0); page(doc, 1.5);
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(90000); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0'); await p.setInputFiles('#pdfIn', { name: 'tilt.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await p.waitForFunction(() => S.pdf && S.pdf.keep.length === 2 && S.thumbs && S.thumbs.filter(Boolean).length === 2, null, { timeout: 60000 }); await p.waitForTimeout(500);
  await p.evaluate(() => { const r = document.querySelector('input[name=pageLayout][value=system]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); });
  const btn = () => p.$('#toast.show .btn');
  await p.waitForFunction(() => !!document.querySelector('#toast.show .btn'), null, { timeout: 60000 }).catch(async e => { console.log('FAIL the tilt note shows — ' + JSON.stringify(await p.evaluate(() => ({ prog: SYS.prog, pages: [...SYS.byPage.entries()].map(([k, r]) => [k, r.tilt, r.systems.length]), toast: $('#toast').textContent }))) + ' ' + errs.join(' | ')); await b.close(); process.exit(1); });
  const getInk = await p.evaluate(() => { const d = document.createElement('div'); d.style.color = 'var(--ink)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  const t0 = Date.now(), tk = await p.evaluate(() => ({ ms: TOAST_MS, long: TOAST_LONG_MS }));
  const look = await p.evaluate(() => { const t = $('#toast'), b = t.querySelector('.btn'), r = t.getBoundingClientRect(), q = b.getBoundingClientRect(), cs = getComputedStyle(t); const bs = getComputedStyle(b); return { text: t.querySelector('span').textContent, label: b.textContent, cls: b.className, ink: bs.color, fill: bs.backgroundColor, h: q.height, hs: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--h-s')), top: q.top - r.top, right: r.right - q.right, bottom: r.bottom - q.bottom, pe: cs.pointerEvents, busy: !!SYS.prog }; });
  ok('finding ends with the tilt note, naming the tilted page', /Page 2 is tilted/.test(look.text) && !look.busy, JSON.stringify(look));
  ok('the note carries a Re-kilter button, the shared small button', look.label === 'Re-kilter' && look.cls === 'btn small' && Math.abs(look.h - look.hs) < 0.5, JSON.stringify(look));
  ok('the button\'s word is the ink color, never the toast\'s light words on its light fill', look.ink !== look.fill && look.ink === getInk, JSON.stringify([look.ink, look.fill, getInk]));
  ok('the button sits the same gap from the note\'s top, right, and bottom', Math.abs(look.top - look.right) < 0.5 && Math.abs(look.top - look.bottom) < 0.5, JSON.stringify(look));
  ok('the note takes the pointer while it shows', look.pe === 'auto', look.pe);
  await p.waitForTimeout(Math.max(0, tk.ms + 700 - (Date.now() - t0)));
  ok('it stays past the short toast time (the long one, for a note you can act on)', !!(await btn()));
  await p.hover('#toast .btn'); await p.waitForTimeout(Math.max(0, tk.long + 800 - (Date.now() - t0)));
  ok('it stays past the long toast time while the pointer is on it', !!(await btn()));
  const drawnTilt = () => p.evaluate(async () => { const e = await sysPageDraw(1, 700), d = e.cv.getContext('2d').getImageData(0, 0, e.cv.width, e.cv.height).data; return peTilt(peInk(d, e.cv.width, e.cv.height, 0.85)).deg; });
  const tiltBefore = await drawnTilt();
  const h0 = await p.evaluate(() => S.history.length);
  await p.click('#toast .btn');
  ok('pressing it hides the note at once', await p.evaluate(() => !$('#toast').classList.contains('show')));
  await p.waitForFunction(() => !SYS.prog && SYS.byPage.has(1) && S.pdf.slots[1].skew !== 0, null, { timeout: 60000 }); await p.waitForTimeout(400);
  const after = await p.evaluate(() => ({ skew: S.pdf.slots[1].skew, other: S.pdf.slots[0].skew, steps: S.history.length, tilt: SYS.byPage.get(1).tilt, n: SYS.byPage.get(1).systems.length, toast: $('#toast').textContent, shown: $('#toast').classList.contains('show') }));
  ok('the tilted page is leveled by Re-kilter, and only that page', Math.abs(Math.abs(after.skew) - 1.5) < 0.3 && !after.other, JSON.stringify(after));
  ok('the page is found again, level, with its two systems', Math.abs(after.tilt) < 0.3 && after.n === 2, JSON.stringify(after));
  const tiltAfter = await drawnTilt();
  ok('the video cuts its systems from the leveled page', Math.abs(Math.abs(tiltBefore) - 1.5) < 0.3 && Math.abs(tiltAfter) < 0.3, tiltBefore + ' → ' + tiltAfter);
  const selTilt = await p.evaluate(async () => { selJump(sysKey(1, 0)); for (let i = 0; i < 100 && !(SEL.bmp && SEL.bmpIdx === 1 && SEL.bmpLook === sysLook(S.pdf.slots[1])); i++) await new Promise(q => setTimeout(q, 50)); const c = SEL.bmp, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return SEL.bmpIdx === 1 ? peTilt(peInk(d, c.width, c.height, 0.85)).deg : null; });
  ok('the selector shows the leveled page too', selTilt !== null && Math.abs(selTilt) < 0.3, String(selTilt));
  ok('it is one History step', after.steps === h0 + 1, h0 + ' → ' + after.steps);
  ok('a toast says it was leveled once the page is found again', after.shown && after.toast === 'Leveled 1 page.', JSON.stringify(after.toast));
  await p.click('#bUndo'); await p.waitForTimeout(400); await p.waitForFunction(() => !SYS.prog, null, { timeout: 60000 });
  ok('undo puts the page back as it was', await p.evaluate(() => !S.pdf.slots[1].skew));
  // a note you can act on leaves the short time after the pointer leaves it
  await p.mouse.move(5, 5);
  await p.evaluate(() => toast('Page 2 is tilted and may clip systems.', null, { label: tx('sys.tilt.fix'), run: () => {} }));
  await p.hover('#toast .btn'); await p.waitForTimeout(300); await p.mouse.move(5, 5); const left = Date.now();
  await p.waitForTimeout(tk.ms - 600); const still = !!(await btn());
  await p.waitForFunction(() => !$('#toast').classList.contains('show'), null, { timeout: 10000 }); const gone = Date.now() - left;
  ok('after the pointer leaves, it stays the short toast time, then goes', still && gone < tk.ms + 900, gone + 'ms');
  await p.evaluate(() => toast('Plain note.'));
  ok('a plain toast has no button and lets the pointer through', await p.evaluate(() => !$('#toast .btn') && getComputedStyle($('#toast')).pointerEvents === 'none'));
  ok('no page errors', errs.length === 0, errs.join(' | '));
  await b.close();
})();
