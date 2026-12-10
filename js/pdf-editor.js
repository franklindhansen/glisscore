'use strict';
/* ====================================================================
   PDF Editor
   Like the Audio Editor it works on a draft: Undo, Redo and Reset belong to the draft, Done applies it to the video in one step
   (the main Undo can take it back), and Cancel throws it away. The pages are the recipe described above.
   ==================================================================== */
const PE_PROT_DEFAULT = { on: false, lock: 'edit', pw1: '', pw2: '', printing: 'highResolution', changes: 'none', copy: false, a11y: true };
const PE_FIX_DEFAULT = ['split', 'clean', 'skew', 'crop'];
const PE = { d: null, undo: [], redo: [], drag: null, pending: null, hold: 0, focusId: null, mode: 'pages', batch: false, files: [], activeFileId: null, batchSel: new Set(), batchAnchor: null, batchSkip: {}, wmMusicRun: 0 };
const peCopyProt = p => Object.assign({}, PE_PROT_DEFAULT, p || {});
const peSnap = () => {
  const c = peCopy(PE.d);
  c.fileOrder = (PE.d.fileOrder || PE.files.map(f => f.id)).slice();
  c.fixOrder = (PE.d.fixOrder || PE_FIX_DEFAULT).slice();
  c.batchOut = PE.d.batchOut || 'separate';
  c.batchName = PE.d.batchName != null ? PE.d.batchName : ' - Edited';
  c.batchSort = PE.d.batchSort || 'name-asc';
  c.protect = peCopyProt(PE.d.protect);
  return c;
};
const peFileById = id => PE.files.find(f => f.id === id) || null;
const peSlotFileId = sl => { const hit = sl && pdfFileOf(sl.src, PE.files); return hit ? hit.file.id : (PE.files[0] && PE.files[0].id); };
const peActiveOrder = () => {
  if (!PE.d) return [];
  if (!PE.batch && PE.files.length > 1 && PE.activeFileId != null) return PE.d.order.filter(id => peSlotFileId(PE.d.slots[id]) === PE.activeFileId);
  return PE.d.order;
};
const peIncluded = () => peActiveOrder().filter(id => !PE.d.slots[id].x).length;
const peBaseN = () => PE.addBase ? PE.addBase.n : S.pdf.n;
const peBaseSlotIds = () => {
  if (!PE.addBase || !PE.addBase.files) return Array.from({ length: S.pdf.n }, (_, i) => i);
  const out = [];
  PE.addBase.files.forEach(f0 => {
    const fc = peFileById(f0.id); if (!fc) return;
    const lim = Math.min(f0.n, fc.n);
    for (let i = 0; i < lim; i++) out.push(fc.offset + i);
  });
  return out;
};
const peLocalNum = sl => {
  if (!sl) return 1;
  if (typeof PE !== 'undefined' && PE.d && !PE.batch && PE.files && PE.files.length > 1 && PE.activeFileId != null) {
    const af = peFileById(PE.activeFileId);
    if (af) return sl.src - af.offset + 1;
  }
  return sl.src + 1;
};
const peIsIdentity = () => {
  const d = PE.d; if (!d) return true;
  if (d.protect && d.protect.on) return false;
  if (d.fixOrder && d.fixOrder.join() !== PE_FIX_DEFAULT.join()) return false;
  if (PE.addBase && PE.addBase.fileOrder && d.fileOrder && d.fileOrder.join() !== PE.addBase.fileOrder.join()) return false;
  const base = identityRecipe(S.pdf ? S.pdf.n : peBaseN());
  base.order = peBaseSlotIds();
  return recipeSig(d) === recipeSig(base);
};
function pePush() { PE.undo.push(peSnap()); if (PE.undo.length > 80) PE.undo.shift(); PE.redo = []; }
const PE_HIST = histPanel({ btn: 'peHistBtn', pop: 'peHist', list: 'peHistList', foot: 'peHistFoot', sum: 'peHistSum', sub: 'peHistSub', no: 'peHistNo', go: 'peHistGo', first: 'Opened',
  states: () => PE.undo.concat([PE.d], PE.redo.slice().reverse()), cur: () => PE.undo.length, label: peStepLabel, can: () => !!(PE.d && (PE.undo.length || PE.redo.length)),
  apply: t => { const st = PE.undo.concat([PE.d], PE.redo.slice().reverse()); PE.undo = st.slice(0, t); PE.redo = st.slice(t + 1).reverse(); PE.d = st[t]; peSyncFixDom(); peRender(true); } });
