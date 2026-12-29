# GamePilot AI — Architecture

**Last updated:** 2026-12-29 (P2.6 finalize)  
**Scope:** Browser games in Chromium (Playwright). Native titles, emulators, and OBS are out of scope unless added in a future phase.

---

## Overview

GamePilot records human or automated browser gameplay into validated MP4 files and structured logs. Two main workflows share the same capture stack:

| Workflow | Entry | Output root |
|----------|--------|-------------|
| **P1 automation** | `recording-poc/run-poc.js`, stabilization tests | `recordings/` |
| **P2 Teach Mode** | `recording-poc/teach-mode.js` | `sessions/` |

```
                    ┌─────────────────────────────────────┐
                    │  Node.js CLI (teach / poc / tests)  │
                    └──────────────────┬──────────────────┘
                                       │
              ┌────────────────────────┼────────────────────────┐
              │                        │                        │
              ▼                        ▼                        ▼
     Static HTTP server          Playwright Chromium        FFmpeg (ffmpeg-static)
     (fixture or SERVE_ROOT)     viewport + automation      transcode + probes
              │                        │
              │                        ├── Init scripts (passive):
              │                        │     GamePilotInput (all frames)
              │                        │     GamePilotAv (on record start)
              │                        │
              │                        ├── MediaRecorder → __gamePilotWriteChunk
              │                        └── __gamePilotHumanInput → actions.jsonl
              │
              ▼
        Game page (fixture or external URL)
```

---

## Capture modes

| Mode | Video | Audio | Typical use |
|------|-------|-------|-------------|
| `fixture` | `canvas.captureStream` | Fixture Web Audio graph | CI, keyboard/mouse tests |
| `game-canvas` | Largest `<canvas>` | `AudioContext` tap (injected) | External game, no source change; audio may be incomplete |
| `tab` | `getDisplayMedia` (tab) | Tab audio track | Enemy Down and titles needing **original** game audio; **headed** + share prompt |

**Decision:** External production-style capture for Enemy Down uses **`tab`** in headed Teach Mode. Automation POC may use `game-canvas` for shorter runs.

WebM chunks stream to Node during recording (`recording-poc/lib/chunk-stream.js`). On stop: finalize WebM, analyze timestamps (`analyzeWebmTranscode` in `ffmpeg.js`), transcode to MP4 atomically with **duration-aware timeout** (`computeTranscodeTimeoutMs`), validate once (H.264, AAC, duration, audio levels). Tab captures that report abnormal **`1k tbr`** get **`fps=<recording fps>`** during re-encode so FFmpeg does not decode hundreds of thousands of duplicate frames; normal **30/60 tbr** WebM is unchanged. On transcode failure, **`browser-av.webm`** is always retained; an already-valid **`browser-av.mp4`** is preserved. FFmpeg timeout uses Windows **`taskkill /T`**, waits for exit, then deletes temps via **`safeUnlink`** so **EBUSY** does not mask the timeout error.

---

## P2 Teach Mode lifecycle

**Startup modes:**

| Mode | When | Behavior |
|------|------|----------|
| **Decoupled** (default external) | `deferRecordingUntilStart` | Browser opens with **passive** `GamePilotInput` only; no `getDisplayMedia` until tester types **`start`** |
| **Immediate** | Fixture tests, `--immediate-start` | Readiness gate (optional) → record starts automatically |

**After `start` (decoupled):**

1. Install `GamePilotAv` on reachable frames  
2. User accepts tab share (tab mode)  
3. `recordBrowserAv` → `startHumanInputCapture` on **all frames** (re-arm on navigation / new frames)  
4. Periodic observation **anchors** (timestamps only during record)  
5. On **`stop`:** stop input (flush held keys), stop MediaRecorder, transcode, **extract observation PNGs from MP4** (`recording_extract`)

**CLI commands:** `start` | `pause` | `resume` | `mark <label>` | `stop`  
**Cancel:** `stop` before `start` → `recordingStatus: cancelled` (no gameplay MP4 required)

---

## Session package layout (P2)

```
sessions/<session-id>/
  session.json           # metadata, pause intervals, counts, probe
  gameplay.mp4           # validated copy of browser-av.mp4
  browser-av.webm        # raw capture (retained)
  actions.jsonl          # lifecycle + human_input (replay timeline)
  observations.jsonl     # screenshot metadata (often post-extract)
  markers.jsonl          # manual marks
  screenshots/           # PNG frames
  session-summary.md     # human-readable summary
```

### Input timeline

