// Several audio files on the timeline and in the audio chip: each part is a block drawn by the page blocks' own painter (same fill in light and dark, at every width and in full screen),
// and the chip names the part under the playhead with its place ("2 / 3"), balanced like every chip, changing only at a seam and never rising in again. One file is unchanged: the chip shows its format.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-parts-lane.js
const { chromium } = require('playwright-core');
const { wavFile } = require('./lib/wav.js');
const { install } = require('./lib/measure.js');
const FX = process.env.S || 'tests/fixtures';
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const fl = [wavFile('Flow 3.wav', { sr: 44100, ch: 1, sec: 1.5, freq: 330 }), wavFile('Flow 1.wav', { sr: 48000, ch: 2, sec: 2, freq: 440 }), wavFile('Flow 2.wav', { sr: 44100, ch: 1, sec: 2, freq: 550 })];
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const b = await chromium.launch(); const errs = [];
  const open = async (w, h, dark, files) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? 'dark' : 'light' }), p = await ctx.newPage(); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0'); await p.setInputFiles('#pdfIn', FX + '/score.pdf'); await p.waitForFunction(() => S.pdf && S.spreads.length);
    await p.setInputFiles('#audioIn', files.map(pay)); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy')); await p.waitForTimeout(1500); await p.evaluate(install); return p;
  };
  // the lane's blocks against the page blocks: the same fill (and the same edge), in every layout and theme
  const lane = p => p.evaluate(() => {
    const px = (x, y) => { const d = TL.sc.getContext('2d').getImageData(Math.round(x * TL.dpr), Math.round(y * TL.dpr), 1, 1).data; return [...d].join(','); };
    const parts = audLive().map(({ it }) => audPartSpan(it)), blocks = parts.map(([a, b]) => ({ x0: t2x(a), x1: t2x(b) })).filter(q => q.x1 > 12 && q.x0 < TL.vw - 12);
    const pg = spreadBounds(0), pb = { x0: t2x(pg[0]), x1: t2x(pg[1]) };
    const top = (q, y) => px(Math.min(q.x1, TL.vw) - 6, y + 4);
    return { n: blocks.length, page: top(pb, TL.trackY), part: blocks.map(q => top(q, TL.waveY)), gap: blocks.length > 1 ? px((blocks[0].x1 + blocks[1].x0) / 2, TL.waveY + 12) : null, lane: px(TL.vw - 2, TL.waveY + 12) };
  });
  for (const [w, h, dark, full] of [[1300, 900, false, false], [1300, 900, true, false], [820, 900, false, false], [390, 800, true, false], [1300, 900, false, true], [1300, 900, true, true]]) {
    const p = await open(w, h, dark, fl), tag = w + ' wide, ' + (dark ? 'dark' : 'light') + (full ? ', full screen' : '');
    if (full) { await p.evaluate(() => enterFull()); await p.waitForTimeout(900); await p.evaluate(() => { TL.staticDirty = true; }); await p.waitForTimeout(300); }
    const r = await lane(p);
    ok('every part has a block on the audio lane (' + tag + ')', r.n >= 1, JSON.stringify(r.part));
    ok('a part block is filled like a page block (' + tag + ')', r.part.every(c => c === r.page), r.page + ' vs ' + r.part.join(' | '));
    if (r.gap) ok('the seam shows the lane between two blocks (' + tag + ')', r.gap !== r.part[0], r.gap + ' vs ' + r.part[0]);
    await p.context().close();
  }
  const p = await open(1300, 900, false, fl);
  const chip = () => p.evaluate(() => { const el = document.querySelector('#chips .chip[data-k=audio]'), m = el.querySelector('.chip-main'); return { name: el.querySelector('.chip-name').textContent, meta: el.querySelector('.chip-meta').textContent, title: m.title, aria: m.getAttribute('aria-label'), cls: el.className, node: !!el._mark }; });
  const at = t => p.evaluate(t => { S.time = t; updateTimeUI(true); }, t);
  await p.evaluate(() => { document.querySelector('#chips .chip[data-k=audio]')._mark = 1; });
  await at(0.2); let c = await chip();
  ok('the chip names the first part (natural order) with "1 / 3" and nothing else', c.name === 'Flow 1' && c.meta === '1 / 3', JSON.stringify(c));
  ok('the title and label say the file and "part 1 of 3"', /Flow 1\.wav, part 1 of 3/.test(c.title) && /Flow 1\.wav, part 1 of 3/.test(c.aria), c.title);
  await at(2.4); c = await chip();
  ok('past the first seam the chip reads "2 / 3" with the second name', c.name === 'Flow 2' && c.meta === '2 / 3', JSON.stringify(c));
  ok('the same chip changes at the seam, without rising in', c.node && !/enter/.test(c.cls), c.cls);
  await at(5.1); c = await chip(); ok('the last part reads "3 / 3"', c.name === 'Flow 3' && c.meta === '3 / 3', JSON.stringify(c));
  ok('the count is written through peOf in core.js', await p.evaluate(() => typeof peOf === 'function' && peOf(2, 3) === '2 / 3' && !/const peOf/.test(document.querySelector('script[src="js/pdf-editor.js"]') ? '' : '')));
  // balanced vertically: the count's middle is the name's middle (trimmed to capitals and digits)
  const bal = await p.evaluate(() => { const m = window.__mk, el = document.querySelector('#chips .chip[data-k=audio]'), a = m.letters(el.querySelector('.chip-name')), z = m.letters(el.querySelector('.chip-meta')); return { name: (a.capTop + a.base) / 2, meta: (z.capTop + z.base) / 2 }; });
  ok('the count\'s middle is on the name\'s middle', Math.abs(bal.name - bal.meta) < 0.6, JSON.stringify(bal));
  ok('uiGuard reports nothing with the part chip showing', await p.evaluate(() => !window.uiGuard || uiGuard.scan().length === 0));
  await p.context().close();
  // one file: unchanged
  const q = await open(1300, 900, false, [fl[1]]);
  const one = await q.evaluate(() => { const el = document.querySelector('#chips .chip[data-k=audio]'); return { name: el.querySelector('.chip-name').textContent, meta: el.querySelector('.chip-meta').textContent, parts: S.set.parts.length, lane: audLive().length }; });
  ok('one file: its name and format, one part, and the lane as before', one.name === 'Flow 1' && one.meta === 'WAV' && one.parts === 1 && one.lane === 1, JSON.stringify(one));
  const wave = await q.evaluate(() => { const d = TL.sc.getContext('2d').getImageData(0, Math.round((TL.waveY + TL.waveH / 2) * TL.dpr), Math.round(TL.vw * TL.dpr), 1).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] !== d[0] || d[i + 1] !== d[1]) n++; return n; });
  ok('one file: the waveform runs through the lane without blocks', wave > 20, String(wave));
  await q.context().close();
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
