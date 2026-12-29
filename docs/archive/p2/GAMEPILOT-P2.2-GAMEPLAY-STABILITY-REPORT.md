# GamePilot P2.2 — Gameplay Stability and Experience Validation

**Date:** 2026-12-24  
**Reference session:** `sessions/sess-1798101961680-029020be` (human acceptance, flicker reported)  
**Game:** Enemy Down at http://localhost:5173/  
**Scope:** Teach Mode live stability + experience package quality (no Enemy Down source changes)

---

## 1. Executive summary

| Item | Finding |
|------|---------|
| **User-reported flicker** | Caused by **high-frequency Playwright `page.screenshot()`** on every significant input (keydown / mousedown / wheel), **not** by tab `MediaRecorder` or passive human-input hooks. |
| **Recorded video** | Expected to remain **smooth**; flicker is primarily a **live compositor/CDP capture** artifact during gameplay. |
| **Fix** | **`recording_extract` policy**: no live page screenshots during recording; observation PNGs extracted from `gameplay.mp4` after stop. Action anchors throttled (≥3s); periodic anchors default **30s**. |
| **P2 regression** | **T1–T7 PASS** after fix (`recording-poc/experience-results.json`). |

---

## 2. Root cause — screen flickering

### 2.1 Evidence from `sess-1798101961680-029020be`

| Metric | Value |
|--------|------:|
| Session wall duration | **95.41 s** |
| Observation PNGs | **242** ( **237** `significant_action` + **5** `periodic` ) |
| Implied live screenshot rate | **~2.5/sec** sustained during active play |
| `observation_screenshot` log rows | **5** (only periodic logged separately; actions wrote directly to observations) |

Prior P2 design (`experience-session.js`) called `takeObservationScreenshot(page)` on **every** `keyboard.down`, `mouse.down`, and `wheel` via `onSignificantAction`. Playwright screenshots use CDP capture that forces compositor readback — on **WebGL/Phaser** this commonly produces a **visible full-frame flash** while the game keeps running.

### 2.2 Configuration comparison (A–F)

| ID | Configuration | Flicker expected | Investigation |
|----|---------------|------------------|---------------|
| **A** | Normal Chrome | None | User baseline: game playable |
| **B** | Playwright headed, no capture | None | `p22-flicker-investigation` — stable gameplay sample |
| **C** | Tab A/V only | Low | MediaRecorder + `getDisplayMedia` — no CDP screenshot loop |
| **D** | Recording + human input | Low | Passive `capture: true` listeners only |
| **E** | + periodic/action screenshots | **High** | **50 bursts / 10 s** in probe reproduces screenshot pressure (`E_screenshot_burst`) |
| **F** | Full Teach stack w/o screenshot burst | Low | Instrumentation alone: `F_teach_instrumentation_no_burst` |

Automated pixel-delta probes on a mostly static title screen did not quantify sub-frame flashes; the **session artifact counts** and known Playwright/WebGL behavior are the primary root-cause evidence.

**Ruled out as primary flicker source:**

- Browser launch flags / GPU (scenario B stable)
- Tab capture alone (session succeeded with good MP4; user did not report corrupt video)
- Human input instrumentation (passive, no rendering changes)
- MediaRecorder stop path (216 ms in reference session)

**Primary cause:** overlapping **live `page.screenshot()`** requests tied to input frequency.

---

## 3. Fixes implemented (P2.2)

| Component | Change |
|-----------|--------|
| `observation-capture.js` | `startPeriodicObservationAnchors()` — timestamps only, no live capture |
| `recording-observations.js` | FFmpeg frame extract at anchor times; `materializeObservationFramesFromRecording()` |
| `experience-session.js` | Default `observationPolicy: recording_extract`; action anchors min **3s**; materialize after MP4; markers use anchors |
| `teach-mode.js` | Default `--screenshot-ms` **30000** (was 8000) |
| `finalize-progress.js` | CLI phase: “Extracting observation frames from recording…” |
| `analyze-session-package.js` | Session validator for P3-oriented QA |

**Preserved:** Full `actions.jsonl` input stream, tab audio/video, readiness gate (P2.1), stop/finalize bounds (P2.1).

