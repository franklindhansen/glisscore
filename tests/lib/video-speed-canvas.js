// Playback speed never resizes the picture: at every window size, the stage canvas is the same at 0.5×, 0.75×, 1×, and 1.25×, going up, going down, and back to 1×.
// Shared by video-speed-canvas-900.js, -640.js, and -480.js, one window height each, so the three run as separate checks.
// Each width is its own test (the size at 1× against every speed), so the widths are shared out among three pages that sweep at once. Most of the time goes on waiting for the speed strip's own width change to finish, so the pages barely load the machine, and every read still waits for its page to settle.
const { chromium } = require('playwright-core'), { install: settle } = require('./settle');
const FX = process.env.S || 'tests/fixtures';
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
exports.run = async h => {
  const b = await chromium.launch(), errs = [], widths = [];
  for (let w = 520; w <= 1500; w += 10) widths.push(w);
  const share = [0, 1, 2].map(k => widths.filter((w, i) => i % 3 === k));          // every third width to each page, so each page sweeps the whole range in larger steps
  const found = await Promise.all(share.map(async ws => {
    const p = await b.newPage({ viewport: { width: 1300, height: h } }); p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0');
    await p.setInputFiles('#pdfIn', FX + '/score.pdf'); await p.waitForFunction(() => S.pdf && S.pdf.keep.length > 0);
    await p.setInputFiles('#audioIn', FX + '/stereo.wav'); await p.waitForFunction(() => S.audio && (S.audio.buffer || S.audio.disk)); await p.waitForTimeout(1000); await p.evaluate(settle);
    const bad = [];          // each read waits for the page to settle (tests/lib/settle.js) rather than a set time
    for (const w of ws) {
      await p.setViewportSize({ width: w, height: h }); await p.evaluate(() => __settle(() => __boxes('#stageCanvas', '#stageWrap', '#stageStrip')));
      const seen = await p.evaluate(async () => {
        const c = document.querySelector('#stageCanvas') || stageCanvas, wrap = document.querySelector('#stageWrap'), out = [];
        for (const r of [1, 0.5, 1, 0.75, 1, 1.25, 0.5, 1.25, 0.75, 1]) { Transport.setRate(r); await __settle(() => __boxes('#stageCanvas', '#stageWrap', '#stageStrip')); out.push([r, c.style.width, c.style.height, wrap.style.paddingBottom, c.width, c.height].join('|')); }
        return out;
      });
      const base = seen[0].split('|').slice(1).join('|'), off = seen.filter(s => s.split('|').slice(1).join('|') !== base);
      if (off.length) bad.push([w, w + 'px: ' + base + ' vs ' + off[0]]);
    }
    await p.close(); return bad;
  }));
  const bad = found.flat().sort((a, c) => a[0] - c[0]).map(x => x[1]);
  ok(h + 'px tall: the picture never changes size with the speed, at any width from 520 to 1500px', bad.length === 0, bad.slice(0, 4).join(' ; ') + (bad.length > 4 ? ' … ' + bad.length + ' widths' : ''));
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
};
