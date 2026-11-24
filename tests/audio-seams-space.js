// Edges on one audio file, space that survives a reload, the tag an edge shows while pointed at, and holding an edge past the view.
// 1) One file: its two edges cut and add space the same way; a double-click resets each; the start edge outranks the video's start marker beside it on the audio lane.
// 2) Space comes back after a reload (memory and the disk store).
// 3) Pointing at an edge shows its length ("0.4s") and nothing at full length.
// 4) Holding an edge past the view scrolls along and keeps adding space; a grab that began inside the edge zone scrolls only once the pointer passes where it grabbed (the video's start marker too).
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-seams-space.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const SR = 44100, tone = (n, seed, sec = 2) => wavFile(n, { sr: SR, ch: 1, sec, freq: 1000, amp: 0.8, seed });
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save()), b = await chromium.launch(), errs = [];
  const open = async (disk, files) => {
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4); await p.setInputFiles('#audioIn', files.map(pay));
    await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 }); await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); await p.waitForTimeout(600);
    await p.evaluate(() => { window.__tags = []; const o = window.tlTag; window.tlTag = (c, x, y, txt, vw) => { window.__tags.push(txt); return o(c, x, y, txt, vw); }; }); return p;
  };
  const parts = p => p.evaluate(() => S.set.parts.map(q => [q.i, q.o]));
  const lane = p => p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { left: r.left, top: r.top, y: TL.waveY + TL.waveH / 2, edges: tlEdges().map(g => ({ k: g.k, side: g.side, x: g.x })), pps: S.pxPerSec, frames: S.audio.frames || S.audio.buffer.length, vw: TL.vw, scroll: TL.scroller.scrollLeft, dur: S.audio.duration }; });
  const edge = (L, k, side) => L.edges.find(g => g.k === k && g.side === side);
  const drag = async (p, x0, y, x1) => { await p.mouse.move(x0, y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(x0 + (x1 - x0) * i / 8, y); await p.mouse.up(); await p.waitForTimeout(700); };
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory', p = await open(disk, [tone('One.wav', 1)]);
    await p.evaluate(() => { setZoom(140); TL.scroller.scrollLeft = 0; }); await p.waitForTimeout(300);
    let L = await lane(p), y = L.top + L.y;
    ok('one file has a start and an end edge (' + path + ')', L.edges.length === 2 && edge(L, 0, 'S') && edge(L, 0, 'E'), JSON.stringify(L.edges));
    await drag(p, L.left + edge(L, 0, 'E').x - 3, y, L.left + edge(L, 0, 'E').x - 3 + 0.4 * L.pps); let q = await parts(p);
    ok('its end edge pulled out adds space after it (' + path + ')', near(q[0][1] - L.frames, 0.4 * SR, 0.03 * SR), JSON.stringify(q) + ' ' + L.frames);
    L = await lane(p); await drag(p, L.left + edge(L, 0, 'S').x + 3, y, L.left + edge(L, 0, 'S').x + 3 - 0.2 * L.pps); q = await parts(p); L = await lane(p);
    ok('its start edge pulled out adds space before it, beside the video\'s start marker (' + path + ')', near(q[0][0], -0.2 * SR, 0.03 * SR) && near(L.dur, 2.6, 0.04), JSON.stringify(q) + ' ' + L.dur);
    const px = await p.evaluate(() => { const c = TL.sc.getContext('2d'), at = (x, yy) => [...c.getImageData(Math.round(x * TL.dpr), Math.round(yy * TL.dpr), 1, 1).data].join(','), y0 = TL.waveY + 4; return { space: at(t2x(0.1), y0), end: at(t2x(S.audio.duration - 0.1), y0), music: at(t2x(1.0), y0), lane: TL.C.bg }; });
    ok('space is drawn unlike the sound (' + path + ')', px.space === px.end && px.space !== px.music, JSON.stringify(px));
    // pointing: the length, and nothing at full length
    await p.evaluate(() => { window.__tags = []; }); L = await lane(p); await p.mouse.move(L.left + edge(L, 0, 'E').x - 3, y); await p.waitForTimeout(400);
    const tags = await p.evaluate(() => window.__tags.slice()); ok('pointing at an edge with space reads its length (' + path + ')', tags.length > 0 && tags[tags.length - 1] === '0.4s', JSON.stringify(tags));
    await p.mouse.dblclick(L.left + edge(L, 0, 'E').x - 3, y); await p.waitForTimeout(700); L = await lane(p); await p.mouse.dblclick(L.left + edge(L, 0, 'S').x + 3, y); await p.waitForTimeout(700); q = await parts(p);
    ok('a double-click on each edge puts it back at full length (' + path + ')', q[0][0] === 0 && q[0][1] === 2 * SR, JSON.stringify(q));
    await p.evaluate(() => { window.__tags = []; }); L = await lane(p); await p.mouse.move(L.left + edge(L, 0, 'E').x - 3, y); await p.waitForTimeout(400);
    ok('pointing at an edge at full length reads nothing (' + path + ')', (await p.evaluate(() => window.__tags.length)) === 0);
    await p.close();
  }
  // space after a reload
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory', fl = [tone('Aa.wav', 1), tone('Bb.wav', 2)], p = await open(disk, fl);
    await p.evaluate(async () => { const q = S.set.parts.map(x => ({ ...x })); q[0].i = -22050; q[1].o += 44100; await audioSwap(q); saveSettings(); }); await p.waitForTimeout(900);
    const was = await p.evaluate(() => ({ frames: S.audio.frames || S.audio.buffer.length, parts: S.set.parts.map(q => [q.i, q.o]) }));
    await p.reload(); await p.setInputFiles('#audioIn', fl.map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 }); await p.waitForTimeout(600);
    const re = await p.evaluate(() => ({ frames: S.audio.frames || S.audio.buffer.length, parts: S.set.parts.map(q => [q.i, q.o]) }));
    ok('parts with space come back after a reload (' + path + ')', JSON.stringify(re) === JSON.stringify(was) && re.parts[0][0] < 0 && re.parts[1][1] > 88200, JSON.stringify([was, re])); await p.close();
  }
  // holding an edge past the view, and a grab inside the edge zone
  {
    const p = await open(0, [tone('Aa.wav', 1, 4), tone('Bb.wav', 2, 4)]);
    await p.evaluate(() => { setZoom(260); TL.scroller.scrollLeft = 0; }); await p.waitForTimeout(300);
    let L = await lane(p), y = L.top + L.y, g = edge(L, 1, 'E'), start = await p.evaluate(() => TL.scroller.scrollLeft);
    await p.evaluate(() => { TL.scroller.scrollLeft = Math.max(0, t2x(8) + TL.scroller.scrollLeft - (TL.vw - 40)); }); await p.waitForTimeout(200); L = await lane(p); g = edge(L, 1, 'E');
    const q0 = await parts(p), x0 = L.left + g.x - 3;
    await p.mouse.move(x0, y); await p.mouse.down(); await p.mouse.move(x0 + 1, y); await p.mouse.move(x0 + 2, y); await p.waitForTimeout(500);
    const still = await lane(p); ok('a grab near the side does not scroll until the pointer passes where it grabbed (edge)', near(still.scroll, L.scroll, 1), L.scroll + ' → ' + still.scroll);
    await p.mouse.move(L.left + L.vw - 4, y); await p.waitForTimeout(1500); const held = await lane(p), q1 = await parts(p);
    ok('holding an edge past the view scrolls along and keeps adding space', held.scroll > L.scroll + 100 && q1[1][1] > q0[1][1] + 0.5 * SR, L.scroll + ' → ' + held.scroll + ' ' + JSON.stringify([q0[1], q1[1]]));
    await p.mouse.up(); await p.waitForTimeout(700);
    // the video's start marker grabbed inside the edge zone
    await p.evaluate(() => { S.vStart = 1; onTrimChanged(); setZoom(260); TL.scroller.scrollLeft = Math.max(0, t2x(1) + TL.scroller.scrollLeft - 12); }); await p.waitForTimeout(300);
    const m = await p.evaluate(() => ({ sx: t2x(S.vStart), sc: TL.scroller.scrollLeft, top: TL.canvas.getBoundingClientRect().top, left: TL.canvas.getBoundingClientRect().left })); const ym = m.top + 20;
    await p.mouse.move(m.left + m.sx + 2, ym); await p.mouse.down(); await p.mouse.move(m.left + m.sx + 4, ym); await p.mouse.move(m.left + m.sx + 6, ym); await p.waitForTimeout(500);
    const sc1 = await p.evaluate(() => TL.scroller.scrollLeft); ok('a grab of the video start inside the edge zone does not scroll by itself', near(sc1, m.sc, 1), m.sc + ' → ' + sc1);
    await p.mouse.move(m.left + 1, ym); await p.waitForTimeout(500); const sc2 = await p.evaluate(() => TL.scroller.scrollLeft);
    ok('it scrolls once the pointer passes where it grabbed', sc2 < sc1 - 5, sc1 + ' → ' + sc2); await p.mouse.up(); await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