- **`elapsedMs`:** wall clock from session `ActionLog.t0`  
- **`sessionMs`:** in-page `performance.now()` from input capture anchor (aligns with **media** timeline after `recording_anchor`)  
- Human events include `code`, masked `key` for single characters, `activeKeys`, `holdMs` on key-up, `lifecycle: stop_flush` for keys released at stop  
- **Gamepad (P2.5):** polled via `navigator.getGamepads()` at ~**60 Hz** inside `GamePilotInput` (no live screenshots). Only **state changes** are logged.

#### Gamepad event types (`actions.jsonl`)

| `type` | When | Key fields |
|--------|------|------------|
| `gamepad.connected` | Pad first seen | `gamepadIndex`, `id`, `mapping`, `buttonCount`, `axisCount` |
| `gamepad.disconnected` | Unplug / drop | `gamepadIndex`, `id`, `reason` |
| `gamepad.button.down` | `pressed` false→true | `button`, `value`, `activeButtons[]` |
| `gamepad.button.up` | `pressed` true→false | `button`, `value`, `holdMs`, `activeButtons[]` |
| `gamepad.button.value` | Trigger analog change while held | `button`, `value` |
| `gamepad.axis` | Stick/trigger axis delta beyond deadband | `axis`, `value` |

All gamepad rows share the same envelope as keyboard/mouse: `action: human_input`, `sessionMs`, `viewport`, optional `lifecycle: stop_flush` when flushed on stop or disconnect.

**Stop / disconnect:** `stopCapture()` and pad removal flush held buttons with `source: lifecycle_stop` or `disconnect_flush`.

Decoupled sessions: ignore wall time before `recording_start` when aligning to video; map `videoTimeSec ≈ sessionMs / 1000`.

### Observations (P2.2+)

Default **`observationPolicy: recording_extract`**. No live Playwright screenshots during gameplay (avoids WebGL/CDP flicker). After MP4 exists, FFmpeg extracts frames at periodic and significant-action anchor times (`recording-poc/lib/recording-observations.js`).

---

## Key modules

| Path | Role |
|------|------|
| `recording-poc/lib/browser-session.js` | Launch Chromium, init scripts, `installCaptureApis`, `ensureHumanInputInAllFrames` |
| `recording-poc/lib/browser-recorder.js` | `recordBrowserAv`, pause/resume, stop/finalize |
| `recording-poc/lib/av-page-api.js` | In-page tab/canvas MediaRecorder |
| `recording-poc/lib/human-input-page-api.js` | DOM listeners + Gamepad API poll (~60 Hz) |
| `recording-poc/lib/gamepad-test-harness.js` | Virtual pad supplier for P2.5 automated tests |
| `recording-poc/lib/human-input-capture.js` | Playwright bridge, multi-frame start/stop, re-arm |
| `recording-poc/lib/experience-session.js` | P2 session lifecycle |
| `recording-poc/lib/recording-run.js` | Shared P1 run + server |
| `recording-poc/lib/ffmpeg.js` | Transcode, probe, validation |
| `game-fixture/` | Deterministic canvas game for CI |

---

## Boundaries and non-goals (current)

- **No modifications** to third-party game repositories (e.g. Enemy Down source)  
- **No** OBS, virtual cam, or system-wide input hooks  
- **No** live Playwright screenshots during P2 gameplay recording  
- **No** P3 replay engine, training, or autonomous agents in tree  
- **No** mandatory game-specific integration beyond generic injection  

---

## P3 replay feasibility (gamepad + keyboard) — not implemented

| Input | Replay approach | Feasibility |
|-------|-----------------|-------------|
| **Keyboard / mouse** | Playwright `page.keyboard` / `page.mouse` timed by `sessionMs` | **High** — same DOM path as automated P2 tests |
| **Gamepad** | No stable Playwright gamepad API | **Medium** — replay driver must **inject** pad state in-page |

**Likely gamepad replay design (future):**

1. During replay, install a page supplier (same hook as tests: `__gamePilotGamepadSupplier`) fed by the recorded timeline.  
2. Drive **`gamepad.button.*` / `gamepad.axis`** events at capture rate (~60 Hz) so `navigator.getGamepads()` reads the synthetic pad each frame (games poll, they do not receive DOM events for sticks).  
3. Optionally emit `gamepadconnected` before the first sample.

**Limitations:** `standard` mapping varies by device; multiple pads need per-index suppliers; rumble/LEDs not replayed; timing drift vs real hardware; replay session still needs a headed browser if the game only reads pads after a user gesture; cross-origin frames are not replayed.

**Imitation learning:** Post-P2.5 sessions can pair `gameplay.mp4` with dense `gamepad.*` rows for supervised labels; keyboard-only IL on Enemy Down was never valid for controller play.

---

## Further reading

- [TESTING.md](TESTING.md) — validation commands  
- [GAMEPILOT-ROADMAP.md](../GAMEPILOT-ROADMAP.md) — phase status  
- [archive/README.md](archive/README.md) — historical implementation reports  