// Changing the playback speed while the video starts before the audio (a lead-in): the music starts exactly when the playhead reaches the audio's start, at the new speed, not at the speed it had when Play was pressed.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/video-speed-lead-in.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const { wavFile } = require('./lib/wav.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const SR = 44100, tone = (n, freq) => wavFile(n, { sr: SR, ch: 1, sec: 6, freq, amp: 0.5 });
const pay = f => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save());
  const b = await chromium.launch(); const errs = [];
  for (const disk of [1, 0]) {
    const path = disk ? 'on the disk store' : 'in memory';
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    await p.setInputFiles('#audioIn', [pay(tone('A.wav', 440))]); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 });
    await p.waitForFunction(() => !S.audio.disk || S.audio.tp, null, { timeout: 30000 }); await p.waitForTimeout(800);
    await p.evaluate(() => { S.vStart = -6; S.time = -6; stageDirty = true; updateTimeUI(true); }); await p.waitForTimeout(300);
    await p.evaluate(() => { Transport.setRate(1); Transport.play(); }); await p.waitForTimeout(1000);
    await p.evaluate(() => Transport.setRate(0.5));
    // the playhead, sampled until the sound begins: the last reading before it began is the playhead's place when the music started, and the first one after is the same place
    const r = await p.evaluate(() => new Promise(res => { const seen = []; const iv = setInterval(() => { const t = Transport.now(); if (Transport.dh) { clearInterval(iv); res({ before: seen[seen.length - 1], first: t }); } else seen.push(t); }, 4); setTimeout(() => { clearInterval(iv); res({ before: seen[seen.length - 1], first: NaN }); }, 15000); }));
    ok('after a speed change in a lead-in, the music starts when the playhead reaches the audio (' + path + ')', r.before > -0.2 && r.before < 0.2 && Math.abs(r.first - r.before) < 0.15, 'playhead ' + r.before + 's, then ' + r.first + 's when the sound began');
    await p.waitForTimeout(600);
    const a = await p.evaluate(() => Transport.now()); await p.waitForTimeout(500); const c = await p.evaluate(() => Transport.now());
    ok('the playhead moves on from there with no jump (' + path + ')', c - a > 0.1 && c - a < 0.5 && a > -0.3, a.toFixed(2) + ' → ' + c.toFixed(2));
    await p.evaluate(() => Transport.pause()); await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