function peUndo() { const s = PE.undo.pop(); if (!s) return; PE.redo.push(peSnap()); PE.d = s; PE.rzPend = undefined; PE.rzShape = undefined; PE.wmSel = null; peSyncFixDom(); peRender(true); }
function peRedo() { const s = PE.redo.pop(); if (!s) return; PE.undo.push(peSnap()); PE.d = s; PE.rzPend = undefined; PE.rzShape = undefined; peSyncFixDom(); peRender(true); }
function peReset() {
  if (peIsIdentity() && !PE.hand.size) return;
  pePush();
  const base = identityRecipe(S.pdf.n);
  base.fileOrder = (PE.addBase && PE.addBase.fileOrder ? PE.addBase.fileOrder.filter(id => peFileById(id)) : PE.files.map(f => f.id));
  if (!base.fileOrder.length) base.fileOrder = PE.files.map(f => f.id);
  { const own = new Set(base.fileOrder), keepIds = peBaseSlotIds(); base.order = keepIds.filter(id => own.has(peSlotFileId(base.slots[id]))); }          // a file dropped in or pages inserted since the editor opened go out with Reset
  base.fixOrder = PE_FIX_DEFAULT.slice();
  base.batchOut = 'separate'; base.batchName = ' - Edited'; base.batchSort = 'name-asc';
  base.protect = peCopyProt(null);
  PE.d = base; PE.hand.clear(); PE.handLast = null; PE.batchSel.clear(); PE.batchSkip = {};
  peSyncFixDom(); peRender(true);
  if (PE.mode === 'crop') { peCropPaintAll(); if (PE.one != null) peOneFrame(); peActs(); }
}          // the frames you drew in Manual go too, so the boxes return to their starting place
/* a playful line takes the place of an editor's usual instructions, then is typed over by them and they stay */
function edLead(which, quip, once, hold) {
  hold = hold || 4800;
  const el = $('#' + which + 'Lead'), key = 'glisscore.quip.' + which, tok = el._tok = (el._tok || 0) + 1;
  const normal = el.dataset.normal || (el.dataset.normal = el.textContent);
  el.textContent = normal; el.style.minHeight = ''; el.classList.remove('quip');
  if (once) { try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch (e) {} }
  el.style.minHeight = el.offsetHeight + 'px';           // the line never changes the dialog's size while it is being typed
  el.textContent = quip; el.classList.add('quip');
  const done = () => { if (el._tok === tok) { el.textContent = normal; el.classList.remove('quip'); el.style.minHeight = ''; } };
  if (!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    setTimeout(() => {
      if (el._tok !== tok) return;
      let n = quip.length, m = 0, typing = false;
      const step = () => {
        if (el._tok !== tok) return;
        if (!typing) { n -= 2; el.textContent = quip.slice(0, Math.max(0, n)); if (n <= 0) { typing = true; el.classList.remove('quip'); } setTimeout(step, 16); }
        else { m += 2; el.textContent = normal.slice(0, m); if (m >= normal.length) { done(); return; } setTimeout(step, 14); }
      };
      step();
    }, hold);
  } else setTimeout(done, hold);
}
function openPdfEditor(opts) {
  if (!S.pdf) return;
  peClearStatus();
  const wantBatch = !!(opts && opts.batch);
  if (!S.pdf.files || !S.pdf.files.length) {
    S.pdf.files = [{ id: PDF_FILE_ID++, file: S.pdf.file, name: S.pdf.name, doc: S.pdf.doc, n: S.pdf.n, offset: 0, pw: S.pdf.pw, ph: S.pdf.ph, aspect0: S.pdf.aspect0, locked: !!S.pdf.locked, restricted: !!S.pdf.restricted, enc: !!S.pdf.enc, pass: '', ownerPass: '', wmMeta: null, wmOcgId: null, ocgPromise: null, lastModified: (S.pdf.file && S.pdf.file.lastModified) || 0 }];
  }
  if (!S.pdf.pool) S.pdf.pool = new Set(S.pdf.files.map(f => f.doc).filter(Boolean));
  PE.addedDocs = new Set();
  PE.files = S.pdf.files.map(f => Object.assign({}, f, { done: false }));
  PE.activeFileId = (opts && opts.fileId) || PE.files[0].id;
  PE.addBase = { pdfObj: S.pdf, files: S.pdf.files.map(f => Object.assign({}, f)), fileOrder: S.pdf.files.map(f => f.id), file: S.pdf.file, doc: S.pdf.doc, n: S.pdf.n, thumbs: S.thumbs.slice(), gen: S.pdf.gen || 0 };
  PE.d = recipeOf();
  {
    const seenF = [], seenSet = new Set();
    PE.d.order.forEach(id => { const fid = peSlotFileId(PE.d.slots[id]); if (fid != null && !seenSet.has(fid)) { seenSet.add(fid); seenF.push(fid); } });
    PE.files.forEach(f => { if (!seenSet.has(f.id)) { seenSet.add(f.id); seenF.push(f.id); } });
    PE.d.fileOrder = seenF;
  }
  PE.d.fixOrder = (S.pdf.fixOrder || PE_FIX_DEFAULT).slice();
  PE.d.batchOut = 'separate'; PE.d.batchName = ' - Edited'; PE.d.batchSort = 'name-asc';
  PE.d.protect = peCopyProt(S.pdf.protect);
  PE.batch = wantBatch; PE.batchSel = new Set(); PE.batchAnchor = null; PE.batchSkip = {};
  PE.splitSaid = ''; PE.cropFull = false; PE.waiting = false; PE.toastOn = false; PE.wmSel = null; PE.wipeShown = false; PE.undo = []; PE.redo = []; PE.drag = null; PE.pending = null; PE.mode = 'pages'; PE.view = 'pages'; PE.skewSeen = new Map(); PE.one = null; PE.oneSig = ''; PE.oneEr = ''; PE.erOn = false; PE.orig = true; PE.rzCustom = false; PE.rzPend = undefined; PE.rzShape = undefined; PE.chromed = false; PE.skip = new Set(); PE.splitSel = null; PE.cropMode = 'auto'; PE.hand = new Map(); PE.manTicks = false; PE.manSkip = null; PE.autoSkip = null; PE.handLast = null; PE.busy = false; PE.raw = new Map(); PE.full = new Map(); PE.cl = { bg: 1, sp: 1 }; PE.rawOne = null; PE.posWas = new Map(); PE.zm = { z: 1, x: 0, y: 0 }; PE.zmFor = null; peWipeSet(0.5);
  [['peClBg', 1], ['peClSp', 1]].forEach(([n, v]) => document.querySelectorAll('input[name=' + n + ']').forEach(r => { r.checked = +r.value === v; }));
  document.querySelectorAll('input[name=peCropMode]').forEach(r => { r.checked = r.value === 'auto'; });
  document.querySelectorAll('#peBand .pe-tv').forEach(v => { v.hidden = v.dataset.tool !== 'pages'; v.classList.remove('sliding'); });
  peSyncFixDom();
  peApplyBatchChrome(wantBatch, false);
  sheetShow($('#pdfDlg')); peRender(false); peTopFit(); peRailSel(false); $('#peDone').focus({ preventScroll: true });
  if (!PE.fitBound) { PE.fitBound = true; let t = 0; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (PE.d) { peTopFit(); peRailSel(false); peState(); } }, 120); }); window.addEventListener('resize', () => { if (PE.d && PE.one != null) peOneFit(); }); }  // peState: the bar's count is worded by the window's width (short on a phone), so it is worded again on resize
  if (!wantBatch) edIntro('pe');
  if (PE.d.wm && PE.d.wm.on && PE.d.wm.musicOnly) peWmEnsureMusic();
}
/* Seamless FLIP title animation between "PDF Editor" and "PDF Batch Editor" (compositor-only transform + opacity) */
function peTitleAnim(toBatch) {
  const row = $('.pe-title-row'), back = $('#peBatchBack'), batchSp = $('.pe-t-batch'), edSp = $('.pe-t-ed');
  if (!row || !back || !batchSp || !edSp) return;
  row.querySelectorAll('.pe-title-ghost').forEach(g => g.remove());
  [back, batchSp, edSp].forEach(el => { if (el.getAnimations) el.getAnimations().forEach(a => a.cancel()); });
  const calm = reducedMotion() || !edSp.animate;
  if (calm) { back.hidden = !toBatch; batchSp.hidden = !toBatch; return; }
  const rowR = row.getBoundingClientRect(), ed0 = edSp.getBoundingClientRect();
  if (toBatch) {
    back.hidden = false; batchSp.hidden = false;
    const ed1 = edSp.getBoundingClientRect(), dx = ed0.left - ed1.left;
    const o = { duration: AE_MOVE_MS, easing: EASE_OUT };
    if (Math.abs(dx) > 0.5) edSp.animate([{ transform: 'translateX(' + dx + 'px)' }, { transform: 'none' }], o);
    back.animate([{ opacity: 0, transform: 'translateX(-12px)' }, { opacity: 1, transform: 'none' }], o);
    batchSp.animate([{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }], o);
  } else {
    const rb0 = back.getBoundingClientRect(), bt0 = batchSp.getBoundingClientRect();
    const mkGhost = (el, r) => {
      const g = el.cloneNode(true); g.removeAttribute('id'); g.classList.add('pe-title-ghost'); g.setAttribute('aria-hidden', 'true');
      g.style.left = (r.left - rowR.left) + 'px'; g.style.top = (r.top - rowR.top) + 'px'; g.style.width = r.width + 'px'; g.style.height = r.height + 'px';
      if (el === batchSp) { const cs = getComputedStyle(el); g.style.font = cs.font; g.style.color = cs.color; g.style.lineHeight = cs.lineHeight; }
      row.appendChild(g); return g;
    };
    const gb = rb0.width ? mkGhost(back, rb0) : null, gt = bt0.width ? mkGhost(batchSp, bt0) : null;
    back.hidden = true; batchSp.hidden = true;
    const ed1 = edSp.getBoundingClientRect(), dx = ed0.left - ed1.left;
    const o = { duration: AE_MOVE_MS, easing: EASE_OUT };
    if (Math.abs(dx) > 0.5) edSp.animate([{ transform: 'translateX(' + dx + 'px)' }, { transform: 'none' }], o);
    [gb, gt].filter(Boolean).forEach(g => { const a = g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: Math.round(AE_MOVE_MS * 0.55), easing: EASE_OUT, fill: 'forwards' }); a.onfinish = a.oncancel = () => g.remove(); });
  }
}
function peApplyBatchChrome(on, animate) {
  const dlg = $('#pdfDlg'), dimTab = document.querySelector('#peRail .pe-tab[data-tool="dim"]');
  dlg.classList.toggle('batch', !!on);
  $('#peBatchBtn').hidden = !!on;
  if (animate) peTitleAnim(!!on); else { $('#peBatchBack').hidden = !on; $('.pe-t-batch').hidden = !on; }
  const lead = $('#peLead');
  if (lead) { edLeadStop('pe'); lead.textContent = on ? tx('pe.batch.sub') : (lead.dataset.normal || 'Arrange, fix, and finish your pages.'); }
  const addSub = $('#peAddSub');
  if (addSub) addSub.textContent = on ? tx('pe.batch.arrange.sub') : 'Drag to reorder. Click to leave out.';
  const sCards = $('#peViewAdd .pe-cards'), bCards = $('#peBatchCards');
  if (sCards) sCards.hidden = !!on;
  if (bCards) bCards.hidden = !on;
  if (dimTab) dimTab.hidden = !!on;
  document.querySelectorAll('#peFixList .pe-grip').forEach(g => { g.hidden = !on; });
  const expSpan = $('#peExport span');
  if (expSpan) expSpan.textContent = on ? (PE.d && PE.d.batchOut === 'combine' ? 'Export PDF' : 'Export PDFs') : 'Export PDF';
  // Crop Manual is locked in Batch mode
  const handRadio = document.querySelector('input[name=peCropMode][value=hand]');
  if (handRadio) {
    const lab = handRadio.closest('label');
    if (on) {
      if (PE.cropMode === 'hand') { PE.cropMode = 'auto'; const autoR = document.querySelector('input[name=peCropMode][value=auto]'); if (autoR) autoR.checked = true; }
      lab.classList.add('dim'); handRadio.setAttribute('aria-disabled', 'true'); lab.title = tx('pe.why.crop.manual');
    } else {
      lab.classList.remove('dim'); handRadio.removeAttribute('aria-disabled'); lab.removeAttribute('title');
    }
  }
}
function peSetBatch(on, fileId) {
  if (!PE.d) return;
  on = !!on;
  if (on && PE.mode === 'dim') {
    // Switching to Batch while on Dim: fall back to Arrange before hiding Dim
    PE.one = null; PE.oneAuto = false; PE.erOn = false;
    PE.mode = 'pages'; PE.view = 'pages';
    $('#peWin').dataset.mode = 'pages';
    document.querySelectorAll('#peBand .pe-tv').forEach(v => { v.hidden = v.dataset.tool !== 'pages'; v.classList.remove('sliding'); });
    document.querySelectorAll('#peRail .pe-tab').forEach(b => { const act = b.dataset.tool === 'pages'; b.classList.toggle('on', act); b.setAttribute('aria-pressed', String(act)); });
    $('#peRailName').textContent = 'Arrange';
    peBtnPlace(); peTopFit('pages');
  }
  if (on) {
    PE.one = null; PE.oneAuto = false; PE.erOn = false;
  } else if (fileId != null && peFileById(fileId)) {
    PE.activeFileId = fileId;
  } else if (!peFileById(PE.activeFileId) && PE.d.fileOrder && PE.d.fileOrder.length) {
    PE.activeFileId = PE.d.fileOrder[0];
  }
  PE.batch = on;
  peApplyBatchChrome(on, true);
  peTopFit(PE.mode);
  peRailSel(false);
  peRender(false);
}
function peSyncFixDom() {
  const list = $('#peFixList'); if (!list || !PE.d || !PE.d.fixOrder) return;
  PE.d.fixOrder.forEach(k => { const row = list.querySelector('.pe-tab-row[data-fix="' + k + '"]'); if (row) list.appendChild(row); });
}
function peFixReorder(key, dir) {
  if (!PE.d || !PE.batch) return;
  const ord = PE.d.fixOrder.slice(), i = ord.indexOf(key), j = i + dir;
  if (i < 0 || j < 0 || j >= ord.length) return;
  const list = $('#peFixList'), rows = Array.from(list.children), was = new Map(rows.map(r => [r, r.getBoundingClientRect()]));
  pePush();
  ord.splice(i, 1); ord.splice(j, 0, key); PE.d.fixOrder = ord;
  peSyncFixDom();
  if (!reducedMotion()) {
    Array.from(list.children).forEach(r => {
      const b = was.get(r), a = r.getBoundingClientRect(), dy = b ? b.top - a.top : 0;
      if (Math.abs(dy) > 0.5 && r.animate) r.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], peRollT());
    });
  }
  peRailSel(true); peState();
  $('#peLive').textContent = 'Moved ' + ({ split: 'Split spreads', clean: 'Clean', skew: 'Re-kilter', crop: 'Crop' }[key] || key) + ' to position ' + (j + 1) + ' of ' + ord.length;
}
function peBatchSyncOrder() {
  if (!PE.d || !PE.d.fileOrder) return;
  const byFile = new Map(); PE.d.fileOrder.forEach(fid => byFile.set(fid, []));
  PE.d.order.forEach(id => { const fid = peSlotFileId(PE.d.slots[id]); if (byFile.has(fid)) byFile.get(fid).push(id); });
  PE.d.order = PE.d.fileOrder.flatMap(fid => byFile.get(fid) || []);
}
function peBatchSort(kind) {
  if (!PE.d || !PE.batch || kind === 'manual') return;
  const ord = PE.d.fileOrder.slice(), cmp = (a, b) => (typeof AUD_COLL !== 'undefined' ? AUD_COLL.compare(a, b) : String(a).localeCompare(String(b)));
  ord.sort((ia, ib) => {
    const fa = peFileById(ia), fb = peFileById(ib); if (!fa || !fb) return 0;
    if (kind === 'name-asc') return cmp(fa.name, fb.name);
    if (kind === 'name-desc') return cmp(fb.name, fa.name);
    if (kind === 'mod-desc') return (fb.lastModified || 0) - (fa.lastModified || 0) || cmp(fa.name, fb.name);
    if (kind === 'mod-asc') return (fa.lastModified || 0) - (fb.lastModified || 0) || cmp(fa.name, fb.name);
    if (kind === 'pages') return fb.n - fa.n || cmp(fa.name, fb.name);
    return 0;
  });
  if (ord.join() === PE.d.fileOrder.join() && PE.d.batchSort === kind) return;
  pePush();
  PE.d.fileOrder = ord; PE.d.batchSort = kind; peBatchSyncOrder();
  peRender(true);
}
function peBatchChain() {
  const el = $('#peChain'); if (!el || !PE.d) return;
  const d = PE.d, steps = [];
  const names = { split: 'Split spreads', clean: 'Clean', skew: 'Re-kilter', crop: 'Crop' };
  const activeSlots = d.order.map(id => d.slots[id]).filter(s => s && !s.x);
  (d.fixOrder || PE_FIX_DEFAULT).forEach(k => {
    const on = k === 'split' ? activeSlots.some(s => s.half) : k === 'clean' ? activeSlots.some(peCleaned) : k === 'skew' ? activeSlots.some(peTilted) : activeSlots.some(s => s.crop && !s.half);
    if (on) steps.push('<b>' + names[k] + '</b>');
  });
  if (d.size) steps.push('<b>Re-size</b>');
  if (d.wm && d.wm.on && (d.wm.text || '').trim()) steps.push('<b>Watermark</b>');
  if (d.protect && d.protect.on) steps.push('<b>Protect</b>');
  el.innerHTML = steps.length ? 'Runs ' + steps.join(' → ') : 'No changes yet';
}
/* Resize is a tool too: pick a size and the whole document changes at once (pages are scaled up as far as they fit, never cut off). */
const peAspect = () => PE.d ? recipeAspect(PE.d) : S.pdf.aspect0;
function rzCurrent() { const z = PE.d && PE.d.size ? sizeDims(PE.d.size, S.pdf.aspect0) : [S.pdf.pw / 72, S.pdf.ph / 72]; return z; }
const rzShown = () => PE.rzPend !== undefined ? PE.rzPend : PE.d.size;          // the size picked but not yet applied, else the one the document has
const rzEach = () => PE.rzShape !== undefined ? PE.rzShape : !!PE.d.each;          // the shape choice picked but not yet applied, else the one the document has
const rzSame = (a, b) => (!a && !b) || !!(a && b && a.w === b.w && a.h === b.h);
function rzRefresh() {
  const grid = $('#peRzGrid'); if (!grid || !PE.d) return;
  const sh = rzShown(), cur = sh ? sizeDims(sh, S.pdf.aspect0) : [S.pdf.pw / 72, S.pdf.ph / 72], orig = !sh;
  const sel = orig ? 'orig' : (RZ_PRESETS.find(q => Math.abs(Math.min(q.w, q.h) - Math.min(sh.w, sh.h)) < 0.005 && Math.abs(Math.max(q.w, q.h) - Math.max(sh.w, sh.h)) < 0.005) || { k: 'custom' }).k;
  if (!grid.children.length) {
    const opt = (k, n, sub) => k === 'custom' ? '<div class="btn small rz-opt cu" data-k="custom" role="button" tabindex="0" aria-pressed="false"><span class="cu-in"><b class="cu-word">' + n + '</b><span class="cu-field" inert><input type="text" id="peRzW" inputmode="decimal" autocomplete="off" spellcheck="false" maxlength="4" aria-label="Width in inches"><span class="cu-unit" aria-hidden="true">×</span><input type="text" id="peRzH" inputmode="decimal" autocomplete="off" spellcheck="false" maxlength="4" aria-label="Height in inches"><span class="cu-unit">in</span></span></span></div>' : '<button type="button" class="btn small rz-opt" data-k="' + k + '" aria-pressed="false"><b>' + n + '</b><small>' + sub + '</small></button>';          // Custom is not a button: it holds the two blanks to type in
    grid.innerHTML = opt('orig', 'Original', '') + RZ_PRESETS.map(q => opt(q.k, q.n, rzNum(q.w) + ' × ' + rzNum(q.h))).join('') + opt('custom', 'Custom', '');
  }
  const nat = rzNum(S.pdf.pw / 72) + ' × ' + rzNum(S.pdf.ph / 72); grid.querySelector('[data-k=orig] small').textContent = nat;
  const on = PE.rzCustom ? 'custom' : sel; grid.querySelectorAll('.rz-opt').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === on)));
  const shape = $('#peRzShape'), each = rzEach();
  shape.querySelectorAll('input').forEach(r => { r.checked = (r.value === 'each') === each; });
  const cu = grid.querySelector('.cu'); cuOpen(cu, on === 'custom');
  if (sel === 'custom') PE.rzMem = { w: sh.w, h: sh.h };          // a custom size the document has (or an undo brings back) is the one remembered
  if (!cu.contains(document.activeElement)) { const m = PE.rzMem; $('#peRzW').value = m ? rzNum(m.w) : ''; $('#peRzH').value = m ? rzNum(m.h) : ''; }
}
function rzPick(size) { if (!PE.d || PE.busy) return; PE.rzPend = rzSame(size, PE.d.size) ? undefined : size; rzRefresh(); peActs(); }          // choosing only previews the choice; the Re-size button applies it
function rzPickShape(each) { if (!PE.d || PE.busy) return; PE.rzShape = each === !!PE.d.each ? undefined : each; rzRefresh(); peActs(); }
function peSetSize(size, each) {
  const d = PE.d; if (!d) return; PE.rzPend = undefined; PE.rzShape = undefined;
  if (rzSame(size, d.size) && each === !!d.each) { rzRefresh(); peActs(); return; }
  const before = rzCurrent(); pePush(); d.size = size; d.each = each; PE.rustle = true; peRender(true);
  const after = rzCurrent(); if (after[0] * after[1] > before[0] * before[1] * 1.01) edSay('pe', 'big');
}
function peRustle(grid) {                          // a quick wave runs down the pages so you can see the change land
  if (reducedMotion() || !grid.animate) return;
  Array.from(grid.children).forEach((c, i) => c.animate([{ opacity: 0.35, transform: 'translateY(-14px) scale(.9)' }, { opacity: 1, transform: 'translateY(3px) scale(1.02)', offset: .62 }, { opacity: 1, transform: 'none' }], { duration: 600, delay: i * 38, easing: EASE_OUT, fill: 'backwards' }));
}
/* the tool list: one tool at a time, each with its own window head (title, what it does, its buttons) and options above the pages */
const PE_TICK = new Set(['wm', 'split', 'clean', 'skew', 'crop']);          // in these the round tick means "this page gets the tool"
const peOrder = () => {
  const o = railOrder('#peRail [data-tool]:not([hidden])');
  if (o.length) return o;
  const all = ['pages', 'split', 'clean', 'skew', 'crop', 'dim', 'resize', 'wm', 'protect'];
  return PE.batch ? all.filter(t => t !== 'dim') : all;
};
const peTickMode = () => PE_TICK.has(PE.mode);
const peWmSel = id => PE.d.wm.on ? !PE.d.slots[id].nw : !PE.wmSel || PE.wmSel.has(id);          // the watermark's tick: where it is on, the page has it; before it is added, the page will get it
const peBatchFileTicked = (fid, mode) => {
  const f = peFileById(fid); if (!f || f.restricted) return false;
  const skip = PE.batchSkip[mode || PE.mode];
  return !(skip && skip.has(fid));
};
const peTicked = id => { const sl = PE.d.slots[id]; return !sl.x && (PE.mode === 'wm' ? peWmSel(id) : PE.mode === 'split' ? !!(PE.splitSel && PE.splitSel.has(id)) : !PE.skip.has(id)); };
const peNoTicks = m => m === 'dim' || m === 'protect';          // Dim and Protect have no ticks in the grid
const peTargets = () => {
  if (PE.batch) {
    const fids = new Set((PE.d.fileOrder || []).filter(fid => peBatchFileTicked(fid, PE.mode)));
    return PE.d.order.filter(id => !PE.d.slots[id].x && fids.has(peSlotFileId(PE.d.slots[id])));
  }
  return peActiveOrder().filter(id => !PE.d.slots[id].x && (peNoTicks(PE.mode) || (PE.mode === 'crop' && peHandMode()) || !PE.skip.has(id)));
};          // Dim has no ticks, and neither has Manual: any page can be opened and drawn on
const peN = (n, one, many) => n + ' ' + (n === 1 ? one || 'page' : many || 'pages');
/* a spread is a page wider than tall (by the part a crop keeps); known once its shape has been read (null until then). Halves of a split page never are */
const peSpread = sl => { if (sl.half) return false; const a = PE.asp && PE.asp.get(sl.src); if (a == null) return null; const c = sl.crop, r = c ? (c[2] - c[0]) / (c[3] - c[1]) : 1, q = ((sl.rot || 0) % 180 ? 1 / a : a) * ((sl.rot || 0) % 180 ? 1 / r : r); return q > 1.15; };
const peSplitIds = () => {
  if (PE.batch) {
    const fids = new Set((PE.d.fileOrder || []).filter(fid => peBatchFileTicked(fid, 'split')));
    return PE.d.order.filter(id => !PE.d.slots[id].x && !PE.d.slots[id].half && fids.has(peSlotFileId(PE.d.slots[id])) && peSpread(PE.d.slots[id]));
  }
  return peActiveOrder().filter(id => !PE.d.slots[id].x && !PE.d.slots[id].half && PE.splitSel && PE.splitSel.has(id));
};
async function peSpreadScan() {
  const d = PE.d; if (!PE.splitSel) peProg('', 0);
  for (const id of d.order) { const sl = d.slots[id]; if (PE.asp && PE.asp.has(sl.src)) continue; try { await peAspectOf(sl); } catch (e) {} if (PE.d !== d) return; }
  if (PE.d !== d) return; if (!PE.splitSel) PE.splitSel = new Set(d.order.filter(id => !d.slots[id].x && peSpread(d.slots[id])));          // the spreads it found start ticked
  peProg('', null);
  if (PE.mode === 'split') peState();
}
function peTool(name) {
  if (name === 'dim' && PE.batch) return;
  if (name === PE.mode || PE.drag) return;
  const redraw = !PE.batch && (PE.mode === 'crop' || name === 'crop' || PE.mode === 'dim' || name === 'dim' || PE.one != null), dir = peOrder().indexOf(name) > peOrder().indexOf(PE.mode) ? 1 : -1;          // only Crop draws the cards differently, so every other switch keeps them as they are
  const snap = redraw ? peBodySnap() : null;          // a copy is only needed when the pictures change; a still grid needs no second image
  peClearStatus(); peToast(''); PE.splitSaid = ''; PE.cropFull = false;
  PE.mode = name; peCropTicks(); PE.one = null; PE.oneAuto = false; PE.erOn = false; if (!PE.batch && name === 'crop' && peHandMode()) { const t = peTargets(); if (t.length) { PE.one = t[0]; PE.oneAuto = true; } } /* Manual draws on one page, so coming back to Crop in Manual opens the first one again, as the Manual switch does */ PE.rzPend = undefined; PE.rzShape = undefined; if (name === 'resize') PE.rzCustom = false;
  if (redraw) peRender(false); else peState();
  peBodySlide(snap, dir);
  if (name === 'split') peSpreadScan();
  if (name === 'wm' && PE.d.wm.on && PE.d.wm.musicOnly) peWmEnsureMusic();
}
/* the window follows the tool: its head and the pages below slide together, like the Audio Editor's tool windows */
function peChrome() {
  const m = PE.mode, win = $('#peWin');
  win.dataset.mode = m; peOneRefresh();
  if (PE.view !== m) { peSlide(PE.view, m); PE.view = m; }
  if (m === 'pages') peAddFill();
  document.querySelectorAll('#peRail .pe-tab').forEach(b => { const on = b.dataset.tool === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  const cur = document.querySelector('#peRail .pe-tab.on span'); if (cur) $('#peRailName').textContent = cur.textContent; peRailOpen(false);
  peRailSel(PE.chromed); PE.chromed = true; peBtnPlace();
  if (m === 'split') peSplitNote();
  peActs();
}
const PE_EASE = 'linear(0, 0.0197, 0.0689, 0.1357, 0.2118, 0.2913, 0.3703, 0.4462, 0.5172, 0.5827, 0.6420, 0.6953, 0.7427, 0.7846, 0.8213, 0.8533, 0.8810, 0.9050, 0.9257, 0.9435, 0.9587, 0.9716, 0.9827, 0.9920, 1)', PE_MS = 250, PE_LIFT = 10, peDist = () => PE_LIFT;          // a tool switch is a crossfade with a small lift in the direction you are moving, not a slide the height of the window
const PE_DELAY = 40, PE_OUT = .56;          // the new view starts 40ms in; the old one is gone by 140ms (56% of 250ms)
// a view that is already moving starts its next move from where it is on screen, so a fast reversal never jumps
const peLive = el => el._slide ? { o: getComputedStyle(el).opacity, t: getComputedStyle(el).transform } : null;
function peSlide(prev, name) {
  const body = $('#peBand'), views = Array.from(body.querySelectorAll('.pe-tv')), cur = views.find(v => v.dataset.tool === name), old = views.find(v => v.dataset.tool === prev);
  const h0 = body.offsetHeight, lo = peLive(old), lc = peLive(cur);
  views.forEach(v => { (v._slide || []).forEach(a => a.cancel()); v._slide = null; v.classList.remove('sliding'); v.hidden = v !== cur; v.inert = v !== cur; });
  (body._slide || []).forEach(a => a.cancel()); body._slide = null; body.classList.remove('sliding'); $('#peWrap').classList.remove('pe-fits');
  peTopFit(name);
  if (!old || old === cur || !PE.chromed || reducedMotion()) return;
  const dir = peOrder().indexOf(name) > peOrder().indexOf(prev) ? 1 : -1, h1 = body.offsetHeight, dist = PE_LIFT;
  old.hidden = false; old.classList.add('sliding'); body.classList.add('sliding');
  { const wrap = $('#peWrap'); wrap.classList.toggle('pe-fits', wrap.scrollHeight <= wrap.clientHeight); }          // the pages already fit the window's final size: no scroll bar shows while the head's height settles (a window that needs one keeps it)
  const a1 = old.animate([{ transform: lo ? lo.t : 'none', opacity: lo ? lo.o : 1, offset: 0 }, { transform: 'translateY(' + (-dir * dist) + 'px)', opacity: 0, offset: PE_OUT }, { transform: 'translateY(' + (-dir * dist) + 'px)', opacity: 0, offset: 1 }], { duration: PE_MS, easing: PE_EASE, fill: 'forwards' });
  const a2 = cur.animate([{ transform: lc ? lc.t : 'translateY(' + (dir * dist) + 'px)', opacity: lc ? lc.o : 0 }, { transform: 'none', opacity: 1 }], { duration: PE_MS, delay: PE_DELAY, easing: PE_EASE, fill: 'backwards' });
  const a3 = Math.abs(h1 - h0) > 1 ? body.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: PE_MS, easing: PE_EASE }) : null;
  { const rule = $('#peRule'), win = $('#peWin'); win.querySelectorAll('.pe-rule.pe-snap').forEach(n => n.remove()); if (rule) {          // the divider travels with the head and the pages: the old line leaves with the old head, a new one comes in with the new
    const ghost = rule.cloneNode(); ghost.removeAttribute('id'); ghost.classList.add('pe-snap'); ghost.style.top = rule.offsetTop + 'px'; win.appendChild(ghost);
    const g = ghost.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(' + (-dir * dist) + 'px)', opacity: 0, offset: .7 }, { transform: 'translateY(' + (-dir * dist) + 'px)', opacity: 0 }], { duration: PE_MS, easing: PE_EASE });
    const r = rule.animate([{ transform: 'translateY(' + (dir * dist) + 'px)', opacity: 0 }, { transform: 'translateY(' + (dir * dist) + 'px)', opacity: 0, offset: .3 }, { transform: 'none', opacity: 1 }], { duration: PE_MS, easing: PE_EASE });
    g.onfinish = g.oncancel = () => ghost.remove(); }
  }
  old._slide = [a1]; cur._slide = [a2]; body._slide = a3 ? [a3] : null;
  a2.onfinish = () => { a1.cancel(); if (a3) a3.cancel(); old._slide = cur._slide = body._slide = null; old.classList.remove('sliding'); old.hidden = true; body.classList.remove('sliding'); $('#peWrap').classList.remove('pe-fits'); };
}
/* the pages slide with the head: a still copy of what was showing leaves, the new view comes in from the same side as the new head */
function peBodySnap() {
  const win = $('#peWin'), src = win.classList.contains('one') ? $('#peCropView') : $('#peWrap');
  if (!PE.chromed || reducedMotion() || !src.offsetHeight) return null;
  const el = stillCopy(src), r = src.getBoundingClientRect(), from = src.querySelectorAll('canvas'), to = el.querySelectorAll('canvas');
  from.forEach((c, i) => { const q = c.getBoundingClientRect(); if (q.bottom < r.top || q.top > r.bottom || !c.width) return; try { to[i].getContext('2d').drawImage(c, 0, 0); } catch (e) {} });
  el.classList.add('pe-snap'); el.style.display = getComputedStyle(src).display; el.setAttribute('aria-hidden', 'true'); el.inert = true;
  return { el, top: src.scrollTop };
}
function peBodySlide(snap, dir) {
  const body = $('#peWin .pe-body');
  body.querySelectorAll('.pe-snap').forEach(n => n.remove()); (body._slide || []).forEach(a => a.cancel()); body._slide = null;
  if (!snap) return;
  body.appendChild(snap.el); snap.el.scrollTop = snap.top; body.classList.add('sliding');
  const a1 = snap.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: PE_MS, easing: PE_EASE, fill: 'forwards' });          // the new pages are already fully visible beneath, so the dissolve never dips and the two images never separate
  body._slide = [a1];
  a1.onfinish = a1.oncancel = () => { snap.el.remove(); if (!body._slide || body._slide[0] === a1) body.classList.remove('sliding'); };          // a cancelled dissolve reports late, after the next one has begun: it must not take that one's clip away
}
/* each tool's band is as tall as its own heading and settings; moving between tools glides the band's height and the pages follow */
function peTopFit(tool) {
  const band = $('#peBand'); if (!band || $('#pdfDlg').hidden) return;
  peBtnPlace();          // the tool's button is where it will be (the bar or the head) before the band is measured
  const t = tool || PE.view || PE.mode, v = band.querySelector('.pe-tv[data-tool="' + t + '"]'); if (!v) return;
  const was = v.hidden, hid = Array.from(v.querySelectorAll('.pe-notice[hidden]')); v.hidden = false; hid.forEach(n => { n.hidden = false; }); v.classList.add('measure'); const h = v.offsetHeight; v.classList.remove('measure'); hid.forEach(n => { n.hidden = true; }); v.hidden = was;          // measured on its own, with a note that may appear counted
  PE.bandH = h; band.style.height = (t === 'protect') ? '' : (h && h <= Math.max(200, $('#peWin').offsetHeight * 0.42) ? h + 'px' : '');
}
/* Split spreads says plainly what it found */
function peSplitNote() {          // what Split found is said once, as a toast over the pages (the scan itself is the wait pill)
  const d = PE.d; if (!PE.splitSel) return;
  const found = d.order.filter(id => !d.slots[id].x && peSpread(d.slots[id])).length, halves = d.order.some(id => d.slots[id].half);
  const t = found ? 'Found ' + peN(found, 'spread', 'spreads') + ' and ticked ' + (found === 1 ? 'it' : 'them') + '. Tick any other page to split it too.' : halves ? 'All spreads are split. Tick a page to split it too.' : 'No spreads found. Tick the pages you want to split.';
  if (PE.splitSaid !== t) { PE.splitSaid = t; peToast(t); }
}
/* a greyed main button says why on its tool's status line; the line goes when the button is enabled (a message the tool set itself is left alone) */
/* a reason goes on the status line only when the user can fix it and nothing else on screen says it; these belong on the greyed button's tooltip, whichever call sends them */
const PE_WHY_TIP = new Set(['pe.why.page', 'pe.why.choose', 'pe.why.draw', 'pe.why.cleaned', 'pe.why.cropped', 'pe.why.spread', 'pe.why.level', 'pe.why.resize', 'pe.why.password', 'pe.why.locked', 'pe.why.restricted', 'pe.why.restricted.batch']);
function peTip(sel, key) {          // a greyed button's tooltip: set from a reason, cleared when the reason goes
  const b = typeof sel === 'string' ? $(sel) : sel; if (!b) return;
  if (key) { b.title = tx(key); b.dataset.tipWhy = '1'; } else if (b.dataset.tipWhy) { b.title = ''; delete b.dataset.tipWhy; }
}
function peWhy(sel, key, tipKey) {
  const el = $(sel); if (!el || PE.busy) return; const btn = el.closest('.pe-tv').querySelector('.pe-acts>.btn.primary') || $('.pe-rail-bar>.btn.primary'), tk = tipKey || (PE_WHY_TIP.has(key) ? key : '');
  if (btn) peTip(btn, tk);
  if (PE_WHY_TIP.has(key)) key = '';
  const w = PE.why || (PE.why = {}), t = key ? tx(key) : '';
  if (t && (!el.textContent || el.textContent === w[sel])) { peSay(sel, t); w[sel] = t; } else if (!t && w[sel] && el.textContent === w[sel]) { peSay(sel, ''); w[sel] = ''; }
}
/* each tool's buttons say what they do; they are greyed out when there is nothing to do */
function peActs() {
  const d = PE.d, busy = !!PE.busy, set = (sel, off) => { $(sel).disabled = busy || !!off; };
  const tilted = id => { const s = d.slots[id]; return s.skew || s.vskew || s.warp; };
  if (PE.mode === 'clean') {
    const t = peTargets(), cl = PE.cl, none = !t.length, bare = !cl.bg && !cl.sp, same = t.every(id => (d.slots[id].bg || 0) === cl.bg && (d.slots[id].sp || 0) === cl.sp), nothing = !t.some(id => peCleaned(d.slots[id]));
    peApplyBtn('#peCleanGo', none || bare, same);
    peWhy('#peCleanStatus', none ? 'pe.why.page' : bare ? 'pe.why.choose' : '');
  }
  else if (PE.mode === 'skew') {
    const t = peTargets(), tried = !!t.length && t.every(id => PE.skewSeen.get(id) === peSkewKey(d.slots[id]));
    const fixed = tried && t.some(tilted); peApplyBtn('#peSkewGo', !t.length || (tried && !fixed), fixed);
    peWhy('#peSkewStatus', !t.length ? 'pe.why.page' : '', tried && !fixed ? 'pe.why.level' : '');
  }
  else if (PE.mode === 'split') { const none = !peSplitIds().length; set('#peSplitGo', none); peWhy('#peSplitStatus', none ? 'pe.why.spread' : ''); }
  else if (PE.mode === 'resize') { const off = !((PE.rzPend !== undefined && !rzSame(PE.rzPend, d.size)) || (PE.rzShape !== undefined && rzShown())); set('#peRzGo', off); peTip('#peRzGo', off ? 'pe.why.resize' : ''); }
  else if (PE.mode === 'wm') {
    const on = !!d.wm.on;
    const any = PE.batch ? (d.fileOrder || []).some(fid => peBatchFileTicked(fid, 'wm')) : peActiveOrder().some(id => !d.slots[id].x && peWmSel(id));
    peApplyBtn('#peWmAdd', !any, on);
  }
  else if (PE.mode === 'protect') {
    const pr = d.protect || PE_PROT_DEFAULT, same = pr.lock === 'both' && pr.pw1 && pr.pw2 && pr.pw1 === pr.pw2;
    const ok = pr.lock === 'both' ? (!!pr.pw1 && !!pr.pw2 && !same) : !!pr.pw1;
    peApplyBtn('#peProtGo', !ok, !!pr.on);
    peWhy('#peProtStatus', !ok ? 'pe.why.password' : '', !ok ? 'pe.why.password' : '');
  }
  else if (PE.mode === 'crop') { const hand = !PE.batch && peHandMode(), ids = peCropIds(), u = new Map(), mm = hand ? peManualPlan() : null, qs = hand || PE.batch ? [] : ids.map(id => peCropBox(id, u)), done = hand ? mm.size > 0 && [...mm].every(([id, b]) => String(peRound(b)) === String(d.slots[id].crop || '')) : ids.length && (PE.batch ? ids.every(id => d.slots[id].crop && !d.slots[id].half) : qs.every((q, i) => q && (!q.box || String(peRound(q.box)) === String(d.slots[ids[i]].crop || '')))); if (!PE.batch) peCropNote(qs); const none = hand ? !mm.size : !ids.length; peApplyBtn('#peCropAuto', none || PE.cropShown, done && !none); $('#peCropPad').disabled = busy || !!PE.cropShown; peWhy('#peCropStatus', none ? (hand ? 'pe.why.draw' : 'pe.why.page') : '', ''); }
  else if (PE.mode === 'pages') {
    if (PE.batch) { set('#peAddGo', false); peTip('#peAddGo', ''); $('#peAddGo').textContent = 'Add PDFs'; }
    else { const whyKey = pdfWhyKey(); set('#peAddGo', !!whyKey); peTip('#peAddGo', whyKey); $('#peAddAt').disabled = busy || !!whyKey; const k = (document.querySelector('input[name=peAddKind]:checked') || {}).value || 'blank'; $('#peAddGo').textContent = k === 'pdf' ? 'Choose PDF…' : 'Insert'; }
  }
}
function peProtRefresh() {
  if (!PE.d) return;
  const pr = PE.d.protect || (PE.d.protect = peCopyProt(null));
  document.querySelectorAll('input[name=peProtLock]').forEach(r => { r.checked = r.value === pr.lock; });
  const sgL = $('#peProtLock'); if (sgL && sgL._place) sgL._place(false);
  $('#peProtPw1L').textContent = pr.lock === 'both' ? 'Open password' : 'Password';
  $('#peProtPw2G').hidden = pr.lock !== 'both';
  if (document.activeElement !== $('#peProtPw1')) $('#peProtPw1').value = pr.pw1 || '';
  if (document.activeElement !== $('#peProtPw2')) $('#peProtPw2').value = pr.pw2 || '';
  const same = pr.lock === 'both' && !!pr.pw1 && !!pr.pw2 && pr.pw1 === pr.pw2;
  foldSet('#peProtWarnFold', same);
  const permCard = $('#peProtPermCard'), openOnly = pr.lock === 'open';
  permCard.classList.toggle('dim', openOnly);
  permCard.inert = openOnly;
  permCard.querySelectorAll('input, select').forEach(el => { el.disabled = openOnly; });
  document.querySelectorAll('input[name=peProtPrint]').forEach(r => { r.checked = r.value === pr.printing; });
  const sgP = $('#peProtPrint'); if (sgP && sgP._place) sgP._place(false);
  $('#peProtChg').value = pr.changes || 'none';
  $('#peProtCopy').checked = !!pr.copy;
  $('#peProtA11y').checked = pr.a11y !== false;
  if (PE.mode === 'protect') peTopFit('protect');
}
async function peWmEnsureMusic(ids) {
  const d = PE.d; if (!d || !d.wm || !d.wm.musicOnly) return;
  const run = ++PE.wmMusicRun;
  const targetIds = ids || d.order.filter(id => !d.slots[id].x && peWmSel(id));
  const todo = targetIds.filter(id => d.slots[id] && slotHasMusic(d.slots[id]) === null);
  if (todo.length) {
    peProg('#peWmAdd', 0);
    let done = 0;
    const queue = todo.slice();
    await Promise.all(Array.from({ length: Math.min(SYS.lanes(), queue.length) }, async (_, lane) => {
      while (queue.length && run === PE.wmMusicRun && PE.d === d) {
        const id = queue.shift(), sl = d.slots[id]; if (!sl) continue;
        try { await detectSlotMusic(sl, id, lane); } catch (e) {}
        done++;
        if (run === PE.wmMusicRun && PE.d === d) peProg('#peWmAdd', Math.round(done / todo.length * 100));
      }
    }));
    if (run !== PE.wmMusicRun || PE.d !== d) return;
    peProg('#peWmAdd', null);
  }
  if (run !== PE.wmMusicRun || PE.d !== d) return;
  const anyMusic = targetIds.some(id => d.slots[id] && slotHasMusic(d.slots[id]) === true);
  if (targetIds.length && !anyMusic && d.wm.on) peToast(tx('pe.wm.nomusic'));
  peRepaint();
}
const peIsIdentityOrder = () => { const d = PE.d; return d.order.every((id, i) => id === i && !d.slots[id].x && !d.slots[id].rot && !d.slots[id].c && !d.slots[id].half); };
/* in the narrow layout the tool's main button sits in the tool bar beside its name, as the Audio Editor's Bypass and Match gain do; wider, it stays in the tool's head */
function peBtnPlace() {
  const bar = $('.pe-rail-bar'), narrow = getComputedStyle($('#peWin')).getPropertyValue('--pe-narrow').trim() === '1';
  document.querySelectorAll('#peWin .pe-acts>.btn.primary, .pe-rail-bar>.btn.primary').forEach(b => {
    if (!b._home) b._home = b.closest('.pe-acts'); const mine = b._home.closest('.pe-tv').dataset.tool === PE.mode, had = document.activeElement === b;
    if (narrow && mine && b.parentNode !== bar) bar.insertBefore(b, bar.querySelector('.pe-rail-cur').nextSibling);
    else if (!(narrow && mine) && b.parentNode === bar) b._home.appendChild(b);
    if (had && document.activeElement !== b) b.focus({ preventScroll: true });          // moving a button in the page drops its keyboard focus, so it is given back
  });
}
function peRailOpen(on) { const r = $('#peRail'); r.classList.toggle('open', !!on); $('#peRailCur').setAttribute('aria-expanded', !!on); }
function peRailSel(animate) {
  const sel = $('#peRailSel'), root = $('#peRailIn'), btn = document.querySelector('#peRail .pe-tab.on'); if (!sel || !btn || !btn.offsetWidth) { if (sel) sel.style.opacity = '0'; return; }
  let x = 0, y = 0, n = btn; while (n && n !== root) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
  if (!animate || reducedMotion() || sel.style.opacity !== '1') sel.style.transition = 'none';
  sel.style.width = btn.offsetWidth + 'px'; sel.style.height = btn.offsetHeight + 'px'; sel.style.transform = 'translate(' + x + 'px,' + y + 'px)'; sel.style.opacity = '1';
  if (sel.style.transition === 'none') { void sel.offsetWidth; sel.style.transition = ''; }
  const rail = $('#peRail'); if (rail.scrollWidth > rail.clientWidth + 1) rail.scrollTo({ left: x - (rail.clientWidth - btn.offsetWidth) / 2, behavior: animate && !reducedMotion() ? 'smooth' : 'auto' });          // phones: the chosen tool slides into view
}
/* ---- Add pages: the new pages are joined onto the end of a copy of the PDF kept in memory, and placed where you ask ---- */
/* why Add pages and Export are unavailable for this PDF, or '' when they are available */
const pdfWhyKey = () => {
  const f = (typeof PE !== 'undefined' && PE.d && !PE.batch && PE.files && PE.files.length > 1 && peFileById(PE.activeFileId)) || S.pdf;
  return f && f.locked ? 'pe.why.locked' : f && f.restricted ? 'pe.why.restricted' : '';
};
const pdfWhy = () => { const k = pdfWhyKey(); return k ? tx(k) : ''; };
function peAddFill() {
  const sel = $('#peAddAt'), d = PE.d, keep = peActiveOrder().filter(id => !d.slots[id].x), prev = sel.value;
  sel.innerHTML = '<option value="start">Start</option>' + keep.slice(0, -1).map((id, i) => '<option value="' + id + '">After p. ' + (i + 1) + '</option>').join('') + '<option value="end">End</option>';
  sel.value = [...sel.options].some(o => o.value === prev) ? prev : 'end';
}
/* the error names the cause: a locked file, a file that cannot be read, or the device running out of memory */
function peAddWhy(e, which) {
  const m = String(e && e.message || e || '');
  if (/encrypt/i.test(m)) return tx('pe.add.locked', { which });
  if (e instanceof RangeError || /memory|allocation/i.test(m)) return tx('pe.add.memory');
  if (/pars|invalid|header|trailer|xref|object|stream/i.test(m)) return tx(which === 'That' ? 'pe.add.notpdf' : 'pe.add.unread');
  return tx('pe.add.fail');
}
async function peAdd(kind, file) {
  const d = PE.d, L = await loadPdfLib().catch(() => null); if (!L) { peToast(tx('pe.offline'), 'long'); return; }
  const af = peFileById(PE.activeFileId) || PE.files[0]; if (!af) return;
  peLock(true); peProg('#peAddGo', 0);
  try {
    const { PDFDocument } = L, loadOpts = af.ownerPass ? { password: af.ownerPass } : { ignoreEncryption: true };
    const base = await PDFDocument.load(new Uint8Array(await af.file.arrayBuffer()), loadOpts), n0 = af.n; let added = 0; peProg('#peAddGo', 25);
    const activeOrd = peActiveOrder(), at = $('#peAddAt').value;
    const localPos = at === 'end' ? activeOrd.length : at === 'start' ? 0 : activeOrd.indexOf(+at) + 1;
    const i0 = at === 'end' ? (activeOrd.length ? d.order.indexOf(activeOrd[activeOrd.length - 1]) + 1 : d.order.length) : at === 'start' ? (activeOrd.length ? d.order.indexOf(activeOrd[0]) : 0) : d.order.indexOf(+at) + 1;
    const nb = activeOrd[localPos - 1] ?? activeOrd[0], nbSl = d.slots[nb], nbLocal = nbSl ? nbSl.src - af.offset : 0, nbSrc = nbLocal >= 0 && nbLocal < n0 ? nbLocal : 0;
    if (kind === 'blank') { const ref = base.getPage(nbSrc), vb = pdfVisibleBox(ref), side = ((ref.getRotation().angle || 0) % 180) !== 0; base.addPage(side ? [vb.height, vb.width] : [vb.width, vb.height]); added = 1; }
    else { let other; try { other = await PDFDocument.load(new Uint8Array(await file.arrayBuffer())); } catch (e) { peToast(peAddWhy(e, 'That'), 'long'); return; } const pgs = await base.copyPages(other, other.getPageIndices()); pgs.forEach(p => base.addPage(p)); added = pgs.length; }
    peProg('#peAddGo', 50); const bytes = await base.save(); peProg('#peAddGo', 75); const nf = new File([bytes], af.file.name, { type: 'application/pdf' }), lib = await getPdfjs(), doc = await lib.getDocument({ data: bytes.slice() }).promise;
    if (!PE.d || PE.d !== d) { try { doc.destroy(); } catch (e) {} return; }
    PE.addedDocs && PE.addedDocs.add(doc);
    const oldEnd = af.offset + af.n;
    const newEntry = Object.assign({}, af, { file: nf, doc, n: n0 + added });
    const fIdx = PE.files.indexOf(af);
    PE.files[fIdx] = newEntry;
    recomputePdfOffsets(PE.files);
    // Shift src indices of any slots belonging to files after fIdx
    d.slots.forEach(s => { if (s && s.src >= oldEnd) s.src += added; });
    PE.undo.forEach(st => st.slots.forEach(s => { if (s && s.src >= oldEnd) s.src += added; }));
    PE.redo.forEach(st => st.slots.forEach(s => { if (s && s.src >= oldEnd) s.src += added; }));
    S.pdf.files = PE.files.slice(); syncPdfPrimary(S.pdf, PE.files[0]); S.pdf.gen = (S.pdf.gen || 0) + 1;
    VT.clear(); VTpending.clear(); PEA.cache.clear(); PDF_MUSIC.clear(); PE.asp = null;
    S.thumbs.splice(oldEnd, 0, ...new Array(added).fill(null)); makeThumbs(loadToken);
    pePush();
    const like = kind === 'blank' && nbSl ? nbSl : null;
    for (let i = 0; i < added; i++) { const ni = d.slots.length; d.slots.push({ src: newEntry.offset + n0 + i, rot: like ? like.rot || 0 : 0, x: false, c: false, nw: false, blank: kind === 'blank', crop: like && like.crop ? like.crop.slice() : null, dim: null, er: null, skew: 0, vskew: 0, warp: 0, bg: 0, sp: 0, half: '' }); d.order.splice(i0 + i, 0, ni); }
    PE.focusId = d.order[i0]; PE.rustle = true; peRender(true); peAddFill(); peProg('#peAddGo', 100); await new Promise(r => setTimeout(r, 260));
  } catch (e) { console.error(e); peToast(peAddWhy(e, 'This'), 'long'); }
  finally { peProg('#peAddGo', null); peLock(false); }
}
/* In-dialog drop & Add PDFs: append natural-sorted PDFs to PE.files, preserving all existing edits, and enter Batch mode */
async function peHandleDrop(files) {
  if (!PE.d || PE.busy || PE.exporting) return;
  const list = Array.from(files || []).filter(f => classify(f) === 'pdf');
  if (!list.length) { peToast(tx('app.badfile'), 'long'); return; }
  if (list.length > 1 && typeof AUD_COLL !== 'undefined') list.sort((a, b) => AUD_COLL.compare(a.name || '', b.name || ''));
  peLock(true); peProg('#peAddGo', 0);
  try {
    const added = []; let skipped = 0;
    for (let i = 0; i < list.length; i++) {
      const entry = await openOnePdfFile(list[i], true, null);
      if (!PE.d) { if (entry && entry.doc) { try { entry.doc.destroy(); } catch (e) {} } added.forEach(x => { try { x.doc.destroy(); } catch (e) {} }); return; }
      if (!entry || entry.skipped) { if (entry && entry.skipped) skipped++; continue; }
      PE.addedDocs && PE.addedDocs.add(entry.doc);
      added.push(entry);
      peProg('#peAddGo', Math.round((i + 1) / list.length * 100));
    }
    if (!added.length) {
      if (skipped) peToast(tx(skipped === 1 ? 'pdf.skipped.one' : 'pdf.skipped.many', { n: skipped }), 'long');
      return;
    }
    pePush();
    const d = PE.d;
    let off = recomputePdfOffsets(PE.files);
    added.forEach(entry => {
      entry.offset = off;
      PE.files.push(entry);
      d.fileOrder.push(entry.id);
      for (let p = 0; p < entry.n; p++) {
        const ni = d.slots.length;
        d.slots.push({ src: off + p, rot: 0, x: false, c: false, nw: false, blank: false, crop: null, dim: null, er: null, skew: 0, vskew: 0, warp: 0, bg: 0, sp: 0, half: '' });
        d.order.push(ni);
      }
      off += entry.n;
      while (S.thumbs.length < off) S.thumbs.push(null);
    });
    S.pdf.files = PE.files.slice(); syncPdfPrimary(S.pdf, PE.files[0]); S.pdf.gen = (S.pdf.gen || 0) + 1;
    VT.clear(); VTpending.clear(); PEA.cache.clear(); PE.asp = null;
    makeThumbs(loadToken);
    if (!PE.batch) peSetBatch(true); else peRender(true);
    const msg = added.length === 1 ? tx('pe.batch.added.one', { name: added[0].name }) : tx('pe.batch.added.many', { n: added.length });
    peToast(msg + (skipped ? ' ' + tx(skipped === 1 ? 'pdf.skipped.one' : 'pdf.skipped.many', { n: skipped }) : ''));
  } catch (e) { console.error(e); peToast(peAddWhy(e, 'That'), 'long'); }
  finally { peProg('#peAddGo', null); peLock(false); }
}
/* leaving the editor without Done puts the original files back cleanly without destroying untouched sibling PDFDocumentProxy instances */
function peAddSettle(keep) {
  const b = PE.addBase; if (!b) return; PE.addBase = null;
  const pool = (b.pdfObj && b.pdfObj.pool) || new Set();
  const curDocs = new Set((PE.files || []).map(f => f.doc));
  if (keep) {
    curDocs.forEach(d => pool.add(d));
    if (PE.addedDocs) PE.addedDocs.forEach(d => { if (!curDocs.has(d) && !pool.has(d)) { try { d.destroy(); } catch (e) {} } });
    PE.addedDocs = null;
    return;
  }
  // Cancel: destroy only newly created docs (keep untouched originals and committed pool docs alive)
  if (PE.addedDocs) PE.addedDocs.forEach(d => { if (!pool.has(d)) { try { d.destroy(); } catch (e) {} } });
  PE.addedDocs = null;
  if (b.pdfObj && b.pdfObj !== S.pdf) return;
  S.pdf.files = b.files ? b.files.map(f => Object.assign({}, f)) : S.pdf.files;
  if (S.pdf.files && S.pdf.files.length) syncPdfPrimary(S.pdf, S.pdf.files[0]);
  else { S.pdf.file = b.file; S.pdf.doc = b.doc; S.pdf.n = b.n; }
  S.pdf.gen = (b.gen || 0) + 1; S.thumbs = b.thumbs; VT.clear(); VTpending.clear(); PEA.cache.clear(); PDF_MUSIC.clear();
}
/* ---- Crop margins, Split spreads, Straighten: they look at the pages (on this device) and set each page's crop or tilt ---- */
let peRunId = 0;
const peSay = (sel, t, err) => { const el = $(sel); if (el) { el.textContent = t; el.hidden = !t; el.classList.toggle('err', !!(t && err)); } };          // hidden goes with the text, so the narrow head can ask whether a line shows without :empty (which WebKit re-checks on every change in the window)
function peClearStatus() { document.querySelectorAll('#peBand .pe-status').forEach(e => { e.textContent = ''; e.hidden = true; e.classList.remove('err'); }); }
const peLock = on => { PE.busy = on; document.querySelectorAll('#peBand .btn, #peBar .btn, #peAddAt').forEach(b => { b.disabled = on; }); if (!on && PE.d) peState(); };
/* a job's progress is one wait pill over the page grid (or the crop preview), never in a button: the buttons keep their size and word and are greyed while it runs. Crop's reading of the pages uses the same pill, since nothing can be cropped before it ends */
function peProg(sel, pc) { PE.waiting = pc != null; aeWait(document.querySelector('#pdfDlg .pe-body'), pc != null ? pc / 100 : peLoadNeed() ? 0 : null); peDimCards(); }          // when a tool's job ends, a page still waiting for its picture keeps the pill (it reads "Processing…" again)
/* while a job waits the cards dim to the shared inactive look; they still scroll. A result said over the pages (Split's) never dims them: the pages stay live, and the note goes at the first tick or click on them */
function peDimCards() { $('#peWin').classList.toggle('waiting', !!PE.waiting); }
document.addEventListener('pointerdown', e => { if (PE.toastOn && e.target.closest('#peWin .pe-grid')) peToast(''); }, true);
function peToast(text, kind) {
  const t = $('#peToast'); clearTimeout(t._t); if (!text) { t.classList.remove('show'); PE.toastOn = false; peDimCards(); return; }
  t.textContent = text; t.classList.add('show'); PE.toastOn = true; peDimCards(); t._t = setTimeout(() => peToast(''), toastMs(text, kind));
}
/* a tool's one Apply button: Apply starts the job, Applied (the shared pressed look) says it is done, and pressing it again undoes it */
function peApplyBtn(sel, off, done) {
  const b = $(sel); if (!b) return; const on = !!done && !off; b.disabled = !!PE.busy || !!off && !on; b.setAttribute('aria-pressed', String(on));
  const t = on ? 'Applied' : 'Apply'; if (b.textContent !== t) b.textContent = t; btnHold(b, ['Apply', 'Applied']);
}
const peApplyClick = (sel, go, undo) => $(sel).addEventListener('click', () => { ($(sel).getAttribute('aria-pressed') === 'true' ? undo : go)(); });
async function peEach(ids, btn, fn) {
  const me = ++peRunId; peLock(true); peProg(btn, 0);
  try { for (let i = 0; i < ids.length; i++) { if (me !== peRunId || !PE.d) return false; await fn(ids[i], i); peProg(btn, Math.round((i + 1) / ids.length * 100)); if (i % 2 === 1) await yieldNow(); } await new Promise(r => setTimeout(r, 260)); return me === peRunId && !!PE.d; }          // the bar stays full for a beat so it is seen even on a short run
  finally { if (me === peRunId) { peProg(btn, null); peLock(false); } }
}
const peScanOf = sl => peScan(sl.src, 760, sl.skew || sl.vskew || sl.warp || erKey(sl) ? { crop: null, skew: sl.skew, vskew: sl.vskew, warp: sl.warp, er: erKey(sl) ? sl.er : null } : null);          // erased marks are gone from what Crop and Split read
const peRound = a => a.map(v => Math.round(v * 10000) / 10000);
/* ---- Crop: the frame each ticked page will get is drawn on the pages themselves, so you see what goes before you press Crop.
   Each page fits its own music, Same size gives every page one frame that covers them all, Manual lets you drag the frame on one page.
   A page with no music on it takes the shared frame, so it never sticks out ---- */
