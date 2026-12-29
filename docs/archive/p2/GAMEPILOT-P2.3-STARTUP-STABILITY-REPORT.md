# GamePilot P2.3 — Startup and Capture Decoupling

**Date:** 2026-12-24  
**Latest human session reviewed:** `sessions/sess-1798103827914-5b6f6a55`  
**Game:** Enemy Down at http://localhost:5173/  
**Prior work preserved:** P2.2 `recording_extract` observations (unchanged)

---

## 1. Executive summary

| Finding | Detail |
|---------|--------|
| **Recurrence** | Startup/interaction issues returned **after** P2.2 flicker fix because Teach Mode still **auto-started tab capture** as soon as optional `game_state_screen` readiness passed — **before** the tester finished menu navigation. |
| **Freeze vs recording** | In `sess-1798103827914-5b6f6a55`, freeze correlates with **after `browser_record_start`** (7.3 s), not with bare browser launch. |
| **P2.3 fix** | **Decoupled startup:** browser opens with **no** capture scripts, input hooks, or `getDisplayMedia` until tester types **`start`**. |
| **Mandatory readiness** | Removed for decoupled Teach Mode; tester decides when the game is interactive. |
| **Tests** | P2 **T1, T4, T5, T7 PASS**; browser-only startup **3/3 PASS** (`sessions/p23-startup-smoke/results.json`). |

---

## 2. Session forensics — `sess-1798103827914-5b6f6a55`

| Phase | `elapsedMs` | Event |
|-------|------------:|-------|
| 0 | 0 | `session_start` |
| Readiness | 1 186 → 7 245 | `waitForGameReady` → `game_state_screen` / `title` |
| **Recording init** | **7 264** | **`browser_record_start`** (tab `getDisplayMedia`) |
| Input logging | 10 257 | `human_input_capture_start` (~3 s after record start = share UI) |
| Low activity gap | 10 842 → 26 901 | Long pause in mouse events (tester blocked or frozen UI) |
| Stop | 90 814+ | Successful finalize (`completed`, 80.6 s MP4) |

**Conclusion:** Session **completed on disk**, but live play was disrupted because **capture + instrumentation began automatically at ~7 s** while instructions required **New Game → hero → cinematics → Stage 1**. Passing `title` in `window.game.state` is **not** equivalent to “tester-ready to record.”

This **reopens** P2.1’s narrow “splash + early getDisplayMedia” theory: the failure mode is **any automatic capture start before the tester is on a stable interactive screen**, not only the literal splash frame.

---

## 3. Configuration comparison

| ID | Setup | Startup without freeze (automated) | Notes |
|----|--------|-----------------------------------|--------|
| **A** | Normal Chrome | Yes (user baseline) | No Playwright inject / no `getDisplayMedia` |
| **B** | Playwright, **no** capture scripts | **Yes** | `run-p23-startup-smoke.js` ×3: `pastSplash=true`, `title=true` each run |
| **C** | Tab A/V only | Not fully automated | Requires headed share approval |
| **D** | + human input hooks | Low overhead | Scripts idle until `startCapture()` |
| **E** | + observation anchors | No live screenshots (P2.2) | Post-stop FFmpeg extract |
| **F** | Old Teach (immediate record) | **Risk** | Auto `browser_record_start` at ~7 s in reference session |

**Playwright vs Chrome:** Launch flags (`--enable-usermedia-screen-capturing`, etc.) do not block splash when **capture scripts are not installed**. Instability appears when **`startTabCapture` / `getDisplayMedia`** runs during boot or menu flow.

---

## 4. Root cause (P2.3)

1. **Coupled lifecycle:** `runExperienceSession` launched → mandatory readiness poll → **immediate** `recordBrowserAv` + `startHumanInputCapture`.
2. **Wrong gate:** `game_state_screen === title` fired while tester still needed pre-recording navigation (and share dialog overlapped boot UX).
3. **Not P2.2 regression:** Flicker fix (recording-based PNGs) is unrelated; this recurrence is **startup/capture coupling**.

**Tab capture backend:** Still the supported path for **original game audio** on Enemy Down. **game-canvas** remains video-only (`no audio stream`). No OBS; no new dependencies. If tab capture fails after decoupled `start`, findings are logged in-session and WebM recovery paths from P2.1 remain.

---

## 5. Fixes implemented

### 5.1 Decoupled Teach Mode (default for external games)

1. Open browser → navigate game (**no** `GamePilotAv` / `GamePilotInput` / chunk writer / MediaRecorder).
2. Tester navigates freely.
3. Tester types **`start`** → install APIs → share prompt → record + input log.
4. **`pause` | `resume` | `mark` | `stop`** during recording.
5. **`stop` before `start`** → **`cancelled`** (no MP4 finalize).

Fixture sessions and `--immediate-start` keep legacy **immediate** recording for automated tests.

### 5.2 Code touchpoints

| File | Change |
|------|--------|
| `experience-session.js` | `deferRecordingUntilStart`, `beginRecording()`, `startupMode: decoupled`, observation times relative to recording start |
| `browser-session.js` | `installCaptureApis()` for post-navigation inject |
| `teach-mode.js` | CLI `start`; decoupled default; `--immediate-start` opt-out |
| `run-p23-startup-smoke.js` | 3× browser-only verification |

**Unchanged:** P2.2 observation materialization from `gameplay.mp4`; P2.1 stop timeouts; dependency checks.

---

## 6. Test evidence

```bash
node recording-poc/run-p23-startup-smoke.js
# 3/3 pastSplash=true title=true

node recording-poc/run-experience-tests.js --only=T1
node recording-poc/run-experience-tests.js --only=T4
node recording-poc/run-experience-tests.js --only=T5
node recording-poc/run-experience-tests.js --only=T7
# ALL PASS
```

---

## 7. Manual retest (Enemy Down)

### Prerequisites

```bash
npx playwright install chromium
# Enemy Down at http://localhost:5173/
```

### Teach Mode (decoupled — default)

```bash
node recording-poc/teach-mode.js --url http://localhost:5173/ --capture tab --headed
```

### Expected flow

1. Browser opens; CLI: **“Browser open — no recording yet…”**
2. Splash → title → **New Game** → hero → cinematics → Stage 1 **with no share dialog yet**
3. Type **`start`** when gameplay is responsive
4. Accept **tab share** (audio on)
5. CLI: **“Recording active…”**
6. Play ≥ several minutes; type **`stop`**
7. Phased finalize + **observation extract from recording**

### Pass criteria

- [ ] No prolonged freeze on splash **before** `start`
- [ ] Main menu and Stage 1 navigable **before** `start`
- [ ] Recording does not re-freeze the game after `start`
- [ ] `ok: true` and `startupMode: "decoupled"` in `session.json`
- [ ] `recording_start` action in `actions.jsonl` **after** your navigation time

### Cancel path

Open browser, type **`stop`** without **`start`** → `recordingStatus: "cancelled"`, no gameplay MP4 required.

### Legacy immediate mode (debug only)

```bash
node recording-poc/teach-mode.js --url http://localhost:5173/ --capture tab --headed --immediate-start
```

---

## 8. Restrictions compliance

- Enemy Down **not modified**
- No new dependencies
- Prior session directories **preserved**
- Visual stability after `start` requires **human sign-off** (not claimed here beyond functional tests)

---

## 9. Deliverable status

**P2.3 decoupled startup implemented and documented.** Automated startup and P2 regression spot checks pass. **Final human acceptance** per §7 required to close splash/freeze recurrence in live play.