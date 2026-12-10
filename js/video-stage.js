'use strict';
/* ====================================================================
   Transport (play / pause / seek)
   ==================================================================== */
let fadeLookAt = NaN;          // the time you last scrubbed to, or where playback ended: the paused preview shows the fade under the playhead there, and the full picture anywhere else
const Transport = {
  playing: false, t0: 0, off: 0, src: null, rate: 1,          // rate: the playback speed (1 is normal); it is only for the preview, and the export never reads it
  now() {
    if (!this.playing) return S.time;
    if (S.audio) {          // the player's own count of frames played, and the clock once it has played to its end (the video can run on past the sound)
      const h = this.dh, ct = actx.currentTime;
      if (h) { const t = h.frame() / h.sr; if (h.ended()) { if (!this.endAt) this.endAt = { ct, t }; return this.endAt.t + (ct - this.endAt.ct) * this.rate; } return t; }
      return this.off < 0 ? Math.min(0, this.off + (ct - this.t0) * this.rate) : this.off;          // before the first sound is ready, or while waiting for the audio to begin
    }
    return this.off + (performance.now() - this.t0) / 1000 * this.rate;
  },
  /* the playback speed. While it plays, the clock carries on from the same moment; with sound, the player moves to the new pace from the same place in the recording (a short crossfade, no gap), and
     the clock follows the player. Nothing else reads it: the export always runs at normal speed */
  setRate(r) {
    if (r === this.rate) return;
    let leadIn = false;          // before the audio starts, its start is due again at the new pace (the time left to the audio's start, read at the new speed)
    if (this.playing) {
      const t = this.now();
      if (!S.audio) { this.off = t; this.t0 = performance.now(); }
      else if (!this.dh) { this.off = this.off < 0 ? t : this.off; this.t0 = actx.currentTime; leadIn = this.off < 0; }
      else if (this.dh.ended()) this.endAt = { ct: actx.currentTime, t };
      else this.dh.speed(r, Math.round(this.dh.sr * 0.15)).catch(e => { if (e !== STALE) dbg('Playback speed failed: ' + (e && e.message || e)); });
    }
    this.rate = r; speedUI();
    if (leadIn) this.soundStart(ensureCtx(), this.off);          // a new start for the sound: the earlier one waits for the old pace and is dropped (its token has changed)
  },
  async play() {
    if (this.playing || !S.pdf) return;
    if (S.time >= vEnd() - 0.05) S.time = S.vStart;
    if (S.audio) {
      const ac = ensureCtx();
      if (ac.state !== 'running') { try { await ac.resume(); } catch (e) {} }
      if (!S.audio.disk) { try { await fxGet(soundSet().fx); } catch (e) { dbg('Processing failed: ' + (e && e.message || e)); } }
      if (this.playing || !S.audio) return;
      this.src = ac.createGain(); this.gain = ac.createGain(); { const gt = ac.currentTime; this.gain.gain.setValueAtTime(0, gt); this.gain.gain.setValueAtTime(0, gt + 0.02); this.gain.gain.linearRampToValueAtTime(1, gt + 0.03); }          // the player makes the sound into this.src; eased in over a few milliseconds
      this.src.connect(this.gain); this.gain.connect(ac.destination);
      this.off = S.time; this.t0 = ac.currentTime;
      this.soundStart(ac, S.time);
    } else { this.off = S.time; this.t0 = performance.now(); }
    this.playing = true; updatePlayIcon();
  },
  /* the player makes the sound, from memory or from the disk store (there with the tools on it), with the volume, the fades and the limiter worked out inside it, and hands it to this.src.
     Before the audio starts (time below 0) it is started when its turn comes */
  async soundStart(ac, t) {
    const tok = this.tok = (this.tok || 0) + 1; this.dh = null; this.endAt = null;
    try {
      if (t < 0) { await new Promise(r => setTimeout(r, -t * 1000 / this.rate)); if (this.tok !== tok) return; t = 0; }
      const v = this.lvl = soundFadeAt(t) * audioGain(), o = { ease: true, rate: this.rate, init: Object.assign({ gain: v, now: true }, limOn(soundSet()) ? { lim: { on: true, ceil: LIM_CEIL - LIM_GUARD, tp: TP_H } } : {}) };          // a loudness target with the limiter on: the sound goes through the limiter on its way out
      let h; if (S.audio.disk) { DISK.fxUse(soundSet().fx); h = await DISK.play(ac, Math.floor(t * S.audio.sr), this.src, Object.assign({ fx: true }, o)); } else h = await soundPlay(ac, memSound(ac, outBuf()), Math.floor(t * ac.sampleRate), this.src, o);
      if (this.tok !== tok) { h.stop(); return; }
      this.dh = h; if (h.rate !== this.rate) h.speed(this.rate, Math.round(h.sr * 0.15)).catch(() => {});          // the speed was changed while the player was starting
    } catch (e) { if (this.tok === tok && e !== STALE) { console.error(e); this.pause(); toast(tx('ae.playfail') + ' ' + (e && e.message || ''), 'long'); } }
  },
  pause() {
    if (!this.playing) return;
    S.time = clamp(this.now(), S.vStart, vEnd());
    this.tok = (this.tok || 0) + 1;
    const o = { dh: this.dh, src: this.src, gain: this.gain };          // the sound is eased out over a few milliseconds before it is cut, so a jump to another spot does not click
    this.dh = null; this.src = null; this.gain = null;
    const cut = () => {
      if (o.dh) { try { o.dh.stop(); } catch (e) {} }
      if (o.src) { try { o.src.disconnect(); } catch (e) {} }
      if (o.gain) { try { o.gain.disconnect(); } catch (e) {} }
    };
    if (o.gain) { try { const ct = o.gain.context.currentTime, g = o.gain.gain; g.cancelScheduledValues(ct); g.setValueAtTime(g.value, ct); g.linearRampToValueAtTime(0, ct + 0.01); } catch (e) {} setTimeout(cut, 40); } else cut();
    this.playing = false; updatePlayIcon(); stageDirty = true; TL.overlayDirty = true;
  },
  toggle() { if (typeof sysBusy === 'function' && sysBusy()) return; this.playing ? this.pause() : this.play(); },
  seek(t) {
    t = clamp(t, S.vStart, vEnd());
    fadeLookAt = NaN;          // a jump is not a scrub: the paused picture is the full one
    if (this.playing) { this.pause(); S.time = t; this.play(); } else S.time = t;
    stageDirty = true; TL.overlayDirty = true; updateTimeUI(true);
  }
};
function updatePlayIcon() {
  $('#playIcon').innerHTML = Transport.playing ? '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>' : '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>';
  $('#bPlay').setAttribute('aria-label', Transport.playing ? 'Pause' : 'Play');
}

/* Playback speed: the gauge in the floating strip and the glass column of four choices above it (opened by hover or tap, like View's). The value shows on the gauge, with the pressed look, once the speed is not 1× */
const SPEEDS = [0.5, 0.75, 1, 1.25];
function speedUI() {
  const r = Transport.rate, on = r !== 1, b = $('#spdBtn'), v = $('#spdVal'), name = 'Playback speed' + (on ? ': ' + r + '×' : '');
  b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.setAttribute('aria-label', name); b.title = name; if (on) v.textContent = r + '×';          // back at 1× the last value stays while it fades and the button folds over it
  b.style.width = on ? spdW(r) + 'px' : '';
  document.querySelectorAll('#spdFly button').forEach(x => x.setAttribute('aria-pressed', +x.dataset.rate === r ? 'true' : 'false'));
}
/* the gauge's width at a speed: its padding on both sides, the gauge, the gap, and the value */
function spdW(r) {
  const b = $('#spdBtn'), v = $('#spdVal');
  const was = v.textContent; v.textContent = r + '×'; v.style.maxWidth = 'none'; const w = v.offsetWidth; v.style.maxWidth = ''; v.textContent = was;
  return parseFloat(getComputedStyle(b).paddingLeft) * 2 + cvNum('--icon-s') + cvNum('--gap-snug') + w;
}
function speedBind() {
  const btn = $('#spdBtn'), fly = $('#spdFly'), wrap = $('#stageWrap'); let t = 0, mouse = false;
  const place = () => {          // centered over the gauge, just above the strip (measured from the box the column is placed in, border and all)
    const op = fly.offsetParent || wrap, w = op.getBoundingClientRect(), ox = w.left + op.clientLeft, oy = w.top + op.clientTop, ow = op.clientWidth, oh = op.clientHeight, s = $('#stageStrip').getBoundingClientRect(), b = btn.getBoundingClientRect(), gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gap-tight')) || 4;
    fly.classList.remove('row'); fly.style.top = 'auto'; fly.style.bottom = (oy + oh - s.top + gap) + 'px';
    const above = s.top - oy - gap; if (fly.offsetHeight > above) fly.classList.add('row');          // in a short window there is no height for a column above the strip: the four choices go side by side, and below the strip when even a row does not fit above it
    if (fly.offsetHeight > above && oy + oh - s.bottom - gap >= fly.offsetHeight) { fly.style.bottom = 'auto'; fly.style.top = (s.bottom - oy + gap) + 'px'; }
    const fw = fly.getBoundingClientRect().width; fly.style.left = clamp(b.left + b.width / 2 - ox - fw / 2, 0, Math.max(0, ow - fw)) + 'px';
  };
  const open = on => { clearTimeout(t); if (on) place(); fly.classList.toggle('open', on); btn.setAttribute('aria-expanded', on ? 'true' : 'false'); };
  const near = [btn, fly];
  near.forEach(el => { el.addEventListener('pointerenter', e => { mouse = e.pointerType === 'mouse'; if (mouse) open(true); }); el.addEventListener('pointerleave', () => { if (fly.classList.contains('open')) { clearTimeout(t); t = setTimeout(() => open(false), 150); } }); });
  const items = () => [...fly.querySelectorAll('button')];
  btn.addEventListener('click', e => {
    if (mouse && e.detail && fly.classList.contains('open') && btn.matches(':hover')) return;
    const on = !fly.classList.contains('open'); open(on);
    if (on && !e.detail) (items().find(b => b.getAttribute('aria-pressed') === 'true') || items()[0]).focus();          // opened from the keyboard: focus moves in, and the arrows step along
  });
  fly.addEventListener('keydown', e => { const k = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, g = items(), i = g.indexOf(document.activeElement); if (k && i >= 0) { e.preventDefault(); g[(i + k + g.length) % g.length].focus(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && fly.classList.contains('open')) { e.preventDefault(); e.stopPropagation(); open(false); if (fly.contains(document.activeElement)) btn.focus(); } }, true);
  fly.addEventListener('focusout', e => { if (fly.classList.contains('open') && !fly.contains(e.relatedTarget) && e.relatedTarget !== btn) open(false); });
  items().forEach(b => b.addEventListener('click', e => { Transport.setRate(+b.dataset.rate); if (mouse && e.detail) return; open(false); btn.focus(); }));          // under the mouse the choices stay, so another can be tried at once; they fold on moving away
  speedUI();
}

/* Tap-to-set: press T at the moment a page should turn */
function tapTurn() {
  if (!S.spreads.length || S.spreads.length < 2 || sysBusy()) return;
  const t = Transport.now();
  const st = frameState(t);
  const i = st.spread;
  if (i >= S.turns.length) { toast(tx('vid.lastturn')); return; }
  const D = turnGap(), off = refOffset(), dur = vEnd();
  const lo = i === 0 ? turnMin() : S.turns[i - 1] + D;
  let placedAfter = 0; for (let k = i + 1; k < S.turns.length; k++) if (!S.ph[k]) placedAfter++;
  const hi = dur - D + off - placedAfter * D;
  pushHistory();
  S.turns[i] = clamp(t, lo, Math.max(lo, hi)); S.ph[i] = false;
  let prev = S.turns[i];
  for (let k = i + 1; k < S.turns.length; k++) if (!S.ph[k]) { if (S.turns[k] < prev + D) S.turns[k] = prev + D; prev = S.turns[k]; }
  S.turnsEdited = true;
  normalizeTurns();
  onTurnsChanged();
  toast(tx('vid.turnset', { noun: turnNoun(), n: i + 1 }));
}

/* ====================================================================
   WebGL renderer – flat pages + a bending, shaded, shadow-casting page
   ==================================================================== */
const GLSL = {
  quadVS: `attribute vec2 a_pos; attribute vec2 a_uv; uniform vec2 u_res; varying vec2 v_uv;
    void main(){ vec2 c=a_pos/u_res*2.0-1.0; gl_Position=vec4(c.x,-c.y,0.0,1.0); v_uv=a_uv; }`,
  quadFS: `precision highp float; uniform sampler2D u_tex; uniform sampler2D u_shadow; uniform float u_side; uniform float u_gutter; uniform float u_useShadow; uniform float u_div; uniform float u_pw; uniform float u_rows; uniform float u_fade; uniform vec3 u_bg; uniform float u_inv; uniform vec3 u_ink; uniform float u_alpha; varying vec2 v_uv;
    float crease(float d){ return pow(1.0-smoothstep(0.0,0.09,d),1.5); }
    float divider(float d){ float px=d*u_pw; float lw=max(1.0,u_pw/900.0); float line=1.0-smoothstep(lw*0.6,lw*1.6,px); float halo=1.0-smoothstep(0.0,lw*7.0,px); return line*0.5+halo*halo*0.22; }
    void main(){ vec3 col=texture2D(u_tex,v_uv).rgb;
      if(u_inv>0.5){ float l=dot(col,vec3(0.299,0.587,0.114)); col=mix(u_bg,u_ink,clamp(1.0-l,0.0,1.0)); }       // invert: white paper drops out, the notes take the ink color
      float d=u_side>0.0?v_uv.x:1.0-v_uv.x;
      float s=u_side>0.0?v_uv.x:v_uv.x-1.0;
      float sh=texture2D(u_shadow,vec2((s+1.1)/2.2,(v_uv.y*(u_rows-1.0)+0.5)/u_rows)).r*0.5*u_useShadow;
      float m=(1.0-0.30*crease(d)*u_gutter)*(1.0-u_div*divider(d))*(1.0-sh);
      float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
      col=col*m; if(m<0.999) col+=(n-0.5)/255.0;
      col=mix(u_bg,col,u_fade);
      gl_FragColor=vec4(col,texture2D(u_tex,v_uv).a*u_alpha); }`,
  curlVS: `attribute vec2 a_pos; attribute float a_depth; attribute vec2 a_uv; attribute vec3 a_shade; uniform vec2 u_res;
    varying vec2 v_uv; varying vec3 v_shade;
    void main(){ vec2 c=a_pos/u_res*2.0-1.0; gl_Position=vec4(c.x,-c.y,a_depth,1.0); v_uv=a_uv; v_shade=a_shade; }`,
  curlFS: `precision highp float; uniform sampler2D u_front; uniform sampler2D u_back; uniform float u_gutter; uniform float u_div; uniform float u_pw; uniform float u_fade; uniform vec3 u_bg; uniform float u_inv; uniform vec3 u_ink;
    varying vec2 v_uv; varying vec3 v_shade;
    float crease(float d){ return pow(1.0-smoothstep(0.0,0.09,d),1.5); }
    float divider(float d){ float px=d*u_pw; float lw=max(1.0,u_pw/900.0); float line=1.0-smoothstep(lw*0.6,lw*1.6,px); float halo=1.0-smoothstep(0.0,lw*7.0,px); return line*0.5+halo*halo*0.22; }
    void main(){
      vec3 col; float shade;
      if(v_shade.z>=0.0){ col=texture2D(u_front,v_uv).rgb; shade=v_shade.x; }
      else { col=texture2D(u_back,vec2(1.0-v_uv.x,v_uv.y)).rgb; shade=v_shade.y; }
      if(u_inv>0.5){ float l=dot(col,vec3(0.299,0.587,0.114)); col=mix(u_bg,u_ink,clamp(1.0-l,0.0,1.0)); }
      float fl=smoothstep(0.5,0.95,abs(v_shade.z));
      float m=(1.0-0.30*crease(v_uv.x)*u_gutter*fl)*(1.0-u_div*divider(v_uv.x)*fl)*shade;
      float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
      col=col*m; if(m<0.999) col+=(n-0.5)/255.0;
      col=mix(u_bg,col,u_fade);
      gl_FragColor=vec4(col,1.0); }`,
  boxVS: `attribute vec2 a_pos; void main(){ gl_Position=vec4(a_pos,0.0,1.0); }`,
  boxFS: `precision highp float; uniform vec2 u_res; uniform vec4 u_rect; uniform vec4 u_xs; uniform vec2 u_w; uniform vec2 u_off; uniform float u_sigma; uniform float u_alpha;
    float cdf(float t){ float x=t/(0.85*u_sigma); return 0.5+0.5*x/sqrt(1.0+x*x); }
    void main(){ vec2 p=vec2(gl_FragCoord.x,u_res.y-gl_FragCoord.y)-u_off;
      float fx=u_w.x*(cdf(p.x-u_xs.x)-cdf(p.x-u_xs.y))+u_w.y*(cdf(p.x-u_xs.z)-cdf(p.x-u_xs.w)); float fy=cdf(p.y-u_rect.y)-cdf(p.y-u_rect.w);
      float a=u_alpha*fx*fy; float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
      a=a>0.0005?clamp(a+(n-0.5)/255.0,0.0,1.0):0.0;
      gl_FragColor=vec4(0.0,0.0,0.0,a); }`
};
function hexToRgb(h) {
  h = (h || '#000000').replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h, 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}
function makeProgram(gl, vs, fs, attrs) {
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  p.u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name; p.u[nm] = gl.getUniformLocation(p, nm); }
  return p;
}

/* Lays out the closing credits on one page-sized area, centered as one block: the title largest (it may wrap), then line 2
   (one or two lines), then line 3 a little smaller. Lines 2 and 3 never wrap; they scale down to fit. Each line has its
   own bold / italic, and optionally its own font. */
/* the font the credits use when none is chosen: Hanken Grotesk, or Instrument Sans for work saved with credits before the font changed (S.set.creditsBase), so a video made again looks as it did */
const creditsBase = () => S.set.creditsBase === 'Instrument Sans' ? 'Instrument Sans' : 'Hanken Grotesk';
const creditsFallback = () => "'" + creditsBase() + "',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
const creditsBaseLoad = () => Promise.all([400, 500, 600, 700].map(w => document.fonts.load(w + ' 16px "' + creditsBase() + '"')));
const lineStyle = key => { const s = S.set; return { b: !!s['cred' + key + 'B'], i: !!s['cred' + key + 'I'], font: s['cred' + key + 'Font'] || s.creditsFont || '' }; };
/* the weight each line is drawn in: Bold is 700, otherwise a little lighter for the lower lines */
const lineWeight = (key, st) => st.b ? 700 : key === 'L3' ? 400 : 500;
function drawCreditsCard(cv, o) {
  const w = cv.width, h = cv.height, c = cv.getContext('2d'); c.clearRect(0, 0, w, h);
  const maxW = w * 0.88, s0 = w * 0.095, s1 = w * 0.062;
  const setFont = (size, weight, st) => { c.font = (st.i ? 'italic ' : '') + weight + ' ' + size + 'px ' + (st.font ? '"' + st.font + '",' : '') + creditsFallback(); };
  const wrapAt = (words, width) => { const lines = []; let cur = ''; words.forEach(wd => { const t = cur ? cur + ' ' + wd : wd; if (cur && c.measureText(t).width > width) { lines.push(cur); cur = wd; } else cur = t; }); if (cur) lines.push(cur); return lines; };
  /* the title: one line if it fits (shrinking a little), otherwise evenly filled lines */
  const fitWrap = (txt, size, weight, st) => {
    const words = txt.split(/\s+/).filter(Boolean);
    for (let k = 1; k >= 0.7; k -= 0.05) { setFont(size * k, weight, st); if (c.measureText(txt).width <= maxW) return { lines: [txt], size: size * k }; }
    setFont(size, weight, st); const n = wrapAt(words, maxW).length; let lo = 0, hi = maxW;
    for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (wrapAt(words, mid).length === n) hi = mid; else lo = mid; }
    return { lines: wrapAt(words, hi), size };
  };
  /* always one line: the size is scaled so the whole line fits */
  const fitOne = (txt, size, weight, st) => { setFont(size, weight, st); const m = c.measureText(txt).width; return m > maxW ? size * maxW / m : size; };
  const blocks = [], tS = lineStyle('Title'), l2S = lineStyle('L2'), l3S = lineStyle('L3');
  if (o.title) { const wt = lineWeight('Title', tS), f = fitWrap(o.title, s0, wt, tS); blocks.push({ lines: f.lines, size: f.size, weight: wt, st: tS, lh: 1.15, gapAfter: s1 * 1.1 }); }
  let ens = s1;
  const l2 = o.l2.split('\n').map(t => t.trim()).filter(Boolean);
  if (l2.length) { const wt = lineWeight('L2', l2S), size = Math.min.apply(null, l2.map(t => fitOne(t, s1, wt, l2S))); blocks.push({ lines: l2, size, weight: wt, st: l2S, lh: 1.25, gapAfter: s1 * 0.5 }); ens = size; }
  if (o.l3) { const wt = lineWeight('L3', l3S), size = Math.min(fitOne(o.l3, s1 * 0.8, wt, l3S), ens * 0.82); blocks.push({ lines: [o.l3], size, weight: wt, st: l3S, lh: 1.25, gapAfter: 0 }); }
  if (!blocks.length) return;
  blocks[blocks.length - 1].gapAfter = 0;
  const sum = () => { let t = 0; blocks.forEach((b, i) => { t += b.lines.length * b.size * b.lh + (i < blocks.length - 1 ? b.gapAfter : 0); }); return t; };
  let total = sum();
  if (o.band && total > o.band) { const k = o.band / total; blocks.forEach(b => { b.size *= k; b.gapAfter *= k; }); total = sum(); }          // the System layout's Letterbox: the whole block, every line by one factor, fits the band it is seen in
  let y = h * 0.5 - total / 2;
  if (o.paper) { c.fillStyle = 'rgb(' + o.paper.join(',') + ')'; c.fillRect(0, 0, w, h); }          // the System layout: the card is a sheet of the score's own paper
  c.fillStyle = o.paper ? '#1b1b1f' : o.dark ? '#ececec' : '#1b1b1f'; c.textAlign = 'center'; c.textBaseline = 'middle';
  blocks.forEach((b, i) => {
    setFont(b.size, b.weight, b.st);
    b.lines.forEach(line => { c.fillText(line, w / 2, y + b.size * b.lh / 2); y += b.size * b.lh; });
    if (i < blocks.length - 1) y += b.gapAfter;
  });
}
/* Google Fonts: any font name from fonts.google.com can be used. Google wants the exact capitalization, so a name typed in
   lower case is tried in a few likely forms (Title Case, then forms with short words like IBM, PT, JP in capitals). */
