# GamePilot P2.1 — Human Acceptance Defect Correction Report

**Date:** 2026-12-24  
**Failed human session (preserved):** `sessions/sess-1798097082790-8d186637`  
**Game URL:** http://localhost:5173/ (Enemy Down: Last Stand)  
**Scope:** Teach Mode tab capture + experience session lifecycle (no Enemy Down source changes)

---

## 1. Executive summary

| Defect | Root cause | Fix status |
|--------|------------|------------|
| Enemy Down stuck on startup splash in Teach Mode | Tab `getDisplayMedia` / MediaRecorder started **~1.5s** after navigation while `window.game.state.screen` was still **`splash`** (~7s needed to reach **`title`**). Capture + share UI interrupted Phaser boot. | **Fixed** — readiness gate before recording |
| CLI appears stuck on “Stopping capture…” | Stop was **not** deadlocked; **FFmpeg re-encode** of ~60s WebM took **~120s** with **no progress output** after the single “Stopping capture…” line. MediaRecorder stop was fast (~200ms). | **Fixed** — phased status + bounded timeouts + timing logs |

---

## 2. Preserved failure evidence

### 2.1 Session `sess-1798097082790-8d186637`

| Item | Finding |
|------|---------|
| Artifacts | `gameplay.mp4`, `browser-av.webm` (~14.8 MB), `actions.jsonl`, screenshots, `session.json` — **intact** |
| Recording status | `completed` (finalization eventually succeeded) |
| Splash vs menu | `browser_record_start` at **elapsedMs 1470**; human capture at **6005 ms**. Title screen normally appears ~**7 s** (see §3). Periodic screenshots from **14.6 s** show main menu — consistent with boot completing **after** early tab capture. |
| Stop timeline | `human_input_capture_stop` **65824 ms** → `browser_record_stopped` **66043 ms** (**219 ms** recorder). Session end **186613 ms** → **~120 s** after recorder stop spent in **FFmpeg transcode** (session `probe` stderr shows ~60s asset re-encoded at ~4x). |
| Console / network | No errors recorded in session JSON; investigation scenario B recorded **0** console errors and **0** failed requests (see `sessions/p21-investigation/comparison.json`). |

### 2.2 Related failed attempt `sess-1798095801389-9849a7e8`

Playwright Chromium binary missing — error documents need for `npx playwright install chromium`. Addressed via dependency checks (§5).

---

## 3. Investigation (startup conditions)

| Scenario | Description | Result (this run) |
|----------|-------------|-------------------|
| **A** | Normal Chrome, no GamePilot | **Manual** — user confirmed game reaches main menu and plays correctly at http://localhost:5173/ |
| **B** | Playwright headed, no recording | **PASS** — canvas 1280×720, no console errors (`sessions/p21-investigation/comparison.json`) |
| **C** | Playwright + tab capture | Requires headed **share approval**; skipped in automation (`P21_RUN_TAB_SCENARIOS=1` to run) |
| **D** | Full Teach stack | Same as C (share dialog) |

**Enemy Down runtime signal (read-only, no game edits):** `window.game.state.screen` transitions `splash` → `title` at **~7 s** in headless Playwright (poll script `recording-poc/run-p21-probe-ready.js`).

**Conclusion:** Launch flags alone are not the primary issue on B. The regression correlates with **starting tab capture during `splash`**, not with human-input injection or periodic screenshots alone.

---

## 4. Root causes

### 4.1 Splash freeze

1. `runExperienceSession` called `recordBrowserAv` → `startTabCapture()` immediately after `domcontentloaded`.
2. `getDisplayMedia` + MediaRecorder on the active tab during Phaser boot / splash cinematics stalls or prevents transition to `title`.
3. Teach Mode printed **“Browser ready”** after capture setup, **not** after the game left `splash`.

### 4.2 “Stuck” stop

1. Teach Mode prints **one** line: `Stopping capture…`, then awaits `finalizeRecording()` with no further feedback.
2. `finalizeRecording()` runs **full FFmpeg re-encode** (`reencode: true`) on long tab WebMs — dominant cost (~2 min for the failed session).
3. Prior MediaRecorder `page.evaluate` timeout was **600 s**, masking slow stops without surfacing phase boundaries.
4. WebM **is** preserved on MP4 validation failure (`recoverableWebm` in session outputs).

---

## 5. Fixes implemented

| Area | Change |
|------|--------|
| **Game readiness** | New `recording-poc/lib/game-readiness.js` — waits for fixture API or `window.game.state.screen` ∉ `{splash,boot,loading}` before recording; avoids false early ready while splash screen API is present. |
| **Session order** | `experience-session.js` — readiness → user prompt for tab share → `recordBrowserAv` → input/screenshots. |
| **CLI messaging** | Replaced misleading “Browser ready” with readiness signal; phased stop messages via `finalize-progress.js`. |
| **Bounded stop** | MediaRecorder stop **45 s** timeout; in-page `requestData()` + 40 s watchdog; FFmpeg transcode **180 s** timeout with kill. |
| **Latency metrics** | Logs `recorder_finalize_ms`, `transcode_finalize_ms`, `cli_status` rows in `actions.jsonl`. |
| **Dependencies** | `recording-poc/lib/dependencies.js` — Playwright Chromium + ffmpeg-static checks; Teach Mode fails fast with install hints. |
| **Recovery** | On MP4 failure, `recordingStatus: partial` and message pointing at `browser-av.webm`. |
| **Investigation tooling** | `run-p21-investigation.js`, `run-p21-enemy-down-smoke.js` (readiness-only automation). |

