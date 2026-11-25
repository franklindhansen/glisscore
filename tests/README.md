# Checks

These run the app in Chromium with Playwright. They check values, labels, layout (grid placement, widths, two columns, no page scroll), and the phone layout.

Setup, once (outside the project, so no package files are added to it):

    mkdir -p ~/keyframes-tests && cd ~/keyframes-tests && npm init -y && npm i playwright-core@1.65.0 && npx playwright-core install chromium

Use 1.65.0 or later. Chromium 129 (playwright-core 1.47) has a bug: a garbage collection right after a promise from `page.evaluate` settles makes the call fail with "Execution context was destroyed, most likely because of a navigation", though nothing navigated. On a busy machine it hits checks that move large page pictures at random.

Then make the test files:

    python3 tests/make-fixtures.py

Run one check, a group by its prefix, or everything. The script serves the app itself on a free port and stops that server when it ends, so never start one yourself:

    zsh tests/run-all.sh audio-editor-layout
    zsh tests/run-all.sh audio-editor
    zsh tests/run-all.sh

Run it from the project folder, as the whole command: no `cd` before it and no `>` after it (`-o FILE` writes the results to a file).

Every check prints PASS or FAIL. The layout script checks four window sizes at once; add `SHOTS=1` to also save a screenshot of each tool window, and look at them now and then, because the numbers do not catch everything.

## Audio Editor layout lines

Three checks hold the Audio Editor's layout system in place. They share one measuring helper, `tests/lib/measure.js`: letter edges come from font metrics (never a marker element), buttons by their border box, and sliders by their thumb. `audio-editor-measure` proves the helper against a screenshot's pixels.

- `audio-editor-grid-lines` measures every tool, in every state that changes a card, at seven window sizes and in full screen, with the rules in `tests/lib/layout-lines.js`. It names no card. Today's failures are listed one per line in `tests/audio-editor-layout-expected.txt` ("tool state size rule element"); the list may only shrink. The check fails on a failure that is not listed, and on a listed failure that now passes (it names the line to delete). Card heights at 1440x900 are in `tests/audio-editor-card-heights.txt`.
- `audio-editor-stylesheet` reads `style.css` and fails on a new id-based spacing rule inside a tool pane or a new width media query on the Audio Editor, against `tests/audio-editor-stylesheet-allowed.txt`, which may only shrink the same way.

To list a new set of failures, run the check with `-o FILE`: every new failure is one line in the file.

## PDF Editor checks

`tests/pdf-editor-*.js` run the PDF Editor in Chromium:

    zsh tests/run-all.sh pdf-editor-locked

Most make their own PDFs, with `require('../vendor/pdf-lib.min.js')`; a new check also goes in the `list` in `run-all.sh`. `pdf-editor-locked.js` needs fixtures first: `python3 tests/make-fixtures.py` (it writes `score.pdf` and runs `tests/make-pdf-locked-fixtures.py` for the encrypted PDFs; no `qpdf` or `pypdf` is installed, so the script writes them by hand).

Pixel checks on the page grid and the large view: Crop dims everything outside its frame, so sample inside the frame; a leveled page leaves white corners, so sample away from them. To read a short-lived state such as the dim, hold the work with a stub (`pdfCleanCanvas` that sleeps) and read it while it waits. `pdf-editor-every-edit.js` has examples.

`zsh tests/run-all.sh pdf-editor` runs just the PDF Editor checks; it also names any check missing from the list.

Run a check once and read its PASS and FAIL lines together. A full run takes minutes: start it in the background. Never pipe it through `tail` or `head`: they hold back every line until the run ends. `run-all.sh` prints each check's line as it finishes, and it serves the app itself on its own free port (the `PORT` variable, which the checks read; 8123 when it is not set) and stops only that server when it ends, so never start one by hand and runs at the same time do not disturb each other.

## Looking at the app

`probe.js` opens the app in Chromium with no server (it reads the files from disk), so a layout can be measured or pictured without writing a script:

    node tests/probe.js --open audio --tool level --size 1440x760 --shot /tmp/level.png
    node tests/probe.js --open audio --tool imager --run "document.querySelector('.im-scope').getBoundingClientRect().height"
    node tests/probe.js --open pdf --tool crop --dark --shot /tmp/crop.png --sel '#pdfDlg .dlg'

`--audio` and `--pdf` name a file in `tests/fixtures` (or a path); `--run` takes an expression and prints its value as JSON, and `--run-file` takes a file holding one; `--wait` is the settle time in ms. Run it with `--help` for the rest.

