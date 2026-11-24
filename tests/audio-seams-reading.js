// Every analysis reads the parts' real sound, never the silence added beside a part: the same files with and without a gap give the same noise profile (Auto), hum, dynamic EQ threshold, Emulator reading, and EQ Match own-sound reading.
// And a loud-into-loud seam: the peak, true peak, and clip the Level tool reads are the joined samples' own (the crossfade of two loud sounds can pass full scale, and it says so).
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-seams-reading.js
const { chromium } = require('playwright-core');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const SR = 44100, pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
const maxDiff = (a, b) => { let m = 0; for (let i = 0; i < Math.max(a.length, b.length); i++) m = Math.max(m, Math.abs((a[i] || 0) - (b[i] || 0))); return m; };
(async () => {
  const b = await chromium.launch(); const errs = [];
  const open = async (disk, files) => {
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk); await p.setInputFiles('#audioIn', files.map(pay));
    await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 60000 }); await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 60000 }); await p.waitForTimeout(500); return p;
  };
  // steady sounds (hiss, a 60Hz hum, a quiet tone), so where the slices are taken does not matter, only that they are taken from sound
  const sound = () => [wavFile('One.wav', { sr: SR, ch: 1, sec: 8, freq: 440, amp: 0.15, noise: 0.05, hum: 0.04, seed: 5 }), wavFile('Two.wav', { sr: SR, ch: 1, sec: 8, freq: 440, amp: 0.15, noise: 0.05, hum: 0.04, seed: 6 })];
  const read = async (disk, gap) => {
    const p = await open(disk, sound());
    if (gap) { await p.evaluate(async g => { const q = S.set.parts.map(x => ({ ...x })); q[0].o += g; await audioSwap(q); }, Math.round(gap * SR)); await p.waitForTimeout(600); }
    await p.evaluate(() => document.querySelector('[data-audio]').click()); await p.waitForTimeout(900);
    const r = await p.evaluate(async () => {
      const d = AE.d, out = { frames: S.audio.frames || S.audio.buffer.length, real: audRealIn(0, S.audio.frames || S.audio.buffer.length).map(g => g[1] - g[0]).reduce((a, v) => a + v, 0) };
      out.noise = Array.from(await nrFloor(d, null));
      d.fx.noise.hum = null; await aeNrHum(); for (let i = 0; i < 100 && AE.humBusy; i++) await new Promise(r => setTimeout(r, 100)); out.hum = JSON.stringify(AE.d.fx.noise.hum);
      AE.d.fx.eq.bands = [{ type: 'bell', f: 1000, g: 0, q: 1, on: true, dyn: { thr: -30, range: -6 } }]; AE.d.fx.eq.on = true; await aeDynAuto(0, true); out.dyn = AE.d.fx.eq.bands[0].dyn.thr;
      const em = await aeEmOwn(); out.em = Array.from(em.tone); out.own = Array.from(await aeOwnCurveA());
      return out;
    });
    await p.close(); return r;
  };
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory', a = await read(disk, 0), g = await read(disk, 1.5);
    ok('the gap really is there, and the real sound is the same (' + path + ')', g.frames - a.frames === Math.round(1.5 * SR) && g.real === a.real, JSON.stringify([a.frames, g.frames, a.real, g.real]));
    ok('Noise Auto learns the same noise with and without a gap (' + path + ')', maxDiff(a.noise, g.noise) < 0.5, 'longest difference ' + maxDiff(a.noise, g.noise).toFixed(3) + 'dB');
    ok('Remove hum finds the same hum with and without a gap (' + path + ')', a.hum !== 'null' && a.hum === g.hum, a.hum + ' vs ' + g.hum);
    ok('dynamic EQ Auto sets the same threshold with and without a gap (' + path + ')', Math.abs(a.dyn - g.dyn) <= 1, a.dyn + ' vs ' + g.dyn);
    ok('the Emulator reads the same sound with and without a gap (' + path + ')', maxDiff(a.em, g.em) < 0.5, 'longest difference ' + maxDiff(a.em, g.em).toFixed(3) + 'dB');
    ok('EQ Match reads the same own sound with and without a gap (' + path + ')', maxDiff(a.own, g.own) < 0.5, 'longest difference ' + maxDiff(a.own, g.own).toFixed(3) + 'dB');
  }
  // loud into loud: two steady sounds at 0.9 are cut and meet; their equal-power crossfade adds up past full scale at the middle
  for (const disk of [0, 1]) {
    const path = disk ? 'on the disk store' : 'in memory', p = await open(disk, [wavFile('Loud 1.wav', { sr: SR, ch: 1, sec: 2, amp: 0, dc: 0.9 }), wavFile('Loud 2.wav', { sr: SR, ch: 1, sec: 2, amp: 0, dc: 0.9 })]);
    await p.evaluate(async () => { const q = S.set.parts.map(x => ({ ...x })); q[0].o -= 22050; q[1].i += 22050; await audioSwap(q); }); await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 60000 }); await p.waitForTimeout(800);          // both parts cut a little, so the sound on either side of the seam is real and the crossfade adds the two
    const r = await p.evaluate(async () => {
      const a = S.audio, n = a.disk ? DISK.meta.frames : a.buffer.length; let all = []; for (let at = 0; at < n; at += 30000) { const k = Math.min(30000, n - at), ch = a.disk ? (await DISK.read(at, k)).chans : [a.buffer.getChannelData(0).subarray(at, at + k)]; for (let i = 0; i < k; i++) all.push(ch[0][i]); }
      let peak = 0, over = 0; for (const v of all) { const m = Math.abs(v); if (m > peak) peak = m; if (m > 1) over++; }
      let tp = 0; if (a.disk) a.tp.forEach(v => { if (v > tp) tp = v; }); else { tpGet(a.buffer, a.peaks); TPK.get(a.buffer).tp.forEach(v => { if (v > tp) tp = v; }); }
      document.querySelector('[data-audio]').click(); await new Promise(r => setTimeout(r, 900));
      return { peak, over, tp, level: aePeakMax(AE.d), shown: a.peakMax || a.peak };
    });
    ok('the crossfade passes full scale, and it is measured (' + path + ')', r.peak > 1.2 && r.over > 100, JSON.stringify(r));
    ok('the peak the Level tool reads is the joined samples\' peak (' + path + ')', Math.abs(r.level - r.peak) < 0.002 && Math.abs(r.shown - r.peak) < 0.002, JSON.stringify(r));
    ok('the true peak is at least the sample peak, and not far above it (' + path + ')', r.tp >= r.peak - 0.002 && r.tp < r.peak * 1.1, JSON.stringify(r));
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
