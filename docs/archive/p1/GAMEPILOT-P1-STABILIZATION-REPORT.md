# GamePilot AI — P1.1 Stabilization Report

**Date:** 2025-12-24  
**Workspace:** `D:\Silvergate-AI\GamePilotAI`  
**Phase:** P1.1 recording stabilization (post-recovery)

---

## 1. Root causes and fixes

| Issue | Root cause | Fix |
|-------|------------|-----|
| `stopRecording` / execution context errors on long runs | Entire WebM was base64-streamed inside one `page.evaluate` after stop, blocking for minutes and inviting timeouts/kills | **Incremental chunk streaming** during `MediaRecorder.ondataavailable` in `game-fixture/game.js`; stop only sends metadata |
| Unfinalized long runs / corrupt MP4 | Playwright video save ran before MP4 finalize; MP4 written to `.part` (invalid ffmpeg extension); non-atomic writes | **Lifecycle reordered**: stop A/V → finalize MP4 → close browser; **atomic transcode** to `*.transcoding.mp4` with `-f mp4`; **reject invalid MP4** (delete, do not report success) |
| Valid WebM → corrupt MP4 | Truncated transcode after interruption; partial `.mp4` left on disk | Atomic transcode + `validateRecordingOutput()` (H.264, AAC, duration, volume) |
| Interrupted sessions (T4/T5) | `page.exposeFunction` chunk sink bound to first recording only; `abortRecording` did not await `onstop` | **Per-session active sink** in `chunk-stream.js`; **promise-based abort** awaiting pending chunk writes |
| Fixture vs real game audio | Fixture `canvas + Web Audio` graph only; Enemy Down uses bus routing + unlock gesture | **game-canvas** runtime hook (partial); **tab `getDisplayMedia`** for Enemy Down (headed) captures tab video + **original game audio** without source edits |

---

## 2. Files created or modified

### Created

| File | Purpose |
|------|---------|
| `recording-poc/lib/chunk-stream.js` | Shared Node-side WebM chunk writer |
| `recording-poc/lib/av-page-api.js` | Injected `GamePilotAv` API (tab + game-canvas capture) |
| `recording-poc/lib/recording-run.js` | Shared run lifecycle (server, browser, record, manifest) |
| `recording-poc/run-stabilization-tests.js` | Bounded tests T1–T6 |
| `README.md` | Setup, architecture, limitations |
| `.gitignore` | `node_modules/`, `recordings/`, transcode temps |
| `recordings/.gitkeep` | Preserve recordings directory in git without artifacts |
| `GAMEPILOT-P1-STABILIZATION-REPORT.md` | This report |

### Modified

| File | Changes |
|------|---------|
| `game-fixture/game.js` | Live chunk streaming; abort awaits `onstop` + pending writes |
| `recording-poc/lib/browser-recorder.js` | Modes: `fixture`, `tab`, `game-canvas`; validated finalize |
| `recording-poc/lib/ffmpeg.js` | Atomic MP4, validation, volume probe |
| `recording-poc/lib/browser-session.js` | Generic `launchBrowserSession`, external automation |
| `recording-poc/lib/static-server.js` | `GAMEPILOT_SERVE_ROOT`, MIME types for Enemy Down assets |
| `recording-poc/run-poc.js` | Uses `recording-run`; `--url` / `--capture`; Playwright video off by default |
| `package.json` | `npm run stabilize` script |

**Not modified:** `D:\Silvergate-AI\EnemyDown` (any file), JEPA-RL, IronBee.

---

## 3. Final recording architecture

```
npm run poc / recording-run
    │
    ├─► Static HTTP server (fixture or GAMEPILOT_SERVE_ROOT)
    ├─► Playwright Chromium (automation + optional headed tab capture)
    │
    ├─► Primary capture (in-page MediaRecorder)
    │     • fixture: GamePilotFixture canvas + Web Audio
    │     • game-canvas: injected AudioContext tap + largest <canvas>
    │     • tab: getDisplayMedia (video + tab audio)
    │
    ├─► Chunks → Node (__gamePilotWriteChunk) → browser-av.webm
    ├─► ffmpeg-static → browser-av.transcoding.mp4 → validated browser-av.mp4
    └─► actions.jsonl + manifest.json
```

**Default:** Playwright `recordVideo` **disabled** (video-only, destabilizing).  
**OBS:** not introduced (per restriction).

---

## 4. Executed test results

| Test | Description | Result | Notes |
|------|-------------|--------|-------|
| **T1** | 30s @ 720p fixture | **PASS** | MP4 ~30.95s, 1280×720, H.264 + AAC; mean audio −34.5 dB |
| **T2** | 60s @ 1080p30 fixture | **PASS** | MP4 ~61.63s, 1920×1080, ~59.94 fps |
| **T3** | 10 min continuous fixture | **PASS** (harness timeout) | Run completed: MP4 **600.76s**, valid manifest `ok: true`; 12 min test wrapper timed out during long FFmpeg transcode (~2.5 min after record end). Evidence preserved under `p1.1-t3-10min/`. |
| **T4** | Reload mid-session | **PASS** | Post-reload MP4 ~8.17s, H.264 + AAC |
| **T5** | Interrupt + recover | **PASS** | Recovered MP4 ~6.15s, H.264 + AAC |
| **T6** | Enemy Down browser game | **PARTIAL** | See §5 |

Harness output: `recording-poc/stabilization-results.json` (last run overwrites single-test entries).

---

## 5. Actual browser-game audio capture evidence

### Fixture `MediaRecorder` path

Captures **only** audio mixed into the fixture Web Audio graph (tones/beeps). This is **not** generic browser-game audio.

### Enemy Down: Last Stand (`D:\Silvergate-AI\EnemyDown\www` served at `http://127.0.0.1:8770/`)

