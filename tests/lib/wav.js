// Makes 32-bit float WAV files (read exactly the same in memory and on the disk store) in memory for the checks that need several recordings of known sound (rates, channels, lengths).
// wavFile(name, { sr, ch, sec, freq, amp, seed, lead, dc, hum, noise }) gives { name, mimeType, buffer, chans } (chans: what the file holds).
function wavFile(name, o) {
  const sr = o.sr || 44100, ch = o.ch || 1, n = Math.round((o.sec || 1) * sr), amp = o.amp == null ? 0.5 : o.amp, f = o.freq || 440, noise = o.noise || 0, lead = o.lead || 0, dc = o.dc || 0, hum = o.hum || 0;
  let seed = (o.seed || 1) >>> 0; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
  const chans = []; for (let c = 0; c < ch; c++) chans.push(new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const t = i / sr, v = i < lead * sr ? 0 : amp * Math.sin(2 * Math.PI * f * (1 + c * 0.5) * t) + dc + hum * Math.sin(2 * Math.PI * 60 * t) + noise * rnd(); chans[c][i] = Math.fround(v); }
  const buf = Buffer.alloc(44 + n * ch * 4); buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * ch * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(3, 20); buf.writeUInt16LE(ch, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * ch * 4, 28); buf.writeUInt16LE(ch * 4, 32); buf.writeUInt16LE(32, 34); buf.write('data', 36); buf.writeUInt32LE(n * ch * 4, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) buf.writeFloatLE(chans[c][i], 44 + (i * ch + c) * 4);
  return { name, mimeType: 'audio/wav', buffer: buf, chans, sr, ch, n };
}
module.exports = { wavFile };
