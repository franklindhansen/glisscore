// The part edges on the Audio Editor's waveform: the same edges, snap, space, and double-click, inside the editor's draft. A drag moves the draft's trim and Spectra edits with the music; Cancel puts the audio back; the editor's own Undo brings a drag back;
// Done applies it as one History step that shifts the turns, and one Undo in the video restores everything.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-seams-editor.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const SR = 44100, pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save()), files = [1, 2, 3].map(i => wavFile('P' + i + '.wav', { sr: SR, ch: 1, sec: 2, freq: 800 + i * 100, amp: 0.7, seed: i }));
  const b = await chromium.launch(); const errs = [];
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory';
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    await p.setInputFiles('#audioIn', files.map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 }); await p.waitForTimeout(800);
    await p.evaluate(() => { S.turnsEdited = true; S.turns = [1.0, 3.0, 5.0]; S.ph = [false, false, false]; S.vEndSet = 5.5; S.set.fx.spec.edits = [{ a: 3.2, b: 3.6, f0: 500, f1: 2000, gain: -12 }]; S.set.fx.spec.on = true; saveSettings(); });
    const st = () => p.evaluate(() => ({ turns: S.turns.slice(), saved: S.set.parts.map(q => q.o), audio: S.audio.parts.map(q => q.o), draft: AE.d ? aeSeamOf(AE.d).parts.map(q => q.o) : null, vEndSet: AE.d ? AE.d.vEndSet : S.vEndSet, edits: (AE.d ? AE.d.fx : S.set.fx).spec.edits.map(e => [e.a, e.b]), hist: S.history.length, grips: AE.d ? aeSeamGrips().map(g => ({ k: g.k, side: g.side, x: g.x })) : null }));
    await p.evaluate(() => document.querySelector('[data-audio]').click()); await p.waitForTimeout(1000);
    const s0 = await st(), box = await p.evaluate(() => { const r = document.getElementById('aeCanvas').getBoundingClientRect(); return { left: r.left, top: r.top, y: AE_RULER + 40 }; });
    const blk = await p.evaluate(() => {
      const px = (cv, dpr, x, y) => [...cv.getContext('2d').getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data].join(',');
      const it0 = S.audio.plan.items[0], it1 = S.audio.plan.items[1], [a0, b0] = audPartBlock(it0), [a1, b1] = audPartBlock(it1);
      return { tl: px(TL.sc, TL.dpr, t2x(b0) - 6, TL.waveY + 4), ae0: px(AE.baseW, AE.dpr, aeX(b0) - 6, AE_RULER + 4), ae1: px(AE.baseW, AE.dpr, aeX(a1) + 6, AE_RULER + 4), gap: px(AE.baseW, AE.dpr, aeX(b0), AE_RULER + 8) };
    });
    ok('each part is drawn as a block like the timeline, with a lane gap between them (' + path + ')', blk.ae0 === blk.tl && blk.ae1 === blk.tl && blk.gap !== blk.ae0, JSON.stringify(blk));
    ok('the waveform has a start and an end edge for each part (' + path + ')', s0.grips.length === 6 && s0.grips.filter(g => g.side === 'E').length === 3, JSON.stringify(s0.grips));
    const g = s0.grips.find(q => q.k === 0 && q.side === 'E'), pxPerSec = await p.evaluate(() => (aeX(1) - aeX(0))), dragAE = async (dx) => { await p.mouse.move(box.left + g.x - 3, box.top + box.y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + g.x - 3 + dx * i / 8, box.top + box.y); await p.mouse.up(); await p.waitForTimeout(900); };
    await p.evaluate(() => { AE.nsel = { a: 3.2, b: 3.6 }; AE.nsShow = AE.nsel; });
    await dragAE(-0.5 * pxPerSec);
    let s1 = await st(); const cut = (s0.draft[0] - s1.draft[0]) / SR;
    ok('pushing an end edge in cuts the part in the draft (' + path + ')', near(cut, 0.5, 0.03), 'cut ' + cut);
    ok('the draft’s end trim and Spectra edit move with the music (' + path + ')', near(s1.vEndSet, 5.5 - cut, 0.002) && near(s1.edits[0][0], 3.2 - cut, 0.002), JSON.stringify([s1.vEndSet, s1.edits]));
    const ns = await p.evaluate(() => AE.nsel && [AE.nsel.a, AE.nsel.b]);
    ok('the manual noise stretch moves with the music (' + path + ')', !!ns && near(ns[0], 3.2 - cut, 0.003) && near(ns[1], 3.6 - cut, 0.003), JSON.stringify(ns));
    ok('the saved parts and turns wait for Done (' + path + ')', JSON.stringify(s1.saved) === JSON.stringify(s0.saved) && JSON.stringify(s1.turns) === JSON.stringify(s0.turns), JSON.stringify([s1.saved, s1.turns]));
    ok('the audio itself follows the draft (' + path + ')', JSON.stringify(s1.audio) === JSON.stringify(s1.draft), JSON.stringify([s1.audio, s1.draft]));
    { const gc = s1.grips.find(q => q.k === 0 && q.side === 'E'); await p.mouse.dblclick(box.left + gc.x - 3, box.top + box.y); await p.waitForTimeout(1200); const sd = await st(), nd = await p.evaluate(() => AE.nsel && [AE.nsel.a, AE.nsel.b]);
      ok('a double-click on the edge puts the part\'s end back in the draft, with the trim, the Spectra edit, and the noise stretch (' + path + ')', JSON.stringify(sd.draft) === JSON.stringify(s0.draft) && near(sd.vEndSet, 5.5, 0.002) && near(sd.edits[0][0], 3.2, 0.002) && !!nd && near(nd[0], 3.2, 0.003), JSON.stringify([sd.draft, sd.vEndSet, sd.edits, nd]));
      ok('the audio follows the draft back (' + path + ')', JSON.stringify(sd.audio) === JSON.stringify(s0.draft), JSON.stringify(sd.audio));
      await p.evaluate(() => aeUndo()); await p.waitForTimeout(1200); const su = await st();
      ok('the editor\'s Undo brings the cut back (' + path + ')', JSON.stringify(su.draft) === JSON.stringify(s1.draft), JSON.stringify(su.draft)); }
    await p.evaluate(() => aeUndo()); await p.waitForTimeout(1200); let s2 = await st();
    ok('the editor’s Undo brings the part back, the audio too (' + path + ')', JSON.stringify(s2.draft) === JSON.stringify(s0.draft) && JSON.stringify(s2.audio) === JSON.stringify(s0.audio) && near(s2.vEndSet, 5.5, 1e-6), JSON.stringify(s2));
    { const sp = await st(), gs = sp.grips.find(q => q.k === 1 && q.side === 'E'), pps = pxPerSec;
      await p.mouse.move(box.left + gs.x - 3, box.top + box.y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + gs.x - 3 + 0.4 * pps * i / 8, box.top + box.y); await p.mouse.up(); await p.waitForTimeout(1100);
      const s5 = await st(), ex = await p.evaluate(() => ({ space: S.audio.plan.items[1].outT - S.audio.plan.items[1].fT, g: aeSeamGrips().find(q => q.k === 1 && q.side === 'E').x, bz: aeX(audPartBlock(S.audio.plan.items[1])[1]) }));
      ok('pulling an end edge past its recording adds space in the draft, and the handle stays at the block\'s end (' + path + ')', ex.space > 0.3 * SR && near(ex.g, ex.bz, 0.5), JSON.stringify(ex));
      const gst = s5.grips.find(q => q.k === 1 && q.side === 'S'), parts0 = await p.evaluate(() => S.audio.parts.map(q => q.i));
      await p.mouse.move(box.left + gst.x + 3, box.top + box.y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(box.left + gst.x + 3 - 0.3 * pps * i / 8, box.top + box.y);
      const held = await p.evaluate(() => ({ mark: AE.sdrag && AE.sdrag.mark, same: S.audio.parts[1].i })); await p.mouse.up(); await p.waitForTimeout(1100);
      const after = await p.evaluate(() => S.audio.parts.map(q => q.i));
      ok('a start edge only marks its change while held, then adds space before the part (' + path + ')', held.mark < 0 && held.same === parts0[1] && after[1] < -0.2 * SR, JSON.stringify([held, parts0, after]));
      await p.evaluate(() => aeUndo()); await p.waitForTimeout(900); await p.evaluate(() => aeUndo()); await p.waitForTimeout(1100); }
    await dragAE(-0.5 * pxPerSec);
    await p.evaluate(() => document.getElementById('aeCancel').click()); await p.waitForTimeout(1200); s2 = await st();
    ok('Cancel puts the audio and everything back (' + path + ')', JSON.stringify(s2.audio) === JSON.stringify(s0.audio) && JSON.stringify(s2.saved) === JSON.stringify(s0.saved) && s2.hist === s0.hist, JSON.stringify(s2));
    await p.evaluate(() => document.querySelector('[data-audio]').click()); await p.waitForTimeout(1000);
    await dragAE(-0.5 * pxPerSec); await p.evaluate(() => document.getElementById('aeDone').click()); await p.waitForTimeout(1200); s2 = await st();
    const cut2 = (s0.saved[0] - s2.saved[0]) / SR;
    ok('Done applies the seam: parts saved, turns after it moved, one History step (' + path + ')', near(cut2, 0.5, 0.03) && near(s2.turns[0], 1.0, 1e-6) && near(s2.turns[1], 3.0 - cut2, 0.003) && near(s2.turns[2], 5.0 - cut2, 0.003) && s2.hist === s0.hist + 1, JSON.stringify(s2));
    await p.evaluate(() => undo()); await p.waitForTimeout(1200); s2 = await st();
    ok('one Undo in the video restores the parts, the turns, and the audio (' + path + ')', JSON.stringify(s2.saved) === JSON.stringify(s0.saved) && JSON.stringify(s2.audio) === JSON.stringify(s0.audio) && JSON.stringify(s2.turns) === JSON.stringify(s0.turns) && near(s2.vEndSet, 5.5, 1e-6), JSON.stringify(s2));
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
