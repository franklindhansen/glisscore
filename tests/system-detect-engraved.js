// Systems on engraved pages: systems whose staves are joined by a left system line and bar lines that break at text, a thin final bar line, slurs and brackets above the top staff,
// dynamics below the bottom one, and text around the system that must go in the selection (tempo, expression, rehearsal marks, measure numbers, dynamics) or stay out (page number, title, header, footer).
// Fixtures are drawn here with pdf-lib. A line marked TODO is a case today's finder gets wrong (printed with the reason it split or stopped); the suite stays green until the fix turns it into a plain check.
// With LOOKALIKE_PDF set to a local three-page picture of the orchestral and voice-and-piano systems, its splits are shown the same way (skipped without it).
// Run with the app served on port 8123:  NODE_PATH=$HOME/keyframes-tests/node_modules node tests/system-detect-engraved.js
const { chromium } = require('playwright-core');
const { PDFDocument, StandardFonts, degrees, rgb } = require('../vendor/pdf-lib.min.js');
const fs = require('fs');
const PW = 595, PH = 842, DOT = PW / 1600, D = 5.5, EPS = 0.01 * DOT;
// the assertions known to fail on today's finder (their text), printed as TODO until the fix lands
const TODO = new Set([]);
const out = (tag, name, info) => console.log(tag + ' ' + name + (info ? ' — ' + info : ''));
const chk = (name, pass, info = '', diag = '') => out(pass ? 'PASS' : TODO.has(name) ? 'TODO' : 'FAIL', name, pass ? '' : info + (diag ? '  ' + diag : ''));
const r1 = v => Math.round(v * 100) / 100;
const fmt = r => '[' + r.map(r1).join(',') + ']';