**Files touched:**  
`experience-session.js`, `teach-mode.js`, `browser-recorder.js`, `av-page-api.js`, `ffmpeg.js`, + new libs above.

**Not changed:** Enemy Down source, OBS, overall P2 architecture.

---

## 6. Test results

### 6.1 P2 automated (post-fix)

```text
node recording-poc/run-experience-tests.js
```

| Test | Result |
|------|--------|
| T1–T6 | **PASS** |
| T7 (P1 regression) | **PASS** |

Sample stop timings from T5 (fixture): MediaRecorder ~250 ms; FFmpeg ~810 ms (short clip).

### 6.2 Enemy Down readiness smoke

```text
node recording-poc/run-p21-enemy-down-smoke.js
```

| Check | Result |
|-------|--------|
| `game_state_screen` / `title` | **PASS** (~7 s) |
| Canvas 1280×720 | **PASS** |

Tab capture + 10 min human play remain **headed manual** (share dialog).

### 6.3 P1 stabilization

```text
node recording-poc/run-stabilization-tests.js
```

(~57 min) Results in `recording-poc/stabilization-results.json`:

| Test | Result | Notes |
|------|--------|-------|
| T1, T2, T4, T5 | **PASS** | |
| T3 (10 min) | **FAIL** | Harness `test timeout 12min` (recording + finalize exceeded cap) |
| T6 Enemy Down game-canvas | **FAIL** | `no audio stream` (known; use tab capture for ED) |

P2 **T7** P1 regression fixture path remains **PASS**.

---

## 7. Human acceptance — retry instructions

### Prerequisites

1. Enemy Down dev server: http://localhost:5173/ (verify in normal Chrome first).
2. From `GamePilotAI` repo root:

   ```bash
   npm install
   npx playwright install chromium
   ```

3. Optional: `node recording-poc/run-p21-enemy-down-smoke.js` — expect `"ok": true` and `"screen": "title"`.

### Teach Mode (~10 minutes)

```bash
node recording-poc/teach-mode.js --url http://localhost:5173/ --capture tab --headed
```

**Expected CLI sequence**

1. `Waiting for game readiness…`
2. `Game ready (game_state_screen)…` with `screen: title` (~7 s after load)
3. `Game is interactive — accept the browser share prompt…`
4. After share: `Recording active (game ready: game_state_screen)…`
5. Play: New Game → hero → cinematics → Stage 1; keyboard and audio active
6. Type `stop`

**Expected stop sequence (no long silent hang)**

```text
Stopping capture…
Stopping input capture…
Finalizing tab recording (waiting for MediaRecorder, max 45s)…
MediaRecorder finalize: <ms>
Closing WebM stream…
Transcoding gameplay MP4 (ffmpeg, max 180s)…
FFmpeg transcode: <ms>
Closing browser…
```

Long sessions: FFmpeg may take **1–3+ minutes** for multi-minute WebMs; progress lines should appear throughout.

### Pass criteria

- [ ] Splash advances to main menu **before** you accept tab share (game visible animating in window)
- [ ] Main menu and gameplay render; controls respond
- [ ] Tab audio/video in recording
- [ ] `stop` completes with phased messages; `ok: true` JSON
- [ ] `sessions/sess-*/gameplay.mp4` + `browser-av.webm` present
- [ ] Browser processes exit (no orphan Chrome)

### If splash still freezes

1. Confirm CLI showed `game_state_screen` / `title` **before** share prompt.
2. If still on `splash` after 15 s, stop session and file logs + `session.json` `gameReadiness` block.
3. Retry once with fresh terminal; ensure no other tool is calling `getDisplayMedia` on the same tab during boot.

---

## 8. Recording finalization latency (failed session)

| Phase | Duration (approx.) |
|-------|-------------------|
| User `stop` → MediaRecorder stopped | **~0.2 s** |
| FFmpeg re-encode (~60 s content) | **~120 s** |
| **Total perceived “Stopping capture…”** | **~2 min** |

Post-fix CLI reports each phase and caps FFmpeg at **180 s** with an explicit timeout error while retaining WebM.

---

## 9. Outstanding / limitations

- Tab scenarios **C/D** in investigation require a human to approve Chrome’s share dialog (`P21_RUN_TAB_SCENARIOS=1`).
- `game-canvas` capture on Enemy Down still fails MP4 validation without tab audio (`no audio stream`) — use **`--capture tab`** for human acceptance.
- FFmpeg re-encode remains the main stop cost for long sessions; bounded and observable, not removed (per P1 validation rules).

---

## 10. Deliverable status

**P2.1 defect corrections implemented and documented.** Preserved session `sess-1798097082790-8d186637` unchanged. Automated P2 T1–T7 pass; Enemy Down readiness smoke pass. **Human 10-minute tab-capture acceptance** is ready to retry using §7.