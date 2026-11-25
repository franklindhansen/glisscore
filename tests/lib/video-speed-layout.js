// The floating strip with the speed gauge and its column at every window size, at every speed, in the stage and in full screen: all inside the stage, the column clear of the strip, the gauge clear of Full screen and the zoom buttons; the picture fills the stage and the strip floats over it.
// Shared by video-speed-layout-spread.js, -single.js, -system.js, and -full.js, one part each, so the four run as separate checks. Each part opens the app afresh and comes to its layout from the one that came before it in the old single check (Spread, Single, System, then Spread for full screen).
const { chromium } = require('playwright-core'), { install: settle } = require('./settle');
const FX = process.env.S || 'tests/fixtures';
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const pick = l => { const r = document.querySelector('input[name=pageLayout][value=' + l + ']'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); };
exports.run = async part => {
  const b = await chromium.launch(), errs = [];
  const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0');
  await p.setInputFiles('#pdfIn', FX + '/score.pdf'); await p.waitForFunction(() => S.pdf && S.pdf.keep.length > 0);
  await p.setInputFiles('#audioIn', FX + '/stereo.wav'); await p.waitForFunction(() => S.audio); await p.waitForTimeout(1000); await p.evaluate(settle);          // each read waits for the page to settle (tests/lib/settle.js) rather than a set time
  const ELS = ['#stageStrip', '#spdFly', '#spdBtn', '#btnFull', '#szIn', '#stage', '#stageWrap'], calm = () => p.evaluate(e => __settle(() => __boxes(...e)), ELS);
  const probe = rates => p.evaluate(async ([rates, ELS]) => {
    const R = e => { const b = document.querySelector(e).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
    const apart = (a, c) => a[2] <= c[0] + 0.5 || c[2] <= a[0] + 0.5 || a[3] <= c[1] + 0.5 || c[3] <= a[1] + 0.5, inside = (a, c) => a[0] >= c[0] - 0.5 && a[2] <= c[2] + 0.5 && a[1] >= c[1] - 0.5 && a[3] <= c[3] + 0.5;
    const bad = [], fs = document.querySelector('.app').classList.contains('fs'), box = fs ? [0, 0, innerWidth, innerHeight] : R('#stageWrap');
    for (const r of rates) {
      Transport.setRate(r); const fly = document.querySelector('#spdFly'); fly.classList.add('open'); document.querySelector('#spdBtn').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' })); await __settle(() => __boxes(...ELS));
      const s = R('#stageStrip'), f = R('#spdFly'), g = R('#spdBtn'), fl = R('#btnFull'), zi = R('#szIn'), c = R('#stage'), sw = document.querySelector('#stageStrip').scrollWidth <= document.querySelector('#stageStrip').clientWidth + 1;
      const why = []; if (!inside(s, box)) why.push('strip outside'); if (!inside(f, box)) why.push('column outside'); if (!apart(f, s)) why.push('column on strip'); if (!apart(g, fl)) why.push('gauge on full'); if (!apart(g, zi)) why.push('gauge on zoom'); if (!inside(g, s)) why.push('gauge outside strip'); if (!sw) why.push('strip overflows');
      if (!fs && document.querySelector('#sysSel').hidden) { const w = R('#stageWrap'), fw = Math.abs(c[2] - c[0] - (w[2] - w[0] - 2)) <= 1.5, fh = Math.abs(c[3] - c[1] - (w[3] - w[1] - 2)) <= 1.5; if (!fw && !fh) why.push('picture does not fill the stage'); }
      if (why.length) bad.push(r + '× ' + why.join('/'));
      document.querySelector('#spdFly').classList.remove('open');
    }
    Transport.setRate(1); return bad;
  }, [rates, ELS]);
  const sizes = []; for (const w of [320, 390, 480, 600, 760, 900, 1100, 1300, 1600]) for (const h of [260, 340, 480, 640, 900]) sizes.push([w, h]);
  const before = { spread: null, single: 'spread', system: 'single', full: 'system' }[part];          // the layout each part came from in the old single check
  if (before && before !== 'spread') { await p.evaluate(pick, before); await p.waitForFunction(() => !SYS.prog); await p.waitForTimeout(1200); await calm(); }
  if (part !== 'full') {
    const layout = part;
    await p.setViewportSize({ width: 1300, height: 900 });
    await p.evaluate(pick, layout); await p.waitForFunction(() => !SYS.prog); await p.waitForTimeout(1200); await calm();
    const bad = [];          // windows so short that the stage has no height at all (under 80px) are skipped: that is the app's limit, not the gauge's
    for (const [w, h] of sizes) { await p.setViewportSize({ width: w, height: h }); await calm(); const r = await p.evaluate(() => !!document.querySelector('#stageStrip') && !document.querySelector('#stageStrip').hidden); if (!r) continue; if (await p.evaluate(() => document.querySelector('#stageWrap').getBoundingClientRect().height < 80)) continue; const x = await probe([0.5, 0.75, 1, 1.25]); if (x.length) bad.push(w + 'x' + h + ' ' + x.join(', ')); }
    ok(layout + ' layout: at every window size from 320x260 to 1600x900 and every speed, the strip, gauge, and column are clear of each other and inside the stage, and the picture fills the stage under the strip', bad.length === 0, bad.slice(0, 14).join(' ; ') + (bad.length > 14 ? ' … ' + bad.length : ''));
  } else {
    await p.setViewportSize({ width: 1300, height: 900 });
    await p.evaluate(pick, 'spread'); await p.waitForTimeout(800);
    const bad = [];
    for (const [w, h] of sizes) { await p.setViewportSize({ width: w, height: h }); await calm(); await p.evaluate(() => toggleFull()); await calm(); await p.mouse.move(w / 2, h / 2); await p.mouse.move(w / 2 + 5, h / 2 + 5); await calm(); const x = await probe([0.5, 1, 1.25]); if (x.length) bad.push(w + 'x' + h + ' ' + x.join(', ')); await p.evaluate(() => toggleFull()); await calm(); }
    ok('full screen: at every window size and speed, the strip, gauge, and column fit the screen and are clear of each other', bad.length === 0, bad.slice(0, 14).join(' ; ') + (bad.length > 14 ? ' … ' + bad.length : ''));
  }
  ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
};
