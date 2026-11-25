// The part edges win over the video's start and end markers inside the Audio Editor's waveform (as on the timeline's audio lane): part 1's start and the last part's end, and both edges of one file,
// show their handle and can be pulled out to add space or pushed in to cut, in the draft, while the video's markers sit at their defaults. A marker is still grabbed by its tab in the ruler.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-edges-outer.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const SR = 44100, pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) doc.addPage([612, 792]);
  const pdf = Buffer.from(await doc.save()), files = [1, 2, 3].map(i => wavFile('P' + i + '.wav', { sr: SR, ch: 1, sec: 2, freq: 800 + i * 100, amp: 0.7, seed: i }));
  const b = await chromium.launch(), errs = [];
  for (const disk of [0, 1]) for (const n of [3, 1]) {
    const path = (disk ? 'on the disk store' : 'in memory') + ', ' + (n === 1 ? 'one file' : 'three files');
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    await p.setInputFiles('#audioIn', (n === 1 ? [wavFile('P1.wav', { sr: SR, ch: 1, sec: 6, freq: 900, amp: 0.7, seed: 1 })] : files).map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 }); await p.waitForTimeout(800);
    await p.evaluate(() => document.querySelector('[data-audio]').click()); await p.waitForTimeout(1000);
    const box = await p.evaluate(() => { const r = document.getElementById('aeCanvas').getBoundingClientRect(); return { left: r.left, top: r.top, y: AE_RULER + 40, ruler: AE_RULER / 2 }; });
    const grips = () => p.evaluate(() => aeSeamGrips().map(g => ({ k: g.k, side: g.side, x: g.x })));
    const draft = () => p.evaluate(() => ({ i: S.audio.parts.map(q => q.i), o: S.audio.parts.map(q => q.o), vs: AE.d.vStart, ve: AE.d.vEndSet }));
    const g0 = await grips(), first = g0.find(g => g.k === 0 && g.side === 'S'), last = g0.find(g => g.k === n - 1 && g.side === 'E'), s0 = await draft();
    ok('the markers sit at their defaults (' + path + ')', s0.vs === 0 && s0.ve == null, JSON.stringify(s0));
    // pointing just inside the first start and the last end shows the edge handle, not the marker
    for (const [g, dx, name] of [[first, 4, 'start of the first part'], [last, -4, 'end of the last part']]) {
      await p.mouse.move(box.left + g.x + dx, box.top + box.y); await p.waitForTimeout(150);
      const h = await p.evaluate(() => ({ seam: AE.hoverSeam && AE.hoverSeam.k + AE.hoverSeam.side, mark: AE.hover }));
      ok('pointing inside the waveform at the ' + name + ' shows its edge handle (' + path + ')', h.seam === g.k + g.side && !h.mark, JSON.stringify(h));
    }
    // pulling the first start out and the last end out adds space
    { const gx = first.x + 4; await p.mouse.move(box.left + gx, box.top + box.y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + gx - 40 * i / 8, box.top + box.y); await p.mouse.up(); await p.waitForTimeout(1000);
      const s = await draft(); ok('pulling the first start out adds space before it, in the draft (' + path + ')', s.i[0] < -0.1 * SR, JSON.stringify(s)); await p.evaluate(() => aeUndo()); await p.waitForTimeout(1000); }
    { const gx = last.x - 4; await p.mouse.move(box.left + gx, box.top + box.y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + gx + 30 * i / 8, box.top + box.y); await p.mouse.up(); await p.waitForTimeout(1000);
      const s = await draft(), j = s.o.length - 1; ok('pulling the last end out adds space after it, in the draft (' + path + ')', s.o[j] > s0.o[j] + 0.05 * SR, JSON.stringify([s0.o, s.o])); await p.evaluate(() => aeUndo()); await p.waitForTimeout(1000); }
    // pushing them in cuts
    { const g = (await grips()).find(q => q.k === 0 && q.side === 'S'), gx = g.x + 4; await p.mouse.move(box.left + gx, box.top + box.y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + gx + 60 * i / 8, box.top + box.y); await p.mouse.up(); await p.waitForTimeout(1000);
      const s = await draft(); ok('pushing the first start in cuts the part, not the video start (' + path + ')', s.i[0] > s0.i[0] + 0.1 * SR && s.vs === 0, JSON.stringify(s)); await p.evaluate(() => aeUndo()); await p.waitForTimeout(1000); }
    // a marker is still grabbed by its tab in the ruler
    { const g = (await grips()).find(q => q.k === n - 1 && q.side === 'E'), gx = g.x - 4; await p.mouse.move(box.left + gx, box.top + box.ruler); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + gx - 60 * i / 8, box.top + box.ruler); await p.mouse.up(); await p.waitForTimeout(500);
      const s = await draft(); ok('the end marker still moves by its tab in the ruler (' + path + ')', s.ve != null && s.ve < 1e9 && s.o.join() === s0.o.join(), JSON.stringify(s)); await p.evaluate(() => aeUndo()); await p.waitForTimeout(800); }
    { const gx = first.x + 6; await p.mouse.move(box.left + gx, box.top + box.ruler); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + gx + 60 * i / 8, box.top + box.ruler); await p.mouse.up(); await p.waitForTimeout(500);
      const s = await draft(); ok('the start marker still moves by its tab in the ruler (' + path + ')', s.vs > 0 && s.i.join() === s0.i.join(), JSON.stringify(s)); }
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
