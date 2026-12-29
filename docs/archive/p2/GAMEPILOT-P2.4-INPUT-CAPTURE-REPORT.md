# GamePilot P2.4 — Input Capture Reliability

**Date:** 2026-12-24  
**Workspace:** `D:\Silvergate-AI\GamePilotAI`  
**Reference sessions:**
- **Failure:** `sessions/sess-1798105996540-be4867f7` (decoupled Teach Mode, sparse inputs)
- **Baseline:** `sessions/sess-1798101961680-029020be` (immediate Teach Mode, dense inputs)

---

## 1. Executive summary

| Item | Result |
|------|--------|
| **Problem** | Valid ~171 s Enemy Down recording; only **50** `human_input` rows (**1** keyboard down) over ~164 s of apparent play |
| **Root cause** | P2.3 **decoupled startup deferred `GamePilotInput` injection until `start`**, installing APIs on the **main frame only** after long pre-record navigation. Gameplay DOM (often a **child frame** or post-navigation document) did not run `startCapture()` / listeners. |
| **Fix** | Install passive input API at **browser launch** (all frames via `addInitScript`); on `start`, arm capture on **every frame**; **window + document** listeners; **re-arm after navigation**; **flush held keys** on stop. |
| **Automated tests** | P2 **T1, T4, T5, T7 PASS**; P2.4 **`input-capture-test` 3/3 PASS** |
| **Human acceptance** | **PENDING** — 60–90 s Enemy Down test (§7); do not sign off physical input until run |

---

## 2. Evidence-backed root cause

### 2.1 Session comparison

| Metric | `sess-1798105996540-be4867f7` (bad) | `sess-1798101961680-029020be` (good) |
|--------|-------------------------------------|--------------------------------------|
| `startupMode` | **`decoupled`** | **immediate** (`gameReadiness` present) |
| Wall pre-record navigation | **~55 s** before `recording_start` | Auto-start ~7 s |
| Media duration | **171.27 s** | 59.58 s |
| `human_input` count | **50** | **494** |
| `keyboard.down` | **1** (`AltLeft` at stop) | **286** |
| Longest gap in `sessionMs` | **164.49 s** (no rows) | **8.91 s** |
| Mouse-only during gap | Yes (no keyboard) | Continuous keyboard + mouse |

Validator output (bad session):

```text
node recording-poc/analyze-session-package.js sessions/sess-1798105996540-be4867f7
→ humanEvents: 50, keyDown: 1, max gap ~164 s after sessionMs ~100
```

### 2.2 Timeline (bad session)

| `sessionMs` | Activity |
|------------:|----------|
| 4–100 | Sparse `mouse.move` (share prompt / focus settle) |
| **100 – 164,591** | **No `human_input` rows** (video shows full Stage 1 play) |
| 164,591 – 169,000 | Mouse burst; single `AltLeft` down (likely **terminal focus** for `stop`) |
| 171,270 | MP4 end |

Input capture **was alive briefly** then **did not log gameplay keys** for the core interval, while tab **MediaRecorder** continued. That pattern matches listeners attached to the **wrong document/frame**, not a global bridge failure.

### 2.3 Mechanism (P2.3 regression)

Before P2.4:

1. Decoupled Teach Mode set `injectHumanInput: false` at launch (to avoid coupling with tab capture).
2. On `start`, `installCaptureApis()` called `context.addInitScript()` **and** `page.addScriptTag()` on the **main frame only**.
3. `addInitScript` registered after load **does not re-run** on already-loaded frames.
4. Tester navigated **~55 s** (menus → cinematics → Stage 1) **before** `start`, possibly in a **child frame** or after route changes.

Immediate mode (good session) used `injectHumanInput: true` at launch → Playwright injected `GamePilotInput` into **each frame as it loaded** → dense keyboard capture.

### 2.4 Automated test gap

P2 tests **T1–T6** use `page.keyboard` / fixture automation on the **main frame** with **immediate** recording. They **do not** reproduce decoupled, post-navigation, multi-frame human play. P2.4 adds targeted tests (`npm run input-capture-test`).

---

## 3. Changes made

| File | Change |
|------|--------|
| `lib/experience-session.js` | `injectHumanInput: true` at launch (passive only); `framenavigated` → re-arm input; cleanup on stop |
| `lib/browser-session.js` | `installCaptureApis` → **A/V only**; new `ensureHumanInputInAllFrames()` |
| `lib/human-input-page-api.js` | Listeners on **window + document**; `focus.blur` / `visibility.change`; in-page `holdMs`; **stop flush** for held keys (`source: lifecycle_stop`) |
| `lib/human-input-capture.js` | Bridge de-dup; **`startCapture` on all frames**; `frameattached` hook; `rearmHumanInputAfterNavigation()` |
| `run-p24-input-capture-tests.js` | Decoupled keyboard, navigation re-arm, stop-flush tests |
| `package.json` | `input-capture-test` script |

