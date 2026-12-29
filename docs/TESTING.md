# GamePilot AI — Testing

**Last updated:** 2026-12-29

---

## Prerequisites

```powershell
cd D:\Silvergate-AI\GamePilotAI
npm install
npx playwright install chromium
```

Node **20+** recommended. FFmpeg is bundled via `ffmpeg-static`.

---

## Automated tests

### P1 legacy validation

```powershell
npm run validate
```

Matrix of recording scenarios; output in `recording-poc/validation-results.json`.

### P1.1 stabilization (bounded)

```powershell
npm run stabilize
node recording-poc/run-stabilization-tests.js --only=T1
```

Results: `recording-poc/stabilization-results.json`. Covers fixture/tab/canvas paths, Enemy Down tab sample (T6), chunk streaming, MP4 validation.

### P2 experience capture

```powershell
npm run experience-test
node recording-poc/run-experience-tests.js --only=T1
```

| Test | What it checks |
|------|----------------|
| **T1** | Keyboard down/up, hold duration |
| **T2** | Simultaneous keys (`activeKeys`) |
| **T3** | Mouse move, click |
| **T4** | MP4 + observations + `sessionMs` anchor |
| **T5** | Pause/resume |
| **T6** | Session artifact persistence |
| **T7** | P1 regression via `executeRecordingRun` |

Results: `recording-poc/experience-results.json`.

**Note:** T1–T7 use Playwright `page.keyboard` on the fixture (main frame, mostly **immediate** record). They do not replace physical human keyboard acceptance.

### P2.4 input capture (decoupled / DOM path)

```powershell
npm run input-capture-test
```

| Test | What it checks |
|------|----------------|
| **P24_decoupled_fixture_keyboard** | `deferRecordingUntilStart` + window DOM keys |
| **P24_navigation_rearm** | Input after reload (`human_input_capture_rearm`) |
| **P24_stop_flush** | Held keys flushed on stop (`lifecycle: stop_flush`) |

Results: `recording-poc/p24-input-capture-results.json`.

### P2.5 gamepad capture (Gamepad API poll)

```powershell
npm run gamepad-capture-test
```

| Test | What it checks |
|------|----------------|
| **P25_button_hold** | `gamepad.button.down` / `up` + `holdMs` |
| **P25_analog_axes_triggers** | `gamepad.axis`, `gamepad.button.value` |
| **P25_simultaneous_buttons** | `activeButtons` on down |
| **P25_disconnect_flush** | `gamepad.disconnected` + `stop_flush` on held buttons |
| **P25_reconnect** | Second `gamepad.connected` + input after reconnect |
| **P25_keyboard_mouse_regression** | DOM keyboard/mouse unchanged |
| **T1 / T4 regression** | Experience keyboard + A/V alignment |

Uses in-page virtual pad harness (`recording-poc/lib/gamepad-test-harness.js`); no OS hooks.

Results: `recording-poc/p25-gamepad-capture-results.json`.

### P2.3 startup smoke (optional)

```powershell
node recording-poc/run-p23-startup-smoke.js
```

Browser-only launches (no capture scripts) ×3. Output: `sessions/p23-startup-smoke/results.json`.

### Session package validator

```powershell
node recording-poc/analyze-session-package.js sessions/<session-id>
```

JSON summary: video probe, input counts, ordering issues, P3-oriented flags.

---

## Manual / human testing

### Quick fixture smoke (developer)

```powershell
npm run fixture
npm run teach -- --url http://127.0.0.1:8765/?fps=30
```

Use `stop` when done. Confirm `sessions/<id>/gameplay.mp4` and `actions.jsonl`.

### Enemy Down — headed tab capture (primary acceptance game)

Serve the game (Vite dev server or static root):

```powershell
# Example: dev server already at http://localhost:5173/
node recording-poc/teach-mode.js --url http://localhost:5173/ --capture tab --headed
```

**Decoupled flow (default):**

1. Browser opens — navigate menus **without** share dialog  
2. Type **`start`** when gameplay is responsive  
3. Accept **tab share** (enable audio)  
4. Play, then type **`stop`** in the Teach Mode terminal  

**Legacy immediate (debug only):** add `--immediate-start`.

### P2.4 physical human **keyboard** acceptance — **not applicable** to controller play

Enemy Down human sessions `sess-1798111591063-8794dd76` and `sess-1798105996540-be4867f7` used a **physical gamepad**; sparse `keyboard.down` rows are **expected**, not proof of a keyboard-capture defect. Re-evaluate those packages under **P2.5 gamepad acceptance** after re-recording with P2.5 capture enabled.

**P2.4 keyboard criteria** still apply only when the tester uses keyboard/mouse:

1. Same Teach Mode command as above (decoupled, tab, headed)  
2. Reach Stage 1, type **`start`**, play **60–90 seconds** using **keyboard/mouse**  
3. Type **`stop`**  
4. Validate:

```powershell
node recording-poc/analyze-session-package.js sessions/<session-id>
```

| # | Criterion |
|---|-----------|
| 1 | `recordingStatus: completed`, `startupMode: decoupled` |
| 2 | `gameplay.mp4` with game audio; duration ≈ play time |
| 3 | **`keyboard.down` ≥ 80** between input anchor and end of media |
| 4 | No **> 15 s** gap without `human_input` during active play |
| 5 | At least one `keyboard.down` with `activeKeys.length ≥ 2` |
| 6 | Held keys released via `keyboard.up` + `holdMs` or `lifecycle: stop_flush` |
| 7 | No regressions: flicker (P2.2), splash freeze before `start` (P2.3) |

