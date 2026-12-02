// PDF Editor widths: the window is swept from 1000px down to 300px wide, and at each width Pages, Clean, Re-kilter, and Crop are looked at for anything that no longer fits:
// a word cut off, a control passing the window's edge, two controls on top of each other, or the bar's count, field, and pills not on one row (tests/lib/pdf-editor-widths.js).
// Run it with: zsh tests/run-all.sh pdf-editor-widths-pages-to-crop     (STEP=4 to sweep finer, SHOW=1 to print every width)
require('./lib/pdf-editor-widths').sweep(['pages', 'clean', 'erase', 'skew', 'crop'], false);
