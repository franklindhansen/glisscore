// PDF Editor widths: where each arrangement stops fitting, for Re-size's switches (four sizes to two a row, tighter sizes, numbers under the names). Each switch in the style sheet is turned off in turn and the window is swept down until something no longer fits; the switch must sit above that width and no more than 24px above it (tests/lib/pdf-editor-widths.js).
// Run it with: zsh tests/run-all.sh pdf-editor-widths-switches-resize
require('./lib/pdf-editor-widths').switches(['rzcards']);