const fontLoads = {}, fontResolved = {};
const validFontName = n => /^[A-Za-z0-9 &.'-]{1,60}$/.test(n);
const titleCase = s => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
function fontCandidates(raw) {
  raw = raw.trim(); const out = [], add = s => { if (s && !out.includes(s)) out.push(s); };
  const t = titleCase(raw).split(/\s+/), up = w => w.length <= 3 && /^[A-Za-z]+$/.test(w) ? w.toUpperCase() : w;
  add(raw); add(t.join(' ')); add(t.map(up).join(' '));
  if (t.length > 1) { add([up(t[0])].concat(t.slice(1)).join(' ')); add(t.slice(0, -1).concat([up(t[t.length - 1])]).join(' ')); }
  return out;
}
function tryGoogleFont(name) {
  return new Promise(res => {
    const link = document.createElement('link'); link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css?family=' + encodeURIComponent(name).replace(/%20/g, '+') + ':400,500,600,700,400italic,500italic,600italic,700italic&display=swap';
    link.onload = () => Promise.all([[400, ''], [500, ''], [600, ''], [700, ''], [500, 'italic ']].map(([wt, st]) => document.fonts.load(st + wt + ' 20px "' + name + '"'))).then(() => res(true), () => res(true));
    link.onerror = () => { link.remove(); res(false); };
    document.head.appendChild(link);
  });
}
/* the correctly capitalized name once it has loaded, '' for no font, or null if Google doesn't have it */
async function resolveGoogleFont(raw) {
  raw = (raw || '').trim(); if (!raw) return '';
  if (!validFontName(raw)) return null;
  const k = raw.toLowerCase();
  if (k in fontResolved) return fontResolved[k];
  if (!fontLoads[k]) fontLoads[k] = (async () => { for (const c of fontCandidates(raw)) if (await tryGoogleFont(c)) { fontResolved[k] = c; fontResolved[c.toLowerCase()] = c; return c; } return null; })();
  const r = await fontLoads[k]; if (r === null) delete fontLoads[k];
  return r;
}
const CRED_FONT_KEYS = ['creditsFont', 'credTitleFont', 'credL2Font', 'credL3Font'];
const creditsFontsInUse = () => CRED_FONT_KEYS.map(k => S.set[k]).filter(Boolean);
/* The Letterbox's bars slide in and out on the preview over the Audio Editor's move time, on its glide curve (at once with reduced motion). v is how far in they are, 0 to 1.
   The export and any frame at rest read the setting itself, so they are exactly as before. */
const LB = { v: 0, from: 0, to: 0, t0: 0, sys: false, moving: false };
function lbStep() {
  const sys = sysOn(), want = sys && S.set.letterbox ? 1 : 0, now = performance.now();
  if (!sys || !LB.sys || reducedMotion()) { LB.v = LB.to = want; LB.moving = false; LB.sys = sys; return; }          // another layout, or just arrived in System: no slide
  if (LB.to !== want) { LB.from = LB.v; LB.to = want; LB.t0 = now; }
  const p = clamp((now - LB.t0) / AE_MOVE_MS, 0, 1);
  if (p >= 1) { LB.v = LB.to; LB.moving = false; return; }
  const [x1, y1, x2, y2] = EASE_GLIDE.match(/[\d.]+/g).map(Number), at = (a, b, s) => 3 * a * s * (1 - s) * (1 - s) + 3 * b * s * s * (1 - s) + s * s * s;
  let lo = 0, hi = 1; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; at(x1, x2, m) < p ? lo = m : hi = m; }
  LB.v = LB.from + (LB.to - LB.from) * at(y1, y2, (lo + hi) / 2); LB.moving = true; stageDirty = true;          // the next frame is drawn too
}
class Renderer {
  constructor(canvas, src, opts = {}) {
    this.canvas = canvas; this.src = src; this.cap = opts.cap || 14;
    const gl = this.gl = canvas.getContext('webgl', { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: true, premultipliedAlpha: false });
    if (!gl) throw new Error('WebGL is not available in this browser.');
    this.pQuad = makeProgram(gl, GLSL.quadVS, GLSL.quadFS, ['a_pos', 'a_uv']);
    this.pCurl = makeProgram(gl, GLSL.curlVS, GLSL.curlFS, ['a_pos', 'a_depth', 'a_uv', 'a_shade']);
    this.pBox = makeProgram(gl, GLSL.boxVS, GLSL.boxFS, ['a_pos']);
    this.N = 128; this.M = 24;
    const N = this.N, M = this.M, idx = [];
    for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1; idx.push(a, b, c, b, d, c);
    }
    this.idxCount = idx.length;
    this.ibo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    this.vbo = gl.createBuffer(); this.qbo = gl.createBuffer(); this.bbo = gl.createBuffer();
    this.curlData = new Float32Array((N + 1) * (M + 1) * 8);
    this.world = new Float32Array((N + 1) * (M + 1) * 3);
    this.SW = 1024; this.shadowBytes = new Uint8Array(this.SW * (M + 1)); this.shadowProf = new Float32Array(this.SW * (M + 1)); this.shadowRow = new Float32Array(this.SW); this.shadowTmp = new Float32Array(this.SW);
    this.shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, this.SW, M + 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.shadowBytes);
    this.setTexParams();
    this.white = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    this.setTexParams();
    this.paperT = new Map();
    this.scoreFade = 1; this.bgRgb = [0, 0, 0]; this.inkRgb = [0.99, 0.99, 0.99];
    this.tex = new Map(); this.lbT = new Map(); this.live = !!opts.live; this.pending = new Map(); this.ph = new Map(); this.notReady = new Map(); this.fx = new Map(); this.framePages = []; this.sizeKey = ''; this.geo = ''; this.lay = null; this.onUpdate = null; this.W = canvas.width; this.H = canvas.height;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }
  setTexParams() {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  resize(W, H) { this.canvas.width = W; this.canvas.height = H; this.W = W; this.H = H; }
  layout() {
    if (sysOn()) return { pw: this.W, ph: this.H, x0: -this.W, y0: 0, cx: 0, cy: this.H / 2, xs: 0 };          // System: the sheet is the whole frame, held as a single page
    const m = S.set.margin / 100, pa = S.pdf ? S.pdf.aspect : 0.77, W = this.W, H = this.H, one = soloOn();
    let pw = Math.floor(Math.min(W * (1 - 2 * m) / (one ? 1 : 2), H * (1 - 2 * m) * pa));
    pw = Math.max(8, pw);
    const ph = Math.max(8, Math.floor(pw / pa));
    /* a single page is the right-hand page with the left one empty, moved so the page itself is centered: the turn swings it around its left edge */
    const x0 = one ? Math.round((W - pw) / 2) - pw : Math.round((W - 2 * pw) / 2), y0 = Math.round((H - ph) / 2);
    return { pw, ph, x0, y0, cx: x0 + pw, cy: y0 + ph / 2, xs: one ? x0 + pw : x0 };      // xs: where the left-most page starts
  }
  clearTextures() {
    const gl = this.gl; this.tex.forEach(e => gl.deleteTexture(e.t)); this.tex.clear(); this.ph.forEach(e => gl.deleteTexture(e.t)); this.ph.clear(); this.fx.clear(); this.pending.clear(); this.sizeKey = '';
  }
  /* The sheets are made again (the margins moved, or a page was found), but the page keeps showing its old sheet until the new one arrives, then fades to it: it never drops to the softened thumbnail. */
  keepStale() {
    const gl = this.gl;
    this.tex.forEach((e, idx) => { const o = this.ph.get(idx); if (o) gl.deleteTexture(o.t); this.ph.set(idx, { t: e.t, stale: true }); });
    this.tex.clear(); this.fx.clear();          // sheets still being made carry on: each lands as the page's shown sheet and the next one is made at the margins of the moment
  }
  checkSize(lay) {
    const geo = lay.pw + 'x' + lay.ph, key = geo + (sysOn() ? 's' + [S.set.margin, S.set.letterbox, SYS.byPage.size, SYS.gen, SYS.rev].join() : '');          // a sheet depends on the margins and on what was found
    if (key !== this.sizeKey) {
      const sys = sysOn(), o = this.geo.split('x').map(Number), now = typeof performance !== 'undefined' ? performance.now() : 0;
      if (sys && this.sizeKey.startsWith(geo + 's')) this.keepStale();
      else if (sys === this.wasSys && o[1] > 0 && Math.abs(o[0] / o[1] - lay.pw / lay.ph) < 0.01 && (this.tex.size || this.ph.size)) {
        /* only the size changed (the split, the window, full screen): each page keeps its picture, scaled, and the sharp one is made once the size has rested, so nothing flashes */
        this.keepStale(); this.pending.clear(); this.hold = now + 140;
        clearTimeout(this.holdT); this.holdT = setTimeout(() => { if (this.onUpdate) this.onUpdate(); }, 160);
      } else this.clearTextures();
      this.sizeKey = key; this.geo = geo; this.wasSys = sys;
    }
  }
  /* a plain sheet of one paper color (the back of a turning page that has no page behind it) */
  paperTex(rgb) {
    const k = rgb.join(), gl = this.gl; let t = this.paperT.get(k);
    if (!t) { t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([rgb[0], rgb[1], rgb[2], 255])); this.setTexParams(); this.paperT.set(k, t); }
    return t;
  }
  tex_(idx) {
    if (idx === -1) return null;
    if (idx === BLANK) return this.white;
    if (idx === CARD) return this.cardTexture();
    if (idx < 0) return null;
    if (this.live && (LB.moving || this.lbT.has(idx))) { const a = this.lbTexture(idx); if (a) return a; }          // while the bars move, and after they stop until the sharp sheet has come
    const e = this.tex.get(idx);
    if (e) { this.tex.delete(idx); this.tex.set(idx, e); return e.t; }
    const st = this.ph.get(idx); if (st && st.stale && this.hold && performance.now() < this.hold) return st.t;          // the size is still moving: the old picture, scaled
    this.request(idx);
    if (!this.notReady.has(idx)) this.notReady.set(idx, performance.now());
    return this.placeholder(idx);
  }
  /* A page whose picture is still being made: its thumbnail, softened, on dim paper (the paper alone before there is a thumbnail). Never a bare white sheet. */
  placeholder(idx) {
    const gl = this.gl, lay = this.lay || this.layout(), thumb = S.pdf ? slotThumb(idx) : null, e = this.ph.get(idx);
    const fit = thumb && sysOn() && idx >= 0 ? sysFit(idx, lay.pw, lay.ph) : null, b = fit && fit.box, sig = fit ? [b.left, b.top, b.right, b.bottom, fit.dw, fit.dh].join() : '';          // in System the soft picture is the system itself, placed as the sharp one will be, so it sharpens in place
    if (e && (e.stale || (e.thumb === thumb && e.sig === sig))) return e.t;
    const cv = softPage(thumb, Math.max(8, Math.round(lay.pw / 4)), Math.max(8, Math.round(lay.ph / 4)), fit && { box: b, w: fit.dw / 4, h: fit.dh / 4 });
    const t = e ? e.t : gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv); this.setTexParams();
    this.ph.set(idx, { t, thumb, sig });
    while (this.ph.size > this.cap + 4) { const k = this.ph.keys().next().value; gl.deleteTexture(this.ph.get(k).t); this.ph.delete(k); }
    return t;
  }
  /* While the bars slide, a system too tall for the band is composed again each frame from its page's kept drawing at the size the band has now (nothing is drawn from the PDF), so it grows or shrinks with the bars.
     A system that fits in either band is not touched: its sheet is the same at both ends and does not move. */
  lbTexture(idx, force) {
    const lay = this.lay, now = sysFit(idx, lay.pw, lay.ph, true), rest = sysFit(idx, lay.pw, lay.ph);
    if (!force && Math.abs(now.s - rest.s) < 1e-6 && !this.lbT.has(idx)) return null;
    const ent = sysKept(sysPage(idx)); if (!ent) return null;
    const gl = this.gl; let e = this.lbT.get(idx); if (!e) { e = { t: gl.createTexture(), cv: document.createElement('canvas') }; e.cv.width = lay.pw; e.cv.height = lay.ph; this.lbT.set(idx, e); }
    if (e.cv.width !== lay.pw || e.cv.height !== lay.ph) { e.cv.width = lay.pw; e.cv.height = lay.ph; }
    sysCompose(ent, now, lay.pw, lay.ph, e.cv, true);
    gl.bindTexture(gl.TEXTURE_2D, e.t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, e.cv); this.setTexParams();
    return e.t;
  }
  /* a sheet made at once from its page's kept drawing while a stroke fades in or out (the eraser): it stays while hold is set, and after, until the sharp sheet has come */
  handSheet(idx, hold) { if (!this.live) return; const t = this.lbTexture(idx, true); if (t) this.lbT.get(idx).hold = hold; }
  lbDrop(landed) { const gl = this.gl; this.lbT.forEach((e, idx) => { if ((landed && e.hold) || (landed && !this.tex.has(idx) && sysOn())) return; gl.deleteTexture(e.t); e.cv.width = e.cv.height = 0; this.lbT.delete(idx); }); }          // landed: only the ones whose sharp sheet is in
  request(idx) {
    if (this.pending.has(idx)) return this.pending.get(idx);
    const key = this.sizeKey, lay = this.lay, gl = this.gl;
    const geo = this.geo, p = (sysOn() && idx >= 0 ? sysSheet(idx, lay.pw, lay.ph) : this.src.render(idx, lay.pw, lay.ph)).then(cv => {
      if (this.pending.get(idx) === p) this.pending.delete(idx);
      if (key !== this.sizeKey && !(sysOn() && geo === this.geo)) { if (this.onUpdate) this.onUpdate(); return; }          // made for a size that has gone: the next frame asks again
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      this.setTexParams();
      if (key !== this.sizeKey) {          // the margins moved while this was being made: it stands in for the page until the current one arrives, which is made next (one at a time per page, so a drag keeps up without piling up work)
        const o = this.ph.get(idx); if (o) gl.deleteTexture(o.t); this.ph.set(idx, { t, stale: true });
        if (this.onUpdate) this.onUpdate(); this.request(idx); return;
      }
      this.tex.set(idx, { t });
      if (this.notReady.has(idx)) { this.notReady.delete(idx); this.fx.set(idx, performance.now()); }          // it was shown unfinished: the sharp picture fades in over it
      while (this.tex.size > this.cap) { const k = this.tex.keys().next().value; gl.deleteTexture(this.tex.get(k).t); this.tex.delete(k); }
      if (this.onUpdate) this.onUpdate();
    }).catch(e => { if (this.pending.get(idx) === p) this.pending.delete(idx); console.warn('page render failed', idx, e); });
    this.pending.set(idx, p);
    return p;
  }
  async ensure(list) {
    const lay = this.layout(); this.lay = lay; this.checkSize(lay);
    for (let n = 0; n < 6; n++) {          // a sheet that lands for margins that have since moved is not the one wanted, so ask again
      const need = list.filter(i => i >= 0 && !this.tex.has(i)); if (!need.length) break;
      await Promise.all(need.map(i => this.request(i)));
    }
  }
  prefetch(list) {
    const lay = this.layout(); this.lay = lay; this.checkSize(lay);
    list.forEach(i => { if (i >= 0 && !this.tex.has(i) && !this.pending.has(i)) this.request(i); });
  }
  attribs(n) { const gl = this.gl; for (let i = 0; i < 4; i++) { if (i < n) gl.enableVertexAttribArray(i); else gl.disableVertexAttribArray(i); } }
  drawQuad(tex, x, y, w, h, side, flat, alpha = 1) {
    const gl = this.gl, P = this.pQuad;
    const v = new Float32Array([x, y, 0, 0, x + w, y, 1, 0, x, y + h, 0, 1, x + w, y, 1, 0, x + w, y + h, 1, 1, x, y + h, 0, 1]);
    gl.useProgram(P); gl.uniform2f(P.u.u_res, this.W, this.H); gl.uniform1f(P.u.u_side, side); gl.uniform1f(P.u.u_gutter, flat ? 0 : gutterAmt());
    gl.uniform1f(P.u.u_useShadow, this.useShadow ? 1 : 0); gl.uniform1f(P.u.u_div, flat ? 0 : dividerAmt()); gl.uniform1f(P.u.u_pw, this.lay.pw); gl.uniform1f(P.u.u_rows, this.M + 1);
    gl.uniform1f(P.u.u_alpha, alpha); gl.uniform1f(P.u.u_fade, this.scoreFade); gl.uniform3f(P.u.u_bg, this.bgRgb[0], this.bgRgb[1], this.bgRgb[2]);
    gl.uniform1f(P.u.u_inv, !flat && S.set.invert ? 1 : 0); gl.uniform3f(P.u.u_ink, this.inkRgb[0], this.inkRgb[1], this.inkRgb[2]);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); gl.uniform1i(P.u.u_shadow, 1);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(P.u.u_tex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.qbo); gl.bufferData(gl.ARRAY_BUFFER, v, gl.DYNAMIC_DRAW);
    this.attribs(2);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    const blend = flat || alpha < 1;
    if (blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }     // loose text: only its letters are drawn; a picture arriving: it fades over the unfinished one
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    if (blend) gl.disable(gl.BLEND);
  }
  /* the credits text, drawn once into a page-sized picture and reused until the wording, size or background changes */
  cardTexture() {
    const lay = this.lay, gl = this.gl, dark = (() => { const c = this.bgRgb; return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 0.5; })();
    /* the exact font faces this card needs (e.g. Playfair Display bold italic) must be loaded before it is drawn, or a
       fallback font gets drawn instead; if one is still loading, the card is redrawn as soon as it arrives */
    const ready = ['Title', 'L2', 'L3'].map(k => {
      const st = lineStyle(k), spec = (st.i ? 'italic ' : '') + lineWeight(k, st) + ' 20px "' + (st.font || creditsBase()) + '"';
      const ok = !!(document.fonts && document.fonts.check && document.fonts.check(spec));
      if (!ok && document.fonts && document.fonts.load) document.fonts.load(spec).then(() => { stageDirty = true; }, () => {});
      return ok ? 1 : 0;
    }).join('');
    const sys = sysOn() && S.pdf, o = { title: creditsTitle(), l2: S.credits.l2.trim(), l3: S.credits.l3.trim(), dark };
    if (sys && !S.set.invert) o.paper = sysScorePaper();          // System with Invert colors off: one paper color for the whole score, so a turn to the card shows no step (with Invert on, the card is as it was)
    if (sys && (this.live ? LB.v > 0 : S.set.letterbox)) o.band = Math.round(sysBandH(lay.pw, lay.ph, this.live) * Math.max(0.5, 1 - 4 * S.set.margin / 100));
    const key = [o.title, o.l2, o.l3, lay.pw, lay.ph, dark, JSON.stringify(['Title', 'L2', 'L3'].map(lineStyle)), ready, o.paper || '', o.band || ''].join('|');
    if (this.cardKey === key && this.cardTex) return this.cardTex;
    const cv = document.createElement('canvas'); cv.width = lay.pw; cv.height = lay.ph;
    drawCreditsCard(cv, o);
    if (this.cardTex) gl.deleteTexture(this.cardTex);
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    this.setTexParams(); this.cardTex = t; this.cardKey = key; return t;
  }
  buildCurl(lay, p, shift = 0) {
    const N = this.N, M = this.M, pw = lay.pw, ph = lay.ph, cd = this.curlData, wd = this.world;
    const L = 0.12 + 1.3 * (S.set.bend / 100), skew = 0.10, ds = pw / N;
    const f = pw * 20, zs = 1 / (pw * 1.3);
    const lx = -0.45, ly = -0.35, lz = 0.82, lit = shOn() ? clamp(S.set.turnShadow / 100, 0, 1) : 0;
    let k = 0, w = 0;
    for (let j = 0; j <= M; j++) {
      const v = j / M, Y = (v - 0.5) * ph;
      let x = 0, z = 0, aPrev = 0;
      for (let i = 0; i <= N; i++) {
        const s = i / N;
        const ue = clamp(s + skew * (v - 0.5), 0, 1);
        const q = clamp(p * (1 + L) - L * (1 - ue), 0, 1);
        const a = Math.PI * q;
        if (i > 0) { const am = (aPrev + a) / 2; x += ds * Math.cos(am); z += ds * Math.sin(am); }
        aPrev = a;
        const sinA = Math.sin(a), cosA = Math.cos(a);
        const dotN = -sinA * lx + cosA * lz;
        const rf = clamp(dotN / lz, 0, 1), rb = clamp(-dotN / lz, 0, 1);
        const sc = f / (f - z);
        cd[k++] = lay.cx - shift + x * sc; cd[k++] = lay.cy + Y * sc; cd[k++] = -z * zs;
        cd[k++] = s; cd[k++] = v;
        cd[k++] = 1 - 0.38 * (1 - rf) * lit; cd[k++] = 1 - 0.38 * (1 - rb) * lit; cd[k++] = cosA;          // the turning page's own darkening (and 0.24 more where it faces away) follows Shadows and Page turn: both off or at 0% leave it fully lit
        wd[w++] = x - shift; wd[w++] = Y; wd[w++] = z;
      }
    }
  }
  /* Soft shadow of the lifted page, computed from its side profile, blurred and stored in a fine map that the
     flat pages underneath sample. It is exactly zero while the page lies flat, so nothing pops on or off. */
  updateShadowMap(lay) {
    const gl = this.gl, N = this.N, M = this.M, SW = this.SW, wd = this.world, pw = lay.pw, R = 1.1, rows = M + 1;
    const row = this.shadowRow, tmp = this.shadowTmp, prof = this.shadowProf, out = this.shadowBytes;
    const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const strength = shOn() ? clamp(S.set.turnShadow / 100, 0, 1.5) : 0;
    const sigS = (0.012 + 0.062 * clamp(S.set.turnSoft / 100, 0, 1)) * SW / (2 * R);     // blur size in map samples
    const rad = Math.max(1, Math.round((Math.sqrt(4 * sigS * sigS + 1) - 1) / 2));      // three box blurs ≈ a gaussian
    const fill = (lo, hi, a) => {
      const k0 = Math.max(0, Math.floor((lo / pw + R) / (2 * R) * SW)), k1 = Math.min(SW - 1, Math.ceil((hi / pw + R) / (2 * R) * SW));
      for (let k = k0; k <= k1; k++) if (a > row[k]) row[k] = a;
    };
    for (let j = 0; j < rows; j++) {
      row.fill(0);
      if (strength > 0) for (let i = 0; i < N; i++) {
        const p0 = (j * (N + 1) + i) * 3, p1 = p0 + 3;
        const x0 = wd[p0], x1 = wd[p1], z0 = wd[p0 + 2], z1 = wd[p1 + 2], zm = (z0 + z1) / 2;
        const cast = strength * 0.40 * ss(0.01 * pw, 0.10 * pw, zm) * (1 - 0.5 * clamp(zm / (0.8 * pw), 0, 1));
        const ao = strength * 0.22 * ss(0.01 * pw, 0.08 * pw, zm) * (1 - ss(0.10 * pw, 0.70 * pw, zm));
        const g0 = x0 + 0.30 * z0, g1 = x1 + 0.30 * z1;
        if (cast > 0.002) fill(Math.min(g0, g1), Math.max(g0, g1), cast);
        if (ao > 0.002) fill(Math.min(x0, x1), Math.max(x0, x1), ao);
      }
      for (let pass = 0; pass < 3; pass++) {
        let acc = 0;
        for (let k = -rad; k <= rad; k++) acc += row[Math.min(SW - 1, Math.max(0, k))];
        for (let k = 0; k < SW; k++) {
          tmp[k] = acc / (2 * rad + 1);
          acc += row[Math.min(SW - 1, k + rad + 1)] - row[Math.max(0, k - rad)];
        }
        row.set(tmp);
      }
      prof.set(row, j * SW);
    }
    for (let pass = 0; pass < 2; pass++) {          // smooth between rows too, so slanted edges stay clean
      for (let k = 0; k < SW; k++) {
        let prev = prof[k];
        for (let j = 0; j < rows; j++) { const i = j * SW + k, cur = prof[i], next = j + 1 < rows ? prof[i + SW] : cur; prof[i] = (prev + 2 * cur + next) / 4; prev = cur; }
      }
    }
    for (let k = 0; k < SW * rows; k++) out[k] = Math.round(clamp(prof[k] / 0.5, 0, 1) * 255);   // full 8-bit range for 0..0.5
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, SW, rows, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, out);
    gl.activeTexture(gl.TEXTURE0);
  }
  /* A soft drop shadow under the whole score, so it looks like a real object on the background. */
  /* The shadow follows what is physically there: A and B are the left and right halves of the score, each an
     x-range plus a strength. A half that is still empty (or only part covered by a turning page) casts no shadow yet. */
  drawScoreShadow(lay, A, B, dx = 0) {
    if (!(S.set.scoreAmt > 0) || !shOn() || S.set.invert) return;       // an inverted score has no paper to cast a shadow
    const wa = A.x1 > A.x0 ? A.w : 0, wb = B.x1 > B.x0 ? B.w : 0; if (!(wa > 0) && !(wb > 0)) return;
    const gl = this.gl, P = this.pBox, soft = clamp(S.set.scoreSoft / 100, 0, 1), amt = clamp(S.set.scoreAmt / 100, 0, 1);
    const sigma = Math.max(1, (0.006 + 0.034 * soft) * lay.ph), k = 0.5 + soft;
    gl.useProgram(P);
    gl.uniform2f(P.u.u_res, this.W, this.H); gl.uniform4f(P.u.u_rect, 0, lay.y0, 0, lay.y0 + lay.ph);
    gl.uniform4f(P.u.u_xs, A.x0 + dx, A.x1 + dx, B.x0 + dx, B.x1 + dx); gl.uniform2f(P.u.u_w, wa, wb);
    gl.uniform2f(P.u.u_off, 0.004 * lay.ph * k, 0.011 * lay.ph * k); gl.uniform1f(P.u.u_sigma, sigma); gl.uniform1f(P.u.u_alpha, 0.7 * amt * this.scoreFade);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bbo); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.DYNAMIC_DRAW);
    this.attribs(1); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
  }
  drawCurl(lay, front, back) {
    const gl = this.gl, P = this.pCurl;
    gl.useProgram(P); gl.uniform2f(P.u.u_res, this.W, this.H); gl.uniform1f(P.u.u_gutter, gutterAmt());
    gl.uniform1f(P.u.u_div, dividerAmt()); gl.uniform1f(P.u.u_pw, lay.pw);
    gl.uniform1f(P.u.u_fade, this.scoreFade); gl.uniform3f(P.u.u_bg, this.bgRgb[0], this.bgRgb[1], this.bgRgb[2]);
    gl.uniform1f(P.u.u_inv, S.set.invert ? 1 : 0); gl.uniform3f(P.u.u_ink, this.inkRgb[0], this.inkRgb[1], this.inkRgb[2]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, front || this.white); gl.uniform1i(P.u.u_front, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, back || this.white); gl.uniform1i(P.u.u_back, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, this.curlData, gl.DYNAMIC_DRAW);
    this.attribs(4);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 32, 8);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 12); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 32, 20);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES, this.idxCount, gl.UNSIGNED_SHORT, 0);
    gl.disable(gl.DEPTH_TEST);
  }
  /* Fade the whole picture to black by laying a see-through black sheet over it. */
  drawFade(a) {
    if (!(a > 0.001)) return;
    const gl = this.gl, P = this.pBox;
    gl.useProgram(P);
    gl.uniform2f(P.u.u_res, this.W, this.H); gl.uniform4f(P.u.u_rect, -1e5, -1e5, 1e5, 1e5);
    gl.uniform4f(P.u.u_xs, -1e5, 1e5, 0, 0); gl.uniform2f(P.u.u_w, 1, 0);
    gl.uniform2f(P.u.u_off, 0, 0); gl.uniform1f(P.u.u_sigma, 1); gl.uniform1f(P.u.u_alpha, Math.min(1, a));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bbo); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.DYNAMIC_DRAW);
    this.attribs(1); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
  }
  render(st) {
    this.render_(st);
    if (sysOn() && (this.live ? LB.v > 0 : S.set.letterbox)) {          // the black bars of the Letterbox, drawn last so every return path of the render has them
      const gl = this.gl, bar = Math.floor((this.H - sysBandH(this.W, this.H, this.live)) / 2);
      if (bar > 0) { gl.enable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 1); gl.scissor(0, 0, this.W, bar); gl.clear(gl.COLOR_BUFFER_BIT); gl.scissor(0, this.H - bar, this.W, bar); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); }
    }
  }
  render_(st) {
    const gl = this.gl, lay = this.layout(); this.lay = lay; this.checkSize(lay); this.framePages = [];
    if (this.live) { lbStep(); sysErFadeStep(this); if (!LB.moving && this.lbT.size) this.lbDrop(true); }
    gl.viewport(0, 0, this.W, this.H);
    const bg = hexToRgb(S.set.bg); gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const sp = S.spreads[st.spread]; if (!sp) return;
    const fade = st.fade == null ? 1 : st.fade, scoreOnly = S.set.fadeStyle === 'score';
    this.scoreFade = scoreOnly ? fade : 1; this.bgRgb = bg; this.inkRgb = hexToRgb(S.set.ink);
    const nx = st.flip != null ? S.spreads[st.spread + 1] : null;
    const mode = S.set.transition, slide = !!nx && mode === 'slide';
    const credA = creditsAlpha(st.t);        // 1 normally; fades to 0 at the credits' end marker
    const sw = i => !isSheet(i) ? 0 : i === BLANK ? credA : 1;      // how much shadow a page casts: none for empty space, and the blank sheet beside the credits fades with them
    const shown = new Set();
    const drawPage = (idx, x, side) => {
      const t = this.tex_(idx); if (!t) return;
      const k = idx === CARD || idx === BLANK ? credA : 1;      // the credits text, and the blank sheet beside it, fade away together
      if (k <= 0.002) return;
      const base = this.scoreFade; this.scoreFade = base * k;
      let a = 1;
      if (idx >= 0) {
        shown.add(idx);
        this.framePages.push({ idx, x, y: lay.y0, w: lay.pw, h: lay.ph, wait: !this.tex.has(idx) && !(this.ph.get(idx) || {}).stale });          // a page standing in with its old picture is not waiting
        const f0 = this.fx.get(idx);
        if (f0 != null) { const p = (performance.now() - f0) / pageFadeMs(); if (p >= 1) this.fx.delete(idx); else { a = p; this.drawQuad(this.placeholder(idx), x, lay.y0, lay.pw, lay.ph, side, false); } }
      }
      this.drawQuad(t, x, lay.y0, lay.pw, lay.ph, side, idx === CARD, a);
      this.scoreFade = base;
    };
    /* one half of the score: its x-range, and how strongly it casts a shadow (0 when nothing is there) */
    const half = (side, w) => side === 0 ? { x0: lay.x0, x1: lay.cx, w } : { x0: lay.cx, x1: lay.cx + lay.pw, w };
    const reveal = !!nx && !!nx.credits && sp[1] === -1;     // the last page stands alone, so there is no page to turn: the credits fade up beside it
    if (reveal) {
      const p = 0.5 - 0.5 * Math.cos(Math.PI * st.flip), base = this.scoreFade;
      this.useShadow = false;
      this.drawScoreShadow(lay, half(0, sw(sp[0])), half(1, 0));
      drawPage(sp[0], lay.x0, -1);
      this.scoreFade = base * p; drawPage(CARD, lay.cx, 1); this.scoreFade = base;
    } else if (slide) {
      /* Slide: one spread stays put and the other slides over it, like stacked sheets. "In" brings the next spread in
         from the right on top of the current one; "Out" slides the current spread off to the left, uncovering the next. */
      const p = 0.5 - 0.5 * Math.cos(Math.PI * st.flip), dist = this.W - lay.xs, inMode = S.set.slideDir !== 'out';
      const under = inMode ? sp : nx, over = inMode ? nx : sp, dOver = inMode ? (1 - p) * dist : -p * dist, k = inMode ? 1 - p : p;
      const base = this.scoreFade, cover = s => isSheet(over[s]) ? 1 : k;    // a page the moving spread does not cover fades instead of popping
      this.useShadow = false;
      this.drawScoreShadow(lay, half(0, sw(under[0]) * cover(0)), half(1, sw(under[1]) * cover(1)));
      [0, 1].forEach(s => {
        if (under[s] === -1) return;
        this.scoreFade = base * cover(s);
        drawPage(under[s], s ? lay.cx : lay.x0, s ? 1 : -1);
      });
      this.scoreFade = base;
      this.drawScoreShadow(lay, half(0, sw(over[0])), half(1, sw(over[1])), dOver);
      drawPage(over[0], lay.x0 + dOver, -1); drawPage(over[1], lay.cx + dOver, 1);
    } else {
      if (st.flip == null || !nx) {
        this.drawScoreShadow(lay, half(0, sw(sp[0])), half(1, sw(sp[1])));
        this.useShadow = false;
        drawPage(sp[0], lay.x0, -1); drawPage(sp[1], lay.cx, 1);
      } else {
        const p = 0.5 - 0.5 * Math.cos(Math.PI * st.flip);
        /* Peel (a single page): the sheet lifts and curls from its free edge, then is drawn off to the left, carrying its shadow, so the next page
           is already in place beneath it and nothing has to melt away; it has left the frame by the time the turn ends */
        const peel = soloOn(), pu = clamp((p - 0.2) / 0.8, 0, 1), shift = peel ? (lay.cx + 0.12 * lay.pw) * pu * pu : 0;
        this.buildCurl(lay, p, shift);
        /* The turning page's free edge decides how much of each half is covered. A half that was empty only gets a
           shadow once the turned page has reached it, and a half that is emptying loses its shadow as the page lifts. */
        const edge = this.curlData[(Math.floor(this.M / 2) * (this.N + 1) + this.N) * 8];
        const L = sw(sp[0]) ? half(0, sw(sp[0])) : sw(nx[0]) ? { x0: clamp(edge, lay.x0, lay.cx), x1: lay.cx, w: sw(nx[0]) } : half(0, 0);
        const R = sw(nx[1]) ? half(1, sw(nx[1])) : sw(sp[1]) ? { x0: lay.cx, x1: clamp(edge, lay.cx, lay.cx + lay.pw), w: sw(sp[1]) } : half(1, 0);
        this.drawScoreShadow(lay, L, R);
        if (peel) { const hx = lay.cx - shift, lo = Math.min(edge, hx), hi = Math.min(Math.max(edge, hx), lay.cx); if (hi > lo) this.drawScoreShadow(lay, { x0: lo, x1: hi, w: 0.8 }, half(1, 0)); }          // the sheet's own shadow where it hangs past the page beneath
        this.updateShadowMap(lay);
        this.useShadow = true;
        drawPage(sp[0], lay.x0, -1); drawPage(nx[1], lay.cx, 1);
        this.useShadow = false;
        this.drawCurl(lay, isSheet(sp[1]) ? this.tex_(sp[1]) : null, isSheet(nx[0]) ? this.tex_(nx[0]) : isSheet(sp[1]) && sp[1] !== BLANK && sp[1] !== CARD ? this.paperTex(sheetPaper(sp[1])) : null);          // no page behind it (Single page, System): the back is a plain sheet of its own paper
      }
    }
    if (!scoreOnly) this.drawFade(1 - fade);
    this.notReady.forEach((_, k) => { if (!shown.has(k)) this.notReady.delete(k); }); this.fx.forEach((_, k) => { if (!shown.has(k)) this.fx.delete(k); });          // only a page seen unfinished, and still in view, fades in
  }
  destroy() { try { this.lbDrop(); if (this.cardTex) this.gl.deleteTexture(this.cardTex); this.clearTextures(); const e = this.gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); } catch (e) {} }
}

