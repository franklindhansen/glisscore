// Double-clicking a video marker to reset it reads as one motion: the marker keeps its place in Fit view, the audio slides to it, and nothing draws from the final value on the first frame.
// Run through: zsh tests/run-all.sh timeline-reset-glide
const { chromium } = require('playwright-core'), fs = require('fs'), os = require('os'), path = require('path'), { PDFDocument } = require('../vendor/pdf-lib.min.js');
const ok = (name, pass, info = '') => console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
const K = '__keyframes';
(async () => {
  const doc = await PDFDocument.create(); for (let i = 0; i < 8; i++) doc.addPage([612, 792]);
  const pdf = path.join(os.tmpdir(), 'kf-reset-glide.pdf'); fs.writeFileSync(pdf, await doc.save());
  const sr = 8000, n = sr * 60, wav = Buffer.alloc(44 + n); wav.write('RIFF', 0); wav.writeUInt32LE(36 + n, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) wav[44 + i] = 128 + Math.round(60 * Math.sin(i / 20));
  const aud = path.join(os.tmpdir(), 'kf-reset-glide.wav'); fs.writeFileSync(aud, wav);
  const b = await chromium.launch(); const errs = [];
  const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(60000); p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0'); await p.setInputFiles('#pdfIn', pdf); await p.setInputFiles('#audioIn', aud);
  await p.waitForFunction(K => window[K].S.pdf && window[K].S.audio && window[K].S.audio.duration > 50, K, { timeout: 60000 }); await p.waitForTimeout(800);

  const setup = async (which, zoom) => {
    await p.evaluate(K => { const k = window[K]; k.S.vStart = 0; k.S.vEndSet = null; k.S.fitMode = true; k.layoutTimeline && k.layoutTimeline(); }, K); await p.waitForTimeout(300);
    if (zoom) { await p.evaluate(Z => { const z = document.querySelector('#zoom'); z.value = Z; z.dispatchEvent(new Event('input', { bubbles: true })); }, zoom); await p.waitForTimeout(300); }
    await p.evaluate(([K, W]) => { const k = window[K]; if (W === 'start') k.S.vStart = -4; else k.S.vEndSet = k.S.audio.duration + 4; k.onTrimChanged && k.onTrimChanged(); k.layoutTimeline && k.layoutTimeline(); k.TL.staticDirty = true; }, [K, which]); await p.waitForTimeout(900);
  };
  const run = async (tag, which, zoom) => {
    await setup(which, zoom);
    const g = await p.evaluate(([K, W]) => { const k = window[K], q = k.TL.canvas.getBoundingClientRect(); return { l: q.left, y: q.top + k.TL.trackY + k.TL.trackH / 2, x: k.t2x(W === 'start' ? k.S.vStart : k.S.vEndSet), pre: k.t2x(W === 'start' ? 0 : k.S.audio.duration), fit: k.S.fitMode }; }, [K, which]);
    await p.evaluate(([K, W]) => { const k = window[K]; window.__r = []; const t0 = performance.now(); (function f() { const gt = k.TL.glideT, mk = gt ? (W === 'start' ? gt.s : gt.e) : W === 'start' ? k.S.vStart : (k.S.vEndSet == null ? k.S.audio.duration : k.S.vEndSet); window.__r.push([performance.now() - t0, k.t2x(mk), k.t2x(W === 'start' ? 0 : k.S.audio.duration), k.TL.canvas.getContext('2d').getImageData(0, 0, Math.round(k.TL.vw * (devicePixelRatio || 1)), Math.round(k.TL.rulerH * (devicePixelRatio || 1))).data.reduce((a, v, i) => (i % 97 === 0 ? (a * 31 + v) | 0 : a), 7)]); if (performance.now() - t0 < 2600) requestAnimationFrame(f); })(); }, [K, which]);
    await p.mouse.dblclick(g.l + g.x, g.y); await p.waitForTimeout(2800);
    const r = await p.evaluate(() => window.__r), st = await p.evaluate(([K, W]) => { const k = window[K]; return W === 'start' ? k.S.vStart : k.S.vEndSet; }, [K, which]);
    const moving = r.filter(f => Math.abs(f[1] - g.x) > 0.5 || Math.abs(f[2] - g.pre) > 0.5), first = r.find(f => f[0] > 0) || r[0];
    const aud0 = r.map(f => f[2]), mk0 = r.map(f => f[1]);
    const lastA = aud0[aud0.length - 1], lastM = mk0[mk0.length - 1];
    ok(tag + ': the marker is back home', which === 'start' ? st === 0 : st == null, String(st));
    ok(tag + ': the audio and the marker meet when it ends', Math.abs(lastA - lastM) < 1.5, JSON.stringify({ lastA, lastM }));
    if (g.fit && zoom == null) {
      const span = a => Math.max(...a) - Math.min(...a);
      ok(tag + ': in Fit the marker keeps its place while the audio slides to it', Math.abs(mk0[1] - g.x) < 3 && Math.abs(aud0[1] - g.pre) < 40, JSON.stringify({ mk: Math.round(mk0[1]), x: Math.round(g.x), a: Math.round(aud0[1]), pre: Math.round(g.pre), span: Math.round(span(aud0)) }));
    }
    const steps = aud0.slice(1).map((v, i) => Math.abs(v - aud0[i])).concat(mk0.slice(1).map((v, i) => Math.abs(v - mk0[i])));
    ok(tag + ': the glide moves in small steps with no jump', Math.max(...steps) < 120 && r.length > 20, JSON.stringify({ step: Math.round(Math.max(...steps)), frames: r.length }));
    const ruler = new Set(r.slice(0, 6).map(f => f[3]));
    ok(tag + ': the ruler does not jump on the first frame', ruler.size <= 6, String(ruler.size));
  };
  await run('Fit, start', 'start', null); await run('Fit, end', 'end', null);
  await run('Zoomed in, start', 'start', 40); await run('Zoomed in, end', 'end', 40);
  ok('No page errors', errs.length === 0, errs.join(' | '));
  await b.close();
})();
