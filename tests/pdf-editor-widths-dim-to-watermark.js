// PDF Editor widths: the window is swept from 1000px down to 300px wide, and at each width Dim, Split, Re-size, and Watermark are looked at for anything that no longer fits:
// a word cut off, a control passing the window's edge, two controls on top of each other, or the bar's count, field, and pills not on one row (tests/lib/pdf-editor-widths.js).
// It also records the arrangement at each width (the tool list beside the window or as a drop-down, Re-size's cards beside each other or stacked, how many sizes sit on a row, Watermark's cards side by side or stacked), and checks the subtitles at a wide and a narrow width.
// Run it with: zsh tests/run-all.sh pdf-editor-widths-dim-to-watermark     (STEP=4 to sweep finer, SHOW=1 to print every width)
require('./lib/pdf-editor-widths').sweep(['dim', 'split', 'resize', 'wm', 'protect'], true);
