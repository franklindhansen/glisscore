// Watermark "Music only", non-destructive watermark OCG round-trip, and Protect (AES-256 Revision 6 encryption & permissions).
// Run with: zsh tests/run-all.sh pdf-editor-protect-music
const { chromium } = require('playwright-core'), { PDFDocument, StandardFonts, PDFName, rgb } = require('../vendor/pdf-lib.min.js');
const ok = (n, c, x) => console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : ''));
const URL = 'http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0';

async function makeCoverAndMusicPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  // Page 1: Cover page (text only, no staves)
  const p1 = doc.addPage([595, 842]);
  p1.drawText('SYMPHONY NO. 1', { x: 160, y: 500, size: 28, font, color: rgb(0, 0, 0) });
  // Page 2: Music page (3 systems of 5 staff lines)
  const p2 = doc.addPage([595, 842]);
  for (let s = 0; s < 3; s++) {
    const base = 700 - s * 200;
    for (let l = 0; l < 5; l++) p2.drawLine({ start: { x: 60, y: base - l * 7 }, end: { x: 535, y: base - l * 7 }, thickness: 0.9, color: rgb(0, 0, 0) });
    p2.drawLine({ start: { x: 60, y: base }, end: { x: 60, y: base - 28 }, thickness: 1.4, color: rgb(0, 0, 0) });
    p2.drawLine({ start: { x: 535, y: base }, end: { x: 535, y: base - 28 }, thickness: 1.4, color: rgb(0, 0, 0) });
  }
  return Buffer.from(await doc.save());
}

