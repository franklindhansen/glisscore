'use strict';
const cssNum = (name, fallback) => { const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)); return v > 0 ? v : fallback; };
const EASE_GLIDE = 'cubic-bezier(.3,.8,.2,1)', EASE_OUT = 'cubic-bezier(.22,1,.36,1)', AE_TOOL_MS = cssNum('--ae-ms', 260), AE_MOVE_MS = cssNum('--ae-move', 400), AE_LIFT = cssNum('--ae-lift', 10), AE_NOTE_MS = cssNum('--ae-note-ms', 3000), TOAST_MS = cssNum('--toast-ms', 2800), TOAST_LONG_MS = cssNum('--toast-long-ms', 5000), TOAST_WORD_MS = cssNum('--toast-word-ms', 120);          // the site's two JS curves (EASE_OUT is the CSS --ease-out) and the length and lift of an Audio Editor switch (the CSS --ae-ms and --ae-lift, defined once in style.css)
/* the one level of anything that does not apply right now (--inactive in the stylesheet), for what is drawn on a canvas */
const INACTIVE = cssNum('--inactive', 0.45);
const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/* the one definition of a double-click or double-tap: two presses within this time and distance (a finger lands less exactly than a mouse) */
const DBL_MS = 450, DBL_PX = 6, DBL_TOUCH_PX = 30;
const DRAG_PX = 4;          // how far a press travels before it is a drag (less is a click): every drag on the timeline, the System selector, and the Audio Editor
const dblNear = (dt, dx, dy, type) => dt < DBL_MS && Math.hypot(dx, dy) < (type === 'touch' ? DBL_TOUCH_PX : DBL_PX);
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* a still copy of part of the page, for a motion that fades it out. It keeps no ids, and its choices lose their group names: a copied choice that shares a name
   with the real one joins its group, and putting the copy on the page then clears the real choice (every highlighted choice in the settings went blank this way) */
const stillCopy = el => { const c = el.cloneNode(true); c.removeAttribute('id'); c.querySelectorAll('[id]').forEach(n => n.removeAttribute('id')); c.querySelectorAll('input[name]').forEach(n => n.removeAttribute('name')); return c; };
/* gives the page a turn without a timer: timers are slowed to one a second in a hidden tab or frame, and a long job that waits on them crawls */
const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
const TIMEOUTS = { ensure: 30000, queue: 20000, flush: 180000, yield: 40, probe: 7000 };
let _yc = null; const _yq = [];
/* Lets the page breathe between frames. Raced against a timer so a lost message can never freeze an export. */
function yieldNow() {
  const viaChannel = new Promise(r => {
    if (!_yc) { _yc = new MessageChannel(); _yc.port1.onmessage = () => { const f = _yq.shift(); if (f) f(); }; }
    _yq.push(r); _yc.port2.postMessage(0);
  });
  return Promise.race([viaChannel, sleep(TIMEOUTS.yield)]);
}
function withTimeout(p, ms, label) {
  let id;
  return Promise.race([Promise.resolve(p), new Promise((_, rej) => { id = setTimeout(() => rej(new Error('Timed out after ' + Math.round(ms / 1000) + ' s while: ' + label)), ms); })]).finally(() => clearTimeout(id));
}
const LOG = { lines: [], t0: performance.now() };
function dbg(msg) {
  const line = '[' + ((performance.now() - LOG.t0) / 1000).toFixed(2) + 's] ' + msg;
  LOG.lines.push(line); if (LOG.lines.length > 2000) LOG.lines.shift();
  try { console.log(line); const d = document.getElementById('diagDlg'); if (d && !d.hidden) refreshLog(); } catch (e) {}
}
function refreshLog() { const t = document.getElementById('diagLog'); t.value = LOG.lines.join('\n'); t.scrollTop = t.scrollHeight; }
window.addEventListener('error', e => dbg('PAGE ERROR: ' + (e.message || e) + (e.filename ? ' (' + String(e.filename).split('/').pop() + ':' + e.lineno + ')' : '')));
window.addEventListener('unhandledrejection', e => dbg('UNHANDLED PROMISE ERROR: ' + ((e.reason && (e.reason.stack || e.reason.message)) || e.reason)));
/* The page's tokens for what is drawn on a canvas (the timeline, the Audio Editor's pictures): a size or corner from :root as a number, and a font from the type scale in the UI face.
   Sizes are the same in light and dark, so each is read once. A color comes from readColors instead, which reads it again when the theme changes. */