`find.py` searches the code and prints a window of characters around each match, for the files whose lines are thousands of characters long:

    python3 tests/find.py 'aeGainBig' js/audio-editor.js
    python3 tests/find.py -b 100 -a 300 'lv-sum' style.css index.html

## Run everything

The app's code is the script files in `js/`, loaded by the tags in `index.html`. `split-order` checks that the page loads them with no errors and that every file a tag names exists, starts in strict mode, and is in `deploy.sh`'s upload list.

    zsh tests/run-all.sh

Runs every check below, eight at a time (`-j N` sets how many; `-j 1` runs them one after another), and prints one line each with its time, any FAIL lines, the five slowest scripts, and the total (about 12.5 minutes). It serves the app itself. A check that reads the page a set time after an action and fails when the machine is busy goes in the `serial` list in `run-all.sh`, which runs those checks after the rest, a few at a time (`-s N`). A check whose every read waits for the page to settle (`tests/lib/settle.js`) does not need to be there.

A long sweep is shared out among several checks so no single one holds up the run: each part runs on its own, with the same steps and the same PASS lines as one long check, and the shared steps live in `tests/lib` (`video-speed-canvas-*` by window height, `video-speed-layout-*` by layout, `pdf-editor-widths-*` by tool and switch). Split only where each part checks the same things in the same state as before, and compare the `-o` files of a run before and after the split. `-o FILE` writes every PASS and FAIL line, sorted, to FILE; diff two of them to show two runs checked the same things.

## Disk store check

`long-file-store.html` reads a WAV or M4A into the disk store the app will use for long recordings (`audio-store-worker.js`), reads it back, checks the waveform peaks and the peak pyramid against the samples, and compares the result with today's import sample for sample. It runs the app in a hidden frame, so it tests the app's own code.

In Chromium:

    zsh tests/run-all.sh long-file-store

This covers every kind of WAV (8, 16, 24, and 32-bit, 32 and 64-bit float, mono, surround, RF64, and a data size of 0 or 0xFFFFFFFF) with small pieces, so reads cross many piece edges. Chromium scales 8 and 16-bit samples its own way, so those compare to within one step. This Chromium has no AAC, so the M4A decoder is stood in for there.

In Safari, for M4A and for real long recordings: open http://localhost:8123/tests/long-file-store.html, choose a file, then press Copy results. Files over 20 minutes skip the comparison with today's import, which would hold the whole recording in memory. Delete frees the disk space.

The Playback joins row plays ~35s from a random place into a silent render through the same player Play uses (the player in `js/audio-handling.js`) and compares it with the stored samples. Play and the slider are for listening.

## Tools on the disk store

`audio-fx.js` works out noise reduction, Spectra, EQ, and Imager for any stretch of a stored recording, in the disk store's worker. `long-file-fx.js` makes a recording, loads it the usual way and into the store, and checks the result two ways for a set of tool settings:

    zsh tests/run-all.sh long-file-fx

Against today's whole-file result: noise reduction and Spectra must give every sample the same. EQ and Imager come within a stated distance (−80dB with the hardest EQ bands, −110dB for the Imager): today's are the browser's own filters, which round their memory as they go, and these keep full precision. Against itself: read in order in uneven blocks, and at far-off places from the start and then from checkpoints, every sample must be the same as one pass over the whole recording.

Level, fades, the limiter, the loudness measurement, and the waveform heights (highest sample and true peak of every 10ms) also run on the store. The script sets them against the app's own whole-file code run on the very same processed sound, so every number and every final sample must be the same. One exception: when the limiter only has work in places, the volume for a loudness target is found by running the limiter over those stretches alone; that must land within 0.01 LU of the app's whole run.

`long-file-store.html` runs the same on the chosen file (rows starting with Tools or Loudness, and the two rows ending "against today's"), so it can be tried on real recordings in Safari. The comparison with today's EQ and Imager only means something where the row Browser's silent render says untouched.

Playback can run through the tools too (`DISK.play` with `fx`), and a change of setting while it plays takes over after a quarter of a second with a short ease (`refresh`). The script checks both in a silent render. On the check page, tick Play through the tools, press Play, and press Change the EQ to listen for it.

## The app on the disk store (switch, off by default)

The Audio Editor and the video player can keep a WAV (or a stereo AAC M4A) on the disk store instead of in memory. It is off unless asked for: open the app with `?disk=1` to turn it on (the browser remembers), `?disk=0` to turn it off. Every other kind of file, and every browser without the store, loads as before.

    zsh tests/run-all.sh audio-editor-disk