/* ====================================================================
   Stage (preview)
   ==================================================================== */
let previewR = null, stageDirty = true;
const PAGE_FADE_MS = AE_TOOL_MS, PAGE_LABEL_MS = 350;          // dim paper for a page with no picture yet; the sharp picture's fade; how long a page waits before it says why
const pageFadeMs = () => reducedMotion() ? 80 : PAGE_FADE_MS;
/* a page's thumbnail, softened, on dim paper: what a page shows until its own picture is made. With `part` (System) it is one part of the page, at the size and place its sharp picture will have, on the page's own paper. */
function softPage(thumb, w, h, part) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c = cv.getContext('2d'); c.fillStyle = thumb && part ? TL.C.paper : TL.C.paperWait; c.fillRect(0, 0, w, h);
  if (thumb) {
    const k = Math.min(w / thumb.width, h / thumb.height), tw = thumb.width * k, th = thumb.height * k;
    if ('filter' in c) c.filter = 'blur(' + Math.max(1, Math.round(w / 70)) + 'px)';
    if (part) { const b = part.box; c.drawImage(thumb, b.left * thumb.width, b.top * thumb.height, (b.right - b.left) * thumb.width, (b.bottom - b.top) * thumb.height, (w - part.w) / 2, (h - part.h) / 2, part.w, part.h); }
    else c.drawImage(thumb, (w - tw) / 2, (h - th) / 2, tw, th);
    c.filter = 'none';
    c.fillStyle = TL.C.stageWaitTint; c.fillRect(0, 0, w, h);
  }
  return cv;
}
const stageCanvas = $('#stage');
let fsGliding = false;          // full screen is gliding the picture by transform (see fsGlide)
function outputSize() {
  const ar = ASPECTS[S.set.aspect] || 16 / 9, short = +S.set.res;
  let W, H;
  if (ar >= 1) { H = short; W = Math.round(short * ar / 2) * 2; } else { W = short; H = Math.round(short / ar / 2) * 2; }
  return { W, H };
}
/* Changing the video's shape: the new frame simply fades in, quickly */
function morphStage(apply) {
  apply();
  if (S.pdf && !reducedMotion() && stageCanvas.animate) stageCanvas.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 220, easing: EASE_OUT });
}
function layoutStage() {
  if (fsGliding) return;          // the frame is moving by transform, so its rectangle is not where it lays out: the picture is fitted once, as the glide begins and as it ends
  const wrap = $('#stageWrap'), r0 = wrap.getBoundingClientRect(), cs = getComputedStyle(wrap), pad = $('.app').classList.contains('fs') ? ['Top', 'Bottom', 'Left', 'Right'].map(k => parseFloat(cs['padding' + k]) || 0) : [0, 0, 0, 0];          // in full screen the safe area is the frame's padding: the picture fits inside it
  const r = { width: r0.width - pad[2] - pad[3], height: r0.height - pad[0] - pad[1] };
  if (r.width < 10 || r.height < 10) return;
  const fz = clamp(Math.floor(r.height - 6), 22, 32), fm = clamp(Math.floor((r.height - fz) / 2), 3, 10);          // in a very short window the button gets smaller and closer to the edge instead of hanging out of the box
  if (SZ.ar !== S.set.aspect) { if (SZ.ar != null && SZ.z !== 1) szReset(false); SZ.ar = S.set.aspect; }          // a new page size starts at Fit
  wrap.style.setProperty('--fs', fz + 'px'); wrap.style.setProperty('--fsm', fm + 'px');
  const g = splitSync();          // System: the selector takes its share of the stage and the picture fits in what is left
  const ar = ASPECTS[S.set.aspect] || 16 / 9;
  const ins = 2 * cvNum('--pic-inset'), fit = h => { let w = r.width - ins - g.pl, hh = w / ar; if (hh > h) { hh = h; w = hh * ar; } return [Math.floor(w), Math.floor(hh)]; };
  const [cw, ch] = fit(r.height - ins - g.pt);          // the picture fills the stage in every layout, as in full screen: the zoom and full screen strip floats over it in its corner, so the picture never changes with the strip (its width, the speed, or whether it shows)
  stageCanvas.style.width = cw + 'px'; stageCanvas.style.height = ch + 'px';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let W = Math.round(cw * dpr), H = Math.round(ch * dpr);
  const mx = Math.max(W, H); if (mx > 2200) { W = Math.round(W * 2200 / mx); H = Math.round(H * 2200 / mx); }
  if (W !== stageCanvas.width || H !== stageCanvas.height) { previewR.resize(W, H); if (S.pdf && S.spreads.length) { try { drawStage(); } catch (e) {} } }          // a resized canvas is empty: it is drawn again at once, so it never shows blank for a frame
  stageDirty = true; if (SZ.z !== 1) { szClamp(); szApply(false); }
  if (g.show) { if (SZS.z !== 1) { szClamp(SZS); szApply(false, SZS); } selSync(); }
}
/* ---- zoom and fit for the stage: view only (never saved, exported, or a History step), a transform on the picture ---- */
const SZ = { z: 1, x: 0, y: 0, ar: null }, SZS = { z: 1, x: 0, y: 0 }, SZ_MAX = 4;          // the preview's view and, in System, the selector's
const szView = st => st === SZS ? { cv: $('#selCv'), box: $('#sysSel'), cls: $('#sysSel') } : { cv: stageCanvas, box: $('#stageWrap'), cls: $('#stageWrap') };
let szOverPrev = false;          // the pointer last moved over the preview (not the selector)
const szT = () => SPLIT.shown && !szOverPrev ? SZS : SZ;          // the one the keys move: the picture the pointer is over, the selector first while it shows. Each picture's own buttons move that picture.
function szClamp(st = SZ) {
  const { cv, box } = szView(st), mx = Math.max(0, (cv.offsetWidth * st.z - box.clientWidth) / 2 + 60), my = Math.max(0, (cv.offsetHeight * st.z - box.clientHeight) / 2 + 60);
  st.x = clamp(st.x, -mx, mx); st.y = clamp(st.y, -my, my); if (st.z <= 1.001) { st.z = 1; st.x = 0; st.y = 0; }
}
function szButtons() {
  $('#szOut').disabled = $('#szFit').disabled = SZ.z <= 1; $('#szIn').disabled = SZ.z >= SZ_MAX;
  $('#selZOut').disabled = $('#selZFit').disabled = SZS.z <= 1; $('#selZIn').disabled = SZS.z >= SZ_MAX;
}
/* The zoomed preview is cut off at its own half, as the selector's pane cuts its own (`.sys-sel` clips): the half is the stage inside the room the selector and divider take (the wrapper's padding). The clip is in the picture's own dots, the transform undone, so it holds at every zoom and pan. */
function szClip() {
  const cv = stageCanvas, wrap = $('#stageWrap'), z = SZ.z, W = cv.offsetWidth, H = cv.offsetHeight;
  if (z <= 1 || !SPLIT.shown || !W || !H) { cv.style.removeProperty('--zoom-clip'); return; }
  const pl = parseFloat(wrap.style.paddingLeft) || 0, pt = parseFloat(wrap.style.paddingTop) || 0, cx = cv.offsetLeft + W / 2, cy = cv.offsetTop + H / 2;
  const L = Math.max(0, W / 2 + (pl - cx - SZ.x) / z), T = Math.max(0, H / 2 + (pt - cy - SZ.y) / z);
  const R = Math.max(0, W / 2 - (wrap.clientWidth - cx - SZ.x) / z), B = Math.max(0, H / 2 - (wrap.clientHeight - cy - SZ.y) / z);
  cv.style.setProperty('--zoom-clip', 'inset(' + [T, R, B, L].map(v => v.toFixed(2) + 'px').join(' ') + ')');
}
function szApply(smooth, st = SZ) {
  const { cv, cls } = szView(st); cv.style.transition = smooth && !reducedMotion() ? 'transform .34s cubic-bezier(.22,1,.36,1)' : 'none';
  cv.style.transform = st.z === 1 ? '' : 'translate(' + st.x.toFixed(1) + 'px,' + st.y.toFixed(1) + 'px) scale(' + st.z.toFixed(3) + ')'; cls.classList.toggle('zoomed', st.z > 1);
  const wl = $(st === SZS ? '#selWaits' : '#stageWaits'); if (wl) pgWaitHost(wl, cv);          // the labels over the pages move with the picture
  if (st === SZ) szClip();
  if (st === SZS && ERASE.hot) eraseHot(null);          // the picture moved: the × goes until the pointer finds a stroke again
  szButtons();
}
function szAt(nz, cx, cy, smooth, st = SZ) {          // the point under (cx, cy) stays where it is
  const { cv, box } = szView(st), r = box.getBoundingClientRect(); nz = clamp(nz, 1, SZ_MAX);
  const mx = r.left + cv.offsetLeft + cv.offsetWidth / 2, my = r.top + cv.offsetTop + cv.offsetHeight / 2; if (cx == null) { cx = mx; cy = my; }
  const ox = cx - mx, oy = cy - my, px = (ox - st.x) / st.z, py = (oy - st.y) / st.z;
  st.x = ox - nz * px; st.y = oy - nz * py; st.z = nz; szClamp(st); szApply(smooth, st);
}
function szReset(smooth, st = SZ) { st.z = 1; st.x = st.y = 0; szApply(smooth, st); }
function szBind() {
  const wrap = $('#stageWrap'), ptr = new Map(); let pan = null, pinch = null, gz = 1;
  const live = e => S.pdf && !e.target.closest('#stageStrip, .empty, #sysDiv, .sys-nav, .sys-zoom, .sys-tools');
  const at = e => e.target.closest('#sysSel') ? SZS : SZ;          // the picture under the pointer
  [[SZ, 'sz'], [SZS, 'selZ']].forEach(([v, id]) => { $('#' + id + 'In').addEventListener('click', () => szAt(v.z * 1.6, null, null, true, v)); $('#' + id + 'Out').addEventListener('click', () => szAt(v.z / 1.6, null, null, true, v)); $('#' + id + 'Fit').addEventListener('click', () => szReset(true, v)); });          // the preview's strip moves the preview; the selector's own strip moves the selector
  wrap.addEventListener('pointermove', e => { szOverPrev = !e.target.closest('#sysSel'); });
  wrap.addEventListener('wheel', e => {
    if (!live(e)) return; const v = at(e);
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); szAt(v.z * Math.exp(-e.deltaY * 0.012), e.clientX, e.clientY, false, v); }          // a pinch over the picture zooms the picture only; the timeline has its own
    else if (v.z > 1) { e.preventDefault(); v.x -= e.deltaX; v.y -= e.deltaY; szClamp(v); szApply(false, v); }
  }, { passive: false });
  wrap.addEventListener('gesturestart', e => { if (!live(e)) return; e.preventDefault(); e.stopPropagation(); gz = at(e).z; }); wrap.addEventListener('gesturechange', e => { if (!live(e)) return; e.preventDefault(); e.stopPropagation(); szAt(gz * e.scale, e.clientX, e.clientY, false, at(e)); });          // Safari's pinch
  wrap.addEventListener('pointerdown', e => {
    if (!live(e)) return; ptr.set(e.pointerId, [e.clientX, e.clientY]); const v = at(e);
    if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: v.z, v }; pan = null; wrap.setPointerCapture(e.pointerId); }
    else if (v.z > 1 && e.button === 0) { pan = { x: e.clientX, y: e.clientY, ox: v.x, oy: v.y, v }; wrap.setPointerCapture(e.pointerId); wrap.classList.add('panning'); }
  });
  wrap.addEventListener('pointermove', e => {
    if (!ptr.has(e.pointerId)) return; ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && ptr.size >= 2) { const [a, b] = [...ptr.values()]; szAt(pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, false, pinch.v); }
    else if (pan) { const v = pan.v; v.x = pan.ox + e.clientX - pan.x; v.y = pan.oy + e.clientY - pan.y; szClamp(v); szApply(false, v); }
  });
  const up = e => { ptr.delete(e.pointerId); if (ptr.size < 2) pinch = null; if (!ptr.size) { pan = null; wrap.classList.remove('panning'); } };
  wrap.addEventListener('pointerup', up); wrap.addEventListener('pointercancel', up);
}
function prefetchAround() {
  if (!previewR || !S.spreads.length) return;
  const st = frameState(S.time), want = [];
  for (let i = st.spread - 1; i <= st.spread + 2; i++) { const sp = S.spreads[i]; if (sp) want.push(sp[0], sp[1]); }
  // current first so it is rendered before neighbors
  const cur = pagesFor(st); previewR.prefetch(cur.concat(want));
}
let lastSpreadShown = -1, fadeSeenT = NaN;
function drawStage() {
  const st = frameState(S.time);
  if (S.time !== fadeSeenT) { if (fadeLookAt !== S.time) fadeLookAt = NaN; fadeSeenT = S.time; }          // any move that is not a scrub (or the end of playback) forgets the looked-at time, however it was made
  if (!Transport.playing && fadeLookAt !== S.time) st.fade = 1;      // the paused preview shows the full picture, except where you scrubbed to: there it shows the fade under the playhead
  previewR.render(st);
  pageWaitSync(); if (previewR.fx.size) stageDirty = true;
  if (st.spread !== lastSpreadShown) { lastSpreadShown = st.spread; prefetchAround(); updateInfo(); }
  if (SPLIT.shown) selSync();          // System: the selector follows the playhead
  eraseSync();          // and the eraser button follows what the selector shows
}