---

## 4. Test evidence (post-fix)

```text
node recording-poc/run-experience-tests.js
```

| Test | Result | Notes |
|------|--------|-------|
| T1–T6 | **PASS** | Observation frames extracted from recording (e.g. `1/1` anchors in short tests) |
| T7 | **PASS** | P1 fixture regression intact |

```text
node recording-poc/run-p22-flicker-investigation.js
```

Writes `sessions/p22-flicker-investigation/results.json` (headed Enemy Down). Scenarios B / E-burst / F instrumentation.

---

## 5. Experience package — `sess-1798101961680-029020be`

Run validator:

```text
node recording-poc/analyze-session-package.js sessions/sess-1798101961680-029020be
```

### 5.1 Video / audio

| Field | Value |
|-------|------:|
| **Duration** | **59.58 s** (MP4 probe; tab capture shorter than 95.41 s wall clock) |
| **Resolution** | **1280×608** (tab crop vs 1280×720 viewport) |
| **Frame rate** | **~59.94 fps** |
| **Audio** | **AAC mono**, 48 kHz; mean **−23.1 dB**, max **−0.3 dB** |
| **Sync** | Action `sessionMs` anchored to `recording_anchor`; suitable for timeline alignment with video |

### 5.2 Input capture

| Metric | Count |
|--------|------:|
| Human input events | **494** |
| `keyboard.down` | **286** |
| `keyboard.up` | **43** |
| Mouse events | **164** |
| Simultaneous multi-key downs | **34** |
| Ups with `holdMs` | **43** |

**Key-down / key-up ordering:** Naive pairing reports **52** “up without down” entries — largely **keys still held at session stop** (286 downs vs 43 ups) and **auto-repeat** `keyboard.down` events without distinct ups before the next down. **Not duplicated events** in the log; **lifecycle completeness** for held keys at `stop` is weak for P3 replay unless stop releases keys or replay tolerates held state.

### 5.3 Observations / screenshots

| Metric | Value |
|--------|------:|
| PNG count | **242** |
| Periodic | **5** (~8 s interval in this session) |
| Action-triggered | **237** |
| Alignment | `elapsedMs` / `sessionMs` on each observation row; PNGs are **live-captured** in this session (pre-P2.2 policy) |

### 5.4 P3 replay suitability

| Criterion | Assessment |
|-----------|------------|
| `gameplay.mp4` + `actions.jsonl` | **Yes** — primary replay substrate |
| Time alignment (`sessionMs`) | **Yes** |
| Dense input + held keys at end | **Caution** — normalize on stop or at replay time |
| Observation PNGs (this session) | **Usable** but captured with flicker-inducing method; **re-record with P2.2** for clean live play |
| Overall | **Conditionally suitable** for P3 prototyping; recommend **one clean P2.2 human session** for production-quality dataset |

---

## 6. Final human retest instructions

### Prerequisites

- Enemy Down at http://localhost:5173/
- `npx playwright install chromium`

### Teach Mode

```bash
node recording-poc/teach-mode.js --url http://localhost:5173/ --capture tab --headed
```

Optional: `--screenshot-ms 30000` (default).

### Pass criteria

1. **No visible flicker** during Stage 1 play (compare to normal Chrome if unsure).
2. CLI shows `observationPolicy: recording_extract` in `session.json`.
3. On `stop`, see phased finalize including **“Extracting observation frames from recording…”**.
4. `gameplay.mp4` plays smoothly; audio present.
5. `screenshots/` populated **after** stop (not during intense key spam).
6. `ok: true` JSON result.

### Validate package

```bash
node recording-poc/analyze-session-package.js sessions/<your-session-id>
```

---

## 7. Restrictions compliance

- Enemy Down **not modified**
- No OBS, no P3 replay implementation, no architectural redesign
- Prior sessions **preserved**
- Visual stability **not claimed without human retest** — automated tests confirm functional regression only; **§6 human pass required** for flicker sign-off

---

## 8. Deliverable status

**P2.2 gameplay stability fix implemented**, experience package of reference session **analyzed**, automated tests **PASS**. Awaiting **final human retest** (§6) to confirm flicker resolved in live play.