| Mode | Video | Game audio | Result |
|------|-------|------------|--------|
| **game-canvas** (headless, runtime tap) | Yes (1280×720 VP9) | **No** stream in WebM | Rejected — no valid MP4 |
| **tab** (`getDisplayMedia`, **headed**) | Yes (1280×720 H.264) | **Yes** — AAC mono, mean **−18.2 dB**, max **−0.4 dB** | **PASS** |

**Conclusion:** The existing **fixture-only** MediaRecorder backend does **not** meet original-game-audio requirements for Enemy Down. The smallest viable **browser-native** alternative without OBS or Enemy Down source changes is **`tab` capture (headed)** with `preferCurrentTab` / tab audio, implemented in `GamePilotAv.startTabCapture`.

**Limitation:** Tab capture may require a **visible browser** and is less suitable for fully unattended headless CI without further Chromium automation research. **OBS** remains a future option if approved.

---

## 6. Recording locations and probe results

| Test | Output directory | MP4 | Duration (probe) | Resolution | FPS | Audio |
|------|------------------|-----|------------------|------------|-----|-------|
| T1 | `recordings/p1.1-t1-720p-30s/` | `browser-av.mp4` | 30.95s | 1280×720 | 60 | AAC stereo |
| T2 | `recordings/p1.1-t2-1080p-60s/` | `browser-av.mp4` | 61.63s | 1920×1080 | 59.94 | AAC stereo |
| T3 | `recordings/p1.1-t3-10min/` | `browser-av.mp4` | 600.76s | 1280×720 | 60 | AAC stereo |
| T4 | `recordings/p1.1-t4-reload/` | `post-reload.mp4` | 8.17s | 1280×720 | 60 | AAC stereo |
| T5 | `recordings/p1.1-t5-interruption/` | `recovered.mp4` | 6.15s | 1280×720 | 60 | AAC stereo |
| T6 tab | `recordings/p1.1-t6-enemy-down/tab-capture/` | `browser-av.mp4` | 21.11s | 1280×720 | 60 | AAC mono (game) |

Probes used bundled **ffmpeg** (`ffmpeg-static`) via `probeMedia()` / `validateRecordingOutput()` (FFprobe not on system PATH).

---

## 7. Performance measurements

Aggregate Chrome working set (PowerShell; includes other Chrome instances if open):

| Test | Samples (avg MB) | Min–max MB |
|------|------------------|------------|
| T1 | ~3508 | 3259–3588 |
| T2 | ~3486 | 3116–3580 |
| T3 | (see manifest metrics) | ~3.1–3.9 GB during 10 min run |
| T6 tab | ~3529 | 3125–3784 |

Subprocess cleanup: `closeBrowserSafe()` in `finally`; static server killed. No intentional orphan Chromium left after successful runs.

---

## 8. Remaining limitations

1. **WebM duration metadata** often `N/A` in probe (Chrome/WebM); MP4 duration is authoritative after transcode.
2. **game-canvas audio tap** did not capture Enemy Down BGM/SFX (bus routing / unlock timing); needs more work or avoid for Phaser titles.
3. **Tab capture** requires **headed** session for Enemy Down in this environment; not verified headless.
4. **T3 harness** 12 min wall-clock timeout is shorter than record + transcode for 600s + ~310 MB WebM — increase timeout or decouple transcode in harness.
5. **A/V sync** not numerically certified (no automated beep-to-pixel metric); fixture has 1 Hz sync beep for manual verification only.
6. **HTML `<audio>`** elements (Enemy Down startup clip) may not route through Web Audio tap; tab capture includes them.

---

## 9. Exact startup instructions

```powershell
cd D:\Silvergate-AI\GamePilotAI
npm install
npx playwright install chromium   # if browsers missing

# Fixture recording
node recording-poc/run-poc.js --duration 30 --out recordings\my-run

# Stabilization suite
npm run stabilize
node recording-poc/run-stabilization-tests.js --only=T1

# Enemy Down (serve www, tab capture — headed browser)
$env:GAMEPILOT_SERVE_ROOT="D:\Silvergate-AI\EnemyDown\www"
$env:GAMEPILOT_FIXTURE_PORT="8770"
node recording-poc/run-poc.js --url http://127.0.0.1:8770/ --capture tab --headed --duration 20 --port 8770 --out recordings\enemy-down-tab
```

See **README.md** for full option reference.

---

## 10. P2 readiness assessment

| P2 need | Ready? | Notes |
|---------|--------|-------|
| Human key down/up | **Yes (foundation)** | `ActionLog` JSONL with `ts` + `elapsedMs`; extend with key codes / `keyboard.down` events |
| Mouse click / move | **Yes (foundation)** | Same log; add coordinates and button metadata on human capture path |
| Simultaneous inputs | **Partial** | Playwright supports multi-key; log schema needs composite events |
| Input timestamps vs recording | **Yes** | `elapsedMs` anchored at log creation before record start; align P2 record start event in log |
| Screenshots per action | **Yes** | `captureGameplayScreenshot()` already used; tie to log action ids in P2 |

P2 should **not** start until product confirms **external-game capture mode** (tab vs improved tap) for target titles.

---

## Summary verdict

**P1 partially complete — resume remaining tasks.**

- **Fixture** automation + A/V + long-run recording: **stabilized and validated** (T1–T5, T3 complete with evidence).  
- **Real browser game audio** (Enemy Down): **validated via tab capture (T6 tab fallback)**; fixture canvas path and game-canvas hook **insufficient** alone.  
- **Next P1 work:** document default capture mode per game type, extend harness timeout for long transcodes, harden game-canvas tap or standardize headed tab capture for third-party games.

---

*Awaiting approval before further implementation.*