/* ====================================================================
   Timeline (canvas)
   ==================================================================== */
const TL = {
  canvas: $('#tl'), scroller: $('#tlScroll'), inner: $('#tlInner'), dpr: 1, vw: 800, h: 190,
  rulerH: 26, trackY: 34, trackH: 64, waveY: 108, waveH: 70,
  staticDirty: true, overlayDirty: true, drag: null, hover: -1, hoverX: 0, C: {}, sel: [], selN: 0, box: null
};
TL.ctx = TL.canvas.getContext('2d');
TL.sc = document.createElement('canvas'); TL.sctx = TL.sc.getContext('2d');

function readColors() {
  const cs = getComputedStyle(document.documentElement), g = n => cs.getPropertyValue(n).trim();
  TL.C = { bad: g('--bad'), bg: g('--panel'), ink: g('--ink'), muted: g('--muted'), line: g('--line'), hairline: g('--hairline'), block: g('--block'), wave: g('--wave'), turn: g('--turn'), fade: g('--fade'), cred: g('--cred'), credSoft: g('--cred-soft'), turnSoft: g('--turn-soft'), turnSys: g('--turn-sys'), accentSoft: g('--accent-soft'), play: g('--play'), accent: g('--accent'), panel2: g('--panel2'), pill: g('--pill-bg'), paper: g('--paper'), paperWait: g('--paper-wait'), thumbEdge: g('--thumb-edge'), gripTurn: g('--grip-on-turn'), gripCred: g('--grip-on-cred'), shadeGlass: g('--tl-shade-glass'), accentInk: g('--accent-ink'), onDark: g('--on-dark'), pillInk: g('--pill-ink'), heal: g('--heal'), cut: g('--cut'), stageWaitTint: g('--stage-wait-tint'), specWait: g('--spec-wait'), specShadow: g('--spec-shadow'), specHair: g('--spec-hair'), specTipBg: g('--spec-tip-bg'), specBoxEdge: g('--spec-box-edge'), specBoxShadow: g('--spec-box-shadow'), aePaperShade: g('--ae-paper-shade'), aeWaveHi: g('--ae-wave-hi'), aeVeilShadow: g('--ae-veil-shadow'), aeTrimShade: g('--ae-trim-shade') };
  TL.staticDirty = true;
  aeColorsChanged();          // the editors' pictures are drawn again in the new theme, in the same frame
  peColorsChanged();
}
/* The timeline's x axis: audio time, with a little empty room at both ends where the video's start and end handles can be
   dragged outward. While a handle is being dragged the axis is frozen, so the handle follows the pointer. */
const TL_ROOM = 36;
const TL_ZOOM = { min: 0.02, max: 400 };          // pixels per second: the buttons, the slider, a pinch, the keys, and Fit all stop here (the floor lets Fit show a long piece in a narrow window)
const TL_PAD = 8, TL_TXT = 31;          // a page block: the same space above its picture and below its time line, and the height of the two text lines with the space between (6 + 15 + 10)
const tlLo = () => TL.drag && (TL.drag.kind === 'trim' || TL.drag.kind === 'seam') ? TL.drag.lo : TL.hold ? Math.min(TL.hold.lo, Math.min(S.vStart, 0)) : Math.min(S.vStart, 0);
const tlHi = () => TL.drag && TL.drag.kind === 'seam' ? Math.max(TL.drag.hi, vEnd(), S.audio ? S.audio.duration : 0) : TL.drag && TL.drag.kind === 'trim' ? TL.drag.hi : TL.hold ? Math.max(TL.hold.hi, vEnd(), S.audio ? S.audio.duration : 0) : Math.max(vEnd(), S.audio ? S.audio.duration : 0);
const tlInnerWidth = () => Math.max(TL.vw + (TL.hold ? TL.hold.pad || 0 : 0), Math.ceil(2 * TL_ROOM + (tlHi() - tlLo()) * S.pxPerSec - 1e-6));          // while a glide runs, a zoomed-out axis (narrower than the window) keeps the scroll room the glide needs to travel
const t2x = t => TL_ROOM + (t - tlLo()) * S.pxPerSec - TL.scroller.scrollLeft;
const x2t = x => (x + TL.scroller.scrollLeft - TL_ROOM) / S.pxPerSec + tlLo();
/* Fit shows the video, bracket to bracket (the axis still holds the whole audio, so the rest is a scroll away). A dragged bracket holds the span it started from. */
const fitLo = () => TL.drag && TL.drag.kind === 'trim' ? TL.drag.fitLo : S.vStart;
const fitHi = () => TL.drag && TL.drag.kind === 'trim' ? TL.drag.fitHi : vEnd();
const fitPps = () => clamp((TL.vw - 2 * TL_ROOM) / Math.max(1, fitHi() - fitLo()), TL_ZOOM.min, TL_ZOOM.max);
const fitScroll = () => { TL.scroller.scrollLeft = Math.max(0, (fitLo() - tlLo()) * S.pxPerSec); };
/* The timeline's header gives way by measure, never by a fixed width: each step is taken only when the row before it would wrap. First the slider goes (minus, plus, and Fit are one pill), then Undo, Redo, and History become icons,
   then the bar is a grid of rows. The classes are in style.css (.tl-pill, .tl-ico, .tl-rows); each step keeps what the one before did. */