const cvTok = {};
const cvNum = n => n in cvTok ? cvTok[n] : (cvTok[n] = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(n)) || 0);
const cvFamily = () => 'family' in cvTok ? cvTok.family : (cvTok.family = getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim());
const cvFont = (k, w) => (w ? w + ' ' : '') + cvNum('--type-' + k) + 'px ' + cvFamily();
/* the ruler's time labels, shared by the video timeline and the Audio Editor so they match: the type is the page's axis size, and the baseline puts the digits in the middle of the ruler band (its height less the 1px floor line) */
const rulerFont = () => cvFont('axis');
const rulerLabelY = (c, h) => (h - 1) / 2 + c.measureText('0').actualBoundingBoxAscent / 2;
function fmt(t, dec = 1) {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(dec);
}

/* A slider whose default is the middle of its range (Balance, Width, a gain) catches there while it is dragged, the way Apple's sliders hold at a marked value: within 2% of the range of the
   middle it rests on the middle, and dragging further moves on. Only a drag catches; the arrow keys step through it. One rule for every slider, read from the slider's own default. */
const SLIDER_CATCH = 0.02;
let _slDrag = null;
document.addEventListener('pointerdown', e => { const r = e.target; _slDrag = r instanceof HTMLInputElement && r.type === 'range' ? r : null; }, true);
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => { _slDrag = null; }, true);
/* Space plays and pauses everywhere, and the arrows move the playhead, except on a control the person is using: a button, switch, or choice they reached with the keyboard keeps its own Space (a button clicked with the mouse was not reached that way, so Space still plays after it), and a slider or choice keeps the arrows. */
document.addEventListener('focusin', e => { try { e.target._kbd = e.target.matches(':focus-visible'); } catch (x) {} }, true);          // how a control got its focus, read when it did (a key press itself makes the ring show, so it cannot be asked later)
document.addEventListener('pointerdown', e => { if (e.target) e.target._kbd = false; }, true);
function ownsKey(e) {
  const t = e.target; if (!t || !t.matches) return false;
  if ((e.code === 'Space' || e.key === 'Enter') && t.matches('.csel-list li,[role=option],.combo-list li,.sp-item')) return true;          // a list's own item takes Space and Enter to choose it
  if (e.code === 'Space') return t.matches('button,a[href],input[type=checkbox],input[type=radio],[role=button],[role=switch]') && t._kbd === true;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return t.matches('input[type=range],input[type=radio]');
  return false;
}
function sliderDefault(r) {
  if (r.dataset.default != null && r.dataset.default !== '') return +r.dataset.default;
  return typeof DEFAULTS !== 'undefined' && typeof DEFAULTS[r.id] === 'number' ? DEFAULTS[r.id] : null;
}
document.addEventListener('input', e => {
  const r = e.target; if (r !== _slDrag) return;
  const lo = r.min === '' ? 0 : +r.min, hi = r.max === '' ? 100 : +r.max, d = sliderDefault(r);
  if (d == null) return;
  const hold = r.dataset.catch ? +r.dataset.catch : Math.abs(d - (lo + hi) / 2) <= 1e-9 ? (hi - lo) * SLIDER_CATCH : 0;          // a slider can ask for a hold at its default even when that is not the middle (the Fades length: data-catch, in the slider's own units)
  if (hold > 0 && +r.value !== d && Math.abs(+r.value - d) <= hold) r.value = d;
}, true);

/* names the joined recording for caches: its first file and a number that changes whenever its parts do */
const audTag = () => S.audio.name + '#' + (S.audio.ver || 0);
const audName = () => { const L = S.audio.srcs && S.audio.srcs.length > 1 && S.audio.parts && audLive(); return L && L.length ? S.audio.parts[L[0].j].n : S.audio.name; };          // the recording's name as people see it: the file of its first part (a part moved or removed changes it); audTag keeps the name it was loaded with

const peOf = (a, b) => a + ' / ' + b;          // a position or a count, said one way everywhere: "1 / 3" (the PDF Editor's bar's "3 / 3 selected" and the large view's page, and the audio chip's part)
