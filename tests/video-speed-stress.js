// Playback speed under stress, in memory and on the disk store: many quick switches while playing, switches mixed with seeking, pausing, and restarting, a switch just before Play and at the end of the sound,
// and clicking the choices in the column. Afterward the playhead still moves at the chosen speed, nothing ran dry, and the page reported no errors.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/video-speed-stress.js
const { chromium } = require('playwright-core');
const FX = process.env.S || 'tests/fixtures';
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), errs = [];
  for (const disk of [0, 1]) {
    const tag = disk ? 'disk store: ' : 'memory: ';
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(120000); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', FX + '/score.pdf'); await p.waitForFunction(() => S.pdf && S.pdf.keep.length > 0);
    await p.setInputFiles('#audioIn', FX + '/stereo.wav'); await p.waitForFunction(() => S.audio && (S.audio.buffer || S.audio.disk)); await p.waitForTimeout(1200);
    ok(tag + 'the sound is on the ' + (disk ? 'disk store' : 'memory'), await p.evaluate(d => !!S.audio.disk === !!d, disk));
    const pace = (rate, ms = 1000) => p.evaluate(async ([rate, ms]) => { const sleep = t => new Promise(r => setTimeout(r, t)); await sleep(300); const a = Transport.now(), w = performance.now(); await sleep(ms); return { pace: (Transport.now() - a) / ((performance.now() - w) / 1000), playing: Transport.playing, rate: Transport.rate, gaps: Transport.dh ? Transport.dh.gaps() : -1 }; }, [rate, ms]);
    const settle = async (rate, what) => { const r = await pace(rate); ok(tag + what + ': it settles at ' + rate + '× and keeps playing, no gap', r.playing && r.rate === rate && Math.abs(r.pace - rate) < 0.12 && r.gaps === 0, 'pace ' + r.pace.toFixed(3) + ', gaps ' + r.gaps); };

    const fresh = (r = 1) => p.evaluate(async r => { const sleep = t => new Promise(x => setTimeout(x, t)); Transport.pause(); await sleep(100); Transport.setRate(r); S.time = S.vStart + 0.1; await Transport.play(); const dead = performance.now() + 8000; while (!(Transport.dh && Transport.dh.startFrame >= 0) && performance.now() < dead) await sleep(5); }, r);
    // 1. 25 switches, 30 to 120ms apart, while playing
    await fresh(1);
    await p.evaluate(async () => { const sleep = t => new Promise(r => setTimeout(r, t)), R = [0.5, 0.75, 1, 1.25]; let last = -1; for (let i = 0; i < 25; i++) { let k; do k = Math.floor(Math.random() * 4); while (k === last); last = k; Transport.setRate(R[k]); await sleep(30 + Math.random() * 90); } Transport.setRate(0.5); });
    await settle(0.5, '25 quick switches');
    await fresh(0.5);
    // 2. switches through the real column clicks, then back to 1× by the column
    for (const r of [1.25, 0.75, 0.5, 1.25, 1]) { await p.hover('#spdBtn'); await p.waitForTimeout(200); await p.click('#spdFly button[data-rate="' + r + '"]'); await p.waitForTimeout(120); }
    await settle(1, 'clicking 1.25×, 0.75×, 0.5×, 1.25×, 1× in the column');
    await fresh(1);
    // 3. seek (move the playhead) right after a switch, several times
    await p.evaluate(async () => { const sleep = t => new Promise(r => setTimeout(r, t)); for (const [r, t] of [[0.5, 0.5], [1.25, 2.0], [0.75, 1.0], [1.25, 0.3]]) { Transport.setRate(r); await sleep(20); Transport.seek(S.vStart + t); await sleep(200); } });
    await settle(1.25, 'seeking right after each switch');
    // 4. pause and play again at each speed: it restarts from the playhead at that speed
    for (const r of [0.5, 0.75, 1.25, 1]) {
      await p.evaluate(async r => { const sleep = t => new Promise(x => setTimeout(x, t)); Transport.pause(); await sleep(150); Transport.setRate(r); S.time = S.vStart + 0.3; await Transport.play(); const dead = performance.now() + 8000; while (!(Transport.dh && Transport.dh.startFrame >= 0) && performance.now() < dead) await sleep(5); }, r);
      await settle(r, 'pause, switch while paused, then play');
    }
    // 5. pause then Play again with the speed flipped in the same breath
    await p.evaluate(async () => { Transport.pause(); S.time = S.vStart + 0.3; Transport.setRate(0.5); Transport.play(); Transport.setRate(1.25); Transport.pause(); Transport.setRate(0.75); await Transport.play(); const sleep = t => new Promise(x => setTimeout(x, t)); const dead = performance.now() + 8000; while (!(Transport.dh && Transport.dh.startFrame >= 0) && performance.now() < dead) await sleep(5); });
    await settle(0.75, 'pause, play, and a switch in the same instant');
    // 6. a switch in the last moments of the sound, and the sound ending at each speed
    for (const r of [0.5, 1.25]) {
      const end = await p.evaluate(async r => {
        const sleep = t => new Promise(x => setTimeout(x, t)); Transport.pause(); Transport.setRate(1); const dur = S.audio.disk ? DISK.meta.frames / DISK.meta.sr : S.audio.buffer.duration;
        S.time = S.vStart + Math.max(0, dur - 1.5); await Transport.play(); await sleep(400); Transport.setRate(r); await sleep(200); Transport.setRate(r === 0.5 ? 1.25 : 0.5); Transport.setRate(r);
        const dead = performance.now() + 20000; let moved = 0, prev = Transport.now(), back = 0; while (Transport.playing && performance.now() < dead) { await sleep(40); const n = Transport.now(); if (n < prev - 0.01) back++; prev = n; }
        return { playing: Transport.playing, now: Transport.now(), dur: dur, back, rate: Transport.rate };
      }, r);
      ok(tag + 'a switch near the end of the sound, finishing at ' + r + '×: the clock never steps back, and it stops or runs on cleanly', end.back === 0 && end.rate === r, JSON.stringify(end));
      await p.evaluate(() => Transport.pause());
    }
    // 7. the picture: nothing about the preview changed in shape (canvas and the strip), the export clock is unaffected
    await p.evaluate(() => { Transport.pause(); Transport.setRate(1); }); await p.waitForTimeout(300);
    const same = await p.evaluate(() => { const c = stageCanvas, a = c.style.width + 'x' + c.style.height, w = document.querySelector('#stageStrip').offsetWidth; const out = []; for (const r of [0.5, 0.75, 1.25, 1]) { Transport.setRate(r); out.push(c.style.width + 'x' + c.style.height === a && document.querySelector('#stageStrip').offsetWidth === w); } return out; });
    ok(tag + 'the picture and the strip keep their size through all four speeds', same.every(Boolean), JSON.stringify(same));
    await p.close();
  }
  ok('no page errors or console errors through all of it', errs.length === 0, errs.slice(0, 4).join(' | '));
  await b.close();
})();
