// Several audio files joined into one recording: natural order, one sample rate and channel count, the same samples on the disk store and in memory, and the saved part list.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-parts-join.js
const { chromium } = require('playwright-core');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const files = () => [wavFile('Flow 10.wav', { sr: 44100, ch: 1, sec: 1, freq: 330, seed: 3 }), wavFile('Flow 2.wav', { sr: 48000, ch: 2, sec: 0.8, freq: 880, seed: 2 }), wavFile('flow 1.wav', { sr: 44100, ch: 1, sec: 0.5, freq: 440, seed: 1 })];
(async () => {
  const b = await chromium.launch(); const errs = [];
  const open = async (disk, fl) => {
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#audioIn', fl.map(f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer }))); await p.waitForFunction(() => S.audio && !document.body.classList.contains('busy') && S.audio.srcs, null, { timeout: 30000 });
    await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); return p;
  };
  const read = p => p.evaluate(async () => { const a = S.audio, n = a.disk ? DISK.meta.frames : a.buffer.length, out = [[], []]; for (let at = 0; at < n; at += 30000) { const k = Math.min(30000, n - at); let ch; if (a.disk) ch = (await DISK.read(at, k)).chans; else ch = [0, 1].map(c => a.buffer.getChannelData(Math.min(c, a.buffer.numberOfChannels - 1)).subarray(at, at + k)); for (let c = 0; c < 2; c++) for (let i = 0; i < k; i++) out[c].push(ch[Math.min(c, ch.length - 1)][i]); } return out; });
  const fl = files(), by = n => fl.find(f => f.name === n);
  const pm = await open(0, fl), pd = await open(1, fl);
  for (const [nm, p] of [['in memory', pm], ['on the disk store', pd]]) {
    const info = await p.evaluate(() => ({ parts: S.set.parts.map(q => q.n), sr: S.audio.sr || S.audio.buffer.sampleRate, ch: S.audio.ch || S.audio.buffer.numberOfChannels, frames: S.audio.frames || S.audio.buffer.length, disk: !!S.audio.disk, name: S.audio.name }));
    ok('the files join in natural order ' + nm, JSON.stringify(info.parts) === '["flow 1.wav","Flow 2.wav","Flow 10.wav"]', JSON.stringify(info.parts));
    ok('the highest rate wins and mono is upmixed ' + nm, info.sr === 48000 && info.ch === 2 && info.frames === 24000 + 38400 + 48000, JSON.stringify(info));
    ok('the path is the one asked for ' + nm, info.disk === (nm !== 'in memory'));
  }
  const sm = await read(pm), sd = await read(pd);
  let diff = 0; for (let c = 0; c < 2; c++) for (let i = 0; i < sm[c].length; i++) diff = Math.max(diff, Math.abs(sm[c][i] - sd[c][i]));
  ok('the disk store and memory give the same samples (every frame, mixed rates and channels)', sm[0].length === sd[0].length && diff === 0, 'longest difference ' + diff + ' over ' + sm[0].length + ' frames');
  // the middle of the stereo 48kHz file is its own samples (the one source that is not converted or upmixed)
  const f2 = by('Flow 2.wav'); let d2 = 0; for (let i = 5000; i < 30000; i++) for (let c = 0; c < 2; c++) d2 = Math.max(d2, Math.abs(sm[c][24000 + i] - f2.chans[c][i]));
  ok('a file at the joined rate and channels comes through as it is', d2 === 0, 'longest difference ' + d2);
  const f1 = by('flow 1.wav'); let d1 = 0, dl = 0; for (let i = 3000; i < 20000; i++) { dl = Math.max(dl, Math.abs(sm[0][i] - sm[1][i])); d1 = Math.max(d1, Math.abs(sm[0][i])); }
  ok('a mono file plays in both channels, at its own pitch', dl === 0 && d1 > 0.3, 'left-right difference ' + dl + ', peak ' + d1.toFixed(2));
  const seam = 24000, around = (c, k) => Math.abs(sm[c][seam + k]);
  ok('the seam fades through (no jump between the files)', around(0, -1) < 0.1 && around(0, 0) < 0.1 && Math.abs(sm[0][seam] - sm[0][seam - 1]) < 0.1 && Math.abs(sm[0][seam + 1] - sm[0][seam]) < 0.1, [sm[0][seam - 2], sm[0][seam - 1], sm[0][seam], sm[0][seam + 1]].map(v => v.toFixed(3)).join(' '));
  // the saved part list: trims come back when the same files are opened again after a reload
  await pd.evaluate(() => { S.set.parts[1].o -= 1000; saveSettings(); });
  await pd.reload(); await pd.setInputFiles('#audioIn', fl.map(f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer }))); await pd.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 });
  const re = await pd.evaluate(() => ({ o: S.set.parts.map(q => q.o), frames: S.audio.frames }));
  ok('reload brings the parts back (their trims too)', re.o[1] === 38400 - 1000 && re.frames === 24000 + 37400 + 48000, JSON.stringify(re));
  ok('a different set of files starts clean', await (async () => { await pd.setInputFiles('#audioIn', [{ name: 'Other.wav', mimeType: 'audio/wav', buffer: wavFile('Other.wav', { sec: 0.3 }).buffer }]); await pd.click('#warnYes'); await pd.waitForFunction(() => S.audio && S.audio.name === 'Other.wav' && !document.body.classList.contains('busy')); return await pd.evaluate(() => S.set.parts.length === 1 && S.set.parts[0].o === S.audio.frames); })());
  // two whole files that meet at different levels (+0.5 into −0.5): each fades at its own edge, so the join is never a jump
  const lv = [wavFile('Hi.wav', { sr: 44100, ch: 1, sec: 0.5, amp: 0, dc: 0.5 }), wavFile('Lo.wav', { sr: 44100, ch: 1, sec: 0.5, amp: 0, dc: -0.5 })];
  for (const [disk, nm] of [[0, 'in memory'], [1, 'on the disk store']]) {
    const w = await open(disk, lv), x = (await read(w)), seam = 22050; let step = 0; for (let i = seam - 600; i < seam + 600; i++) step = Math.max(step, Math.abs(x[0][i + 1] - x[0][i]));
    ok('two whole files at different levels join without a jump (' + nm + ')', step < 0.02 && Math.abs(x[0][seam - 1]) < 0.02 && Math.abs(x[0][seam]) < 0.02 && x[0][seam - 3000] === 0.5 && x[0][seam + 3000] === -0.5, 'largest step ' + step.toFixed(4) + ', at the seam ' + x[0][seam - 1].toFixed(3) + ' ' + x[0][seam].toFixed(3)); await w.close();
  }
  // import warnings are per file and name the file
  const hot = [wavFile('Quiet.wav', { sr: 44100, ch: 1, sec: 0.5, amp: 0.3 }), wavFile('Hot.wav', { sr: 44100, ch: 1, sec: 0.5, amp: 1.3 })];
  for (const [disk, nm] of [[0, 'in memory'], [1, 'on the disk store']]) {
    const w = await open(disk, hot); const t = await w.evaluate(() => document.querySelector('#toast').textContent);
    ok('a warning names the file it is about, and only that file (' + nm + ')', /Hot\.wav: Audio clips/.test(t) && !/Quiet/.test(t), t); await w.close();
  }
  const solo = await open(0, [hot[1]]), t1 = await solo.evaluate(() => document.querySelector('#toast').textContent);
  ok('one file: the warning reads as it always did, with no file named', /Audio clips/.test(t1) && !/Hot\.wav:/.test(t1), t1); await solo.close();
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
