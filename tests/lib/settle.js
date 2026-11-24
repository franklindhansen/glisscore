// Waiting for the page's layout to settle, in place of a fixed pause: a fixed pause is slower than needed on an idle machine and can be too short on a busy one.
// Run it in the page after it loads: await p.evaluate(install); it sets window.__settle, and later p.evaluate calls use it.
//   await __settle(sig)   waits frame by frame until sig() (a function that returns a string of what is measured) reads the same on 4 frames in a row;
//                         it gives up after 5s and returns false (the read then goes ahead, as after a pause)
//   __boxes(...selectors) a sig for layout checks: the box of each element found, a canvas's pixel size, and the window's size
// It waits for where things are, not for how they look: a color or opacity fade (the speed button's 200ms one) does not hold it up, while a box that is still moving or resizing does.
// The 4 frames are about 67ms on an idle machine, longer than the 40ms pauses it replaces; on a busy machine the frames come slower, so the wait grows with the load.
exports.install = function () {
  const frame = () => new Promise(r => requestAnimationFrame(() => r()));
  window.__settle = async (sig, frames = 4, max = 5000) => {
    const t0 = performance.now(); let last = sig(), same = 0;
    while (same < frames) {
      if (performance.now() - t0 > max) return false;
      await frame(); const now = sig();
      if (now === last) same++; else { same = 0; last = now; }
    }
    return true;
  };
  window.__boxes = (...sels) => sels.map(s => { const e = document.querySelector(s); if (!e) return s + ':none'; const b = e.getBoundingClientRect(); return [s, b.left, b.top, b.width, b.height, e.width, e.height, e.style.paddingBottom].join(','); }).join('|') + '|' + innerWidth + 'x' + innerHeight;
};
