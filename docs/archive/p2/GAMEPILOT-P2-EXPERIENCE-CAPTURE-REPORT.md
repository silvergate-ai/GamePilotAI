# GamePilot AI — P2 Experience Capture Report

**Date:** 2025-12-24  
**Workspace:** `D:\Silvergate-AI\GamePilotAI`  
**Phase:** P2 — Human gameplay and experience capture

---

## 1. Implementation summary

P2 adds **Teach Mode**, a local CLI workflow for human testers to play browser games while GamePilot records:

- **Video + audio** via the existing P1 `MediaRecorder` → WebM chunk stream → FFmpeg MP4 pipeline.
- **Human inputs** through an injected in-page listener (`GamePilotInput`) forwarded to Node (`actions.jsonl`), including key down/up with hold duration, simultaneous keys (`activeKeys`), mouse click/move/wheel, focus changes, and viewport size.
- **Visual observations** as PNG screenshots on a configurable interval, on significant input actions, and on manual markers.
- **Session packages** under `sessions/<session-id>/` designed for P3 input replay without parsing video.

P1 automation recording (`run-poc.js`, `executeRecordingRun`, stabilization suite) is unchanged and regression-tested (T7).

---

## 2. Architecture and workflow

```
npm run teach  (teach-mode.js)
    │
    ├─► Optional static server (fixture or GAMEPILOT_SERVE_ROOT)
    ├─► Playwright Chromium (headed by default for human play)
    │     ├─► Init: GamePilotAv (tab/game-canvas) + GamePilotInput
    │     └─► GamePilotFixture when using local fixture URL
    │
    ├─► recordBrowserAv() — same modes as P1 (fixture | game-canvas | tab)
    ├─► startHumanInputCapture() — __gamePilotHumanInput → actions.jsonl
    ├─► Periodic + action-linked screenshots → observations.jsonl + screenshots/
    ├─► CLI: pause | resume | mark <label> | stop
    │     └─► MediaRecorder pause/resume (fixture + GamePilotAv)
    └─► Finalize: browser-av.webm → gameplay.mp4, session.json, session-summary.md
```

**Timeline:** Each `actions.jsonl` row includes wall-clock `ts`, monotonic `elapsedMs` (session start = `ActionLog.t0`), and human events include in-page `sessionMs` from `performance.now()` anchored at capture start (aligned with `recording_anchor` lifecycle event).

**Teach Mode defaults:** Local fixture URL → `capture=fixture`; other URLs → `capture=tab` (headed) for original game audio on titles like Enemy Down.

---

## 3. Files created or modified

### Created

| File | Purpose |
|------|---------|
| `recording-poc/lib/human-input-page-api.js` | In-page DOM listeners (no clipboard; mask typed chars) |
| `recording-poc/lib/human-input-capture.js` | Node bridge + hold duration |
| `recording-poc/lib/observation-capture.js` | observations.jsonl + screenshot helpers |
| `recording-poc/lib/experience-session.js` | P2 session lifecycle and artifact layout |
| `recording-poc/teach-mode.js` | Teach Mode CLI |
| `recording-poc/run-experience-tests.js` | Automated P2 tests T1–T7 |
| `recording-poc/experience-results.json` | Last test run output |
| `GAMEPILOT-P2-EXPERIENCE-CAPTURE-REPORT.md` | This report |

### Modified

| File | Changes |
|------|---------|
| `recording-poc/lib/browser-session.js` | `injectHumanInput` init script |
| `recording-poc/lib/browser-recorder.js` | `pause()` / `resume()` on recorder handle |
| `recording-poc/lib/av-page-api.js` | `pauseActive`, `resumeActive`, `recorderState` |
| `game-fixture/game.js` | `pauseRecording`, `resumeRecording` |
| `package.json` | `teach`, `experience-test` scripts |
| `README.md` | Teach Mode and P2 artifacts |
| `.gitignore` | `sessions/` |

**Not modified:** Enemy Down source, JEPA-RL, IronBee.

---

## 4. Session artifact format