const peCropIds = () => peTargets();
const peHandMode = () => PE.cropMode === 'hand';
const peOneMode = () => PE.mode === 'crop' || PE.mode === 'skew' || PE.mode === 'clean' || peNoTicks(PE.mode);
PE.one = null; PE.oneSig = ''; PE.oneEr = ''; PE.erOn = false; PE.orig = true; PE.cropShowRun = 0; PE.cropScans = new Map(); PE.full = new Map();
async function peCropScan(sl) {                                  // a small memory of the scans, so moving the margin slider stays quick
  const key = sl.src + '|' + (sl.skew || 0) + '|' + (sl.vskew || 0) + '|' + (sl.warp || 0) + '|' + erKey(sl) + '|' + (S.pdf.gen || 0);
  let sc = PE.cropScans.get(key); if (!sc) { sc = await peScanOf(sl); PE.cropScans.set(key, sc); if (PE.cropScans.size > 30) PE.cropScans.delete(PE.cropScans.keys().next().value); }
  return sc;
}
const peUnion = bs => bs.length ? [Math.min(...bs.map(b => b[0])), Math.min(...bs.map(b => b[1])), Math.max(...bs.map(b => b[2])), Math.max(...bs.map(b => b[3]))] : null;
/* each page's music box is measured once (with no margin) and remembered, so the margin slider is only arithmetic and moves every frame at once */
PE.raw = new Map();
const peRawKey = sl => [sl.src, sl.skew || 0, sl.vskew || 0, sl.warp || 0, erKey(sl), S.pdf.gen || 0, sl.half && sl.crop ? sl.crop.join(',') : ''].join('|');
async function peRawBox(sl) {
  const key = peRawKey(sl); if (PE.raw.has(key)) return PE.raw.get(key);
  let b = null; try { await peAspectOf(sl); b = peInkBox(await peCropScan(sl), 0, sl.half ? sl.crop : null); } catch (e) {} PE.raw.set(key, b); return b;
}
const pePadBox = (b, pad, R) => b && [clamp(b[0] - pad, R[0], 1), clamp(b[1] - pad, R[1], 1), clamp(b[2] + pad, 0, R[2]), clamp(b[3] + pad, 0, R[3])];
/* the shared frame: one that covers the music of every ticked page of the same shape as `like` (a spread among single pages has its own; halves of a split page keep theirs).
   Undefined while pages are still being read */
const peShape = sl => { const a = PE.asp && PE.asp.get(sl.src); return a ? Math.round(Math.log(a) * 16) : 0; };          // pages within ~6% of each other's shape count as the same
function peShared(pad, like) {
  const d = PE.d, have = [], sh = like ? peShape(like) : null;
  for (const id of peTargets()) { const sl = d.slots[id]; if (sl.half || (like && peShape(sl) !== sh)) continue; const key = peRawKey(sl); if (!PE.raw.has(key)) return undefined; const b = PE.raw.get(key); if (b) have.push(pePadBox(b, pad, [0, 0, 1, 1])); }
  return peUnion(have);
}
/* the frame a page will get, from what has been read so far (null until its music box is known). `shared` marks a page with no music of its own */
function peCropBox(id, memo) {
  if (peHandMode()) { const hb = PE.hand.get(id); return hb ? { box: hb } : null; }          // Manual: only the pages you drew on have a frame
  return peAutoBox(id, memo);
}
/* the frame Auto works out for a page */
function peAutoBox(id, memo) {
  const d = PE.d, sl = d.slots[id], pad = +$('#peCropPad').value / 100, all = $('#peCropSame').checked;
  const key = peRawKey(sl); if (!PE.raw.has(key)) return null;
  const mine = pePadBox(PE.raw.get(key), pad, sl.half ? sl.crop : [0, 0, 1, 1]);
  if (sl.half || (mine && !all)) return { box: mine };
  const sh = peShape(sl); let u; if (memo && memo.has(sh)) u = memo.get(sh); else { u = peShared(pad, sl); if (memo) memo.set(sh, u); } if (u === undefined) return null;
  return { box: u || mine, shared: !mine && !!u };
}
/* a page whose frame Crop shows: ticked in Auto, any page in Manual */
const peCropOn = id => !PE.d.slots[id].x && (peHandMode() || !PE.skip.has(id));
const peHandSet = (id, b) => { PE.handLast = id; PE.hand.set(id, b); };
/* Manual's frames: the pages you drew on (a page you only opened keeps what it has) */
function peManualBoxes() {
  const d = PE.d, m = new Map(); d.order.forEach(id => { if (!d.slots[id].x && PE.hand.has(id)) m.set(id, PE.hand.get(id)); });
  return m;
}
/* Manual keeps its own ticks, starting with none: they choose which pages without a frame of their own take the open page's frame when you press Apply. Auto's ticks wait until you come back */
function peCropTicks() {
  const want = PE.mode === 'crop' && peHandMode(); if (want === !!PE.manTicks) return;
  if (want) { PE.autoSkip = PE.skip; PE.skip = PE.manSkip || new Set(PE.d.order); } else { PE.manSkip = PE.skip; PE.skip = PE.autoSkip; }
  PE.manTicks = want;
}
/* the page whose frame the ticked pages take: the open page, or in the grid the page you drew on last */
const peSrcBox = id => PE.hand.get(id) || (id === PE.one && !PE.d.slots[id].half && PE.d.slots[id].crop) || null;          // the frame you drew, or the crop the open page already has
const peApplySrc = () => { const d = PE.d, id = PE.one != null ? PE.one : PE.handLast; return id != null && d.slots[id] && !d.slots[id].x && peSrcBox(id) ? id : null; };
const peApplyTo = src => PE.d.order.filter(id => id !== src && !PE.d.slots[id].x && !PE.d.slots[id].half && !PE.skip.has(id));
/* what Manual's Apply crops: every page you drew a frame on, and each ticked page you did not draw on, which takes the frame of the open page (or the page you drew on last). A ticked page with its own frame keeps it */
function peManualPlan() {
  const m = new Map(peManualBoxes()), src = peApplySrc(); if (src == null) return m;
  const b = peSrcBox(src); peApplyTo(src).forEach(id => { if (!m.has(id)) m.set(id, b.slice()); }); return m;
}
/* while Crop is open and the pages are read for their frames, the Crop button says so ("Processing 40%", filling as it goes) and it and the margin slider are greyed in Auto; the Crop button is only ever busy once you press it */
function peCropReadSay(pc) {
  const show = pc != null && !peHandMode(), was = !!PE.cropShown; PE.cropShown = show;
  if (show && !was) { const g = $('#peGrid'); g.style.transition = 'none'; peProg('#peCropAuto', pc); void getComputedStyle(g).opacity; g.style.transition = ''; }          // the processing look is there from the first painted frame: the grid's own fade is skipped when Auto starts reading, so no frame shows the pages at full strength
  else peProg('#peCropAuto', show ? pc : null);
  if (show !== was && PE.d) peActs();          // the margin slider and the Crop button are greyed for as long as the button shows the work; Manual does not wait for it
}
/* the pages are read one after another while Crop is open; each card gets its frame as soon as it is known */
async function peCropRead() {
  if (PE.cropReading) return; PE.cropReading = true; let did = 0, shown = false, pc = 0;
  try {
    { const d0 = PE.d, t0 = d0 && PE.mode === 'crop' && !peHandMode() && !PE.busy ? peTargets() : []; if (t0.some(i => !PE.raw.has(peRawKey(d0.slots[i])))) { shown = PE.cropOn = true; peCropReadSay(0); } }          // Auto with pages still to read starts out working and greyed, from the first moment the tool opens
    for (;;) {
      const d = PE.d; if (!d || PE.mode !== 'crop' || peHandMode()) return;          // Manual needs none of the reading, so it stops there; the draft as it is now: an undo swaps it while pages are being read
      const ids = peTargets(), left = ids.filter(i => !PE.raw.has(peRawKey(d.slots[i]))); if (!left.length) break;
      pc = PE.cropPc = Math.round((ids.length - left.length) / ids.length * 100); if (shown && !PE.busy) peCropReadSay(pc);
      const nx = PE.one != null && left.includes(PE.one) ? PE.one : left[0];          // the page open in the large view is read first, so its frame is there to drag
      await peRawBox(d.slots[nx]); did++; if (!PE.d || PE.mode !== 'crop' || peHandMode()) return;          // a page that was being read when Manual was chosen is not drawn
      const c = $('#peGrid').querySelector('.page-card[data-id="' + nx + '"]'), s2 = PE.d.slots[nx]; if (c && s2) peDrawCard(c, s2); if (nx === PE.one) peOneFrame();
      if (did % 2 === 0) await yieldNow();
    }
    if (did) { if (!PE.busy && shown) { peCropReadSay(100); await new Promise(r => setTimeout(r, 260)); if (!PE.d || PE.mode !== 'crop') return; peCropReadSay(null); } peCropPaintAll(); peActs(); if (PE.one != null) peOneFrame(); }
  } finally { PE.cropReading = false; PE.cropOn = false; peCropReadSay(null); }
}
/* every card drawn again with its frame, and the tag on the pages that take the shared frame */
function peCropPaintAll() {
  const d = PE.d, u = new Map();
  document.querySelectorAll('#peGrid .page-card').forEach(c => {
    const id = +c.dataset.id, sl = d.slots[id]; if (!sl) return; const on = peCropOn(id), q = on ? peCropBox(id, u) : null;
    peDrawCard(c, sl, q); c.classList.toggle('shared', !!(q && q.shared));
  });
}
/* a page's whole picture (leveled, not cropped) at thumbnail size, for the cards in Crop; two are drawn at a time */
const peLimit = (() => { let n = 0; const q = [], next = () => { if (n >= 2 || !q.length) return; n++; const j = q.shift(); j[0]().then(j[1], j[2]).finally(() => { n--; next(); }); }; return fn => new Promise((res, rej) => { q.push([fn, res, rej]); next(); }); })();
function peFullThumb(sl) {
  const key = [sl.src, sl.skew || 0, sl.vskew || 0, sl.warp || 0, sl.bg || 0, sl.sp || 0, dimKey(sl), erKey(sl), S.pdf.gen || 0].join('|'), hit = PE.full.get(key); if (hit) return hit.width ? hit : null;
  const doc = S.pdf.doc, geo = slotGeo(sl, 'crop');
  PE.full.set(key, peLimit(async () => { if (!PE.d || S.pdf.doc !== doc) throw 0; const a = await peAspectOf({ src: sl.src, rot: 0 }); return renderPdfPage(doc, sl.src, Math.max(20, Math.round(240 * a)), 240, 0, null, geo); }).then(cv => {
    PE.full.set(key, cv); if (PE.full.size > 120) PE.full.delete(PE.full.keys().next().value);
    const d = PE.d; if (d && PE.mode === 'crop') document.querySelectorAll('#peGrid .page-card').forEach(c => { const s2 = d.slots[+c.dataset.id]; if (s2 && s2.src === sl.src) { const id = +c.dataset.id; peDrawCard(c, s2, peCropOn(id) ? peCropBox(id) : null); } });
  }, () => PE.full.delete(key)));
  return null;
}
async function peCropGo() {
  const d = PE.d;
  if (peHandMode()) {          // Manual crops the pages you drew on, each with its own frame, and the ticked pages without one with the open page's frame
    const mm = peManualPlan(); if (!mm.size) return;
    pePush(); mm.forEach((b, id) => { d.slots[id].crop = peRound(b); });
    PE.rustle = true; peRender(true); peSay('#peCropStatus', ''); return;
  }
  const ids = peTargets(); if (!ids.length) return;
  const need = ids;
  const ok = need.length ? await peEach(need, '#peCropAuto', id => peRawBox(d.slots[id])) : true;
  if (!ok) return;
  const boxes = ids.map(id => [id, (peCropBox(id) || {}).box]).filter(q => q[1]);          // all worked out before any page changes
  if (!boxes.length) { peSay('#peCropStatus', tx('pe.crop.none')); return; }
  pePush(); boxes.forEach(q => { d.slots[q[0]].crop = peRound(q[1]); });
  PE.rustle = true; peRender(true); peSay('#peCropStatus', '');
}
function peCropClear() {
  const d = PE.d, ids = peTargets().filter(id => d.slots[id].crop && !d.slots[id].half); if (!ids.length) return;
  pePush(); ids.forEach(id => { d.slots[id].crop = null; }); PE.hand.clear(); PE.rustle = true; peRender(true); peSay('#peCropStatus', '');
}
/* Margin adds room around the music but never past the page edge: when the frame already reaches every edge there is nothing left to add, and the toast says so */
function peCropNote(qs) {
  const pad = +$('#peCropPad').value;
  const full = !peHandMode() && pad > 0 && qs.length > 0 && qs.every(q => q && q.box && q.box[0] < 0.002 && q.box[1] < 0.002 && q.box[2] > 0.998 && q.box[3] > 0.998);
  if (full && !PE.cropFull) peToast(tx('pe.crop.full'));
  PE.cropFull = full;
}
/* called whenever the window is drawn while Crop is open */
function peCropRefresh() {
  const hand = peHandMode(); $('#peCropPadF').classList.toggle('dim', hand); $('#peCropSameF').hidden = hand;
  peCropPaintAll(); peCropRead();
}
/* ---- one page, large: opened from a page's corner button in Re-kilter and Crop. Crop shows the frame (yours to drag in Manual);
   Re-kilter shows the leveled page with the original beside it, split by a line you can drag ---- */
let peBoxNow = null;
function peCropPaint(b) {
  const el = $('#peCropBox'); peBoxNow = b; if (!b) { el.hidden = true; return; }
  const was = !el.hidden && !el.classList.contains('dragging') && !reducedMotion() && el.animate ? el.getBoundingClientRect() : null;
  el.hidden = false; el.style.left = b[0] * 100 + '%'; el.style.top = b[1] * 100 + '%'; el.style.width = (b[2] - b[0]) * 100 + '%'; el.style.height = (b[3] - b[1]) * 100 + '%';
  if (was && was.width > 1) { const now = el.getBoundingClientRect(); if (now.width > 1 && (Math.abs(was.left - now.left) > .5 || Math.abs(was.top - now.top) > .5 || Math.abs(was.width - now.width) > .5 || Math.abs(was.height - now.height) > .5)) el.animate([{ transform: 'translate(' + (was.left - now.left) + 'px,' + (was.top - now.top) + 'px) scale(' + was.width / now.width + ',' + was.height / now.height + ')' }, { transform: 'none' }], { duration: 300, easing: EASE_OUT }); }          // the frame glides to its new place by transform: its layout is already there
}
function peOneFrame() {
  if (PE.one == null || PE.mode !== 'crop') { peCropPaint(null); return; }
  const q = peCropBox(PE.one), sl = PE.d.slots[PE.one], id = PE.one, d = PE.d;
  if (peHandMode() && !(PE.asp && PE.asp.has(sl.src))) peAspectOf(sl).then(() => { if (PE.d === d && PE.one === id) peOneFrame(); }, () => {});          // the page's shape is needed to know which shared frame it takes; it is found at once, not with the reading
  peCropPaint(q && q.box ? q.box : peHandMode() ? (sl.crop || PE_FULL) : null);          // Manual always has a frame to drag, and never starts from what Auto would find: it starts from the page's own crop, or the whole page, so nothing changes until you move it
}
const PE_FULL = [0, 0, 1, 1];
const peTilted = sl => !!(sl.skew || sl.vskew || sl.warp);
const peCleaned = sl => !!(sl.bg || sl.sp);
PE.cl = { bg: 1, sp: 1 };          // what the Clean button will apply: the paper (1 white, 2 the page's own color) and the specks (1 light, 2 strong); 0 leaves it alone
/* the page in the large view: its box takes the page's own shape the moment it is opened, and fades the picture in when it is ready, so what you wait on always has the right shape.
   Clean draws the page once, large enough to see specks, and cleans a copy each time a choice changes (the original stays on #peOneOrig). */