const TL_BAR_STEPS = [[], ['tl-pill'], ['tl-pill', 'tl-ico'], ['tl-pill', 'tl-ico', 'tl-rows']];
function tlBarFit() {
  const bar = document.querySelector('.tl-bar'); if (!bar || !bar.getClientRects().length) return;
  const put = n => ['tl-pill', 'tl-ico', 'tl-rows'].forEach(k => bar.classList.toggle(k, TL_BAR_STEPS[n].includes(k)));
  const wraps = () => { const r = [...bar.children].map(e => e.getBoundingClientRect()).filter(q => q.width > 0); return r.length > 1 && Math.max(...r.map(q => q.top)) >= Math.min(...r.map(q => q.bottom)); };
  let use = TL_BAR_STEPS.length - 1;
  for (let n = 0; n < use; n++) { put(n); if (!wraps()) { use = n; break; } }
  put(use);
}
function layoutTimeline() {
  tlGlideStop();
  const sc = TL.scroller, vw = Math.max(200, sc.clientWidth), h = Math.max(150, sc.clientHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  TL.dpr = dpr; TL.vw = vw; TL.h = h;
  const cw = Math.round(vw * dpr), ch = Math.round(h * dpr);          // setting a canvas size wipes it, so only do it when the size really changed
  if (TL.canvas.width !== cw) TL.canvas.width = cw;
  if (TL.canvas.height !== ch) TL.canvas.height = ch;
  TL.canvas.style.width = vw + 'px'; TL.canvas.style.height = h + 'px';
  if (TL.sc.width !== cw) TL.sc.width = cw;
  if (TL.sc.height !== ch) TL.sc.height = ch;
  const gp = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tl-gap')) || 6;          // the one space above the page strip, between the two strips, and under the audio strip
  TL.trackY = TL.rulerH + gp; TL.trackH = clamp(Math.round(h * 0.42), 68, 92); TL.waveY = TL.trackY + TL.trackH + gp; TL.waveH = Math.max(36, h - TL.waveY - gp);
  if (S.fitMode) { setZoom(fitPps(), 0, true); fitScroll(); }
  else TL.inner.style.width = tlInnerWidth() + 'px';
  TL.staticDirty = true;
}
/* A bracket that lands (or is double-clicked home) changes what the timeline shows: what Fit fits, or how much empty room the axis keeps. The view glides from the picture it had to the one it now has while the bracket stays on its time,
   so the bracket and the view are one motion, not a jump followed by a slide. The axis keeps the room of both pictures until it lands. */
const tlVS = () => TL.glideT ? TL.glideT.s : S.vStart;          // the video's zero as drawn: the gliding marker's time during a reset glide, else the start
const tlMap = (lo = tlLo()) => ({ b: S.pxPerSec, a: TL_ROOM - lo * S.pxPerSec - TL.scroller.scrollLeft });
function tlGlideStop() {          // ends a glide where it is: what is on screen stays, and the axis goes back to its own room
  if (!TL.hold && !TL.glideId) return; cancelAnimationFrame(TL.glideId); TL.glideId = 0; TL.glideT = null; TL.scroller.classList.remove('gliding');
  if (TL.hold) { const m = tlMap(); TL.hold = null; if (!TL.drag) { TL.inner.style.width = tlInnerWidth() + 'px'; TL.scroller.scrollLeft = Math.max(0, TL_ROOM - tlLo() * m.b - m.a); } TL.staticDirty = true; }
}
function tlGlide(from) {
  tlGlideStop();
  const to = tlMap(); if (reducedMotion() || (Math.abs(to.a - from.a) < 1 && Math.abs(to.b / from.b - 1) < 1e-3)) return;
  TL.hold = { lo: Math.min(tlLo(), from.lo), hi: Math.max(tlHi(), from.hi), pad: 0 }; TL.hold.pad = Math.max(0, Math.ceil(TL_ROOM - tlLo() * to.b - to.a)); const s1 = S.vStart, e1 = vEnd(), lerp = (u, v, k) => u + (v - u) * k;
  const put = m => { S.pxPerSec = m.b; TL.inner.style.width = tlInnerWidth() + 'px'; TL.scroller.scrollLeft = Math.max(0, TL_ROOM - tlLo() * m.b - m.a); $('#zoom').value = zoomToSlider(m.b); paintRange($('#zoom')); TL.staticDirty = true; };
  const t0 = performance.now(), D = 700; TL.scroller.classList.add('gliding'); put(from); TL.glideT = { s: from.s, e: from.e };
  (function step(now) {
    if (TL.drag) { tlGlideStop(); return; }
    const k = clamp((now - t0) / D, 0, 1), e = .5 - Math.cos(Math.PI * k) / 2;
    TL.glideT = { s: lerp(from.s, s1, e), e: lerp(from.e, e1, e) };          // the brackets travel in time on the same curve as the view, so the two read as one motion
    if (k >= 1) { put(to); TL.hold = null; TL.glideId = 0; TL.glideT = null; put(to); TL.scroller.classList.remove('gliding'); return; }
    put({ b: Math.exp(Math.log(from.b) + (Math.log(to.b) - Math.log(from.b)) * e), a: from.a + (to.a - from.a) * e }); TL.glideId = requestAnimationFrame(step);
  })(t0);
}
function zoomToSlider(pps) { const lo = Math.log(TL_ZOOM.min), hi = Math.log(TL_ZOOM.max); return Math.round(100 * (Math.log(pps) - lo) / (hi - lo)); }
function sliderToZoom(v) { const lo = Math.log(TL_ZOOM.min), hi = Math.log(TL_ZOOM.max); return Math.exp(lo + (hi - lo) * v / 100); }
function setZoom(pps, anchorX, keepFit) {
  tlGlideStop();
  const sc = TL.scroller; if (anchorX == null) anchorX = TL.vw / 2;
  const ta = x2t(anchorX);
  S.pxPerSec = clamp(pps, TL_ZOOM.min, TL_ZOOM.max);
  TL.inner.style.width = tlInnerWidth() + 'px';
  sc.scrollLeft = (ta - tlLo()) * S.pxPerSec + TL_ROOM - anchorX;
  $('#zoom').value = zoomToSlider(S.pxPerSec); paintRange($('#zoom'));
  if (!keepFit) S.fitMode = false;
  TL.staticDirty = true;
}
/* Fit: the video, bracket to bracket, fills the window less the room at each end (and it stays fitted when the window resizes); the rest of the audio is a scroll away */
function zoomFit() { layoutTimeline(); S.fitMode = true; setZoom(fitPps(), 0, true); fitScroll(); }

function drawRuler(c) {
  const { C, vw, rulerH } = TL;
  if (TL.glass) { c.save(); c.globalAlpha = cvNum('--tl-ruler-glass-a'); c.fillStyle = C.ink; c.fillRect(0, 0, vw, rulerH); c.restore(); } else { c.fillStyle = C.panel2; c.fillRect(0, 0, vw, rulerH); }
  c.strokeStyle = C.line; c.beginPath(); c.moveTo(0, rulerH - .5); c.lineTo(vw, rulerH - .5); c.stroke();
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 3600, 7200, 14400, 43200];
  let step = steps.find(s => s * S.pxPerSec >= 80) || 43200;
  const base = tlVS(), t0 = Math.max(0, x2t(0) - base), t1 = Math.min(duration(), x2t(vw) - base);   // the ruler counts video time
  c.font = rulerFont(); c.textBaseline = 'alphabetic'; c.fillStyle = C.muted; c.strokeStyle = C.muted;
  const minor = step / 5, labelY = rulerLabelY(c, rulerH);
  c.globalAlpha = cvNum('--tl-tick-a'); c.beginPath();
  for (let t = Math.floor(t0 / minor) * minor; t <= t1 + 1e-6; t += minor) { if (t < 0) continue; const x = Math.round(t2x(base + t)) + .5; c.moveTo(x, rulerH - 5); c.lineTo(x, rulerH); }
  c.stroke(); c.globalAlpha = 1;
  for (let t = Math.floor(t0 / step) * step; t <= t1 + 1e-6; t += step) {
    if (t < 0) continue;
    const x = Math.round(t2x(base + t)) + .5;
    c.beginPath(); c.moveTo(x, rulerH - 10); c.lineTo(x, rulerH); c.stroke();
    if (t > 0) c.fillText(fmt(t, step < 1 ? 1 : 0).replace(/\.0$/, ''), x + 4, labelY);          // the 0:00 under the start grip is drawn with the grip (drawTrimHandles), so it moves with it
  }
}
function roundRect(c, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
/* The timeline's shared parts. Each is drawn from the page's tokens (sizes, corners, and type through cvNum and cvFont in core.js; colors through readColors), so a page block, a marker,
   a grip, or a tag looks the same wherever it is used and follows the theme. A new lane or marker uses these and never gets numbers or colors of its own. */
const tlFont = { label: () => cvFont('caption', '600'), time: () => cvFont('note'), empty: () => cvFont('body'), tag: () => cvFont('caption', '600') };
const TL_TIME_DY = 15;          // a block's time line sits this far under its label's top
/* a block on a lane (a page, a spread, a System page, the credits card): its shape, fill, and edge; what follows is clipped to it */
function tlBlock(c, x0, x1, y, h, edge) { roundRect(c, x0 + 1, y, Math.max(2, x1 - x0 - 2), h, cvNum('--r-sm')); c.fillStyle = TL.C.block; c.fill(); c.strokeStyle = edge || TL.C.line; c.stroke(); c.clip(); }
/* a page's picture in a block, on dim paper until it is drawn, with the shared thumbnail edge */
function tlThumb(c, img, x, y, w, h) { if (img) c.drawImage(img, x, y, w, h); else { c.fillStyle = TL.C.paperWait; c.fillRect(x, y, w, h); } c.strokeStyle = TL.C.thumbEdge; c.strokeRect(x + .5, y + .5, w - 1, h - 1); }
/* a block's two lines: its name, and its time range in video time */
function tlBlockLabel(c, x, y, lbl) { c.textBaseline = 'top'; c.font = tlFont.label(); c.fillStyle = TL.C.ink; c.fillText(lbl, x, y); }          // a block's name alone, when its lane is too short for the time line too
function tlBlockText(c, x, y, lbl, a, b) {
  tlBlockLabel(c, x, y, lbl);
  c.font = tlFont.time(); c.fillStyle = TL.C.muted; c.fillText(fmt(a - tlVS()) + ' – ' + fmt(b - tlVS()), x, y + TL_TIME_DY);
}
/* the words on an empty lane */
function tlEmpty(c, y, h, txt) { c.fillStyle = TL.C.muted; c.font = tlFont.empty(); c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillText(txt, TL.vw / 2, y + h / 2); c.textAlign = 'left'; }
/* a marker or grip that is hovered or grabbed glows in its own color, more as it swells */
function tlGlow(c, col, sc) { if (sc > 1.02) { c.shadowColor = col; c.shadowBlur = (sc - 1) * 60; } }
/* a marker's handle (a page turn, a system turn, the credits end): a pill in its color, with two grip lines when it has room */
function tlMark(c, x, cy, w, h, sc, col, grip) {
  c.save(); tlGlow(c, col, sc); roundRect(c, x - w / 2, cy - h / 2, w, h, w / 2); c.fillStyle = col; c.fill(); c.restore();
  if (!grip) return;
  const dx = cvNum('--tl-grip-dx') * sc, hy = cvNum('--tl-grip-hy') * sc;
  c.strokeStyle = grip; c.lineWidth = cvNum('--tl-grip-w'); c.beginPath(); c.moveTo(x - dx, cy - hy); c.lineTo(x - dx, cy + hy); c.moveTo(x + dx, cy - hy); c.lineTo(x + dx, cy + hy); c.stroke(); c.lineWidth = 1;
}
/* a grip that trims (the video's start and end brackets): a line from the ruler to the bottom of the lowest lane, and a tab in the ruler on the side it holds (dir 1: a start, the tab after the line; -1: an end, before it) */
const TL_GRIP = { get w() { return cvNum('--tl-tab-w'); }, get h() { return cvNum('--tl-tab-h'); } };
function tlGrip(c, x, dir, sc, hot, bottom) {
  const tw = TL_GRIP.w * sc, th = TL_GRIP.h * sc, tabCy = TL.rulerH / 2;
  c.save(); c.fillStyle = TL.C.accent; if (hot) tlGlow(c, TL.C.accent, sc);
  c.fillRect(x - 1, 0, 2, bottom);
  roundRect(c, dir > 0 ? x + 2 : x - 2 - tw, tabCy - th / 2, tw, th, cvNum('--r-mark') * sc); c.fill(); c.restore();
  return tw;
}
/* A part's edge handle (its start and its end), on the audio lane and on the Audio Editor's waveform: a slim rounded bar in the accent color just inside the block's outer edge, with three dots stacked and centered both ways.
   It shows when pointed at or held, and glows when held. It is not the trim marker's grip (tlGrip). x: the block's edge; dir 1 for a start (the bar after the edge), -1 for an end (before it); top and bot: the lane's own top and bottom. */
const TL_BAR = { get w() { return cvNum('--tl-bar-w'); }, get inset() { return cvNum('--tl-bar-inset'); }, get dot() { return cvNum('--tl-bar-dot'); }, get step() { return cvNum('--tl-bar-step'); }, get zone() { return cvNum('--tl-bar-zone'); }, get zoneTouch() { return cvNum('--edge-zone-touch'); } };          // the handle's width, its space inside the block's edge and above and below it, a dot's radius, the dots' spacing, and how far from the edge a pointer takes it (px; a finger's reach is the token --edge-zone-touch))
const TL_SNAP = 6;          // how close (px) an edge, or a trim bracket, sticks to full length or to the audio's own start and end
const TL_SPACE = { get dots() { return [0.1, cvNum('--tl-space-gap')]; }, get line() { return cvNum('--tl-space-line'); }, get stripe() { return cvNum('--tl-cut-stripe'); } };          // space's dotted center line (dash and gap, width), and the gap between the stripes that mark a cut (px)
function tlEdgeBar(c, x, dir, top, bot, sc) {
  const w = TL_BAR.w, x0 = dir > 0 ? x + TL_BAR.inset : x - TL_BAR.inset - w, y0 = top + TL_BAR.inset, h = Math.max(w, bot - top - 2 * TL_BAR.inset), cx = x0 + w / 2, cy = y0 + h / 2;
  c.save(); c.translate(cx, cy); c.scale(sc, sc); c.translate(-cx, -cy); tlGlow(c, TL.C.accent, sc);
  roundRect(c, x0, y0, w, h, cvNum('--r-sm')); c.fillStyle = TL.C.accent; c.fill(); c.shadowBlur = 0; c.fillStyle = TL.C.accentInk;
  for (let i = -1; i <= 1; i++) { c.beginPath(); c.arc(cx, cy + i * TL_BAR.step, TL_BAR.dot, 0, 2 * Math.PI); c.fill(); }
  c.restore();
}
/* Space inside a block: the lane's own background sunken under the block, with a dotted line through the middle and no words. tint: the soft accent while it is being added */
function tlSpace(c, x0, x1, y, h, tint, cy) {
  if (x1 - x0 < 1) return; const { C } = TL, my = cy != null ? cy : y + h / 2;
  c.save(); c.beginPath(); c.rect(x0, y, x1 - x0, h); c.clip(); c.fillStyle = C.bg; c.fillRect(x0, y, x1 - x0, h);
  if (tint) { c.fillStyle = C.accentSoft; c.fillRect(x0, y, x1 - x0, h); }
  c.fillStyle = C.hairline; c.fillRect(x0, y, x1 - x0, 1);
  c.strokeStyle = C.muted; c.lineWidth = TL_SPACE.line; c.lineCap = 'round'; c.setLineDash(TL_SPACE.dots); c.beginPath(); c.moveTo(x0 + TL_BAR.inset, my); c.lineTo(x1 - TL_BAR.inset, my); c.stroke();
  c.restore();
}
/* what an edge held in will cut: diagonal stripes in the warning color over the stretch */
function tlCutMark(c, x0, x1, y, h) {
  if (x1 - x0 < 1) return; c.save(); c.beginPath(); c.rect(x0, y, x1 - x0, h); c.clip(); c.globalAlpha = cvNum('--tl-cut-fill-a'); c.fillStyle = TL.C.bad; c.fillRect(x0, y, x1 - x0, h); c.globalAlpha = cvNum('--tl-cut-line-a'); c.strokeStyle = TL.C.bad; c.lineWidth = 1; c.beginPath();
  for (let x = x0 - h; x < x1; x += TL_SPACE.stripe) { c.moveTo(x, y + h); c.lineTo(x + h, y); }
  c.stroke(); c.restore();
}
/* a tag: the dark label over the timeline (a marker's name and time, what a grip will do). y: its top (tlTagY gives the usual places) */
const tlTagH = () => cvNum('--type-caption') + 2 * cvNum('--gap-label');
/* an edge's tag sits at the foot of the audio lane, under every part's label; a lane too short for that (the handle's dots would be under it) puts it just above the lane */
function tlLaneTagY() {
  const gap = cvNum('--gap-tight'), foot = TL.waveY + TL.waveH - tlTagH() - gap, dots = TL.waveY + TL.waveH / 2 + TL_BAR.step + TL_BAR.dot;
  return foot > dots + gap ? foot : TL.waveY - tlTagH() - gap;
}
const tlTagY = where => where === 'lane' ? tlLaneTagY() : where === 'ruler' ? TL.rulerH + cvNum('--gap-label') : TL.trackY - tlTagH() - cvNum('--gap-tight') < TL.rulerH ? TL.trackY + TL.trackH + cvNum('--gap-sub') : TL.trackY - tlTagH() - cvNum('--gap-tight');
function tlTag(c, x, y, txt, vw = TL.vw) {          // vw: the width of the canvas it is drawn on (the Audio Editor's waveform has its own)
  const pad = cvNum('--gap-head'), edge = cvNum('--gap-label'), h = tlTagH(); c.font = tlFont.tag(); const w = c.measureText(txt).width + 2 * pad, bx = clamp(x - w / 2, edge, vw - w - edge);
  c.fillStyle = TL.C.ink; roundRect(c, bx, y, w, h, cvNum('--r-sm')); c.fill();
  c.fillStyle = TL.C.bg; c.textBaseline = 'middle'; c.fillText(txt, bx + pad, y + h / 2 + .5);
}
/* A trim handle drawn as a bracket: "[" for a start (dir 1), "]" for an end (dir -1). It wraps AROUND the content: its inner edge is the
   content's own outline (a rectangle whose corners have radius R), and the bracket is a band of thickness t just outside it, so the curves are
   concentric and match exactly. x is the content's edge, y0 / y1 its top and bottom, arm how far the arms reach in over the content. */
function drawBracket(c, x, y0, y1, dir, t, arm, R) {
  R = Math.min(R, (y1 - y0) / 2 - 1); const PI = Math.PI;
  c.save(); c.translate(x, 0); if (dir < 0) c.scale(-1, 1);
  c.beginPath();
  c.moveTo(arm, y0 - t); c.lineTo(R, y0 - t);
  c.arc(R, y0 + R, R + t, -PI / 2, PI, true);               // outer top-left corner
  c.lineTo(-t, y1 - R);
  c.arc(R, y1 - R, R + t, PI, PI / 2, true);                // outer bottom-left corner
  c.lineTo(arm, y1 + t); c.lineTo(arm, y1); c.lineTo(R, y1);
  c.arc(R, y1 - R, R, PI / 2, PI, false);                   // inner bottom-left corner (the content's own curve)
  c.lineTo(0, y0 + R);
  c.arc(R, y0 + R, R, PI, PI * 1.5, false);                 // inner top-left corner
  c.lineTo(arm, y0);
  c.closePath(); c.fill(); c.restore();
}
/* where the first and last page blocks sit: they follow the sliding trim brackets (so cutting the audio in the Audio Editor moves everything together),
   except while the very first media is arriving, when the blocks stay put and the brackets ride along with the reveal */
function trimShown() {
  const T = TL.trimD;
  return !T || TL.intro || (TL.drag && TL.drag.kind === 'trim') || reducedMotion() ? { s: S.vStart, e: vEnd() } : T;
}
function spreadBounds(i) {
  const n = S.spreads.length, sh = trimShown();
  return [i === 0 ? sh.s : shownTurn(i - 1), i === n - 1 ? sh.e : shownTurn(i)];
}
/* the waveform and page blocks ease in when they first appear */
const REVEAL = { wave: 1400, blocks: 900 };
function rvStart(k) {
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  (TL.rv || (TL.rv = {}))[k] = performance.now();
  if (!TL.introSeen) { TL.introSeen = true; TL.intro = { t0: performance.now(), D: REVEAL[k] }; }        // the first media to arrive sets the pace the trim brackets ride along with
  else TL.snapTrim = true;                                                                                // later media re-space the page turns at once, so the brackets stay glued to the end of the blocks instead of sliding again
}
/* one shared sweep for everything that arrives: it starts fast and slows, and each block or slice of waveform grows as the sweep reaches it */
const rvFront = p => 1 - Math.pow(1 - p, 3);
const rvLead = p => Math.min(1, 1.35 * rvFront(p));          // how far along the media the sweep (and the trim bracket riding it) has got
const rvGrow = (p, u) => clamp((1.35 * rvFront(p) - u) / 0.35, 0, 1);      // each block or slice of waveform grows just after the sweep passes it
function rvProgress(k) { const t0 = TL.rv && TL.rv[k]; if (t0 == null) return 1; const p = (performance.now() - t0) / REVEAL[k]; if (p >= 1) { TL.rv[k] = null; return 1; } return p; }
function rvActive() { return !!TL.rv && Object.keys(TL.rv).some(k => TL.rv[k] != null); }
/* System groups the timeline by page: one block per page (a card for the credits), its systems as cells. Each entry in S.spreads is still one system, so turns, Undo, and saved settings address systems as before. */
function sysBlocks() {
  const out = [];
  S.spreads.forEach((sp, i) => {
    const page = sp[1] >= 0 ? sysPage(sp[1]) : null, last = out[out.length - 1];
    if (page != null && last && last.page === page) { last.i1 = i; return; }
    out.push({ page, i0: i, i1: i });
  });
  out.forEach(q => { q.a = spreadBounds(q.i0)[0]; q.b = spreadBounds(q.i1)[1]; q.n = q.i1 - q.i0 + 1; });
  return out;
}
/* what a turn is in System: the system turns inside a page's block are the skinny handle, the turns between blocks are the page turn */
function sysTurnInfo(i) {
  const a = sysOn() && S.spreads[i], b = a && S.spreads[i + 1]; if (!b) return null;
  const pa = a[1] >= 0 ? sysPage(a[1]) : null, pb = b[1] >= 0 ? sysPage(b[1]) : null;
  return { page: pa, k: pa == null ? 0 : sysNo(a[1]), inner: pa != null && pa === pb };
}
function drawSysBlocks(c) {
  const busy = sysBusy(), dim = clamp(hsGet('sysdim', busy ? INACTIVE : 1), .3, 1);          // while systems are found the page blocks stay, dimmed, with no cells; they rise to full strength once when it ends
  const { C, vw, trackY, trackH } = TL, pa = S.pdf ? S.pdf.aspect : .77, th = Math.max(18, trackH - 2 * TL_PAD - TL_TXT), tw = th * pa, bp = rvProgress('blocks'), last = S.spreads.length - 1;
  const at = (t, a, b, i) => t >= a && (t < b || (i === last && t <= b));
  sysBlocks().forEach(q => {
    const x0 = t2x(q.a), x1 = t2x(q.b); if (x1 < -4 || x0 > vw + 4) return;
    const r = q.page == null ? null : SYS.byPage.get(q.page), cells = !busy && r && r.systems.length ? q.n : 0, card = q.page == null;
    c.save(); c.globalAlpha = dim;
    if (bp < 1) { const k = rvGrow(bp, clamp((q.a - S.vStart) / Math.max(1e-6, vEnd() - S.vStart), 0, 1)), e = 1 - Math.pow(1 - k, 3); c.globalAlpha = e * dim; c.translate(0, (1 - e) * 8); }
    tlBlock(c, x0, x1, trackY, trackH, card ? C.cred : C.line);
    if (at(S.time, q.a, q.b, q.i1)) { c.save(); c.globalAlpha *= cvNum('--tl-sys-now-a'); c.fillStyle = C.accent; c.fillRect(x0, trackY, x1 - x0, trackH); c.restore(); }          // the block under the playhead
    for (let j = 0; j < cells; j++) {
      const [ca, cb] = spreadBounds(q.i0 + j);
      if (at(S.time, ca, cb, q.i0 + j)) { c.fillStyle = C.accentSoft; c.fillRect(t2x(ca), trackY, t2x(cb) - t2x(ca), trackH); }          // the system under the playhead
      if (j) { c.save(); c.globalAlpha *= cvNum('--tl-sys-div-a'); c.fillStyle = C.turnSys; c.fillRect(Math.round(t2x(ca)), trackY, 1, trackH); c.restore(); }
    }
    const tx = Math.max(x0 + 7, 7), y = trackY + TL_PAD;
    if (!card) tlThumb(c, slotThumb(q.page), tx, y, tw, th);
    tlBlockText(c, tx + 1, y + th + cvNum('--gap-tight'), card ? 'Credits' : 'p. ' + pageNo(q.page), q.a, q.b);
    c.restore();
  });
}
function drawBlocks(c) {
  if (sysOn()) return drawSysBlocks(c);
  const { C, vw, trackY, trackH } = TL, n = S.spreads.length, pa = S.pdf ? S.pdf.aspect : .77;
  const th = Math.max(18, trackH - 2 * TL_PAD - TL_TXT), tw = th * pa, bp = rvProgress('blocks');      // smaller pictures, with the page numbers and times stacked underneath them
  for (let i = 0; i < n; i++) {
    const [a, b] = spreadBounds(i);
    const x0 = t2x(a), x1 = t2x(b);
    if (x1 < -4 || x0 > vw + 4) continue;
    c.save();
    if (bp < 1) { const k = rvGrow(bp, clamp((a - S.vStart) / Math.max(1e-6, vEnd() - S.vStart), 0, 1)), e = 1 - Math.pow(1 - k, 3); c.globalAlpha = e; c.translate(0, (1 - e) * 8); }       // blocks rise as the sweep reaches them
    tlBlock(c, x0, x1, trackY, trackH, S.spreads[i].credits ? C.cred : C.line);
    const sp = S.spreads[i], tx = Math.max(x0 + 7, 7);
    const labelX = tx + 1;                       // the text sits under the page pictures, at the block's left edge
    let col = 0;                                   // a page that is alone in its spread takes the front spot
    [0, 1].forEach(k => {
      const idx = sp[k]; if (idx < 0) return;
      tlThumb(c, slotThumb(idx), tx + col++ * (tw + cvNum('--gap-sub')), trackY + TL_PAD, tw, th);
    });
    const sysTag = sysOn() && sp[1] >= 0 && (SYS.byPage.get(sysPage(sp[1])) || { systems: [] }).systems.length > 1 ? ' · sys. ' + (sysNo(sp[1]) + 1) : '';
    let lbl = sp.credits || (sp[0] === -1 && sp[1] === CARD) ? 'Credits' : (sp[0] >= 0 && sp[1] >= 0) ? 'pp. ' + pageNo(sp[0]) + '–' + pageNo(sp[1]) : 'p. ' + pageNo(sp[0] >= 0 ? sp[0] : sp[1]);
    c.font = tlFont.label(); lbl += sysTag;
    if (c.measureText(lbl).width > x1 - labelX - cvNum('--gap-head')) lbl = lbl.replace('Pages ', 'pp. ').replace('Page ', 'p. ');       // a narrow block gets the short form
    tlBlockText(c, labelX, trackY + TL_PAD + th + cvNum('--gap-tight'), lbl, a, b);
    c.restore();
  }
}
/* a lane: white-ish with a faint tint and a hairline edge, so the PDF row and the audio row read as two separate rows */
function drawLane(c, y, h) {
  const { C, vw } = TL;
  roundRect(c, 0.5, y + 0.5, vw - 1, h - 1, cvNum('--r-sm'));
  if (!TL.glass) { c.fillStyle = C.panel2; c.fill(); }
  c.save(); c.globalAlpha = TL.glass ? cvNum('--tl-lane-glass-a') : cvNum('--tl-lane-tint-a'); c.fillStyle = C.ink; c.fill(); c.restore();
  c.save(); c.globalAlpha = TL.glass ? cvNum('--tl-lane-edge-glass-a') : 1; c.strokeStyle = C.line; c.lineWidth = 1; c.stroke(); c.restore();
}
function drawWave(c) {
  const { C, vw, waveY, waveH } = TL;
  drawLane(c, waveY, waveH);
  if (!S.audio) {
    tlEmpty(c, waveY, waveH, 'Add your audio to see its waveform here'); return;
  }
  const d = soundSet(), pk = S.audio.preview ? srcTp(S.audio) : aeShownPeaks(d), G = audioGain(), cap = limOn(d) ? Math.pow(10, (LIM_CEIL - LIM_GUARD) / 20) : 0, cy = waveY + waveH / 2, half = waveH / 2 - 3;          // the sound that comes out, at its real level against full scale (as the Audio Editor draws it)
  c.fillStyle = C.wave;
  const endX = t2x(S.audio.duration), wp = rvProgress('wave');
  if (audLive().length > 1) { drawParts(c, pk, G, cap, wp, endX); return; }          // several files: each is a block like a page's
  tlWaveCols(c, pk, G, cap, wp, endX, 0, vw, cy, half); drawLoneSpace(c);
}
/* the waveform's columns from x0 to x1: the tallest peak under each pixel, at its real level against full scale. sh: seconds the sound is drawn later than it is (a part that is moving over) */
function tlWaveCols(c, pk, G, cap, wp, endX, x0, x1, cy, half, sh = 0) {
  for (let x = Math.max(0, Math.floor(x0)); x < Math.min(TL.vw, Math.ceil(x1)); x++) {
    if (x > endX + sh * S.pxPerSec) break;
    const t0 = x2t(x) - sh, t1 = x2t(x + 1) - sh; if (t1 < 0) continue;
    let i0 = Math.max(0, Math.floor(t0 * 100)), i1 = Math.min(pk.length - 1, Math.max(i0, Math.ceil(t1 * 100)));
    let m = 0; for (let i = i0; i <= i1; i++) if (pk[i] > m) m = pk[i];
    let g = 1; if (wp < 1) { const k = rvGrow(wp, x / Math.max(1, endX)); g = 1 - Math.pow(1 - k, 3); }       // the waveform grows in from the left, on the same sweep as everything else
    const a = Math.max(1, Math.min(1, cap ? Math.min(cap, m * G) : m * G) * half * g);
    c.fillRect(x, cy - a, 1, a * 2);
  }
}
/* A part's label: its place in the recording and its file's name ("1. Allegro"). The name shortens to fit the block, never the number; the hovered part leaves room after it for its × */
function partLabel(c, j, x0, x1, noX) {
  const pre = partNo(j) + '. ', x = Math.max(x0 + 7, 7) + 1; c.font = tlFont.label();
  const room = x1 - x - cvNum('--gap-head') - (!noX && j === TL.hoverPart ? cvNum('--erase-x') + cvNum('--gap-tight') : 0); let name = fileBase(partName(S.audio.parts[j].n));
  while (name.length > 1 && c.measureText(pre + name).width > room) name = name.slice(0, -2) + '…';
  const text = pre + name; return { x, text, w: c.measureText(text).width };
}
/* The audio lane with several files: each part is a block drawn by the page blocks' own painter (tlBlock, tlBlockText), with its name, its time range, and its waveform inside. Sound added beside a part (silence) is empty lane. */
const TL_WAVE_MIN = 16;          // the least height (px) of waveform worth drawing under a block's words
/* What a part's block says, by the room its lane has: its label and time range ('full'), its label alone ('label'), or nothing ('none': the waveform takes the whole block). top and bot: where the waveform sits under the words. */
function partLane() {
  const { waveY, waveH } = TL, bot = waveY + waveH - TL_PAD / 2, gap = cvNum('--gap-tight'), full = waveY + TL_PAD + TL_TIME_DY + cvNum('--type-note') + gap, short = waveY + TL_PAD + cvNum('--type-caption') + gap;
  const tier = bot - full >= TL_WAVE_MIN ? 'full' : bot - short >= TL_WAVE_MIN ? 'label' : 'none'; return { tier, top: tier === 'full' ? full : tier === 'label' ? short : waveY, bot };
}
const TL_LABEL_MIN = 28, partWords = (x0, x1) => partLane().tier !== 'none' && x1 - x0 > TL_LABEL_MIN;          // is a block's label drawn? One rule for the label and for its × (a block this narrow has no label either)
function drawParts(c, pk, G, cap, wp, endX) {
  const { C, vw, waveY, waveH } = TL, { tier, top, bot } = partLane(), text = tier !== 'none';
  const drag = TL.pm && TL.pm.dragId != null ? TL.pm.dragId : -1, list = audLive().map(q => Object.assign({ id: pmId(q.j) }, q)).sort((p, q) => (p.id === drag) - (q.id === drag));          // the part being dragged is drawn last, over the others
  for (const { it, j, id } of list) {
    const [a, b] = audPartBlock(it), [ra, rb] = audPartSpan(it), sh = id === drag ? TL.pm.dragT - a : pmOff(id), x0 = t2x(a + sh), x1 = t2x(b + sh), r0 = t2x(ra + sh), r1 = t2x(rb + sh); if (b <= a || x1 < -4 || x0 > vw + 4) continue;
    c.save(); tlBlock(c, x0, x1, waveY, waveH, C.line);
    const wcy = text ? (top + bot) / 2 : waveY + waveH / 2;
    tlSpace(c, x0, r0, waveY, waveH, false, wcy); tlSpace(c, r1, x1, waveY, waveH, false, wcy);          // space before and after the music: sunken, with no words
    c.fillStyle = C.wave; tlWaveCols(c, pk, G, cap, wp, endX, Math.max(x0, r0) + 1, Math.min(x1, r1) - 1, wcy, text ? (bot - top) / 2 - 1 : waveH / 2 - 3, sh);
    if (partWords(x0, x1)) { const L = partLabel(c, j, x0, x1); if (tier === 'full') tlBlockText(c, L.x, waveY + TL_PAD, L.text, a, b); else tlBlockLabel(c, L.x, waveY + TL_PAD, L.text); }
    c.restore();
  }
}
/* one file: its space, drawn over the plain waveform */
function drawLoneSpace(c) {
  const L = audLive(); if (L.length !== 1) return; const [a, b] = audPartBlock(L[0].it), [ra, rb] = audPartSpan(L[0].it);
  tlSpace(c, Math.max(-4, t2x(a)), Math.min(TL.vw + 4, t2x(ra)), TL.waveY, TL.waveH); tlSpace(c, Math.max(-4, t2x(rb)), Math.min(TL.vw + 4, t2x(b)), TL.waveY, TL.waveH);
}
/* ---------------- Arranging the parts ----------------
   A part dragged along the lane takes its new place; the parts it passes slide over on the timeline's own spring (hsGet, TL_SPRING), and the one let go lands with the same small bounce as a trim bracket.
   TL.pm holds it: ids[i] names the part now at place i (its place in the list when the drag began), d[id] the seconds a part is still drawn from where it belongs (a spring brings that to zero),
   dragId and dragT the part under the pointer and where its start is drawn, land the bounce, and sig the part list the real audio is being built for. */
const pmId = j => TL.pm && TL.pm.ids.length === S.audio.parts.length ? TL.pm.ids[j] : j;
function pmOff(id) {
  const pm = TL.pm; if (!pm) return 0; let o = 0;
  if (pm.d[id] != null) o += pm.d[id] * hsGet('pm' + id, 0);
  if (pm.land && pm.land.id === id) o += pm.land.dir * pm.bo / (Math.abs(t2x(1) - t2x(0)) || 1);
  return o;
}
/* the springs of the parts that moved over, one step: true while anything still moves (the lane is drawn again for it) */
function partStep(dt) {
  const pm = TL.pm; if (!pm) return false; let moving = false;
  for (const id in pm.d) { const s = TL.hs && TL.hs['pm' + id]; if (s && (Math.abs(s.x) > 0.002 || Math.abs(s.v) > 0.02)) moving = true; else delete pm.d[id]; }
  if (pm.land) {
    const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n; for (let i = 0; i < n; i++) { pm.bv += springAcc(pm.bo, pm.bv, 0, TL_SPRING.bounce) * h; pm.bo += pm.bv * h; }
    if (Math.abs(pm.bo) < 0.05 && Math.abs(pm.bv) < 2) pm.land = null; else moving = true;
  }
  if (!moving && !pm.land && pm.dragId == null) { TL.pm = null; TL.staticDirty = true; return true; }          // all at rest: the lane is drawn once more, as plain parts
  return moving || !!pm.land;
}
/* The timeline's springs, named once: a spring is a period (seconds) and a damping ratio. The markers' swell at rest and when grabbed, the trim brackets' travel and their first sweep in, a turn marker's glide to its new place, and the landing bounce
   that a bracket and a part dropped into place share (kick: its first push). Everything on the timeline that moves like an object reads these, so nothing carries numbers of its own. */
const TL_SPRING = { rest: { period: 0.3, z: 1 }, grab: { period: 0.4, z: 0.8 }, trim: { period: 0.4, z: 0.92 }, lead: { period: 0.2, z: 0.9 }, bounce: { period: 0.27, z: 0.4 }, glide: { period: 0.4, z: 0.78 }, kick: 70 };
const springAcc = (x, v, to, sp) => { const w = 2 * Math.PI / sp.period; return -w * w * (x - to) - 2 * sp.z * w * v; };          // the pull of a spring on a value x moving at v toward to
/* markers swell when hovered and a bit more when grabbed, on a small spring (the same feel as the buttons) */
function hsGet(key, target) {
  const hs = TL.hs || (TL.hs = {}), s = hs[key] || (hs[key] = { x: 1, v: 0, t: 1 }); s.t = target;
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { s.x = target; s.v = 0; }
  return s.x;
}
function hsStep(dt) {
  if (!TL.hs) return false; let moving = false;
  for (const k in TL.hs) {
    const s = TL.hs[k], a = springAcc(s.x, s.v, s.t, s.t > 1.2 ? TL_SPRING.grab : TL_SPRING.rest);
    s.v += a * dt; s.x += s.v * dt;
    if (Math.abs(s.x - s.t) > 0.002 || Math.abs(s.v) > 0.02) moving = true; else { s.x = s.t; s.v = 0; }
  }
  return moving;
}
/* a selected turn gets a ring in the ink color, which reads on both themes, around its handle */
function selRing(c, x, cy, w, h, on) {
  if (!on) return;
  c.save(); c.strokeStyle = TL.C.ink; c.lineWidth = 2; c.globalAlpha = 1; roundRect(c, x - w / 2 - 3, cy - h / 2 - 3, w + 6, h + 6, cvNum('--r-ctl')); c.stroke(); c.restore();
}
function drawHandles(c) {
  const { C, vw, trackY, trackH, waveY, waveH } = TL, D = flipDur(), off = refOffset(), selSet = new Set(turnSel());
  for (let i = 0; i < S.turns.length; i++) {
    const t = shownTurn(i), x = t2x(t), bx0 = t2x(t - off), bx1 = t2x(t - off + D), ph = !!S.ph[i];
    if (bx1 < -20 || bx0 > vw + 20) continue;
    const isCr = hasCreditsSpread() && i === S.turns.length - 1, info = sysTurnInfo(i), sysT = !!(info && info.inner && !isCr), pop = 1;
    if (sysBusy()) continue;          // no handles until the systems are found
    let tick = false;          // a system turn too narrow for a handle is just the tick between its cells, until it is hovered, selected, or dragged
    if (sysT) { const [a0, a1] = spreadBounds(i), [b0, b1] = spreadBounds(i + 1); tick = Math.min(t2x(a1) - t2x(a0), t2x(b1) - t2x(b0)) < 24 && TL.hover !== i && !selSet.has(i) && !(TL.drag && TL.drag.kind === 'turn' && TL.drag.i === i); }
    const col = isCr ? C.cred : sysT ? C.turnSys : C.turn, soft = isCr ? C.credSoft : C.turnSoft;     // the credits marker has its own color; a system turn inside a page's block is the skinny handle in a quiet gray, so amber means a page turn only
    if (tick && !ph) {          // never nothing: a short mark in its own color where there is no room for the handle
      const [a0, a1] = spreadBounds(i), [b0, b1] = spreadBounds(i + 1);
      if (Math.min(t2x(a1) - t2x(a0), t2x(b1) - t2x(b0)) >= 7) { c.fillStyle = col; roundRect(c, x - 1, trackY + trackH / 2 - 5, 2, 10, cvNum('--r-mark')); c.fill(); }
      continue;
    }
    const grabbed = !!(TL.drag && TL.drag.kind === 'turn' && TL.drag.i === i), sc = hsGet('t' + i, grabbed ? 1.16 : TL.hover === i ? 1.07 : 1), pw_ = (sysT ? 3 : 13) * sc * (.6 + .4 * pop), ph_ = (sysT ? 14 : 28) * sc * (.6 + .4 * pop), cy = trackY + trackH / 2;
    if (ph) {                                   // not placed yet: dashed
      c.globalAlpha = cvNum('--tl-ph-a') * pop; c.strokeStyle = col; c.lineWidth = 1.5; c.setLineDash([4, 3]);
      if (!sysT) { c.beginPath(); c.moveTo(x + .5, trackY - 3); c.lineTo(x + .5, waveY + waveH); c.stroke(); }
      roundRect(c, x - pw_ / 2, cy - ph_ / 2, pw_, ph_, pw_ / 2); c.fillStyle = C.bg; c.fill(); c.stroke();
      c.setLineDash([]); c.lineWidth = 1; c.globalAlpha = 1; selRing(c, x, cy, pw_, ph_, selSet.has(i)); continue;
    }
    if (D > 0 && !sysT) { c.fillStyle = soft; c.fillRect(bx0, trackY, Math.max(1, bx1 - bx0), trackH); c.fillRect(bx0, waveY, Math.max(1, bx1 - bx0), waveH); }          // a system turn has no transition band; a page turn and the credits marker keep theirs
    if (!sysT) { c.strokeStyle = col; c.globalAlpha = cvNum('--tl-drop-a') * pop; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(x + .5, trackY + trackH); c.lineTo(x + .5, waveY + waveH); c.stroke(); c.setLineDash([]); } c.globalAlpha = pop;
    c.fillStyle = col; if (!sysT) c.fillRect(x - 1, trackY - 3, 2, trackH + 6);
    tlMark(c, x, cy, pw_, ph_, sc, col, sysT ? null : isCr ? C.gripCred : C.gripTurn);       // the grip lines move with the handle
    c.globalAlpha = 1; selRing(c, x, cy, pw_, ph_, selSet.has(i));
  }
}
/* a thin teal strip under the pages shows how long the credits are up; with "End credits early" a teal marker ends it */
function drawCredits(c) {
  if (!creditsAtEnd()) return;
  const { C, vw, trackY, trackH, waveY, waveH } = TL, early = creditsEarlyOn(), xs = t2x(creditsStart()), xe = t2x(early ? S.creditsEnd : vEnd());
  c.fillStyle = C.cred; c.globalAlpha = cvNum('--tl-cred-bar-a'); c.fillRect(xs, trackY + trackH - 5, Math.max(2, xe - xs), 3); c.globalAlpha = 1;
}
function drawCreditsEnd(c) {
  if (!creditsAtEnd()) return;
  const { C, vw, trackY, trackH, waveY, waveH } = TL, early = creditsEarlyOn(), xe = t2x(early ? S.creditsEnd : vEnd());
  if (!early || xe < -20 || xe > vw + 20) return;
  const grabbed = !!(TL.drag && TL.drag.kind === 'credEnd'), sc = hsGet('cr', grabbed ? 1.16 : TL.hoverCr ? 1.07 : 1), pw_ = 13 * sc, ph_ = 28 * sc, cy = trackY + trackH / 2;
  c.strokeStyle = C.cred; c.globalAlpha = cvNum('--tl-drop-a'); c.setLineDash([4, 3]); c.beginPath(); c.moveTo(xe + .5, trackY + trackH); c.lineTo(xe + .5, waveY + waveH); c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
  c.fillStyle = C.cred; c.fillRect(xe - 1, trackY - 3, 2, trackH + 6);
  tlMark(c, xe, cy, pw_, ph_, sc, C.cred, C.gripCred);
}
function drawTimelineStatic() {
  const c = TL.sctx; c.setTransform(TL.dpr, 0, 0, TL.dpr, 0, 0); c.clearRect(0, 0, TL.vw, TL.h);
  if (!TL.glass) { c.fillStyle = TL.C.bg; c.fillRect(0, 0, TL.vw, TL.h); }      // in full screen the timeline is frosted glass, so the canvas stays clear
  drawWave(c);
  if (S.spreads.length) { drawBlocks(c); drawCredits(c); }
  else {
    drawLane(c, TL.trackY, TL.trackH);
    tlEmpty(c, TL.trackY, TL.trackH, 'Add your PDF to see its layout here.');
  }
  drawTrim(c);
  drawRuler(c);
}
/* The video's start and end: the parts of the timeline outside it are dimmed, with a bracket handle at each end. */
function trimText(which) {
  const v = which === 'start' ? S.vStart : vEnd() - audioLen();
  const a = Math.abs(v);
  const sec = a.toFixed(1) + 's';
  if (a < 0.05) return tx(which === 'start' ? 'vid.trim.startsame' : 'vid.trim.endsame');
  if (which === 'start') return tx(v < 0 ? 'vid.trim.startbefore' : 'vid.trim.startinto', { s: sec });
  return tx(v > 0 ? 'vid.trim.endafter' : 'vid.trim.endbefore', { s: sec });
}
function drawTrim(c) {
  const { C, vw, rulerH, trackY, trackH } = TL, H = TL.h, xs = t2x(S.vStart), xe = t2x(vEnd());
  c.save(); c.globalAlpha = TL.glass ? 1 : cvNum('--tl-shade-a'); c.fillStyle = TL.glass ? C.shadeGlass : C.bg;
  if (xs > 0) c.fillRect(0, rulerH, Math.min(xs, vw), H - rulerH);
  if (xe < vw) c.fillRect(Math.max(xe, 0), rulerH, vw - Math.max(xe, 0), H - rulerH);
  c.restore();
}
/* the video's own fade in and fade out (the main Fades setting, which fades the picture and the sound): one soft line that runs across both lanes, since they fade together */
function drawFadeLines(c) {
  const s = S.set, { vw, waveY, waveH, trackY, trackH, C } = TL; if (!(S.pdf || S.audio) || !s.fadesOn || (!s.fadeIn && !s.fadeOut)) return;
  const vs = S.vStart, ve = vEnd(); if (!(ve > vs)) return; const { Li, Lo } = fadeLens(s, vs, ve);
  const top = (S.spreads.length ? trackY : waveY) + 3, bot = (S.audio ? waveY + waveH : trackY + trackH) - 3;
  c.save(); c.beginPath(); c.rect(0, top - 2, vw, bot - top + 4); c.clip(); c.strokeStyle = C.fade; c.globalAlpha = cvNum('--tl-fade-a'); c.lineWidth = 1.5; c.lineJoin = c.lineCap = 'round';
  const ramp = (t0, t1) => {
    const x0 = t2x(t0), x1 = t2x(t1); if (x1 < 0 || x0 > vw) return;
    const n = Math.max(6, Math.ceil(Math.abs(x1 - x0) / 2)); c.beginPath();
    for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n, y = top + (1 - fadeAt(t)) * (bot - top); i ? c.lineTo(t2x(t), y) : c.moveTo(t2x(t), y); }
    c.stroke();
  };
  if (s.fadeIn && Li > 0) ramp(vs, vs + Li); if (s.fadeOut && Lo > 0) ramp(ve - Lo, ve);
  c.restore();
}
/* A dragged bracket follows the pointer (held inside the timeline, so it never leaves the window). Where it may go: the first and last page keep their moment on screen,
   and the axis may grow a little past its frozen ends; the edge scroll below grows it further. It snaps to the start of the audio and to the default end. */