**Preserved:** decoupled browser startup (no `getDisplayMedia` until `start`), P2.2 `recording_extract` observations, manual `start`, tab audio path, finalize/stop bounds, no Enemy Down source changes, no live Playwright screenshots during play.

---

## 4. Automated test results

### 4.1 P2.4 targeted (`npm run input-capture-test`)

| Test | Result | Evidence |
|------|--------|----------|
| **P24_decoupled_fixture_keyboard** | **PASS** | `sessions/p24-decoupled-keyboard/` — 14 downs / 14 ups, `startupMode: decoupled` |
| **P24_navigation_rearm** | **PASS** | `sessions/p24-nav-rearm/` — `KeyA/B/C` after reload; `human_input_capture_rearm` logged |
| **P24_stop_flush** | **PASS** | `sessions/p24-stop-flush/` — `keyboard.up` with `lifecycle: stop_flush` for held `KeyW` |

Output: `recording-poc/p24-input-capture-results.json`

### 4.2 P2 regression (bounded)

| Test | Result |
|------|--------|
| **T1** keyboard hold/release | **PASS** |
| **T4** alignment | **PASS** |
| **T5** pause/resume | **PASS** |
| **T7** P1 regression | **PASS** |

---

## 5. Remaining limitations

1. **Physical human keyboard** is not exercised in CI; headed Enemy Down acceptance is required (§7).
2. **Cross-origin iframes** cannot be instrumented (browser security); same-origin child frames are supported.
3. **Gamepad / on-screen keyboard** are not captured unless they synthesize DOM keyboard/mouse events.
4. **Auto-repeat** `keyboard.down` events are logged with `repeat: true`; only the first down per key updates the hold clock.
5. **Playwright `page.keyboard`** remains the automation path; it is not identical to OS keyboard focus edge cases (e.g. typing in the Teach Mode terminal while recording).
6. Navigation **during** tab recording may still invalidate **MediaRecorder**; input re-arm does not recover video (fixture reload test may show `sessionOk: false` while input pass).
7. **Sub-frame A/V vs input** alignment assumes frames share the same recording clock anchor.

---

## 6. P3 readiness assessment

| Capability | Status |
|------------|--------|
| Ordered `sessionMs` timeline | **Ready** (after fix + human validation) |
| Multi-key / `holdMs` / `activeKeys` | **Ready** (code + T1/P24) |
| Stop normalization (`stop_flush`) | **Ready** (P24) |
| Decoupled Enemy Down sessions | **Conditionally ready** — pending §7 human test |
| IL / keyboard-only replay of Stage 1 | **Not ready** until acceptance session shows **hundreds** of gameplay key events |

**Recommendation:** Run §7 once; target **≥80 `keyboard.down`** in ~90 s of combat/movement and **no multi-minute `human_input` gaps** during active play.

---

## 7. Human acceptance test (60–90 s Enemy Down)

**Do not mark physical human input validation PASS until this is completed.**

### Prerequisites

```powershell
cd D:\Silvergate-AI\GamePilotAI
npx playwright install chromium
# Enemy Down dev server at http://localhost:5173/
```

### Steps

1. Teach Mode (decoupled default):

```powershell
node recording-poc/teach-mode.js --url http://localhost:5173/ --capture tab --headed
```

2. Navigate **New Game → hero → cinematics → Stage 1** (no share dialog yet).
3. Type **`start`** when Stage 1 is responsive; accept **tab share** (audio on).
4. Play **60–90 seconds** of normal combat: move, jump, shoot, take damage, collect a pickup.
5. Type **`stop`** in the Teach Mode terminal.

### Pass criteria

| # | Check |
|---|--------|
| 1 | `session.json` → `startupMode: "decoupled"`, `recordingStatus: completed` |
| 2 | `gameplay.mp4` plays with **game audio**, duration ≈ play time |
| 3 | `actions.jsonl` → **`keyboard.down` ≥ 80** during `sessionMs` 0 … media end |
| 4 | No **>15 s gap** without `human_input` between first and last gameplay key |
| 5 | At least one row with `activeKeys.length ≥ 2` (e.g. move + shoot) |
| 6 | On stop, held gameplay keys appear as `keyboard.up` with `lifecycle: stop_flush` **or** matching ups with `holdMs` |
| 7 | No visible flicker / freeze regressions (P2.2 / P2.3) |

### Validate

```powershell
node recording-poc/analyze-session-package.js sessions/<your-session-id>
```

Inspect `actions.jsonl` for `recording_start`, `human_input_capture_rearm` (only if the page navigated after `start`), and dense `keyboard.down` / `keyboard.up` rows with `sessionMs` aligned to video.

---

## 8. Deliverable status

**P2.4 input capture corrections implemented** with evidence-backed root cause, bounded automated validation, and human acceptance instructions. **Awaiting approval and §7 human test** before closing input reliability for P3 IL replay.

*Stop condition met: report generated; no git commits; no GitHub push.*