const PE_ONE_PX = 2800;
const peOneRot = sl => PE.mode === 'crop' ? 0 : sl.rot || 0;          // the large view shows the page the way up it is; Crop shows the file's own way up, which its frame is drawn in
const peOneAsp = (sl, asp) => { const c = PE.mode !== 'crop' && sl.crop, a = c ? asp * (c[2] - c[0]) / (c[3] - c[1]) : asp; return peOneRot(sl) % 180 ? 1 / a : a; };
/* the page's box in the large view: as large as the window allows (it follows the window as it changes size) */
const PE_ONE_EASE = EASE_GLIDE, PE_ONE_MS = 320;          // the large view moves on one ease and length: it opens, and the page's box changes shape, the old picture leaves and the new one arrives
function peOneFit(asp, glide) {
  const st = $('#peCropStage'), pg = $('#peCropPg'); if (asp) PE.oneAsp = asp; asp = PE.oneAsp; if (!asp || !st.clientWidth) return null;
  const W = Math.max(60, st.clientWidth - 40), H = Math.max(60, st.clientHeight - 40), w = Math.min(W, Math.round(H * asp)), h = Math.round(w / asp);
  const z = (PE.zm && PE.zm.z) || 1, mx = new DOMMatrix(getComputedStyle(pg).transform), w0 = pg.offsetWidth * mx.a / z, h0 = pg.offsetHeight * mx.d / z;          // the size on screen now, partway through a glide too (the box's own scale, not the view's)
  pg.getAnimations().forEach(a => { if (a.id === 'peFit') a.cancel(); });
  pg.style.width = w + 'px'; pg.style.height = h + 'px';          // the layout has its new size at once; the glide is a scale (transform), from the old size on screen to the new one
  if (glide && w0 && (Math.abs(w0 - w) > 1 || Math.abs(h0 - h) > 1) && pg.animate && !reducedMotion()) {
    const sx = w0 / w, sy = h0 / h, o = { duration: PE_ONE_MS, easing: PE_ONE_EASE }, a = pg.animate([{ transform: 'scale(' + sx + ',' + sy + ')' }, { transform: 'scale(1,1)' }], Object.assign({ composite: 'add' }, o)); a.id = 'peFit';          // 'add': on top of the zoom
    const g = pg.querySelector('.pe-ghost'); if (g) { const kf = []; for (let i = 0; i <= 10; i++) { const u = i / 10; kf.push({ offset: u, transform: 'translate(-50%,-50%) scale(' + 1 / (sx + (1 - sx) * u) + ',' + 1 / (sy + (1 - sy) * u) + ')' }); } g.animate(kf, o); }          // the leaving picture keeps its own shape and size while the box under it scales
  }
  peZoomClamp(); peZoomApply(false); return [w, h];
}
/* the picture on show when another page is asked for leaves as it was (not stretched into the next page's shape) and fades out while the box changes shape; the canvas that will carry the next one starts empty */
function peOneGhost() {
  const pg = $('#peCropPg'), old = $('#peCropCv'); if (!old || !old.width) return;
  const nu = document.createElement('canvas'); nu.id = 'peCropCv'; pg.insertBefore(nu, old);
  if (!PE.shownKey || pg.classList.contains('loading') || !pg.animate || reducedMotion()) { old.remove(); return; }          // nothing worth showing leaving
  { const z = (PE.zm && PE.zm.z) || 1, mx = new DOMMatrix(getComputedStyle(pg).transform); old.id = ''; old.className = 'pe-ghost'; old.setAttribute('aria-hidden', 'true'); old.style.cssText = 'width:' + pg.offsetWidth * mx.a / z + 'px;height:' + pg.offsetHeight * mx.d / z + 'px'; }
  old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: PE_ONE_MS, easing: PE_ONE_EASE }).finished.then(() => old.remove(), () => old.remove());
}
/* a new picture that arrives while the page is already shown sweeps across it from the left, so the moment a button took effect is easy to see */
function peSweepEnd() { const l = $('#peCropPg').querySelectorAll('.pe-reveal,.pe-edge'); l.forEach(e => e.remove()); }
function peSweep(cv, orig, run) {
  const pg = $('#peCropPg'), main = $('#peCropCv'); peSweepEnd(); if (orig) { const o = $('#peOneOrig'); o.width = orig.width; o.height = orig.height; o.getContext('2d').drawImage(orig, 0, 0); }
  if (!pg.animate || reducedMotion()) { cv.id = 'peCropCv'; main.replaceWith(cv); return; }
  const layer = document.createElement('div'), edge = document.createElement('i'), ease = EASE_GLIDE, t = 520; layer.className = 'pe-reveal'; edge.className = 'pe-edge'; layer.appendChild(cv);
  const ref = $('#peOneOrig'); pg.insertBefore(layer, ref); pg.insertBefore(edge, ref);
  layer.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }], { duration: t, easing: ease, fill: 'forwards' });
  edge.animate([{ transform: 'translateX(-100%)', opacity: 1 }, { opacity: 1, offset: .8 }, { transform: 'none', opacity: 0 }], { duration: t, easing: ease, fill: 'forwards' }).finished.then(() => {
    if (run !== PE.cropShowRun || !layer.isConnected) return; cv.id = 'peCropCv'; main.replaceWith(cv); layer.remove(); edge.remove();
  }, () => {});
}
/* the line between the original and the changed page glides in from the left edge as the page comes up, one motion with the loading shimmer */
function peWipeIn() {
  const to = PE.wipeTo || 0.5, from = 0, t0 = performance.now(), dur = reducedMotion() || PE.wipeShown ? 0 : 640; PE.wipeShown = true; if (!dur) { peWipeSet(to, false, true); return; }          // the line glides in the first time a large view opens; after that it is simply there
  const me = PE.wipeRun = (PE.wipeRun || 0) + 1, ease = x => 1 - Math.pow(1 - x, 3);
  const step = now => { if (me !== PE.wipeRun || PE.one == null) return; const x = Math.min(1, (now - t0) / dur); peWipeSet(from + (to - from) * ease(x), false, true); if (x < 1) requestAnimationFrame(step); else PE.wipe = to; };
  PE.wipe = to; peWipeSet(from, true, true); requestAnimationFrame(step);
}
async function peOneShow() {
  const d = PE.d, id = PE.one, sl = d.slots[id], me = ++PE.cropShowRun, pg = $('#peCropPg'), erK = erKey(sl);
  const known = PE.asp && PE.asp.get(sl.src), pageKey = [id, sl.src, sl.skew || 0, sl.vskew || 0, sl.warp || 0, sl.bg || 0, sl.sp || 0, PE.mode === 'dim' ? '' : dimKey(sl), PE.mode !== 'crop' && sl.crop ? sl.crop.join(',') : '', peOneRot(sl), S.pdf.gen || 0, PE.mode].join('|'), fresh = PE.shownKey !== pageKey, erChg = !fresh && PE.mode === 'clean' && PE.oneEr !== erK;
  if (fresh) { peOneGhost(); peSweepEnd(); PE.erMap = null; }
  peOneFit(peOneAsp(sl, known || S.pdf.aspect), fresh && !!PE.shownKey); if (fresh) { pg.classList.add('loading'); peLoadPill(); PE.wipeRun = (PE.wipeRun || 0) + 1; } else if (!erChg) pg.classList.add('busy');
  const asp = await peAspectOf({ src: sl.src, rot: 0 }); if (me !== PE.cropShowRun || !PE.d) return;
  const [w, h] = peOneFit(peOneAsp(sl, asp), true) || [pg.offsetWidth, pg.offsetHeight], tilt = peTilted(sl), geo = slotGeo(sl, PE.mode === 'skew' ? null : PE.mode === 'clean' ? ['clean', 'er'] : PE.mode), rot = peOneRot(sl), k = Math.max(2, PE_ONE_PX / Math.max(w, h)), W2 = Math.round(w * k), H2 = Math.round(h * k);
  const put = (c, from) => { c.width = from.width; c.height = from.height; c.getContext('2d').drawImage(from, 0, 0); };
  let cv, o = null, erMap = null;
  if (PE.mode === 'clean') {
    const key = [sl.src, sl.skew || 0, sl.vskew || 0, sl.warp || 0, dimKey(sl), sl.crop ? sl.crop.join(',') : '', rot, S.pdf.gen || 0, W2, H2].join('|');
    if (!PE.rawOne || PE.rawOne.key !== key) { const raw = await renderPdfPage(S.pdf.doc, sl.src, W2, H2, rot, null, geo); if (me !== PE.cropShowRun || !PE.d) return; put($('#peOneOrig'), raw); PE.rawOne = { key }; }
    const r = $('#peOneOrig'); cv = document.createElement('canvas'); cv.width = r.width; cv.height = r.height; cv.getContext('2d').drawImage(r, 0, 0);
    if (PE.cl.bg || PE.cl.sp) { await pdfCleanCanvas(cv, PE.cl.bg, PE.cl.sp, [0, 0, cv.width, cv.height]); if (me !== PE.cropShowRun || !PE.d) return; }
    const pv = await S.pdf.doc.getPage(sl.src + 1); if (me !== PE.cropShowRun || !PE.d) return;
    const v = pv.getViewport({ scale: 1, rotation: pv.rotate || 0 }), map = pageMap(v.width, v.height, cv.width, cv.height, rot, geo);
    if (erK) paintStrokes(cv.getContext('2d'), sl.er, map, v.width, v.height);          // Clean first, then Erase, matching renderPdfPage so erasing and cleaning work in either order
    erMap = { id, sl, Ws: v.width, Hs: v.height, w: cv.width, h: cv.height, map };
  } else {
    cv = await renderPdfPage(S.pdf.doc, sl.src, W2, H2, rot, null, geo); o = PE.mode === 'skew' && tilt ? await renderPdfPage(S.pdf.doc, sl.src, W2, H2, rot, null, slotGeo(sl, 'skew')) : null;
  }
  if (me !== PE.cropShowRun || !PE.d) return;
  if (fresh && pg.getAnimations) { await Promise.all(pg.getAnimations().map(x => x.finished.catch(() => {}))); if (me !== PE.cropShowRun || !PE.d) return; }          // the box has reached the page's shape before its picture shows, so the picture is never squeezed into a shape on the way
  if (fresh || erChg) { put($('#peCropCv'), cv); if (o) put($('#peOneOrig'), o); } else peSweep(cv, o, me);          // a stroke's new picture simply takes the old one's place
  if (erMap) { PE.erMap = erMap; erLarge(); }
  PE.shownKey = pageKey; PE.oneEr = erK; pg.classList.remove('loading', 'busy'); peLoadPill(); if (fresh) peWipeIn();
}
/* ---- zoom in the large view: buttons, + − 0, the wheel with Ctrl (or a pinch), two fingers, a double-click, and a drag to move the page once it is larger than the window ---- */
const PE_ZMAX = 4;
function peZoomClamp() {
  const z = PE.zm, st = $('#peCropStage'), pg = $('#peCropPg'), mx = Math.max(0, (pg.offsetWidth * z.z - st.clientWidth) / 2 + 60), my = Math.max(0, (pg.offsetHeight * z.z - st.clientHeight) / 2 + 60);
  z.x = clamp(z.x, -mx, mx); z.y = clamp(z.y, -my, my); if (z.z <= 1.001) { z.z = 1; z.x = 0; z.y = 0; }
}
function peZoomApply(smooth) {
  const z = PE.zm, pg = $('#peCropPg'); pg.style.transition = smooth && !reducedMotion() ? 'transform .34s cubic-bezier(.22,1,.36,1)' : 'none'; pg.style.setProperty('--z', z.z);
  pg.style.transform = z.z === 1 ? '' : 'translate(' + z.x.toFixed(1) + 'px,' + z.y.toFixed(1) + 'px) scale(' + z.z.toFixed(3) + ')'; pg.classList.toggle('zoomed', z.z > 1); $('#peCropStage').classList.toggle('zoomed', z.z > 1);
  $('#peZmOut').disabled = z.z <= 1; $('#peZmIn').disabled = z.z >= PE_ZMAX; $('#peZmFit').disabled = z.z <= 1; if (PE_ER.hot) erHot(null); peWipeSet(PE.wipe || 0.5, smooth, true);
}
function peZoomAt(nz, cx, cy, smooth) {          // the point under (cx, cy) stays where it is
  const z = PE.zm, r = $('#peCropStage').getBoundingClientRect(); nz = clamp(nz, 1, PE_ZMAX);
  if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
  const ox = cx - (r.left + r.width / 2), oy = cy - (r.top + r.height / 2), px = (ox - z.x) / z.z, py = (oy - z.y) / z.z;
  z.x = ox - nz * px; z.y = oy - nz * py; z.z = nz; peZoomClamp(); peZoomApply(smooth);
}
function peZoomReset(smooth) { PE.zm = { z: 1, x: 0, y: 0 }; peZoomApply(smooth); }
function peZoomBind() {
  const st = $('#peCropStage'), ptr = new Map(); let pan = null, pinch = null;
  $('#peZmIn').addEventListener('click', () => peZoomAt(PE.zm.z * 1.6, null, null, true)); $('#peZmOut').addEventListener('click', () => peZoomAt(PE.zm.z / 1.6, null, null, true)); $('#peZmFit').addEventListener('click', () => peZoomReset(true));
  st.addEventListener('wheel', e => {
    if (PE.one == null) return;
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); peZoomAt(PE.zm.z * Math.exp(-e.deltaY * 0.012), e.clientX, e.clientY, false); }
    else if (PE.zm.z > 1) { e.preventDefault(); PE.zm.x -= e.deltaX; PE.zm.y -= e.deltaY; peZoomClamp(); peZoomApply(false); }
  }, { passive: false });
  let gz = 1; st.addEventListener('gesturestart', e => { e.preventDefault(); gz = PE.zm.z; }); st.addEventListener('gesturechange', e => { e.preventDefault(); peZoomAt(gz * e.scale, e.clientX, e.clientY, false); });          // Safari's pinch
  st.addEventListener('dblclick', e => {
    if (PE.one == null || e.target.closest('#peWipe, .pe-glass, .pe-crop-box .h, #peDimLayer, #peErLayer, #peEraseX') || (PE.mode === 'crop' && peHandMode() && e.target.closest('#peCropBox'))) return;
    PE.zm.z > 1 ? peZoomReset(true) : peZoomAt(2.5, e.clientX, e.clientY, true);
  });
  st.addEventListener('pointerdown', e => {
    if (PE.one == null || e.target.closest('#peWipe, .pe-glass, #peCropBox [data-h], #peDimLayer, #peEraseX')) return; ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: PE.zm.z }; pan = null; st.setPointerCapture(e.pointerId); }
    else if (PE.zm.z > 1 && e.button === 0 && !(e.target.id === 'peErLayer' && !PE_ER.space)) { pan = { x: e.clientX, y: e.clientY, ox: PE.zm.x, oy: PE.zm.y }; st.setPointerCapture(e.pointerId); st.classList.add('panning'); }
  });
  st.addEventListener('pointermove', e => {
    if (!ptr.has(e.pointerId)) return; ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && ptr.size >= 2) { const [a, b] = [...ptr.values()]; peZoomAt(pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, false); }
    else if (pan) { PE.zm.x = pan.ox + e.clientX - pan.x; PE.zm.y = pan.oy + e.clientY - pan.y; peZoomClamp(); peZoomApply(false); }
  });
  const up = e => { ptr.delete(e.pointerId); if (ptr.size < 2) pinch = null; if (!ptr.size) { pan = null; st.classList.remove('panning'); } };
  st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
}
function peOneRefresh() {
  const d = PE.d, ids = peTargets(), win = $('#peWin');
  if (PE.one != null && (!peOneMode() || !ids.length)) PE.one = null;
  if (PE.one != null && !ids.includes(PE.one)) PE.one = ids[0];
  const on = PE.one != null; win.classList.toggle('one', on); win.classList.toggle('hand', on && PE.mode === 'crop' && peHandMode());
  if (!on) { PE.erOn = false; PE.oneEr = ''; $('#peErBtn').hidden = $('#peErDiv').hidden = true; $('#peErBtn').setAttribute('aria-pressed', 'false'); dimLarge(); erLarge(); win.classList.remove('wipe'); peSweepEnd(); PE.oneSig = ''; PE.zmFor = null; PE.shownKey = null; if (PE.zm && PE.zm.z !== 1) peZoomReset(false); return; }
  if (PE.zmFor !== PE.one) { PE.zmFor = PE.one; if (PE.zm.z !== 1) peZoomReset(false); }
  const sl = d.slots[PE.one], pos = ids.indexOf(PE.one) + 1, tilt = peTilted(sl), cmp = $('#peOneCmp');
  $('#peCropName').textContent = peOf(pos, ids.length); $('#peCropName').setAttribute('aria-label', 'Page ' + pos + ' of ' + ids.length); $('#peCropPrev').disabled = pos <= 1; $('#peCropNext').disabled = pos >= ids.length;
  const cl = PE.mode === 'clean', can = cl ? !!(PE.cl.bg || PE.cl.sp) : tilt; if (!cl) PE.erOn = false;
  const er = cl && !!PE.erOn, showCmp = (PE.mode === 'skew' && tilt || cl && can) && !er, crop = PE.mode === 'crop';
  $('#peErBtn').hidden = $('#peErDiv').hidden = !cl; $('#peErBtn').setAttribute('aria-pressed', String(er));
  win.classList.toggle('can-cmp', showCmp);
  cmp.disabled = !showCmp; cmp.setAttribute('aria-pressed', String(showCmp && PE.orig)); cmp.title = '';
  win.classList.toggle('wipe', showCmp && PE.orig); $('#peSideA').textContent = tx('pe.view.orig'); $('#peSideB').textContent = tx(cl ? 'pe.view.cleaned' : 'pe.view.leveled');
  PE.sides = { a: showCmp && PE.orig, b: showCmp };          // beside the line both say what is shown; with the original switched off, one label names the page you see
  const hint = crop ? '' : cl && !can ? tx('pe.view.noclean') : PE.mode === 'skew' && !tilt ? (PE.skewSeen.get(PE.one) === peSkewKey(sl) ? tx('pe.skew.none').replace(/\.$/, '') : tx('pe.view.notleveled')) : '', hb = $('#peOneHint');
  if (hint) hb.firstChild.textContent = hint; hb.classList.toggle('on', !!hint);
  const sig = [PE.mode, PE.one, sl.src, sl.skew || 0, sl.vskew || 0, sl.warp || 0, sl.bg || 0, sl.sp || 0, PE.mode === 'dim' ? '' : dimKey(sl), erKey(sl), PE.mode !== 'crop' && sl.crop ? sl.crop.join(',') : '', peOneRot(sl), S.pdf.gen || 0, cl ? PE.cl.bg + '' + PE.cl.sp : ''].join('|');
  if (sig !== PE.oneSig) { PE.oneSig = sig; peOneShow(); }
  peSideLayout(); peOneFrame(); dimLarge(); erLarge();
}
function peOneOpen(id) {
  PE.oneAuto = false;
  if (!peOneMode() || PE.busy || !peTargets().includes(id)) return;
  PE.one = id; PE.oneFrom = id; peState(); $('#peOneBack').focus({ preventScroll: true });
  const v = $('#peCropView'); if (v.animate && !reducedMotion()) v.animate([{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: PE_ONE_MS, easing: PE_ONE_EASE });
}
function peOneClose() {
  if (PE.one == null) return; const id = PE.one; PE.one = null; PE.oneAuto = false; PE.erOn = false; peState();
  const c = $('#peGrid').querySelector('.page-card[data-id="' + id + '"]'), w = $('#peWrap'); if (c) { c.scrollIntoView({ block: 'nearest' }); c.focus({ preventScroll: true }); }
  if (w.animate && !reducedMotion()) w.animate([{ opacity: 0 }, { opacity: 1 }], { duration: PE_ONE_MS, easing: PE_ONE_EASE });
}
function peOneStep(dir) {
  const ids = peTargets(), j = ids.indexOf(PE.one) + dir; if (PE.one == null || j < 0 || j >= ids.length) return;
  PE.one = ids[j]; peOneRefresh();
}
function peWipeSet(v, smooth, glide) {          // glide: the line is being moved by the opening glide, so where it will rest (PE.wipeTo) is left as it was
  const pg = $('#peCropPg'), m = clamp((15 / ((PE.zm && PE.zm.z) || 1)) / Math.max(1, pg.offsetWidth), 0.01, 0.2);          // the line's knob always stays on the page
  v = clamp(v, m, 1 - m); PE.wipe = v; if (!glide) PE.wipeTo = v; pg.style.setProperty('--wp', v); $('#peWipe').setAttribute('aria-valuenow', String(Math.round(v * 100))); peSideLayout(smooth);
}
/* The Original / Cleaned labels and the line's knob follow what is in view, not the page's corners: zoomed or moved, each label stays at the edge of its side
   (a side with no room fades out, because then the other one is all you see), and the knob stays level with the middle of the window */
const PE_SIDE_W = {};
function peSideLayout(smooth) {
  if (PE.one == null) return;
  const st = $('#peCropStage'), pg = $('#peCropPg'), z = PE.zm || { z: 1, x: 0, y: 0 }, sw = st.clientWidth, sh = st.clientHeight, pw = pg.offsetWidth, ph = pg.offsetHeight; if (!pw) return;
  const L = sw / 2 + z.x - pw * z.z / 2, T = sh / 2 + z.y - ph * z.z / 2, R = L + pw * z.z, B = T + ph * z.z, vl = Math.max(L, 0), vr = Math.min(R, sw), vt = Math.max(T, 0), vb = Math.min(B, sh);
  pg.style.setProperty('--ky', clamp(((vt + vb) / 2 - T) / z.z, 14, Math.max(14, ph - 14)) + 'px'); pg.style.setProperty('--kt', smooth && !reducedMotion() ? '.34s' : '0s');
  const sd = PE.sides || { a: false, b: false }, line = clamp(L + (PE.wipe || 0.5) * pw * z.z, vl, vr), y = Math.max(vt, 0) + 8;
  const put = (el, on, x) => { const t = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)'; if (el.style.transform !== t) { el.style.transition = smooth && !reducedMotion() ? 'opacity .25s var(--ease-ui),transform .34s cubic-bezier(.22,1,.36,1)' : 'opacity .25s var(--ease-ui)'; el.style.transform = t; } el.classList.toggle('on', on); };
  const a = $('#peSideA'), b = $('#peSideB'), wa = PE_SIDE_W[a.textContent] || (PE_SIDE_W[a.textContent] = a.offsetWidth), wb = PE_SIDE_W[b.textContent] || (PE_SIDE_W[b.textContent] = b.offsetWidth);
  const wipe = $('#peWin').classList.contains('wipe'), inset = Math.max(8, y < 52 ? 56 - vl : 0), ax = vl + inset, okA = sd.a && (!wipe || line - ax >= wa + 10), bx = vr - (sd.a ? inset : 8) - wb, okB = sd.b && (!wipe || bx - line >= 10);
  put(a, okA, ax); put(b, okB, bx);
}
/* when a page is leveled (or put back) its music moves a little on the page: a crop it already has is moved by the same amount and keeps its size */
async function peFollow(sl, to) {
  if (!sl.crop || sl.half) return null;
  const a = await peRawBox(sl), b = await peRawBox(Object.assign({}, sl, to)); if (!a || !b) return null;
  const c = sl.crop, w = c[2] - c[0], h = c[3] - c[1], x = clamp(c[0] + (b[0] + b[2] - a[0] - a[2]) / 2, 0, 1 - w), y = clamp(c[1] + (b[1] + b[3] - a[1] - a[3]) / 2, 0, 1 - h);
  return peRound([x, y, x + w, y + h]);
}
/* Manual: drag the frame or its handles; the first drag starts from the frame that was found */
const PE_MIN = 0.06;
function peCropBind() {
  const box = $('#peCropBox'); let drag = null;
  box.addEventListener('pointerdown', e => {
    const h = e.target.dataset.h; if (!h || !peHandMode() || !peBoxNow) return; e.preventDefault(); box.setPointerCapture(e.pointerId);
    const sl = PE.d.slots[PE.one], lim = sl.half && sl.crop ? sl.crop : [0, 0, 1, 1];
    drag = { h, x: e.clientX, y: e.clientY, c: peBoxNow.slice(), r: $('#peCropPg').getBoundingClientRect(), lim }; box.classList.add('dragging');
  });
  box.addEventListener('pointermove', e => {
    if (!drag) return; const dx = (e.clientX - drag.x) / drag.r.width, dy = (e.clientY - drag.y) / drag.r.height, c = drag.c.slice(), h = drag.h, L = drag.lim;
    if (h === 'move') { const w = c[2] - c[0], hh = c[3] - c[1], x = clamp(c[0] + dx, L[0], L[2] - w), y = clamp(c[1] + dy, L[1], L[3] - hh); c[0] = x; c[2] = x + w; c[1] = y; c[3] = y + hh; }
    else { if (h.includes('w')) c[0] = clamp(c[0] + dx, L[0], c[2] - PE_MIN); if (h.includes('e')) c[2] = clamp(c[2] + dx, c[0] + PE_MIN, L[2]); if (h.includes('n')) c[1] = clamp(c[1] + dy, L[1], c[3] - PE_MIN); if (h.includes('s')) c[3] = clamp(c[3] + dy, c[1] + PE_MIN, L[3]); }
    peHandSet(PE.one, c); peCropPaint(c);
  });
  const end = () => { if (drag) peCropPaintAll(); drag = null; box.classList.remove('dragging'); peActs(); }; box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  document.querySelectorAll('input[name=peCropMode]').forEach(r => r.addEventListener('change', e => { PE.cropMode = e.target.value; peCropTicks(); if (peHandMode() && PE.one == null) { const t = peTargets(); if (t.length) { PE.one = t[0]; PE.oneAuto = true; } } else if (!peHandMode() && PE.oneAuto && PE.one != null) PE.one = null; if (!peHandMode()) PE.oneAuto = false; peState(); if (PE.cropReading) peCropReadSay(PE.cropPc); }));          // Manual opens one page to draw on; Auto takes you back to all the pages, unless you opened that page yourself
  peApplyClick('#peCropAuto', peCropGo, peCropClear);
  $('#peCropPad').addEventListener('input', e => { $('#peCropPadVal').textContent = e.target.value + '%'; paintRange(e.target); peCropPaintAll(); peOneFrame(); peActs(); });
  $('#peCropSame').addEventListener('change', () => { peCropPaintAll(); peOneFrame(); peActs(); }); $('#peCropPrev').addEventListener('click', () => peOneStep(-1)); $('#peCropNext').addEventListener('click', () => peOneStep(1));
  $('#peOneBack').addEventListener('click', peOneClose); $('#peOneCmp').addEventListener('click', () => { if (PE.erOn) { PE.erOn = false; PE.orig = true; } else PE.orig = !PE.orig; peOneRefresh(); });
  { const wp = $('#peWipe'); let on = false;          // the line between the original and the leveled page
    wp.addEventListener('pointerdown', e => { e.preventDefault(); PE.wipeRun = (PE.wipeRun || 0) + 1; wp.setPointerCapture(e.pointerId); on = true; });
    wp.addEventListener('pointermove', e => { if (!on) return; const r = $('#peCropPg').getBoundingClientRect(); peWipeSet((e.clientX - r.left) / r.width); });
    const up = () => { on = false; }; wp.addEventListener('pointerup', up); wp.addEventListener('pointercancel', up);
    wp.addEventListener('keydown', e => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); e.stopPropagation(); peWipeSet((PE.wipe || 0.5) + (e.key === 'ArrowLeft' ? -0.05 : 0.05)); }); }
  /* Add pages: choose, place, add */
  const kind = () => (document.querySelector('input[name=peAddKind]:checked') || {}).value || 'blank';
  document.querySelectorAll('input[name=peAddKind]').forEach(r => r.addEventListener('change', () => swapText($('#peAddGo'), kind() === 'pdf' ? 'Choose PDF…' : 'Insert', true)));
  $('#peAddGo').addEventListener('click', () => { if (PE.batch) { $('#peBatchAddIn').click(); return; } if (kind() === 'pdf') $('#peAddIn').click(); else peAdd('blank'); });
  $('#peAddIn').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) peAdd('pdf', f); });
  const zs = document.querySelector('#pdfDlg .pe-zoom-in'), zsSet = (v, now) => { zs.value = clamp(v, -50, 50); paintRange(zs); $('#peZoomOut').disabled = +zs.value <= -50; $('#peZoomIn').disabled = +zs.value >= 50; peZoomSet(+zs.value, now); };          // the thumb and fill follow the pointer at once; the grid takes the last value once a frame (peZoomSet)
  zs.addEventListener('input', () => zsSet(+zs.value)); $('#peZoomOut').addEventListener('click', () => zsSet(+zs.value - 10)); $('#peZoomIn').addEventListener('click', () => zsSet(+zs.value + 10)); zsSet(+zs.value, true);          // the page-size slider, and its minus and plus, set the page cards' width
  peCleanBind(); peZoomBind(); $('#peSplitGo').addEventListener('click', peSplitGo); peApplyClick('#peSkewGo', peSkewGo, peSkewClear);
}
/* which pages look like two pages side by side (wider than tall); a cropped page counts by the part that is kept */
async function peAspectOf(sl) {
  PE.asp = PE.asp || new Map(); let a = PE.asp.get(sl.src);
  if (a == null) { const pg = await S.pdf.doc.getPage(sl.src + 1), v = pg.getViewport({ scale: 1, rotation: pg.rotate || 0 }); a = v.width / v.height; PE.asp.set(sl.src, a); }
  return (sl.rot || 0) % 180 ? 1 / a : a;
}
/* ---- Split spreads: spreads found on their own are ticked; any other page can be ticked too ---- */
async function peSplitGo() {
  const d = PE.d, ids = peSplitIds(); if (!ids.length) return;
  const res = new Map();
  const ok = await peEach(ids, '#peSplitGo', async id => {
    const sl = d.slots[id], c = sl.crop || [0, 0, 1, 1], g = peGutter(await peScanOf(sl), c);
    res.set(id, [peRound([c[0], c[1], g, c[3]]), peRound([g, c[1], c[2], c[3]])]);
  });
  if (!ok) return;
  pePush();
  ids.forEach(id => { const sl = d.slots[id], [L, R] = res.get(id), ni = d.slots.length; d.slots.push({ src: sl.src, rot: sl.rot || 0, x: false, c: false, nw: !!sl.nw, blank: !!sl.blank, crop: R, dim: dimKey(sl) ? sl.dim.map(b => b.slice()) : null, er: sl.er || null, skew: sl.skew || 0, vskew: sl.vskew || 0, warp: sl.warp || 0, bg: sl.bg || 0, sp: sl.sp || 0, half: 'R' }); sl.crop = L; sl.half = 'L'; d.order.splice(d.order.indexOf(id) + 1, 0, ni); if (PE.splitSel) PE.splitSel.delete(id); });
  PE.rustle = true; peRender(true); peSay('#peSplitStatus', '');
}
/* ---- Clean: the choices are written onto the ticked pages; the pages are drawn cleaned from then on, and the export draws them cleaned from the original scan ---- */
function peCleanGo() {
  const d = PE.d, ids = peTargets(), cl = PE.cl; if (!ids.length || (!cl.bg && !cl.sp)) return;
  pePush(); ids.forEach(id => { d.slots[id].bg = cl.bg; d.slots[id].sp = cl.sp; }); PE.rustle = true; peRender(true); peToast(tx('pe.clean.done', { pages: peN(ids.length), n: ids.length }));
}
function peCleanClear() {
  const d = PE.d, ids = peTargets().filter(id => peCleaned(d.slots[id])); if (!ids.length) return;
  pePush(); ids.forEach(id => { d.slots[id].bg = 0; d.slots[id].sp = 0; }); PE.rustle = true; peRender(true); peToast('');
}
function peCleanBind() {
  [['peClBg', 'bg'], ['peClSp', 'sp']].forEach(([name, key]) => document.querySelectorAll('input[name=' + name + ']').forEach(r => {
    r.closest('label').addEventListener('pointerdown', () => { r._was = r.checked; });          // pressing the chosen one again takes the choice away
    r.addEventListener('click', () => { if (r._was) { r.checked = false; PE.cl[key] = 0; } else PE.cl[key] = +r.value; r._was = false; peActs(); if (PE.one != null) peOneRefresh(); });
    r.addEventListener('keydown', e => { if (e.key === ' ' && r.checked) { e.preventDefault(); r.checked = false; PE.cl[key] = 0; peActs(); if (PE.one != null) peOneRefresh(); } });
  }));
  peApplyClick('#peCleanGo', peCleanGo, peCleanClear);
}
/* ---- Re-kilter: levels the turn, the slant and the bend of each ticked page ---- */
/* Re-kilter remembers the pages it has looked at (leveled, or found level) as they stand now, so its button greys out when there is nothing left for it to do */
const peSkewKey = sl => sl.src + '|' + (sl.skew || 0) + '|' + (sl.vskew || 0) + '|' + (sl.warp || 0) + '|' + (S.pdf.gen || 0);
PE.skewSeen = new Map();
/* what Re-kilter gives one page: [skew, vskew, warp, the crop that follows (null when it stays)]; the System layout levels its tilted pages with the same rule */
async function peLevelOne(sl) {
  const sc = await peScan(sl.src, 760, null), reg = peInkBox(sc, 0.01), f = peFit(sc, reg), lvl = f.gain < 0.02 || (Math.abs(f.a) < 0.15 && Math.abs(f.k) < 0.004), a = lvl ? 0 : f.a, k = lvl ? 0 : (Math.abs(f.k) < 0.004 ? 0 : f.k), l = peLean(sc, a, reg), v = Math.abs(a - l.deg) < 0.1 ? 0 : -(l.deg - a), same = sl.skew === -a && sl.vskew === v && sl.warp === k;
  return [-a, v, k, same ? null : await peFollow(sl, { skew: -a, vskew: v, warp: k })];
}
async function peSkewGo() {
  const d = PE.d, ids = peTargets(); if (!ids.length) return;
  const res = new Map();
  const ok = await peEach(ids, '#peSkewGo', async id => { res.set(id, await peLevelOne(d.slots[id])); });
  if (!ok) return;
  if (!ids.some(id => { const [v, lv, wk, crop] = res.get(id), sl = d.slots[id]; return v !== (sl.skew || 0) || lv !== (sl.vskew || 0) || wk !== (sl.warp || 0) || (crop && String(crop) !== String(sl.crop || '')); })) { ids.forEach(id => PE.skewSeen.set(id, peSkewKey(d.slots[id]))); peToast(tx('pe.skew.none')); peActs(); return; }          // nothing to level, so no step is added
  pePush(); let n = 0; ids.forEach(id => { const [v, lv, wk, crop] = res.get(id), sl = d.slots[id]; sl.skew = v; sl.vskew = lv; sl.warp = wk; if (crop) sl.crop = crop; if (v || lv || wk) n++; });
  ids.forEach(id => PE.skewSeen.set(id, peSkewKey(d.slots[id]))); PE.rustle = true; peRender(true); peToast(n ? tx(n === 1 ? 'pe.skew.one' : 'pe.skew.many', { n }) : tx('pe.skew.none'));
}
async function peSkewClear() {
  const d = PE.d, ids = peTargets().filter(id => peTilted(d.slots[id])), flat = { skew: 0, vskew: 0, warp: 0 }, res = new Map(); if (!ids.length) return;
  if (ids.some(id => d.slots[id].crop && !d.slots[id].half) && !await peEach(ids, '#peSkewClear', async id => { res.set(id, await peFollow(d.slots[id], flat)); })) return;
  pePush(); ids.forEach(id => { const sl = d.slots[id]; Object.assign(sl, flat); if (res.get(id)) sl.crop = res.get(id); }); PE.rustle = true; peRender(true); peToast('');
}
/* Watermark: tick the pages that get it, then press Watermark. Once it is on, the ticks and the settings change the pages at once. Changing a setting before it is added adds it to the ticked pages */
function peWmSet(on) {
  const d = PE.d, w = d.wm, sel = PE.wmSel; w.on = !!on;
  if (PE.batch) {
    const fids = new Set((d.fileOrder || []).filter(fid => peBatchFileTicked(fid, 'wm')));
    d.order.forEach(id => { d.slots[id].nw = on ? !fids.has(peSlotFileId(d.slots[id])) : false; });
  } else {
    d.order.forEach(id => { d.slots[id].nw = on ? !!sel && !sel.has(id) : false; });
  }
  if (!on) PE.wmSel = null;
  if (on) { PE.wmSel = null; if (!(w.text || '').trim()) w.text = WM_DEFAULT.text; }
}
function peWmTouch() {
  if (PE.d.wm.on) { peRepaint(); peState(); return; }
  const any = PE.batch ? (PE.d.fileOrder || []).some(fid => peBatchFileTicked(fid, 'wm')) : peActiveOrder().some(id => !PE.d.slots[id].x && peWmSel(id));
  if (!any) { peState(); return; }          // no page ticked: nothing to add it to
  peWmSet(true); peRender(false); edSay('pe', 'wm');
  if (PE.d.wm.musicOnly) peWmEnsureMusic();
}
function closePdfEditor(keep) {
  if (PE.exporting) PE.expStop = true;
  PE.wmMusicRun++;
  PE_HIST.open(false); peAddSettle(!!keep); edLeadStop('pe'); peDragEnd(true); sheetHide($('#pdfDlg')); PE.d = null;
  if (sysOn() && S.pdf && S.pdf.keep.some(i => !SYS.byPage.has(i))) sysKick();
}
async function peApply() {
  const d = PE.d; if (!d) return;
  if (d.wm.on && d.wm.musicOnly) await peWmEnsureMusic();
  if (PE.d !== d) return;
  if (d.wm.on && !d.order.some(id => !d.slots[id].x && !d.slots[id].nw)) peWmSet(false);          // a watermark on no pages is no watermark
  peBatchSyncOrder();
  const nextFiles = (d.fileOrder || []).map(fid => peFileById(fid)).filter(Boolean);
  const origFiles = PE.addBase && PE.addBase.files ? PE.addBase.files : (S.pdf.files || []);
  const filesChanged = nextFiles.length !== origFiles.length || nextFiles.some((f, i) => f.id !== origFiles[i].id || f.doc !== origFiles[i].doc);
  const changed = filesChanged || recipeSig(d) !== recipeSig(recipeOf());
  if (!S.pdf || !changed) {
    S.pdf.fixOrder = (d.fixOrder || PE_FIX_DEFAULT).slice();
    S.pdf.protect = peCopyProt(d.protect);
    closePdfEditor(true);
    if (S.pdf) setChips();
    return;
  }
  const was = Transport.playing, at = Transport.now();          // if the video was playing, it carries on from the same moment
  Transport.pause();
  // Snapshot pre-editor S.pdf.files (before any in-session peHandleDrop/peAdd mutation) so Main Undo restores them cleanly
  if (S.pdf.files.length !== origFiles.length || S.pdf.files.some((f, i) => f.id !== origFiles[i].id || f.doc !== origFiles[i].doc)) {
    S.pdf.files = origFiles.map(f => Object.assign({}, f));
    syncPdfPrimary(S.pdf, S.pdf.files[0]);
  }
  pushHistory(); const base = S.history.length;                  // one step in the main Undo: the pages, files, and turns as they were
  if (nextFiles.length) {
    /* a file moved or removed shifts every later file's page numbers: each slot, and the page pictures kept for them, follow their file to its new place */
    const newOff = new Map(); let off = 0; nextFiles.forEach(f => { newOff.set(f.id, off); off += f.n; });
    if (nextFiles.length !== PE.files.length || nextFiles.some(f => newOff.get(f.id) !== f.offset)) {
      const moveTo = src => { const h = pdfFileOf(src, PE.files); return h && newOff.has(h.file.id) ? newOff.get(h.file.id) + h.local : 0; };
      d.slots.forEach(s => { if (s) s.src = moveTo(s.src); });
      const nt = new Array(off).fill(null);
      (S.thumbs || []).forEach((t, i) => { if (!t) return; const h = pdfFileOf(i, PE.files); if (h && newOff.has(h.file.id)) nt[newOff.get(h.file.id) + h.local] = t; });
      S.thumbs = nt; S.pdf.gen = (S.pdf.gen || 0) + 1; VT.clear(); VTpending.clear(); PEA.cache.clear(); PDF_MUSIC.clear();
    }
    PE.files = nextFiles;
    S.pdf.files = nextFiles.map(f => Object.assign({}, f));
    syncPdfPrimary(S.pdf, S.pdf.files[0]);
  }
  S.pdf.fixOrder = (d.fixOrder || PE_FIX_DEFAULT).slice();
  S.pdf.protect = peCopyProt(d.protect);
  closePdfEditor(true);
  SYS.noted = false; setRecipe(d); S.time = was ? clamp(at, S.vStart, vEnd()) : S.vStart; rebuildSpreads(false);
  if (S.history.length > base) S.history.length = base;
  setChips(); updateTimeUI(true); TL.staticDirty = true; stageDirty = true;
  if (!SYS.noted) toast(tx('pdf.invideo', { pages: peN(S.pdf.keep.length) }));          // marks cleared on a page matter more than the count
  if (was) Transport.play();
}
const peSvg = {
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/></svg>',
  rot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>',
  dup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
  del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  wm: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 13V8.5C14 7 15 7 15 5a3 3 0 0 0-6 0c0 2 1 2 1 3.5V13"/><path d="M20 15.5a2.5 2.5 0 0 0-2.5-2.5h-11A2.5 2.5 0 0 0 4 15.5V17a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1z"/><path d="M5 22h14"/></svg>'
};
/* a card waiting for its picture shows the softened paper (the shared waiting look, at --inactive); the wait pill with the shared sweep is over the pages (peLoadPill), so a long load never looks frozen */
function peLoadOn(card) { card.classList.add('loading'); if (!PE.lpT) peLoadPill(); }          // a pill already due need not be asked for by every card
const PE_WAIT_DELAY = 350;          // the video preview's own wait: the pill shows only when a page takes longer than this
const peLoadNeed = () => {          // a page the user is looking at is waiting; a card far down the list that is still being made says nothing
  if ($('#pdfDlg').hidden) return false; if (PE.one != null) return !!document.querySelector('#peCropPg.loading');
  const wait = document.querySelectorAll('#peGrid .page-card.loading:not(.far)'); if (!wait.length) return false;          // nothing waiting: no layout is read (opening a long score would otherwise lay out its grid a second time)
  const vp = $('#peWrap').getBoundingClientRect(); return Array.from(wait).some(c => { const r = c.getBoundingClientRect(); return r.bottom > vp.top && r.top < vp.bottom; });
};
function peLoadPill() {
  const body = document.querySelector('#pdfDlg .pe-body'); if (!body || PE.waiting) return;          // a tool's own job speaks through the same pill (peProg)
  if (!peLoadNeed()) { clearTimeout(PE.lpT); PE.lpT = 0; aeWait(body, null); return; }
  if (!PE.lpT) PE.lpT = setTimeout(() => { PE.lpT = 0; if (!PE.waiting && peLoadNeed()) aeWait(body, 0); }, PE_WAIT_DELAY);
}
function peThumbReady(src) {
  if (!PE.d || $('#pdfDlg').hidden) return;
  document.querySelectorAll('#peGrid .page-card').forEach(c => {
    if (+c.dataset.src !== src) return;
    if (c.classList.contains('pe-stack')) {
      const f = peFileById(+c.dataset.fid);
      if (f) peDrawStackCard(c, f);
    } else {
      const sl = PE.d.slots[+c.dataset.id];
      if (sl) peDrawCard(c, sl);
    }
    c.classList.remove('loading');
  });
  peLoadPill();
}
/* a card's picture comes from the page's thumbnail, turned to match; drawn at twice its size on screen so it stays crisp */
const PE_CH = 280;
const peCardSize = sl => { const w = Math.round(PE_CH * peAspect()); return (sl.rot || 0) % 180 ? [PE_CH, w] : [w, PE_CH]; };          // a page turned a quarter takes its own wide shape
function peDrawCard(card, sl, frame) {
  const cv = card.querySelector('canvas'), rot = sl.rot || 0, side = rot % 180 !== 0, sz = peCardSize(sl);
  cv.style.aspectRatio = sz[0] + ' / ' + sz[1]; card._ar = sz[1] / sz[0]; card.style.setProperty('--pg-ar', sz[0] + ' / ' + sz[1]);          // the card keeps its shape while its picture is freed
  if (card._far) { if (cv.width !== 1 || cv.height !== 1) { cv.width = 1; cv.height = 1; } return; }          // far off screen: a long score keeps pictures only for the cards near the view
  if (cv.width !== sz[0] || cv.height !== sz[1]) { cv.width = sz[0]; cv.height = sz[1]; }
  const x = cv.getContext('2d'), w = cv.width, h = cv.height;
  if (PE.mode === 'crop' && !sl.x && !(sl.crop && !sl.half)) {          // in Crop: an uncropped page shows whole, with the frame it will get and the rest dimmed; a cropped page shows its result
    const t = peFullThumb(sl), id = +card.dataset.id; x.fillStyle = 'rgb(' + thumbPaper(t).join(',') + ')'; x.fillRect(0, 0, w, h); if (!t) return; x.imageSmoothingQuality = 'high';
    if (frame === undefined) frame = peCropOn(id) ? peCropBox(id) : null;
    const k = Math.min(w / (side ? t.height : t.width), h / (side ? t.width : t.height)), tw = t.width * k, th = t.height * k, b = frame && frame.box;
    x.save(); x.translate(w / 2, h / 2); x.rotate(rot * Math.PI / 180); x.drawImage(t, -tw / 2, -th / 2, tw, th);
    if (b) { const fx = -tw / 2 + b[0] * tw, fy = -th / 2 + b[1] * th, fw = (b[2] - b[0]) * tw, fh = (b[3] - b[1]) * th, cs = getComputedStyle(document.documentElement);
      x.fillStyle = cs.getPropertyValue('--crop-scrim').trim() || 'rgba(10,14,30,.42)'; x.fillRect(-tw / 2, -th / 2, tw, fy + th / 2); x.fillRect(-tw / 2, fy + fh, tw, th / 2 - fy - fh); x.fillRect(-tw / 2, fy, fx + tw / 2, fh); x.fillRect(fx + fw, fy, tw / 2 - fx - fw, fh);
      x.strokeStyle = PE.accent || cs.getPropertyValue('--accent').trim() || '#3f55e6'; x.lineWidth = 3; if (frame.shared) x.setLineDash([9, 6]); x.strokeRect(fx, fy, fw, fh); }          // a dashed frame is borrowed: the page has no music of its own
    x.restore(); return;
  }
  const t = slotBase(PE.mode === 'dim' && dimKey(sl) ? Object.assign({}, sl, { dim: null }) : sl, peAspect());          // in Dim the boxes are live on top, so the picture under them is drawn without the dimming
  x.fillStyle = 'rgb(' + thumbPaper(t).join(',') + ')'; x.fillRect(0, 0, w, h); if (!t) return; x.imageSmoothingQuality = 'high';          // the padding around a page that is smaller than its card (Resize) is the page's own paper
  const W = side ? h : w, H = side ? w : h, ta = t.width / t.height, fw = Math.min(W, H * ta), fh = fw / ta;                // the picture is fitted into the card, whatever shape the page was drawn at
  x.save(); x.translate(w / 2, h / 2); x.rotate(rot * Math.PI / 180); x.drawImage(t, -fw / 2, -fh / 2, fw, fh); x.restore();
  const wm = PE.d && PE.d.wm;
  if (wmForSlot(wm, sl)) drawWatermark(x, wm, 0, 0, w, h);
}
/* the theme changed with the PDF Editor open: the crop frame's color is read again and the cards are drawn again */
function peColorsChanged() { if (!PE.d || $('#pdfDlg').hidden) return; PE.accent = TL.C.accent; peRepaint(); }
const peRepaint = () => document.querySelectorAll('#peGrid .page-card').forEach(c => {
  if (c.classList.contains('pe-stack')) { const f = peFileById(+c.dataset.fid); if (f) peDrawStackCard(c, f); return; }
  const sl = PE.d.slots[+c.dataset.id]; if (sl) peDrawCard(c, sl);
});
function peDrawStackCard(card, f) {
  if (!PE.d) return;
  const firstId = PE.d.order.find(id => !PE.d.slots[id].x && peSlotFileId(PE.d.slots[id]) === f.id) ?? PE.d.order.find(id => peSlotFileId(PE.d.slots[id]) === f.id);
  const sl = firstId != null ? PE.d.slots[firstId] : { src: f.offset, rot: 0, x: false, c: false, nw: false };
  card.dataset.src = sl.src;
  const cv = card.querySelector('canvas'), asp = PE.d && PE.d.size ? recipeAspect(PE.d) : f.aspect0, w = Math.round(PE_CH * asp), h = PE_CH;
  cv.style.aspectRatio = w + ' / ' + h; card._ar = h / w; card.style.setProperty('--pg-ar', w + ' / ' + h);
  if (card._far) { if (cv.width !== 1 || cv.height !== 1) { cv.width = 1; cv.height = 1; } return; }
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const x = cv.getContext('2d');
  const t = slotBase(sl, asp);
  x.fillStyle = 'rgb(' + thumbPaper(t).join(',') + ')'; x.fillRect(0, 0, w, h);
  if (!t) { ensureThumb(sl.src); return; }
  x.imageSmoothingQuality = 'high';
  const ta = t.width / t.height, fw = Math.min(w, h * ta), fh = fw / ta;
  x.save(); x.translate(w / 2, h / 2); x.rotate((sl.rot || 0) * Math.PI / 180); x.drawImage(t, -fw / 2, -fh / 2, fw, fh); x.restore();
  const wm = PE.d && PE.d.wm;
  if (wmForSlot(wm, sl) && peBatchFileTicked(f.id, 'wm')) drawWatermark(x, wm, 0, 0, w, h);
}
function peStackCard(fid) {
  const f = peFileById(fid); if (!f) return document.createElement('div');
  const pages = PE.d.order.filter(id => !PE.d.slots[id].x && peSlotFileId(PE.d.slots[id]) === fid).length;
  const el = document.createElement('div');
  el.className = 'page-card pe-stack'; el.dataset.fid = fid; el.dataset.id = fid; el.dataset.src = f.offset; el.tabIndex = 0; el.setAttribute('role', 'listitem');
  const sheets = f.n >= 3 ? '<i class="pe-stack-sheet s2" aria-hidden="true"></i><i class="pe-stack-sheet s1" aria-hidden="true"></i>' : f.n === 2 ? '<i class="pe-stack-sheet s1" aria-hidden="true"></i>' : '';
  const pill = f.restricted ? '<span class="pe-stack-pill">' + tx('pdf.restricted.pill') + '</span>' : f.done ? '<span class="pe-stack-pill done">' + tx('pdf.done.pill') + '</span>' : '';
  el.innerHTML = '<span class="pe-thumb">' + sheets + '<span class="stack-top"><canvas width="200" height="280"></canvas>' + pill + '</span><span class="tick" aria-hidden="true">' + checkIcon + '</span>'
    + '<span class="pe-tools"><button type="button" data-act="open-file" aria-label="Open file" title="Open file">' + peSvg.open + '</button><button type="button" data-act="del-file" aria-label="Remove file" title="Remove file">' + peSvg.del + '</button></span></span>'
    + '<span class="pe-foot stack"><span class="pe-stack-name" title="' + esc(f.name) + '">' + esc(f.name) + '</span><span class="pe-stack-pgs">' + pages + ' pp.</span></span>';
  el._far = PE.nearN >= 24; el.classList.toggle('far', el._far); PE.nearN++;
  peDrawStackCard(el, f); if (el._far) peIh(el); if (!S.thumbs[f.offset]) peLoadOn(el);
  return el;
}
function peCard(id, sl) {
  const [w, ch] = peCardSize(sl), el = document.createElement('div');
  el.className = 'page-card'; el.dataset.id = id; el.dataset.src = sl.src; el.tabIndex = 0; el.setAttribute('role', 'listitem');
  el.innerHTML = '<span class="pe-thumb"><canvas width="' + w + '" height="' + ch + '"></canvas><span class="tick" aria-hidden="true">' + checkIcon + '</span><span class="pe-hid" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.7 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.6"/><path d="M6.6 6.6C3.6 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M14.1 14.1a3 3 0 0 1-4.2-4.2"/><path d="m2 2 20 20"/></svg></span><span class="pe-lvl" aria-hidden="true">Leveled</span>'
    + '<span class="pe-tools"><button type="button" data-act="open" aria-label="Open page" title="Open page">' + peSvg.open + '</button><button type="button" data-act="rot" aria-label="Rotate page" title="Rotate (R)">' + peSvg.rot + '</button><button type="button" data-act="dup" aria-label="Repeat page" title="Repeat (D)">' + peSvg.dup + '</button>'
    + (sl.c ? '<button type="button" data-act="del" aria-label="Remove this repeat" title="Remove repeat">' + peSvg.del + '</button>' : '') + '</span></span>'
    + '<span class="pe-foot"><span class="pe-pos"></span><span class="num">' + (sl.c ? '<i class="pe-cp" aria-hidden="true">' + peSvg.dup + '</i>' : '') + peLocalNum(sl) + '</span></span>';
  el._far = PE.nearN >= 24; el.classList.toggle('far', el._far); PE.nearN++;          // the first screenful is drawn at once; the rest wait until the view comes near (peFarWatch)
  peDrawCard(el, sl); if (el._far) peIh(el); if (!S.thumbs[sl.src]) peLoadOn(el); if (PE.mode === 'dim') dimMount(el.querySelector('.pe-thumb'), id); return el;          // no picture yet: the card shimmers until its thumbnail arrives
}
/* the cards are built from the draft; when `anim` is set, cards that moved glide to their new places and new ones rise in (FLIP) */
/* a card draws its picture only while it is within a screen or so of the view; scrolling away frees the picture (the canvas shrinks to a pixel, the shape stays), so a 200-page score never holds 200 full pictures */
/* The page-size slider. Input events only store the value; one frame applies the last one. The cards are the width the slider says (fixed columns, left to right),
   so they grow and shrink smoothly with the slider like any zoom; when the number of columns changes, the cards on screen glide from where they were to where they
   are in one motion on the PDF Editor's one motion (PE_ONE_MS, PE_ONE_EASE, the same as the large view and a page changing shape), by transform only. The card
   nearest the middle stays where it is on every step. */
