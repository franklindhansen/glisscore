// PDF Editor, Erase inside Clean: toggling Eraser in Clean's large-view floating toolbar, Clean + Erase in either order (erase then clean, clean then erase),
// the × and Undo/Redo, the card badge ("Erased" vs "Cleaned"), the video page, the exported PDF (erased pages rasterized; untouched pages stay vector),
// a repeated, cropped, and split page, a turned/re-kiltered/curved page, zoomed Space-drag pan, touch tap ×, and saved work without strokes keeping its System reading.
// Run with:  zsh tests/run-all.sh pdf-editor-erase     (SHOTS=/some/folder also writes pictures there)
const { chromium } = require('playwright-core'), fs = require('fs');
const { PDFDocument, rgb } = require('../vendor/pdf-lib.min.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const PW = 595, PH = 842, MARK = { x: 250, y: 300, w: 36, h: 14 };          // from the top left
(async () => {
  const doc = await PDFDocument.create();
  for (let n = 0; n < 3; n++) {
    const pg = doc.addPage([PW, PH]);
    for (let k = 0; k < 3; k++) for (let j = 0; j < 5; j++) pg.drawLine({ start: { x: 60, y: PH - (130 + k * 230 + j * 7) }, end: { x: 535, y: PH - (130 + k * 230 + j * 7) }, thickness: 0.8 });
    pg.drawRectangle({ x: MARK.x, y: PH - MARK.y - MARK.h, width: MARK.w, height: MARK.h, color: rgb(1, 0, 0) });
  }
  const bytes = Buffer.from(await doc.save());
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1300, height: 900 } }), errs = []; p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0');
  await p.setInputFiles('#pdfIn', { name: 'marks.pdf', mimeType: 'application/pdf', buffer: bytes }); await p.waitForFunction(() => S.pdf && S.pdf.n === 3 && S.thumbs[2]);
  await p.evaluate(() => {
    window.red = cv => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 120 && d[i + 2] < 120) { const k = i / 4, x = k % cv.width, y = (k / cv.width) | 0; n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { n, x0, y0, x1, y1, w: cv.width, h: cv.height }; };
    window.pageRed = async sl => red(await renderPdfPage(S.pdf.doc, sl.src, 600, 850, sl.rot || 0, null, slotGeo(sl)));
  });
  const wait = ms => p.waitForTimeout(ms);
  const largeReady = () => p.waitForFunction(() => PE.erMap && PE.erMap.id === PE.one && !document.querySelector('#peCropPg').classList.contains('loading')).then(() => wait(500));
  const openCard = async (n = 0) => { const c = p.locator('#peGrid .page-card').nth(n); await c.hover(); await wait(100); await c.locator('[data-act=open]').click(); await largeReady(); };
  const openClean = async () => { await p.evaluate(() => openPdfEditor()); await wait(900); await p.click('#peRail [data-tool=clean]'); await wait(700); };
  const brushMark = async () => {          // brush where the red mark shows on screen
    const q = await p.evaluate(() => { const q = red(document.querySelector('#peCropCv')), r = document.querySelector('#peErLayer').getBoundingClientRect(); return { n: q.n, x0: r.left + q.x0 / q.w * r.width, x1: r.left + (q.x1 + 1) / q.w * r.width, y0: r.top + q.y0 / q.h * r.height, y1: r.top + (q.y1 + 1) / q.h * r.height }; });
    const rows = Math.max(1, Math.ceil((q.y1 - q.y0) / 5));
    await p.mouse.move(q.x0, q.y0); await p.mouse.down();
    for (let i = 0; i <= rows; i++) { const y = q.y0 + (q.y1 - q.y0) * i / rows; await p.mouse.move(i % 2 ? q.x1 : q.x0, y, { steps: 6 }); await p.mouse.move(i % 2 ? q.x0 : q.x1, y, { steps: 6 }); }
    await p.mouse.up(); return q;
  };
  await openClean();
  ok('Erase is inside Clean (8 tools in the list, Clean subtitle names erasing)', await p.evaluate(() => { const t = [...document.querySelectorAll('#peRail [data-tool]')].map(e => e.dataset.tool); return t.join() === 'pages,clean,skew,crop,dim,split,resize,wm' && !document.querySelector('#peViewErase') && document.querySelector('#peViewClean .pe-sub').textContent === 'Whiten paper, clear specks, and erase marks.'; }));
  // large view toolbar visibility across tools
  await p.click('#peRail [data-tool=skew]'); await wait(500);
  await p.evaluate(() => peOneOpen(PE.d.order[0])); await wait(700);
  ok('Eraser button is hidden in Re-kilter large view', await p.evaluate(() => document.querySelector('#peErBtn').hidden && document.querySelector('#peErDiv').hidden));
  await p.keyboard.press('Escape'); await wait(400);
  await p.click('#peRail [data-tool=clean]'); await wait(500);
  await openCard(0);
  ok('Clean large view opens with Original wipe on and Eraser button off', await p.evaluate(() => !document.querySelector('#peErBtn').hidden && !document.querySelector('#peErDiv').hidden && document.querySelector('#peErBtn').getAttribute('aria-pressed') === 'false' && document.querySelector('#peWin').classList.contains('wipe') && document.querySelector('#peErLayer').hidden));
  // Order 1: Erase first, then Clean
  await p.click('#peErBtn'); await wait(200);
  ok('turning Eraser on pauses Original wipe and shows the brush layer', await p.evaluate(() => PE.erOn && document.querySelector('#peErBtn').getAttribute('aria-pressed') === 'true' && !document.querySelector('#peWin').classList.contains('wipe') && !document.querySelector('#peErLayer').hidden && !document.querySelector('#peOneCmp').disabled && document.querySelector('#peOneCmp').getAttribute('aria-pressed') === 'false'));
  const q0 = await brushMark(); await wait(150);
  ok('the mark is gone as soon as the pointer lifts', q0.n > 100 && await p.evaluate(() => red(document.querySelector('#peCropCv')).n === 0));
  await wait(1500);
  let s = await p.evaluate(() => { const sl = PE.d.slots[PE.d.order[0]]; return { n: (sl.er || []).length, pts: sl.er[0].p, red: red(document.querySelector('#peCropCv')).n, step: peStepLabel(PE.undo[PE.undo.length - 1], PE.d) }; });
  ok('one brush is one stroke, kept in the file’s own page', s.n === 1 && s.pts.every((v, i) => i % 2 ? v > (MARK.y - 20) / 842 && v < (MARK.y + MARK.h + 20) / 842 : v > (MARK.x - 20) / 595 && v < (MARK.x + MARK.w + 20) / 595), JSON.stringify(s.pts.slice(0, 6)));
  ok('the redrawn page has no mark and History says Erase', s.red === 0 && s.step === 'Erase', JSON.stringify([s.red, s.step]));
  await p.keyboard.press('Escape'); await wait(200);
  ok('Escape turns Eraser off first and restores Original wipe', await p.evaluate(() => !PE.erOn && PE.one != null && document.querySelector('#peWin').classList.contains('wipe') && document.querySelector('#peErLayer').hidden));
  await p.keyboard.press('Escape'); await wait(800);
  ok('an erased-only page card is tagged Erased under Clean', await p.evaluate(() => { const c = document.querySelector('#peGrid .page-card'); return red(c.querySelector('canvas')).n === 0 && c.querySelector('.pe-lvl').textContent === 'Erased' && c.classList.contains('lvl'); }));
  // untick page 3 so it stays untouched for vector export + turned-page tests, then Apply Clean to pages 1 and 2
  await p.locator('#peGrid .page-card').nth(2).click(); await wait(200);
  await p.click('#peCleanGo'); await wait(1500);
  ok('applying Clean updates card 1 badge to Cleaned', await p.evaluate(() => { const c = document.querySelector('#peGrid .page-card'); return c.querySelector('.pe-lvl').textContent === 'Cleaned' && c.classList.contains('lvl'); }));
  await openCard(0);
  const o1 = await p.evaluate(async () => ({ cv: red(document.querySelector('#peCropCv')).n, orig: red(document.querySelector('#peOneOrig')).n, pdf: (await pageRed(PE.d.slots[PE.d.order[0]])).n }));
  ok('Order 1 (Erase then Clean): erased mark stays gone while Original keeps the raw mark', o1.cv === 0 && o1.orig > 100 && o1.pdf === 0, JSON.stringify(o1));
  // Order 2: Clean first, then Erase on page 2 (already cleaned)
  await p.click('#peCropNext'); await largeReady();
  await p.keyboard.press('e'); await wait(200);
  ok('E toggles Eraser on in Clean large view', await p.evaluate(() => PE.erOn && !document.querySelector('#peErLayer').hidden));
  const q1 = await brushMark(); await wait(150);
  ok('Order 2 (Clean then Erase): mark is gone immediately', q1.n > 100 && await p.evaluate(() => red(document.querySelector('#peCropCv')).n === 0));
  await wait(1500);
  const o2 = await p.evaluate(async () => ({ cv: red(document.querySelector('#peCropCv')).n, pdf: (await pageRed(PE.d.slots[PE.d.order[1]])).n }));
  ok('Order 2 stays erased after redraw and in renderPdfPage', o2.cv === 0 && o2.pdf === 0, JSON.stringify(o2));
  // × removal, Undo, Redo on page 2
  const mid = await p.evaluate(() => { const m = PE.erMap, t = PE.d.slots[m.id].er[0], pts = erPts(m, t), q = pts[pts.length >> 1], r = document.querySelector('#peErLayer').getBoundingClientRect(); return [r.left + q[0] / m.w * r.width, r.top + q[1] / m.h * r.height]; });
  await p.mouse.move(mid[0] + 1, mid[1] + 1); await wait(300);
  ok('pointing at a stroke shows its ×', await p.isVisible('#peEraseX'));
  await p.click('#peEraseX'); await wait(1800);
  ok('the × takes that stroke off, and History names it', await p.evaluate(() => !PE.d.slots[PE.d.order[1]].er && red(document.querySelector('#peCropCv')).n > 100 && peStepLabel(PE.undo[PE.undo.length - 1], PE.d) === 'Remove eraser stroke'));
  await p.evaluate(() => peUndo()); await wait(1800);
  ok('Undo brings the stroke back', await p.evaluate(() => PE.d.slots[PE.d.order[1]].er.length === 1 && red(document.querySelector('#peCropCv')).n === 0));
  await p.evaluate(() => peRedo()); await wait(1800);
  ok('Redo removes the stroke again', await p.evaluate(() => !PE.d.slots[PE.d.order[1]].er && red(document.querySelector('#peCropCv')).n > 100));
  await p.evaluate(() => peUndo()); await wait(1800);
  await p.keyboard.press('Escape'); await wait(200); await p.keyboard.press('Escape'); await wait(800);
  // Export PDF: pages 1 & 2 rasterized without mark; page 3 stays vector
  const ex = await p.evaluate(async () => {
    const blob = await buildPdfBlob(peCopy(PE.d)), d = await window.pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise, O = window.pdfjsLib.OPS, out = [];
    for (let i = 0; i < d.numPages; i++) { const ops = await (await d.getPage(i + 1)).getOperatorList(); out.push({ img: ops.fnArray.includes(O.paintImageXObject), path: ops.fnArray.includes(O.constructPath), red: red(await renderPdfPage(d, i, 600, 850)).n }); }
    return out;
  });
  ok('exported erased+cleaned pages are pictures with no mark and no vector ink', ex[0].img && !ex[0].path && ex[0].red === 0 && ex[1].img && !ex[1].path && ex[1].red === 0, JSON.stringify(ex.slice(0, 2)));
  ok('the untouched page stays vector', !ex[2].img && ex[2].path && ex[2].red > 100, JSON.stringify(ex[2]));
  // Repeat, crop, split, and saved form
  const more = await p.evaluate(async () => {
    peTool('pages'); const id = PE.d.order[0], uId = PE.d.order[2]; peAct('dup', id); const copy = PE.d.slots[PE.d.order[1]], own = copy.er && copy.er.length === 1;
    const sl = PE.d.slots[id], cropped = await pageRed(Object.assign({}, sl, { crop: [0.2, 0.2, 0.9, 0.6] })), half = await pageRed(Object.assign({}, sl, { crop: [0, 0, 0.45, 1], half: 'L' })), other = await pageRed(Object.assign({}, sl, { crop: [0.45, 0, 1, 1], half: 'R' }));
    const r = peCopy(PE.d), back = recipeFromList(recipeToList(r), S.pdf.n, r.wm), plain = identityRecipe(3).slots[0];
    return { own, cropped: cropped.n, half: half.n, other: other.n, same: recipeSig(back) === recipeSig(recipeCanon(r)), geo: sysGeo(plain), geoEr: sysGeo(sl).length, geoUntouched: sysGeo(PE.d.slots[uId]), simple: recipeIsSimple(r) };
    function recipeCanon(x) { const c = peCopy(x); c.order = x.order.map((v, i) => i); c.slots = x.order.map(v => c.slots[v]); return c; }
  });
  ok('a repeated page copies the strokes', more.own);
  ok('a cropped page and both halves of a split keep the mark erased', more.cropped === 0 && more.half === 0 && more.other === 0, JSON.stringify(more));
  ok('strokes are saved and read back as they were', more.same && !more.simple);
  ok('a page without strokes reads as it always did, so saved systems are kept', more.geo === '0|0||0|0|0|' && more.geoUntouched === '2|0||0|0|0|' && more.geoEr < 120, more.geo);
  // Turned, re-kiltered, and curved page (order[3], which is the original 3rd page after dup)
  await p.click('#peRail [data-tool=clean]'); await wait(700);
  await p.evaluate(() => { const id = PE.d.order[3]; PE.skip.delete(id); pePush(); Object.assign(PE.d.slots[id], { rot: 90, skew: 3, vskew: 1.5, warp: 0.05 }); peRender(false); });
  await wait(1200); await openCard(3);
  ok('the large view shows a turned page turned', await p.evaluate(() => document.querySelector('#peCropPg').offsetWidth > document.querySelector('#peCropPg').offsetHeight));
  await p.mouse.move(5, 5);
  const fit = await p.evaluate(async () => {
    peOneClose(); peTool('dim'); await new Promise(r => setTimeout(r, 1200));
    const c = document.querySelectorAll('#peGrid .page-card')[3], a = c.querySelector('canvas').getBoundingClientRect(), b = c.querySelector('.pe-dim-layer').getBoundingClientRect(), off = Math.max(Math.abs(a.top - b.top), Math.abs(a.left - b.left), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
    peTool('clean'); await new Promise(r => setTimeout(r, 900)); return { off, turned: a.width > a.height };
  });
  ok('on a turned page’s card, Dim boxes are placed on the picture', fit.turned && fit.off < 1.5, JSON.stringify(fit));
  await openCard(3);
  await p.click('#peErBtn'); await wait(200);
  await brushMark(); await wait(2000);
  const t = await p.evaluate(async () => { const sl = PE.d.slots[PE.d.order[3]]; const view = red(document.querySelector('#peCropCv')).n; const now = (await pageRed(sl)).n, flat = (await pageRed(Object.assign({}, sl, { rot: 0, skew: 0, vskew: 0, warp: 0 }))).n; return { view, now, flat }; });
  ok('on a turned, re-kiltered, curved page the mark goes where it was brushed', t.view === 0 && t.now === 0, JSON.stringify(t));
  ok('and it stays on the ink when the turn and Re-kilter are taken off', t.flat === 0, JSON.stringify(t));
  // Zoomed: Space and drag moves the page instead of brushing
  await p.click('#peZmIn'); await wait(600);
  const z0 = await p.evaluate(() => ({ x: PE.zm.x, n: PE.d.slots[PE.d.order[3]].er.length })), box = await p.locator('#peCropStage').boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.keyboard.down(' '); await p.mouse.down(); await p.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 5 }); await p.mouse.up(); await p.keyboard.up(' ');
  const z1 = await p.evaluate(() => ({ x: PE.zm.x, n: PE.d.slots[PE.d.order[3]].er.length }));
  ok('zoomed in, Space and drag moves the page and draws nothing', z1.x !== z0.x && z1.n === z0.n, JSON.stringify([z0, z1]));
  if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await p.screenshot({ path: process.env.SHOTS + '/erase.png' }); }
  // The video page
  await p.keyboard.press('Escape'); await wait(200); await p.keyboard.press('Escape'); await wait(800); await p.click('#peDone'); await wait(1500);
  ok('the video’s page is drawn without the mark', await p.evaluate(async () => { const cv = await PageSource.render(S.pdf.keep[0], 600, 850); return red(cv).n === 0; }));
  // A finger: a tap on a stroke shows its × and takes nothing off
  await p.evaluate(() => openPdfEditor()); await wait(900); await p.click('#peRail [data-tool=clean]'); await wait(700);
  await openCard(0);
  await p.click('#peErBtn'); await wait(200);
  const tap = await p.evaluate(async () => {
    const m = PE.erMap, list = PE.d.slots[m.id].er, pts = erPts(m, list[0]), q = pts[pts.length >> 1], L = document.querySelector('#peErLayer'), r = L.getBoundingClientRect();
    const at = { bubbles: true, pointerId: 7, pointerType: 'touch', button: 0, clientX: r.left + q[0] / m.w * r.width, clientY: r.top + q[1] / m.h * r.height };
    L.dispatchEvent(new PointerEvent('pointerdown', at)); L.dispatchEvent(new PointerEvent('pointerup', at)); document.querySelector('#peEraseX').click(); await new Promise(r => setTimeout(r, 300));
    return { x: !document.querySelector('#peEraseX').hidden, n: PE.d.slots[m.id].er.length, was: list.length };
  });
  ok('a finger tap on a stroke shows its × and takes nothing off', tap.x && tap.n === tap.was, JSON.stringify(tap));
  // A stray mark outside the music no longer widens Crop's frame once erased
  const stray = await PDFDocument.create(), sp = stray.addPage([PW, PH]);
  for (let k = 0; k < 3; k++) { for (let j = 0; j < 5; j++) sp.drawLine({ start: { x: 150, y: PH - (200 + k * 90 + j * 7) }, end: { x: 450, y: PH - (200 + k * 90 + j * 7) }, thickness: 1.4 }); for (let i = 0; i < 12; i++) sp.drawRectangle({ x: 165 + i * 24, y: PH - (222 + k * 90 + (i % 4) * 3), width: 8, height: 6, color: rgb(0, 0, 0) }); }
  sp.drawRectangle({ x: 520, y: PH - 790, width: 20, height: 10, color: rgb(0, 0, 0) });
  const q = await b.newPage({ viewport: { width: 1300, height: 900 } }); q.on('pageerror', e => errs.push(e.message));
  await q.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0');
  await q.setInputFiles('#pdfIn', { name: 'stray.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await stray.save()) }); await q.waitForFunction(() => S.pdf && S.pdf.n === 1 && S.thumbs[0]);
  await q.evaluate(() => openPdfEditor()); await q.waitForTimeout(900);
  const crop = await q.evaluate(async () => { const sl = PE.d.slots[PE.d.order[0]], before = await peRawBox(sl); const after = await peRawBox(Object.assign({}, sl, { er: [{ r: 0.015, p: [515 / 595, 785 / 842, 545 / 595, 785 / 842] }] })); return { before, after }; });
  ok('Crop reads the page without the erased mark', crop.before && crop.after && crop.before[3] > 0.9 && crop.after[3] < 0.55, JSON.stringify(crop));
  await q.close();
  ok('uiGuard reports nothing', await p.evaluate(() => !window.uiGuard || uiGuard.scan().length === 0));
  ok('no page errors', !errs.length, errs.slice(0, 3).join(' | '));
  await b.close();
})();