```
sessions/<session-id>/
  session.json           # metadata, pause intervals, counts, errors, probe summary
  gameplay.mp4           # validated copy of browser-av.mp4
  actions.jsonl          # lifecycle + human_input events (replay timeline for P3)
  observations.jsonl     # screenshot records (file, reason, elapsedMs, sessionMs)
  markers.jsonl          # manual marks (label, timestamps)
  screenshots/           # PNG frames
  session-summary.md     # human-readable summary
  browser-av.webm        # raw capture (retained)
```

### `actions.jsonl` (human input example)

```json
{"action":"human_input","type":"keyboard.down","sessionMs":15.2,"elapsedMs":1028,"code":"ArrowRight","key":"*","activeKeys":["ArrowRight"],"viewport":{"width":1280,"height":720}}
{"action":"human_input","type":"keyboard.up","sessionMs":198.4,"elapsedMs":1211,"code":"ArrowRight","holdMs":183.2,"activeKeys":[]}
```

### `session.json` (selected fields)

- `gameUrl`, `gameName`, `objectives`, `instructions`
- `startedAt`, `endedAt`, `recordingDurationSec`
- `viewport`, `fps`, `captureMode`, `browser`
- `pauseIntervals[]`, `recordingStatus`, `errors`, `limitations`
- `inputEventCount`, `observationCount`, `markerCount`
- `outputs.gameplayMp4`, `outputs.probe` (FFprobe-style summary when valid)

P3 can replay by streaming `actions.jsonl` human events sorted by `sessionMs` or `elapsedMs` without decoding `gameplay.mp4`.

---

## 5. Automated test results

Harness: `npm run experience-test` → `recording-poc/experience-results.json`

| Test | Description | Result | Evidence |
|------|-------------|--------|----------|
| **T1** | Keyboard press, release, hold | **PASS** | `sessions/p2-t1-keyboard/` — 8 downs, 8 ups, 8 with `holdMs` |
| **T2** | Simultaneous keyboard inputs | **PASS** | `sessions/p2-t2-simultaneous/` — events with `activeKeys.length >= 2` |
| **T3** | Mouse click and movement | **PASS** | `sessions/p2-t3-mouse/` — mouse down/up + move events |
| **T4** | Input, screenshot, video alignment | **PASS** | `sessions/p2-t4-alignment/` — `gameplay.mp4`, observations, `recording_anchor` + `sessionMs` |
| **T5** | Pause, resume, stop | **PASS** | `sessions/p2-t5-pause-resume/` — `browser_record_paused`, `pauseIntervals` |
| **T6** | Session persistence / artifact set | **PASS** | `sessions/p2-t6-persistence/` — all required files present |
| **T7** | P1 recording regression | **PASS** | `recordings/p2-t7-p1-regression/` — valid `browser-av.mp4` |

**Note:** T1–T6 exercise the **human input capture path** using Playwright-driven DOM events (automated validation). They do **not** replace genuine human gameplay acceptance.

---

## 6. Recording and input synchronization evidence

From `sessions/p2-t4-alignment/actions.jsonl` (successful run):

| Event | `elapsedMs` | `sessionMs` |
|-------|-------------|-------------|
| `browser_record_start` | ~854 | — |
| `human_input_capture_start` / `recording_anchor` | ~870 | — |
| First `keyboard.down` | ~1031 | 15.2 |
| `browser_record_stopped` | after ~8s run window | in-page ~8s |

MP4 probe on `sessions/p2-t4-alignment/gameplay.mp4`: valid H.264 + AAC after fixture audio activity (movement/beep SFX). Short silent runs are rejected by existing P1 validation (preserved).

---

## 7. P1 regression results

| Check | Result |
|-------|--------|
| T7 `executeRecordingRun` 15s fixture | **PASS** — `manifest.ok`, validated MP4 |
| P1 stabilization artifacts under `recordings/p1.1-*` | **Preserved** (not overwritten) |
| `npm run stabilize` / `run-poc.js` code paths | **Unchanged** aside from shared pause/resume hooks |