PE.zv = 0; PE.zooming = false; PE.redraw = new Set(); PE.cols = 0; PE.tw = 0; PE.chrome = 0;
const peZsMin = v => +(v <= 0 ? 3.9 + v * 0.018 : 3.9 + v * 0.03).toFixed(2);          // 3.0 to 5.4 control heights wide (90 to 162px): small enough to see many pages, still wide enough for a three-digit number and a three-digit page tag on a repeat, never larger than the large view is for          // the card's width in control heights, rounded once so the template and the column count worked out here always agree
const peZsTpl = v => { const w = 'calc(var(--h-s) * ' + peZsMin(v) + ')'; return 'repeat(auto-fill,minmax(min(' + w + ',100%),' + w + '))'; };          // set on the grid itself, not as a variable the cards inherit
function peZoomSet(v, now) {
  PE.zv = v;
  if (now) { $('#peGrid').style.gridTemplateColumns = peZsTpl(v); peGridMetrics(); return; }
  PE.zooming = true; clearTimeout(PE.zRest); PE.zRest = setTimeout(peZoomRest, 160);
  if (!PE.zRaf) PE.zRaf = requestAnimationFrame(() => { PE.zRaf = 0; peGridFit(); });
}
function peZoomRest() {
  PE.zooming = false; if (!$('#peGrid')) return;
  const todo = Array.from(PE.redraw); PE.redraw.clear();
  todo.forEach(c => {
    if (!c.isConnected || !PE.d) return;
    if (c.classList.contains('pe-stack')) { const f = peFileById(+c.dataset.fid); if (f) peDrawStackCard(c, f); return; }
    const sl = PE.d.slots[+c.dataset.id]; if (sl) peDrawCard(c, sl);
  });
  peGridMetrics();
}
/* what a skipped (far) card needs to keep its true size: its picture's width from the slider, and the room around it, read again when the grid's width changes */
function peGridMetrics() {
  const grid = $('#peGrid'); if (!grid || !grid.isConnected) return;
  const W = grid.getBoundingClientRect().width, card = grid.querySelector('.page-card:not(.far)'); if (!W || !card) { grid.classList.remove('sized'); return; }
  const g = getComputedStyle(grid), c = getComputedStyle(card), foot = card.querySelector('.pe-foot');
  PE.gm = { gap: parseFloat(g.columnGap) || 0, pad: parseFloat(c.paddingLeft) || 0, hs: parseFloat(g.getPropertyValue('--h-s')) || 30 };
  PE.chrome = (parseFloat(c.rowGap) || 0) + foot.offsetHeight;          // the card's padding is added by the browser to a reserved size, so only the gap and the number's row are here
  peFarSize(W); grid.classList.add('sized');
}
/* the columns the grid has at this width and slider value, and the reserved height of every far card (set on the card itself, so no card near the view works out its style again) */
function peFarSize(W) {
  const grid = $('#peGrid'), m = PE.gm; if (!m) return 0; W = W || grid.getBoundingClientRect().width; if (!W) return 0;
  const w = Math.min(m.hs * peZsMin(PE.zv), W), c = Math.max(1, Math.floor((W + m.gap) / (w + m.gap)));
  PE.cols = c; PE.tw = w - 2 * m.pad; grid.querySelectorAll('.page-card.far').forEach(peIh);
  return c;
}
const peIh = el => { if (el._ar) el.style.setProperty('--ih', (Math.floor(Math.fround(Math.fround(Math.floor(PE.tw * 64) / 64) * Math.fround(el._ar)) * 64) / 64 + PE.chrome) + 'px'); };          // the picture's height as the browser lays it out (its width, then its height, in single precision and whole 64ths of a pixel, rounded down), so a skipped card is exactly as tall as a drawn one and a long grid does not drift
function peGridFit() {
  { const w = $('#peWrap'), g = Math.max(0, w.offsetWidth - w.clientWidth); if (g !== PE.gut) { PE.gut = g; w.style.setProperty('--pe-gutter', g + 'px'); } }          // the scroll bar's reserved room is part of the right margin, so with no bar showing the pages are as far from the right edge as from the left
  const grid = $('#peGrid'), wrap = $('#peWrap'), tpl = peZsTpl(PE.zv), W = grid.getBoundingClientRect().width, m = PE.gm;
  if (!W || !m) { grid.style.gridTemplateColumns = tpl; return; }
  const cards = Array.from(grid.children), vp = wrap.getBoundingClientRect(), mid = vp.top + vp.height / 2, cols0 = PE.cols, flip = cols0 && peFarSizeAt(W) !== cols0 && !reducedMotion();
  const was = cards.map(el => el.getBoundingClientRect()), on = r => r.bottom > vp.top && r.top < vp.bottom;          // read with any move still running, so a new move starts from where the card is seen
  if (flip) cards.forEach(el => { if (el._zf) { el._zf.cancel(); el._zf = null; } });          // only when the columns change: a move still running while the cards only grow is left alone
  let ai = -1, best = 1e9; was.forEach((r, i) => { if (on(r)) { const d = Math.abs(r.top + r.height / 2 - mid); if (d < best) { best = d; ai = i; } } });
  grid.style.gridTemplateColumns = tpl; peFarSize(W);
  if (ai >= 0) { const r = cards[ai].getBoundingClientRect(); wrap.scrollTop += (r.top + r.height / 2) - (was[ai].top + was[ai].height / 2); }          // the card nearest the middle stays where it was
  if (flip) { const t = performance.now(), sweep = t - (PE.zfAt || 0) < PE_ZOOM_MS; PE.zfAt = t; if (!sweep && Math.abs(PE.cols - cols0) <= PE_ZOOM_LEAP) peZoomSettle(cards, was, vp); }          // a quick sweep or a jump is placed at once, so only a deliberate step is animated, one move at a time
}
/* when the slider changes the number of columns, the pages that are in view slide to their new places (the cards keep their width, so the move is a slide, never a stretch) in the site's one slide time;
   a page that comes into view fades in, and every other page is simply placed. While the slider keeps moving (a column change before the last move would have finished) or jumps far, the pages are placed at once. */
const PE_ZOOM_MS = Math.round(AE_MOVE_MS * 1.25);          // the site's slide time and a quarter more (500ms), on its glide ease: slow enough for the eye to follow a page to its new place
const PE_ZOOM_LEAP = 2;          // a change of more columns than this (a jump along the slider) is placed at once: nothing can be followed over that distance
function peZoomSettle(cards, was, vp) {
  const on = r => r.bottom > vp.top && r.top < vp.bottom, o = { duration: PE_ZOOM_MS, easing: EASE_GLIDE };
  cards.forEach((el, i) => {
    const now = el.getBoundingClientRect(); if (!on(now)) return;
    if (!on(was[i])) { el._zf = el.animate([{ opacity: 0 }, { opacity: 1 }], o); return; }
    const dx = was[i].left - now.left, dy = was[i].top - now.top; if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    el._zf = el.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], o);
  });
}
const peFarSizeAt = W => { const m = PE.gm, w = Math.min(m.hs * peZsMin(PE.zv), W); return Math.max(1, Math.floor((W + m.gap) / (w + m.gap))); };          // the number of columns the slider's value gives, before the grid is changed
function peFarWatch() {
  if (PE.io) PE.io.disconnect();
  if (!window.IntersectionObserver) { document.querySelectorAll('#peGrid .page-card').forEach(c => { c._far = false; c.classList.remove('far'); }); peRepaint(); return; }
  PE.io = new IntersectionObserver(es => {
    es.forEach(e => {
      const c = e.target, far = !e.isIntersecting; if (c._far === far) return; c._far = far; if (far) peIh(c); c.classList.toggle('far', far);
      if (PE.zooming) { PE.redraw.add(c); return; }          // while the slider moves no picture is drawn or freed; they follow once it rests (peZoomRest)
      const sl = PE.d && !c.classList.contains('pe-stack') && PE.d.slots[+c.dataset.id];
      if (c.classList.contains('pe-stack')) { const f = peFileById(+c.dataset.fid); if (f) peDrawStackCard(c, f); }
      else if (sl) { if (!far && !S.thumbs[sl.src]) ensureThumb(sl.src); peDrawCard(c, sl); }
    });
  }, { root: $('#peWrap'), rootMargin: '700px 0px' });
  document.querySelectorAll('#peGrid .page-card').forEach(c => PE.io.observe(c));
}
function peRender(anim) {
  const grid = $('#peGrid'), d = PE.d, old = new Map();
  const oldI = new Map(); let oi = 0;
  if (anim) { PE.footWas = new Map(); Array.from(grid.children).forEach(c => { old.set(+c.dataset.id, c.getBoundingClientRect()); oldI.set(+c.dataset.id, oi++); if (!c.classList.contains('pe-stack')) PE.footWas.set(+c.dataset.id, peFootAt(c)); }); }
  PE.nearN = 0; const frag = document.createDocumentFragment();
  if (PE.batch) {
    (d.fileOrder || []).forEach(fid => frag.appendChild(peStackCard(fid)));
  } else {
    peActiveOrder().forEach(id => frag.appendChild(peCard(id, d.slots[id])));
  }
  grid.textContent = ''; grid.appendChild(frag); peFarWatch(); peGridMetrics(); peLoadPill();
  PE.dir = new Map();
  if (anim && !PE.batch) { let ni = 0; Array.from(grid.children).forEach(c => { const id = +c.dataset.id, was = old.get(id); if (was) { const now = c.getBoundingClientRect(); PE.dir.set(id, peNumDir(now.left - was.left, now.top - was.top, oldI.get(id), ni)); } ni++; }); }
  PE.roll = !!anim && !PE.batch; peState();
  if (anim && !reducedMotion()) {
    Array.from(grid.children).forEach(c => {
      const was = old.get(+c.dataset.id), now = c.getBoundingClientRect();
      if (!was) c.animate([{ opacity: 0, transform: 'scale(.82)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: EASE_OUT });
      else if (Math.abs(was.left - now.left) > 1 || Math.abs(was.top - now.top) > 1) c.animate([{ transform: 'translate(' + (was.left - now.left) + 'px,' + (was.top - now.top) + 'px)' }, { transform: 'none' }], peRollT());
    });
  }
  if (PE.rustle) { PE.rustle = false; peRustle(grid); }
  if (PE.focusId != null) { const f = grid.querySelector('.page-card[data-id="' + PE.focusId + '"]'); if (f) f.focus({ preventScroll: false }); PE.focusId = null; }
}
/* everything that is only a state (ticks, numbers, counts, buttons) is set on the cards already there, so ticking a page never rebuilds the grid */
/* The number under a card and the tag beside it change on the card's own glide (PE_TURN_MS on EASE_OUT, the clock every moving card uses), all at once and never one after
   another, so everything lands in the same frame as the cards. The old digit slides out and the new one slides in the way the card moves, inside a bubble that already has its
   final size, with the digits centered by the same rule as at rest, so nothing moves when the slide ends. The bubble and the tag glide from where they were in the footer to
   where they are now (by transform only), and the tag only fades in or out. */
PE.posWas = new Map(); PE.roll = false; PE.dir = new Map();
const peRollT = () => ({ duration: PE_TURN_MS, easing: EASE_OUT });
// which way a card's number slides: along the card's own sideways move when that move is clearly sideways,
// otherwise by its place in reading order (later place = right, earlier place = left)
function peNumDir(dx, dy, fromI, toI) {
  if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 4) return dx > 0 ? 1 : -1;
  return toI > fromI ? 1 : -1;
}
/* a sliding number: the two digits sit side by side in a strip two bubbles wide, and the bubble clips it, so the bubble keeps its colour and round ends while they move */
function peNumSlideEnd(p, text) {
  if (p._slide) p._slide.cancel(); p._slide = null;
  p.classList.remove('slide'); p.style.removeProperty('--slide-w'); p.textContent = text;
}
function peNumSlide(p, from, to, dir, w) {
  const cell = t => { const s = document.createElement('span'); s.className = 'pe-cell'; s.textContent = t; return s; };
  const strip = document.createElement('span'); strip.className = 'pe-strip';
  strip.append(...(dir > 0 ? [cell(to), cell(from)] : [cell(from), cell(to)]));          // a card moving right sends its number right, so the new digit comes in from the left
  p.textContent = ''; p.style.setProperty('--slide-w', w + 'px'); p.classList.add('slide'); p.append(strip);
  const S = strip.animate(dir > 0 ? [{ transform: 'translateX(-50%)' }, { transform: 'translateX(0)' }] : [{ transform: 'translateX(0)' }, { transform: 'translateX(-50%)' }], { ...peRollT(), fill: 'both' });
  const [cin, cout] = dir > 0 ? strip.children : [strip.children[1], strip.children[0]], t = peRollT();
  cout.animate([{ opacity: 1 }, { opacity: 0, offset: 0.6 }, { opacity: 0 }], { ...t, fill: 'both' }); cin.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], { ...t, fill: 'both' });          // the old digit fades as it leaves and the new one as it arrives, so no frame shows a cut-off half next to a whole one
  p._slide = S; S.onfinish = () => peNumSlideEnd(p, String(to));
}
function peRoll(p, nm, was, pos, same, dir, w) {
  if (pos !== was.pos) {
    if (p._slide) peNumSlideEnd(p, String(was.pos));          // a slide still running lands first, so a quick second move starts from the number on the card
    if (pos && was.pos) peNumSlide(p, was.pos, pos, dir, w);
    else { p.textContent = pos || ''; if (pos) p.animate([{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'none' }], peRollT()); }
  }
  if (same !== was.same && !same) nm.animate([{ opacity: 0 }, { opacity: 1 }], peRollT());
}
/* where the bubble's middle and the tag's left edge are in the footer, so both can glide from there after the change */
const peFootAt = c => { const f = c.querySelector('.pe-foot').getBoundingClientRect(), p = c.querySelector('.pe-pos').getBoundingClientRect(), n = c.querySelector('.num').getBoundingClientRect(), k = f.width / (c.querySelector('.pe-foot').offsetWidth || 1) || 1;
  return { p: (p.left + p.width / 2 - f.left) / k, nl: (n.left - f.left) / k, nt: (n.top - f.top) / k }; };          // k undoes a card's own scale (the page landing from the pointer)