(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1360, height: 860 } }), errs = [];
  p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
  await p.goto(URL);

  const bytes = await makeCoverAndMusicPdf();
  await p.setInputFiles('#pdfIn', { name: 'symphony.pdf', mimeType: 'application/pdf', buffer: bytes });
  await p.waitForFunction(() => S.pdf && S.pdf.n === 2 && S.thumbs[1]);
  await p.evaluate(() => openPdfEditor());
  await p.waitForTimeout(400);

  // 1. Watermark Music only: on-demand detection on cover vs music page + non-destructive toggle
  await p.click('#peRail .pe-tab[data-tool="wm"]');
  await p.waitForTimeout(400);
  await p.click('#peWmAdd');
  await p.waitForTimeout(300);
  await p.click('label[for="peWmMusic"]');
  await p.waitForFunction(() => PE.d.wm.musicOnly && slotHasMusic(PE.d.slots[0]) === false && slotHasMusic(PE.d.slots[1]) === true);
  const wmSt = await p.evaluate(() => ({
    coverHasMusic: slotHasMusic(PE.d.slots[0]),
    musicHasMusic: slotHasMusic(PE.d.slots[1]),
    coverWm: !!wmForSlot(PE.d.wm, PE.d.slots[0]),
    musicWm: !!wmForSlot(PE.d.wm, PE.d.slots[1]),
    nwPreserved: !PE.d.slots[0].nw && !PE.d.slots[1].nw
  }));
  ok('Watermark Music only skips cover page, watermarks music page, and preserves sl.nw', wmSt.coverHasMusic === false && wmSt.musicHasMusic === true && !wmSt.coverWm && wmSt.musicWm && wmSt.nwPreserved, JSON.stringify(wmSt));

  // Verify SYS.byPage reuse including hand-set Full page music page
  const sysReuse = await p.evaluate(() => {
    PDF_MUSIC.clear();
    const sl = PE.d.slots[1];
    SYS.byPage.set(1, { systems: [], held: [{ top: 0.1, bottom: 0.3, left: 0.1, right: 0.9 }], full: true, geo: sysGeo(sl) });
    return slotHasMusic(sl);
  });
  ok('slotHasMusic reuses SYS.byPage including hand-set Full page music pages', sysReuse === true, String(sysReuse));

  // A system marked by hand on a page the finder left empty counts at once (the answer is read live, never cached)
  const handMark = await p.evaluate(() => {
    const sl = PE.d.slots[1]; SYS.byPage.set(1, { systems: [], full: true, geo: sysGeo(sl) }); const none = slotHasMusic(sl);
    SYS.byPage.set(1, { systems: [{ top: 0.1, bottom: 0.3, left: 0.1, right: 0.9 }], full: false, geo: sysGeo(sl) });
    return [none, slotHasMusic(sl)];
  });
  ok('a system marked by hand turns Music only on for that page straight away', handMark[0] === false && handMark[1] === true, JSON.stringify(handMark));

  // Verify blank page instant skip
  const blankSkip = await p.evaluate(() => slotHasMusic({ src: 0, blank: true }));
  ok('slotHasMusic skips blank pages instantaneously', blankSkip === false, String(blankSkip));

  // 2. Non-destructive watermark OCG + /Info /GlisscoreWatermark round-trip with no duplicate layer
  const wmPdf1 = await p.evaluate(async () => {
    const bl = await buildPdfBlob(PE.d);
    const u8 = new Uint8Array(await bl.arrayBuffer());
    let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  });
  const buf1 = Buffer.from(wmPdf1, 'base64');
  const d1 = await PDFDocument.load(buf1);
  const infoMeta = d1.getInfoDict().lookup(PDFName.of('GlisscoreWatermark'))?.decodeText();
  const ocProps = d1.catalog.lookup(PDFName.of('OCProperties'));
  const ocgName = ocProps ? d1.context.lookup(ocProps.lookup(PDFName.of('OCGs')).get(0)).lookup(PDFName.of('Name')).decodeText() : '';
  ok('exported watermarked PDF stores /Info /GlisscoreWatermark and "glisscore Watermark" OCG', !!infoMeta && JSON.parse(infoMeta).musicOnly === true && ocgName === 'glisscore Watermark', JSON.stringify({ infoMeta, ocgName }));

  // Re-open exported PDF and verify watermark pre-populates and re-export does not duplicate OCG layer
  await p.evaluate(() => closePdfEditor(false));
  await p.setInputFiles('#pdfIn', { name: 'symphony-wm.pdf', mimeType: 'application/pdf', buffer: buf1 });
  await p.waitForFunction(() => S.pdf && S.pdf.wm && S.pdf.wm.on && S.pdf.wm.musicOnly);
  const reopenedWm = await p.evaluate(() => ({ on: S.pdf.wm.on, text: S.pdf.wm.text, musicOnly: S.pdf.wm.musicOnly, ocg: !!S.pdf.files[0].ocgPromise }));
  ok('re-opening watermarked PDF detects metadata and hides old OCG', reopenedWm.on && reopenedWm.musicOnly && reopenedWm.ocg, JSON.stringify(reopenedWm));

  const wmPdf2 = await p.evaluate(async () => {
    openPdfEditor();
    PE.d.wm.text = 'UPDATED';
    const bl = await buildPdfBlob(PE.d);
    const u8 = new Uint8Array(await bl.arrayBuffer());
    let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  });
  const d2 = await PDFDocument.load(Buffer.from(wmPdf2, 'base64'));
  const p2Arr = d2.context.lookup(d2.getPage(1).node.get(PDFName.of('Contents')));
  let wmStreams = 0;
  for (let i = 0; i < (p2Arr && p2Arr.size ? p2Arr.size() : 0); i++) {
    const s = d2.context.lookup(p2Arr.get(i));
    try { const txt = new TextDecoder('latin1').decode(require('../vendor/pdf-lib.min.js').decodePDFRawStream(s).decode()); if (txt.includes('/GlissWM')) wmStreams++; } catch (e) {}
  }
  ok('re-export strips previous watermark stream so layers never duplicate', wmStreams === 1, 'wmStreams=' + wmStreams + ' total=' + (p2Arr && p2Arr.size()));

  // 3. Protect tool: Edit / Open / Both + warning fold + Card 2 dim + keyboard guard + AES-256 Revision 6 export
  await p.click('#peRail .pe-tab[data-tool="protect"]');
  await p.waitForTimeout(400);
  const protInit = await p.evaluate(() => ({
    disabled: document.querySelector('#peProtGo').disabled,
    tip: document.querySelector('#peProtGo').title
  }));
  ok('Protect Apply starts disabled with "Enter a password first." tooltip', protInit.disabled && protInit.tip === 'Enter a password first.', JSON.stringify(protInit));

  // Test Open mode dims Card 2
  await p.click('label:has(input[name=peProtLock][value=open])');
  await p.waitForTimeout(200);
  const openDim = await p.evaluate(() => document.querySelector('#peProtPermCard').classList.contains('dim') && document.querySelector('#peProtPermCard').inert);
  ok('Protect Open mode dims and disables Card 2', openDim);

  // Test Both mode with matching passwords shows warning fold and keeps Apply disabled
  await p.click('label:has(input[name=peProtLock][value=both])');
  await p.waitForTimeout(200);
  await p.fill('#peProtPw1', 'samepass');
  await p.fill('#peProtPw2', 'samepass');
  await p.waitForTimeout(200);
  const bothSame = await p.evaluate(() => ({
    warnOpen: document.querySelector('#peProtWarnFold').classList.contains('open'),
    disabled: document.querySelector('#peProtGo').disabled
  }));
  ok('Protect Both mode warns on matching passwords and keeps Apply disabled', bothSame.warnOpen && bothSame.disabled, JSON.stringify(bothSame));

  // Password input keyboard guard: Escape blurs instead of closing editor
  await p.focus('#peProtPw2');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(150);
  const escSt = await p.evaluate(() => ({ dlgOpen: !document.querySelector('#pdfDlg').hidden, focused: document.activeElement?.id, mode: PE.mode }));
  ok('Escape inside password input blurs it without leaving Protect or closing editor', escSt.dlgOpen && escSt.focused !== 'peProtPw2' && escSt.mode === 'protect', JSON.stringify(escSt));

  // Set distinct passwords, configure permissions, click Apply -> Applied, and export AES-256 Revision 6 PDF
  await p.fill('#peProtPw1', 'open123');
  await p.fill('#peProtPw2', 'owner456');
  await p.click('label:has(input[name=peProtPrint][value=lowResolution])');
  await p.selectOption('#peProtChg', 'assembly');
  await p.click('#peProtGo');
  await p.waitForTimeout(200);
  const protApplied = await p.evaluate(() => ({ on: PE.d.protect.on, word: document.querySelector('#peProtGo').textContent, pressed: document.querySelector('#peProtGo').getAttribute('aria-pressed') }));
  ok('Protect Apply turns on protection and reads Applied', protApplied.on && protApplied.word === 'Applied' && protApplied.pressed === 'true', JSON.stringify(protApplied));

  const encB64 = await p.evaluate(async () => {
    const bl = await buildPdfBlob(PE.d);
    const u8 = new Uint8Array(await bl.arrayBuffer());
    let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  });
  const encBuf = Buffer.from(encB64, 'base64');
  ok('exported protected PDF uses AES-256 Revision 6 (/V 5 /R 6)', encBuf.includes('/V 5') && encBuf.includes('/R 6'));

  // Verify PDF.js requires open password and enforces permissions
  const pdfjsCheck = await p.evaluate(async b64 => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const lib = await getPdfjs();
    let blocked = false;
    try { await lib.getDocument({ data: bin.slice() }).promise; } catch (e) { blocked = e && e.name === 'PasswordException'; }
    const dOpen = await lib.getDocument({ data: bin.slice(), password: 'open123' }).promise;
    const perms = await dOpen.getPermissions();
    const F = lib.PermissionFlag;
    dOpen.destroy();
    return { blocked, canPrint: perms.includes(F.PRINT), canPrintHi: perms.includes(F.PRINT_HIGH_QUALITY), canAssemble: perms.includes(F.ASSEMBLE), canCopy: perms.includes(F.COPY), canModify: perms.includes(F.MODIFY_CONTENTS) };
  }, encB64);
  ok('PDF.js enforces open password and Acrobat permissions accurately', pdfjsCheck.blocked && pdfjsCheck.canPrint && !pdfjsCheck.canPrintHi && pdfjsCheck.canAssemble && !pdfjsCheck.canCopy && !pdfjsCheck.canModify, JSON.stringify(pdfjsCheck));

  // 4. Protect Open & Edit modes + clearing password while Applied resets protect.on
  await p.fill('#peProtPw1', '');
  await p.waitForTimeout(150);
  const clearedReset = await p.evaluate(() => ({ on: PE.d.protect.on, word: document.querySelector('#peProtGo').textContent, disabled: document.querySelector('#peProtGo').disabled }));
  ok('clearing Protect password while Applied turns protection off cleanly', !clearedReset.on && clearedReset.word === 'Apply' && clearedReset.disabled, JSON.stringify(clearedReset));

  const openEditCheck = await p.evaluate(async () => {
    const lib = await getPdfjs(), F = lib.PermissionFlag;
    const out = {};
    for (const lock of ['open', 'edit']) {
      const r = peSnap();
      r.protect = { on: true, lock, pw1: 'pw123', pw2: '', printing: 'none', changes: 'none', copy: false, a11y: true };
      const bl = await buildPdfBlob(r);
      const bin = new Uint8Array(await bl.arrayBuffer());
      let blocked = false;
      try { await lib.getDocument({ data: bin.slice() }).promise; } catch (e) { blocked = e && e.name === 'PasswordException'; }
      const d = await lib.getDocument({ data: bin.slice(), password: lock === 'open' ? 'pw123' : undefined }).promise;
      const perms = await d.getPermissions();
      d.destroy();
      out[lock] = { blocked, canPrint: perms.includes(F.PRINT), canModify: perms.includes(F.MODIFY_CONTENTS), canA11y: perms.includes(F.COPY_FOR_ACCESSIBILITY) };
    }
    return out;
  });
  ok('Protect Open and Edit modes export with expected open prompt and permissions', openEditCheck.open.blocked && !openEditCheck.open.canPrint && !openEditCheck.edit.blocked && !openEditCheck.edit.canPrint && !openEditCheck.edit.canModify && openEditCheck.edit.canA11y, JSON.stringify(openEditCheck));

  // 5. Restricted PDF unlocked with owner password exports as vector (no rasterization)
  const restrBytes = await (async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const pg = doc.addPage([595, 842]);
    pg.drawText('VECTOR RESTRICTED', { x: 80, y: 700, size: 22, font, color: rgb(0, 0, 0) });
    await doc.encrypt({ ownerPassword: 'owner', permissions: { printing: 'lowResolution', modifying: false, copying: false, annotating: false, fillingForms: false, contentAccessibility: true, documentAssembly: false } });
    return Buffer.from(await doc.save());
  })();
  await p.evaluate(() => closePdfEditor(false));
  const loadRestrP = p.setInputFiles('#pdfIn', { name: 'restr-vec.pdf', mimeType: 'application/pdf', buffer: restrBytes });
  await p.waitForSelector('#pwDlg:not([hidden])');
  await p.fill('#pwIn', 'owner');
  await p.click('#pwOk');
  await loadRestrP;
  await p.waitForFunction(() => S.pdf && !S.pdf.restricted && S.pdf.files[0].ownerPass === 'owner');
  const vecOut = await p.evaluate(async () => {
    openPdfEditor();
    const bl = await buildPdfBlob(PE.d);
    const lib = await getPdfjs();
    const d = await lib.getDocument({ data: new Uint8Array(await bl.arrayBuffer()) }).promise;
    const pg = await d.getPage(1), ops = await pg.getOperatorList(), tc = await pg.getTextContent();
    d.destroy();
    return { hasImage: ops.fnArray.includes(lib.OPS.paintImageXObject), text: tc.items.map(x => x.str).join('') };
  });
  ok('restricted PDF unlocked with owner password exports as vector', !vecOut.hasImage && vecOut.text === 'VECTOR RESTRICTED', JSON.stringify(vecOut));

  // 6. Music only on split spread halves with zero re-render
  const spreadBytes = await (async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const pg = doc.addPage([1190, 842]);
    pg.drawText('COVER HALF', { x: 80, y: 500, size: 26, font, color: rgb(0, 0, 0) });
    for (let s = 0; s < 2; s++) {
      const base = 650 - s * 220;
      for (let l = 0; l < 5; l++) pg.drawLine({ start: { x: 620, y: base - l * 7 }, end: { x: 1120, y: base - l * 7 }, thickness: 0.9, color: rgb(0, 0, 0) });
      pg.drawLine({ start: { x: 620, y: base }, end: { x: 620, y: base - 28 }, thickness: 1.4, color: rgb(0, 0, 0) });
      pg.drawLine({ start: { x: 1120, y: base }, end: { x: 1120, y: base - 28 }, thickness: 1.4, color: rgb(0, 0, 0) });
    }
    return Buffer.from(await doc.save());
  })();
  await p.evaluate(() => closePdfEditor(false));
  await p.setInputFiles('#pdfIn', { name: 'spread-half.pdf', mimeType: 'application/pdf', buffer: spreadBytes });
  await p.waitForFunction(() => S.pdf && S.pdf.name === 'spread-half' && S.pdf.n === 1 && S.thumbs[0]);
  const splitMusicSt = await p.evaluate(async () => {
    openPdfEditor();
    const sl0 = PE.d.slots[0];
    PE.d.slots = [Object.assign({}, sl0, { half: 'L', crop: [0, 0, 0.5, 1] }), Object.assign({}, sl0, { half: 'R', crop: [0.5, 0, 1, 1] })];
    PE.d.order = [0, 1];
    PE.d.wm.on = true; PE.d.wm.musicOnly = true; PE.d.wm.text = 'SPLITWM';
    await peWmEnsureMusic();
    let renders = 0; const orig = window.renderPdfPage; window.renderPdfPage = (...a) => { renders++; return orig(...a); };
    await peWmEnsureMusic();
    window.renderPdfPage = orig;
    return { L: slotHasMusic(PE.d.slots[0]), R: slotHasMusic(PE.d.slots[1]), wmL: !!wmForSlot(PE.d.wm, PE.d.slots[0]), wmR: !!wmForSlot(PE.d.wm, PE.d.slots[1]), zeroRerender: renders === 0 };
  });
  ok('Music only distinguishes split spread halves with zero re-render on repeat', splitMusicSt.L === false && splitMusicSt.R === true && !splitMusicSt.wmL && splitMusicSt.wmR && splitMusicSt.zeroRerender, JSON.stringify(splitMusicSt));

  // 7. Reopening a Music only PDF detects music for preview and editor, and peExportPdf honors Stop during detection
  const roundTripMusic = await p.evaluate(async () => {
    const bl = await buildPdfBlob(PE.d);
    const f = new File([await bl.arrayBuffer()], 'reopen-split-music.pdf', { type: 'application/pdf' });
    closePdfEditor(false);
    await loadPdf(f);
    await new Promise(r => setTimeout(r, 400));
    openPdfEditor();
    await new Promise(r => setTimeout(r, 300));
    const st = {
      wm: !!S.pdf.wm.on && !!S.pdf.wm.musicOnly,
      m0: slotHasMusic(PE.d.slots[0]),
      m1: slotHasMusic(PE.d.slots[1]),
      w0: !!wmForSlot(PE.d.wm, PE.d.slots[0]),
      w1: !!wmForSlot(PE.d.wm, PE.d.slots[1])
    };
    PDF_MUSIC.clear();
    PE.d.wm.musicOnly = true; PE.d.wm.on = true;
    const expP = peExportPdf();
    const busyImmediately = !!PE.exporting && $('#peExport').disabled && !$('#peExpStop').hidden;
    $('#peExpStop').click();
    await expP;
    return { st, busyImmediately, afterStop: PE.exporting };
  });
  ok('reopened Music only PDF detects music and peExportPdf locks and honors Stop during detection',
    roundTripMusic.st.wm && roundTripMusic.st.m0 === false && roundTripMusic.st.m1 === true && !roundTripMusic.st.w0 && roundTripMusic.st.w1 && roundTripMusic.busyImmediately && !roundTripMusic.afterStop,
    JSON.stringify(roundTripMusic));

  // Verify System selector (selNeed) detects music before drawing when PDF_MUSIC is uncached
  const selMusic = await p.evaluate(async () => {
    closePdfEditor(false);
    PDF_MUSIC.clear();
    SEL.bmp = null; SEL.bmpIdx = -1; SEL.want = '';
    selNeed(1, 400);
    for (let i = 0; i < 60; i++) {
      if (SEL.bmpIdx === 1 && SEL.bmp) break;
      await new Promise(r => setTimeout(r, 50));
    }
    return {
      bmpIdx: SEL.bmpIdx,
      m1: slotHasMusic(S.pdf.slots[1]),
      lookMatch: SEL.bmpLook === sysLook(S.pdf.slots[1])
    };
  });
  ok('System selector selNeed detects music for Music only watermark before caching bitmap', selMusic.bmpIdx === 1 && selMusic.m1 === true && selMusic.lookMatch, JSON.stringify(selMusic));

  // Verify shared ensureSlotWm works across sysPageDraw and PageSource.render when uncached
  const sharedWm = await p.evaluate(async () => {
    PDF_MUSIC.clear(); SYS.byPage.clear(); sysPagesClear();
    const ent = await sysPageDraw(1, 300);
    const sysCached = PDF_MUSIC.get(pdfMusicKey(S.pdf.slots[1]));
    PDF_MUSIC.clear(); SYS.byPage.clear();
    const pgCv = await PageSource.render(1, 240, 340);
    const psCached = PDF_MUSIC.get(pdfMusicKey(S.pdf.slots[1]));
    PDF_MUSIC.clear(); SYS.byPage.clear();
    const wmCover = await ensureSlotWm(0);
    const wmMusic = await ensureSlotWm(1);
    return {
      entOk: !!(ent && ent.cv && ent.cv.width > 0),
      sysCached,
      pgOk: !!(pgCv && pgCv.width === 240 && pgCv.height === 340),
      psCached,
      wmCover,
      wmMusic: !!(wmMusic && wmMusic.on && wmMusic.musicOnly)
    };
  });
  ok('ensureSlotWm handles uncached Music only detection in sysPageDraw and PageSource.render',
    sharedWm.entOk && sharedWm.sysCached === true && sharedWm.pgOk && sharedWm.psCached === true && sharedWm.wmCover === null && sharedWm.wmMusic,
    JSON.stringify(sharedWm));

  // Verify peHandleDrop clears PDF_MUSIC via pdfRenderCachesClear()
  const dropClearsMusic = await p.evaluate(async (raw) => {
    openPdfEditor();
    await new Promise(r => setTimeout(r, 200));
    PDF_MUSIC.set('sentinel-key', true);
    const extra = new File([new Uint8Array(raw)], 'extra.pdf', { type: 'application/pdf' });
    await peHandleDrop([extra]);
    return { cleared: !PDF_MUSIC.has('sentinel-key'), files: PE.files.length };
  }, Array.from(bytes));
  ok('peHandleDrop clears PDF_MUSIC via pdfRenderCachesClear', dropClearsMusic.cleared && dropClearsMusic.files === 2, JSON.stringify(dropClearsMusic));

  ok('no page errors', !errs.length, errs.join(' | '));
  await b.close();
})();