(async () => {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), cases = [];
  // a case: one page. draw(pg, h) draws it; systems: for each system its ink box [l, t, r, b] in points and the rects that must be inside; out: rects that must be outside every selection
  const mk = (name, systems, out, fn) => {
    const pg = doc.addPage([PW, PH]), y = v => PH - v, black = rgb(0, 0, 0);
    const h = {
      line: (x0, y0, x1, y1, t = 0.6) => pg.drawLine({ start: { x: x0, y: y(y0) }, end: { x: x1, y: y(y1) }, thickness: t, color: black }),
      staff: (x0, x1, top) => { for (let j = 0; j < 5; j++) h.line(x0, top + j * D, x1, top + j * D, 0.6); },
      // text with its ink rect: top (the rect's top edge) or bottom given; letters without descenders, so the rect is the ink
      text: (s, x, edge, size, from) => { const w = font.widthOfTextAtSize(s, size), a = 0.73 * size, top = from === 'bottom' ? edge - a : edge; pg.drawText(s, { x, y: y(top + a), size, font, color: black }); return [x, top, x + w, top + a]; },
      note: (x, ty, k) => pg.drawEllipse({ x, y: y(ty + (1 + k % 7) * D / 2), xScale: 3.2, yScale: 2.4, color: black }),          // a notehead inside the staff, so it adds no ink beyond the lines
      pg, y
    };
    fn(h); cases.push({ name, systems, out: out || [] });
  };
  const barSeg = (h, x, segs, t = 0.7) => segs.forEach(([a, b]) => h.line(x, a, x, b, t));

  // (a) five staves: a bracket, a left system line, bar lines broken by dynamics and "div." text, and a thin final bar line
  mk('a: five staves, a bracket, broken bar lines, a thin final bar line', [{ ink: [58 - 1.25, 150 - 0.3, 541 + 0.35, 150 + 275 + 22 + 0.3], inn: [] }], [], h => {
    const T = k => 150 + [0, 55, 110, 220, 275][k], bot = T(4) + 4 * D;          // the gap before the cello is 16 staff spaces
    for (let k = 0; k < 5; k++) { h.staff(70, 541, T(k)); for (let q = 0; q < 6; q++) h.note(100 + q * 70, T(k), (q + k) % 5); }
    h.line(58, T(0), 58, bot, 2.5); h.line(70.4, T(0), 70.4, bot, 0.8);
    [200, 340, 480].forEach((x, i) => { for (let k = 0; k < 5; k++) { const a = T(k), b = a + 4 * D; barSeg(h, x, [[a, b]]); if (k < 4) { const g0 = b, g1 = T(k + 1); if ((k + i) % 2) barSeg(h, x, [[g0, g0 + 6], [g1 - 6, g1]]); else barSeg(h, x, [[g0, g1]]); } } });
    h.text('div.', 210, T(1) + 4 * D + 8, 7, 'top'); h.text('mf', 350, T(2) + 4 * D + 8, 8, 'top');
    h.line(541.05, T(0), 541.05, bot, 0.7);
  });

  // (b) a voice staff with two lyric lines over a grand staff, joined by a left system line; bar lines stop at the lyrics
  const lyr = [];
  mk('b: voice staff with two lyric lines over a grand staff', [{ ink: [56.75, 140 - 0.3, 541.35, 140 + 22 + 82.5 + 22 + 27.5 + 22 + 0.3], inn: lyr }], [], h => {
    const V = 140, G1 = V + 4 * D + 15 * D, G2 = G1 + 4 * D + 5 * D, bot = G2 + 4 * D;
    h.staff(70, 541, V); h.staff(70, 541, G1); h.staff(70, 541, G2);
    h.line(70.4, V, 70.4, bot, 0.8); h.line(58, G1, 58, bot, 2.5);
    [200, 340, 480, 541.05].forEach(x => { barSeg(h, x, [[V, V + 4 * D], [G1, bot]]); });
    for (let q = 0; q < 6; q++) h.note(100 + q * 70, V, q % 5);
    for (let q = 0; q < 10; q++) { h.text('la', 90 + q * 45, V + 4 * D + 14, 8, 'top'); lyr.push(h.text('oh', 90 + q * 45, V + 4 * D + 26, 8, 'top')); }
  });

  // (c) tuplet brackets above the top staff (held by stems), a hairpin and dynamics under the bottom staff
  const cIn = [];
  mk('c: brackets above, hairpin and dynamics below', [{ ink: [58 - 1.25, 288.75 - 0.3, 541.35, 422.3], inn: cIn }], [], h => {
    const A = 330, B = A + 4 * D + 5 * D, bot = B + 4 * D;
    h.staff(70, 541, A); h.staff(70, 541, B); h.line(70.4, A, 70.4, bot, 0.8); h.line(58, A, 58, bot, 2.5); [200, 340, 480, 541.05].forEach(x => barSeg(h, x, [[A, bot]]));
    for (let q = 0; q < 6; q++) { h.note(100 + q * 70, A, q % 5); h.note(100 + q * 70, B, (q + 2) % 5); }
    const br = (x0, x1, up) => { const yb = A - up * D; [x0, (x0 + x1) / 2, x1].forEach(x => h.line(x, yb, x, A, 0.6)); h.line(x0, yb, x1, yb, 0.6); cIn.push([x0, yb - 0.3, x1, yb + 0.3]); };
    br(150, 200, 7.5); br(300, 350, 5);
    const hy = bot + 3 * D; h.line(150, hy, 230, hy - 4, 0.6); h.line(150, hy, 230, hy + 4, 0.6); cIn.push([150, hy - 4.3, 230, hy + 4.3]);
    cIn.push(h.text('mf', 260, bot + 2.2 * D, 9, 'top'));
  });

  // (d) a thin final bar line at a half-pixel offset (three solo staves: a page with a single staff is too little music for the finder to frame)
  mk('d: a thin final bar line at a half-pixel offset', [0, 1, 2].map(k => ({ ink: [60, 300 + 60.5 * k - 0.3, 1450.95 * DOT, 300 + 60.5 * k + 4 * D + 0.3], inn: [] })), [], h => {
    for (let k = 0; k < 3; k++) { const T = 300 + 60.5 * k; h.staff(60, 1450 * DOT, T); for (let q = 0; q < 6; q++) h.note(100 + q * 70, T, q % 5); h.line(1450.5 * DOT, T, 1450.5 * DOT, T + 4 * D, 0.9 * DOT); }
  });

  // (d2) faded scan: every staff line is broken into pieces with gaps between them, none long enough to count alone
  mk('d2: staff lines broken by gaps are still found', [0, 1, 2].map(k => ({ ink: [60, 300 + 60.5 * k - 0.3, 1450.95 * DOT, 300 + 60.5 * k + 4 * D + 0.3], inn: [] })), [], h => {
    for (let k = 0; k < 3; k++) { const T = 300 + 60.5 * k; for (let j = 0; j < 5; j++) for (let x = 60; x < 1450 * DOT; x += 100 * DOT) h.line(x + (j % 2) * 7 * DOT, T + j * D, Math.min(x + 70 * DOT, 1450 * DOT), T + j * D, 0.6); for (let q = 0; q < 6; q++) h.note(100 + q * 70, T, q % 5); h.line(1450.5 * DOT, T, 1450.5 * DOT, T + 4 * D, 0.9 * DOT); }
  });

  // (d3) a bowed scan with a narrow tear through all three grand staves
  const bow = x => 22 * ((x - 300) / 240) ** 2;
  mk('d3: bowed and torn grand staves', [155, 340, 525].map(top => ({ ink: [59.6, top - 0.3, 540.4, top + 13 * D + 22.3], inn: [] })), [], h => {
    for (const top of [155, 340, 525]) {
      for (const staff of [top, top + 9 * D]) {
        for (let j = 0; j < 5; j++) {
          const y = staff + j * D;
          for (let x = 60; x < 540; x += 8) if (x < 292 || x >= 308) h.line(x, y + bow(x), x + 8, y + bow(x + 8));
        }
      }
      for (const x of [60, 200, 400, 540]) h.line(x, top + bow(x), x, top + 13 * D + bow(x), 0.8);
    }
    h.line(301, 90, 295, 690, 1.1);
  });

  // (e1) the distance and width rule, text that goes in (all inside the staff's width, within 4 staff spaces, outside the margin bands)
  const e1 = [], eTop = 300;
  mk('e1: tempo, expression, rehearsal mark, measure number, dynamics', [{ ink: [60, 0, 541, 0], inn: e1 }], [], h => {
    h.staff(60, 541, eTop); for (let q = 0; q < 6; q++) h.note(100 + q * 70, eTop, q % 5);
    const t = eTop - 0.3, b = eTop + 4 * D + 0.3;
    e1.push(h.text('Moderato', 90, t - 2 * D, 10, 'bottom'), h.text('dolce', 200, t - 3 * D, 9, 'bottom'), h.text('110', 66, t - 1.2 * D, 7, 'bottom'), h.text('ah', 450, t - 3.8 * D, 9, 'bottom'),
      h.text('mf', 120, b + 2 * D, 9, 'top'), h.text('cresc', 380, b + 3.8 * D, 9, 'top'));
    const rx = h.text('114', 300, t - 1.5 * D, 9, 'bottom'); h.pg.drawRectangle({ x: rx[0] - 2, y: h.y(rx[3] + 2), width: rx[2] - rx[0] + 4, height: rx[3] - rx[1] + 4, borderWidth: 0.6, borderColor: rgb(0, 0, 0) }); e1.push([rx[0] - 2.3, rx[1] - 2.3, rx[2] + 2.3, rx[3] + 2.3]);
  });

  // (e2) text that stays out: header, title, and page number in the top band (the top 3% of the page) close to the first system; a footer in the bottom band close to the last; text 4.3 staff spaces out; text past the staves' right end
  const e2out = [];
  mk('e2: header, title, page number, footer, far text, text past the end', [{ ink: [60, 0, 541, 0], inn: [] }, { ink: [60, 0, 541, 0], inn: [] }], e2out, h => {
    const T1 = 30, T2 = 789;
    h.staff(60, 541, T1); h.staff(60, 541, T2); for (let q = 0; q < 6; q++) { h.note(100 + q * 70, T1, q % 5); h.note(100 + q * 70, T2, q % 5); }
    e2out.push(h.text('Title', 100, 24, 12, 'bottom'), h.text('Header', 300, 24, 10, 'bottom'), h.text('7', 520, 24, 10, 'bottom'), h.text('Footer', 280, 818, 10, 'top'),
      h.text('Moderato', 100, T2 - 0.3 - 4.3 * D, 10, 'bottom'), h.text('ah', 548, T2 - 0.3 - D, 10, 'bottom'));
  });

  const plateOut = [], plateIn = [];
  mk('e3: an isolated plate number below the last system', [280, 610].map((top, k) => ({ ink: [60, top - 0.3, 541, top + 4 * D + 0.3], inn: k ? plateIn : [] })), plateOut, h => {
    h.staff(60, 541, 280);
    h.staff(60, 541, 610);
    for (let k = 0; k < 6; k++) { h.note(100 + k * 70, 280, k); h.note(100 + k * 70, 610, k); }
    plateIn.push(h.text('mf', 120, 635, 9, 'top'));
    plateOut.push(h.text('13333. 8.', 281, 650, 9, 'top'));
    plateOut.push(h.text('5', 525, 653, 5, 'top'));
  });

  // (f) separate solo staves that must stay apart (stems reach into the gap but never past its middle)
  mk('f: four separate solo staves', [0, 1, 2, 3].map(k => ({ ink: [60, 100 + 60.5 * k - 3 * D - 0.3, 541, 100 + 60.5 * k + 4 * D + 0.3], inn: [] })), [], h => {
    for (let k = 0; k < 4; k++) { const T = 100 + 60.5 * k; h.staff(60, 541, T); for (let q = 0; q < 8; q++) { h.note(90 + q * 55, T, q % 5); h.line(90 + q * 55 + 3, T + (1 + q % 5) * D / 2, 90 + q * 55 + 3, T - 3 * D, 0.6); } }
  });
  // (g) stems hanging below each staff into the gap, five staff spaces long, three from the next staff: two stems of one system hang past the middle of the gap: a system holds its own stems and never reaches up over the ones above it
  mk('g: stems hanging into the gap above the next system', [0, 1, 2].map(k => ({ ink: [60, 300 + 66 * k - 0.3, 541, 300 + 66 * k + 9 * D], inn: [], topMin: k ? 300 + 66 * (k - 1) + 9 * D : 0 })), [], h => {
    for (let k = 0; k < 3; k++) { const T = 300 + 66 * k; h.staff(60, 541, T); for (let q = 0; q < 2; q++) { h.note(300 + q * 120, T, q + 2); h.line(300 + q * 120 - 3, T + (1 + (q + 2) % 5) * D / 2, 300 + q * 120 - 3, T + 9 * D, 0.6); } }
  });
  // the real ink boxes of (e1) and (e2): staff and every text's ink
  const u = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  { const c = cases.find(c => c.name.startsWith('e1')); c.systems[0].ink = c.systems[0].inn.reduce(u, [60, eTop - 0.3, 541, eTop + 4 * D + 0.3]); }
  { const c = cases.find(c => c.name.startsWith('e2')); c.systems[0].ink = [60, 30 - 0.3, 541, 30 + 4 * D + 0.3]; c.systems[1].ink = [60, 789 - 0.3, 541, 789 + 4 * D + 0.3]; }

  const bytes = Buffer.from(await doc.save());
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(90000); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const open = async buf => { await p.goto('http://localhost:' + (process.env.PORT || 8123) + '/index.html?disk=0'); await p.setInputFiles('#pdfIn', { name: 'engraved.pdf', mimeType: 'application/pdf', buffer: buf }); await p.waitForFunction(() => S.pdf && S.pdf.keep.length, null, { timeout: 60000 }); await p.waitForTimeout(800); };
  await open(bytes);
  const read = async i => p.evaluate(async i => { const r = await sysDetectPage(i), g = await sysDiagnose(i); return { s: r.systems.map(s => [s.left, s.top, s.right, s.bottom]), diag: g.diag }; }, i);
  const why = d => d ? 'pairs ' + JSON.stringify(d.pairs) + ' reach ' + JSON.stringify(d.systems.map(s => [r1(s.limUp * PH), r1(s.limDn * PH), s.stopUp, s.stopDn])) : '';
  const sel = s => [s[0] * PW, s[1] * PH, s[2] * PW, s[3] * PH];
  for (const [i, c] of cases.entries()) {
    const { s, diag } = await read(i), dg = why(diag), n = c.name.split(':')[0];
    chk(n + ': ' + c.systems.length + ' system' + (c.systems.length > 1 ? 's' : '') + ' found', s.length === c.systems.length, 'found ' + s.length, dg);
    if (s.length !== c.systems.length) continue;
    s.forEach((q, k) => {
      const r = sel(q), ink = c.systems[k].ink;
      const ok = r[0] <= ink[0] - DOT + EPS && r[1] <= ink[1] - DOT + EPS && r[2] >= ink[2] + DOT - EPS && r[3] >= ink[3] + DOT - EPS;
      chk(n + ': system ' + (k + 1) + ' edges clear the last ink by a dot', ok, 'selection ' + fmt(r) + ' ink ' + fmt(ink), dg);
      if (c.systems[k].topMin) chk(n + ': system ' + (k + 1) + ' starts below the stems above it', r[1] >= c.systems[k].topMin - EPS, 'selection starts at ' + r1(r[1]) + ', the stems above end at ' + r1(c.systems[k].topMin), dg);
      const miss = c.systems[k].inn.filter(t => !(r[0] <= t[0] && r[1] <= t[1] && r[2] >= t[2] && r[3] >= t[3]));
      if (c.systems[k].inn.length) chk(n + ': system ' + (k + 1) + ' holds its attached ink and text', !miss.length, miss.length + ' of ' + c.systems[k].inn.length + ' left out: ' + miss.map(fmt).join(' '), dg);
    });
    if (c.out.length) { const hit = c.out.filter(t => s.some(q => { const r = sel(q); return r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1]; })); chk(n + ': text that does not belong stays out', !hit.length, hit.length + ' of ' + c.out.length + ' taken in: ' + hit.map(fmt).join(' '), dg); }
  }

  // A dense scan tilted 0.8 degrees inside a black border: each grand staff is found.
  {
    const T = await PDFDocument.create(), pg = T.addPage([PW, PH]), y = v => PH - v, a = 0.8 * Math.PI / 180, cx = PW / 2, cy = PH / 2, black = rgb(0, 0, 0);
    const rot = (x, v) => [cx + (x - cx) * Math.cos(a) - (v - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (v - cy) * Math.cos(a)];
    const ln = (x0, v0, x1, v1, t) => { const p0 = rot(x0, v0), p1 = rot(x1, v1); pg.drawLine({ start: { x: p0[0], y: y(p0[1]) }, end: { x: p1[0], y: y(p1[1]) }, thickness: t, color: black }); };
    pg.drawRectangle({ x: 0, y: PH - 40, width: PW, height: 40, color: black }); pg.drawRectangle({ x: PW - 28, y: 0, width: 28, height: PH, color: black });          // the scanner's black border along the top and right
    const tops = [130, 300, 470, 640];
    tops.forEach(T0 => {
      const G2 = T0 + 9 * D, bot = G2 + 4 * D;
      for (const S0 of [T0, G2]) { for (let j = 0; j < 5; j++) ln(70, S0 + j * D, 520, S0 + j * D, 0.6); for (let q = 0; q < 14; q++) { const [ex, ev] = rot(90 + q * 30, S0 + (1 + q % 7) * D / 2); pg.drawEllipse({ x: ex, y: y(ev), xScale: 3.2, yScale: 2.4, color: black }); } }
      ln(70.4, T0, 70.4, bot, 0.8); ln(60, T0, 60, bot, 2.5); [190, 310, 430, 520].forEach(x => ln(x, T0, x, bot, 0.7));
    });
    const [lx, ly] = rot(35, tops[0] + 2 * D);
    const tf = await T.embedFont(StandardFonts.Helvetica);
    pg.drawText('Vc.', { x: lx, y: y(ly), font: tf, size: 11, rotate: degrees(-0.8), color: black });
    await open(Buffer.from(await T.save()));
    const r = await p.evaluate(async () => { S.set.systemLabels = false; const r = await sysDetectPage(0); return { n: r.systems.length, tilt: r.tilt, s: r.systems.map(s => [s.left, s.top, s.right, s.bottom]) }; });
    chk('tilted scan in a black border: 4 grand staves found, the tilt measured', r.n === 4 && Math.abs(Math.abs(r.tilt) - 0.8) < 0.15, JSON.stringify({ n: r.n, tilt: r.tilt }));
    const inkT = tops.map(T0 => { const c = [[60, T0], [520, T0], [60, T0 + 13 * D], [520, T0 + 13 * D]].map(([x, v]) => rot(x, v)); return [Math.min(...c.map(q => q[0])), Math.min(...c.map(q => q[1])), Math.max(...c.map(q => q[0])), Math.max(...c.map(q => q[1]))]; });
    const miss = r.n === 4 ? r.s.map(sel).filter((q, k) => !(q[0] <= inkT[k][0] + 1 && q[1] <= inkT[k][1] + 0.5 && q[2] >= inkT[k][2] - 0.5 && q[3] >= inkT[k][3] - 0.5)) : [];
    chk('tilted scan in a black border: each selection holds its whole tilted system on the page as it is', r.n === 4 && !miss.length, miss.map(fmt).join(' ') + ' ink ' + inkT.map(fmt).join(' '));
    const left = await p.evaluate(async () => { S.set.systemLabels = true; return (await sysDetectPage(0)).systems[0]?.left; });
    chk('labels: a name outside the music on a tilted scan is taken whole', left * PW <= lx + 0.5, 'selection starts at ' + r1(left * PW) + ', label at ' + r1(lx));
  }

  // Show system labels: names left of each system's staff
  {
    const L = await PDFDocument.create(), lf = await L.embedFont(StandardFonts.Helvetica), X0 = 120, tops = [120, 330, 540], D2 = D;
    const page = (names, extra) => {
      const pg = L.addPage([PW, PH]), y = v => PH - v, ln = (x0, y0, x1, y1, t) => pg.drawLine({ start: { x: x0, y: y(y0) }, end: { x: x1, y: y(y1) }, thickness: t, color: rgb(0, 0, 0) }), box = [];
      tops.forEach((T, k) => {
        for (let j = 0; j < 5; j++) ln(X0, T + j * D2, 541, T + j * D2, 0.6);
        ln(X0 - 0.3, T, X0 - 0.3, T + 4 * D2, 1.0); ln(X0 - 8, T, X0 - 8, T + 4 * D2, 2.2);          // the system line and a bracket
        for (let q = 0; q < 6; q++) pg.drawEllipse({ x: X0 + 40 + q * 70, y: y(T + (1 + q % 7) * D2 / 2), xScale: 3.2, yScale: 2.4, color: rgb(0, 0, 0) });
        const nm = names[k]; if (nm) { const w = lf.widthOfTextAtSize(nm[0], nm[2]); pg.drawText(nm[0], { x: nm[1], y: y(T + 2 * D2 + 0.37 * nm[2]), size: nm[2], font: lf, color: rgb(0, 0, 0) }); box.push([nm[1], T + 2 * D2 - 0.37 * nm[2], nm[1] + w, T + 2 * D2 + 0.37 * nm[2]]); } else box.push(null);
      });
      if (extra) extra(pg, y, lf); return box;
    };
    const b0 = page([['Violoncello', 55, 10], ['Vc.', 84, 10], ['Cb.', 88, 10]]);                                   // 0: full names on the first system, short ones on the later systems
    const b1 = page([['Violoncello', 55, 10], null, null]);                                                         // 1: names on the first system only
    const b2 = page([null, null, null], (pg, y, f) => { pg.drawText('12', { x: 25, y: y(tops[0] + 2 * D2 + 3), size: 10, font: f, color: rgb(0, 0, 0) }); pg.drawText('see note', { x: 22, y: y(tops[1] + 2 * D2 + 3), size: 9, font: f, color: rgb(0, 0, 0) }); });          // 2: a page number and a margin note beside a system, set apart
    const b3 = []; page([null, null, null], (pg, y, f) => tops.forEach((T, k) => { const s = String(109 + 5 * k), x = X0 - 14; pg.drawText(s, { x, y: y(T - 1.2 * D2), size: 7, font: f, color: rgb(0, 0, 0) }); b3.push(x); }));          // 3: a measure number above each system's top line, hanging left past the bracket
    page([null, null, null], (pg, y, f) => pg.drawText('261', { x: 53, y: y(tops[0] + 9), size: 30, font: f, color: rgb(0, 0, 0) }));
    await open(Buffer.from(await L.save()));
    await p.evaluate(() => { setPageLayout('system'); });
    const lefts = async () => p.evaluate(async () => { const o = []; for (let i = 0; i < 3; i++) { const r = await sysDetectPage(i); o.push(r.systems.map(s => s.left)); } return o; });
    const wait = async () => { await p.waitForFunction(() => !SYS.prog && S.pdf.keep.every(i => SYS.byPage.has(i)), null, { timeout: 60000 }); await p.waitForTimeout(300); };
    await wait();
    const on = await lefts(), out2 = []; const fr = (v) => v * PW;
    chk('labels: full names on the first system and short ones on later ones, every left edge reaches its names', on[0].length === 3 && on[0].every((l, k) => fr(l) <= b0[k][0] - DOT + EPS), JSON.stringify(on[0].map(l => r1(fr(l)))) + ' names at ' + JSON.stringify(b0.map(b => r1(b[0]))));
    chk('labels: names on the first system only, later systems take the leftmost labeled edge', on[1].length === 3 && on[1].every(l => Math.abs(l - on[1][0]) < 1e-6) && fr(on[1][0]) <= b1[0][0] - DOT + EPS, JSON.stringify(on[1].map(l => r1(fr(l)))));
    const m3 = await p.evaluate(async () => (await sysDetectPage(3)).systems.map(s => s.left));
    chk('labels: a measure number above the top staff that hangs past the bracket is taken whole', m3.length === 3 && m3.every((l, k) => fr(l) <= b3[k] - DOT + EPS), JSON.stringify(m3.map(l => r1(fr(l)))) + ' numbers at ' + JSON.stringify(b3));
    const large = await p.evaluate(async () => (await sysDetectPage(4)).systems[0]?.left);
    chk('labels: a large measure number beside the top staff is taken whole', fr(large) < 54, 'selection starts at ' + r1(fr(large)));
    chk('labels: a page number and a margin note set apart are never taken', on[2].length === 3 && on[2].every(l => fr(l) > X0 - 8 - 6 && fr(l) < X0 - 8), JSON.stringify(on[2].map(l => r1(fr(l)))));
    // off: every left edge is the attached-ink edge (the bracket)
    await p.evaluate(() => { document.querySelector('#systemLabels').click(); }); await wait();
    const off = await lefts();
    chk('labels: with the switch off every left edge is the attached-ink edge', off.every(pg => pg.length === 3 && pg.every(l => fr(l) > X0 - 8 - 6 && fr(l) < X0 - 8)), JSON.stringify(off.map(pg => pg.map(l => r1(fr(l))))));
    // toggling: one History step, a hand mark kept, the other pages found again; undo brings the names back
    await p.evaluate(() => { document.querySelector('#systemLabels').click(); }); await wait();
    await p.evaluate(() => { const r = SYS.byPage.get(1), list = r.systems.map(q => Object.assign({}, q)); list[0].left = 0.5; list[0].hx = 1; sysCommit(1, list); });
    await p.waitForTimeout(1500);
    const h0 = await p.evaluate(() => S.history.length);
    await p.evaluate(() => { document.querySelector('#systemLabels').click(); }); await wait();
    const st = await p.evaluate(() => ({ h: S.history.length, hand: SYS.byPage.get(1).systems[0].left, lab0: SYS.byPage.get(0).lab, lab1: SYS.byPage.get(1).lab, left0: SYS.byPage.get(0).systems[0].left, off: S.set.systemLabels, name: setStepNames({ systemLabels: true }, { systemLabels: false }).join() }));
    chk('labels: toggling is one History step named after the switch', st.h === h0 + 1 && st.name === 'Show system labels', JSON.stringify(st));
    chk('labels: a page with a hand-set edge keeps it when the switch is toggled, the others are found again', st.hand === 0.5 && st.lab0 === false && fr(st.left0) > X0 - 14 && fr(st.left0) < X0 - 8, JSON.stringify(st));
    await p.evaluate(() => { document.querySelector('#bUndo').click(); }); await wait();
    const un = await p.evaluate(() => ({ on: S.set.systemLabels, lab0: SYS.byPage.get(0).lab, left0: SYS.byPage.get(0).systems[0].left, hand: SYS.byPage.get(1).systems[0].left }));
    chk('labels: undo brings the names back and the hand-set edge stays', un.on === true && un.lab0 === true && fr(un.left0) <= b0[0][0] - DOT + EPS && un.hand === 0.5, JSON.stringify(un));
    // saved and restored; a file without the setting keeps the current value
    const sv = await p.evaluate(async () => { const t = buildExport('settings'); const has = /"systemLabels":\s*true/.test(t); S.set.systemLabels = false; const d = JSON.parse(t); delete d.settings.systemLabels; await importSettings(new File([JSON.stringify(d)], 's.txt')); const kept = S.set.systemLabels === false; await importSettings(new File([t], 's.txt')); return { has, kept, back: S.set.systemLabels === true }; });
    chk('labels: the setting is saved and restored, and a file without it keeps the current value', sv.has && sv.kept && sv.back, JSON.stringify(sv));
    // reopened work: the switch still finds its pages again
    await p.evaluate(async () => { for (let i = 0; i < S.pdf.slots.length; i++) await sysDetectPage(i); });
    await p.evaluate(() => { sysFromList(sysListClean(JSON.parse(JSON.stringify(sysToList())), S.pdf.slots.length)); }); await wait();          // what opening saved work does with its systems
    const before = await p.evaluate(() => ({ on: S.set.systemLabels, left: SYS.byPage.get(0).systems[0].left }));
    await p.evaluate(() => { document.querySelector('#systemLabels').click(); }); await wait();
    const after = await p.evaluate(() => ({ on: S.set.systemLabels, left: SYS.byPage.get(0).systems[0].left }));
    chk('labels: after saved work is opened, the switch still finds its pages again', before.on !== after.on && Math.abs(before.left - after.left) * PW > 5, JSON.stringify({ before, after }));
    // work saved before the finder noted how it found a page: pages nobody marked are found again, hand-marked ones stay
    const old = await p.evaluate(() => { const cut = l => l.map(e => { delete e.n; e.s = e.s.slice(0, 1); return e; }); const list = sysToList(), hand = list.find(e => !e.a), want = hand.s.length; sysFromList(sysListClean(cut(JSON.parse(JSON.stringify(list))), S.pdf.slots.length)); sysRenew(); return { hand: hand.p - 1, want }; });
    await wait();
    const renewed = await p.evaluate(h => ({ auto: SYS.byPage.get(0).systems.length, hand: SYS.byPage.get(h).systems.length }), old.hand);
    chk('labels: opened work from an earlier finder is found again, and a hand-marked page stays', renewed.auto === 3 && renewed.hand === 1, JSON.stringify({ old, renewed }));
    void b2; void out2;
  }

  // the local lookalike of the screenshots: one system per system drawn (page 1 orchestral, page 2 voice and piano, page 3 three stacked)
  const lk = process.env.LOOKALIKE_PDF;
  if (!lk || !fs.existsSync(lk)) out('PASS', 'lookalike skipped: LOOKALIKE_PDF is not set', '');
  else {
    await open(fs.readFileSync(lk));
    const want = [1, 1, 3];
    for (let i = 0; i < want.length; i++) { const { s, diag } = await read(i); chk('lookalike page ' + (i + 1) + ': ' + want[i] + ' system' + (want[i] > 1 ? 's' : ''), s.length === want[i], 'found ' + s.length + ' ' + JSON.stringify(s.map(q => [r1(q[1]), r1(q[3])])), why(diag)); }
  }
  chk('no page errors', errs.length === 0, errs.join('; '));
  await b.close();
})();