function peState() {
  const roll = PE.roll && !reducedMotion(); PE.roll = false;
  const d = PE.d, grid = $('#peGrid'), m = PE.mode, tm = peTickMode(), w = d.wm; let pos = 0, pool = 0, on = 0;
  if (PE.batch) {
    grid.classList.toggle('ticks', tm); grid.classList.toggle('arrange', m === 'pages'); grid.classList.remove('opens');
    Array.from(grid.children).forEach(c => {
      const fid = +c.dataset.fid, f = peFileById(fid); if (!f) return;
      const na = tm && !!f.restricted, yes = tm ? (!na && peBatchFileTicked(fid, m)) : true;
      if (tm && !na) { pool++; if (yes) on++; }
      c.classList.toggle('off', tm && !yes);
      c.classList.toggle('na', na);
      c.classList.toggle('pe-sel-card', m === 'pages' && PE.batchSel.has(fid));
      c.setAttribute('aria-pressed', String(m === 'pages' ? PE.batchSel.has(fid) : yes));
      if (na) { c.setAttribute('aria-disabled', 'true'); c.title = tx('pe.why.restricted.batch'); }
      else { c.removeAttribute('aria-disabled'); c.removeAttribute('title'); }
      c.setAttribute('aria-label', f.name + ', ' + f.n + ' pages' + (f.restricted ? ', restricted' : '') + (tm && !na ? (yes ? ', selected' : ', not selected') : ''));
    });
    // Batch unified bottom bar
    const totFiles = (d.fileOrder || []).length, totPages = d.order.filter(id => !d.slots[id].x).length;
    $('#pePages').hidden = true;
    $('#peChain').hidden = false; peBatchChain();
    if (tm) {
      $('#peCount').hidden = false; swapText($('#peCount'), peOf(on, pool) + ' selected', true);
      $('#peBatchMeta').hidden = true;
      $('#peAll').hidden = $('#peNone').hidden = $('#peSelGrp').hidden = false;
      $('#peAll').disabled = !!PE.busy || on === pool; $('#peNone').disabled = !!PE.busy || on === 0;
    } else {
      $('#peCount').hidden = true;
      $('#peBatchMeta').hidden = false; $('#peBatchMeta').textContent = peN(totFiles, 'file', 'files') + ' · ' + totPages + ' pp.';
      $('#peAll').hidden = $('#peNone').hidden = $('#peSelGrp').hidden = true;
    }
    // Batch output/sort cards sync
    document.querySelectorAll('input[name=peBatchOut]').forEach(r => { r.checked = r.value === (d.batchOut || 'separate'); });
    const sgOut = $('#peBatchOut'); if (sgOut && sgOut._place) sgOut._place(false);
    $('#peBatchNameL').textContent = d.batchOut === 'combine' ? 'Combined file name' : 'File suffix';
    if (document.activeElement !== $('#peBatchName')) $('#peBatchName').value = d.batchName != null ? d.batchName : ' - Edited';
    $('#peBatchSort').value = d.batchSort || 'name-asc';
    const expSpan = $('#peExport span'); if (expSpan) expSpan.textContent = d.batchOut === 'combine' ? 'Export PDF' : 'Export PDFs';
    peChrome(); rzRefresh(); peProtRefresh();
    if (document.activeElement !== $('#peWmText')) $('#peWmText').value = w.text;
    $('#peWmB').setAttribute('aria-pressed', String(w.b !== false)); $('#peWmI').setAttribute('aria-pressed', String(!!w.i));
    $('#peWmMusic').checked = !!w.musicOnly;
    const derived = w.angle === 45 ? '45' : w.angle === 0 ? '0' : 'custom', preset = PE.wmCustom ? 'custom' : derived;
    if (derived === 'custom') PE.wmDeg = w.angle;
    document.querySelectorAll('input[name=peWmAngle]').forEach(r => { r.checked = r.value === preset; }); document.querySelectorAll('input[name=peWmMode]').forEach(r => { r.checked = r.value === w.mode; });
    { const deg = $('#peWmDeg'), host = deg.closest('.cu'); cuOpen(host, preset === 'custom'); if (document.activeElement !== deg) deg.value = PE.wmDeg == null ? '' : PE.wmDeg; const sg = host.closest('.seg'), pill = sg.querySelector('.seg-pill'); sg._place && sg._place(!!(pill && pill.style.opacity === '1' && pill.style.width)); }
    $('#peWmOpacity').value = w.opacity; $('#peWmOpacityVal').textContent = w.opacity + '%'; paintRange($('#peWmOpacity'));
    const hasRestricted = (d.fileOrder || []).some(fid => { const f = peFileById(fid); return f && f.restricted; });
    const eb = $('#peExport'); eb.disabled = !!PE.exporting || hasRestricted; peTip(eb, hasRestricted ? 'pe.why.restricted.batch' : '');
    $('#peUndo').disabled = !PE.undo.length; $('#peRedo').disabled = !PE.redo.length; $('#peReset').disabled = peIsIdentity() && !PE.hand.size; PE_HIST.refresh();
    return;
  }
  $('#peCount').hidden = false; $('#peChain').hidden = true; $('#peBatchMeta').hidden = true;
  const rolls = [], at0 = new Map();          // the footers that change, and where their bubble and tag were before the change (one layout, read before anything is written)
  if (roll) Array.from(grid.children).forEach(c => { const id = +c.dataset.id; if (PE.posWas.has(id)) at0.set(c, (PE.footWas && PE.footWas.get(id)) || peFootAt(c)); });
  PE.footWas = null;
  grid.classList.toggle('ticks', m === 'pages' || tm); grid.classList.toggle('arrange', m === 'pages'); grid.classList.toggle('opens', peOneMode());
  if (m !== 'crop') grid.querySelectorAll('.shared').forEach(c => c.classList.remove('shared')); else PE.accent = getComputedStyle(grid).getPropertyValue('--accent').trim();
  Array.from(grid.children).forEach(c => {
    const sl = d.slots[+c.dataset.id]; if (!sl) return; if (!sl.x) pos++;
    const na = tm && (sl.x || (m === 'split' && !!sl.half)), yes = m === 'pages' || !tm ? !sl.x : !na && peTicked(+c.dataset.id);
    if (m === 'pages' || (tm && !na)) { pool++; if (yes) on++; }
    c.classList.toggle('off', !yes); c.classList.toggle('na', na); c.classList.toggle('cropped', m === 'crop' && !!sl.crop && !sl.half); c.classList.toggle('hid', !!sl.x); c.classList.toggle('lvl', m === 'dim' ? !!dimKey(sl) : m === 'clean' ? peCleaned(sl) || !!erKey(sl) : !!(sl.skew || sl.vskew || sl.warp)); { const lv = c.querySelector('.pe-lvl'); lv.textContent = m === 'crop' ? (c.classList.contains('cropped') ? 'Cropped' : 'Shared') : m === 'dim' ? 'Dimmed' : m === 'clean' ? (peCleaned(sl) ? 'Cleaned' : 'Erased') : 'Leveled'; if (m === 'crop' && !c.classList.contains('cropped')) lv.title = 'No music on this page, so it takes the same frame as the other pages'; else lv.removeAttribute('title'); } c.setAttribute('aria-pressed', String(yes));
    if (na) c.setAttribute('aria-disabled', 'true'); else c.removeAttribute('aria-disabled');
    const p = c.querySelector('.pe-pos'), nm = c.querySelector('.num'), ln = peLocalNum(sl), same = !sl.c && !sl.x && ln === pos, was = PE.posWas.get(+c.dataset.id), np = sl.x ? 0 : pos;
    if (!p._slide && !(roll && was && np !== was.pos)) p.textContent = np || '';          // a number that is about to slide keeps its old digit until its turn
    nm.classList.toggle('same', same); PE.posWas.set(+c.dataset.id, { pos: np, same });
    if (roll && was && at0.has(c)) rolls.push([c, p, nm, was, np, same, PE.dir.get(+c.dataset.id)]);
    c.setAttribute('aria-label', 'Page ' + ln + (sl.c ? ' (repeat)' : '') + (sl.x ? ', left out' : ', position ' + pos) + (tm && !na ? (yes ? ', selected' : ', not selected') : ''));
  });
  const texts = [...new Set(rolls.filter(r => r[4] !== r[3].pos).map(r => String(r[4])))];
  const probes = texts.map(t => { const s = document.createElement('span'); s.className = 'pe-pos pe-measure'; s.textContent = t; grid.append(s); return s; });
  const newW = new Map(texts.map((t, i) => [t, probes[i].offsetWidth]));          // each new number's bubble at rest, padding included: the sliding bubble has this size from the start
  probes.forEach(s => s.remove());
  rolls.forEach(([c, p, nm, was, np, same, dir]) => {
    peRoll(p, nm, was, np, same, dir || -1, newW.get(String(np)));
    if (same && !was.same) {          // a tag that goes fades where it was, as a still copy, while the bubble glides to the middle
      const g = nm.cloneNode(true), a = at0.get(c); g.classList.remove('same'); g.classList.add('pe-num-out'); g.setAttribute('aria-hidden', 'true'); g.style.left = a.nl + 'px'; g.style.top = a.nt + 'px';
      c.querySelector('.pe-foot').append(g); g.animate([{ opacity: 1 }, { opacity: 0 }], { ...peRollT(), fill: 'forwards' }).onfinish = () => g.remove();
    }
  });
  const at1 = rolls.map(r => peFootAt(r[0]));          // one more layout: where the bubble and the tag are now
  rolls.forEach(([c, p, nm, was, np, same], i) => {
    const a = at0.get(c), b = at1[i];
    if (was.pos && np && Math.abs(a.p - b.p) > 0.25) p.animate([{ transform: 'translateX(' + (a.p - b.p) + 'px)' }, { transform: 'none' }], peRollT());
    if (!was.same && !same && Math.abs(a.nl - b.nl) > 0.25) nm.animate([{ transform: 'translateX(' + (a.nl - b.nl) + 'px)' }, { transform: 'none' }], peRollT());
  });
  PE.dir = new Map();          // used once, so a later move without a set direction never reuses this one
  const cnt = $('#peCount'), ph = matchMedia('(max-width:520px)').matches; swapText(cnt, peNoTicks(m) ? peOf(peActiveOrder().filter(id => dimKey(d.slots[id])).length, peActiveOrder().filter(id => !d.slots[id].x).length) + ' pages dimmed' : ph ? peOf(on, pool) : m === 'pages' ? peOf(on, pool) + ' pages active' : peOf(on, pool) + ' selected', true);          // a phone keeps just the numbers, to leave room for the Pages field
  $('#peAll').hidden = $('#peNone').hidden = $('#peSelGrp').hidden = $('#pePages').hidden = peNoTicks(m); $('#pePages').disabled = !!PE.busy; if (document.activeElement !== $('#pePages')) $('#pePages').value = pePagesText(); $('#peAll').disabled = !!PE.busy || on === pool; $('#peNone').disabled = !!PE.busy || (m === 'pages' ? on <= 1 : on === 0);
  peChrome(); rzRefresh(); peProtRefresh();
  if (document.activeElement !== $('#peWmText')) $('#peWmText').value = w.text;
  $('#peWmB').setAttribute('aria-pressed', String(w.b !== false)); $('#peWmI').setAttribute('aria-pressed', String(!!w.i));
  $('#peWmMusic').checked = !!w.musicOnly;
  const derived = w.angle === 45 ? '45' : w.angle === 0 ? '0' : 'custom', preset = PE.wmCustom ? 'custom' : derived;          // Custom stays chosen while it is open, even when the number typed is 45 or 0
  if (derived === 'custom') PE.wmDeg = w.angle;
  document.querySelectorAll('input[name=peWmAngle]').forEach(r => { r.checked = r.value === preset; }); document.querySelectorAll('input[name=peWmMode]').forEach(r => { r.checked = r.value === w.mode; });
  { const deg = $('#peWmDeg'), host = deg.closest('.cu'); cuOpen(host, preset === 'custom'); if (document.activeElement !== deg) deg.value = PE.wmDeg == null ? '' : PE.wmDeg; const sg = host.closest('.seg'), pill = sg.querySelector('.seg-pill'); sg._place && sg._place(!!(pill && pill.style.opacity === '1' && pill.style.width)); }          // glide, so a click on Custom slides the pill as any choice does; the first placing as the tool opens does not
  $('#peWmOpacity').value = w.opacity; $('#peWmOpacityVal').textContent = w.opacity + '%'; paintRange($('#peWmOpacity'));
  { const eb = $('#peExport'), whyKey = pdfWhyKey(); eb.disabled = !!PE.exporting || !!whyKey; peTip(eb, whyKey); }
  $('#peUndo').disabled = !PE.undo.length; $('#peRedo').disabled = !PE.redo.length; $('#peReset').disabled = peIsIdentity() && !PE.hand.size; PE_HIST.refresh();
  if (m === 'crop') peCropRefresh();
}
const pePop = card => { const tk = card && card.querySelector('.tick'); if (tk && tk.animate && !reducedMotion()) tk.animate([{ transform: 'scale(.6)' }, { transform: 'scale(1.18)', offset: .55 }, { transform: 'none' }], { duration: 440, easing: EASE_OUT }); };
/* a turned page swings into its new shape while the cards around it, its picture and the number under it glide to their new places (FLIP) */
const peBoxes = () => new Map(Array.from($('#peGrid').children).map(c => [c, c.getBoundingClientRect()]));
/* the turn's ease, the same curve as the other page moves, sampled so the turn can be written as keyframes */
const peBez = (x1, y1, x2, y2) => t => { const f = (a, b, s) => 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s; let lo = 0, hi = 1, s = t; for (let i = 0; i < 24; i++) { if (f(x1, x2, s) < t) lo = s; else hi = s; s = (lo + hi) / 2; } return f(y1, y2, s); };
const PE_TURN_EASE = peBez(.22, 1, .36, 1), PE_TURN_MS = AE_TOOL_MS, PE_TURN_N = 16;          // the ease-out of the tool moves: it lands firmly, so the page snaps rather than settles
/* a turned page swings upright inside its own room in 250ms: the room (the thumb) and the bar stay put, the cards that moved glide (FLIP) on the same clock, and the picture shrinks only as far as its corners need to stay in the room */
function peGlide(was, cv, ow) {
  if (reducedMotion()) return;
  const o = { duration: PE_TURN_MS, easing: 'cubic-bezier(.22,1,.36,1)' };
  was.forEach((b, c) => {
    if (!c.isConnected) return;
    const n = c.getBoundingClientRect(), dx = b.left - n.left, dy = b.top - n.top;
    if (Math.abs(dx) > .5 || Math.abs(dy) > .5) c.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], o);
  });
  if (!cv.animate) return;
  const w = cv.offsetWidth, h = cv.offsetHeight, room = cv.parentElement, W = room.clientWidth, H = room.clientHeight;          // layout sizes: a transform never changes them
  if (!w || !h || !H) return;
  const s0 = ow / h, frames = [];          // the new picture starts turned back and sized as the old one (its width is ow, its height the old height)
  for (let i = 0; i <= PE_TURN_N; i++) {
    const e = PE_TURN_EASE(i / PE_TURN_N), th = -90 * (1 - e), r = th * Math.PI / 180, c = Math.abs(Math.cos(r)), sn = Math.abs(Math.sin(r));
    const bw = w * c + h * sn, bh = w * sn + h * c, k = Math.min(s0 + (1 - s0) * e, W / bw, H / bh);
    frames.push({ transform: 'rotate(' + th + 'deg) scale(' + k + ')', offset: i / PE_TURN_N });
  }
  cv.animate(frames, { duration: PE_TURN_MS, easing: 'linear' });
}
/* ---- page ranges: Shift-click a run, or type the pages ----
   A number is the PDF's own page number (the "p. 12" on a card: sl.src + 1), so it does not shift when pages are left out; it names every copy of that page. */
const peOn = id => PE.mode === 'pages' ? !PE.d.slots[id].x : peTicked(id);
const peCan = id => { const sl = PE.d.slots[id]; return PE.mode === 'pages' || !(sl.x || (PE.mode === 'split' && sl.half)); };
const peWarn = txt => peToast(txt, 'long');
const peTicksHistory = () => PE.mode === 'pages' || (PE.mode === 'wm' && PE.d.wm.on);          // the only places a tick is a History step
/* sets each page in `want` (id -> on) in the current tool; false when it was refused, true when something changed */
function peSetMany(want) {
  const d = PE.d, act = peActiveOrder(), ids = [...want.keys()].filter(id => peCan(id) && peOn(id) !== want.get(id)); if (!ids.length) return null;
  if (PE.mode === 'pages' && !act.some(id => ids.includes(id) ? want.get(id) : !d.slots[id].x)) { peWarn(tx('pe.keep1')); return false; }
  if (peTicksHistory()) pePush();
  if (PE.mode === 'pages') ids.forEach(id => { d.slots[id].x = !want.get(id); });
  else if (PE.mode === 'wm') { if (d.wm.on) ids.forEach(id => { d.slots[id].nw = !want.get(id); const c = $('#peGrid').querySelector('.page-card[data-id="' + id + '"]'); if (c) peDrawCard(c, d.slots[id]); }); else { const z = PE.wmSel = PE.wmSel || new Set(d.order.filter(i => !d.slots[i].x)); ids.forEach(id => { if (want.get(id)) z.add(id); else z.delete(id); }); } }
  else if (PE.mode === 'split') { const z = PE.splitSel = PE.splitSel || new Set(); ids.forEach(id => { if (want.get(id)) z.add(id); else z.delete(id); }); }
  else ids.forEach(id => { if (want.get(id)) PE.skip.delete(id); else PE.skip.add(id); });
  peState(); return true;
}
function peRangeClick(id) {          // Shift-click: every page from the one clicked before to this one takes the state that click gave
  const a = PE.anchor, act = peActiveOrder(), i = act.indexOf(a.id), j = act.indexOf(id); if (i < 0 || j < 0) return false;
  const want = new Map(); act.slice(Math.min(i, j), Math.max(i, j) + 1).forEach(x => want.set(x, a.on));
  const r = peSetMany(want); PE.anchor = { id, on: a.on, mode: PE.mode }; if (r) { const c = $('#peGrid').querySelector('.page-card[data-id="' + id + '"]'); pePop(c); } return true;
}
function peRanges(nums) {          // [1,2,3,4,9,10] -> "1-4, 9-10"
  const a = [...new Set(nums)].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length;) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(j > i ? a[i] + '-' + a[j] : '' + a[i]); i = j + 1; }
  return out.join(', ');
}
const pePagesText = () => PE.d ? peRanges(peActiveOrder().filter(id => peCan(id) && !(PE.mode !== 'pages' && PE.d.slots[id].x) && peOn(id)).map(id => peLocalNum(PE.d.slots[id]))) : '';
function peParsePages(txt) {          // "1-3, 7" (spaces and an en dash allowed) -> a Set of page numbers, or null when it cannot be read
  const t = txt.replace(/[‐-―−]/g, '-').replace(/\s+/g, ''); if (!t) return null; const set = new Set();
  for (const part of t.split(',')) { const m = /^(\d+)(?:-(\d+))?$/.exec(part); if (!m) return null; const a = +m[1], b = m[2] == null ? a : +m[2]; if (a < 1 || b < a || b - a > 100000) return null; for (let n = a; n <= b; n++) set.add(n); }
  return set;
}
function peTypePages() {
  const f = $('#pePages'), d = PE.d, back = () => { f.value = pePagesText(); };
  if (!d || PE.busy) { back(); return; }
  const set = peParsePages(f.value); if (!set) { back(); peWarn('Type pages like 1-4, 9.'); return; }
  const act = peActiveOrder(), nums = act.map(id => peLocalNum(d.slots[id])), first = Math.min(...nums), last = Math.max(...nums);
  if ([...set].some(n => n < first || n > last)) { back(); peWarn(first > 1 ? 'Type pages ' + first + '-' + last + '.' : 'The last page is ' + last + '.'); return; }
  const want = new Map(); act.forEach(id => want.set(id, set.has(peLocalNum(d.slots[id]))));
  const r = peSetMany(want); if (r === false) back(); else { f.value = pePagesText(); PE.anchor = null; }
}
function peAct(act, id) {
  const d = PE.d, sl = d.slots[id], card = $('#peGrid').querySelector('.page-card[data-id="' + id + '"]'); if (!sl) return;
  if (act === 'toggle') {
    if (PE.mode === 'pages') {
      if (!sl.x && peIncluded() === 1) { peWarn(tx('pe.keep1')); return; }
      pePush(); sl.x = !sl.x; if (sl.x) edSay('pe', 'skip');
    } else if (peTickMode()) {
      if (sl.x || (PE.mode === 'split' && sl.half)) return;
      if (PE.mode === 'wm') { if (d.wm.on) { pePush(); sl.nw = !sl.nw; if (card) peDrawCard(card, sl); } else { const z = PE.wmSel = PE.wmSel || new Set(d.order.filter(i => !d.slots[i].x)); if (z.has(id)) z.delete(id); else z.add(id); } }
      else if (PE.mode === 'split') { const z = PE.splitSel = PE.splitSel || new Set(); if (z.has(id)) z.delete(id); else z.add(id); } else if (PE.skip.has(id)) PE.skip.delete(id); else PE.skip.add(id);
    } else return;
    peState(); pePop(card); PE.anchor = { id, on: peOn(id), mode: PE.mode }; return;
  }
  if (act === 'open') { peOneOpen(id); return; }
  if (PE.mode !== 'pages') return;
  if (act === 'rot') {
    pePush(); sl.rot = ((sl.rot || 0) + 90) % 360; edSay('pe', 'rot'); if (!card) { peRender(false); return; }
    const was = peBoxes(), cv = card.querySelector('canvas'), ow = cv.getBoundingClientRect().width;
    peDrawCard(card, sl); peState(); peGlide(was, cv, ow);
    return;
  }
  if (act === 'dup') { pePush(); const ni = d.slots.length; d.slots.push({ src: sl.src, rot: sl.rot || 0, x: false, c: true, blank: !!sl.blank, crop: sl.crop ? sl.crop.slice() : null, dim: dimKey(sl) ? sl.dim.map(b => b.slice()) : null, er: sl.er || null, skew: sl.skew || 0, vskew: sl.vskew || 0, warp: sl.warp || 0, bg: sl.bg || 0, sp: sl.sp || 0, half: sl.half || '' }); d.order.splice(d.order.indexOf(id) + 1, 0, ni); PE.focusId = ni; edSay('pe', 'dup'); }
  else if (act === 'del') { if (!sl.c) return; pePush(); d.order.splice(d.order.indexOf(id), 1); PE.focusId = d.order[Math.max(0, d.order.indexOf(id))] ?? null; edSay('pe', 'del'); }
  else return;
  peRender(true);
}
function peRemoveFile(fid) {
  const d = PE.d; if (!d || !d.fileOrder) return;
  if (d.fileOrder.length <= 1) { peWarn(tx('pe.keep1.file')); return; }
  pePush();
  d.fileOrder = d.fileOrder.filter(id => id !== fid);
  d.order = d.order.filter(id => peSlotFileId(d.slots[id]) !== fid);
  PE.batchSel.delete(fid);
  if (PE.activeFileId === fid) PE.activeFileId = d.fileOrder[0];
  peRender(true);
}
function peStackClick(fid, e, act) {
  const d = PE.d; if (!d) return;
  if (act === 'open-file') { peSetBatch(false, fid); return; }
  if (act === 'del-file') { peRemoveFile(fid); return; }
  const f = peFileById(fid); if (!f) return;
  if (PE.mode === 'pages') {
    const ord = d.fileOrder || [];
    if (e.shiftKey && PE.batchAnchor != null && ord.includes(PE.batchAnchor)) {
      const a = ord.indexOf(PE.batchAnchor), b = ord.indexOf(fid);
      if (!(e.metaKey || e.ctrlKey)) PE.batchSel.clear();
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) PE.batchSel.add(ord[i]);
    } else if (e.metaKey || e.ctrlKey) {
      if (PE.batchSel.has(fid)) PE.batchSel.delete(fid); else PE.batchSel.add(fid);
      PE.batchAnchor = fid;
    } else {
      PE.batchSel = new Set([fid]);
      PE.batchAnchor = fid;
    }
    peState();
    return;
  }
  if (peTickMode()) {
    if (f.restricted) { peToast(tx('pe.why.restricted.batch'), 'long'); return; }
    const skip = PE.batchSkip[PE.mode] || (PE.batchSkip[PE.mode] = new Set());
    if (e.shiftKey && PE.batchAnchor != null && PE.batchAnchorMode === PE.mode) {
      const ord = d.fileOrder || [], a = ord.indexOf(PE.batchAnchor), b = ord.indexOf(fid);
      if (a >= 0 && b >= 0) {
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
          const ff = peFileById(ord[i]); if (!ff || ff.restricted) continue;
          if (PE.batchAnchorOn) skip.delete(ord[i]); else skip.add(ord[i]);
        }
        PE.batchAnchor = fid; peState(); peRepaint(); return;
      }
    }
    const nowOn = skip.has(fid);
    if (nowOn) skip.delete(fid); else skip.add(fid);
    PE.batchAnchor = fid; PE.batchAnchorOn = nowOn; PE.batchAnchorMode = PE.mode;
    peState(); peRepaint();
    const c = $('#peGrid').querySelector('.page-card[data-fid="' + fid + '"]'); pePop(c);
  }
}
function peMoveBy(id, dir) {
  const d = PE.d, act = peActiveOrder(), ai = act.indexOf(id), aj = ai + dir;
  if (ai < 0 || aj < 0 || aj >= act.length) return;
  const i = d.order.indexOf(id), j = d.order.indexOf(act[aj]);
  pePush(); d.order.splice(i, 1); d.order.splice(j, 0, id); PE.focusId = id; peRender(true);
  $('#peLive').textContent = 'Moved to place ' + (aj + 1) + ' of ' + act.length;
}
/* ---- drag to reorder ----
   Only the page you hold moves, and only a thin line shows where it will land. The other pages stay perfectly still while you drag
   (nothing else is animated or redrawn), then the held page glides into its place when you let go. Card positions are measured once, up front. */