Run `python3 tests/make-fixtures.py` first (it also writes `score.pdf`, a three-page score for the video player). The check loads the same 24-bit WAV both ways and compares: the waveform peaks, the editor's picture, the level numbers (peak, loudness, loudness through the limiter), the waveform with an EQ band and with noise reduction, noise learned from a stretch, and the stereo picture. It plays in the editor (a change of settings and Bypass while it plays), plays the video, jumps, starts before the audio, and checks that what is not on the store yet (EQ match) says so instead of failing. Chromium scales 16-bit samples its own way, so a 16-bit file is not used for the exact comparisons.

Everything the editor and the video export do works on the store.

## Audio export from the store

WAV (16, 24, and 32-bit; RF64 over 4GB), FLAC, and M4A export read the final samples from the store a stretch at a time (`aeMasterDisk`; the worker does the sample-rate conversion, fades, volume, and limiter). WAV and FLAC are written into the store's folder and handed to the page as a file on disk, so a long recording never sits in memory; M4A is small enough to be built in memory as before.

    zsh tests/run-all.sh audio-editor-export-disk

Each file from the store must be byte for byte the file memory gives (WAV 16, 24, and 32-bit, trimmed, peak and loudness targets, with the limiter, at 44.1kHz and 96kHz, and FLAC); 16-bit files carry random dither, so those are compared within 2 steps. With an EQ band the samples are within the filters' own rounding. The RF64 header is checked from `wavHead`. M4A is not covered (headless Chromium has no AAC encoder): try it in Safari.

## Video export from the store

With a long recording the video export reads the sound from the store (lossless 24-bit) and writes the MP4 or MOV straight into the store's folder as it is made (`Mp4Writer` with a sink: the media data first, the table of where everything is after it, 64-bit places over 4GB), then saves it from there. It needs the fast export (WebCodecs with an H.264 or HEVC encoder); real-time recording needs the whole sound in memory and is not offered for a stored recording.

    zsh tests/run-all.sh video-audio-disk
    zsh tests/run-all.sh video-mux-disk

The first sets the video's sound from the store against memory (every sample). The second cuts a small H.264 clip with ffmpeg (must be installed) and checks that the file written into the store has the same streams, picture, and sound as the one built in memory, including 64-bit places. The Chromium that Playwright installs has no H.264 encoder, so a whole video export can only be tried in Safari or Chrome.

## Spectrogram from the store

For a stored recording the Spec view is made for the stretch on screen (1200 columns across it, each the average of up to four slices), in the store's worker, after noise reduction and Spectra's rectangles. It is made again when you zoom or move, or when those change; the picture that was there stays, stretched, until the new one is in.

    zsh tests/run-all.sh audio-editor-spec-disk

Set against memory: with the slices placed the same way, every decibel is the same. Also checks the picture is painted, that zooming and a Spectra rectangle each make a new one.

## EQ match, Match gain on Bypass, Noise only from the store

EQ match reads its slices from the store (`avgCurveDisk`, at most about 400), Match gain on Bypass is measured in the worker (`rmsScan`, with a chain of its own so playback is not disturbed), and Noise only is a recipe flag (`listen`) that makes the chain give what the noise stage took away.

    zsh tests/run-all.sh audio-editor-match-disk

Against memory: your own average curve, the bands EQ match fits, and the Bypass gain are the same. The Noise only samples are checked in audio-editor-disk.js.

## FLAC and MP3 into the store

FLAC is decoded by our own decoder inside the store's worker (`importFlac`, written from the published format; every frame is checked against its two checksums; more than two channels or any damage gives null and the page decodes it as before). MP3 is cut into frames here and decoded by the browser's own WebCodecs decoder a piece at a time (`DISK.importMp3`); the encoder padding is trimmed from the LAME/Xing header, and a file with none is left whole, as the one-shot decoder leaves it. Without a decoder for MP3 in the browser the file loads in memory as before.

    zsh tests/run-all.sh flac-disk
    zsh tests/run-all.sh mp3-disk

Both need ffmpeg. The FLAC check encodes 15 kinds of file (16 and 24-bit, mono and stereo, every channel mode, block sizes from 192 to 4608, silence, and 8 to 96kHz) and every sample must be the one ffmpeg decodes. The MP3 check compares rate, channels, length, and samples with the browser's one-shot decoder for six kinds of file, plus a tag after the last frame and a file cut short.

## Notes

On macOS, `sed -i` needs an empty suffix (`sed -i '' ...`).