function trimTo(d) {
  const x = clamp(d.rawX, 4, TL.vw - 4), lim = trimLimits(), room = TL_ROOM / S.pxPerSec, t = x2t(x) + d.dx;
  if (d.which === 'start') {
    let v = clamp(t, Math.min(d.lo - room, lim.startMax), lim.startMax);
    if (Math.abs(t2x(v) - t2x(0)) <= TL_SNAP && 0 <= lim.startMax) v = 0;          // snaps to the start of the audio
    if (v !== S.vStart) { d.moved = true; S.vStart = v; S.time = v; }
  } else {
    let v = clamp(t, lim.endMin, Math.max(d.hi + room, lim.endMin));
    if (Math.abs(t2x(v) - t2x(defaultEnd())) <= TL_SNAP && defaultEnd() >= lim.endMin) v = defaultEnd();   // snaps to the default end
    const nv = v === defaultEnd() ? null : v;
    if (nv !== S.vEndSet) { d.moved = true; S.vEndSet = nv; S.time = Math.max(S.vStart, v - 0.001); }
  }
  TL.staticDirty = true; TL.overlayDirty = true; stageDirty = true; updateTimeUI(true);
}
/* Holding a bracket near either edge keeps scrolling the timeline that way, and grows it when there is no more of it: one drag can pull the start before the audio or the end past it.
   The speed eases up with how far the pointer is past the edge, and the handle stays under the pointer. Reduced motion takes the speed straight, with no easing. */
const TL_EDGE = 24, TL_EDGE_MAX = 2400, TL_EDGE_SPAN = 600;
function edgeStep(dt) {
  const d = TL.drag; if (!d || (d.kind !== 'trim' && d.kind !== 'seam') || !d.moved) return false;
  const vw = TL.vw, sc = TL.scroller, pps = S.pxPerSec, lb = Math.min(TL_EDGE, d.grabX), rb = Math.max(vw - TL_EDGE, d.grabX), left = d.rawX < lb, right = d.rawX > rb;          // a grab that began inside the edge zone scrolls only once the pointer passes where it grabbed
  const depth = left ? (lb - d.rawX) / TL_EDGE : right ? (d.rawX - rb) / TL_EDGE : 0;
  const want = (left ? -1 : 1) * Math.min(TL_EDGE_MAX, 320 * depth + 760 * depth * depth);
  d.ev = reducedMotion() ? want : d.ev + (want - d.ev) * Math.min(1, dt * 9);
  if (Math.abs(d.ev) < 2) { if (!want) d.ev = 0; return false; }
  const step = d.ev * dt + d.er, whole = Math.trunc(step); d.er = step - whole; if (!whole) return true;
  const aud = S.audio ? S.audio.duration : 0;
  if (whole < 0) {
    const need = -(sc.scrollLeft + whole);                                      // how much is missing to the left of the first pixel
    let ext = 0; if (need > 0) { const lo = Math.max(d.lo - need / pps, Math.min(d.lo, Math.min(0, S.vStart) - TL_EDGE_SPAN)); ext = (d.lo - lo) * pps; d.lo = lo; }
    TL.inner.style.width = tlInnerWidth() + 'px'; sc.scrollLeft = Math.max(0, sc.scrollLeft + ext + whole);
  } else {
    TL.inner.style.width = tlInnerWidth() + 'px';
    const over = sc.scrollLeft + whole - (sc.scrollWidth - sc.clientWidth);
    if (over > 0) { const hi = Math.min(d.hi + over / pps, Math.max(d.hi, Math.max(aud, vEnd()) + TL_EDGE_SPAN)); d.hi = hi; TL.inner.style.width = tlInnerWidth() + 'px'; }
    sc.scrollLeft = sc.scrollLeft + whole;
  }
  if (d.kind === 'seam') { seamTo(d); TL.staticDirty = TL.overlayDirty = true; } else trimTo(d);          // the view moved under the held edge: the ruler and the page lane are drawn again with the audio lane, each frame, as the video start marker's are
  return true;
}
/* The trim brackets move like real objects: a spring carries them (they ride the same sweep as the blocks and waveform while the first media arrives),
   and when they land they give a small bounce, the same feel as everything else that is dropped into place on this site.
   Positions are kept in time, so zooming never makes them lag. */