function peDragStart(card, x, y) {
  const grid = $('#peGrid'), wrap = $('#peWrap'), r = card.getBoundingClientRect(), cards = Array.from(grid.children);
  const rects = cards.map(c => ({ x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight })), from = cards.indexOf(card), gr = grid.getBoundingClientRect();
  const fid = PE.batch ? +card.dataset.fid : null;
  const groupCards = (PE.batch && PE.batchSel.size >= 2 && PE.batchSel.has(fid)) ? cards.filter(c => PE.batchSel.has(+c.dataset.fid)) : [card];
  const groupSet = new Set(groupCards);
  const ghost = card.cloneNode(true); ghost.classList.add('pe-ghost'); ghost.removeAttribute('tabindex');
  const gc = ghost.querySelector('canvas'); if (gc && card.querySelector('canvas')) gc.getContext('2d').drawImage(card.querySelector('canvas'), 0, 0);
  if (groupCards.length > 1) {
    const cnt = document.createElement('span'); cnt.className = 'pe-ghost-cnt'; cnt.textContent = String(groupCards.length);
    ghost.querySelector('.pe-thumb').appendChild(cnt);
  }
  Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', transformOrigin: (x - r.left) + 'px ' + (y - r.top) + 'px', scale: '.8', opacity: '.92' });
  const line = document.createElement('i'); line.className = 'pe-drop'; line.setAttribute('aria-hidden', 'true'); grid.appendChild(line);
  $('#pdfDlg .dlg').appendChild(ghost);
  groupCards.forEach(c => c.classList.add('pe-hole')); grid.classList.add('pe-dragging');
  PE.drag = { id: +card.dataset.id, card, groupCards, groupSet, ghost, line, cards, rects, from, to: from, gap: from, side: 'before', ox: x - r.left, oy: y - r.top, w: r.width, h: r.height, l0: r.left, t0: r.top, gl: gr.left, gt: gr.top, s0: wrap.scrollTop, before: peSnap(), x, y };
  PE.pending = null; clearTimeout(PE.hold);
  peDragMove(x, y);
  PE.drag.raf = requestAnimationFrame(function loop() { if (!PE.drag) return; peDragFrame(); PE.drag.raf = requestAnimationFrame(loop); });
}
/* every pointer event only moves the lifted page (one transform on its own layer), so it follows the pointer with no delay */
function peDragMove(x, y) {
  const dr = PE.drag; dr.x = x; dr.y = y;
  dr.ghost.style.transform = 'translate3d(' + (x - dr.ox - dr.l0) + 'px,' + (y - dr.oy - dr.t0) + 'px,0)';
}
/* check whether inserting dr.groupCards at gap would actually change card order */
function peDragOrderAt(dr, gap) {
  const rest = []; let beforeGap = 0;
  dr.cards.forEach((c, idx) => { if (!dr.groupSet.has(c)) { rest.push(c); if (idx < gap) beforeGap++; } });
  const next = rest.slice(); next.splice(beforeGap, 0, ...dr.groupCards);
  return { next, changed: next.some((c, i) => c !== dr.cards[i]) };
}
/* the line sits in the gap before a page (or after the last one in a row); nothing shows when the page(s) would stay where they are */
function peDragLine(dr, i, side) {
  const q = dr.rects[i], gap = side === 'before' ? i : i + 1, to = gap > dr.from ? gap - 1 : gap;
  dr.to = to; dr.gap = gap; dr.side = side;
  const plan = peDragOrderAt(dr, gap);
  dr.wouldChange = plan.changed;
  if (!plan.changed) { dr.line.style.opacity = '0'; return; }
  dr.line.style.height = q.h + 'px'; dr.line.style.transform = 'translate3d(' + ((side === 'before' ? q.x - 6 : q.x + q.w + 6) - 1.5) + 'px,' + q.y + 'px,0)'; dr.line.style.opacity = '1';
}
/* once per screen frame: scroll when near an edge, then find the gap the pointer is closest to */
function peDragFrame() {
  const dr = PE.drag, wrap = $('#peWrap'), wr = wrap.getBoundingClientRect(), edge = 56;
  const v = dr.y < wr.top + edge ? -(1 - Math.max(0, dr.y - wr.top) / edge) : dr.y > wr.bottom - edge ? 1 - Math.max(0, wr.bottom - dr.y) / edge : 0;      // faster the nearer the edge
  if (v) wrap.scrollTop += v * 14;
  const px = dr.x - dr.gl, py = dr.y - dr.gt + (wrap.scrollTop - dr.s0);
  let best = 0, bd = 1e18;
  for (let k = 0; k < dr.rects.length; k++) { const q = dr.rects[k], d = (px - q.x - q.w / 2) ** 2 + ((py - q.y - q.h / 2) * 1.6) ** 2; if (d < bd) { bd = d; best = k; } }
  const q = dr.rects[best], side = px < q.x + q.w / 2 ? 'before' : 'after';
  if (best !== dr.bi || side !== dr.side2) { dr.bi = best; dr.side2 = side; peDragLine(dr, best, side); }
}
function peDragEnd(cancel) {
  const dr = PE.drag; clearTimeout(PE.hold); PE.pending = null; if (!dr) return; PE.drag = null; cancelAnimationFrame(dr.raf);
  PE.justDragged = true; setTimeout(() => { PE.justDragged = false; }, 80);          // the click that follows letting go (even on the same spot) is not a tap on the page
  const grid = $('#peGrid'), g = dr.ghost, calm = !g.animate || reducedMotion();
  const plan = peDragOrderAt(dr, dr.gap), changed = !cancel && plan.changed;
  dr.line.remove(); grid.classList.remove('pe-dragging');
  if (cancel) {
    const done = () => { g.remove(); dr.groupCards.forEach(c => c.classList.remove('pe-hole')); if (PE.d) peRender(false); };
    if (calm) done(); else { const a = g.animate([{ opacity: 1 }, { opacity: 0, scale: '.94' }], { duration: 160, easing: 'ease-out', fill: 'forwards' }); a.onfinish = a.oncancel = done; }
    return;
  }
  /* the cards are re-ordered for real now, and the held page(s) glide down into place */
  if (changed) {
    const order = plan.next;
    const ids = order.map(c => +c.dataset.id);
    PE.undo.push(dr.before); PE.redo = [];
    if (PE.batch) {
      PE.d.fileOrder = order.map(c => +c.dataset.fid);
      PE.d.batchSort = 'manual';
      peBatchSyncOrder();
      $('#peLive').textContent = dr.groupCards.length > 1 ? 'Moved ' + dr.groupCards.length + ' files' : 'Moved to place ' + (order.indexOf(dr.card) + 1) + ' of ' + ids.length;
    } else {
      // Update only the active file's slice inside PE.d.order when multiple files are loaded
      if (PE.files.length > 1 && PE.activeFileId != null) {
        let k = 0;
        PE.d.order = PE.d.order.map(id => peSlotFileId(PE.d.slots[id]) === PE.activeFileId ? ids[k++] : id);
      } else {
        PE.d.order = ids;
      }
      $('#peLive').textContent = 'Moved to place ' + (dr.to + 1) + ' of ' + ids.length; edSay('pe', 'move');
    }
    const was = calm ? null : peBoxes();
    const oldIdx = new Map(Array.from(grid.children).map((c, i) => [c, i]));
    order.forEach(c => grid.appendChild(c));
    PE.dir = new Map();
    if (was && !PE.batch) { let ni = 0; order.forEach(c => { const b = was.get(c); if (b) { const now = c.getBoundingClientRect(); PE.dir.set(+c.dataset.id, peNumDir(now.left - b.left, now.top - b.top, oldIdx.get(c), ni)); } ni++; }); }
    if (was) was.forEach((b, c) => {
      if (dr.groupSet.has(c)) return;
      const a = c.getBoundingClientRect(), x = b.left - a.left, y = b.top - a.top;
      if (x || y) c.animate([{ transform: 'translate3d(' + x + 'px,' + y + 'px,0)' }, { transform: 'translate3d(0,0,0)' }], peRollT());
    });
  }
  if (changed && PE.d) { PE.roll = !PE.batch; peState(); }
  const settle = () => { dr.groupCards.forEach(c => c.classList.remove('pe-hole', 'pe-landing')); g.remove(); dr.card.focus({ preventScroll: true }); };
  if (calm) { settle(); return; }
  const gt = g.querySelector('.pe-thumb'), gr = gt.getBoundingClientRect(), lift = getComputedStyle(g.querySelector('canvas')).boxShadow, op = +getComputedStyle(g).opacity || 1; g.remove();
  dr.groupCards.forEach(c => c.classList.remove('pe-hole')); dr.card.classList.add('pe-landing');
  const th = dr.card.querySelector('.pe-thumb'), cv = th.querySelector('canvas'), r = th.getBoundingClientRect(), k = gr.width / r.width;
  const a = th.animate([{ transformOrigin: '0 0', transform: 'translate(' + (gr.left - r.left) + 'px,' + (gr.top - r.top) + 'px) scale(' + k + ')', opacity: op }, { transformOrigin: '0 0', transform: 'none', opacity: 1 }], peRollT());
  if (cv) cv.animate([{ boxShadow: lift }, { boxShadow: getComputedStyle(cv).boxShadow }], peRollT());
  a.onfinish = a.oncancel = settle;
}
/* ---- Export PDF: the draft as a new PDF file (pages in your order, rotated, repeated, left out, watermarked) ---- */
let pdfLibLoading = null;
function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  return pdfLibLoading || (pdfLibLoading = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'vendor/pdf-lib.min.js';
    s.onload = () => window.PDFLib ? res(window.PDFLib) : rej(new Error('PDF tools did not start')); s.onerror = () => { pdfLibLoading = null; rej(new Error('offline')); }; document.head.appendChild(s);
  }));
}
/* the part of a page a viewer actually shows: the crop box where there is one (scans often carry a larger media box with scanner bed around the paper), kept inside the media box */
function pdfVisibleBox(page) {
  const m = page.getMediaBox(), c = page.getCropBox(), x0 = Math.max(m.x, c.x), y0 = Math.max(m.y, c.y), x1 = Math.min(m.x + m.width, c.x + c.width), y1 = Math.min(m.y + m.height, c.y + c.height);
  return x1 - x0 > 1 && y1 - y0 > 1 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : { x: m.x, y: m.y, width: m.width, height: m.height };
}
/* a page's rotation and visible box as pdf.js reports them, shaped like the pdf-lib page calls Export makes */
async function pdfjsPageBoxes(doc, idx) {
  const pg = await doc.getPage(idx + 1), v = pg.view, b = { x: v[0], y: v[1], width: v[2] - v[0], height: v[3] - v[1] }; pg.cleanup && pg.cleanup();
  return { getRotation: () => ({ angle: pg.rotate || 0 }), getMediaBox: () => b, getCropBox: () => b };
}
/* ---- Pure-JS store-mode (uncompressed, CRC-32) ZIP writer for Batch Separate files export ---- */
const ZIP_CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); t[i] = c >>> 0; }
  return t;
})();
function zipCrc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = ZIP_CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildZipBlob(entries) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  entries.forEach(e => {
    const nameB = enc.encode(e.name), data = e.bytes, crc = zipCrc32(data), len = data.length;
    const lh = new Uint8Array(30 + nameB.length), lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); lv.setUint16(10, 0, true); lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, len, true); lv.setUint32(22, len, true);
    lv.setUint16(26, nameB.length, true); lv.setUint16(28, 0, true);
    lh.set(nameB, 30);
    parts.push(lh, data);
    const ch = new Uint8Array(46 + nameB.length), cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true); cv.setUint16(12, 0, true); cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, len, true); cv.setUint32(24, len, true);
    cv.setUint16(28, nameB.length, true); cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true); cv.setUint16(36, 0, true); cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameB, 46);
    central.push(ch);
    offset += lh.length + len;
  });
  let cSize = 0; central.forEach(c => { cSize += c.length; });
  const eocd = new Uint8Array(22), ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
  return new Blob([...parts, ...central, eocd], { type: 'application/zip' });
}
/* ---- Non-destructive watermark OCG ("glisscore Watermark") + /Info /GlisscoreWatermark helpers ---- */
function stripOldWatermarkLayer(srcDoc, L) {
  try {
    const { PDFName, PDFArray, PDFDict, PDFRef, PDFRawStream, decodePDFRawStream } = L;
    const ctx = srcDoc.context;
    const pages = srcDoc.getPages();
    pages.forEach(pg => {
      const node = pg.node, props = node.Resources && node.Resources() && node.Resources().lookup && node.Resources().lookup(PDFName.of('Properties'));
      let hasWmProp = false;
      if (props instanceof PDFDict && props.has(PDFName.of('GlissWM'))) hasWmProp = true;
      if (!hasWmProp) return;
      const contents = node.get(PDFName.of('Contents'));
      const arr = contents instanceof PDFRef ? ctx.lookup(contents) : contents;
      if (arr instanceof PDFArray && arr.size() > 1) {
        const keep = [];
        for (let i = 0; i < arr.size(); i++) {
          const item = arr.get(i), stream = item instanceof PDFRef ? ctx.lookup(item) : item;
          let isWm = false;
          if (stream instanceof PDFRawStream) {
            let bytes = stream.contents || new Uint8Array(0);
            try { if (decodePDFRawStream) bytes = decodePDFRawStream(stream).decode(); } catch (e) {}
            const raw = new TextDecoder('latin1').decode(bytes);
            if (raw.includes('/GlissWM')) isWm = true;
          } else if (stream && typeof stream.getContentsString === 'function') {
            if (stream.getContentsString().includes('/GlissWM')) isWm = true;
          }
          if (!isWm) keep.push(item);
        }
        if (keep.length < arr.size()) {
          const nextArr = PDFArray.withContext(ctx);
          keep.forEach(it => nextArr.push(it));
          node.set(PDFName.of('Contents'), nextArr);
        }
      }
      props.delete(PDFName.of('GlissWM'));
    });
  } catch (e) {}
}
function createWatermarkOcg(out, L) {
  const { PDFName, PDFString, PDFArray } = L;
  const ctx = out.context;
  const ocgDict = ctx.obj({ Type: PDFName.of('OCG'), Name: PDFString.of('glisscore Watermark') });
  const ocgRef = ctx.register(ocgDict);
  const ocgs = PDFArray.withContext(ctx); ocgs.push(ocgRef);
  const order = PDFArray.withContext(ctx); order.push(ocgRef);
  const on = PDFArray.withContext(ctx); on.push(ocgRef);
  const ocProps = ctx.obj({ OCGs: ocgs, D: ctx.obj({ Order: order, ON: on }) });
  out.catalog.set(PDFName.of('OCProperties'), ocProps);
  return ocgRef;
}
function drawWatermarkOcg(pg, out, ocgRef, font, wm, R0, L) {
  const { PDFName, PDFOperator, degrees, rgb } = L;
  const ctx = out.context, text = (wm.text || '').trim();
  const { width: W, height: H } = pg.getSize(), swap = R0 % 180 !== 0, Wv = swap ? H : W, Hv = swap ? W : H;
  const lay = wmLayout(Wv, Hv, wm, s => font.widthOfTextAtSize(text, s));
  const beta = (wm.angle + R0) * Math.PI / 180, tw = font.widthOfTextAtSize(text, lay.size);
  // Register /GlissWM OCG on page resources without wrapping existing contents in extra q/Q streams
  let res = pg.node.Resources();
  if (!res) { res = ctx.obj({}); pg.node.set(PDFName.of('Resources'), res); }
  let props = res.lookup(PDFName.of('Properties'));
  if (!props) { props = ctx.obj({}); res.set(PDFName.of('Properties'), props); }
  props.set(PDFName.of('GlissWM'), ocgRef);
  // Start a dedicated appended content stream so this watermark layer can be cleanly stripped on re-export
  pg.contentStream = undefined;
  pg.pushOperators(
    PDFOperator.of('BDC', [PDFName.of('Artifact'), ctx.obj({ Type: PDFName.of('Pagination'), Subtype: PDFName.of('Watermark') })]),
    PDFOperator.of('BDC', [PDFName.of('OC'), PDFName.of('GlissWM')])
  );
  lay.items.forEach(it => {
    const xv = it.x, yv = Hv - it.y;
    let cx, cy; if (R0 === 0) { cx = xv; cy = yv; } else if (R0 === 90) { cx = W - yv; cy = xv; } else if (R0 === 180) { cx = W - xv; cy = H - yv; } else { cx = yv; cy = H - xv; }
    const dx = Math.cos(beta), dy = Math.sin(beta), nx = -Math.sin(beta), ny = Math.cos(beta), up = lay.size * 0.35;
    pg.drawText(text, { x: cx - dx * tw / 2 - nx * up, y: cy - dy * tw / 2 - ny * up, size: lay.size, font, rotate: degrees(beta * 180 / Math.PI), opacity: clamp(wm.opacity, 5, 60) / 100, color: rgb(0, 0, 0) });
  });
  pg.pushOperators(PDFOperator.of('EMC'), PDFOperator.of('EMC'));
}
function writeWatermarkMeta(out, wm, L) {
  try {
    const { PDFName, PDFString } = L;
    const info = out.getInfoDict();
    const payload = JSON.stringify({ on: true, text: wm.text, angle: wm.angle, opacity: wm.opacity, mode: wm.mode, b: wm.b !== false, i: !!wm.i, musicOnly: !!wm.musicOnly });
    info.set(PDFName.of('GlisscoreWatermark'), PDFString.of(payload));
  } catch (e) {}
}
async function applyPdfProtect(out, prot) {
  if (!prot || !prot.on || typeof out.encrypt !== 'function') return;
  if (prot.lock === 'both' ? (!prot.pw1 || !prot.pw2 || prot.pw1 === prot.pw2) : !prot.pw1) return;
  const chg = prot.changes || 'none';
  const perms = {
    printing: prot.printing === 'none' ? false : (prot.printing || 'highResolution'),
    modifying: chg === 'any',
    copying: !!prot.copy,
    annotating: chg === 'annotate' || chg === 'any',
    fillingForms: chg === 'forms' || chg === 'annotate' || chg === 'any',
    contentAccessibility: prot.a11y !== false,
    documentAssembly: chg === 'assembly' || chg === 'any'
  };
  if (prot.lock === 'open') {
    await out.encrypt({ userPassword: prot.pw1, ownerPassword: prot.pw1 });
  } else if (prot.lock === 'both') {
    await out.encrypt({ userPassword: prot.pw1, ownerPassword: prot.pw2, permissions: perms });
  } else {
    await out.encrypt({ ownerPassword: prot.pw1, permissions: perms });
  }
}
async function buildPdfBlob(r, ui, opts) {
  const L = await loadPdfLib(), { PDFDocument, StandardFonts, degrees, rgb } = L;
  opts = opts || {};
  const files = opts.fileEntry ? [opts.fileEntry] : (PE.files && PE.files.length ? PE.files : (S.pdf && S.pdf.files && S.pdf.files.length ? S.pdf.files : [{ id: 0, file: S.pdf.file, doc: S.pdf.doc, n: S.pdf.n, offset: 0, aspect0: S.pdf.aspect0, enc: !!S.pdf.enc, ownerPass: '' }]));
  const srcCache = new Map();
  const getSrcDoc = async f => {
    if (srcCache.has(f.id)) return srcCache.get(f.id);
    // Unlocked restricted PDFs (ownerPass set) load losslessly as vector; open-locked PDFs still rasterize
    if (f.enc && !f.ownerPass) { srcCache.set(f.id, null); return null; }
    const loadOpts = f.ownerPass ? { password: f.ownerPass } : { ignoreEncryption: true };
    const sd = await PDFDocument.load(new Uint8Array(await f.file.arrayBuffer()), loadOpts);
    stripOldWatermarkLayer(sd, L);
    srcCache.set(f.id, sd);
    return sd;
  };
  const out = await PDFDocument.create(), wm = r.wm, font = await out.embedFont(wm.b === false ? (wm.i ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica) : (wm.i ? StandardFonts.HelveticaBoldOblique : StandardFonts.HelveticaBold)), text = (wm.text || '').trim();
  const keep = opts.keepIds || recipeKeep(r); ui && ui('Processing');
  let wmOcgRef = null, wmUsed = false;
  for (let ki = 0; ki < keep.length; ki++) {
    const id = keep[ki]; ui && ui('Processing', ki / keep.length); await tick();
    const sl = r.slots[id]; if (!sl) continue;
    const hit = opts.fileEntry ? { file: opts.fileEntry, local: sl.src - opts.fileEntry.offset } : pdfFileOf(sl.src, files);
    const f = hit ? hit.file : files[0], localSrc = hit ? hit.local : sl.src;
    const srcDoc = await getSrcDoc(f), enc = !srcDoc, asp0 = opts.fileEntry ? f.aspect0 : S.pdf.aspect0;
    let pg, R0, dimGeo = null;
    if (sl.warp || sl.bg || sl.sp || erKey(sl) || enc) {
      const srcPage = enc ? await pdfjsPageBoxes(S.pdf.doc, sl.src) : srcDoc.getPage(localSrc), intrR = ((srcPage.getRotation().angle || 0) % 360 + 360) % 360, rot = ((sl.rot || 0) % 360 + 360) % 360, cr = sl.crop || [0, 0, 1, 1], mb = pdfVisibleBox(srcPage);
      const Ws = intrR % 180 ? mb.height : mb.width, Hs = intrR % 180 ? mb.width : mb.height, cw = (cr[2] - cr[0]) * Ws, chh = (cr[3] - cr[1]) * Hs, vw0 = rot % 180 ? chh : cw, vh0 = rot % 180 ? cw : chh;
      const fit = r.size ? sizeDims(r.size, r.each ? vw0 / vh0 : asp0 * (cr[2] - cr[0]) / (cr[3] - cr[1])) : null, tw0 = fit ? fit[0] * 72 : vw0, th0 = fit ? fit[1] * 72 : vh0, sc = fit ? Math.min(tw0 / vw0, th0 / vh0) : 1, fac = sl.bg || sl.sp || erKey(sl) || (enc && !sl.warp) ? Math.min(300 / 72, (await pdfNativeScale(S.pdf.doc, sl.src)) || 300 / 72, 4200 / Math.max(vw0, vh0)) : Math.min(200 / 72, 3600 / Math.max(vw0, vh0));
      const cv = await renderPdfPage(S.pdf.doc, sl.src, Math.round(vw0 * fac), Math.round(vh0 * fac), rot, null, slotGeo(sl));
      const jpg = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.92)), img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
      pg = out.addPage([tw0, th0]); R0 = 0; if (fit) { const pc = paperOf(cv); pg.drawRectangle({ x: 0, y: 0, width: tw0, height: th0, color: rgb(pc[0] / 255, pc[1] / 255, pc[2] / 255), borderWidth: 0 }); }
      pg.drawImage(img, { x: tw0 / 2 - vw0 * sc / 2, y: th0 / 2 - vh0 * sc / 2, width: vw0 * sc, height: vh0 * sc });
    } else if (r.size || sl.crop || sl.skew || sl.vskew) {
      const srcPage = srcDoc.getPage(localSrc), vb = pdfVisibleBox(srcPage), emb = await out.embedPage(srcPage, { left: vb.x, bottom: vb.y, right: vb.x + vb.width, top: vb.y + vb.height }), { pushGraphicsState, popGraphicsState, moveTo, lineTo, closePath, clip, endPath, concatTransformationMatrix } = L;
      const intrR = ((srcPage.getRotation().angle || 0) % 360 + 360) % 360, rot = ((sl.rot || 0) % 360 + 360) % 360, cr = sl.crop || [0, 0, 1, 1], W0 = emb.width, H0 = emb.height;
      const K = intrR === 0 ? new DOMMatrix([1, 0, 0, -1, 0, H0]) : intrR === 90 ? new DOMMatrix([0, 1, 1, 0, 0, 0]) : intrR === 180 ? new DOMMatrix([-1, 0, 0, 1, W0, 0]) : new DOMMatrix([0, -1, -1, 0, H0, W0]);
      const Ws = intrR % 180 ? H0 : W0, Hs = intrR % 180 ? W0 : H0, cw = (cr[2] - cr[0]) * Ws, chh = (cr[3] - cr[1]) * Hs, vw0 = rot % 180 ? chh : cw, vh0 = rot % 180 ? cw : chh;
      const fit = r.size ? sizeDims(r.size, r.each ? vw0 / vh0 : asp0 * (cr[2] - cr[0]) / (cr[3] - cr[1])) : null, tw0 = fit ? fit[0] * 72 : vw0, th0 = fit ? fit[1] * 72 : vh0, sc = fit ? Math.min(tw0 / vw0, th0 / vh0) : 1;
      const m = new DOMMatrix(); m.translateSelf(tw0 / 2, th0 / 2); m.scaleSelf(sc); m.rotateSelf(rot); m.translateSelf(-(cr[0] + cr[2]) / 2 * Ws, -(cr[1] + cr[3]) / 2 * Hs);
      m.translateSelf(Ws / 2, Hs / 2); m.multiplySelf(skewMat(sl.skew, sl.vskew)); m.translateSelf(-Ws / 2, -Hs / 2);
      const T = new DOMMatrix([1, 0, 0, -1, 0, th0]).multiply(m).multiply(K), hw = vw0 * sc / 2, hh = vh0 * sc / 2, ox = tw0 / 2, oy = th0 / 2;
      pg = out.addPage([tw0, th0]); R0 = 0; dimGeo = { rot, cr, a: [ox - hw, oy - hh, hw * 2, hh * 2] };
      if (fit) { const pc = paperOf(S.thumbs[sl.src] || await renderPdfPage(S.pdf.doc, sl.src, 60, 80)); pg.drawRectangle({ x: 0, y: 0, width: tw0, height: th0, color: rgb(pc[0] / 255, pc[1] / 255, pc[2] / 255), borderWidth: 0 }); }
      pg.pushOperators(pushGraphicsState(), moveTo(ox - hw, oy - hh), lineTo(ox + hw, oy - hh), lineTo(ox + hw, oy + hh), lineTo(ox - hw, oy + hh), closePath(), clip(), endPath(), concatTransformationMatrix(T.a, T.b, T.c, T.d, T.e, T.f));
      pg.drawPage(emb, { x: 0, y: 0, xScale: 1, yScale: 1 });
      pg.pushOperators(popGraphicsState());
    } else {
      [pg] = await out.copyPages(srcDoc, [localSrc]);
      R0 = ((pg.getRotation().angle || 0) + (sl.rot || 0)) % 360; pg.setRotation(degrees(R0)); out.addPage(pg); dimGeo = { rot: sl.rot || 0, cr: null, a: null };
    }
    if (dimGeo && dimKey(sl)) {
      const { width: W, height: H } = pg.getSize(), swap = R0 % 180 !== 0, Wv = swap ? H : W, Hv = swap ? W : H, a = dimGeo.a || [0, 0, Wv, Hv];
      const at = (xv, y) => { const yv = Hv - y; return R0 === 0 ? [xv, yv] : R0 === 90 ? [W - yv, xv] : R0 === 180 ? [W - xv, H - yv] : [yv, H - xv]; };
      sl.dim.forEach(b => { const q = dimRect(b, dimGeo.rot, dimGeo.cr, a[0], a[1], a[2], a[3]), A = at(q[0], q[1]), B = at(q[0] + q[2], q[1] + q[3]);
        pg.drawRectangle({ x: Math.min(A[0], B[0]), y: Math.min(A[1], B[1]), width: Math.abs(A[0] - B[0]), height: Math.abs(A[1] - B[1]), color: rgb(1, 1, 1), opacity: DIM_ALPHA, borderWidth: 0 }); });
    }
    if (wmForSlot(wm, sl)) {
      if (!wmOcgRef) wmOcgRef = createWatermarkOcg(out, L);
      drawWatermarkOcg(pg, out, wmOcgRef, font, wm, R0, L);
      wmUsed = true;
    }
  }
  if (wmUsed && text) writeWatermarkMeta(out, wm, L);
  if (r.protect && r.protect.on) await applyPdfProtect(out, r.protect);
  ui && ui('Processing', 1);
  return new Blob([await out.save()], { type: 'application/pdf' });
}
/* how many pixels a scanned page holds across one point of its width (0 when the page holds no picture), so a cleaned page is never drawn finer than the scan it came from */
async function pdfNativeScale(doc, idx) {
  try {
    const page = await doc.getPage(idx + 1), ops = await page.getOperatorList(), O = window.pdfjsLib.OPS, v = page.getViewport({ scale: 1, rotation: 0 }); let best = 0;
    for (let i = 0; i < ops.fnArray.length; i++) if (ops.fnArray[i] === O.paintImageXObject || ops.fnArray[i] === O.paintImageXObjectRepeat) {
      const img = await Promise.race([new Promise(res => page.objs.get(ops.argsArray[i][0], res)), sleep(2500).then(() => null)]); if (img && img.width) best = Math.max(best, img.width / v.width);
    }
    try { page.cleanup(); } catch (e) {} return best;
  } catch (e) { return 0; }
}
/* Export works from a copy of the page edits as they are now: progress shows in the shared .wait-pill over .pe-body, Stop ends it, and closing the editor asks first. */
async function peExportPdf() {
  const btn = $('#peExport'), r = PE.d && peSnap(); if (!r || !S.pdf || !S.pdf.file || PE.exporting) return;
  const stop = $('#peExpStop');
  PE.exporting = true; PE.expStop = false; stop.hidden = false; btn.disabled = true;
  const ui = (text, f) => {
    if (PE.expStop) throw new Error('export stopped');
    peProg('#peExport', f == null ? 0 : Math.min(100, Math.round(f * 100)));
  };
  const safeName = s => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').trim();
  const safeSuffix = (s, dflt) => { const t = String(s == null ? '' : s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+$/, ''); return t.trim() ? t : dflt; };          // a suffix keeps its leading space (" - Edited")
  try {
    if (r.wm.on && r.wm.musicOnly) {
      await peWmEnsureMusic();
      if (PE.expStop || !PE.d) throw new Error('export stopped');
    }
    const fids = PE.batch ? (r.fileOrder || []) : [PE.activeFileId || (PE.files[0] && PE.files[0].id)];
    const entries = fids.map(fid => peFileById(fid)).filter(Boolean);
    if (PE.batch && r.batchOut === 'separate' && entries.length > 1) {
      const zipEntries = [], usedNames = new Set(), suffix = r.batchName != null ? r.batchName : ' - Edited';
      for (let i = 0; i < entries.length; i++) {
        const f = entries[i];
        const keepIds = r.order.filter(id => !r.slots[id].x && peSlotFileId(r.slots[id]) === f.id);
        const blob = await buildPdfBlob(r, (_, frac) => ui('Processing', (i + (frac || 0)) / entries.length), { fileEntry: f, keepIds });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let base = (safeName(f.name) || ('Score ' + (i + 1))) + safeSuffix(suffix, ' - Edited'), outName = base + '.pdf', n = 2;
        while (usedNames.has(outName.toLowerCase())) { outName = base + ' (' + n++ + ').pdf'; }
        usedNames.add(outName.toLowerCase());
        zipEntries.push({ name: outName, bytes });
        f.done = true;
        if (PE.batch) { const c = $('#peGrid').querySelector('.page-card[data-fid="' + f.id + '"]'); if (c && !c.querySelector('.pe-stack-pill.done')) { const p = document.createElement('span'); p.className = 'pe-stack-pill done'; p.textContent = tx('pdf.done.pill'); const top = c.querySelector('.stack-top'); if (top) top.appendChild(p); } }
      }
      const zipBlob = buildZipBlob(zipEntries);
      await saveFile(zipBlob, 'glisscore-batch.zip');
      toast(tx('pe.batch.saved', { n: zipEntries.length, mb: (zipBlob.size / 1048576).toFixed(1) }));
    } else if (PE.batch && r.batchOut === 'combine') {
      const blob = await buildPdfBlob(r, ui);
      const name = (safeName(r.batchName) || 'Combined') + '.pdf';
      await saveFile(blob, name);
      toast(tx('pe.batch.combined', { n: recipeKeep(r).length, mb: (blob.size / 1048576).toFixed(1) }));
    } else {
      const f = entries[0], keepIds = entries.length === 1 && PE.files.length > 1 ? r.order.filter(id => !r.slots[id].x && peSlotFileId(r.slots[id]) === f.id) : null;
      const blob = await buildPdfBlob(r, ui, f ? { fileEntry: f, keepIds } : null);
      const baseName = (f ? f.name : S.pdf.name);
      const suffix = PE.batch ? safeSuffix(r.batchName, ' - Edited') : ' - Edited';
      const name = (safeName(baseName) || 'Score') + suffix + '.pdf';
      await saveFile(blob, name);
      toast(tx('pe.saved', { n: (keepIds || recipeKeep(r)).length, mb: (blob.size / 1048576).toFixed(1) }));
    }
  } catch (e) { if (PE.expStop) toast(tx('pe.expstop')); else { console.error(e); toast(e && e.message === 'offline' ? tx('pe.offline') : tx('pe.savefail'), 'long'); } }
  finally { PE.exporting = false; PE.expStop = false; stop.hidden = true; peProg('#peExport', null); if (PE.d) peState(); else btn.disabled = false; }
}
const peLeave = () => PE.exporting ? askWarn('Close the editor?', 'PDF is still exporting. Closing now stops it and saves nothing.', 'Stop export and close', 'Keep exporting') : Promise.resolve(true);
/* ---- Dim: the user draws boxes on a page; the music under a box is drawn faded in the grid, the large view, the video, and the exported PDF ----
   A box is kept in the file's own page (see dimKey), so it follows the page when it is turned, cropped, or levelled. While one is drawn or dragged the layer holds the numbers (as fractions of the picture the user sees); the page's recipe changes once, when the pointer lets go. */
const DIM_MIN = 28, DIM_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'], dimX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
/* a box in the file's page to the picture the user sees ([x0, y0, x1, y1]), and back */
function dimToView(sl, b) { const q = dimRect(b, sl.rot, sl.crop, 0, 0, 1, 1); return [q[0], q[1], q[0] + q[2], q[1] + q[3]]; }
function dimToFile(sl, v) {
  const rot = ((sl.rot || 0) % 360 + 360) % 360, cr = sl.crop || [0, 0, 1, 1], un = (x, y) => rot === 90 ? [y, 1 - x] : rot === 180 ? [1 - x, 1 - y] : rot === 270 ? [1 - y, x] : [x, y];
  const A = un(v[0], v[1]), B = un(v[2], v[3]), cw = cr[2] - cr[0], ch = cr[3] - cr[1], r4 = n => Math.round(n * 10000) / 10000;
  return [r4(cr[0] + Math.min(A[0], B[0]) * cw), r4(cr[1] + Math.min(A[1], B[1]) * ch), r4(cr[0] + Math.max(A[0], B[0]) * cw), r4(cr[1] + Math.max(A[1], B[1]) * ch)];
}
function dimBoxEl(layer, v) {
  const el = document.createElement('div'); el.className = 'pe-crop-box pe-dimbox';
  el.innerHTML = '<i data-h="move"></i>' + DIM_HANDLES.map(h => '<i class="h ' + h + '" data-h="' + h + '"></i>').join('') + '<button type="button" class="pe-dimx" aria-label="Delete box" title="Delete box">' + dimX + '</button>';
  const x = el.querySelector('.pe-dimx'); x.addEventListener('pointerdown', e => e.stopPropagation()); x.addEventListener('click', e => { e.stopPropagation(); el.remove(); dimCommit(layer); });
  layer.appendChild(el); dimSet(layer, el, v); return el;
}
function dimSet(layer, el, v) {          // the box's place and share of the picture; its X and handles size themselves from the picture in CSS (.pe-dimbox), so nothing runs when a card changes size
  el._v = v; el.style.left = v[0] * 100 + '%'; el.style.top = v[1] * 100 + '%'; el.style.width = (v[2] - v[0]) * 100 + '%'; el.style.height = (v[3] - v[1]) * 100 + '%';
  el.style.setProperty('--bw', (v[2] - v[0]).toFixed(5)); el.style.setProperty('--bh', (v[3] - v[1]).toFixed(5));
}
/* put the page's boxes on a host (a card's picture, or the large view's page) and let the pointer draw, move, and resize them */
function dimMount(host, id) {
  const sl = PE.d.slots[id], layer = host.querySelector('.pe-dim-layer') || host.appendChild(Object.assign(document.createElement('div'), { className: 'pe-dim-layer' }));
  layer.hidden = false; layer.textContent = ''; layer._id = id; layer._bound || dimBind(layer);
  (sl.dim || []).forEach(b => dimBoxEl(layer, dimToView(sl, b)));
}
function dimLarge() {
  const layer = $('#peDimLayer'), on = PE.mode === 'dim' && PE.one != null;
  if (!on) { layer.hidden = true; layer.textContent = ''; return; }
  if (layer._id !== PE.one || layer.hidden) dimMount($('#peCropPg'), PE.one);
}
function dimCommit(layer) {
  const d = PE.d, sl = d.slots[layer._id]; if (!sl) return;
  const list = Array.from(layer.querySelectorAll('.pe-dimbox')).map(el => dimToFile(sl, el._v)).filter(b => b[2] - b[0] >= 0.005 && b[3] - b[1] >= 0.005);
  if (JSON.stringify(list) === JSON.stringify(sl.dim || [])) return;
  pePush(); sl.dim = list.length ? list : null; peState(); peActs();          // one History step per box drawn, moved, or deleted
  document.querySelectorAll('#pdfDlg .pe-dim-layer').forEach(l => { if (l !== layer && l._id === layer._id) dimMount(l.parentNode, l._id); });          // the card and the large view show the same boxes
}
function dimBind(layer) {
  layer._bound = true; let drag = null;
  const pt = e => { const r = layer.getBoundingClientRect(); return [clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1), clamp((e.clientY - r.top) / Math.max(1, r.height), 0, 1)]; };
  const mins = () => [Math.max(0.005, DIM_MIN / Math.max(1, layer.clientWidth)), Math.max(0.005, DIM_MIN / Math.max(1, layer.clientHeight))];
  const select = el => layer.querySelectorAll('.pe-dimbox').forEach(b => b.classList.toggle('sel', b === el));
  layer.addEventListener('pointerdown', e => {
    if (e.button !== 0 || drag || PE.busy) return;
    const el = e.target.closest('.pe-dimbox'), h = e.target.closest('[data-h]'), [x, y] = pt(e);
    if (el) { const hh = h && el.classList.contains('sel') ? h.dataset.h : 'move'; select(el); drag = { el, hh, x, y, o: el._v.slice(), pid: e.pointerId }; }
    else { select(null); drag = { el: null, x, y, pid: e.pointerId, draw: true }; }
    e.preventDefault(); e.stopPropagation(); try { layer.setPointerCapture(e.pointerId); } catch (_) {}
  });
  layer.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pid) return;
    const [x, y] = pt(e), [mw, mh] = mins();
    if (drag.draw) {          // a box exists once it reaches the minimum; before that nothing is dimmed
      const v = [Math.min(drag.x, x), Math.min(drag.y, y), Math.max(drag.x, x), Math.max(drag.y, y)];
      if (v[2] - v[0] >= mw && v[3] - v[1] >= mh) { if (!drag.el) { drag.el = dimBoxEl(layer, v); select(drag.el); } else dimSet(layer, drag.el, v); drag.moved = true; }
      else if (drag.el) { drag.el.remove(); drag.el = null; }
      return;
    }
    const o = drag.o, dx = x - drag.x, dy = y - drag.y; let [l, t, r, b] = o;
    if (drag.hh === 'move') { const w = o[2] - o[0], hgt = o[3] - o[1]; l = clamp(o[0] + dx, 0, 1 - w); t = clamp(o[1] + dy, 0, 1 - hgt); r = l + w; b = t + hgt; }
    else {          // an edge moves only its own side and stops at the minimum, so a box never collapses, flips, or jumps
      if (drag.hh.includes('w')) l = clamp(o[0] + dx, 0, r - mw);
      if (drag.hh.includes('e')) r = clamp(o[2] + dx, l + mw, 1);
      if (drag.hh.includes('n')) t = clamp(o[1] + dy, 0, b - mh);
      if (drag.hh.includes('s')) b = clamp(o[3] + dy, t + mh, 1);
    }
    drag.moved = true; dimSet(layer, drag.el, [l, t, r, b]);
  });
  const end = e => {
    if (!drag || (e.type !== 'lostpointercapture' && e.pointerId !== drag.pid)) return;
    try { layer.releasePointerCapture(drag.pid); } catch (_) {}
    const d = drag; drag = null; if (d.moved) dimCommit(layer);
  };
  layer.addEventListener('pointerup', end); layer.addEventListener('pointercancel', end); layer.addEventListener('lostpointercapture', end);
}
function dimSelectedDelete() { const el = document.querySelector('#pdfDlg .pe-dimbox.sel'); if (!el) return false; const layer = el.parentNode; el.remove(); dimCommit(layer); return true; }
function peDimClear() {
  const d = PE.d, ids = d.order.filter(id => dimKey(d.slots[id])); if (!ids.length) return;
  pePush(); ids.forEach(id => { d.slots[id].dim = null; }); document.querySelectorAll('#pdfDlg .pe-dim-layer').forEach(l => { l.textContent = ''; }); peState(); peActs(); peSay('#peDimStatus', '');
}
/* ---- Erase: brush away stray marks and lines, in the large view. The picture shows the result; a stroke is highlighted while it is drawn, and a settled one only while pointed at (or tapped), with its × ----
   A stroke is { r, p }: a radius in page heights and a line of points (x, y as fractions of the page as the file draws it, before its turn, crop, and Re-kilter), so it stays on the ink through all of them. The brush is --brush at screen size. One stroke is one History step. */
