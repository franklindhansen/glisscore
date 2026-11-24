// A part's edges: each part's start and end are handles at the outer edges of its block on the timeline's audio lane. Pushing one in cuts sound; pulling it out restores sound and, past its recording's own edge, adds space (no limit).
// An end edge moves live; a start edge marks its change while held and lands on release, with the view moving so the music after it stays still. The edge sticks at full length, a double-click resets it, one Undo restores everything it moved,
// and the video's start and end follow the rule (a start at or before the space stays put; a start on the music moves with it; one inside a cut goes to the cut's close; a lead-in stays; a default end follows the audio's end).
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
    await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); await p.waitForTimeout(800);
    await p.evaluate(() => { window.__tags = []; const o = window.tlTag; window.tlTag = (c, x, y, txt, vw) => { window.__tags.push(txt); return o(c, x, y, txt, vw); }; });
    return p;
  };
  const read = (p, from, n) => p.evaluate(async ([from, n]) => { const a = S.audio, tot = a.disk ? DISK.meta.frames : a.buffer.length; n = Math.min(n, tot - from); let ch; if (a.disk) ch = (await DISK.read(from, n)).chans; else ch = [a.buffer.getChannelData(0).slice(from, from + n)]; return { total: tot, x: Array.from(ch[0]) }; }, [from, n]);
  const state = p => p.evaluate(() => ({ turns: S.turns.slice(), parts: S.set.parts.map(q => [q.i, q.o]), vEndSet: S.vEndSet, vStart: S.vStart, time: S.time, edits: S.set.fx.spec.edits.map(e => [e.a, e.b]), dur: S.audio.duration, hist: S.history.length, vEnd: vEnd() }));
  const lane = p => p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { left: r.left, top: r.top, y: TL.waveY + TL.waveH / 2, edges: tlEdges().map(g => ({ k: g.k, side: g.side, x: g.x })), pps: S.pxPerSec }; });
  const edge = (L, k, side) => L.edges.find(g => g.k === k && g.side === side);
  const drag = async (p, x0, y, x1, hold) => { await p.mouse.move(x0, y); await p.mouse.down(); const st = 8; for (let i = 1; i <= st; i++) await p.mouse.move(x0 + (x1 - x0) * i / st, y); if (hold) return; await p.mouse.up(); await p.waitForTimeout(600); };
  const setup = p => p.evaluate(() => { S.turnsEdited = true; S.turns = [1.0, 3.0, 5.0]; S.ph = [false, false, false]; S.vEndSet = 5.5; S.set.fx.spec.edits = [{ a: 1.4, b: 1.8, f0: 500, f1: 2000, gain: -12 }, { a: 1.6, b: 1.9, f0: 500, f1: 2000, gain: -12 }, { a: 3.2, b: 3.6, f0: 500, f1: 2000, gain: -12 }]; S.set.fx.spec.on = true; S.time = 4; saveSettings(); TL.staticDirty = true; }).then(() => p.waitForTimeout(500));
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory', files = [tone('A.wav', 1), tone('B.wav', 2), tone('C.wav', 3)];
    const p = await open(disk, files); await setup(p);
    const before = await state(p), L = await lane(p), y = L.top + L.y;
    ok('each part has two edges, one handle per side (' + path + ')', L.edges.length === 6 && L.edges.filter(g => g.side === 'S').length === 3 && L.edges.filter(g => g.side === 'E').length === 3, JSON.stringify(L.edges));
    ok('touching parts share a line, with an edge on each side of it (' + path + ')', near(edge(L, 0, 'E').x, edge(L, 1, 'S').x, 1.5));
    // the end edge of part 0 pushed in by half a second: cuts, live
    const e0 = edge(L, 0, 'E');
    await drag(p, L.left + e0.x - 3, y, L.left + e0.x - 3 - 0.5 * L.pps);
    let after = await state(p); const cut = (before.parts[0][1] - after.parts[0][1]) / SR;
    ok('pushing an end edge in cuts the earlier part (' + path + ')', near(cut, 0.5, 0.03) && after.parts[1][0] === before.parts[1][0], JSON.stringify(after.parts));
    ok('the total shortens by the cut (' + path + ')', near(before.dur - after.dur, cut, 0.002), before.dur + ' → ' + after.dur);
    ok('turns after the edge move with the music, the one before stays (' + path + ')', near(after.turns[0], 1.0, 1e-6) && near(after.turns[1], 3.0 - cut, 0.002) && near(after.turns[2], 5.0 - cut, 0.002), JSON.stringify(after.turns));
    ok('the end trim and the playhead move with it (' + path + ')', near(after.vEndSet, 5.5 - cut, 0.002) && near(after.time, 4 - cut, 0.002), after.vEndSet + ' ' + after.time);
    ok('a Spectra edit inside the cut is shortened, one after it shifts (' + path + ')', after.edits.length === 2 && near(after.edits[0][0], 1.4, 1e-6) && near(after.edits[0][1], Math.min(1.8, 2 - cut), 0.002) && near(after.edits[1][0], 3.2 - cut, 0.002), JSON.stringify(after.edits));
    ok('it is one History step (' + path + ')', after.hist === before.hist + 1, before.hist + ' → ' + after.hist);
    { const at = Math.round(after.parts[0][1]), s1 = await read(p, at - 400, 800); let step = 0; for (let i = 1; i < s1.x.length; i++) step = Math.max(step, Math.abs(s1.x[i] - s1.x[i - 1]));
      ok('no click across the edge (' + path + ')', step < 0.2, 'largest step ' + step.toFixed(3)); }
    ok('the tag read "0.5s" while dragging, and the handle shows only where pointed (' + path + ')', (await p.evaluate(() => window.__tags)).includes('0.5s'), JSON.stringify(await p.evaluate(() => window.__tags.slice(-4))));
    // a double-click puts it back at full length; at full length it does nothing
    { const L1 = await lane(p), g = edge(L1, 0, 'E'), h0 = after.hist; await p.mouse.dblclick(L1.left + g.x - 3, y); await p.waitForTimeout(900); const st = await state(p);
      ok('a double-click resets the edge to full length, with the turns, trim, and playhead moving back (' + path + ')', JSON.stringify(st.parts) === JSON.stringify(before.parts) && near(st.turns[1], 3.0, 0.002) && near(st.vEndSet, 5.5, 0.002) && near(st.time, 4, 0.002) && st.hist === h0 + 1, JSON.stringify([st.parts, st.turns, st.hist]));
      const L2 = await lane(p), g2 = edge(L2, 0, 'E'); await p.mouse.dblclick(L2.left + g2.x - 3, y); await p.waitForTimeout(600); const st2 = await state(p);
      ok('a double-click at full length changes nothing (' + path + ')', st2.hist === st.hist && JSON.stringify(st2.parts) === JSON.stringify(st.parts));
      await p.evaluate(() => undo()); await p.waitForTimeout(900); const st3 = await state(p);
      ok('Undo brings the cut back (' + path + ')', JSON.stringify(st3.parts) === JSON.stringify(after.parts)); }
    await p.evaluate(() => undo()); await p.waitForTimeout(900);
    { const u = await state(p); ok('one Undo restores the parts, turns, edits, trim, and the length (' + path + ')', JSON.stringify(u.parts) === JSON.stringify(before.parts) && JSON.stringify(u.turns) === JSON.stringify(before.turns) && JSON.stringify(u.edits) === JSON.stringify(before.edits) && u.vEndSet === before.vEndSet && near(u.dur, before.dur, 1e-6), JSON.stringify(u)); }
    // the end edge pulled past its recording's end adds space after the part; the handle stays at the block's new end
    { await p.evaluate(() => { setZoom(120); TL.scroller.scrollLeft = 0; }); await p.waitForTimeout(200); const L1 = await lane(p), g = edge(L1, 1, 'E');
      await drag(p, L1.left + g.x - 3, y, L1.left + g.x - 3 + 0.3 * L1.pps); const st = await state(p), L2 = await lane(p), g2 = edge(L2, 1, 'E');
      ok('pulling an end edge past its recording adds space after the part (' + path + ')', near(st.parts[1][1] - before.parts[1][1], 0.3 * SR, 0.03 * SR) && st.parts[1][1] > 2 * SR && near(st.dur, before.dur + 0.3, 0.03), JSON.stringify(st.parts) + ' ' + st.dur);
      ok('the handle stays at the block\'s new end, where it was let go (' + path + ')', near(g2.x, g.x + 0.3 * L1.pps, 0.03 * L1.pps), g.x + ' → ' + g2.x);
      const sil = st.parts[1][1] - 2 * SR, sg = await read(p, 4 * SR + Math.round(0.05 * SR), Math.round(sil * 0.8));
      ok('the added space is exactly silent, and the sound before it fades (' + path + ')', sg.x.length > 100 && sg.x.every(v => v === 0), 'max ' + Math.max.apply(null, sg.x.map(Math.abs)));
      { const ed = await read(p, 4 * SR - 600, 600); ok('the edge beside the space fades out, no click (' + path + ')', ed.x.slice(-40).reduce((m, v) => Math.max(m, Math.abs(v)), 0) < 0.15 && ed.x.reduce((m, v, i, a) => i ? Math.max(m, Math.abs(v - a[i - 1])) : m, 0) < 0.2); }
      const px = await p.evaluate(() => { const it = S.audio.plan.items[1], [a, z] = audPartSpan(it), [ba, bz] = audPartBlock(it), c = TL.sc.getContext('2d'), at = (x, yy) => [...c.getImageData(Math.round(x * TL.dpr), Math.round(yy * TL.dpr), 1, 1).data].join(','); return { space: at(t2x(z + 0.04), TL.waveY + 6), music: at(t2x(a + 0.5), TL.waveY + 6), lane: TL.C.bg, tail: bz > z }; });
      ok('space is drawn unlike sound, inside the part\'s block (' + path + ')', px.tail && px.space !== px.music, JSON.stringify(px));
      // push it back in: it shrinks, sticks at full length, then cuts
      const L3 = await lane(p), g3 = edge(L3, 1, 'E'), pps = L3.pps;
      await drag(p, L3.left + g3.x - 3, y, L3.left + g3.x - 3 - 0.2 * pps); const s2 = await state(p);
      ok('pushing the same handle in shrinks the space (' + path + ')', near(s2.parts[1][1] - 2 * SR, 0.1 * SR, 0.04 * SR), JSON.stringify(s2.parts));
      const L4 = await lane(p), g4 = edge(L4, 1, 'E'); await drag(p, L4.left + g4.x - 3, y, L4.left + g4.x - 3 - 0.1 * pps - 3); const s3 = await state(p);
      ok('it sticks at full length (' + path + ')', s3.parts[1][1] === 2 * SR && s3.parts[1][0] === 0, JSON.stringify(s3.parts));
      const L5 = await lane(p), g5 = edge(L5, 1, 'E'); await drag(p, L5.left + g5.x - 3, y, L5.left + g5.x - 3 - 0.5 * pps); const s4 = await state(p);
      ok('past full length it cuts (' + path + ')', near(2 * SR - s4.parts[1][1], 0.5 * SR, 0.04 * SR), JSON.stringify(s4.parts)); }
    await p.evaluate(() => { while (S.history.length > 0 && JSON.stringify(S.set.parts.map(q => [q.i, q.o])) !== JSON.stringify([[0, 88200], [0, 88200], [0, 88200]])) undo(); }); await p.waitForTimeout(900);
    // the start edge: marks while held, lands on release; the space opens before the part and the music after it stays still on screen
    { await p.evaluate(() => { setZoom(300); const x = t2x(2) - 500; TL.scroller.scrollLeft = Math.max(0, TL.scroller.scrollLeft + x); TL.staticDirty = true; }); await p.waitForTimeout(300);
      const L1 = await lane(p), g = edge(L1, 1, 'S'), m0 = await p.evaluate(() => t2x(S.audio.plan.items[2].p / S.audio.plan.sr)), st0 = await state(p), d = 0.25 * L1.pps;
      await drag(p, L1.left + g.x + 3, y, L1.left + g.x + 3 - d, true); const held = await state(p), mark = await p.evaluate(() => ({ drag: TL.drag && TL.drag.kind, mark: TL.drag && TL.drag.mark }));
      ok('a start edge only marks its change while held (' + path + ')', mark.drag === 'seam' && JSON.stringify(held.parts) === JSON.stringify(st0.parts) && mark.mark < 0, JSON.stringify([mark, held.parts]));
      await p.mouse.up(); await p.waitForTimeout(900); const st = await state(p), L2 = await lane(p), g2 = edge(L2, 1, 'S'), m1 = await p.evaluate(() => t2x(S.audio.plan.items[2].p / S.audio.plan.sr));
      ok('pulling a start edge past its recording adds space before the part (' + path + ')', near(st.parts[1][0], -0.25 * SR, 0.03 * SR) && near(st.dur, st0.dur + 0.25, 0.03), JSON.stringify(st.parts));
      ok('the handle stays under the pointer, and the music after it stays still on screen (' + path + ')', near(L2.left + g2.x, L1.left + g.x + 3 - d, 4) && near(m0, m1, 2), (L2.left + g2.x) + ' vs ' + (L1.left + g.x + 3 - d) + ', music ' + m0 + ' → ' + m1);
      ok('the turns after the edge move with the music (' + path + ')', near(st.turns[1], st0.turns[1] + 0.25, 0.03) && near(st.turns[0], st0.turns[0], 1e-6), JSON.stringify(st.turns));
      await p.evaluate(() => undo()); await p.waitForTimeout(900); }
    // the video's start and end
    const vs = async (start, dragFrom, dxSec) => {                    // set the start, drag part 0's start edge, read the result, undo
      await p.evaluate(v => { S.vStart = v; S.time = Math.max(S.time, v); onTrimChanged(); setZoom(120); TL.scroller.scrollLeft = 0; }, start); await p.waitForTimeout(300);
      const L1 = await lane(p), g = edge(L1, 0, 'S'); await drag(p, L1.left + g.x + 3, y, L1.left + g.x + 3 + dxSec * L1.pps); const st = await state(p); await p.evaluate(() => undo()); await p.waitForTimeout(700); return st;
    };
    { await p.evaluate(() => { zoomFit(); S.vEndSet = null; S.turns = [1.0, 3.0, 5.0]; S.vStart = 0; onTrimChanged(); }); await p.waitForTimeout(300);
      let st = await vs(0, 0, -0.15); ok('space before part 1 keeps a start at 0 where it is (' + path + ')', st.vStart === 0 && st.parts[0][0] < 0 && st.turns[0] > 1.05, JSON.stringify([st.vStart, st.parts[0], st.turns]));
      st = await vs(0.5, 0, -0.15); ok('a start on the music moves with it (' + path + ')', near(st.vStart, 0.5 + (-st.parts[0][0] / SR), 0.01) && st.vStart > 0.6, JSON.stringify([st.vStart, st.parts[0]]));
      st = await vs(-0.3, 0, -0.15); ok('a lead-in stays and adds up with the space (' + path + ')', near(st.vStart, -0.3, 1e-6) && st.parts[0][0] < 0, JSON.stringify([st.vStart, st.parts[0]]));
      st = await vs(0.2, 0, 0.5); ok('a start inside a cut goes to the cut\'s close (' + path + ')', near(st.vStart, 0, 0.01) && st.parts[0][0] > 0.4 * SR, JSON.stringify([st.vStart, st.parts[0]]));
      await p.evaluate(() => { S.vStart = 0; S.vEndSet = null; onTrimChanged(); setZoom(120); TL.scroller.scrollLeft = 0; }); await p.waitForTimeout(300);
      const L1 = await lane(p), g = edge(L1, 2, 'E'), st0 = await state(p); await drag(p, L1.left + g.x - 3, y, L1.left + g.x - 3 + 0.2 * L1.pps); const e1 = await state(p);
      ok('a default end follows space after the last part (' + path + ')', near(e1.vEnd, st0.vEnd + 0.2, 0.03) && e1.vEndSet === null, JSON.stringify([st0.vEnd, e1.vEnd, e1.vEndSet]));
      await p.evaluate(() => undo()); await p.waitForTimeout(700); }
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
