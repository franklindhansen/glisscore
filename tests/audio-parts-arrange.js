// Reordering, removing, and adding parts on the timeline's audio lane: a part dragged along the lane takes its new place on the timeline's springs and spaces the page turns evenly again
// (a toast says so when they were placed by hand, and one Undo brings back the turns and the old order); the hover × removes one part and the parts after it close up with their turns;
// a file dropped onto the lane is added as the last part, and a drop anywhere else replaces the audio; the audio chip's "2 / 3" follows all of it.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-parts-arrange.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const SR = 44100, tone = (n, freq) => wavFile(n, { sr: SR, ch: 1, sec: 2, freq, amp: 0.5 });
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save());
  const b = await chromium.launch(); const errs = [];
  const open = async (disk, files) => {
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    await p.setInputFiles('#audioIn', files.map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 });
    await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); await p.waitForTimeout(800); return p;
  };
  const state = p => p.evaluate(() => ({ names: S.set.parts.map(q => q.n), turns: S.turns.slice(), edited: S.turnsEdited, dur: S.audio.duration, hist: S.history.length, live: audLive().length, toast: document.querySelector('#toast').textContent }));
  const chip = p => p.evaluate(() => { const el = document.querySelector('#chips .chip[data-k=audio]'); return { name: el.querySelector('.chip-name').textContent, meta: el.querySelector('.chip-meta').textContent }; });
  const at = (p, t) => p.evaluate(t => { S.time = t; updateTimeUI(true); setChips(); }, t);
  // the pitch of the sound at a time (zero crossings in a tenth of a second): tells which file is playing there
  const pitch = (p, t) => p.evaluate(async t => { const a = S.audio, from = Math.round(t * a.plan.sr), n = 4410; let x; if (a.disk) x = (await DISK.read(from, n)).chans[0]; else x = a.buffer.getChannelData(0).slice(from, from + n); let z = 0; for (let i = 1; i < n; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) z++; return z * 5; }, t);
  const geo = p => p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { left: r.left, top: r.top, y: TL.waveY + TL.waveH / 2, parts: audLive().map(({ it, j }) => { const [a, z] = audPartSpan(it); return { j, a, z, x0: t2x(a), x1: t2x(z) }; }) }; });
  const drag = async (p, x0, y, x1, steps = 12) => { await p.mouse.move(x0, y); await p.mouse.down(); for (let i = 1; i <= steps; i++) await p.mouse.move(x0 + (x1 - x0) * i / steps, y); await p.mouse.up(); };
  const hand = p => p.evaluate(() => { S.turnsEdited = true; S.turns = [1.0, 3.0, 5.0]; S.ph = [false, false, false]; S.time = 0.2; saveSettings(); TL.staticDirty = true; });
  const drop = (p, files, x, y) => p.evaluate(async ([files, x, y]) => {
    const dt = new DataTransfer(); for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { type: f.type }));
    const r = TL.canvas.getBoundingClientRect(), target = y == null ? TL.canvas : document.body, cy = y == null ? r.top + TL.waveY + TL.waveH / 2 : y, cx = x == null ? r.left + 200 : x;
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
  }, [files.map(f => ({ name: f.name, type: f.mimeType, b64: f.buffer.toString('base64') })), x, y]);
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory', A = tone('A.wav', 440), B = tone('B.wav', 880), C = tone('C.wav', 1320), D = tone('D.wav', 1760);
    const p = await open(disk, [A, B, C]);
    // ---- reorder
    await hand(p); await p.evaluate(() => { S.set.fx.spec.edits = [{ a: 0.5, b: 0.9, f0: 500, f1: 2000, gain: -12 }, { a: 1.8, b: 2.3, f0: 300, f1: 900, gain: -6 }, { a: 4.5, b: 4.8, f0: 1000, f1: 3000, gain: -18 }]; S.set.fx.spec.on = true; saveSettings(); });          // one inside A, one across the seam from A into B, one inside C
    const edits = p => p.evaluate(() => S.set.fx.spec.edits.map(e => [e.a, e.b, e.f0]).sort((x, y) => x[0] - y[0]));
    const before = await state(p), g = await geo(p), y = g.top + g.y;
    ok('three parts to start with, in natural order (' + path + ')', before.live === 3 && before.names.join() === 'A.wav,B.wav,C.wav', before.names.join());
    { const held = await p.evaluate(() => { const h = j => { const [a, b] = audPartSpan(S.audio.plan.items[j]); return { x: (t2x(a) + t2x(b)) / 2, y: TL.waveY + TL.waveH / 2 }; }, p0 = h(0), p2 = h(2), redo = S.redo.length;
        partDown(p0, 0); const d = TL.drag; for (let i = 1; i <= 8; i++) partMove(d, { x: p0.x + (p2.x + 40 - p0.x) * i / 8, y: p0.y });
        const own = !!S.audio.preview && srcTp(S.audio) === S.audio.peaks, order = S.set.parts.map(q => q.n).join(); tlCancelDrag(); window.__redo0 = redo;
        return { own, order }; }); await p.waitForTimeout(1000); Object.assign(held, await p.evaluate(() => ({ back: S.set.parts.map(q => q.n).join(), audio: S.audio.parts.map(q => q.n).join(), redo: S.redo.length - window.__redo0 })));
      ok('while a part is held, the lane draws the heights moved with the parts, not the old order\'s (' + path + ')', held.own && held.order === 'B.wav,C.wav,A.wav', JSON.stringify(held));
      ok('a drag that is called off puts the old order back and leaves nothing to Redo (' + path + ')', held.back === 'A.wav,B.wav,C.wav' && held.audio === 'A.wav,B.wav,C.wav' && held.redo === 0, JSON.stringify(held)); await p.waitForTimeout(600); }
    await drag(p, g.left + (g.parts[0].x0 + g.parts[0].x1) / 2, y, g.left + (g.parts[2].x0 + g.parts[2].x1) / 2 + 40);
    const early = await p.evaluate(() => Object.keys(TL.hs).filter(k => /^pm/.test(k)).map(k => TL.hs[k].x));
    await p.waitForTimeout(1400);
    let s = await state(p);
    ok('dragging a part along the lane moves it to its new place (' + path + ')', s.names.join() === 'B.wav,C.wav,A.wav', s.names.join());
    ok('the joined sound follows: B first, A last (' + path + ')', near(await pitch(p, 0.5), 880, 60) && near(await pitch(p, 5.5), 440, 40), (await pitch(p, 0.5)) + ' ' + (await pitch(p, 5.5)));
    ok('the page turns are spaced evenly again (' + path + ')', s.edited === false && near(s.turns[1] - s.turns[0], s.turns[2] - s.turns[1], 0.01) && !near(s.turns[0], 1, 0.05), JSON.stringify(s.turns));
    ok('a toast says the turns were spaced again, because they had been placed by hand (' + path + ')', /respaced/i.test(s.toast), s.toast);
    ok('it is one History step (' + path + ')', s.hist === before.hist + 1, before.hist + ' → ' + s.hist);
    ok('the parts moved on the shared spring, then came to rest (' + path + ')', early.length > 0 && await p.evaluate(() => Object.keys(TL.hs).filter(k => /^pm/.test(k)).every(k => Math.abs(TL.hs[k].x) < 0.01)), JSON.stringify(early));
    { const e = await edits(p), want = [[0, 0.3, 300], [2.5, 2.8, 1000], [4.5, 4.9, 500], [5.8, 6, 300]], is = e.length === want.length && e.every((x, i) => near(x[0], want[i][0], 0.003) && near(x[1], want[i][1], 0.003) && x[2] === want[i][2]);
      ok('the Spectra edits move with their parts, and the one across a seam is split at it (' + path + ')', is, JSON.stringify(e)); }
    ok('the recording, and so its export\'s file name, is named after its first part: B now (' + path + ')', await p.evaluate(() => audName()) === 'B.wav', await p.evaluate(() => audName()));
    await at(p, 0.5); let c = await chip(p);
    ok('the audio chip follows the reorder: "1 / 3" is B now (' + path + ')', c.name === 'B' && c.meta === '1 / 3', JSON.stringify(c));
    await p.evaluate(() => undo()); await p.waitForTimeout(1200); s = await state(p);
    ok('one Undo brings back the old order and the turns you placed (' + path + ')', s.names.join() === 'A.wav,B.wav,C.wav' && JSON.stringify(s.turns) === JSON.stringify([1, 3, 5]) && s.edited === true && s.hist === before.hist, JSON.stringify(s));
    { const back = await p.evaluate(() => { const sr = 1000, P = ps => ({ sr, items: ps.map(x => ({ p: x * sr, len: 2 * sr })) }), e0 = [{ a: 0.5, b: 0.9, f0: 500, f1: 2000, gain: -12 }, { a: 1.8, b: 2.3, f0: 300, f1: 900, gain: -6 }];
        const moved = orderEdits(e0, P([0, 2, 4]), P([0, 2, 4]), [1, 2, 0]), home = orderEdits(moved, P([0, 2, 4]), P([0, 2, 4]), [2, 0, 1]); return { moved: moved.length, home: JSON.stringify(home) === JSON.stringify(e0) }; });
      ok('a split edit is one edit again when its parts are put back side by side (' + path + ')', back.moved === 3 && back.home, JSON.stringify(back)); }
    ok('and the Spectra edits are back where they were (' + path + ')', JSON.stringify(await edits(p)) === JSON.stringify([[0.5, 0.9, 500], [1.8, 2.3, 300], [4.5, 4.8, 1000]]), JSON.stringify(await edits(p)));
    ok('and the sound is back in the old order (' + path + ')', near(await pitch(p, 0.5), 440, 40) && near(await pitch(p, 5.5), 1320, 80));
    // a short drag is a click, not a reorder; turns not placed by hand get no toast
    const g2 = await geo(p); await p.evaluate(() => { S.turnsEdited = false; autoSpace(false); document.querySelector('#toast').textContent = ''; }); const h0 = (await state(p)).hist;
    await drag(p, g2.left + (g2.parts[1].x0 + g2.parts[1].x1) / 2, g2.top + g2.y, g2.left + (g2.parts[1].x0 + g2.parts[1].x1) / 2 + 2, 3); await p.waitForTimeout(300);
    s = await state(p); ok('a click on a part changes nothing (' + path + ')', s.names.join() === 'A.wav,B.wav,C.wav' && s.hist === h0, s.names.join());
    await drag(p, g2.left + (g2.parts[0].x0 + g2.parts[0].x1) / 2, g2.top + g2.y, g2.left + (g2.parts[1].x0 + g2.parts[1].x1) / 2 + 30); await p.waitForTimeout(1200); s = await state(p);
    ok('turns not placed by hand are spaced again with no toast (' + path + ')', s.names.join() === 'B.wav,A.wav,C.wav' && !/respaced/i.test(s.toast), s.names.join() + ' ' + s.toast);
    await p.evaluate(() => undo()); await p.waitForTimeout(1000);
    // the end trim cut into the last part: moved away from the end, the part keeps its cut as its own trim, and the end trim goes back to the end
    { await p.evaluate(() => { S.vEndSet = 5.5; onTrimChanged(); TL.staticDirty = true; }); await p.waitForTimeout(300); const g6 = await geo(p), h6 = (await state(p)).hist, o0 = await p.evaluate(() => S.set.parts[2].o);
      await drag(p, g6.left + (g6.parts[2].x0 + g6.parts[2].x1) / 2, g6.top + g6.y, g6.left + g6.parts[0].x0 + 10); await p.waitForTimeout(1400);
      const r = await p.evaluate(() => ({ names: S.set.parts.map(q => q.n).join(), o: S.set.parts[0].o, ve: S.vEndSet, dur: S.audio.duration, hist: S.history.length }));
      ok('a part the end trim cut into keeps its cut when it moves away from the end (' + path + ')', r.names === 'C.wav,A.wav,B.wav' && near(o0 - r.o, 0.5 * SR, 2) && near(r.dur, 5.5, 0.02), JSON.stringify(r));
      ok('and the end trim goes back to the recording\'s end, in the same History step (' + path + ')', r.ve == null && r.hist === h6 + 1, JSON.stringify(r));
      ok('the sound at the end is B, uncut (' + path + ')', near(await pitch(p, 5.3), 880, 60), String(await pitch(p, 5.3)));
      await p.evaluate(() => undo()); await p.waitForTimeout(1200); const u = await p.evaluate(() => ({ names: S.set.parts.map(q => q.n).join(), o: S.set.parts[2].o, ve: S.vEndSet }));
      ok('one Undo brings back the order, the part\'s length, and the end trim (' + path + ')', u.names === 'A.wav,B.wav,C.wav' && u.o === o0 && near(u.ve, 5.5, 1e-6), JSON.stringify(u));
      await p.evaluate(() => { S.vEndSet = null; onTrimChanged(); }); }
    // ---- labels: the part's place and its file's name
    ok('each part is labeled with its place and its name, without the extension (' + path + ')', await p.evaluate(() => audLive().map(({ j }) => partLabel(TL.ctx, j, 0, 2000).text).join('|')) === '1. A|2. B|3. C', await p.evaluate(() => audLive().map(({ j }) => partLabel(TL.ctx, j, 0, 2000).text).join('|')));
    ok('a narrow part shortens the name, never the number (' + path + ')', await p.evaluate(() => /^2\. /.test(partLabel(TL.ctx, 1, 0, 30).text)));
    // ---- remove
    await hand(p); const b2 = await state(p), g3 = await geo(p);
    await p.mouse.move(g3.left + (g3.parts[1].x0 + g3.parts[1].x1) / 2, g3.top + g3.y); await p.waitForTimeout(300);
    const x = await p.evaluate(() => { const e = document.querySelector('#partX'), r = e.getBoundingClientRect(); return { hidden: e.hidden || !r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2, title: e.title, aria: e.getAttribute('aria-label'), cls: e.className }; });
    const lab = await p.evaluate(() => { const c = TL.ctx, [a, z] = audPartSpan(S.audio.plan.items[1]); c.save(); c.textBaseline = 'top'; const L = partLabel(c, 1, t2x(a), t2x(z)), m = c.measureText('0'); c.restore(); return { x1: L.x + L.w, y: TL.waveY + TL_PAD, d: m.actualBoundingBoxDescent, a: m.actualBoundingBoxAscent }; });
    const gapX = x.cx - 8 - (g3.left + lab.x1);
    ok('pointing at a part shows the eraser stroke\'s × just after its label (' + path + ')', !x.hidden && /erase-x/.test(x.cls) && gapX >= 1 && gapX <= 8, JSON.stringify(x) + ' gap ' + gapX);
    ok('the × is centered on the label\'s figures (' + path + ')', near(x.cy - g3.top, lab.y + (lab.d - lab.a) / 2, 1), (x.cy - g3.top) + ' vs ' + (lab.y + (lab.d - lab.a) / 2));
    ok('the × has a tooltip and a label naming the part (' + path + ')', !!x.title && /B/.test(x.aria || ''), x.title + ' | ' + x.aria);
    await p.mouse.move(x.cx, x.cy); await p.waitForTimeout(100); await p.mouse.down(); await p.mouse.up(); await p.waitForTimeout(1200); s = await state(p);
    ok('the × removes that one part (' + path + ')', s.names.join() === 'A.wav,C.wav' && s.live === 2 && near(b2.dur - s.dur, 2, 0.05), s.names.join() + ' ' + s.dur);
    ok('the parts after it close up with their turns (' + path + ')', near(s.turns[0], 1, 1e-6) && near(s.turns[2], 3, 0.05) && s.turns[1] >= 1 && s.turns[1] <= s.turns[2], JSON.stringify(s.turns));
    ok('removing is one History step (' + path + ')', s.hist === b2.hist + 1, b2.hist + ' → ' + s.hist);
    ok('the Audio Editor\'s changes now belong to the files that are left (' + path + ')', await p.evaluate(() => S.set.audioKey === setKeyOf(S.audio.srcs.filter(x => S.set.parts.some(q => q.k === x.k))) && !/B\.wav/.test(S.set.audioKey)), await p.evaluate(() => S.set.audioKey));
    await at(p, 0.5); c = await chip(p); const c1 = c; await at(p, 3); c = await chip(p);
    ok('the chip reads "1 / 2" and "2 / 2" (' + path + ')', c1.meta === '1 / 2' && c.meta === '2 / 2' && c.name === 'C', JSON.stringify([c1, c]));
    ok('the sound closed up too: C plays where B was (' + path + ')', near(await pitch(p, 2.5), 1320, 80), String(await pitch(p, 2.5)));
    await p.evaluate(() => undo()); await p.waitForTimeout(1200); s = await state(p);
    ok('one Undo puts the part and the turns back (' + path + ')', s.names.join() === 'A.wav,B.wav,C.wav' && JSON.stringify(s.turns) === JSON.stringify([1, 3, 5]), JSON.stringify(s));
    ok('and the settings belong to all three files again (' + path + ')', await p.evaluate(() => /B\.wav/.test(S.set.audioKey)));
    // down to one part: the chip shows the file's format again, and its last part has no ×
    for (let n = 0; n < 2; n++) { await p.evaluate(() => partRemove(audLive()[0].j)); await p.waitForTimeout(1100); }
    s = await state(p); await at(p, 0.2); c = await chip(p);
    ok('back to one part the chip shows its format again (' + path + ')', s.live === 1 && c.meta === 'WAV' && c.name === 'C', JSON.stringify([s.live, c]));
    const g4 = await geo(p); await p.mouse.move(g4.left + (g4.parts[0].x0 + g4.parts[0].x1) / 2, g4.top + g4.y); await p.waitForTimeout(300);
    ok('one part has no × (' + path + ')', await p.evaluate(() => { const e = document.querySelector('#partX'); return e.hidden || !e.getBoundingClientRect().width; }));
    await p.evaluate(() => { undo(); undo(); }); await p.waitForTimeout(1500);
    // ---- add
    await hand(p); const b3 = await state(p), g5 = await geo(p);
    await drop(p, [D]); await p.waitForFunction(() => S.set.parts.length === 4 && !document.body.classList.contains('busy'), null, { timeout: 20000 }); await p.waitForTimeout(1200); s = await state(p);
    ok('a file dropped onto the lane is added as the last part (' + path + ')', s.names.join() === 'A.wav,B.wav,C.wav,D.wav' && near(s.dur - b3.dur, 2, 0.1), s.names.join() + ' ' + s.dur);
    ok('the turns stay where they were, and adding is one History step (' + path + ')', JSON.stringify(s.turns) === JSON.stringify([1, 3, 5]) && s.hist === b3.hist + 1, JSON.stringify(s.turns) + ' ' + s.hist);
    ok('the sound at the end is the new file (' + path + ')', near(await pitch(p, 6.5), 1760, 100), String(await pitch(p, 6.5)));
    await at(p, 7); c = await chip(p); ok('the chip reads "4 / 4" (' + path + ')', c.meta === '4 / 4' && c.name === 'D', JSON.stringify(c));
    await drop(p, [D]); await p.waitForFunction(() => S.set.parts.length === 5, null, { timeout: 20000 }); await p.waitForTimeout(1000); s = await state(p);
    ok('the same file may be added twice (' + path + ')', s.names.join() === 'A.wav,B.wav,C.wav,D.wav,D.wav', s.names.join());
    await p.evaluate(() => undo()); await p.waitForTimeout(1000); await p.evaluate(() => undo()); await p.waitForTimeout(1200); s = await state(p);
    ok('Undo takes the added parts away again (' + path + ')', s.names.join() === 'A.wav,B.wav,C.wav', s.names.join());
    // a drop anywhere else replaces the audio
    await drop(p, [D], 50, 60); await p.click('#warnYes'); await p.waitForFunction(() => S.set.parts.length === 1 && S.set.parts[0].n === 'D.wav' && !document.body.classList.contains('busy'), null, { timeout: 20000 }); s = await state(p);
    ok('a drop elsewhere replaces the audio as before (' + path + ')', s.names.join() === 'D.wav' && s.live === 1, s.names.join());
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
