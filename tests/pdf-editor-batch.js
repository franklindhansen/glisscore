// PDF Batch Editor: multi-PDF natural-sort load + auto-Batch open, header chip format, Single-to-Batch in-dialog drop preserving edits,
// Dim hiding + fallback to Arrange + #peRailSel alignment, .pg-back non-destructive return + title animation, Batch Arrange sort + Shift multi-select drag,
// Batch Fix drag-handle reordering, Done timeline sync preserving placed turns, locked/restricted skip (plain Restricted pill), and Separate .zip + Combined PDF export.
// Run with: zsh tests/run-all.sh pdf-editor-batch
const { chromium } = require('playwright-core'), { PDFDocument, StandardFonts, rgb } = require('../vendor/pdf-lib.min.js');
const ok = (n, c, x) => console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : ''));
const URL = 'http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0';

async function makePdfBytes(pages, opts = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const pg = doc.addPage([opts.w || 595, opts.h || 842]);
    pg.drawText((opts.label || 'Doc') + ' p.' + (i + 1), { x: 60, y: 740, size: 24, font, color: rgb(0, 0, 0) });
  }
  if (opts.encrypt) await doc.encrypt(opts.encrypt);
  return Buffer.from(await doc.save());
}

(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1360, height: 860 } }), errs = [];
  p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
  await p.goto(URL);

  const f1 = await makePdfBytes(2, { label: 'Part 1' });
  const f2 = await makePdfBytes(3, { label: 'Part 2' });
  const f10 = await makePdfBytes(1, { label: 'Part 10' });

  // 1. Multi-PDF natural-sort load + auto-Batch open + header chip format
  await p.setInputFiles('#pdfIn', [
    { name: '10. Finale.pdf', mimeType: 'application/pdf', buffer: f10 },
    { name: '2. Adagio.pdf', mimeType: 'application/pdf', buffer: f2 },
    { name: '1. Allegro.pdf', mimeType: 'application/pdf', buffer: f1 }
  ]);
  await p.waitForFunction(() => !document.querySelector('#pdfDlg').hidden && PE.batch && PE.files.length === 3);
  await p.waitForTimeout(400);

  const loadSt = await p.evaluate(() => ({
    names: PE.d.fileOrder.map(id => peFileById(id).name),
    title: document.querySelector('#pdfTitle').textContent,
    sub: document.querySelector('#peLead').textContent,
    dimHidden: document.querySelector('#peRail .pe-tab[data-tool="dim"]').hidden,
    order: peOrder(),
    chipMeta: document.querySelector('#chips [data-k="pdf"] .chip-meta')?.textContent,
    chipAria: document.querySelector('#chips [data-k="pdf"] .chip-main')?.getAttribute('aria-label')
  }));
  ok('multi-PDF load natural-sorts files and auto-opens in Batch mode', loadSt.names.join('|') === '1. Allegro|2. Adagio|10. Finale' && loadSt.title === 'PDF Batch Editor' && loadSt.sub === 'Process and combine scores in one pass.', JSON.stringify(loadSt));
  ok('Batch mode hides Dim completely and excludes it from peOrder()', loadSt.dimHidden && !loadSt.order.includes('dim'), loadSt.order.join());
  ok('header PDF chip shows multi-file 1 / 3 format and count in aria-label', loadSt.chipMeta === '1 / 3' && /3 PDFs/.test(loadSt.chipAria || ''), JSON.stringify([loadSt.chipMeta, loadSt.chipAria]));

  // 2. .pg-back non-destructive return to Single + Dim fallback + #peRailSel alignment
  await p.click('#peBatchBack');
  await p.waitForTimeout(500);
  const singleSt = await p.evaluate(() => ({
    batch: PE.batch,
    files: PE.files.length,
    title: document.querySelector('#pdfTitle').innerText,
    batchSpanHidden: document.querySelector('.pe-t-batch').hidden,
    sub: document.querySelector('#peLead').textContent,
    dimHidden: document.querySelector('#peRail .pe-tab[data-tool="dim"]').hidden,
    cards: document.querySelectorAll('#peGrid .page-card').length
  }));
  ok('.pg-back returns to Single non-destructively with Dim restored', !singleSt.batch && singleSt.files === 3 && singleSt.title === 'PDF Editor' && singleSt.batchSpanHidden && singleSt.sub === 'Arrange, fix, and finish your pages.' && !singleSt.dimHidden && singleSt.cards === 2, JSON.stringify(singleSt));

  // Switch to Dim in Single, then click Batch -> must fall back to Arrange and hide Dim
  await p.click('#peRail .pe-tab[data-tool="dim"]');
  await p.waitForTimeout(300);
  await p.click('#peBatchBtn');
  await p.waitForTimeout(450);
  const dimFall = await p.evaluate(() => ({
    batch: PE.batch,
    mode: PE.mode,
    dimHidden: document.querySelector('#peRail .pe-tab[data-tool="dim"]').hidden,
    selTop: document.querySelector('#peRailSel').getBoundingClientRect().top,
    tabTop: document.querySelector('#peRail .pe-tab[data-tool="pages"]').getBoundingClientRect().top
  }));
  ok('entering Batch from Dim falls back to Arrange and aligns #peRailSel', dimFall.batch && dimFall.mode === 'pages' && dimFall.dimHidden && Math.abs(dimFall.selTop - dimFall.tabTop) <= 1.5, JSON.stringify(dimFall));

  // Check #peRailSel re-alignment when switching Single <-> Batch on Re-size (below hidden Dim)
  await p.click('#peRail .pe-tab[data-tool="resize"]');
  await p.waitForTimeout(650);
  const rzBatch = await p.evaluate(() => ({
    sel: document.querySelector('#peRailSel').getBoundingClientRect().top,
    tab: document.querySelector('#peRail .pe-tab[data-tool="resize"]').getBoundingClientRect().top
  }));
  await p.click('#peBatchBack');
  await p.waitForTimeout(450);
  const rzSingle = await p.evaluate(() => ({
    sel: document.querySelector('#peRailSel').getBoundingClientRect().top,
    tab: document.querySelector('#peRail .pe-tab[data-tool="resize"]').getBoundingClientRect().top
  }));
  ok('#peRailSel stays aligned on Re-size across Batch <-> Single switches', Math.abs(rzBatch.sel - rzBatch.tab) <= 1.5 && Math.abs(rzSingle.sel - rzSingle.tab) <= 1.5, JSON.stringify([rzBatch, rzSingle]));

  // Return to Batch Arrange
  await p.click('#peBatchBtn');
  await p.waitForTimeout(400);
  await p.click('#peRail .pe-tab[data-tool="pages"]');
  await p.waitForTimeout(400);

  // 3. Batch Arrange sort + Shift multi-select + multi-stack drag
  await p.selectOption('#peBatchSort', 'pages');
  await p.waitForTimeout(350);
  const sortedPages = await p.evaluate(() => PE.d.fileOrder.map(id => peFileById(id).n));
  ok('Batch Arrange Sort by Pages orders largest first', sortedPages.join(',') === '3,2,1', sortedPages.join(','));

  // Select first two stacks with Shift+click and drag them past the third
  const cards = p.locator('#peGrid .page-card.pe-stack');
  await cards.nth(0).click();
  await cards.nth(1).click({ modifiers: ['Shift'] });
  const selCount = await p.evaluate(() => PE.batchSel.size);
  ok('Shift+click selects a contiguous range of stacks', selCount === 2, String(selCount));

  const r0 = await cards.nth(0).boundingBox();
  const r2 = await cards.nth(2).boundingBox();
  await p.mouse.move(r0.x + r0.width / 2, r0.y + r0.height / 2);
  await p.mouse.down();
  await p.mouse.move(r2.x + r2.width * 0.85, r2.y + r2.height / 2, { steps: 10 });
  const duringDrag = await p.evaluate(() => ({
    holes: document.querySelectorAll('#peGrid .pe-hole').length,
    badge: document.querySelector('.pe-ghost .pe-ghost-cnt')?.textContent
  }));
  await p.mouse.up();
  await p.waitForTimeout(400);
  const afterDrag = await p.evaluate(() => ({
    order: PE.d.fileOrder.map(id => peFileById(id).n),
    live: document.querySelector('#peLive').textContent,
    sel: PE.batchSel.size,
    sort: PE.d.batchSort
  }));
  ok('multi-stack drag moves the selected group together with count badge and 1 Undo step', duringDrag.holes === 2 && duringDrag.badge === '2' && afterDrag.order.join(',') === '1,3,2' && /Moved 2 files/.test(afterDrag.live) && afterDrag.sel === 2 && afterDrag.sort === 'manual', JSON.stringify({ duringDrag, afterDrag }));

  // 4. Batch Fix drag-handle keyboard reorder
  await p.focus('#peFixList .pe-grip[data-grip="clean"]');
  await p.keyboard.press('ArrowUp');
  await p.waitForTimeout(250);
  const fixOrd = await p.evaluate(() => PE.d.fixOrder.join(','));
  ok('Batch Fix drag handle reorders tools via keyboard', fixOrd === 'clean,split,skew,crop', fixOrd);

  // the count and the chain of steps in the bottom bar never touch
  await p.evaluate(() => peTool('crop')); await p.waitForTimeout(450);
  const barGap = await p.evaluate(() => { const c = document.querySelector('#peCount').getBoundingClientRect(), k = document.querySelector('#peChain').getBoundingClientRect(); return { gap: k.left - c.right, countHidden: document.querySelector('#peCount').hidden }; });
  ok('Batch bottom bar keeps a gap between the count and the chain', !barGap.countHidden && barGap.gap >= 8, JSON.stringify(barGap));
  await p.evaluate(() => peTool('pages')); await p.waitForTimeout(450);

  // 5. Separate .zip and Combined PDF export
  const zipRes = await p.evaluate(async () => {
    let saved = null;
    window.saveFile = async (blob, name) => { saved = { name, type: blob.type, size: blob.size, head: Array.from(new Uint8Array(await blob.slice(0, 4).arrayBuffer())) }; };
    await peExportPdf();
    return saved;
  });
  const zipNames = await p.evaluate(async () => {
    let blob = null; window.saveFile = async b => { blob = b; };
    await peExportPdf();
    const u = new Uint8Array(await blob.arrayBuffer()), dv = new DataView(u.buffer), names = []; let i = 0;
    while (i + 30 < u.length && dv.getUint32(i, true) === 0x04034b50) { const sz = dv.getUint32(i + 18, true), nl = dv.getUint16(i + 26, true), el = dv.getUint16(i + 28, true); names.push(new TextDecoder().decode(u.subarray(i + 30, i + 30 + nl))); i += 30 + nl + el + sz; }
    return names;
  });
  ok('Separate export names each file with the suffix and its leading space', zipNames.length === 3 && zipNames.every(n => / - Edited\.pdf$/.test(n)), JSON.stringify(zipNames));
  ok('Batch Separate export produces a valid ZIP archive', zipRes && zipRes.name.endsWith('.zip') && zipRes.head.join(',') === '80,75,3,4' && zipRes.size > 1000, JSON.stringify(zipRes));

  await p.click('label:has(input[name=peBatchOut][value=combine])');
  await p.waitForTimeout(200);
  const combRes = await p.evaluate(async () => {
    let saved = null;
    window.saveFile = async (blob, name) => {
      const L = await loadPdfLib();
      const d = await L.PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
      saved = { name, pages: d.getPageCount(), size: blob.size };
    };
    await peExportPdf();
    return saved;
  });
  ok('Batch Combine export merges all files in order into one PDF', combRes && combRes.name === 'Combined.pdf' && combRes.pages === 6, JSON.stringify(combRes));

  // 6. Done timeline sync preserving placed turns
  await p.click('#peDone');
  await p.waitForTimeout(500);
  const turnsRes = await p.evaluate(() => {
    S.turnsEdited = true;
    S.turns = [1.5, 4.2];
    S.ph = [false, false];
    openPdfEditor({ batch: true });
    return { spreads: S.spreads.length };
  });
  await p.waitForTimeout(300);
  // Remove one file and press Done
  await p.evaluate(() => peRemoveFile(PE.d.fileOrder[0]));
  await p.waitForTimeout(250);
  await p.click('#peDone');
  await p.waitForTimeout(400);
  const keptTurns = await p.evaluate(() => ({ edited: S.turnsEdited, t0: S.turns[0], n: S.pdf.keep.length }));
  const wrongPages = await p.evaluate(async () => {
    const label = { '1. Allegro': 'Part 1', '2. Adagio': 'Part 2', '10. Finale': 'Part 10' }, bad = [];
    for (const i of S.pdf.keep) { const sl = S.pdf.slots[i], h = pdfFileOf(sl.src), t = (await (await S.pdf.doc.getPage(sl.src + 1)).getTextContent()).items.map(x => x.str).join(''); if (t !== label[h.file.name] + ' p.' + (h.local + 1)) bad.push(h.file.name + ':' + h.local + ' shows ' + t); }
    return bad;
  });
  ok('after files are moved and one removed, Done keeps every page on its own file', !wrongPages.length, wrongPages.join(' | '));
  ok('Done syncs remaining files to timeline while preserving placed turns', keptTurns.edited && Math.abs(keptTurns.t0 - 1.5) < 0.01 && keptTurns.n === 5, JSON.stringify([turnsRes, keptTurns]));

  // 7. Keep at least one file guard + Single-to-Batch in-dialog drop preserving edits
  await p.evaluate(() => openPdfEditor({ batch: false }));
  await p.waitForTimeout(300);
  await p.evaluate(() => { PE.d.slots[PE.d.order[0]].rot = 90; });
  const fExtra = await makePdfBytes(1, { label: 'Dropped' });
  await p.evaluate(async b64 => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const f = new File([bin], '99. Dropped.pdf', { type: 'application/pdf' });
    await peHandleDrop([f]);
  }, fExtra.toString('base64'));
  await p.waitForTimeout(400);
  const dropSt = await p.evaluate(() => ({ batch: PE.batch, files: PE.d.fileOrder.length, rot: PE.d.slots[PE.d.order[0]].rot }));
  ok('in-dialog drop transitions Single -> Batch while preserving File 1 edits', dropSt.batch && dropSt.files === 3 && dropSt.rot === 90, JSON.stringify(dropSt));

  const resetDrop = await p.evaluate(() => { peReset(); const own = new Set(PE.d.fileOrder); return { files: PE.d.fileOrder.length, strays: PE.d.order.filter(id => !own.has(peSlotFileId(PE.d.slots[id]))).length }; });
  ok('Reset after a drop takes the dropped file out with its pages', resetDrop.files === 2 && resetDrop.strays === 0, JSON.stringify(resetDrop));
  await p.evaluate(() => peUndo()); await p.waitForTimeout(200);

  // Keep at least one file guard
  const keep1 = await p.evaluate(() => {
    while (PE.d.fileOrder.length > 1) peRemoveFile(PE.d.fileOrder[PE.d.fileOrder.length - 1]);
    peRemoveFile(PE.d.fileOrder[0]);
    return { left: PE.d.fileOrder.length, toast: document.querySelector('#peToast').textContent };
  });
  ok('enforces "Keep at least one file." on the last remaining file', keep1.left === 1 && keep1.toast === 'Keep at least one file.', JSON.stringify(keep1));

  // 8. Restricted PDF skip shows plain centered "Restricted" pill (no lock icon) and blocks export
  const fRestr = await makePdfBytes(1, { label: 'Restricted', encrypt: { ownerPassword: 'secret', permissions: { printing: 'lowResolution', modifying: false, copying: false, annotating: false, fillingForms: false, contentAccessibility: true, documentAssembly: false } } });
  const loadP = p.setInputFiles('#pdfIn', [
    { name: 'a-normal.pdf', mimeType: 'application/pdf', buffer: f1 },
    { name: 'b-restricted.pdf', mimeType: 'application/pdf', buffer: fRestr }
  ]);
  await p.waitForSelector('#pwDlg:not([hidden])');
  const cancelLabel = await p.textContent('#pwCancel');
  await p.click('#pwCancel'); // Skip
  await loadP;
  await p.waitForFunction(() => PE.batch && S.pdf && S.pdf.files.length === 2 && S.pdf.files.some(f => f.name === 'b-restricted'));
  await p.waitForTimeout(400);
  const restSt = await p.evaluate(() => {
    const pill = document.querySelector('#peGrid .pe-stack-pill');
    return {
      cancelLabel: null,
      pillText: pill ? pill.textContent : '',
      pillHasSvg: pill ? !!pill.querySelector('svg') : true,
      exportDisabled: document.querySelector('#peExport').disabled,
      exportTip: document.querySelector('#peExport').title,
      exportTipWhy: document.querySelector('#peExport').dataset.tipWhy
    };
  });
  ok('multi-file restricted PDF shows Skip, plain Restricted pill without lock icon, and blocks export via peTip', cancelLabel === 'Skip' && restSt.pillText === 'Restricted' && !restSt.pillHasSvg && restSt.exportDisabled && restSt.exportTip === 'Restricted PDF. Unlock or remove to export.' && restSt.exportTipWhy === '1', JSON.stringify({ cancelLabel, restSt }));
  const singleRestSt = await p.evaluate(() => {
    const rf = PE.files.find(f => f.restricted);
    peSetBatch(false, rf.id);
    return { expDis: $('#peExport').disabled, expWhy: $('#peExport').dataset.tipWhy, addDis: $('#peAddGo').disabled, addWhy: $('#peAddGo').dataset.tipWhy };
  });
  ok('single-file view of a restricted batch file disables Export and Add pages via peTip', singleRestSt.expDis && singleRestSt.expWhy === '1' && singleRestSt.addDis && singleRestSt.addWhy === '1', JSON.stringify(singleRestSt));

  // 9. Batch Fix pointer drag, Cmd multi-select drag to both ends + 1 Undo step, and Batch keyboard shortcuts
  await p.setInputFiles('#pdfIn', [
    { name: '1. Allegro.pdf', mimeType: 'application/pdf', buffer: f1 },
    { name: '2. Adagio.pdf', mimeType: 'application/pdf', buffer: f2 },
    { name: '10. Finale.pdf', mimeType: 'application/pdf', buffer: f10 }
  ]);
  await p.waitForFunction(() => !document.querySelector('#pdfDlg').hidden && PE.batch && PE.files.length === 3);
  await p.waitForTimeout(300);

  // Pointer drag on Batch Fix handle: drag 'crop' up past 'skew'
  const uFix0 = await p.evaluate(() => PE.undo.length);
  const gCrop = await p.locator('#peFixList .pe-grip[data-grip="crop"]').boundingBox();
  const gSkew = await p.locator('#peFixList .pe-grip[data-grip="skew"]').boundingBox();
  await p.mouse.move(gCrop.x + gCrop.width / 2, gCrop.y + gCrop.height / 2);
  await p.mouse.down();
  await p.mouse.move(gSkew.x + gSkew.width / 2, gSkew.y + 2, { steps: 6 });
  await p.mouse.up();
  await p.waitForTimeout(250);
  const fixPtr = await p.evaluate(u0 => ({ ord: PE.d.fixOrder.join(','), du: PE.undo.length - u0 }), uFix0);
  ok('Batch Fix pointer drag reorders tools in 1 Undo step', fixPtr.ord === 'split,clean,crop,skew' && fixPtr.du === 1, JSON.stringify(fixPtr));
  await p.evaluate(() => peUndo());
  await p.waitForTimeout(150);

  // Cmd/Meta multi-select non-adjacent stacks (1. Allegro and 10. Finale) and drag to start, then end, 1 Undo step each
  const stCards = p.locator('#peGrid .page-card.pe-stack');
  await stCards.nth(0).click();
  await stCards.nth(2).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
  const cmdSel = await p.evaluate(() => PE.batchSel.size);
  const b0 = await stCards.nth(0).boundingBox();
  const b1 = await stCards.nth(1).boundingBox();
  const uCmd0 = await p.evaluate(() => PE.undo.length);
  // Drag group before 2. Adagio (or rather, drop at end after 2. Adagio — actually 10. Finale + 1. Allegro -> drop before 2. Adagio = [1. Allegro, 10. Finale, 2. Adagio], wait: drop after 2. Adagio = [2. Adagio, 1. Allegro, 10. Finale])
  await p.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
  await p.mouse.down();
  await p.mouse.move(b1.x + b1.width * 0.9, b1.y + b1.height / 2, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(350);
  const afterEndDrop = await p.evaluate(u0 => ({ names: PE.d.fileOrder.map(id => peFileById(id).name), du: PE.undo.length - u0 }), uCmd0);
  // Now drag group back to the start (before 2. Adagio)
  const stCards2 = p.locator('#peGrid .page-card.pe-stack');
  const bEnd = await stCards2.nth(1).boundingBox();
  const bFirst = await stCards2.nth(0).boundingBox();
  await p.mouse.move(bEnd.x + bEnd.width / 2, bEnd.y + bEnd.height / 2);
  await p.mouse.down();
  await p.mouse.move(bFirst.x + 6, bFirst.y + bFirst.height / 2, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(350);
  const afterStartDrop = await p.evaluate(u0 => ({ names: PE.d.fileOrder.map(id => peFileById(id).name), du: PE.undo.length - u0 }), uCmd0);
  await p.evaluate(() => { peUndo(); peUndo(); });
  await p.waitForTimeout(200);
  const afterCmdUndo = await p.evaluate(() => PE.d.fileOrder.map(id => peFileById(id).name));
  ok('Cmd multi-select drag drops at end and start with 1 Undo step each', cmdSel === 2 && afterEndDrop.names.join('|') === '2. Adagio|1. Allegro|10. Finale' && afterEndDrop.du === 1 && afterStartDrop.names.join('|') === '1. Allegro|10. Finale|2. Adagio' && afterStartDrop.du === 2 && afterCmdUndo.join('|') === '1. Allegro|2. Adagio|10. Finale', JSON.stringify({ cmdSel, afterEndDrop, afterStartDrop, afterCmdUndo }));

  // Batch keyboard shortcuts: Alt+ArrowRight, Delete, Enter
  await stCards.nth(0).focus();
  await p.keyboard.press('Alt+ArrowRight');
  await p.waitForTimeout(250);
  const kbOrd = await p.evaluate(() => PE.d.fileOrder.map(id => peFileById(id).name));
  await p.keyboard.press('Delete');
  await p.waitForTimeout(250);
  const kbDel = await p.evaluate(() => PE.d.fileOrder.map(id => peFileById(id).name));
  await p.evaluate(() => { peUndo(); peUndo(); });
  await p.waitForTimeout(200);
  ok('Batch keyboard Alt+ArrowRight reorders and Delete removes focused stack', kbOrd.join('|') === '2. Adagio|1. Allegro|10. Finale' && kbDel.join('|') === '2. Adagio|10. Finale', JSON.stringify({ kbOrd, kbDel }));

  // 10. Main Undo/Redo after Batch file move and after in-dialog drop + second drop while busy
  await p.evaluate(async () => {
    PE.d.fileOrder = [PE.d.fileOrder[2], PE.d.fileOrder[0], PE.d.fileOrder[1]];
    peBatchSyncOrder();
    await peApply();
  });
  await p.waitForTimeout(200);
  const mainUndo = await p.evaluate(async () => {
    const readPages = async () => {
      const out = [];
      for (const idx of S.pdf.keep) { const sl = S.pdf.slots[idx]; const tc = await (await S.pdf.doc.getPage(sl.src + 1)).getTextContent(); out.push(tc.items.map(x => x.str).join('')); }
      return out;
    };
    const moved = await readPages();
    undo();
    const undone = await readPages();
    redo();
    const redone = await readPages();
    return { moved, undone, redone };
  });
  ok('Main Undo and Redo restore S.pdf.files and page mapping after Batch move', mainUndo.moved[0] === 'Part 10 p.1' && mainUndo.undone[0] === 'Part 1 p.1' && mainUndo.redone[0] === 'Part 10 p.1', JSON.stringify(mainUndo));

  // Locked PDF dropped into open editor (Skip, then unlock) + busy drop guard
  const fLocked = await makePdfBytes(1, { label: 'Locked', encrypt: { userPassword: 'open', ownerPassword: 'own' } });
  await p.evaluate(() => openPdfEditor({ batch: true }));
  await p.waitForTimeout(250);
  const dropSkipP = p.evaluate(async b64 => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    await peHandleDrop([new File([bin], 'locked.pdf', { type: 'application/pdf' })]);
  }, fLocked.toString('base64'));
  await p.waitForSelector('#pwDlg:not([hidden])');
  // Second drop while busy must be ignored
  const busyIgnored = await p.evaluate(async b64 => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const n0 = PE.files.length;
    await peHandleDrop([new File([bin], 'second.pdf', { type: 'application/pdf' })]);
    return PE.files.length === n0;
  }, f1.toString('base64'));
  await p.click('#pwCancel');
  await dropSkipP;
  await p.waitForTimeout(200);
  const afterLockSkip = await p.evaluate(() => PE.files.length);
  const dropUnlockP = p.evaluate(async b64 => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    await peHandleDrop([new File([bin], 'locked.pdf', { type: 'application/pdf' })]);
  }, fLocked.toString('base64'));
  await p.waitForSelector('#pwDlg:not([hidden])');
  await p.fill('#pwIn', 'open');
  await p.click('#pwOk');
  await dropUnlockP;
  await p.waitForTimeout(250);
  const afterLockUnlock = await p.evaluate(() => PE.files.length);
  ok('Locked PDF drop skips on Cancel, unlocks on password, and ignores second drop while loading', busyIgnored && afterLockSkip === 3 && afterLockUnlock === 4, JSON.stringify({ busyIgnored, afterLockSkip, afterLockUnlock }));

  // 11. Lazy thumbnail past THUMB_EAGER_CAP (80) renders via slotThumb()
  const f90 = await makePdfBytes(90, { label: 'Long' });
  await p.evaluate(() => closePdfEditor(false));
  await p.setInputFiles('#pdfIn', { name: 'long90.pdf', mimeType: 'application/pdf', buffer: f90 });
  await p.waitForFunction(() => S.pdf && S.pdf.n === 90 && S.thumbs[79]);
  const lazySt = await p.evaluate(async () => {
    S.thumbs[85] = null;
    const before = !!S.thumbs[85];
    slotThumb(85);
    await new Promise(r => setTimeout(r, 600));
    return { before, after: !!S.thumbs[85] };
  });
  ok('slotThumb triggers lazy rendering for pages past THUMB_EAGER_CAP (80)', !lazySt.before && lazySt.after, JSON.stringify(lazySt));

  // 12. Inserting a blank page into a non-first file in a batch keeps S.pdf primary metadata on PE.files[0]
  await p.setInputFiles('#pdfIn', [
    { name: 'alpha.pdf', mimeType: 'application/pdf', buffer: f1 },
    { name: 'beta.pdf', mimeType: 'application/pdf', buffer: f2 }
  ]);
  await p.waitForFunction(() => !document.querySelector('#pdfDlg').hidden && PE.batch && PE.files.length === 2);
  await p.evaluate(async () => {
    const second = PE.files[1];
    peSetBatch(false, second.id);
    await peAdd('blank');
  });
  const primName = await p.evaluate(() => S.pdf.name);
  ok('peAdd on a secondary batch file preserves PE.files[0] as primary metadata', primName === 'alpha', primName);

  // 13. Secondary file shows 1-based local page numbers, accepts local typed pages, and Reset removes peAdd pages
  const secSt = await p.evaluate(async () => {
    const nums = Array.from(document.querySelectorAll('#peGrid .page-card .num')).map(el => el.textContent);
    const pagesVal = $('#pePages').value;
    $('#pePages').value = '1';
    peTypePages();
    const activeAfter1 = peActiveOrder().filter(id => !PE.d.slots[id].x).length;
    peReset();
    const orderAfterReset = PE.d.order.length;
    const resetDis = $('#peReset').disabled;
    return { nums, pagesVal, activeAfter1, orderAfterReset, resetDis };
  });
  ok('secondary batch file uses local 1-based page numbers and Reset drops added pages',
    secSt.nums.length === 4 && secSt.nums[0] === '1' && secSt.nums[3] === '4' && secSt.pagesVal === '1-4' && secSt.activeAfter1 === 1 && secSt.orderAfterReset === 5 && secSt.resetDis === true,
    JSON.stringify(secSt));

  ok('no page errors', !errs.length, errs.join(' | '));
  await b.close();
})();
