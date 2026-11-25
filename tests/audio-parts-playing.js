// Changing the parts while the music plays: a reorder, an edge drag, an Undo or Redo, and a removal keep the sound going (the playhead moves on after each change), and no page error is thrown,
// on the disk store and in memory. The Audio Editor's Undo of an edge change, while its preview plays, does the same. The rebuilt sound takes over from the same time.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-parts-playing.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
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
  const drag = async (p, x0, y, x1, steps = 12) => { await p.mouse.move(x0, y); await p.mouse.down(); for (let i = 1; i <= steps; i++) await p.mouse.move(x0 + (x1 - x0) * i / steps, y); await p.mouse.up(); };
  const names = p => p.evaluate(() => S.set.parts.map(q => q.n).join());
  // the playhead is moving: sampled a second apart, with the transport still playing
  const playing = async p => { const a = await p.evaluate(() => ({ t: Transport.now(), on: Transport.playing })); await p.waitForTimeout(1000); const b2 = await p.evaluate(() => ({ t: Transport.now(), on: Transport.playing })); return a.on && b2.on && b2.t - a.t > 0.5 ? 'moving ' + (b2.t - a.t).toFixed(2) : 'stuck ' + JSON.stringify([a, b2]); };
  for (const disk of [1, 0]) {
    const path = disk ? 'on the disk store' : 'in memory';
    const p = await open(disk);
    await p.evaluate(() => { S.time = 0.5; Transport.play(); }); await p.waitForTimeout(800);
    // a reorder while the music plays
    const before = errs.length, g = await geo(p), y = g.top + g.y;
    await drag(p, g.left + (g.parts[0].x0 + g.parts[0].x1) / 2, y, g.left + (g.parts[2].x0 + g.parts[2].x1) / 2 + 40); await p.waitForTimeout(400);
    const mv = await playing(p);
    ok('reordering a part while it plays: the new order, and the playhead keeps moving (' + path + ')', (await names(p)) === 'B.wav,C.wav,A.wav' && mv.startsWith('moving'), (await names(p)) + ' ' + mv);
    ok('and no page error was thrown by the reorder (' + path + ')', errs.length === before, errs.slice(before, before + 3).join(' | '));
    // an edge drag while it plays: the sound picks up again when the edge is let go
    const e0 = errs.length, gg = await geo(p), edge = gg.edges.find(q => q.k === 0 && q.side === 'E');
    await p.evaluate(() => { S.time = 0.5; Transport.play(); }); await p.waitForTimeout(800);
    await drag(p, gg.left + edge.x - 3, gg.top + gg.y, gg.left + edge.x - 63); await p.waitForTimeout(400);
    const ed = await playing(p), len = await p.evaluate(() => S.set.parts[0].o - S.set.parts[0].i);
    ok('dragging an edge while it plays: the playhead keeps moving after release (' + path + ')', ed.startsWith('moving') && len < 6 * SR, ed + ' len ' + len);
    ok('and no page error was thrown by the edge drag (' + path + ')', errs.length === e0, errs.slice(e0, e0 + 3).join(' | '));
    // Undo and Redo while it plays
    const u0 = errs.length; await p.evaluate(() => undo()); await p.waitForTimeout(300);
    const um = await playing(p);
    ok('Undo while it plays: the sound carries on (' + path + ')', um.startsWith('moving') && (await p.evaluate(() => S.audio.parts.length === S.set.parts.length)), um);
    await p.evaluate(() => redo()); await p.waitForTimeout(300);
    const rm = await playing(p);
    ok('Redo while it plays: the sound carries on (' + path + ')', rm.startsWith('moving') && errs.length === u0, rm + ' errors ' + (errs.length - u0));
    // a part removed while it plays
    const r0 = errs.length, n0 = await p.evaluate(() => S.set.parts.length);
    await p.evaluate(() => { S.time = 0.5; Transport.play(); }); await p.waitForTimeout(800);
    const gx = await geo(p); await p.mouse.move(gx.left + (gx.parts[1].x0 + gx.parts[1].x1) / 2, gx.top + gx.y); await p.waitForTimeout(300);
    const xb = await p.evaluate(() => { const r = document.getElementById('partX').getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; });
    await p.mouse.move(xb.cx, xb.cy); await p.waitForTimeout(100); await p.mouse.down(); await p.mouse.up(); await p.waitForTimeout(400);
    const rmv = await playing(p), n1 = await p.evaluate(() => S.set.parts.length);
    ok('removing a part while it plays keeps playing (' + path + ')', n1 === n0 - 1 && rmv.startsWith("moving") && errs.length === r0, n0 + " → " + n1 + ", " + rmv + ', errors ' + (errs.length - r0));
    await p.evaluate(() => Transport.pause()); await p.close();
  }
  // the Audio Editor: an edge change undone while its preview plays
  for (const disk of [1, 0]) {
    const path = disk ? 'on the disk store' : 'in memory';
    const p = await open(disk); const e0 = errs.length;
    await p.evaluate(() => document.querySelector('[data-audio]').click()); await p.waitForTimeout(1000);
    const box = await p.evaluate(() => { const r = document.getElementById('aeCanvas').getBoundingClientRect(); return { left: r.left, top: r.top, y: AE_RULER + 40 }; });
    const grips = await p.evaluate(() => aeSeamGrips().map(g => ({ k: g.k, side: g.side, x: g.x })));
    const g = grips.find(q => q.k === 0 && q.side === 'E'), pxPerSec = await p.evaluate(() => (aeX(1) - aeX(0)));
    await p.mouse.move(box.left + g.x - 3, box.top + box.y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + g.x - 3 - 0.6 * pxPerSec * i / 8, box.top + box.y); await p.mouse.up(); await p.waitForTimeout(900);
    await p.evaluate(() => aePlay()); await p.waitForTimeout(900);
    const was = await p.evaluate(() => ({ playing: AE.playing, wait: !!AE.wantPlay, starting: !!AE.starting, pos: aeNow() }));
    await p.evaluate(() => aeUndo()); await p.waitForTimeout(300);
    const pos0 = await p.evaluate(() => aeNow()); await p.waitForTimeout(1000); const pos1 = await p.evaluate(() => aeNow());
    ok('Audio Editor: undoing an edge change while it plays keeps the preview playing (' + path + ')', await p.evaluate(() => AE.playing) && pos1 - pos0 > 0.5, JSON.stringify(was) + ' ' + pos0 + ' → ' + pos1);
    ok('Audio Editor: and no page error was thrown (' + path + ')', errs.length === e0, errs.slice(e0, e0 + 3).join(' | '));
    await p.close();
  }
  ok('no page errors in the whole check', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
