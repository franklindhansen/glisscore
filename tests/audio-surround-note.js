// A surround file says it was mixed down to stereo whichever storage it is kept in: on the disk store as in memory, and it names the file when several are added.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/audio-surround-note.js
const { chromium } = require('playwright-core');
const { PDFDocument } = require('../vendor/pdf-lib.min.js');
const fs = require('fs');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const pay = (name, buffer) => ({ name, mimeType: 'audio/wav', buffer });
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 6; i++) { const pg = doc.addPage([612, 792]); pg.drawText('Page ' + (i + 1), { x: 200, y: 400, size: 40 }); }
  const pdf = Buffer.from(await doc.save());
  const surround = fs.readFileSync('tests/fixtures/surround.wav'), stereo = fs.readFileSync('tests/fixtures/stereo.wav');
  const b = await chromium.launch(); const errs = [];
  for (const disk of [1, 0]) {
    const path = disk ? 'on the disk store' : 'in memory';
    const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(30000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=' + disk);
    await p.setInputFiles('#pdfIn', { name: 'six.pdf', mimeType: 'application/pdf', buffer: pdf }); await p.waitForFunction(() => S.pdf && S.spreads.length === 4);
    await p.setInputFiles('#audioIn', [pay('surround.wav', surround)]); await p.waitForFunction(() => S.audio && S.audio.srcs && !document.body.classList.contains('busy'), null, { timeout: 30000 });
    await p.waitForTimeout(400);
    const t1 = await p.evaluate(() => document.querySelector('#toast').textContent);
    ok('a surround file says it was mixed down to stereo (' + path + ')', /6 channels mixed down to stereo\./.test(t1) && !!(await p.evaluate(() => S.audio.disk)) === !!disk, t1);
    await p.setInputFiles('#audioIn', [pay('surround.wav', surround), pay('stereo.wav', stereo)]); await p.waitForFunction(() => S.set.parts.length === 2 && !document.body.classList.contains('busy'), null, { timeout: 30000 });
    await p.waitForTimeout(400);
    const t2 = await p.evaluate(() => document.querySelector('#toast').textContent);
    ok('with several files, the note names the surround file (' + path + ')', /In surround\.wav:/.test(t2) && /6 channels mixed down to stereo\./.test(t2), t2);
    await p.close();
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
