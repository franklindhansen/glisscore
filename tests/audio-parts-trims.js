// A reorder never changes which music is in the video: a start trimmed into the first part, or an end trimmed into any part, becomes that part's own cut when the part moves away from its end;
// a lead-in stays; parts that lay wholly past the end trim stay past it (the end trim sits where they begin) unless one is moved before the end; the Spectra edits go with their music;
// one Undo brings back the order, both trims, and the edits.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-parts-trims.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const near = (a, b, tol) => a != null && Math.abs(a - b) <= tol;
const SR = 44100, tone = (n, freq) => wavFile(n, { sr: SR, ch: 1, sec: 2, freq, amp: 0.5 });
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save());
  const b = await chromium.launch(); const errs = [];
  const open = async (disk) => {
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    await p.setInputFiles('#audioIn', [tone('A.wav', 440), tone('B.wav', 880), tone('C.wav', 1320)].map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 });
    await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); await p.waitForTimeout(800); return p;
  };
  const pitch = (p, t) => p.evaluate(async t => { const a = S.audio, from = Math.round(t * a.plan.sr), n = 4410; let x; if (a.disk) x = (await DISK.read(from, n)).chans[0]; else x = a.buffer.getChannelData(0).slice(from, from + n); let z = 0; for (let i = 1; i < n; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) z++; return z * 5; }, t);
  const geo = p => p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { left: r.left, top: r.top, y: TL.waveY + TL.waveH / 2, parts: audLive().map(({ j }) => { const [a, z] = audPartSpan(S.audio.plan.items[j]); return { j, x0: t2x(a), x1: t2x(z) }; }) }; });
  const drag = async (p, x0, y, x1, steps = 12) => { await p.mouse.move(x0, y); await p.mouse.down(); for (let i = 1; i <= steps; i++) await p.mouse.move(x0 + (x1 - x0) * i / steps, y); await p.mouse.up(); };
  // set the trims and the Spectra edits as a person's earlier work would have left them
  const setup = (p, vs, ve, edits) => p.evaluate(([vs, ve, edits]) => { S.vStart = vs; S.vEndSet = ve; S.turnsEdited = false; S.turns = [1.0, 1.5, 2.0]; S.ph = [false, false, false]; S.set.fx.spec.edits = edits; S.set.fx.spec.on = edits.length > 0; onTrimChanged(); saveSettings(); TL.staticDirty = true; }, [vs, ve, edits]).then(() => p.waitForTimeout(1000));
  const st = p => p.evaluate(() => ({ names: S.set.parts.map(q => q.n).join(), i: S.set.parts.map(q => q.i), o: S.set.parts.map(q => q.o), vs: S.vStart, ve: S.vEndSet, dur: S.audio.duration, hist: S.history.length, edits: S.set.fx.spec.edits.map(e => [e.a, e.b, e.f0]).sort((x, y) => x[0] - y[0]), turns: S.turns.slice() }));
  // move part number `from` (0-based, by its place in the lane now) to the left end ('first') or the right end ('last')
  const move = async (p, from, to) => { const g = await geo(p), s = g.parts[from], t = to === 'first' ? g.parts[0].x0 + 10 : g.parts[g.parts.length - 1].x1 - 10; await drag(p, g.left + s.x0 + (s.x1 - s.x0) * 0.35, g.top + g.y, g.left + t); await p.waitForTimeout(1500); };
  const E = (a, b, f) => ({ a, b, f0: f, f1: f * 2, gain: -12 });
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory', p = await open(disk);
    // ---- start trimmed into the first part (A), A moved to the end
    await setup(p, 0.5, null, [E(0.2, 0.8, 500), E(1.0, 1.4, 700), E(3.0, 3.3, 900)]);
    let s0 = await st(p); await move(p, 0, 'last'); let s = await st(p);
    ok('a start trim inside the first part: when that part moves away, the cut becomes the part\'s own start cut (' + path + ')', s.names === 'B.wav,C.wav,A.wav' && near(s.i[2], 0.5 * SR, 3) && s.i[0] === 0 && s.i[1] === 0, JSON.stringify(s));
    ok('and the video start goes back to 0 (' + path + ')', s.vs === 0, String(s.vs));
    ok('the heard music is unchanged: B opens the audio, A ends it 0.5s shorter (' + path + ')', near(await pitch(p, 0.5), 880, 60) && near(await pitch(p, 5.2), 440, 40) && near(s.dur, 5.5, 0.02), JSON.stringify([s.dur, await pitch(p, 0.5), await pitch(p, 5.2)]));
    ok('the Spectra edits go with their music: the part of one in the cut is dropped, the others move with A (' + path + ')', s.edits.length === 3, JSON.stringify(s.edits));
    { const want = [[1.0, 1.3, 900], [4.0, 4.3, 500], [4.5, 4.9, 700]]; ok('the edits sit where their music is now (' + path + ')', s.edits.length === 3 && want.every((w, k) => near(s.edits[k][0], w[0], 0.02) && near(s.edits[k][1], w[1], 0.02) && s.edits[k][2] === w[2]), JSON.stringify(s.edits)); }
    ok('it is one History step (' + path + ')', s.hist === s0.hist + 1, s0.hist + ' → ' + s.hist);
    await p.evaluate(() => undo()); await p.waitForTimeout(1500); s = await st(p);
    ok('one Undo brings back the order, the start trim, and the edits (' + path + ')', s.names === s0.names && near(s.vs, 0.5, 1e-6) && JSON.stringify(s.i) === JSON.stringify(s0.i) && JSON.stringify(s.edits) === JSON.stringify(s0.edits), JSON.stringify(s));
    // ---- a start trim inside the first part, which stays first: nothing changes
    await move(p, 1, 'last'); s = await st(p);
    ok('a start trim stays when the first part stays first (' + path + ')', s.names === 'A.wav,C.wav,B.wav' && near(s.vs, 0.5, 1e-6) && s.i[0] === 0, JSON.stringify(s));
    await p.evaluate(() => undo()); await p.waitForTimeout(1500);
    // ---- a lead-in stays
    await setup(p, -1, null, []); await move(p, 0, 'last'); s = await st(p);
    ok('a lead-in (video start below 0) stays as it is (' + path + ')', s.names === 'B.wav,C.wav,A.wav' && near(s.vs, -1, 1e-6) && s.i[2] === 0, JSON.stringify(s));
    await p.evaluate(() => undo()); await p.waitForTimeout(1500);
    // ---- end trim inside the middle part (B, 2s to 4s) at 3.0s, with C wholly past it
    await setup(p, 0, 3.0, [E(2.2, 2.6, 500), E(3.2, 3.6, 700), E(4.5, 4.8, 900)]);
    s0 = await st(p); await move(p, 1, 'first'); s = await st(p);
    ok('an end trim inside a middle part: when it moves away from the end, the cut becomes its own end cut (' + path + ')', s.names === 'B.wav,A.wav,C.wav' && near(s.o[0], s0.o[1] - 1.0 * SR, 3) && s.o[1] === s0.o[0] && s.o[2] === s0.o[2], JSON.stringify(s));
    ok('the part wholly past the end trim stays past it, and the end trim sits where it begins (' + path + ')', near(s.ve, 5.0 - 2.0, 0.02) && near(s.dur, 5.0, 0.02), JSON.stringify([s.ve, s.dur]));
    ok('the sound at the end trim is the same: B, A, then nothing of C in the video (' + path + ')', near(await pitch(p, 0.5), 880, 60) && near(await pitch(p, 2.0), 440, 40) && near(await pitch(p, 3.5), 1320, 80), JSON.stringify([await pitch(p, 0.5), await pitch(p, 2.0), await pitch(p, 3.5)]));
    { const want = [[0.2, 0.6, 500], [3.5, 3.8, 900]]; ok('an edit in what was cut goes with the cut; the others move with their music (' + path + ')', s.edits.length === 2 && want.every((w, k) => near(s.edits[k][0], w[0], 0.02) && near(s.edits[k][1], w[1], 0.02) && s.edits[k][2] === w[2]), JSON.stringify(s.edits)); }
    ok('it is one History step (' + path + ')', s.hist === s0.hist + 1, s0.hist + ' → ' + s.hist);
    await p.evaluate(() => undo()); await p.waitForTimeout(1500); s = await st(p);
    ok('one Undo brings back the order, the end trim, and the edits (' + path + ')', s.names === s0.names && near(s.ve, 3.0, 1e-6) && JSON.stringify(s.o) === JSON.stringify(s0.o) && JSON.stringify(s.edits) === JSON.stringify(s0.edits), JSON.stringify(s));
    // ---- moving the part past the end trim before the end brings it into the video
    await p.evaluate(() => { setZoom((TL.vw - 60) / 6.2, 0); TL.scroller.scrollLeft = 0; }); await p.waitForTimeout(800);          // Fit shows only the video: zoom out to reach the part past the end trim
    await move(p, 2, 'first'); s = await st(p);
    ok('moving a part that lay past the end trim before the end brings it into the video (' + path + ')', s.names === 'C.wav,A.wav,B.wav' && near(s.ve, 5.0, 0.02) && s.o.join() === s0.o.join(), JSON.stringify(s));
    ok('and it is heard: C opens the audio inside the video (' + path + ')', near(await pitch(p, 0.5), 1320, 80) && near(await pitch(p, 4.2), 880, 60), JSON.stringify([await pitch(p, 0.5), await pitch(p, 4.2)]));
    await p.evaluate(() => undo()); await p.waitForTimeout(1500);
    // ---- the same end trim, the part it is in moved to the end: the part past the trim now lies before the end, so it is in the video, and the trim stays inside the moved part
    await setup(p, 0, 3.0, []); s0 = await st(p); await move(p, 1, 'last'); s = await st(p);
    ok('the part the end trim is in, moved to the end, keeps its trim, and the part that lay past the trim is now before the end and heard (' + path + ')', s.names === 'A.wav,C.wav,B.wav' && near(s.ve, 5.0, 0.02) && s.o.join() === s0.o.join(), JSON.stringify(s));
    ok('C plays inside the video now (' + path + ')', near(await pitch(p, 2.5), 1320, 80) && near(await pitch(p, 4.2), 880, 60), JSON.stringify([await pitch(p, 2.5), await pitch(p, 4.2)]));
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
