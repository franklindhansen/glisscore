// Playback speed never resizes the picture: at every window size, the stage canvas is the same at 0.5×, 0.75×, 1×, and 1.25×, going up, going down, and back to 1×.
// Run with the app served on port 8123:  S=tests/fixtures NODE_PATH=$HOME/keyframes-tests/node_modules node tests/video-speed-canvas.js
const { chromium } = require('playwright-core'), { install: settle } = require('./lib/settle');
const FX = process.env.S || 'tests/fixtures';
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
(async () => {
  const b = await chromium.launch(), errs = [];
  await Promise.all([900, 640, 480].map(async h => {          // the three heights at once, each in its own page (every read waits for its page to settle, so the extra load cannot change a result)
    const p = await b.newPage({ viewport: { width: 1300, height: h } }); p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0');
    await p.setInputFiles('#pdfIn', FX + '/score.pdf'); await p.waitForFunction(() => S.pdf && S.pdf.keep.length > 0);
    await p.setInputFiles('#audioIn', FX + '/stereo.wav'); await p.waitForFunction(() => S.audio && (S.audio.buffer || S.audio.disk)); await p.waitForTimeout(1000); await p.evaluate(settle);
    const bad = [];          // each read waits for the page to settle (tests/lib/settle.js) rather than a set time
    for (let w = 520; w <= 1500; w += 10) {
      await p.setViewportSize({ width: w, height: h }); await p.evaluate(() => __settle(() => __boxes('#stageCanvas', '#stageWrap', '#stageStrip')));
      const seen = await p.evaluate(async () => {
        const c = document.querySelector('#stageCanvas') || stageCanvas, wrap = document.querySelector('#stageWrap'), out = [];
        for (const r of [1, 0.5, 1, 0.75, 1, 1.25, 0.5, 1.25, 0.75, 1]) { Transport.setRate(r); await __settle(() => __boxes('#stageCanvas', '#stageWrap', '#stageStrip')); out.push([r, c.style.width, c.style.height, wrap.style.paddingBottom, c.width, c.height].join('|')); }
        return out;
      });
      const base = seen[0].split('|').slice(1).join('|'), off = seen.filter(s => s.split('|').slice(1).join('|') !== base);
      if (off.length) bad.push(w + 'px: ' + base + ' vs ' + off[0]);
    }
    ok(h + 'px tall: the picture never changes size with the speed, at any width from 520 to 1500px', bad.length === 0, bad.slice(0, 4).join(' ; ') + (bad.length > 4 ? ' … ' + bad.length + ' widths' : ''));
    await p.close();
  }));
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
})();