Status: **P2.4 automated passed**; **keyboard human sign-off pending** (optional for gamepad-first titles).

### P2.5 physical human **gamepad** acceptance — **PASS** (input + recovered A/V)

**Reference session:** `sess-1798113272774-05d1b084` (Enemy Down Stage 1, Xbox 360 controller, 2026-12-24). Tab recording ~**146 s** (longer than the 60–90 s guideline; acceptable). Pre-P2.6 teach-time finalize timed out at **180 s**; **`gameplay.mp4`** was recovered offline. **P2.6 (2026-12-29):** `finalizeRecordingMp4` on preserved `browser-av.webm` completes in **~72 s** with **30 fps** / **−23.6 dB** audio matching the recovered MP4.

**Prerequisite:** P2.5 code deployed (Gamepad API poll in `GamePilotInput`; `npm run gamepad-capture-test` pass).

```powershell
npm run gamepad-capture-test
node recording-poc/teach-mode.js --url http://localhost:5173/ --capture tab --headed
```

1. Connect **XInput / standard-mapping** controller before `start`.  
2. Decoupled flow: menus → **`start`** → tab share (audio on).  
3. Play Stage 1 **60–90 seconds** (move, jump, shoot, combos) **using the gamepad only**.  
4. Type **`stop`**.  
5. Validate:

```powershell
node recording-poc/analyze-session-package.js sessions/<session-id>
```

**Pass criteria:**

| # | Criterion |
|---|-----------|
| 1 | `recordingStatus: completed`, `startupMode: decoupled` |
| 2 | `gameplay.mp4` with game audio; duration ≈ play time |
| 3 | **`gamepad.button.down` ≥ 40** during recorded play (see analyzer `gamepad` block) |
| 4 | No **> 15 s** gap without `human_input` during active play |
| 5 | At least one `gamepad.button.down` with `activeButtons.length ≥ 2` |
| 6 | `gamepad.axis` changes for sticks and/or `gamepad.button.value` for triggers |
| 7 | `gamepad.connected` logged; buttons end with `gamepad.button.up` + `holdMs` or `lifecycle: stop_flush` on stop/disconnect |
| 8 | No regressions: keyboard/mouse capture (P2.4), flicker (P2.2), splash freeze before `start` (P2.3) |

**Verified on `sess-1798113272774-05d1b084`:** criteria 1 (decoupled) met; criteria 2 met after MP4 recovery (`validateRecordingOutput` pass, mean audio **−23.6 dB**); criteria 3–8 met (`gamepad.button.down` **63**, max input gap **~3 s**, simultaneous downs **56**, **2462** axis rows, `gamepad.connected` logged, clean button up/`holdMs` pairing, observations extracted post-stop).

**Unresolved:** Intermittent Enemy Down startup/splash freeze before `start` — not confirmed fixed.

### P2.6 finalize regression — **accepted** (2026-12-29)

| Check | Result |
|-------|--------|
| `sess-1798113272774-05d1b084` `browser-av.webm` → MP4 | **~40–72 s** `finalizeRecordingMp4` wall (**includes** `validateRecordingOutput` / volumedetect); **146.09 s**; **30 fps**; audio **−23.6 dB** |
| `p1.1-t1-720p-30s` fixture WebM (**60 tbr**) | **~15 s** finalize; **60 fps** preserved (no fps filter); stabilization **T1** pass |
| Windows **400 ms** forced timeout | Error is **timeout** (not **EBUSY**); `.transcoding.mp4` removed after FFmpeg exit |
| Failed transcode with existing valid MP4 | Golden **`gameplay.mp4`** bytes unchanged and still validates |
| `npm run input-capture-test` | **3/3 pass** |
| `npm run gamepad-capture-test` | **7/7 pass** (incl. T1/T4 experience regressions) |
| `npm run stabilize` T1 | **pass** |

### P2.2 flicker check (human)

During headed play after `start`, screen should not flash on every keypress. Observations appear **after** stop (“Extracting observation frames from recording…”). `session.json` should show `observationPolicy: recording_extract`.

---

## Test artifacts

| Location | Contents |
|----------|----------|
| `recordings/` | P1 automation runs (not deleted by tests if already present) |
| `sessions/` | P2 Teach and test sessions (`p2-t*`, `p24-*`, `sess-*`) |
| `*.json` under `recording-poc/` | Last automated run summaries |

`.gitignore` typically excludes `sessions/` and `recordings/` from git; local artifacts are preserved.

---

## Current acceptance snapshot

| Area | Status |
|------|--------|
| P1 recording + stabilization | **Validated** (automated) |
| P2 A/V + session packages | **Implemented** |
| P2 automated regression | **Pass** (T1–T7, P24, P25, stabilize) |
| P2.4 keyboard human sign-off | **Pending** (N/A if gamepad-only play) |
| P2.5 gamepad capture (automated) | **Pass** |
| P2.5 gamepad human acceptance | **Pass** — `sess-1798113272774-05d1b084` (controller input); MP4 via WebM recovery |
| P2 human A/V (Enemy Down) | **Pass** — `sess-1798111591063-8794dd76` (pre-P2.5 input log) |
| P3 replay / training | **Not started** (feasibility notes in [ARCHITECTURE.md](ARCHITECTURE.md)) |

See [GAMEPILOT-ROADMAP.md](../GAMEPILOT-ROADMAP.md) for phase narrative and [archive/p2/GAMEPILOT-P2.4-INPUT-CAPTURE-REPORT.md](archive/p2/GAMEPILOT-P2.4-INPUT-CAPTURE-REPORT.md) for the pre-consolidation acceptance write-up.