const PE_ER = { G: null, hot: null, hideT: 0, space: false, tapT: 0 };
const erShown = () => { const m = PE.erMap; return PE.mode === 'clean' && !!PE.erOn && PE.one != null && m && m.id === PE.one ? m : null; };
function erToggle(on) { if (PE.mode !== 'clean' || PE.one == null) on = false; PE.erOn = on === undefined ? !PE.erOn : !!on; peOneRefresh(); }
const erPts = (m, t) => { const out = []; for (let i = 0; i < t.p.length; i += 2) out.push(m.map.to(t.p[i] * m.Ws, t.p[i + 1] * m.Hs)); return out; };
/* a pointer on the page's picture: its dots, the page fractions there, and the picture's dots per screen pixel */
function erAt(e) {
  const m = erShown(); if (!m) return null; const r = $('#peErLayer').getBoundingClientRect(), k = m.w / Math.max(1, r.width), X = (e.clientX - r.left) * k, Y = (e.clientY - r.top) * (m.h / Math.max(1, r.height)), f = m.map.from(X, Y);
  return { m, k, X, Y, u: f[0] / m.Ws, v: f[1] / m.Hs, on: X >= 0 && Y >= 0 && X <= m.w && Y <= m.h };
}
const erBrush = k => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--brush') || '16') / 2 * k;
function erPaint() {
  const cv = $('#peErLayer'), m = erShown(); if (!m) return;
  if (cv.width !== m.w || cv.height !== m.h) { cv.width = m.w; cv.height = m.h; }
  const g = cv.getContext('2d'), cs = getComputedStyle(document.documentElement), col = n => cs.getPropertyValue(n).trim(), G = PE_ER.G, H = PE_ER.hot;
  g.clearRect(0, 0, cv.width, cv.height);
  const show = (t, c) => erTrace(g, erPts(m, t), 2 * Math.max(1, t.r * m.Hs * m.map.sc), c);
  if (H) show(H.stroke, col('--erase-edge'));
  if (G && G.s.p.length) show(G.s, col('--erase-live'));
}
/* the settled stroke under the pointer, the newest first */
function erHit(e) {
  const a = erAt(e); if (!a || !a.on) return null; const list = PE.d.slots[a.m.id].er || [], tol = 3 * a.k;
  for (let n = list.length - 1; n >= 0; n--) if (erNear(erPts(a.m, list[n]), a.X, a.Y, list[n].r * a.m.Hs * a.m.map.sc + tol)) return { stroke: list[n] };
  return null;
}
function erHot(h) {
  clearTimeout(PE_ER.hideT); PE_ER.hideT = 0; PE_ER.hot = h; erChip(); erPaint();
}
const erHotLater = () => { if (PE_ER.hot && !PE_ER.hideT) PE_ER.hideT = setTimeout(() => { PE_ER.hideT = 0; erHot(null); }, 220); };
/* the × in the middle of the pointed-at stroke */
function erChip() {
  const x = $('#peEraseX'), m = erShown(), H = PE_ER.hot;
  if (!m || !H || PE_ER.G || !(PE.d.slots[m.id].er || []).includes(H.stroke)) { x.hidden = true; return; }
  const pts = erPts(m, H.stroke).filter(p => p[0] >= 0 && p[1] >= 0 && p[0] <= m.w && p[1] <= m.h), p = pts[pts.length >> 1]; if (!p) { x.hidden = true; return; }
  const r = $('#peErLayer').getBoundingClientRect(), s = $('#peCropStage').getBoundingClientRect();
  x.hidden = false; x.style.transform = 'translate(' + (r.left - s.left + p[0] / m.w * r.width).toFixed(1) + 'px,' + (r.top - s.top + p[1] / m.h * r.height).toFixed(1) + 'px)';
}
function erSpace(on) { PE_ER.space = on; $('#peErLayer').classList.toggle('pan', on); if (on) $('#peEraseRing').hidden = true; }
function erLarge() {
  const layer = $('#peErLayer'), on = PE.mode === 'clean' && !!PE.erOn && PE.one != null;
  layer.hidden = !erShown(); if (!on) { PE_ER.G = PE_ER.hot = null; PE_ER.space = false; layer.classList.remove('pan'); $('#peEraseRing').hidden = true; $('#peEraseX').hidden = true; return; }
  if (PE_ER.G && PE_ER.G.id !== PE.one) PE_ER.G = null;
  if (PE_ER.hot && !(PE.d.slots[PE.one].er || []).includes(PE_ER.hot.stroke)) PE_ER.hot = null;
  erChip(); erPaint();
}
/* a page's strokes change: one History step; the open picture is drawn again */
function erSet(id, list) {
  pePush(); const sl = PE.d.slots[id]; sl.er = list.length ? list : null; PE_ER.hot = null; peState(); peActs();
  const c = $('#peGrid').querySelector('.page-card[data-id="' + id + '"]'); if (c) peDrawCard(c, sl);
}
function erAdd(m, s) {
  const sl = PE.d.slots[m.id], cv = $('#peCropCv'), pts = erPts(m, s), rs = Math.max(1, s.r * m.Hs * m.map.sc);          // painted onto the picture on show at once, so the mark is gone as the pointer lifts, not when the page has been drawn again
  const cols = pts.map(p => erSample(cv, p[0], p[1], Math.max(2, rs), m.map.rect) || [255, 255, 255]); erDabs(cv.getContext('2d'), pts, rs, i => cols[i]);
  erSet(m.id, (sl.er || []).concat(sysErClean(sysErSave([s], erQ)) || []));          // kept exactly as it is saved, so reopened work reads as the same page
}
function erBind() {
  const layer = $('#peErLayer'), x = $('#peEraseX'), ring = $('#peEraseRing'), st = $('#peCropStage'), touches = new Set();
  const more = e => {
    const G = PE_ER.G, a = erAt(e); if (!G || !a) return;
    if (G.pend) { if (Math.hypot(e.clientX - G.start[0], e.clientY - G.start[1]) < DRAG_PX) return; G.pend = null; more({ clientX: G.start[0], clientY: G.start[1] }); }
    if (!a.on || (G.last && Math.hypot(e.clientX - G.last[0], e.clientY - G.last[1]) < 2.5)) return;          // only points on the page are kept, and a new one once the pointer has moved a little
    G.last = [e.clientX, e.clientY]; G.s.p.push(+a.u.toFixed(4), +a.v.toFixed(4)); erPaint();
  };
  ['pointerup', 'pointercancel'].forEach(t => window.addEventListener(t, e => setTimeout(() => touches.delete(e.pointerId)), true));          // a pointer lifted elsewhere (a Space-drag the stage took over) is not left counted as a second finger
  layer.addEventListener('pointerdown', e => {
    touches.add(e.pointerId); if (PE_ER.G || touches.size > 1) { PE_ER.G = null; erPaint(); return; }          // a second finger: not a stroke
    const a = erAt(e); if (!a || e.button !== 0 || PE_ER.space || PE.busy) return; e.preventDefault();
    const hit = e.pointerType !== 'mouse' ? erHit(e) : null; erHot(null);
    PE_ER.G = { id: a.m.id, pid: e.pointerId, s: { r: Math.max(0.0001, +(erBrush(a.k) / (a.m.map.sc * a.m.Hs)).toFixed(4)), p: [] }, last: null, start: [e.clientX, e.clientY], pend: hit ? hit.stroke : null };          // a touch on a settled stroke shows its × (a drag from it still brushes)
    try { layer.setPointerCapture(e.pointerId); } catch (_) {}
    if (!PE_ER.G.pend) more(e);
  });
  layer.addEventListener('pointermove', e => {
    if (PE_ER.G && e.pointerId === PE_ER.G.pid) more(e);
    const a = erAt(e), s = st.getBoundingClientRect(); ring.hidden = PE_ER.space || !a; ring.style.transform = 'translate(' + (e.clientX - s.left - st.clientLeft) + 'px,' + (e.clientY - s.top - st.clientTop) + 'px)';
    if (PE_ER.G || e.pointerType !== 'mouse') return;
    const h = erHit(e); if (h) erHot(h); else erHotLater();
  });
  const end = e => {
    const G = PE_ER.G; if (!G || e.pointerId !== G.pid) return; PE_ER.G = null; const m = erShown();
    if (e.type === 'pointerup' && m && m.id === G.id) { if (G.pend) { erHot({ stroke: G.pend }); PE_ER.tapT = performance.now(); return; } if (G.s.p.length) { erAdd(m, G.s); } }
    erPaint();
  };
  layer.addEventListener('pointerup', end); layer.addEventListener('pointercancel', end);
  layer.addEventListener('pointerleave', e => { ring.hidden = true; if (e.pointerType === 'mouse' && !x.matches(':hover')) erHotLater(); });
  x.addEventListener('pointerenter', () => { clearTimeout(PE_ER.hideT); PE_ER.hideT = 0; });
  x.addEventListener('pointerleave', erHotLater);
  x.addEventListener('click', () => { if (performance.now() - PE_ER.tapT < 500) return; const m = erShown(), H = PE_ER.hot; if (m && H) erSet(m.id, PE.d.slots[m.id].er.filter(t => t !== H.stroke)); });          // the click that follows the tap which showed the × is not a press on it
  st.addEventListener('wheel', () => { if (PE_ER.hot) erHot(null); }, { passive: true });
  document.addEventListener('keyup', e => { if (e.key === ' ' && PE_ER.space) { e.preventDefault(); erSpace(false); } });
  window.addEventListener('blur', () => erSpace(false));
  $('#peErBtn').addEventListener('click', () => erToggle());
  $('#peErBtn').title = tx('sys.erase');
  x.title = tx('sys.erase.x'); x.setAttribute('aria-label', tx('sys.erase.x.aria'));
}
function peBind() {
  erBind();
  const grid = $('#peGrid');
  $('#peWrap').addEventListener('scroll', () => { if (!PE.scRaf && document.querySelector('#peGrid .page-card.loading')) PE.scRaf = requestAnimationFrame(() => { PE.scRaf = 0; peLoadPill(); }); }, { passive: true });          // a waiting page scrolled into view asks for the pill
  if (window.ResizeObserver) new ResizeObserver(() => { const w = grid.getBoundingClientRect().width; if (w !== PE.gw) { PE.gw = w; if (!PE.zRaf) peGridMetrics(); } }).observe(grid);          // the cards' bands follow where the cards sit when the window or the number of columns changes
  grid.addEventListener('click', e => {
    if (PE.justDragged) return;
    const card = e.target.closest('.page-card');
    if (!card) {
      if (PE.batch && PE.mode === 'pages' && PE.batchSel.size) { PE.batchSel.clear(); peState(); }
      return;
    }
    const tool = e.target.closest('[data-act]');
    if (PE.batch) { peStackClick(+card.dataset.fid, e, tool ? tool.dataset.act : null); return; }
    if (e.shiftKey && !tool && PE.anchor && PE.anchor.mode === PE.mode && PE.anchor.id !== +card.dataset.id && (PE.mode === 'pages' || peTickMode()) && peRangeClick(+card.dataset.id)) return;
    peAct(tool ? tool.dataset.act : 'toggle', +card.dataset.id);
  });
  grid.addEventListener('dblclick', e => {
    const card = e.target.closest('.page-card'); if (!card || e.target.closest('[data-act]')) return;
    if (PE.batch) { if (PE.mode === 'pages') peSetBatch(false, +card.dataset.fid); return; }
    if (!peOneMode()) return; peOneOpen(+card.dataset.id);
  });
  grid.addEventListener('pointerdown', e => {
    const card = e.target.closest('.page-card'); if (!card || e.button !== 0 || e.target.closest('[data-act]') || PE.mode !== 'pages') return;          // pages are reordered in Arrange; elsewhere a tap only ticks
    const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
    PE.pending = { card, x: e.clientX, y: e.clientY, touch };
    if (touch) { clearTimeout(PE.hold); PE.hold = setTimeout(() => { if (PE.pending) peDragStart(PE.pending.card, PE.pending.x, PE.pending.y); }, 240); }
  });
  window.addEventListener('pointermove', e => {
    if (PE.drag) { peDragMove(e.clientX, e.clientY); return; }
    const p = PE.pending; if (!p) return; const dist = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    if (p.touch) { if (dist > 10) { clearTimeout(PE.hold); PE.pending = null; } else { p.x = e.clientX; p.y = e.clientY; } }
    else if (dist > 4) peDragStart(p.card, e.clientX, e.clientY);
  });
  const up = () => { if (PE.drag) peDragEnd(false); else { clearTimeout(PE.hold); PE.pending = null; } };
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', () => peDragEnd(true));
  window.addEventListener('touchmove', e => { if (PE.drag) e.preventDefault(); }, { passive: false });
  PE_HIST.bind(); MAIN_HIST.bind(); $('#peUndo').addEventListener('click', peUndo); $('#peRedo').addEventListener('click', peRedo); $('#peReset').addEventListener('click', peReset);
  /* Select all / Deselect all work on whichever tick is showing: pages used in the video, pages that get the tool, or pages that get the watermark (a video always keeps its first page) */
  const peSelAll = yes => {
    const d = PE.d, m = PE.mode;
    if (PE.batch) {
      const skip = PE.batchSkip[m] || (PE.batchSkip[m] = new Set());
      (d.fileOrder || []).forEach(fid => { const f = peFileById(fid); if (!f || f.restricted) return; if (yes) skip.delete(fid); else skip.add(fid); });
      peState(); peRepaint(); return;
    }
    const live = peActiveOrder().filter(id => !d.slots[id].x && !(m === 'split' && d.slots[id].half));
    if (m === 'pages') { pePush(); if (yes) peActiveOrder().forEach(id => { d.slots[id].x = false; }); else { const keep = peActiveOrder().find(id => !d.slots[id].x); peActiveOrder().forEach(id => { d.slots[id].x = id !== keep; }); } }
    else if (m === 'wm') { if (d.wm.on) { pePush(); live.forEach(id => { d.slots[id].nw = !yes; }); } else PE.wmSel = yes ? null : new Set(); peRepaint(); }
    else if (m === 'split') { PE.splitSel = PE.splitSel || new Set(); live.forEach(id => { if (yes) PE.splitSel.add(id); else PE.splitSel.delete(id); }); }
    else live.forEach(id => { if (yes) PE.skip.delete(id); else PE.skip.add(id); });
    peState();
  };
  { const f = $('#pePages'); f.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); peTypePages(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); f.value = pePagesText(); } else e.stopPropagation(); }); f.addEventListener('blur', () => { f.value = pePagesText(); }); }
  $('#peAll').addEventListener('click', () => peSelAll(true)); $('#peNone').addEventListener('click', () => peSelAll(false));
  const wmPush = () => { if (!PE.wmQuiet) pePush(); PE.wmQuiet = true; clearTimeout(PE.wmT); PE.wmT = setTimeout(() => { PE.wmQuiet = false; }, 900); };       // one undo step per burst of typing or dragging
  peCropBind(); peBtnPlace(); new ResizeObserver(peBtnPlace).observe($('#pdfDlg')); $('#peRailCur').addEventListener('click', () => peRailOpen(!$('#peRail').classList.contains('open'))); $('#peRail').addEventListener('click', e => { const b = e.target.closest('.pe-tab'); if (b) peTool(b.dataset.tool); });
  /* Sidebar keyboard navigation (skipping hidden Dim) + Batch Fix drag handles */
  $('#peRail').addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const dir = e.key === 'ArrowUp' ? -1 : 1;
    const grip = e.target.closest('.pe-grip');
    if (grip && PE.batch) { e.preventDefault(); e.stopPropagation(); peFixReorder(grip.dataset.grip, dir); return; }
    const tab = e.target.closest('.pe-tab'); if (!tab) return;
    const row = tab.closest('.pe-tab-row');
    if (e.altKey && row && PE.batch) { e.preventDefault(); e.stopPropagation(); peFixReorder(row.dataset.fix, dir); return; }
    const vis = Array.from(document.querySelectorAll('#peRail .pe-tab:not([hidden])')), i = vis.indexOf(tab), j = i + dir;
    if (i >= 0 && j >= 0 && j < vis.length) { e.preventDefault(); e.stopPropagation(); vis[j].focus(); }
  });
  { // Straight-line vertical pointer dragging on Batch Fix drag handles
    const fixList = $('#peFixList'); let fd = null;
    fixList.addEventListener('pointerdown', e => {
      const grip = e.target.closest('.pe-grip'); if (!grip || !PE.batch || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const row = grip.closest('.pe-tab-row');
      grip.setPointerCapture(e.pointerId);
      row.classList.add('dragging');
      fd = { key: row.dataset.fix, row, grip, pid: e.pointerId, y0: e.clientY, before: peSnap(), moved: false };
    });
    fixList.addEventListener('pointermove', e => {
      if (!fd || e.pointerId !== fd.pid) return;
      const dy = e.clientY - fd.y0;
      fd.row.style.transform = 'translateY(' + dy + 'px)';
      const rows = Array.from(fixList.children), i = rows.indexOf(fd.row), r = fd.row.getBoundingClientRect(), mid = r.top + r.height / 2;
      let swap = -1;
      if (i > 0 && mid < rows[i - 1].getBoundingClientRect().top + rows[i - 1].offsetHeight / 2) swap = i - 1;
      else if (i < rows.length - 1 && mid > rows[i + 1].getBoundingClientRect().top + rows[i + 1].offsetHeight / 2) swap = i + 1;
      if (swap >= 0) {
        const was = new Map(rows.map(el => [el, el.getBoundingClientRect()]));
        const ord = PE.d.fixOrder.slice(); ord.splice(i, 1); ord.splice(swap, 0, fd.key); PE.d.fixOrder = ord;
        peSyncFixDom(); fd.moved = true; fd.y0 = e.clientY; fd.row.style.transform = '';
        if (!reducedMotion()) rows.forEach(el => { if (el === fd.row) return; const b = was.get(el), a = el.getBoundingClientRect(), d = b.top - a.top; if (Math.abs(d) > 0.5 && el.animate) el.animate([{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], peRollT()); });
        peRailSel(true);
      }
    });
    const endFix = e => {
      if (!fd || (e.type !== 'lostpointercapture' && e.pointerId !== fd.pid)) return;
      try { fd.grip.releasePointerCapture(fd.pid); } catch (_) {}
      fd.row.classList.remove('dragging'); fd.row.style.transform = '';
      if (fd.moved) { PE.undo.push(fd.before); PE.redo = []; peState(); }
      fd = null;
    };
    fixList.addEventListener('pointerup', endFix); fixList.addEventListener('pointercancel', endFix); fixList.addEventListener('lostpointercapture', endFix);
  }
  /* Header Batch toggle & Back button, Batch Arrange controls, Watermark Music only, and Protect controls */
  $('#peBatchBtn').addEventListener('click', () => peSetBatch(true));
  $('#peBatchBack').addEventListener('click', () => peSetBatch(false, PE.activeFileId || (PE.d && PE.d.fileOrder && PE.d.fileOrder[0])));
  $('#peBatchAddIn').addEventListener('change', e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) peHandleDrop(fs); });
  document.querySelectorAll('input[name=peBatchOut]').forEach(r => r.addEventListener('change', e => {
    if (!PE.d) return;
    PE.d.batchOut = e.target.value;
    if (PE.d.batchOut === 'combine' && (!PE.d.batchName || PE.d.batchName === ' - Edited')) PE.d.batchName = 'Combined';
    else if (PE.d.batchOut === 'separate' && (!PE.d.batchName || PE.d.batchName === 'Combined')) PE.d.batchName = ' - Edited';
    peState();
  }));
  $('#peBatchName').addEventListener('input', e => { if (PE.d) PE.d.batchName = e.target.value; });
  $('#peBatchSort').addEventListener('change', e => peBatchSort(e.target.value));
  $('#peWmMusic').addEventListener('change', async e => {
    if (!PE.d) return;
    pePush(); PE.d.wm.musicOnly = !!e.target.checked;
    if (PE.d.wm.musicOnly) await peWmEnsureMusic();
    peWmTouch();
  });
  const peProtValid = pr => pr && (pr.lock === 'both' ? (!!pr.pw1 && !!pr.pw2 && pr.pw1 !== pr.pw2) : !!pr.pw1);
  document.querySelectorAll('input[name=peProtLock]').forEach(r => r.addEventListener('change', e => {
    if (!PE.d) return; PE.d.protect.lock = e.target.value;
    if (PE.d.protect.on && !peProtValid(PE.d.protect)) { PE.d.protect.on = false; peState(); } else { peProtRefresh(); peActs(); }
  }));
  ['peProtPw1', 'peProtPw2'].forEach(id => $('#' + id).addEventListener('input', e => {
    if (!PE.d) return; PE.d.protect[id === 'peProtPw1' ? 'pw1' : 'pw2'] = e.target.value;
    if (PE.d.protect.on && !peProtValid(PE.d.protect)) { PE.d.protect.on = false; peState(); } else { peProtRefresh(); peActs(); }
  }));
  document.querySelectorAll('#peViewProtect .pw-eye').forEach(b => b.addEventListener('click', () => {
    const inp = $('#' + b.dataset.eye); if (!inp) return;
    const show = inp.type === 'password'; inp.type = show ? 'text' : 'password';
    b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }));
  document.querySelectorAll('input[name=peProtPrint]').forEach(r => r.addEventListener('change', e => {
    if (!PE.d) return; PE.d.protect.printing = e.target.value; peActs();
  }));
  $('#peProtChg').addEventListener('change', e => { if (!PE.d) return; PE.d.protect.changes = e.target.value; peActs(); });
  $('#peProtCopy').addEventListener('change', e => { if (!PE.d) return; PE.d.protect.copy = !!e.target.checked; peActs(); });
  $('#peProtA11y').addEventListener('change', e => { if (!PE.d) return; PE.d.protect.a11y = !!e.target.checked; peActs(); });
  peApplyClick('#peProtGo', () => { pePush(); PE.d.protect.on = true; peState(); }, () => { pePush(); PE.d.protect.on = false; peState(); });
  const rzOpt = b => { const k = b.dataset.k;
    if (k === 'orig') { PE.rzCustom = false; rzPick(null); }
    else if (k === 'custom') { PE.rzCustom = true; if (PE.rzMem) rzPick({ w: PE.rzMem.w, h: PE.rzMem.h }); else rzRefresh(); cuOpen(b, true, true); }          // the size typed last comes back; the first time the blanks are empty and nothing is picked until both are typed
    else { PE.rzCustom = false; const q = RZ_PRESETS.find(x => x.k === k); rzPick({ w: q.w, h: q.h }); }
  };
  $('#peRzGrid').addEventListener('click', e => { const b = e.target.closest('.rz-opt'); if (!b || e.target.closest('.cu-field')) return; if (b.dataset.k === 'custom' && b.classList.contains('open')) { $('#peRzW').focus(); return; } rzOpt(b); });
  $('#peRzGrid').addEventListener('keydown', e => {
    if (e.target.matches('.rz-opt.cu') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); rzOpt(e.target); }
    else if (e.target.closest('.cu-field') && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); e.stopPropagation(); e.target.blur(); }
  });
  $('#peRzGrid').addEventListener('focusout', e => {          // leaving the Custom card: from here the size picked says which card shows; empty blanks go back to the size before
    const cu = e.target.closest('.rz-opt.cu'); if (!cu || (e.relatedTarget && cu.contains(e.relatedTarget))) return;
    setTimeout(() => { if (!PE.d || cu.contains(document.activeElement)) return; PE.rzCustom = false; rzRefresh(); }, 0);
  });
  const rzApply = e => { const t = e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1').replace(/^(\d{2})\d+/, '$1').replace(/(\.\d).*/, '$1'); if (t !== e.target.value) e.target.value = t;
    const w = parseFloat($('#peRzW').value), h = parseFloat($('#peRzH').value);
    if (w >= 2 && w <= 60 && h >= 2 && h <= 60) { PE.rzMem = { w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 }; rzPick({ w: PE.rzMem.w, h: PE.rzMem.h }); } else { PE.rzPend = undefined; peActs(); } };
  $('#peRzShape').addEventListener('change', e => { if (e.target.name === 'peRzOr') rzPickShape(e.target.value === 'each'); });
  $('#peRzGo').addEventListener('click', () => { if (!$('#peRzGo').disabled) peSetSize(rzShown(), rzEach()); });
  $('#peRzGrid').addEventListener('input', e => { if (e.target.closest('.cu-field')) rzApply(e); });          // the blanks are built with the size cards, so they are listened to through the grid
  peApplyClick('#peWmAdd', async () => { pePush(); peWmSet(true); if (PE.d.wm.musicOnly) await peWmEnsureMusic(); peRender(false); edSay('pe', 'wm'); }, () => { pePush(); peWmSet(false); peRender(false); });
  $('#peWmText').addEventListener('input', e => { wmPush(); PE.d.wm.text = e.target.value; peWmTouch(); });
  { // Direction's Custom: the word turns into the degrees to type. The value typed is kept (PE.wmDeg) and comes back on the next click; a blank left empty returns to the choice before it
    const deg = $('#peWmDeg'), cu = deg.closest('.cu'); let ptr = false;
    cu.addEventListener('pointerdown', () => { ptr = true; setTimeout(() => { ptr = false; }, 400); });          // a click puts the cursor in the blank; arrow keys only open it, so they keep moving across the choices
    document.querySelectorAll('input[name=peWmAngle]').forEach(r => r.addEventListener('change', e => {
      const v = e.target.value;
      let moved = true;
      if (v === 'custom') { PE.wmCustom = true; if (PE.wmDeg != null && PE.d.wm.angle !== PE.wmDeg) { pePush(); PE.d.wm.angle = PE.wmDeg; } else moved = false; }          // an empty blank changes nothing until a number is typed
      else { PE.wmCustom = false; pePush(); PE.d.wm.angle = +v; }
      if (moved) peWmTouch(); peState(); const sg = e.target.closest('.seg'); sg._place && sg._place(true);
      if (v === 'custom' && ptr) cuOpen(cu, true, true);
    }));
    deg.addEventListener('input', e => {
      const t = e.target.value.replace(/[^0-9-]/g, '').replace(/(?!^)-/g, ''); if (t !== e.target.value) e.target.value = t;
      const n = parseInt(t, 10); if (!Number.isFinite(n)) return;
      wmPush(); PE.d.wm.angle = clamp(n, -180, 180); PE.wmDeg = PE.d.wm.angle; peWmTouch();
    });
    deg.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); deg.blur(); } });
    cu.addEventListener('focusout', e => {          // leaving the choice: an empty blank goes back to the choice before it; a number typed stays
      if (e.relatedTarget && cu.contains(e.relatedTarget)) return;
      setTimeout(() => { if (!PE.d || cu.contains(document.activeElement)) return; PE.wmCustom = false; peState(); }, 0);          // from here the angle itself says which choice shows
    });
  }
  [['peWmB', 'b'], ['peWmI', 'i']].forEach(([id, k]) => $('#' + id).addEventListener('click', () => { pePush(); PE.d.wm[k] = k === 'b' ? PE.d.wm.b === false : !PE.d.wm.i; peWmTouch(); }));
  document.querySelectorAll('input[name=peWmMode]').forEach(r => r.addEventListener('change', e => { pePush(); PE.d.wm.mode = e.target.value; peWmTouch(); }));
  $('#peWmOpacity').addEventListener('input', e => { wmPush(); PE.d.wm.opacity = +e.target.value; $('#peWmOpacityVal').textContent = PE.d.wm.opacity + '%'; paintRange(e.target); peWmTouch(); });
  $('#peExport').addEventListener('click', peExportPdf);
  $('#peCancel').addEventListener('click', () => peLeave().then(ok => { if (ok) closePdfEditor(); })); $('#peDone').addEventListener('click', () => peLeave().then(ok => { if (ok) peApply(); })); $('#peExpStop').addEventListener('click', () => { PE.expStop = true; });
}
function peKey(e) {
  const inField = !!(e.target && e.target.closest && e.target.closest('input[type=text], input[type=password], input[type=number], textarea'));
  if (inField) {
    if (e.key === 'Escape') { e.preventDefault(); e.target.blur(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') return;          // native text undo inside text/password inputs
  }
  if (e.key === ' ' && PE.mode === 'clean' && PE.erOn && PE.one != null && $('#peCropStage').matches(':hover') && !(e.target.closest && e.target.closest('input, select, textarea'))) { e.preventDefault(); erSpace(true); return; }          // over the page, Space holds it for dragging; elsewhere it presses the focused button
  if ((e.key === 'e' || e.key === 'E') && PE.mode === 'clean' && PE.one != null && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target.closest && e.target.closest('input, select, textarea'))) { e.preventDefault(); erToggle(); return; }
  if (e.key === 'Escape') { e.preventDefault(); if (PE_ER.G) { PE_ER.G = null; erPaint(); } else if (PE.erOn) { erToggle(false); } else if (PE.drag) { peDragEnd(true); } else if (PE.one != null) peOneClose(); else if (PE.mode !== 'pages') peTool('pages'); else peLeave().then(ok => { if (ok) closePdfEditor(); }); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) peRedo(); else peUndo(); return; }
  if (PE.mode === 'dim' && (e.key === 'Delete' || e.key === 'Backspace') && !(e.target.closest && e.target.closest('input, select, textarea')) && dimSelectedDelete()) { e.preventDefault(); return; }
  if (PE.one != null && !(e.target.closest && e.target.closest('input, select, textarea')) && !e.ctrlKey && !e.metaKey && ['+', '=', '-', '_', '0'].includes(e.key)) { e.preventDefault(); if (e.key === '0') peZoomReset(true); else peZoomAt(PE.zm.z * (e.key === '-' || e.key === '_' ? 1 / 1.6 : 1.6), null, null, true); return; }
  if (PE.one != null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.target.closest && e.target.closest('input, select, [role=slider]'))) { e.preventDefault(); peOneStep(e.key === 'ArrowLeft' ? -1 : 1); return; }
  const card = e.target.closest && e.target.closest('.page-card'); if (!card) return;
  if (PE.batch) {
    const fid = +card.dataset.fid, cards = Array.from($('#peGrid').children), i = cards.indexOf(card);
    if (e.altKey && PE.mode === 'pages' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const ord = PE.d.fileOrder, fi = ord.indexOf(fid), fj = fi + (e.key === 'ArrowLeft' ? -1 : 1);
      if (fi >= 0 && fj >= 0 && fj < ord.length) {
        pePush(); ord.splice(fi, 1); ord.splice(fj, 0, fid); PE.d.batchSort = 'manual'; peBatchSyncOrder();
        PE.focusId = fid; peRender(true);
        $('#peLive').textContent = 'Moved to place ' + (fj + 1) + ' of ' + ord.length;
      }
    } else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); cards[i - 1].focus(); }
    else if (e.key === 'ArrowRight' && i < cards.length - 1) { e.preventDefault(); cards[i + 1].focus(); }
    else if (e.key === 'Enter' && PE.mode === 'pages') { e.preventDefault(); peSetBatch(false, fid); }
    else if (e.key === ' ' || (e.key === 'Enter' && peTickMode())) { e.preventDefault(); peStackClick(fid, e, null); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && PE.mode === 'pages') { e.preventDefault(); peRemoveFile(fid); }
    return;
  }
  if (PE.mode !== 'pages' && e.key !== ' ' && e.key !== 'Enter' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (PE.mode !== 'pages' && e.altKey) return;
  const id = +card.dataset.id, cards = Array.from($('#peGrid').children), i = cards.indexOf(card);
  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); peMoveBy(id, e.key === 'ArrowLeft' ? -1 : 1); }
  else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); cards[i - 1].focus(); }
  else if (e.key === 'ArrowRight' && i < cards.length - 1) { e.preventDefault(); cards[i + 1].focus(); }
  else if (e.key === 'Enter' && peOneMode() && peTargets().includes(id)) { e.preventDefault(); peOneOpen(id); }          // Space ticks, Enter opens the page
  else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); peAct('toggle', id); }
  else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); peAct('rot', id); }
  else if (e.key === 'd' || e.key === 'D') { e.preventDefault(); peAct('dup', id); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && PE.d.slots[id].c) { e.preventDefault(); peAct('del', id); }
}