---

## 8. Known limitations

1. **Tab capture** for third-party games still requires a **headed** browser and user/browser permission for display capture where Chromium enforces it.
2. **Headless tab audio** remains deferred (same as P1).
3. **Human input** is captured only from the **game page** DOM; other tabs and OS-level apps are excluded (by design).
4. **Typed characters** are masked (`key: "*"`) on password fields and single-character keys to reduce credential leakage; key **codes** are always logged.
5. **Mouse move** sampling is throttled (~40 ms) to limit `actions.jsonl` size.
6. **Screenshot volume** is bounded by interval + action-linked captures; very rapid clicking can still produce many PNGs.
7. **A/V vs input sync** is not numerically certified to sub-frame precision; both timelines share session anchors for P3 replay.
8. **Teach Mode UI** is CLI/readline only (minimal local interface per spec).

---

## 9. Exact manual testing instructions

### A. Automated suite (developer)

```powershell
cd D:\Silvergate-AI\GamePilotAI
npm install
npm run experience-test
```

### B. Human acceptance — Enemy Down ~10 minutes (**PENDING — not run by implementer**)

**Prerequisites:** Node 20+, Playwright Chromium, Enemy Down at `D:\Silvergate-AI\EnemyDown\www`.

1. Open **two** PowerShell windows.

2. **Window 1 — serve the game:**

```powershell
cd D:\Silvergate-AI\GamePilotAI
$env:GAMEPILOT_SERVE_ROOT="D:\Silvergate-AI\EnemyDown\www"
$env:GAMEPILOT_FIXTURE_PORT="8770"
npm run fixture
```

3. **Window 2 — Teach Mode (headed, tab capture for game audio):**

```powershell
cd D:\Silvergate-AI\GamePilotAI
npm run teach -- --url http://127.0.0.1:8770/ --capture tab --port 8770 `
  --objectives "Survive several waves; use movement and shooting; explore menus briefly" `
  --instructions "Click to unlock audio if prompted; start campaign or survival mode from title screen"
```

4. When the browser opens, **allow tab capture / audio** if Chromium prompts.

5. Play normally for **~10 minutes**. Optionally type `mark wave cleared` or similar at notable moments.

6. In the Teach Mode terminal, type **`stop`**.

7. Verify package under `sessions/<session-id>/`:
   - `gameplay.mp4` plays with **game audio**
   - `actions.jsonl` contains your keyboard/mouse events with timestamps
   - `observations.jsonl` and `screenshots/` contain frames
   - `session-summary.md` reflects objectives and duration ~600s

8. Record pass/fail in your test log. **This human test is not marked passed in this report until you complete it.**

---

## 10. P3 readiness assessment

| P3 need | Ready? | Notes |
|---------|--------|-------|
| Ordered input timeline for replay | **Yes** | `actions.jsonl` human events with `sessionMs`, `code`, mouse coords, `holdMs` |
| Simultaneous keys | **Yes** | `activeKeys` on each event |
| Lifecycle / pause gaps | **Yes** | `pauseIntervals` in `session.json` + paused recorder states |
| Visual context without video parsing | **Yes** | `observations.jsonl` + PNG paths |
| Manual segment markers | **Yes** | `markers.jsonl` + marker screenshots |
| External game (Enemy Down) capture | **Yes (headed tab)** | Same as P1.1 T6 tab path; use Teach Mode `--capture tab` |
| Fixture / CI replay validation | **Yes** | Automated T1–T6 against `game-fixture` |

**Recommended P3 next steps:** Implement a replay driver that reads `actions.jsonl` and issues Playwright `keyboard`/`mouse` commands timed by `sessionMs`, with optional screenshot diff against `observations.jsonl`.

---

## Summary verdict

**P2 experience capture implemented** with Teach Mode, human input and observation logging, session packages under `sessions/`, and automated tests **T1–T7 PASS**. P1 recording behavior preserved (T7). **Human 10-minute Enemy Down acceptance is outstanding** — follow §9B.

*Stop condition met: report generated; no git commits.*