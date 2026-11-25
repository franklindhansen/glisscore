// Playback and ruler fixes found in review: a drag release while playing resumes with no audio; a reorder keeps a start trim on the music when the first part has space before it;
// an Undo while playing resumes where the Undo put the playhead; a failed rebuild does not replay the old sound; ruler labels never overlap at the lowest zoom.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/parts-review-fixes.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const near = (a, b, tol) => a != null && Math.abs(a - b) <= tol;
const SR = 44100, tone = (n, freq) => wavFile(n, { sr: SR, ch: 1, sec: 4, freq, amp: 0.5 });
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save());
  const b = await chromium.launch(); const errs = [];
  const open = async (disk, withAudio = true) => {
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    if (!withAudio) return p;
    await p.setInputFiles('#audioIn', [tone('A.wav', 440), tone('B.wav', 880)].map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 });
    await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); await p.waitForTimeout(800); return p;
  };
  // 1. no audio: a drag release while playing resumes
  { const p = await open(0, false);
    await p.evaluate(() => { S.time = 1; Transport.play(); }); await p.waitForTimeout(300);
    await p.evaluate(() => { Transport.pause(); dragPlay({ resume: true }); }); await p.waitForTimeout(400);
    ok('with no audio, a drag release that was playing plays again', await p.evaluate(() => Transport.playing)); await p.close(); }
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory';
    // 2. a start trim with space before the first part
    { const p = await open(disk);
      await p.evaluate(sr => { S.set.parts[0].i = -sr; saveSettings(); return audioSwap(S.set.parts); }, SR); await p.waitForTimeout(1500);
      await p.evaluate(() => { S.vStart = 1.5; onTrimChanged(); });
      const geo = await p.evaluate(() => { const r = TL.canvas.getBoundingClientRect(); return { left: r.left, top: r.top, y: TL.waveY + TL.waveH / 2, parts: audLive().map(({ j }) => { const [a, z] = audPartSpan(S.audio.plan.items[j]); return { x0: t2x(a), x1: t2x(z) }; }) }; });
      const s = geo.parts[0], t = geo.parts[1].x1 - 10, y = geo.top + geo.y; await p.mouse.move(geo.left + s.x0 + (s.x1 - s.x0) * 0.6, y); await p.mouse.down();
      for (let i = 1; i <= 12; i++) await p.mouse.move(geo.left + s.x0 + (s.x1 - s.x0) * 0.6 + (t - s.x0 - (s.x1 - s.x0) * 0.6) * i / 12, y); await p.mouse.up(); await p.waitForTimeout(1500);
      const r = await p.evaluate(async () => { const a = S.audio, n = 4410, ct = t => { const from = Math.round(t * a.plan.sr); return (a.disk ? DISK.read(from, n).then(d => d.chans[0]) : Promise.resolve(a.buffer.getChannelData(0).slice(from, from + n))).then(x => { let z = 0; for (let i = 1; i < n; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) z++; return z * 5; }); }; return { names: S.set.parts.map(q => q.n).join(), i: S.set.parts.map(q => q.i), vs: S.vStart, dur: S.audio.duration, p0: await ct(0.5), p1: await ct(a.duration - 1.5) }; });
      ok('a start trim past the first part\'s space moves with it (' + path + ')', r.names === 'B.wav,A.wav' && near(r.i[1] / SR, 0.5, 0.01) && r.vs === 0, JSON.stringify(r));
      await p.close(); }
    // 3. Undo while playing resumes where the Undo put the playhead
    { const p = await open(disk);
      await p.evaluate(() => { S.time = 3; Transport.play(); }); await p.waitForTimeout(600);
      await p.evaluate(() => { const h = snap(); h.lay = S.set.pageLayout === 'single' ? 'spread' : 'single'; h.parts = S.set.parts.slice().reverse().map(q => Object.assign({}, q)); applySnap(h); });
      await p.waitForTimeout(1500);
      const t = await p.evaluate(() => ({ now: Transport.now(), vs: S.vStart, on: Transport.playing }));
      ok('Undo while playing resumes at the playhead the Undo set (' + path + ')', t.on && t.now < 2.5, JSON.stringify(t)); await p.evaluate(() => Transport.pause()); await p.close(); }
    // 4. a failed rebuild does not replay
    { const p = await open(disk);
      await p.evaluate(() => { S.time = 1; Transport.play(); }); await p.waitForTimeout(600);
      await p.evaluate(() => { window.__bu = buildAudio; buildAudio = async () => { throw new Error('boom'); }; console.error = () => {}; });
      await p.evaluate(() => audioSwap(S.set.parts.slice().reverse())); await p.waitForTimeout(800);
      ok('a failed rebuild leaves playback stopped (' + path + ')', !(await p.evaluate(() => Transport.playing))); await p.close(); }
  }
  // 5. ruler labels at the lowest zoom
  { const p = await open(0);
    const r = await p.evaluate(() => { S.vEndSet = 40000; setZoom(TL_ZOOM.min, 0); TL.scroller.scrollLeft = 0; const rec = [], ctx = TL.canvas.getContext('2d'), px = new Proxy(ctx, { get(t, k) { const v = t[k]; return typeof v === 'function' ? (...a) => { if (k === 'fillText') rec.push({ s: a[0], x: a[1], w: t.measureText(a[0]).width }); return v.apply(t, a); } : v; }, set(t, k, v) { t[k] = v; return true; } }); drawRuler(px); rec.sort((a, b) => a.x - b.x); let gap = 1e9; for (let i = 1; i < rec.length; i++) gap = Math.min(gap, rec[i].x - (rec[i - 1].x + rec[i - 1].w)); return { n: rec.length, gap, labels: rec.map(q => q.s).join(' ') }; });
    ok('ruler labels do not overlap at the lowest zoom', r.n >= 2 && r.gap >= 6, JSON.stringify(r)); await p.close(); }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
