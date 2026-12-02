// Playback speed in the video editor: the gauge and its column in the floating strip, the stretch in the player (the pitch never changes, the sound has no clicks or gaps, 1× is the plain sound),
// the playhead following the sound at every speed, and nothing else moving: the export, the Audio Editor, and the settings are the same with the speed left on.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/video-speed.js
const { chromium } = require('playwright-core');
const FX = process.env.S || 'tests/fixtures';
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const URL = disk => 'http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk;
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), errs = [];
  const page = async (w, disk) => { const p = await b.newPage({ viewport: { width: w, height: 900 } }); p.setDefaultTimeout(120000); p.on('pageerror', e => errs.push(e.message)); await p.goto(URL(disk)); return p; };

  /* ---------- the stretch in the player, offline (a tone and a two-tone stereo sound) ---------- */
  {
    const p = await page(1300, 0);
    const stats = await p.evaluate(async () => {
      const sr = 48000, secs = 3, out = {};
      const stats = (y, n) => { let zc = 0, step = 0; for (let i = 1; i < y.length; i++) { if (y[i - 1] < 0 && y[i] >= 0) zc++; step = Math.max(step, Math.abs(y[i] - y[i - 1])); } let mn = 9, mx = 0; for (let i = sr; i + 4800 < y.length - sr; i += 4800) { let e = 0; for (let j = 0; j < 4800; j++) e += y[i + j] ** 2; e = Math.sqrt(e / 4800); mn = Math.min(mn, e); mx = Math.max(mx, e); } return { freq: zc / (y.length / sr), step, mn, mx }; };
      for (const rate of [1, 0.5, 0.75, 1.25]) {
        const frames = secs * sr, oc = new OfflineAudioContext(2, Math.ceil(frames / rate) + 8192, sr), buf = oc.createBuffer(2, frames, sr), L = buf.getChannelData(0), R = buf.getChannelData(1);
        for (let i = 0; i < frames; i++) { L[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr); R[i] = 0.4 * Math.sin(2 * Math.PI * 660 * i / sr); }
        const h = await soundPlay(oc, memSound(oc, buf), 0, oc.destination, { once: true, echo: true, rate, chunk: sr, ahead: 60 }); await oc.startRendering(); await new Promise(r => setTimeout(r, 300));          // the player's last messages reach the page a moment after the render ends
        const parts = h.heard(), n = parts.reduce((s, c) => s + c[0].length, 0), y = [new Float32Array(n), new Float32Array(n)]; let k = 0; for (const c of parts) { y[0].set(c[0], k); y[1].set(c[1], k); k += c[0].length; }
        let diff = 0; if (rate === 1) for (let i = 0; i < frames; i++) diff = Math.max(diff, Math.abs(y[0][i] - L[i]), Math.abs(y[1][i] - R[i]));
        out[rate] = { n, want: Math.floor(frames / rate), l: stats(y[0]), r: stats(y[1]), diff, gaps: h.gaps() }; h.stop();
      }
      return out;
    });
    ok('1×: the player gives back the recording exactly, sample for sample', stats[1].diff === 0 && stats[1].n === 144000, 'longest difference ' + stats[1].diff + ', ' + stats[1].n + ' frames');
    for (const r of [0.5, 0.75, 1.25]) {
      const s = stats[r], near = (a, b, t) => Math.abs(a - b) <= t;
      ok(r + '×: the pitch stays (440 and 660 Hz, both channels)', near(s.l.freq, 440, 3) && near(s.r.freq, 660, 4), 'left ' + s.l.freq.toFixed(1) + ' Hz, right ' + s.r.freq.toFixed(1) + ' Hz');
      ok(r + '×: it lasts ' + (1 / r).toFixed(2) + ' times as long, to the frame', s.n === s.want, s.n + ' of ' + s.want + ' frames');
      ok(r + '×: no click (no step above the tone\'s own), and an even level', s.l.step < 0.034 && s.r.step < 0.036 && s.l.mx / s.l.mn < 1.03 && s.r.mx / s.r.mn < 1.03, 'steps ' + s.l.step.toFixed(4) + ' and ' + s.r.step.toFixed(4) + ', level spread ' + (s.l.mx / s.l.mn).toFixed(3));
      ok(r + '×: the player never ran dry', s.gaps === 0);
    }
    await p.close();
  }

  /* ---------- changing speed while it plays, in real time: no gap, no click, the pitch and the place kept ---------- */
  {
    const p = await page(1300, 0);
    const r = await p.evaluate(async () => {
      const ac = ensureCtx(); if (ac.state !== 'running') await ac.resume();
      const sr = ac.sampleRate, secs = 6, frames = secs * sr, buf = ac.createBuffer(1, frames, sr), x = buf.getChannelData(0); for (let i = 0; i < frames; i++) x[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr);
      const g = ac.createGain(); g.gain.value = 0; g.connect(ac.destination);
      const h = await soundPlay(ac, memSound(ac, buf), 0, g, { echo: true }), sleep = ms => new Promise(r => setTimeout(r, ms)), marks = [], t0 = performance.now();
      const mark = () => marks.push([(performance.now() - t0) / 1000, h.frame() / sr]); const poll = setInterval(mark, 50);
      const plan = [[600, 0.5], [2000, 1.25], [3400, 0.75], [4600, 1]], cuts = [];
      for (const [ms, rt] of plan) { await sleep(Math.max(0, ms - (performance.now() - t0))); cuts.push([rt, await h.speed(rt, Math.round(sr * 0.15))]); }
      const dead = performance.now() + 15000; while (!h.ended() && performance.now() < dead) await sleep(50); clearInterval(poll); mark();
      const parts = h.heard(), n = parts.reduce((s, c) => s + c[0].length, 0), y = new Float32Array(n); let k = 0; for (const c of parts) { y.set(c[0], k); k += c[0].length; }
      let step = 0, big = 0; for (let i = 1; i < n; i++) { const d = Math.abs(y[i] - y[i - 1]); step = Math.max(step, d); if (d > 0.06) big++; }
      const freqAt = (a, z) => { let zc = 0; for (let i = a + 1; i < z; i++) if (y[i - 1] < 0 && y[i] >= 0) zc++; return zc / ((z - a) / sr); };
      const f = []; for (let i = 0; i + sr / 2 <= n; i += sr / 2) f.push(freqAt(i, i + sr / 2));          // the pitch every half second, across every change
      let back = 0; for (let i = 1; i < marks.length; i++) if (marks[i][1] < marks[i - 1][1] - 0.001) back++;
      let m5 = marks.filter(m => m[0] > 1.0 && m[0] < 1.9), m125 = marks.filter(m => m[0] > 2.4 && m[0] < 3.3), m75 = marks.filter(m => m[0] > 3.8 && m[0] < 4.5);
      const pace = m => m.length > 3 ? (m[m.length - 1][1] - m[0][1]) / (m[m.length - 1][0] - m[0][0]) : NaN;
      h.stop(); return { n, step, big, f: [Math.min(...f), Math.max(...f)], gaps: h.gaps(), ended: h.ended(), end: marks[marks.length - 1][1], back, p5: pace(m5), p125: pace(m125), p75: pace(m75), len: secs };
    });
    ok('speed changed four times while playing (0.5×, 1.25×, 0.75×, 1×): no click', r.big === 0 && r.step < 0.06, 'largest step ' + r.step.toFixed(4) + ', steps above 0.06: ' + r.big);
    ok('the pitch is 440 Hz in every half second, across every change', r.f[0] > 425 && r.f[1] < 455, r.f[0].toFixed(1) + ' to ' + r.f[1].toFixed(1) + ' Hz');
    ok('no gap: the player never ran dry', r.gaps === 0);
    ok('it plays to the end of the recording and the place never moves back', r.ended && Math.abs(r.end - r.len) < 0.05 && r.back === 0, 'ends at ' + r.end.toFixed(3) + 's of ' + r.len + 's, steps back ' + r.back);
    ok('the place moves at the speed chosen (0.5×, 1.25×, 0.75×)', Math.abs(r.p5 - 0.5) < 0.06 && Math.abs(r.p125 - 1.25) < 0.1 && Math.abs(r.p75 - 0.75) < 0.07, r.p5.toFixed(3) + ', ' + r.p125.toFixed(3) + ', ' + r.p75.toFixed(3));
    await p.close();
  }

  /* ---------- the video editor: the gauge and its column, the clock, the export, the Audio Editor, the settings ---------- */
  for (const disk of [0, 1]) {
    const tag = disk ? 'disk store: ' : 'memory: ';
    const p = await page(1300, disk);
    await p.setInputFiles('#pdfIn', FX + '/score.pdf'); await p.waitForFunction(() => S.pdf && S.pdf.keep.length > 0);
    await p.setInputFiles('#audioIn', FX + '/stereo.wav'); await p.waitForFunction(() => S.audio && (S.audio.buffer || S.audio.disk)); await p.waitForTimeout(1500);
    const strip = () => p.evaluate(() => { const r = e => { const b = document.querySelector(e).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; return { strip: r('#stageStrip'), fly: r('#spdFly'), btn: r('#spdBtn'), full: r('#btnFull'), wrap: r('#stageWrap'), open: document.querySelector('#spdFly').classList.contains('open'), w: document.querySelector('#stageStrip').offsetWidth }; });
    const apart = (a, c) => a[2] <= c[0] + 0.5 || c[2] <= a[0] + 0.5 || a[3] <= c[1] + 0.5 || c[3] <= a[1] + 0.5;
    const inside = (a, c) => a[0] >= c[0] - 0.5 && a[2] <= c[2] + 0.5 && a[1] >= c[1] - 0.5 && a[3] <= c[3] + 0.5;

    // the gauge sits between two dividers, just before Full screen
    const order = await p.evaluate(() => { const k = [...document.querySelector('#stageStrip').children].map(e => e.id || e.className.split(' ')[0]); return k.slice(-4); });
    ok(tag + 'the gauge is in the strip after a divider, with a divider between it and Full screen', JSON.stringify(order) === JSON.stringify(['stage-div', 'spdBtn', 'stage-div', 'btnFull']), JSON.stringify(order));
    // both dividers are seen, not only present: the line's pixels stand out from the glass beside it, in light and dark
    // (the glass shows what is behind it, so each is measured over a black, a gray, and a white picture: a divider the color of one backdrop's glass would vanish)
    for (const [scheme, back] of [['light', '#000'], ['light', '#808080'], ['light', '#fff'], ['dark', '#000'], ['dark', '#808080'], ['dark', '#fff']]) {
      await p.emulateMedia({ colorScheme: scheme });
      await p.evaluate(c => { stageCanvas.style.visibility = 'hidden'; $('#stageWrap').style.background = c; }, back); await p.waitForTimeout(600);
      const seen = [];
      for (const d of await p.evaluate(() => [...document.querySelectorAll('#stageStrip .stage-div')].map(e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top + b.height / 2) }; }))) {
        const png = (await p.screenshot({ clip: { x: d.x - 3, y: d.y, width: 7, height: 1 } })).toString('base64');
        seen.push(await p.evaluate(async s => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = 1; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const q = g.getImageData(0, 0, c.width, 1).data, k = c.width / 7, L = x => { const o = Math.floor((x + 0.5) * k) * 4; return q[o] * 0.299 + q[o + 1] * 0.587 + q[o + 2] * 0.114; }; return Math.min(Math.abs(L(3) - L(1)), Math.abs(L(3) - L(5))); }, png));
      }
      ok(tag + 'both of the strip\'s dividers can be seen (' + scheme + ', over ' + back + ')', seen.length === 2 && seen.every(v => v >= 10), seen.map(v => v.toFixed(0)).join(', '));
    }
    await p.emulateMedia({ colorScheme: 'light' }); await p.evaluate(() => { stageCanvas.style.visibility = ''; $('#stageWrap').style.background = ''; }); await p.waitForTimeout(600);
    ok(tag + 'the gauge is the Lucide gauge and is named Playback speed', await p.evaluate(() => { const b = document.querySelector('#spdBtn'); return b.getAttribute('aria-label') === 'Playback speed' && b.title === 'Playback speed' && !!b.querySelector('path[d="m12 14 4-4"]'); }));
    const before = await strip();
    ok(tag + 'at 1× the gauge shows no value, is not pressed, and is as wide as Full screen', await p.evaluate(() => { const b = document.querySelector('#spdBtn'); return !b.classList.contains('on') && getComputedStyle(document.querySelector('#spdVal')).opacity === '0' && b.getAttribute('aria-pressed') === 'false' && Transport.rate === 1 && Math.abs(b.offsetWidth - document.querySelector('#btnFull').offsetWidth) < 0.5; }));

    // hover opens a column of four, above the gauge, and the strip does not change width
    await p.hover('#spdBtn'); await p.waitForTimeout(400); const open = await strip();
    const labels = await p.evaluate(() => [...document.querySelectorAll('#spdFly button')].map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')));
    ok(tag + 'hovering the gauge opens 0.5×, 0.75×, 1×, and 1.25×, with 1× marked', open.open && JSON.stringify(labels) === JSON.stringify(['0.5×', '0.75×', '1×*', '1.25×']), JSON.stringify(labels));
    ok(tag + 'the column is above the strip, inside the stage, and over nothing in the strip; the strip kept its width', open.fly[3] <= open.strip[1] + 0.5 && inside(open.fly, open.wrap) && apart(open.fly, open.strip) && open.w === before.w, 'strip ' + before.w + ' to ' + open.w + 'px');

    // choose a speed under the mouse: it stays open, the gauge shows the value and the pressed look
    const pic0 = await p.evaluate(() => { const r = document.querySelector('#stage').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }), w0 = (await strip()).btn;
    await p.click('#spdFly button[data-rate="0.5"]'); const midW = await p.evaluate(async () => { await new Promise(r => setTimeout(r, 120)); return document.querySelector("#spdBtn").getBoundingClientRect().width; }); await p.waitForTimeout(600); const on = await strip();
    ok(tag + "the gauge grows to its new width smoothly, to the left, with the strip held at its right edge", midW > w0[2] - w0[0] + 1 && midW < on.btn[2] - on.btn[0] - 1 && Math.abs(on.strip[2] - before.strip[2]) < 0.5 && on.w > before.w, "mid " + midW + ", " + JSON.stringify([w0, on.btn]));
    { const pad = await p.evaluate(() => { const b = document.querySelector('#spdBtn').getBoundingClientRect(), g = document.querySelector('#spdBtn svg').getBoundingClientRect(), v = document.querySelector('#spdVal').getBoundingClientRect(); return [g.left - b.left, b.right - v.right]; });
      ok(tag + 'the padding is the same on both sides of the gauge and its value', Math.abs(pad[0] - pad[1]) < 0.75, JSON.stringify(pad)); }
    ok(tag + 'the picture does not move or change size when the speed does', JSON.stringify(pic0) === JSON.stringify(await p.evaluate(() => { const r = document.querySelector('#stage').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })));
    ok(tag + 'choosing 0.5× sets the speed, keeps the column open under the mouse, and the gauge shows 0.5× pressed', await p.evaluate(() => Transport.rate === 0.5 && document.querySelector('#spdBtn').classList.contains('on') && document.querySelector('#spdVal').textContent === '0.5×' && document.querySelector('#spdBtn').getAttribute('aria-pressed') === 'true' && document.querySelector('#spdBtn').getAttribute('aria-label') === 'Playback speed: 0.5×' && document.querySelector('#spdFly button[data-rate="0.5"]').getAttribute('aria-pressed') === 'true')
      && on.open && on.btn[2] <= on.full[0] && apart(on.btn, on.full) && inside(on.strip, on.wrap));
    await p.mouse.move(5, 5); await p.waitForTimeout(500);
    ok(tag + 'moving away folds the column', !(await strip()).open);
    await p.hover('#spdBtn'); await p.waitForTimeout(300); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    ok(tag + 'Escape folds it', !(await strip()).open);
    await p.evaluate(() => document.querySelector('#spdBtn').focus()); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
    ok(tag + 'the keyboard opens it with focus on the chosen speed, and the arrows move along', await p.evaluate(() => document.activeElement.dataset.rate === '0.5') && (await strip()).open);
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
    ok(tag + 'a choice by keyboard sets 0.75× and folds it', await p.evaluate(() => Transport.rate === 0.75 && document.activeElement.id === 'spdBtn') && !(await strip()).open);
    { await p.evaluate(() => Transport.setRate(0.5)); await p.waitForTimeout(600); const pad = await p.evaluate(() => { const b = document.querySelector('#spdBtn').getBoundingClientRect(), g = document.querySelector('#spdBtn svg').getBoundingClientRect(), v = document.querySelector('#spdVal').getBoundingClientRect(); return [g.left - b.left, b.right - v.right]; });
      await p.evaluate(() => Transport.setRate(0.75)); await p.waitForTimeout(600); const pad2 = await p.evaluate(() => { const b = document.querySelector('#spdBtn').getBoundingClientRect(), g = document.querySelector('#spdBtn svg').getBoundingClientRect(), v = document.querySelector('#spdVal').getBoundingClientRect(); return [g.left - b.left, b.right - v.right]; });
      ok(tag + 'from 0.5× to 0.75× the gauge widens and stays balanced', Math.abs(pad[0] - pad[1]) < 0.75 && Math.abs(pad2[0] - pad2[1]) < 0.75, JSON.stringify([pad, pad2])); }
    await p.evaluate(() => Transport.setRate(1)); await p.waitForTimeout(600);
    ok(tag + 'back at 1× the gauge looks like the other strip buttons again, as wide as Full screen', await p.evaluate(() => Math.abs(document.querySelector('#spdBtn').offsetWidth - document.querySelector('#btnFull').offsetWidth) < 0.5 && document.querySelector('#spdBtn').getAttribute('aria-pressed') === 'false' && !document.querySelector('#spdBtn').classList.contains('on')));

    // nothing collides at other widths, in full screen, or with the selector; the guard reports nothing new
    for (const w of [1000, 760, 520]) {
      await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(500); await p.evaluate(() => Transport.setRate(0.75)); await p.hover('#spdBtn'); await p.waitForTimeout(400); const s = await strip();
      ok(tag + 'at ' + w + 'px wide the strip, gauge, and column fit the stage and none covers another', inside(s.strip, s.wrap) && inside(s.fly, s.wrap) && apart(s.fly, s.strip) && apart(s.btn, s.full) && s.btn[0] >= s.strip[0] - 0.5, JSON.stringify(s.fly.map(Math.round)) + ' in ' + JSON.stringify(s.wrap.map(Math.round)));
      await p.mouse.move(5, 5); await p.evaluate(() => Transport.setRate(1)); await p.waitForTimeout(400);
    }
    await p.setViewportSize({ width: 1300, height: 900 }); await p.waitForTimeout(500);
    await p.evaluate(() => { const r = document.querySelector('input[name=pageLayout][value=system]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }); await p.waitForFunction(() => !SYS.prog); await p.waitForTimeout(1500);
    await p.evaluate(() => Transport.setRate(1.25)); await p.hover('#spdBtn'); await p.waitForTimeout(400); const sy = await strip();
    ok(tag + 'with the System selector open the column is inside the stage and clear of the strip and the divider', inside(sy.fly, sy.wrap) && apart(sy.fly, sy.strip) && apart(sy.btn, sy.full) && await p.evaluate(() => { const d = document.querySelector('#sysDiv').getBoundingClientRect(), f = document.querySelector('#spdFly').getBoundingClientRect(); return d.width === 0 || f.left >= d.right - 0.5; }));
    await p.mouse.move(5, 5); await p.evaluate(() => Transport.setRate(1)); await p.waitForTimeout(300);
    await p.evaluate(() => { const r = document.querySelector('input[name=pageLayout][value=spread]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }); await p.waitForTimeout(800);
    await p.evaluate(() => toggleFull()); await p.waitForTimeout(1200); await p.mouse.move(650, 450); await p.waitForTimeout(400); await p.evaluate(() => Transport.setRate(0.5)); await p.mouse.move(640, 440); await p.waitForTimeout(500);
    const fs = await strip(); await p.hover('#spdBtn'); await p.waitForTimeout(500); const fo = await strip();
    ok(tag + 'in full screen the gauge is in the strip, and its column opens inside the screen and clear of the strip', fo.open && fs.btn[2] <= fs.full[0] + 0.5 && inside(fo.fly, [0, 0, 1300, 900]) && apart(fo.fly, fo.strip) && inside(fs.strip, [0, 0, 1300, 900]), JSON.stringify(fo.fly.map(Math.round)));
    await p.evaluate(() => { toggleFull(); Transport.setRate(1); }); await p.waitForTimeout(1200);
    const guard = await p.evaluate(() => uiGuard.scan().map(x => x.join(' ')).filter(x => /spd|spdBtn|spdFly|stageStrip/.test(x)));
    ok(tag + 'the development guard reports nothing on the gauge or its column', guard.length === 0, guard.join(' | '));

    // the clock: Play starts at once at every speed; the playhead goes at the speed; no gap
    const clock = await p.evaluate(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms)), out = {}; const sp = soundPlay;
      for (const rate of [1, 0.5, 0.75, 1.25]) {
        Transport.setRate(rate); S.time = S.vStart + 0.2; const t0 = performance.now(); await Transport.play(); const dead = performance.now() + 8000; while (!(Transport.dh && Transport.dh.startFrame >= 0) && performance.now() < dead) await sleep(5); const start = performance.now() - t0;
        await sleep(300); const a = Transport.now(), w0 = performance.now(); await sleep(1400); const b = Transport.now(), w1 = performance.now(), gaps = Transport.dh ? Transport.dh.gaps() : -1; Transport.pause();
        out[rate] = { start, pace: (b - a) / ((w1 - w0) / 1000), gaps };
      }
      return out;
    });
    for (const r of [0.5, 0.75, 1.25]) ok(tag + 'at ' + r + '× Play starts as fast as at 1× and the playhead moves at ' + r + '× with no gap', clock[r].start < clock[1].start + 400 && Math.abs(clock[r].pace - r) < 0.08 && clock[r].gaps === 0, 'start ' + clock[r].start.toFixed(0) + 'ms (1×: ' + clock[1].start.toFixed(0) + 'ms), pace ' + clock[r].pace.toFixed(3) + ', gaps ' + clock[r].gaps);
    ok(tag + 'at 1× the playhead moves at the clock\'s own pace', Math.abs(clock[1].pace - 1) < 0.06 && clock[1].gaps === 0, clock[1].pace.toFixed(3));
    // changing the speed while the video plays, by the gauge
    const mid = await p.evaluate(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms)); Transport.setRate(1); S.time = S.vStart + 0.1; await Transport.play(); await sleep(400);
      const seq = []; for (const rate of [0.5, 1.25, 0.75]) { Transport.setRate(rate); await sleep(500); const a = Transport.now(), w0 = performance.now(); await sleep(700); seq.push(((Transport.now() - a) / ((performance.now() - w0) / 1000))); }
      const gaps = Transport.dh ? Transport.dh.gaps() : -1, still = Transport.playing; Transport.pause(); return { seq, gaps, still };
    });
    ok(tag + 'changing the speed while the video plays (0.5×, 1.25×, 0.75×) keeps it playing at the new speed, with no gap', mid.still && mid.gaps === 0 && Math.abs(mid.seq[0] - 0.5) < 0.08 && Math.abs(mid.seq[1] - 1.25) < 0.12 && Math.abs(mid.seq[2] - 0.75) < 0.08, mid.seq.map(x => x.toFixed(3)).join(', ') + ', gaps ' + mid.gaps);
    // with no sound the silent preview is scaled too
    const silent = await p.evaluate(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms)), keep = S.audio; S.audio = null; Transport.setRate(0.5); S.time = S.vStart + 1; await Transport.play(); await sleep(200); const a = Transport.now(), w0 = performance.now(); await sleep(2000); const pace = (Transport.now() - a) / ((performance.now() - w0) / 1000);
      Transport.setRate(1.25); await sleep(200); const c = Transport.now(), w1 = performance.now(); await sleep(2000); const pace2 = (Transport.now() - c) / ((performance.now() - w1) / 1000); Transport.pause(); S.audio = keep; Transport.setRate(1); return [pace, pace2];
    });
    ok(tag + 'with no audio the silent preview runs at the speed too', Math.abs(silent[0] - 0.5) < 0.05 && Math.abs(silent[1] - 1.25) < 0.08, silent.map(x => x.toFixed(3)).join(', '));

    // the speed is for the preview only: not saved, not in History, back to 1× on a new file
    const keys = await p.evaluate(() => { Transport.setRate(0.5); return { set: Object.keys(S.set).filter(k => /speed|^rate$|playbackRate/i.test(k)), json: JSON.stringify(S.set).match(/"(playback|speed)[^"]*"/gi) }; });
    ok(tag + 'the speed is not in the settings', keys.set.length === 0 && !keys.json, JSON.stringify(keys));
    await p.setInputFiles('#audioIn', FX + '/stereo.wav'); await p.waitForFunction(() => S.audio && (S.audio.buffer || S.audio.disk)); await p.waitForTimeout(800);
    ok(tag + 'opening a sound file puts the speed back to 1×', await p.evaluate(() => Transport.rate === 1 && !document.querySelector('#spdBtn').classList.contains('on')));
    await p.evaluate(() => Transport.setRate(0.75)); await p.setInputFiles('#pdfIn', FX + '/score.pdf'); await p.waitForFunction(() => S.pdf && S.pdf.keep.length > 0); await p.waitForTimeout(800);
    ok(tag + 'opening a score puts the speed back to 1×', await p.evaluate(() => Transport.rate === 1));

    // the export is the same with the speed left on: the frames and the sound, in the fast method and in Real-time recording
    await p.evaluate(() => {
      window.__seen = []; window.__aud = { n: 0, sum: 0 };
      const mean = c => { const t = document.createElement('canvas'); t.width = 64; t.height = 36; const x = t.getContext('2d'); x.drawImage(c, 0, 0, 64, 36); const d = x.getImageData(0, 0, 64, 36).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3; return s / (d.length / 4) / 255; };
      const mk = FrameMaker.prototype.make; FrameMaker.prototype.make = function (...a) { window.__seen.push(mean(this.canvas || this.src || this.c)); return mk.apply(this, a); };
      const cs = HTMLCanvasElement.prototype.captureStream; HTMLCanvasElement.prototype.captureStream = function (...a) { const st = cs.apply(this, a), c = this, tr = st.getVideoTracks()[0]; if (tr && tr.requestFrame) { const rf = tr.requestFrame.bind(tr); tr.requestFrame = () => { window.__seen.push(mean(c)); rf(); }; } return st; };
      const pc = window.pcm24be; window.pcm24be = (d, len, ch) => { window.__aud.n += len; for (let i = 0; i < d.length; i += 97) window.__aud.sum += d[i]; return pc(d, len, ch); };
      const AD = window.AudioData; window.AudioData = function (init) { window.__aud.n += init.numberOfFrames; const d = init.data; for (let i = 0; i < d.length; i += 97) window.__aud.sum += d[i]; return new AD(init); }; window.AudioData.prototype = AD.prototype;
      S.set.res = 720; S.set.fadesOn = true; S.set.fadeIn = true; S.set.fadeOut = true;
    });
    const exp = async (m, rate) => p.evaluate(async ([m, rate]) => { Transport.setRate(rate); window.__seen = []; window.__aud = { n: 0, sum: 0 }; S.set.method = m; await startExport(); const r = { seen: window.__seen.slice(), aud: Object.assign({}, window.__aud), n: Math.ceil(Math.max(1, duration()) * S.set.fps), rate: Transport.rate }; Transport.setRate(1); return r; }, [m, rate]);
    const a1 = await exp('auto', 1), a5 = await exp('auto', 0.5), a125 = await exp('auto', 1.25), s1 = a1.seen.slice(-a1.n), s5 = a5.seen.slice(-a5.n), s125 = a125.seen.slice(-a125.n);
    ok(tag + 'fast export with the speed left at 0.5× and 1.25×: the same frames as at 1×', s1.length > 5 && s5.length === s1.length && s125.length === s1.length && s1.every((v, i) => Math.abs(v - s5[i]) < 1e-9 && Math.abs(v - s125[i]) < 1e-9), s1.length + ' frames');
    ok(tag + 'fast export with the speed left on: the same sound as at 1× (same length, same samples)', a1.aud.n > 0 && a5.aud.n === a1.aud.n && a125.aud.n === a1.aud.n && Math.abs(a5.aud.sum - a1.aud.sum) < 1e-6 && Math.abs(a125.aud.sum - a1.aud.sum) < 1e-6, a1.aud.n + ' frames');
    ok(tag + 'the speed was still on during those exports and is untouched by them', a5.rate === 0.5 && a125.rate === 1.25);
    if (!disk) { const r1 = await exp('realtime', 1), r5 = await exp('realtime', 0.5);
    ok(tag + 'Real-time recording with the speed left at 0.5×: the same length as at 1×', r1.seen.length > 20 && Math.abs(r5.seen.length - r1.seen.length) <= Math.max(6, r1.seen.length * 0.08), r1.seen.length + ' and ' + r5.seen.length + ' frames'); }

    if (disk) { const msg = await p.evaluate(async () => { Transport.setRate(0.5); S.set.method = 'realtime'; await startExport(); const m = document.querySelector('#expMsg'); const r = [m.textContent, m.classList.contains('err')]; Transport.setRate(1); S.set.method = 'auto'; return r; });
    ok(tag + 'Real-time recording of a long recording is refused with a message, at 1× and at any speed (by design, not a speed fault)', msg[1] && /long recording needs the fast export/.test(msg[0]), msg[0]); }

    // the Audio Editor, with the preview left at a speed
    await p.evaluate(() => Transport.setRate(0.5));
    await p.evaluate(() => document.querySelector('[data-audio]').click()); await p.waitForTimeout(900);
    const ae = await p.evaluate(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms)); AE.pos = Math.max(0, AE.d.vStart); document.querySelector('#aePlay').click(); const dead = performance.now() + 8000; while (!(AE.playing && AE.ph && AE.ph.startFrame >= 0) && performance.now() < dead) await sleep(10);
      await sleep(300); const a = aeNow(), w0 = performance.now(); await sleep(2000); const pace = (aeNow() - a) / ((performance.now() - w0) / 1000), gaps = AE.ph.gaps(), rate = AE.ph.rate; document.querySelector('#aePlay').click(); await sleep(300);
      return { pace, gaps, rate, speed: Transport.rate };
    });
    ok(tag + 'the Audio Editor plays at normal speed with the preview left at 0.5×, with no gap', Math.abs(ae.pace - 1) < 0.06 && ae.gaps === 0 && ae.rate === 1 && ae.speed === 0.5, 'pace ' + ae.pace.toFixed(3) + ', gaps ' + ae.gaps);
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})();
