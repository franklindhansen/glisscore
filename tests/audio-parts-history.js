// The parts and the page turns always come from the same step: Undo, Redo, and History set the saved part list at once and rebuild the sound until it matches, so a fast Undo then Redo,
// or two steps back at once, ends with the parts and the turns of the chosen step (in the app and in the saved settings). Removing a part spaces the turns that were not placed by hand evenly
// again, in the same History step; hand-placed turns move with their music. Run with the app served on port 8123:
//   S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-parts-history.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const SR = 44100, tone = (n, freq) => wavFile(n, { sr: SR, ch: 1, sec: 6, freq, amp: 0.5 });
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save());
  const b = await chromium.launch(); const errs = [];
  const open = async disk => {
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    await p.setInputFiles('#audioIn', [tone('A.wav', 440), tone('B.wav', 880), tone('C.wav', 1320)].map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 });
    await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); await p.waitForTimeout(800); return p;
  };
  const geo = p => p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { left: r.left, top: r.top, y: TL.waveY + TL.waveH / 2, parts: audLive().map(({ it, j }) => { const [a, z] = audPartSpan(it); return { j, x0: t2x(a), x1: t2x(z) }; }), edges: tlEdges().map(g => ({ k: g.k, side: g.side, x: g.x })) }; });
  const drag = async (p, x0, y, x1, steps = 8) => { await p.mouse.move(x0, y); await p.mouse.down(); for (let i = 1; i <= steps; i++) await p.mouse.move(x0 + (x1 - x0) * i / steps, y); await p.mouse.up(); };
  // the state a step keeps: the part list (in the app, and in the saved settings), the sound's own list, and the turns
  const snap = p => p.evaluate(() => ({ parts: S.set.parts.map(q => [q.k, q.i, q.o]), built: S.audio.parts.map(q => [q.k, q.i, q.o]), saved: JSON.parse(localStorage.getItem('glisscore.settings')).parts.map(q => [q.k, q.i, q.o]), turns: S.turns.slice() }));
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const settle = p => p.waitForTimeout(1500);
  for (const disk of [1, 0]) {
    const path = disk ? 'on the disk store' : 'in memory';
    const p = await open(disk);
    await p.evaluate(() => { S.turnsEdited = true; S.turns = [1.0, 3.0, 5.0]; S.ph = [false, false, false]; saveSettings(); TL.staticDirty = true; });
    // step 1: Intermezzo's end pulled in by about 80px
    let gg = await geo(p), e1 = gg.edges.find(q => q.k === 1 && q.side === 'E');
    await drag(p, gg.left + e1.x - 3, gg.top + gg.y, gg.left + e1.x - 83); await p.waitForTimeout(900);
    const T1 = await snap(p);
    // step 2: March's start pulled in
    gg = await geo(p); const e2 = gg.edges.find(q => q.k === 2 && q.side === 'S');
    await drag(p, gg.left + e2.x + 3, gg.top + gg.y, gg.left + e2.x + 63); await p.waitForTimeout(900);
    const T2 = await snap(p);
    ok('two edge cuts make two steps with different parts (' + path + ')', !same(T1.parts, T2.parts), JSON.stringify([T1.parts, T2.parts]));
    // Undo then Redo, pressed back to back
    await p.evaluate(() => { undo(); redo(); }); await settle(p);
    const U = await snap(p);
    ok('Undo then Redo back to back ends with the parts and turns of the same step (' + path + ')', same(U.parts, T2.parts) && same(U.built, T2.parts) && same(U.turns, T2.turns), JSON.stringify([U.parts, U.built, U.turns, 'step 2:', T2.parts, T2.turns]));
    ok('and the saved settings hold those parts too (' + path + ')', same(U.saved, T2.parts), JSON.stringify(U.saved));
    // two steps back, one forward, pressed fast: the parts and turns of step 1
    await p.evaluate(() => { undo(); undo(); redo(); }); await settle(p);
    const F = await snap(p);
    ok('Undo, Undo, Redo pressed fast ends on the step before the last (' + path + ')', same(F.parts, T1.parts) && same(F.built, T1.parts) && same(F.turns, T1.turns) && same(F.saved, T1.parts), JSON.stringify([F.parts, F.turns]));
    // the saved part list is set at once, before the sound is built again
    const at = await p.evaluate(() => { redo(); return { immediate: S.set.parts.map(q => [q.k, q.i, q.o]) }; });
    ok('Redo sets the saved part list at once, not after the sound is built (' + path + ')', same(at.immediate, T2.parts), JSON.stringify(at.immediate));
    await settle(p); await p.evaluate(() => { undo(); undo(); }); await settle(p);
    // removal: turns that were not placed by hand are spaced evenly again, in the same step
    await p.evaluate(() => { S.turnsEdited = false; autoSpace(false); }); await settle(p);
    const h0 = await p.evaluate(() => S.history.length), pre = await p.evaluate(() => S.turns.slice()); gg = await geo(p);
    await p.mouse.move(gg.left + (gg.parts[0].x0 + gg.parts[0].x1) / 2, gg.top + gg.y); await p.waitForTimeout(300);
    const x = await p.evaluate(() => { const r = document.getElementById('partX').getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, hidden: !r.width }; });
    await p.mouse.move(x.cx, x.cy); await p.waitForTimeout(100); await p.mouse.down(); await p.mouse.up(); await settle(p);
    const R = await p.evaluate(() => ({ turns: S.turns.slice(), n: S.set.parts.length, hist: S.history.length, dur: S.audio.duration }));
    const d1 = R.turns[1] - R.turns[0], d2 = R.turns[2] - R.turns[1];
    ok('removing a part that had evenly spaced turns spaces them evenly again (' + path + ')', R.n === 2 && near(d1, d2, 0.02) && d1 > 0.5, JSON.stringify(R.turns));
    ok('the respacing is in the same History step as the removal (' + path + ')', R.hist === h0 + 1, h0 + ' → ' + R.hist);
    await p.evaluate(() => undo()); await settle(p);
    const Rb = await snap(p);
    ok('one Undo restores the part and the turns placed before it (' + path + ')', Rb.parts.length === 3 && same(Rb.built, Rb.parts) && same(Rb.turns, pre), JSON.stringify([Rb.turns, pre]));
    // hand-placed turns move with their music when a part goes
    await p.evaluate(() => { S.turnsEdited = true; S.turns = [7.0, 9.0, 11.0]; S.ph = [false, false, false]; saveSettings(); TL.staticDirty = true; }); await settle(p);
    gg = await geo(p); await p.mouse.move(gg.left + (gg.parts[0].x0 + gg.parts[0].x1) / 2, gg.top + gg.y); await p.waitForTimeout(300);
    const x2 = await p.evaluate(() => { const r = document.getElementById('partX').getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; });
    await p.mouse.move(x2.cx, x2.cy); await p.waitForTimeout(100); await p.mouse.down(); await p.mouse.up(); await settle(p);
    const H = await p.evaluate(() => ({ turns: S.turns.slice(), edited: S.turnsEdited }));
    ok('hand-placed turns move with their music when a part goes (' + path + ')', H.edited && near(H.turns[0], 1, 0.05) && near(H.turns[1], 3, 0.05) && near(H.turns[2], 5, 0.05), JSON.stringify(H));
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