function trimStep(dt) {
  const s = S.vStart, e = vEnd(), T = TL.trimD || (TL.trimD = { s, e, vs: 0, ve: 0, bo: 0, bv: 0, ks: -1, ke: 1, big: false });
  const snap = () => { T.s = s; T.e = e; T.vs = T.ve = T.bo = T.bv = 0; };
  if (!(S.pdf || S.audio)) { TL.intro = null; TL.introSeen = false; snap(); return false; }
  if (TL.glideT) { T.s = TL.glideT.s; T.e = TL.glideT.e; T.vs = T.ve = T.bo = T.bv = 0; return true; }          // a glide (tlGlide) carries the brackets
  if ((TL.drag && TL.drag.kind === 'trim') || reducedMotion() || TL.snapTrim) { TL.intro = TL.snapTrim ? TL.intro : null; TL.snapTrim = false; snap(); return false; }
  let ts = s, te = e, sp = TL_SPRING.trim;
  if (TL.intro) { const p = (performance.now() - TL.intro.t0) / TL.intro.D; if (p >= 1) TL.intro = null; else { te = s + (e - s) * rvLead(Math.min(1, p + 0.05)); sp = TL_SPRING.lead; } }
  const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
  for (let i = 0; i < n; i++) {
    T.vs += springAcc(T.s, T.vs, ts, sp) * h; T.s += T.vs * h; T.ve += springAcc(T.e, T.ve, te, sp) * h; T.e += T.ve * h;
    T.bv += springAcc(T.bo, T.bv, 0, TL_SPRING.bounce) * h; T.bo += T.bv * h;                // the landing bounce is its own small spring
  }
  const pps = Math.abs(t2x(1) - t2x(0)), off = Math.max(Math.abs(T.s - ts), Math.abs(T.e - te)) * pps, spd = Math.max(Math.abs(T.vs), Math.abs(T.ve)) * pps;
  if (Math.abs(T.vs) * pps > 8) T.ks = Math.sign(T.vs); if (Math.abs(T.ve) * pps > 8) T.ke = Math.sign(T.ve);
  if (off > 6) T.big = true;
  if (off < 0.3 && spd < 4 && !TL.intro) {
    T.s = ts; T.e = te; T.vs = T.ve = 0;
    if (T.big) { T.big = false; T.bv = TL_SPRING.kick; T.bo = 0; }                                  // it has arrived: a very small bounce (about 2 px, in the direction it was travelling), in keeping with the site's other springs
  } else return true;
  if (Math.abs(T.bo) < 0.05 && Math.abs(T.bv) < 2) { T.bo = T.bv = 0; return false; }
  return true;
}
function drawTrimHandles(c) {
  const { C, vw, rulerH, trackY, trackH } = TL, H = TL.h, T = TL.trimD, bo = T ? T.bo : 0, xs = t2x(T ? T.s : S.vStart) + (T ? T.ks : 0) * bo, xe = t2x(T ? T.e : vEnd()) + (T ? T.ke : 0) * bo;
  const active = TL.drag && TL.drag.kind === 'trim' ? TL.drag.which : TL.hoverTrim, moving = !!T && (Math.abs(T.vs) + Math.abs(T.ve) > 1e-4 || Math.abs(T.bo) > 0.01);
  [['start', xs, 1], ['end', xe, -1]].forEach(([which, x, dir]) => {
    if (x < -14 || x > vw + 14) return;
    const hot = active === which, grabbed = !!(TL.drag && TL.drag.kind === 'trim' && TL.drag.which === which), sc = hsGet('trim-' + which, grabbed ? 1.12 : hot ? 1.05 : 1), px = moving ? x : Math.round(x);
    const tw = tlGrip(c, px, dir, sc, hot, TL.waveY + TL.waveH);          // the line runs from the ruler to the bottom of the track, and the grip tab sits in the ruler
    if (dir > 0) { c.font = rulerFont(); c.textBaseline = 'alphabetic'; c.fillStyle = C.muted; c.fillText('0:00', px + tw + cvNum('--gap-tight'), rulerLabelY(c, rulerH)); }          // the 0:00 sits just after the grip tab, so the tab never covers it; it slides with the tab
  });
}
/* The part edges on the audio lane: each live part's start and end, at its block's outer edges (space included). Touching blocks share a line; the side of it the pointer is on picks the edge. Nothing is drawn but the handle under the pointer. */
const tlEdges = () => seamEdges().map(e => Object.assign({ x: t2x(e.t) }, e));
const tlZone = () => TL.touch ? TL_BAR.zoneTouch : TL_BAR.zone;          // how far from an edge a press takes it: a finger reaches further than a mouse (the last pointer to touch the timeline or the waveform decides)
function hitSeam(p) {
  if (!S.audio || !S.audio.plan || p.y < TL.waveY || p.y > TL.waveY + TL.waveH) return null;
  let best = null, bd = tlZone();
  for (const g of tlEdges()) { const off = Math.abs(p.x - g.x), side = g.side === 'E' ? p.x <= g.x + 2 : p.x >= g.x - 2; if (off <= bd && side && (!best || off < bd || (g.side === 'E') === (p.x < g.x))) { bd = off; best = g; } }          // a touching line holds two: the pointer's side picks one
  return best;
}
/* an edge's number in its file's frames: the start (below 0 is space, above is a cut) or the end (past the file's length is space), and its length as the tag reads it ("2.0s"); nothing at full length */
function seamLen(g, parts) {
  const L = audLive(), x = L[g.k]; if (!x) return { v: 0, txt: '' }; const q = parts[x.j], end = S.audio.srcs[x.it.k].frames, v = g.side === 'S' ? q.i : q.o - end, a = Math.abs(v) / x.it.rate;
  return { v, txt: v === 0 || a < 0.05 ? '' : a.toFixed(1) + 's' };
}
function drawEdges(c) {
  if (!S.audio || !S.audio.plan || TL.pm) return; const act = TL.drag && TL.drag.kind === 'seam' ? TL.drag : null, hov = TL.hoverSeam, top = TL.waveY, bot = TL.waveY + TL.waveH;
  if (act && act.side === 'S' && act.mark != null) {          // a start edge held in: the stretch it will cut or add, marked until it is let go
    const g = tlEdges().find(q => q.k === act.k && q.side === 'S'), dx = (act.mark - act.head0) / act.rate * S.pxPerSec;
    if (g) { if (dx > 0) tlCutMark(c, g.x, g.x + dx, top, bot - top); else if (dx < 0) tlSpace(c, g.x + dx, g.x, top, bot - top, true); }
  }
  for (const g of tlEdges()) {
    if (g.x < -14 || g.x > TL.vw + 14) continue;
    const grabbed = !!act && act.k === g.k && act.side === g.side, hot = grabbed || (!act && !!hov && hov.k === g.k && hov.side === g.side), sc = hsGet('edge-' + g.k + g.side, grabbed ? 1.12 : hot ? 1.05 : 1);
    if (hot || sc > 1.001) tlEdgeBar(c, Math.round(g.x), g.side === 'S' ? 1 : -1, top, bot, sc);
  }
}
function drawTimeline() {
  if (TL.staticDirty) { drawTimelineStatic(); TL.staticDirty = false; }
  const c = TL.ctx, C = TL.C; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, c.canvas.width, c.canvas.height); c.drawImage(TL.sc, 0, 0);       // clear first: in full screen the layer is see-through, and old frames would pile up
  c.setTransform(TL.dpr, 0, 0, TL.dpr, 0, 0);
  drawFadeLines(c); drawHandles(c); drawCreditsEnd(c); drawTrimHandles(c); drawEdges(c);        // the markers are drawn here (not in the cached layer), so their spring can run cheaply every frame
  if (TL.box) { c.save(); c.globalAlpha = cvNum('--tl-box-fill-a'); c.fillStyle = C.accent; c.fillRect(TL.box.a, TL.trackY - 6, TL.box.z - TL.box.a, TL.trackH + 12); c.globalAlpha = cvNum('--tl-box-line-a'); c.strokeStyle = C.accent; c.lineWidth = 1; c.strokeRect(TL.box.a + .5, TL.trackY - 5.5, TL.box.z - TL.box.a, TL.trackH + 11); c.restore(); }        // the selection box
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 160);
  if (TL.glow === 'ruler') {
    c.save(); c.shadowColor = C.accent; c.shadowBlur = 14; c.fillStyle = C.accent; c.globalAlpha = 0.14 + 0.14 * pulse; c.fillRect(0, 0, TL.vw, TL.rulerH);
    c.globalAlpha = 0.55 + 0.4 * pulse; c.strokeStyle = C.accent; c.lineWidth = 2; c.strokeRect(1, 1, TL.vw - 2, TL.rulerH - 2); c.restore();
  }
  // playhead (drawn before the hover tags, so a tag is never cut by the line)
  const px = t2x(S.time);
  if (TL.glow === 'playhead' && px >= -10 && px <= TL.vw + 10) {
    c.save(); c.shadowColor = C.play; c.shadowBlur = 20; c.globalAlpha = 0.35 + 0.35 * pulse; c.fillStyle = C.play; c.fillRect(px - 6, 0, 12, TL.h); c.restore();
  }
  if (px >= -10 && px <= TL.vw + 10) {          // the playhead is the top layer: one unbroken line from its head in the ruler to the bottom
    const hot = TL.hoverPh || (TL.drag && TL.drag.kind === 'scrub'), lw = hot ? 3 : 2, hw = 7;          // hovered or dragged: the line thickens a little and takes a soft shadow, like a hovered turn handle, so you can see what a grab takes
    c.save(); if (hot) { c.shadowColor = C.play; c.shadowBlur = 2; }
    c.fillStyle = C.play; c.fillRect(Math.round(px) - lw / 2, 0, lw, TL.h);
    c.beginPath(); c.moveTo(px - hw, 0); c.lineTo(px + hw, 0); c.lineTo(px, hw + 3); c.closePath(); c.fill(); c.restore();
  }
  // tooltip
  let tipI = TL.drag && TL.drag.kind === 'turn' ? TL.drag.i : TL.hover;
  if (tipI >= 0 && S.turns[tipI] != null) {
    const x = t2x(shownTurn(tipI)), txt = (hasCreditsSpread() && tipI === S.turns.length - 1 ? 'Credits' : turnNoun() + ' ' + (tipI + 1));
    tlTag(c, x, tlTagY(), txt);
  }
  if (TL.hoverCr || (TL.drag && TL.drag.kind === 'credEnd')) {
    const x = t2x(S.creditsEnd), txt = 'Credits end';
    tlTag(c, x, tlTagY(), txt);
  }
  { const act = TL.drag && TL.drag.kind === 'seam' ? TL.drag : null, h = act || TL.hoverSeam, g = h && tlEdges().find(q => q.k === h.k && q.side === h.side);          // an edge's cut or space, while it is pointed at or moved (nothing at full length)
    if (g) { const parts = act && act.side === 'S' && act.moved ? act.parts : S.set.parts, txt = seamLen(g, parts).txt; if (txt) tlTag(c, g.x + (act && act.side === 'S' && act.mark != null ? (act.mark - act.head0) / act.rate * S.pxPerSec : 0), tlTagY('lane'), txt); } }
  const tw = TL.drag && TL.drag.kind === 'trim' ? TL.drag.which : TL.hoverTrim;
  if (tw) {
    const x = t2x(tw === 'start' ? S.vStart : vEnd()), txt = trimText(tw);
    tlTag(c, x, tlTagY('ruler'), txt);
  }
  TL.overlayDirty = false;
}
function tlPoint(e) { if (e.pointerType) TL.touch = e.pointerType !== 'mouse'; const r = TL.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function hitTurn(p) {
  if (sysBusy()) return -1;          // the handles are not drawn while systems are found, so they cannot be grabbed
  if (p.y < TL.trackY - 8 || p.y > TL.trackY + TL.trackH + 8) return -1;
  let best = -1, bd = 10;
  for (let i = 0; i < S.turns.length; i++) { const d = Math.abs(t2x(shownTurn(i)) - p.x); if (d <= bd && d <= (tlTickLike(i) ? 2 : 10)) { bd = d; best = i; } }          // a tick takes only a near-exact grab
  return best;
}
/* A system turn too narrow for a handle is drawn as a tick (unless selected): the playhead outranks it, and it needs a deliberate drag to move. */
function tlTickLike(i) {
  const info = sysTurnInfo(i); if (!info || !info.inner || (hasCreditsSpread() && i === S.turns.length - 1) || turnSel().includes(i)) return false;
  const [a0, a1] = spreadBounds(i), [b0, b1] = spreadBounds(i + 1);
  return Math.min(t2x(a1) - t2x(a0), t2x(b1) - t2x(b0)) < 24;
}
/* The playhead's line is a handle of its own: a turn beside it never takes the grab. A turn under it wins in the middle of its handle (the playhead is still grabbed above it, in the ruler, and below the handle); a tick under it never does. */
function hitPlayhead(p, hi, touch) {
  const px = t2x(S.time); if (px < -10 || px > TL.vw + 10) return false;
  const under = hi >= 0 && !tlTickLike(hi) && Math.abs(t2x(shownTurn(hi)) - px) <= 1.5;
  if (under) return false;
  return Math.abs(p.x - px) <= (touch ? 9 : 5);
}
function hitCredEnd(p) {
  if (!creditsEarlyOn() || p.y < TL.trackY - 8 || p.y > TL.trackY + TL.trackH + 8) return false;
  return Math.abs(t2x(S.creditsEnd) - p.x) <= 9;
}
function hitTrim(p) {
  const xs = t2x(S.vStart), xe = t2x(vEnd()), ruler = p.y < TL.rulerH;          // in the ruler only the grip counts (it sits on the inner side of the line); lower down the whole line does
  if (p.x >= xs - (ruler ? 3 : 9) && p.x <= xs + 13) return 'start';
  if (p.x >= xe - 13 && p.x <= xe + (ruler ? 3 : 9)) return 'end';
  return null;
}
/* How far each end of the video may move: the first and last page keep a moment on screen, and the video stays at least 1 s long */
function trimLimitsFor(vs, ve) {
  const n = S.turns.length, off = refOffset(), D = flipDur();
  const startMax = Math.min(ve - 1, n ? S.turns[0] - off - 0.3 : Infinity);
  const endMin = Math.max(vs + 1, n ? S.turns[n - 1] - off + D + 0.3 : -Infinity);
  return { startMax, endMin };
}
const trimLimits = () => trimLimitsFor(S.vStart, vEnd());
/* Where the grabbed handle may go: the others give way, so only the video's ends stop it (room is kept for placed turns ahead of it). */
function clampTurn(i, t) {
  const D = turnGap(), off = refOffset(), dur = vEnd(), n = S.turns.length;
  let placedAfter = 0;
  for (let k = i + 1; k < n; k++) if (!S.ph[k]) placedAfter++;
  const lo = turnMin() + i * D;
  let hi = dur - D + off - placedAfter * D;
  if (hi < lo) hi = lo;
  return clamp(t, lo, hi);
}
/* Puts the grabbed turn at t and pushes its neighbors along, at the least gap, from where they stood when the drag began (base). */
function nudgeTurns(base, i, t) {
  const D = turnGap(), n = base.length, out = base.slice();
  if (t === base[i]) return out;
  out[i] = t;
  for (let j = i + 1; j < n; j++) {
    const need = out[j - 1] + D;
    if (need <= base[j]) break;
    out[j] = need;
  }
  for (let j = i - 1; j >= 0; j--) {
    const need = out[j + 1] - D;
    if (need >= base[j]) break;
    out[j] = need;
  }
  return out;
}
/* The group moves rigidly by delta, kept inside the video; the turns outside it give way at the least gap (the ones between group members too). */
function clampGroupDelta(base, idx, delta) {
  const D = turnGap(), off = refOffset(), n = base.length, a = idx[0], z = idx[idx.length - 1];
  let placedAfter = 0;
  for (let k = z + 1; k < n; k++) if (!S.ph[k]) placedAfter++;
  const lo = turnMin() + a * D - base[a], hi = vEnd() - D + off - placedAfter * D - base[z];
  return clamp(delta, lo, Math.max(lo, hi));
}
function nudgeGroup(base, idx, delta) {
  const D = turnGap(), n = base.length, out = base.slice(), inG = new Set(idx);
  if (!delta) return out;
  for (const g of idx) out[g] = base[g] + delta;
  for (let j = idx[0] + 1; j < n; j++) {
    if (inG.has(j)) continue;
    const need = out[j - 1] + D;
    if (need > base[j] && (inG.has(j - 1) || out[j - 1] !== base[j - 1])) out[j] = need;
  }
  for (let j = idx[idx.length - 1] - 1; j >= 0; j--) {
    if (inG.has(j)) continue;
    const need = out[j + 1] - D;
    if (need < out[j] && (inG.has(j + 1) || out[j + 1] !== base[j + 1])) out[j] = need;
  }
  return out;
}
const turnSel = () => (TL.selN === S.turns.length ? TL.sel : []);
function setTurnSel(a) { TL.sel = a.slice().sort((x, y) => x - y); TL.selN = S.turns.length; TL.staticDirty = true; }
/* Two fingers on the timeline zoom it around the point between them (a pinch, like the preview's); the slider follows, and zoom is never a History step. A second finger landing during a drag ends the drag and puts everything back. */
const tlPtr = new Map(); let tlPinch = null, tlGz = null;
function tlCancelDrag() {
  const d = TL.drag; if (!d) return; TL.drag = null; TL.box = null;
  if (d.kind === 'seam') clearTimeout(d.swapT);
  if (d.kind === 'part') { if (d.moved) { TL.pm = null; undo(); S.redo = d.rb || []; updateHistoryButtons(); onTurnsChanged(); onTrimChanged(); } TL.staticDirty = true; TL.overlayDirty = true; dragPlay(d); return; }
  if (d.kind === 'turn' || d.kind === 'trim' || d.kind === 'credEnd' || d.kind === 'seam') { if (d.moved) undo(); else S.history.pop(); S.redo = d.rb || []; updateHistoryButtons(); if (d.moved) { onTurnsChanged(); onTrimChanged(); } }
  TL.staticDirty = true; TL.overlayDirty = true; stageDirty = true;
  dragPlay(d);
}
function tlPinchDown(e) {
  if (e.pointerType === 'mouse') return false;
  tlPtr.set(e.pointerId, [e.clientX, e.clientY]);
  if (tlPtr.size < 2) return false;
  if (tlPtr.size === 2) { tlCancelDrag(); const [a, b] = [...tlPtr.values()]; tlPinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: S.pxPerSec }; try { TL.canvas.setPointerCapture(e.pointerId); } catch (_) {} }
  return true;
}
function tlPinchMove(e) {
  if (!tlPtr.has(e.pointerId)) return false; tlPtr.set(e.pointerId, [e.clientX, e.clientY]);
  if (!tlPinch || tlPtr.size < 2) return false;
  if (!tlGz) { const [a, b] = [...tlPtr.values()], r = TL.canvas.getBoundingClientRect(); setZoom(tlPinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / tlPinch.d, (a[0] + b[0]) / 2 - r.left); }
  return true;
}
function tlPinchUp(e) { tlPtr.delete(e.pointerId); if (tlPtr.size < 2) tlPinch = null; }
TL.canvas.addEventListener('gesturestart', e => { e.preventDefault(); tlCancelDrag(); tlGz = S.pxPerSec; });          // Safari reports a pinch as a gesture; it takes over from the pointer pair
TL.canvas.addEventListener('gesturechange', e => { e.preventDefault(); if (tlGz) setZoom(tlGz * e.scale, e.clientX - TL.canvas.getBoundingClientRect().left); });
TL.canvas.addEventListener('gestureend', e => { e.preventDefault(); tlGz = null; });
TL.canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  if (tlPinchDown(e)) { e.preventDefault(); return; }
  const p = tlPoint(e), hi = hitTurn(p), ce = hitCredEnd(p), sg = hi < 0 && !ce ? hitSeam(p) : null, tr = sg ? null : hitTrim(p), pj = hi < 0 && !tr && !ce && !sg ? hitPart(p) : null;          // on the audio lane an edge outranks the trim bracket beside it
  TL.canvas.setPointerCapture(e.pointerId);
  const trX = tr ? t2x(tr === 'start' ? S.vStart : vEnd()) : 0;
  const dTurn = hi >= 0 ? Math.abs(p.x - t2x(S.turns[hi])) : Infinity, dTrim = tr ? Math.abs(p.x - trX) : Infinity, dCe = ce ? Math.abs(p.x - t2x(S.creditsEnd)) : Infinity;
  if (sg) {                                                       // a part's edge: cuts or adds space
    TL.drag = seamGrab(sg, p);
    if (Transport.playing) Transport.pause();
  } else if (pj != null) {                                        // a part: dragged along the lane to another place (a click puts the playhead there)
    partDown(p, pj);
  } else if (ce && dCe < dTurn && dCe <= dTrim) {                      // the credits' end marker
    const rb = S.redo.slice(); pushHistory();
    TL.drag = { kind: 'credEnd', dx: S.creditsEnd - x2t(p.x), moved: false, rb, resume: Transport.playing };
    if (Transport.playing) Transport.pause();
  } else if (tr && (hi < 0 || dTrim < dTurn)) {
    const rb = S.redo.slice(); pushHistory();
    TL.drag = { kind: 'trim', which: tr, rawX: p.x, grabX: p.x, ev: 0, er: 0, lo: tlLo(), hi: tlHi(), fitLo: fitLo(), fitHi: fitHi(), dx: (tr === 'start' ? S.vStart : vEnd()) - x2t(p.x), moved: false, rb, resume: Transport.playing };
    if (Transport.playing) Transport.pause();
  } else if (hitPlayhead(p, hi, e.pointerType !== 'mouse') && !(hi >= 0 && e.shiftKey)) {          // the playhead's line: drag it without a jump, whatever turn sits beside or under it
    TL.drag = { kind: 'scrub', dx: p.y < TL.rulerH ? 0 : S.time - x2t(p.x), resume: Transport.playing };          // in the ruler a click still jumps to the pointer, as always
    if (Transport.playing) Transport.pause();
    S.time = fadeLookAt = clamp(x2t(p.x) + TL.drag.dx, S.vStart, vEnd()); stageDirty = true; TL.staticDirty = TL.overlayDirty = true; updateTimeUI(true);
  } else if (hi >= 0 && e.shiftKey) {                           // shift-click adds a turn to the selection or takes it out
    const cur = turnSel(); setTurnSel(cur.includes(hi) ? cur.filter(v => v !== hi) : cur.concat(hi));
    TL.drag = { kind: 'noop' };
  } else if (hi >= 0) {
    if (!turnSel().includes(hi)) setTurnSel([]);                // a plain grab of an unselected turn drops the selection; a selected one takes the group along
    const grp = turnSel().length > 1 ? turnSel().slice() : null;
    const rb = S.redo.slice(); pushHistory(); TL.drag = { kind: 'turn', i: hi, pend: tlTickLike(hi) ? p.x : null, dx: S.turns[hi] - x2t(p.x), base: S.turns.slice(), group: grp, moved: false, rb, live: Transport.playing };
    if (!TL.drag.live) { S.time = clamp(S.turns[hi], S.vStart, vEnd()); stageDirty = true; TL.overlayDirty = true; updateTimeUI(true); }          // paused: the playhead goes to the marker. Playing: the video keeps going, untouched, while the marker moves
  } else if (p.y >= TL.trackY && p.y <= TL.trackY + TL.trackH) {   // empty track: a click clears the selection and moves the playhead; a drag draws a box
    TL.drag = { kind: 'box', x0: p.x, resume: Transport.playing, keep: e.shiftKey ? turnSel().slice() : [], moved: false };
    if (Transport.playing) Transport.pause();
  } else {
    TL.drag = { kind: 'scrub', resume: Transport.playing };
    if (Transport.playing) Transport.pause();
    S.time = fadeLookAt = clamp(x2t(p.x), S.vStart, vEnd()); stageDirty = true; TL.staticDirty = TL.overlayDirty = true; updateTimeUI(true);
  }
  e.preventDefault();
});
TL.canvas.addEventListener('pointermove', e => {
  if (tlPinchMove(e)) return;
  const p = tlPoint(e), d = TL.drag;
  if (d && d.kind === 'credEnd') {
    const hi = vEnd(), lo = Math.min(creditsFull() + 0.5, hi), t = clamp(x2t(p.x) + d.dx, lo, hi);
    if (t !== S.creditsEnd) { d.moved = true; S.creditsEnd = t; S.time = clamp(t - CREDITS_OUT - 0.2, S.vStart, hi); TL.staticDirty = true; stageDirty = true; updateTimeUI(true); }
  } else if (d && d.kind === 'seam') {
    d.rawX = p.x; seamTo(d);
  } else if (d && d.kind === 'part') {
    partMove(d, p);
  } else if (d && d.kind === 'trim') {
    d.rawX = p.x; trimTo(d);
  } else if (d && d.kind === 'turn') {
    if (d.pend != null) { if (Math.abs(p.x - d.pend) < DRAG_PX) return; d.pend = null; d.dx = d.base[d.i] - x2t(p.x); }          // a tick waits for a few pixels of travel, then follows the pointer from there
    const want = x2t(p.x) + d.dx, delta = d.group ? clampGroupDelta(d.base, d.group, want - d.base[d.i]) : 0;
    const t = d.group ? d.base[d.i] + delta : clampTurn(d.i, want);
    const next = d.group ? nudgeGroup(d.base, d.group, delta) : nudgeTurns(d.base, d.i, t);
    if (next.some((v, j) => v !== S.turns[j])) {
      d.moved = true; S.turns = next; S.turnsEdited = true; for (const g of d.group || [d.i]) S.ph[g] = false;
      normalizeTurns();
      if (!d.live) S.time = clamp(S.turns[d.i], S.vStart, vEnd());   // the playhead stays exactly on the marker, so you see the frame at the moment the turn starts, is halfway, or finishes (whatever the handle marks); not while the video plays
      TL.staticDirty = true; stageDirty = true; updateTimeUI(true);
    }
  } else if (d && d.kind === 'box') {
    if (!d.moved && Math.abs(p.x - d.x0) < DRAG_PX) return;
    d.moved = true; d.x1 = p.x; const a = Math.min(d.x0, p.x), z = Math.max(d.x0, p.x);
    setTurnSel(d.keep.concat(S.turns.map((t, i) => i).filter(i => { const x = t2x(shownTurn(i)); return x >= a && x <= z && !d.keep.includes(i); })));
    TL.box = { a, z }; TL.overlayDirty = true;
  } else if (d && d.kind === 'scrub') {
    S.time = fadeLookAt = clamp(x2t(p.x) + (d.dx || 0), S.vStart, vEnd()); stageDirty = true; TL.staticDirty = TL.overlayDirty = true; updateTimeUI(true);
  } else {
    const h = hitTurn(p), ce = hitCredEnd(p), sh = h < 0 && !ce ? hitSeam(p) : null, tr = sh ? null : hitTrim(p);
    if (ce !== TL.hoverCr) { TL.hoverCr = ce; TL.staticDirty = true; }
    if (h !== TL.hover) { TL.hover = h; TL.staticDirty = true; }
    if (tr !== TL.hoverTrim) { TL.hoverTrim = tr; TL.staticDirty = true; }
    if ((sh && sh.k) !== (TL.hoverSeam && TL.hoverSeam.k) || (sh && sh.side) !== (TL.hoverSeam && TL.hoverSeam.side)) { TL.hoverSeam = sh ? { k: sh.k, side: sh.side } : null; TL.overlayDirty = true; }
    const hp = !tr && !ce && !sh && hitPlayhead(p, h, e.pointerType !== 'mouse'); if (hp !== !!TL.hoverPh) { TL.hoverPh = hp; TL.overlayDirty = true; }
    const pp = h < 0 && !tr && !ce && !sh && e.pointerType === 'mouse' ? hitPart(p) : null; if (e.pointerType === 'mouse') partHover(pp);
    TL.canvas.style.cursor = hp || sh ? 'ew-resize' : (h >= 0 || tr || ce) ? 'ew-resize' : pp != null ? 'grab' : (p.y < TL.rulerH ? 'pointer' : 'default');
  }
});
function endDrag(e) {
  const d = TL.drag; if (!d) return;
  const from = d.kind === 'trim' && d.moved ? Object.assign(tlMap(d.lo), { lo: d.lo, hi: d.hi, s: S.vStart, e: vEnd() }) : null;          // the picture the bracket was let go on, for the glide to the new view (Fit, or the same zoom with the empty room re-made)
  TL.drag = null; TL.box = null;
  if (d.kind === 'box') {
    if (d.moved) { TL.overlayDirty = true; dragPlay(d); return; }
    if (!d.keep.length) setTurnSel([]);
    const p = tlPoint(e); S.time = fadeLookAt = clamp(x2t(p.x), S.vStart, vEnd()); stageDirty = true; TL.overlayDirty = true; updateTimeUI(true);
    dragPlay(d); return;
  }
  if (d.kind === 'noop') return;
  if (d.kind === 'seam') { seamEnd(d); TL.staticDirty = true; TL.overlayDirty = true; dragPlay(d); return; }
  if (d.kind === 'part') { partEnd(d, e); return; }
  if (d.kind === 'turn' && !d.moved) { S.history.pop(); S.redo = d.rb || []; updateHistoryButtons(); }
  if (d.kind === 'turn' && d.moved) onTurnsChanged();
  if (d.kind === 'credEnd') {
    if (!d.moved) { S.history.pop(); S.redo = d.rb || []; updateHistoryButtons(); }
    else toast(tx('vid.credend'));
  }
  if (d.kind === 'trim') {
    if (!d.moved) { S.history.pop(); S.redo = d.rb || []; updateHistoryButtons(); }
    else {
      const sc = TL.scroller;
      if (S.fitMode) { onTrimChanged(); if (from) tlGlide(from); }
      else {                                   // keep the content where it was while the empty room is re-made around the new ends
        TL.inner.style.width = tlInnerWidth() + 'px'; sc.scrollLeft = Math.max(0, sc.scrollLeft + (d.lo - tlLo()) * S.pxPerSec);
        onTrimChanged(); if (from) tlGlide(from);          // the axis can shrink under a view scrolled to its end, which would jump: it glides like Fit does
      }
    }
  }
  TL.staticDirty = true; TL.overlayDirty = true;
  dragPlay(d);
}
/* an edge moved: the new part list, the preview of its audio, and everything after the edge moved with its music; the real audio is built a moment later (and at once when the edge is let go) */
function seamMove(d, parts) {
  if (partsSame(parts, S.set.parts)) return;
  swapHold();
  const a = audioPreview(d.a0, parts), e = seamEdit(d.plan0, a.plan, d.k, d.side);
  d.moved = true; S.audio = a; S.set.parts = parts; seamApply(d.st0, e); seamPaint();
  clearTimeout(d.swapT); d.swapT = setTimeout(() => audioSwap(S.set.parts), 160);
}
/* the pointer's place for the held edge. An end edge moves live (the block's end follows the pointer and everything after it moves); a start edge only marks what it will cut or add until it is let go */
function seamTo(d) {
  const x = clamp(d.rawX, 4, TL.vw - 4), parts = seamParts(d.base, d.plan0, d.k, d.side, x2t(x) - d.t0, TL_SNAP / S.pxPerSec);
  if (d.side === 'E') { seamMove(d, parts); return; }
  d.parts = parts; d.mark = parts[d.j].i; d.moved = d.mark !== d.head0; TL.overlayDirty = true;
}
function seamPaint() { onTurnsChanged(); TL.staticDirty = true; TL.overlayDirty = true; stageDirty = true; updateInfo(); updateTimeUI(true); }
function seamEnd(d) {
  clearTimeout(d.swapT);
  if (!d.moved) { S.history.pop(); S.redo = d.rb || []; updateHistoryButtons(); return; }
  const sc = TL.scroller, hi = Math.max(d.hi, vEnd(), S.audio ? S.audio.duration : 0), dT = d.side === 'S' && !d.dbl ? -(d.mark - d.head0) / d.rate : 0, from = S.fitMode && (d.side === 'E' || !d.dbl) ? (m => Object.assign(m, { a: m.a - dT * m.b, lo: d.lo + dT, hi: hi + dT, s: S.vStart + dT, e: vEnd() + dT }))(tlMap(d.lo)) : null;          // the picture the edge was let go on, for the glide to the new fit
  if (d.side === 'S' && !d.dbl) seamMove(d, d.parts);          // the start edge lands now
  saveSettings(); audioSwap(S.set.parts);
  const shift = d.side === 'S' && !d.dbl ? -(d.mark - d.head0) / d.rate * S.pxPerSec : 0;          // the music after a start edge stays still on screen, and the handle stays under the pointer
  if (!S.fitMode) { const want = sc.scrollLeft + (d.lo - tlLo()) * S.pxPerSec + shift; TL.inner.style.width = tlInnerWidth() + 'px'; sc.scrollLeft = Math.max(0, want); }
  onTrimChanged(); if (from) tlGlide(from); updateButtons();
}
/* ---- dragging a part, and the × that removes one ---- */
const partsSig = parts => JSON.stringify(parts.map(q => [q.k, q.i, q.o]));
function hitPart(p) {
  if (!S.audio || !S.audio.plan || audLive().length < 2 || p.y < TL.waveY || p.y > TL.waveY + TL.waveH) return null;
  for (const { it, j } of audLive()) { const [a, b] = audPartBlock(it); if (p.x >= t2x(a) && p.x <= t2x(b)) return j; }
  return null;
}
const tlOnAudioLane = e => { if (!S.audio || !TL.canvas) return false; const r = TL.canvas.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top + TL.waveY && e.clientY <= r.top + TL.waveY + TL.waveH; };          // a drop here adds files
function partDown(p, j) {
  const a = S.audio, sr = a.plan.sr, it = a.plan.items[j];
  TL.drag = { kind: 'part', j, x0: p.x, t0: x2t(p.x), a0: a, base: S.set.parts.map(q => Object.assign({}, q)), mids: a.plan.items.map(q => (q.p + q.len / 2) / sr), span0: audPartBlock(it), order: S.set.parts.map((q, i) => i), moved: false, rb: null, resume: false };
}
/* the parts in a new order: the audio's preview is made at once (waveform heights move with their parts), and each part it passes is drawn from where it was, to slide over on the spring */
function partOrder(d, order) {
  const pm = TL.pm, was = {};
  S.audio.plan.items.forEach((it, i) => { if (it.len > 0) { const id = pm.ids[i]; was[id] = audPartBlock(it)[0] + pmOff(id); } });
  const parts = order.map(id => Object.assign({}, d.base[id])), a = audioPreview(d.a0, parts, order);
  S.audio = a; S.set.parts = parts; pm.ids = order.slice(); d.order = order.slice();
  a.plan.items.forEach((it, i) => { const id = order[i]; if (id === d.j || !(it.len > 0) || was[id] == null) return; pm.d[id] = was[id] - audPartBlock(it)[0]; hsSnap('pm' + id, 1); });
}
function partMove(d, p) {
  if (!d.moved) {
    if (Math.abs(p.x - d.x0) < DRAG_PX) return;
    d.moved = true; d.resume = Transport.playing; if (d.resume) Transport.pause(); d.rb = S.redo.slice(); pushHistory(); partHover(null, true);
    TL.pm = { ids: d.order.slice(), d: {}, dragId: d.j, dragT: d.span0[0], land: null, bo: 0, bv: 0, sig: '' };
  }
  const dx = x2t(p.x) - d.t0; TL.pm.dragT = d.span0[0] + dx;
  const others = d.base.map((q, i) => i).filter(i => i !== d.j), mid = d.mids[d.j] + dx; let at = 0;          // it goes after every one of the others, in their order, whose middle (where it began) its own middle has passed
  for (const i of others) if (d.mids[i] < mid) at++;
  const order = others.slice(); order.splice(at, 0, d.j);
  if (order.join() !== d.order.join()) partOrder(d, order);
  TL.staticDirty = true; TL.overlayDirty = true;
}
/* A reorder never changes which music is in the video. A start trim inside the first part, and an end trim inside any part, become that part's own cut when it moves away from its end (as if its grip had been dragged in), and the trim goes back to the recording's end.
   A lead-in stays. Parts that lay wholly past the end trim stay past it, with the end trim where they begin, unless one is moved before the end. Returns the old plan to map the Spectra edits from (the first part's block starts where its music did after a start cut). */
