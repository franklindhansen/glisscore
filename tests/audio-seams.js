// The seam grips: one division per seam with two grips (the left moves the earlier part's end, the right the later part's start), on the timeline's audio lane and on the Audio Editor's waveform.
// Cutting and extending, no click through the fades, everything after a seam moving with it (turns, Spectra edits, the end trim, the playhead), and one Undo bringing it all back.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-seams.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const SR = 44100, tone = (n, seed) => wavFile(n, { sr: SR, ch: 1, sec: 2, freq: 1000, amp: 0.8, seed });
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save());
  const b = await chromium.launch(); const errs = [];
  const open = async (disk, files, w) => {
    const p = await b.newPage({ viewport: { width: w || 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    await p.setInputFiles('#audioIn', files.map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 });
    await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); await p.waitForTimeout(800); return p;
  };
  const read = (p, from, n) => p.evaluate(async ([from, n]) => { const a = S.audio, tot = a.disk ? DISK.meta.frames : a.buffer.length; n = Math.min(n, tot - from); let ch; if (a.disk) ch = (await DISK.read(from, n)).chans; else ch = [a.buffer.getChannelData(0).slice(from, from + n)]; return { total: tot, x: Array.from(ch[0]) }; }, [from, n]);
  const state = p => p.evaluate(() => ({ turns: S.turns.slice(), parts: S.set.parts.map(q => [q.i, q.o]), vEndSet: S.vEndSet, time: S.time, edits: S.set.fx.spec.edits.map(e => [e.a, e.b]), dur: S.audio.duration, frames: S.audio.frames || S.audio.buffer.length, hist: S.history.length }));
  const lane = p => p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { left: r.left, top: r.top, y: TL.waveY + TL.waveH / 2, grips: seamGrips().map(g => ({ k: g.k, side: g.side, x: g.x })), x: t => t2x(t) }; });
  const drag = async (p, x0, y, x1) => { await p.mouse.move(x0, y); await p.mouse.down(); const st = 8; for (let i = 1; i <= st; i++) await p.mouse.move(x0 + (x1 - x0) * i / st, y); await p.mouse.up(); await p.waitForTimeout(500); };
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory', files = [tone('A.wav', 1), tone('B.wav', 2), tone('C.wav', 3)];
    const p = await open(disk, files);
    await p.evaluate(() => { S.turnsEdited = true; S.turns = [1.0, 3.0, 5.0]; S.ph = [false, false, false]; S.vEndSet = 5.5; S.set.fx.spec.edits = [{ a: 1.4, b: 1.8, f0: 500, f1: 2000, gain: -12 }, { a: 1.6, b: 1.9, f0: 500, f1: 2000, gain: -12 }, { a: 3.2, b: 3.6, f0: 500, f1: 2000, gain: -12 }]; S.set.fx.spec.on = true; S.time = 4; saveSettings(); TL.staticDirty = true; });
    await p.waitForTimeout(500);
    const before = await state(p), L = await lane(p), y = L.top + L.y;
    ok('each seam has two grips (' + path + ')', L.grips.length === 4 && L.grips.filter(g => g.side === 'L').length === 2 && L.grips.filter(g => g.side === 'R').length === 2, JSON.stringify(L.grips));
    ok('the two grips of a touching seam sit on one division (' + path + ')', near(L.grips[0].x, L.grips[1].x, 1.5), L.grips[0].x + ' ' + L.grips[1].x);
    // left grip of the first seam, dragged left by half a second: the first part loses its last half second
    const g0 = L.grips.find(q => q.k === 0 && q.side === 'L'), pps = await p.evaluate(() => S.pxPerSec);
    await drag(p, L.left + g0.x - 3, y, L.left + g0.x - 3 - 0.5 * pps);
    let after = await state(p);
    ok('the left grip cuts the end of the earlier part (' + path + ')', near(before.parts[0][1] - after.parts[0][1], 0.5 * SR, 0.02 * SR) && after.parts[1][0] === before.parts[1][0], JSON.stringify(after.parts));
    const cut = (before.parts[0][1] - after.parts[0][1]) / SR;
    ok('the total shortens by the cut (' + path + ')', near(before.dur - after.dur, cut, 0.002), before.dur + ' → ' + after.dur);
    ok('turns after the seam move with the music, the one before stays (' + path + ')', near(after.turns[0], 1.0, 1e-6) && near(after.turns[1], 3.0 - cut, 0.002) && near(after.turns[2], 5.0 - cut, 0.002), JSON.stringify(after.turns) + ' cut ' + cut);
    ok('the end trim and the playhead move with it (' + path + ')', near(after.vEndSet, 5.5 - cut, 0.002) && near(after.time, 4 - cut, 0.002), after.vEndSet + ' ' + after.time);
    const e = after.edits; const a1 = 2 - cut;
    ok('a Spectra edit inside the cut is shortened or removed, one after it shifts (' + path + ')', e.length === 2 && near(e[0][0], 1.4, 1e-6) && near(e[0][1], Math.min(1.8, a1), 0.002) && near(e[1][0], 3.2 - cut, 0.002), JSON.stringify(e));
    ok('it is one History step (' + path + ')', after.hist === before.hist + 1, before.hist + ' → ' + after.hist);
    // no click: the samples across the seam are continuous (a 1kHz tone at 0.8 steps by at most 0.114 a sample)
    const seamAt = Math.round(after.parts[0][1]), s1 = await read(p, seamAt - 400, 800); let step = 0; for (let i = 1; i < s1.x.length; i++) step = Math.max(step, Math.abs(s1.x[i] - s1.x[i - 1]));
    ok('no click across the seam (' + path + ')', step < 0.2, 'largest step ' + step.toFixed(3));
    // a double-click on the grip puts that edge back at its file's own end; a grip already at its file's edge does nothing
    { const Lc = await lane(p), gl = Lc.grips.find(q => q.k === 0 && q.side === 'L'), gr = Lc.grips.find(q => q.k === 0 && q.side === 'R'), h0 = after.hist;
      await p.mouse.dblclick(Lc.left + gr.x + 3, Lc.top + Lc.y); await p.waitForTimeout(600); let st = await state(p);
      ok('a double-click on a grip already at its file\'s edge changes nothing (' + path + ')', JSON.stringify(st.parts) === JSON.stringify(after.parts) && st.hist === h0, JSON.stringify(st.parts) + ' ' + st.hist);
      await p.mouse.dblclick(Lc.left + gl.x - 3, Lc.top + Lc.y); await p.waitForTimeout(900); st = await state(p);
      ok('a double-click on the left grip puts the earlier part\'s end back, and the later part keeps its start (' + path + ')', JSON.stringify(st.parts) === JSON.stringify(before.parts) && near(st.dur, before.dur, 1e-6), JSON.stringify(st.parts));
      ok('the turns, the end trim, and the playhead move back with the music (' + path + ')', near(st.turns[1], 3.0, 0.002) && near(st.turns[2], 5.0, 0.002) && near(st.vEndSet, 5.5, 0.002) && near(st.time, 4, 0.002), JSON.stringify([st.turns, st.vEndSet, st.time]));
      ok('putting it back is one History step (' + path + ')', st.hist === h0 + 1, h0 + ' → ' + st.hist);
      await p.evaluate(() => undo()); await p.waitForTimeout(900); st = await state(p);
      ok('Undo brings the cut back (' + path + ')', JSON.stringify(st.parts) === JSON.stringify(after.parts), JSON.stringify(st.parts)); }
    await p.evaluate(() => undo()); await p.waitForTimeout(900);
    const undone = await state(p);
    ok('one Undo restores the parts, turns, edits, trim, and the length (' + path + ')', JSON.stringify(undone.parts) === JSON.stringify(before.parts) && JSON.stringify(undone.turns) === JSON.stringify(before.turns) && JSON.stringify(undone.edits) === JSON.stringify(before.edits) && undone.vEndSet === before.vEndSet && near(undone.dur, before.dur, 1e-6), JSON.stringify(undone));
    // outward: the right grip of the second seam dragged left adds silence before the later part; the left grip dragged right adds silence after the earlier part
    const L2 = await lane(p), g1 = L2.grips.find(q => q.k === 1 && q.side === 'L'), pps2 = await p.evaluate(() => S.pxPerSec);
    await drag(p, L2.left + g1.x - 3, L2.top + L2.y, L2.left + g1.x - 3 + 0.3 * pps2);
    after = await state(p);
    ok('dragging the left grip outward adds silence after the earlier part (' + path + ')', near(after.parts[1][1] - before.parts[1][1], 0.3 * SR, 0.02 * SR) && after.parts[1][1] > SR * 2, JSON.stringify(after.parts));
    const sil = after.parts[1][1] - SR * 2, gap0 = Math.round(4 * SR + 0.05 * SR), sg = await read(p, gap0, Math.round(sil * 0.8));
    ok('the added silence is exactly silent, and the sound before it fades (' + path + ')', sg.x.every(v => v === 0), 'max ' + Math.max.apply(null, sg.x.map(Math.abs)));
    const edge = await read(p, 4 * SR - 600, 600), tail = edge.x.slice(-40).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    ok('the edge beside the silence fades out (no click) (' + path + ')', tail < 0.15 && edge.x.reduce((m, v, i, a) => i ? Math.max(m, Math.abs(v - a[i - 1])) : m, 0) < 0.2, 'last 40 samples ' + tail.toFixed(3));
    const px = await p.evaluate(() => { const [a, z] = audPartSpan(S.audio.plan.items[1]), c = TL.sc.getContext('2d'), at = (cx, x, y) => [...cx.getImageData(Math.round(x * TL.dpr), Math.round(y * TL.dpr), 1, 1).data].join(','), y = TL.waveY + TL.waveH / 2, ref = document.createElement('canvas'); ref.width = TL.sc.width; ref.height = TL.sc.height; const r = ref.getContext('2d'); r.setTransform(TL.dpr, 0, 0, TL.dpr, 0, 0); r.fillStyle = TL.C.bg; r.fillRect(0, 0, TL.vw, TL.h); drawLane(r, TL.waveY, TL.waveH); return { gap: at(c, t2x(z + 0.1), y), lane: at(r, t2x(z + 0.1), y), blk: at(c, t2x(a + 0.5), TL.waveY + 10), n: audLive().length }; });
    ok('the silence is drawn as empty lane (' + path + ')', px.gap === px.lane && px.blk !== px.lane, JSON.stringify(px));
    await p.evaluate(() => undo()); await p.waitForTimeout(900);
    // the right grip: inward cuts the start of the later part (everything after closes up), outward adds silence before it
    const L3 = await lane(p), r0 = L3.grips.find(q => q.k === 0 && q.side === 'R'), pps3 = await p.evaluate(() => S.pxPerSec), b3 = await state(p);
    await drag(p, L3.left + r0.x + 3, L3.top + L3.y, L3.left + r0.x + 3 + 0.4 * pps3);
    after = await state(p); const cut2 = (b3.dur - after.dur);
    ok('the right grip cuts the start of the later part (' + path + ')', near(after.parts[1][0] - b3.parts[1][0], 0.4 * SR, 0.02 * SR) && after.parts[0][1] === b3.parts[0][1], JSON.stringify(after.parts));
    ok('after it the turns close up with their music (' + path + ')', near(cut2, 0.4, 0.02) && near(after.turns[0], 1.0, 1e-6) && near(after.turns[1], 3.0 - cut2, 0.002) && near(after.turns[2], 5.0 - cut2, 0.002), JSON.stringify(after.turns));
    await p.evaluate(() => undo()); await p.waitForTimeout(900);
    const L4 = await lane(p), r1 = L4.grips.find(q => q.k === 0 && q.side === 'R'), pps4 = await p.evaluate(() => S.pxPerSec);
    await drag(p, L4.left + r1.x + 3, L4.top + L4.y, L4.left + r1.x + 3 - 0.25 * pps4);
    after = await state(p); const L5 = await lane(p);
    ok('dragging the right grip outward adds silence before the later part (' + path + ')', near(after.parts[1][0], -0.25 * SR, 0.02 * SR) && after.dur > b3.dur + 0.2, JSON.stringify(after.parts) + ' ' + after.dur);
    ok('the two grips of that seam now stand apart, with the silence between (' + path + ')', L5.grips.find(q => q.k === 0 && q.side === 'R').x - L5.grips.find(q => q.k === 0 && q.side === 'L').x > 0.2 * pps4, JSON.stringify(L5.grips.slice(0, 2)));
    await p.evaluate(() => undo()); await p.waitForTimeout(700);
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
