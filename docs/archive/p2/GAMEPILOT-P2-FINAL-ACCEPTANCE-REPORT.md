# GamePilot P2 — Final Acceptance Validation Report

**Date:** 2026-12-24  
**Session:** `sessions/sess-1798105996540-be4867f7`  
**Game:** Enemy Down — Chapter 1, Stage 1 (Jungle Invasion)  
**Method:** Read-only artifact analysis (no code changes, no new recordings)

**Human outcome:** Full Stage 1 played successfully using **decoupled Teach Mode** (`startupMode: "decoupled"`).

---

## 1. Acceptance verdict

| Area | Result |
|------|--------|
| **P2 experience capture (A/V)** | **ACCEPT** — valid MP4, game audio, ~2.9 min recorded gameplay |
| **P2 human-input log** | **PARTIAL** — timeline anchor sound, but **sparse keyboard/mouse actions** during core play |
| **P2 observations** | **ACCEPT** — 6 frames extracted from recording, aligned to video timeline |
| **P3 replay (video-centric)** | **READY** with documented start alignment and input caveats |
| **P3 replay (input-only / IL)** | **NOT READY** — insufficient logged keyboard events for full stage re-enactment |

---

## 2. Video and audio (verification #1–2)

### 2.1 `gameplay.mp4`

| Metric | Value | Check |
|--------|------:|:------|
| **Duration** | **171.27 s** | `validateRecordingOutput` PASS |
| **Resolution** | **1280 × 608** | Tab crop (viewport 1280×720) |
| **Frame rate** | **~59.94 fps** (probe) | High-quality tab capture |
| **Video codec** | H.264 (High) | Required |
| **File size** | **39,878,453 bytes** (~38.0 MiB) | Healthy |
| **Integrity** | `valid: true`, `errors: []` | Re-probed 2026-12-24 |

### 2.2 Audio (original game via tab capture)

| Metric | Value |
|--------|------|
| Codec | AAC-LC, **48 kHz mono**, ~198 kb/s |
| Levels | Mean **−23.4 dB**, max **0 dB** (session probe) |
| Availability | **Present** — passes project audio checks |

### 2.3 Companion media

| File | Size | Notes |
|------|-----:|-------|
| `browser-av.webm` | **132,958,444 bytes** (~127 MiB) | Source WebM; recoverable master |
| `browser-av.mp4` | Present | Transcode sibling |
| In-page recorder duration | **171,348 ms** | Matches probe within **~0.1%** |

### 2.4 Session clock vs media clock

| Clock | Duration |
|-------|----------:|
| Wall session (`recordingDurationSec`) | **290.67 s** |
| Recorded media | **171.27 s** |
| **Pre-record navigation (decoupled)** | **~55.0 s** (`recording_start` at `wallElapsedMs` **55,033**) |

**Sync model:** Input `sessionMs` is anchored at `human_input_capture_start` / `recording_anchor` and tracks **media timeline**, not wall clock before `start`.

---

## 3. Input events (verification #3–6)

### 3.1 Counts

| Type | Count |
|------|------:|
| Total `human_input` rows | **50** |
| `keyboard.down` | **1** |
| `keyboard.up` | **0** |
| `mouse.move` | **47** |
| `mouse.down` / `mouse.up` / `wheel` | **0** |
| `capture.start` | **1** |

### 3.2 Ordering and holds

| Check | Result |
|-------|--------|
| Strict down/up pairing (chronological stack) | **1 issue:** `AltLeft` **down without up** at session end |
| `holdMs` on key-ups | **0** (no key-ups logged) |
| Simultaneous keys (`activeKeys.length ≥ 2` on down) | **0** |

**Unreleased at stop:** `AltLeft` held (likely UI/browser focus, not in-game control).

### 3.3 Coverage gap (material for P3)

| Window (`sessionMs`) | Logged activity |
|----------------------|-----------------|
| ~5 – ~100 | Sparse `mouse.move` (post share-prompt) |
| **~100 – ~164,500** | **No human_input rows** (~164 s of Stage 1 play) |
| ~164,500 – ~169,000 | Burst of `mouse.move`; single `AltLeft` down |

**Interpretation:** The session **demonstrates successful human play** on video/audio, but the **DOM-captured input stream does not document gameplay keys** (movement, jump, fire) for that interval. Causes may include canvas focus, game input handling, or tester using input paths not visible to `document` capture listeners. **Do not assume `actions.jsonl` alone can replay Stage 1.**

---

## 4. Input ↔ video alignment (verification #6)

| Reference | Time |
|-----------|-----:|
| `recording_start` (wall) | 55,033 ms |
| `browser_record_start` | 55,071 ms |
| `recording_anchor` / `human_input_capture_start` | 58,342–58,345 ms |
| First input `sessionMs` | **4.1 ms** (`capture.start`) |
| Last input `sessionMs` | **168,958.8 ms** |
| MP4 duration | **171,270 ms** |
| **Last input → EOF** | **~2.31 s** (within tolerance for stop/finalize) |

**Replay alignment rule:** Map **`videoTimeSec = human_input.sessionMs / 1000`** (offset 0 at input capture start, not at wall `session_start`).