function trimsStay(d) {
  const p0 = d.a0.plan, sr = p0.sr, items = p0.items, live = items.map((it, j) => ({ it, j })).filter(x => x.it.len > 0), seq = d.order.filter(i => items[i].len > 0), at = j => d.order.indexOf(j);
  const fx = S.set.fx.spec, span = x => [(x.it.p + Math.max(0, -x.it.inT)) / sr, (x.it.p + x.it.len) / sr], gone = (from, to) => { fx.edits = fx.edits.flatMap(e => e.b <= from || e.a >= to ? [e] : [Object.assign({}, e, { b: Math.min(e.b, from) }), Object.assign({}, e, { a: Math.max(e.a, to) })].filter(q => q.b - q.a > 0.001)); };          // what lay in a cut was never heard: it goes with the cut
  let plan0 = p0, endFrom = null;
  const first = live[0], vs = S.vStart;          // the start
  if (first && vs > 0 && seq[0] !== first.j && vs < span(first)[1]) {
    const q = S.set.parts[at(first.j)], i0 = q.i; q.i = Math.min(q.o - Math.ceil(SEAM_MIN * first.it.rate), q.i + Math.round(vs * first.it.rate)); const cut = (q.i - i0) / first.it.rate;
    gone(0, cut); plan0 = Object.assign({}, p0, { items: items.map((it, j) => j === first.j ? Object.assign({}, it, { p: it.p + Math.round(cut * sr) }) : it) }); S.vStart = 0;
  }
  const ve = S.vEndSet;          // the end
  if (ve != null) {
    const heard = new Set(live.filter(x => span(x)[0] < ve - 1e-6).map(x => x.j)), cp = live.find(x => ve > span(x)[0] && ve < span(x)[1]);
    if (cp && seq[seq.length - 1] !== cp.j) {
      const q = S.set.parts[at(cp.j)], nx = live.find(x => x.it.p > cp.it.p); q.o = Math.max(q.i + Math.ceil(SEAM_MIN * cp.it.rate), q.o - Math.round((span(cp)[1] - ve) * cp.it.rate)); gone(ve, nx ? nx.it.p / sr : Infinity);
    }
    S.audio = audioPreview(d.a0, S.set.parts, d.order);
    let lastHeard = -1; seq.forEach((j, k) => { if (heard.has(j)) lastHeard = k; });
    const pastNext = seq[lastHeard + 1], it = j => S.audio.plan.items[at(j)];
    if (pastNext != null) S.vEndSet = it(pastNext).p / sr;          // the first part left out now begins where the video ends
    else if (cp && seq[seq.length - 1] === cp.j) S.vEndSet = ve + (it(cp.j).p - cp.it.p) / sr;          // the part holding the end trim is still last: the trim moves with it
    else S.vEndSet = null;
    if (S.vEndSet != null && S.vEndSet >= S.audio.duration - 1e-6) S.vEndSet = null;
  }
  S.audio = audioPreview(d.a0, S.set.parts, d.order); return plan0;
}
function partEnd(d, e) {
  if (!d.moved) { const p = tlPoint(e); S.time = fadeLookAt = clamp(x2t(p.x), S.vStart, vEnd()); stageDirty = true; TL.staticDirty = TL.overlayDirty = true; updateTimeUI(true); if (e.pointerType !== 'mouse') partHover(d.j); return; }          // a click puts the playhead there (a touch also shows the ×)
  const pm = TL.pm, same = d.order.every((v, i) => v === i), tgt = audPartBlock(S.audio.plan.items[d.order.indexOf(d.j)])[0];
  pm.dragId = null; pm.d[d.j] = pm.dragT - tgt; hsSnap('pm' + d.j, 1);          // it lands from where it was let go, on the same spring and bounce as a trim bracket
  if (!reducedMotion() && Math.abs(pm.d[d.j]) > 1e-6) { pm.land = { id: d.j, dir: -Math.sign(pm.d[d.j]) }; pm.bo = 0; pm.bv = TL_SPRING.kick; }
  pm.sig = partsSig(d.order.map(id => d.base[id]));
  TL.staticDirty = TL.overlayDirty = true;
  if (same) { S.history.pop(); S.redo = d.rb || []; updateHistoryButtons(); S.audio = d.a0; S.set.parts = d.base; dragPlay(d); return; }
  const plan0 = trimsStay(d);
  { const fx = S.set.fx.spec; if (fx.edits.length) { fx.edits = orderEdits(fx.edits, plan0, S.audio.plan, d.order); fx.on = fx.edits.length > 0; } }          // the Spectra edits move with the music they were made on
  const hand = S.turnsEdited; if (S.spreads.length) { autoSpace(false); if (hand) toast(tx('aud.reordered')); }          // other music is under each page now: the turns are spaced evenly again, and one Undo brings back the old order and the old turns
  saveSettings(); audioSwap(S.set.parts); seamPaint(); updateButtons(); dragPlay(d);
}
/* a part taken out: the parts after it close up, and the turns, the end trim, the playhead, and the Spectra edits move with their music (what was inside it is gone) */
function partRemove(j) {
  const a0 = S.audio; if (!a0 || !a0.srcs || !a0.plan || audLive().length < 2 || !a0.plan.items[j] || !(a0.plan.items[j].len > 0)) return;
  const sr = a0.plan.sr, st0 = seamState(), keep = S.set.parts.map((q, i) => i).filter(i => i !== j), parts = keep.map(i => Object.assign({}, S.set.parts[i]));
  pushHistory(); TL.pm = null; swapHold();
  const a = audioPreview(a0, parts, keep), it = a0.plan.items[j], nx = keep.findIndex(i => i > j && a0.plan.items[i].len > 0);
  const e = { at: it.p / sr, cut: nx >= 0 ? (a0.plan.items[keep[nx]].p - a.plan.items[nx].p) / sr : it.len / sr };
  S.audio = a; S.set.parts = parts; S.set.audioKey = setKeyOf(a0.srcs.filter(x => parts.some(q => q.k === x.k))); seamApply(st0, e);
  if (!S.turnsEdited && S.spreads.length) autoSpace(false);          // turns not placed by hand are spaced evenly again, in the same step
  TL.hoverPart = null;          // the Audio Editor's changes now belong to the files that are left, as they do to the files added by a drop
  partXPlace(); saveSettings(); audioSwap(parts); seamPaint(); updateButtons(); setChips();
}
/* the part under the pointer shows its ×, which stays a moment so the pointer can reach it */
function partHover(j, now) {
  clearTimeout(TL.partHideT); TL.partHideT = 0;
  const set = v => { TL.hoverPart = v; TL.staticDirty = TL.overlayDirty = true; partXPlace(); };          // the hovered part's label makes room for its ×
  if (j == null) { if (now) set(null); else if (TL.hoverPart != null) TL.partHideT = setTimeout(() => set(null), 220); return; }
  if (j !== TL.hoverPart) set(j);
}
const PART_X = $('#partX');
function partXPlace() {
  const j = TL.hoverPart, it = j != null && !TL.pm && !(TL.drag && TL.drag.kind === 'part') && S.audio && S.audio.plan && audLive().length > 1 ? S.audio.plan.items[j] : null;
  if (!it || !(it.len > 0)) { if (!PART_X.hidden) PART_X.hidden = true; return; }
  const [a, b] = audPartBlock(it), x0 = t2x(a), x1 = Math.min(t2x(b), TL.vw), r = cvNum('--erase-x'), gap = cvNum('--gap-tight'), c = TL.ctx;          // just after the label, centered on its line (on the height of its figures, which every label starts with)
  c.save(); c.textBaseline = 'top'; const L = partLabel(c, j, x0, x1), m = c.measureText('0'), cx = L.x + L.w + gap + r / 2, cy = TL.waveY + TL_PAD + (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 2; c.restore();
  if (cx + r / 2 > x1 - cvNum('--gap-head') / 2 || !partWords(x0, t2x(b))) { if (!PART_X.hidden) PART_X.hidden = true; return; }          // only beside a label that is drawn
  const name = S.audio.parts[j].n, tip = tx('aud.part.x'), aria = tx('aud.part.x.aria', { name: fileBase(partName(name)) });
  if (PART_X.title !== tip) PART_X.title = tip; if (PART_X.getAttribute('aria-label') !== aria) PART_X.setAttribute('aria-label', aria);
  PART_X.hidden = false; PART_X.style.transform = 'translate(' + (cx + TL.scroller.scrollLeft).toFixed(1) + 'px,' + cy.toFixed(1) + 'px)';
}
['pointerdown', 'pointerup'].forEach(n => PART_X.addEventListener(n, e => e.stopPropagation()));          // a press on the × is not a press on the lane under it
PART_X.addEventListener('pointerenter', () => { clearTimeout(TL.partHideT); TL.partHideT = 0; });
PART_X.addEventListener('pointerleave', () => partHover(null));
PART_X.addEventListener('click', () => { const j = TL.hoverPart; if (j != null) partRemove(j); });
/* a press on a seam's grip: one History step, taken back if the grip does not move */
function seamGrab(sg, p) {
  const rb = S.redo.slice(), x = audLive()[sg.k], q = S.set.parts[x.j]; pushHistory();
  return { kind: 'seam', k: sg.k, side: sg.side, j: x.j, rate: x.it.rate, head0: q.i, t0: x2t(p.x), rawX: p.x, grabX: p.x, ev: 0, er: 0, lo: tlLo(), hi: tlHi(), a0: S.audio, base: S.set.parts.map(q => Object.assign({}, q)), plan0: S.audio.plan, st0: seamState(), moved: false, rb, resume: Transport.playing };
}
/* Double-click a blue start or end marker to put it back at the audio's own start or end; double-click a part's edge to put it back at full length. */
TL.canvas.addEventListener('dblclick', e => {
  if (!S.pdf) return;
  { const p = tlPoint(e), sg = hitSeam(p); if (sg) { const parts = seamHome(S.set.parts, S.audio.plan, sg.k, sg.side); if (parts) { Transport.pause(); const d = seamGrab(sg, p); d.dbl = true; seamMove(d, parts); seamEnd(d); } return; } }
  const which = hitTrim(tlPoint(e)); if (!which) return;
  const home = which === 'start' ? 0 : null;
  if (which === 'start' ? S.vStart === 0 : S.vEndSet == null) return;
  pushHistory(); const lo0 = tlLo(), from = Object.assign(tlMap(), { lo: lo0, hi: tlHi(), s: TL.trimD ? TL.trimD.s : S.vStart, e: TL.trimD ? TL.trimD.e : vEnd() });
  if (which === 'start') S.vStart = 0; else S.vEndSet = home;
  S.time = clamp(S.time, S.vStart, vEnd());
  if (!S.fitMode) { TL.inner.style.width = tlInnerWidth() + 'px'; TL.scroller.scrollLeft = Math.max(0, TL.scroller.scrollLeft + (lo0 - tlLo()) * S.pxPerSec); }
  normalizeTurns(); onTurnsChanged(); onTrimChanged(); if (from) tlGlide(from);
});
TL.canvas.addEventListener('pointerup', e => { tlPinchUp(e); endDrag(e); });
TL.canvas.addEventListener('pointercancel', e => { tlPinchUp(e); endDrag(e); });
TL.canvas.addEventListener('pointerleave', () => { if (!TL.drag) partHover(null); if (!TL.drag && TL.hoverPh) { TL.hoverPh = false; TL.overlayDirty = true; } if (!TL.drag && (TL.hover !== -1 || TL.hoverTrim || TL.hoverCr || TL.hoverSeam)) { TL.hover = -1; TL.hoverTrim = null; TL.hoverCr = false; TL.hoverSeam = null; TL.staticDirty = true; } });
TL.scroller.addEventListener('scroll', () => { TL.staticDirty = true; });
TL.scroller.addEventListener('wheel', e => {
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(S.pxPerSec * Math.exp(-e.deltaY * 0.01), tlPoint(e).x); }
  else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); TL.scroller.scrollLeft += e.deltaY; }
}, { passive: false });

