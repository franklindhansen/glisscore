// Critical shared helpers stay single-sourced across js/*.js: no inline duplicates of cache clears, music detection, or turn bounds.
// Run: zsh tests/run-all.sh shared-helpers
const fs = require('fs'), path = require('path');
const ok = (n, c, x) => console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : ''));
const ROOT = path.join(__dirname, '..', 'js');
const files = fs.readdirSync(ROOT).filter(f => f.endsWith('.js')).sort();

function scan(rx, allow) {
  const bad = [];
  for (const f of files) {
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    let fn = '';
    lines.forEach((line, idx) => {
      const m = /^(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/.exec(line);
      if (m) fn = m[1];
      if (rx.test(line) && !allow({ file: f, line, fn, num: idx + 1 })) {
        bad.push(f + ':' + (idx + 1) + (fn ? ' (' + fn + ')' : ''));
      }
    });
  }
  return bad;
}

const badCache = scan(
  /\b(?:VT|VTpending|PEA\.cache|PDF_MUSIC)\.clear\s*\(/,
  ({ file, line }) => file === 'pdf-handling.js' && /function pdfRenderCachesClear\s*\(/.test(line)
);
ok('PDF render cache clears go through pdfRenderCachesClear', badCache.length === 0, badCache.join(', '));

const badMusic = scan(
  /\bdetectSlotMusic\s*\(/,
  ({ file, line, fn }) =>
    (file === 'systems.js' && /async function detectSlotMusic\s*\(/.test(line)) ||
    (file === 'pdf-handling.js' && fn === 'ensureSlotWm') ||
    (file === 'pdf-editor.js' && fn === 'peWmEnsureMusic')
);
ok('On-demand music detection goes through ensureSlotWm or peWmEnsureMusic', badMusic.length === 0, badMusic.join(', '));

const badTurnHi = scan(
  /\bplacedAfter\b/,
  ({ file, fn }) => file === 'video-stage.js' && fn === 'turnHi'
);
ok('Turn upper-bound calculation goes through turnHi', badTurnHi.length === 0, badTurnHi.join(', '));