Observations use **`elapsedMs` relative to recording start** (same axis as MP4), e.g. periodic frames at 33.3 s, 63.3 s, … 153.4 s — consistent with 30 s anchor interval.

---

## 5. Observations (verification #7)

| # | File | Reason | `elapsedMs` (recording) | `sessionMs` | Source |
|---|------|--------|------------------------:|------------:|--------|
| 1 | `screenshots/periodic-0001.png` | periodic | 33,327 | — | `recording_extract` |
| 2 | `periodic-0002.png` | periodic | 63,333 | — | `recording_extract` |
| 3 | `periodic-0003.png` | periodic | 93,338 | — | `recording_extract` |
| 4 | `periodic-0004.png` | periodic | 123,351 | — | `recording_extract` |
| 5 | `periodic-0005.png` | periodic | 153,352 | — | `recording_extract` |
| 6 | `action-0006.png` | significant_action (`keyboard.down`) | 171,214 | 167,913.5 | `recording_extract` |

**Materialize:** 6/6 extracted, 0 skipped (`observationMaterialize`).

All PNGs on disk; `observations.jsonl` matches `session.json` `observationCount: 6`.

---

## 6. Metadata and artifact completeness (verification #8)

| Artifact | Present |
|----------|:-------:|
| `session.json` | ✓ |
| `session-summary.md` | ✓ |
| `actions.jsonl` (78 lifecycle + input rows) | ✓ |
| `observations.jsonl` | ✓ |
| `markers.jsonl` | ✓ (empty) |
| `gameplay.mp4` | ✓ |
| `browser-av.webm` | ✓ |
| `browser-av.mp4` | ✓ |
| `screenshots/` (6 PNG) | ✓ |

**Key metadata:** `recordingStatus: completed`, `captureMode: tab`, `observationPolicy: recording_extract`, `startupMode: decoupled`, `errors: []`, viewport **1280×720**, record target **30 fps** (encoded ~60 fps).

---

## 7. P3 readiness (verification #9)

### 7.1 Suitable now (video-centric AI / review)

- **~171 s** multi-minute **gameplay + original audio** at stable FPS  
- **Decoupled start** yields clean media (no pre-menu capture noise)  
- **Observation frames** and **dense WebM** for optional extra stills  
- **Session package** is self-contained under `sessions/sess-1798105996540-be4867f7/`

### 7.2 Starting conditions for successful replay / analysis

P3 must treat this package as:

1. **`t = 0` at `recording_start`**, not at `session_start`.  
   Ignore first **~55 s** of wall time (menus/cinematics before `start`).  
2. **Sync inputs to `sessionMs`**, not to `actions.jsonl` `elapsedMs` before `recording_anchor`.  
3. **Viewport / capture:** tab video **1280×608**; UI layout may differ slightly from 720p canvas.  
4. **Normalize keyboard state** on load: clear **AltLeft** (and any future held keys) before injecting actions.  
5. **Do not require** pre-record navigation to be reproduced from logs — it is **not** in the MP4.  
6. **Primary supervision signal:** pixels + audio; `actions.jsonl` is **supplementary** for this session.

### 7.3 Not suitable without further work

- **Behavior cloning / keyboard-only replay** of Stage 1 from `actions.jsonl` alone (missing movement/combat keys).  
- **Frame-perfect IL** without video model or offline inference from MP4.

---

## 8. Additional observation frames (future AI, no new human session)

**Yes.** The retained masters support offline extraction without re-recording:

| Source | Use |
|--------|-----|
| `gameplay.mp4` | `ffmpeg -ss <t> -i gameplay.mp4 -frames:v 1 out.png` at arbitrary times |
| `browser-av.webm` | Higher-fidelity source (~127 MiB) for dense frame dumps |

Existing tooling: `recording-poc/lib/recording-observations.js` (`extractFrameAtMs`). P3 can sample at:

- Uniform interval (e.g. 1–5 Hz)  
- Scene-change heuristic on video  
- Audio onset / spike alignment  
- Planner-chosen timestamps  

**6 current PNGs are a sparse index only** (~30 s spacing + one late action frame); **hundreds** of frames can be derived from the same MP4/WebM within disk/time budget.

---

## 9. P2 program closure summary

| Milestone | Status |
|-----------|--------|
| P2.1 Startup / stop / dependencies | Addressed in prior releases |
| P2.2 Flicker / `recording_extract` | Preserved in this session |
| P2.3 Decoupled `start` | **Validated by this human run** |
| **P2 final human acceptance (Enemy Down Stage 1)** | **ACCEPTED** for experience capture |
| **P3 input-replay** | **Deferred** — improve capture or plan video-first imitation |

---

## 10. References

- Validator: `node recording-poc/analyze-session-package.js sessions/sess-1798105996540-be4867f7`  
- Session path: `D:\Silvergate-AI\GamePilotAI\sessions\sess-1798105996540-be4867f7\`  
- Related reports: [GAMEPILOT-P2.3-STARTUP-STABILITY-REPORT.md](GAMEPILOT-P2.3-STARTUP-STABILITY-REPORT.md), [GAMEPILOT-P2.2-GAMEPLAY-STABILITY-REPORT.md](GAMEPILOT-P2.2-GAMEPLAY-STABILITY-REPORT.md) (archived under `docs/archive/p2/`)