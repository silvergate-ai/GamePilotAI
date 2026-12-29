# GamePilot AI — Roadmap

**Last updated:** 2026-12-24  
**Workspace:** `D:\Silvergate-AI\GamePilotAI`  
**Scope:** Browser-based games only (Chromium via Playwright). No native-game or OBS integration in current phases.

---

## Program status (summary)

| Phase | Focus | Status |
|-------|--------|--------|
| **P1** | Automated recording POC (fixture + external games) | **Complete — validated** |
| **P1.1** | Stabilization (chunk stream, MP4 validation, capture modes) | **Complete** |
| **P2** | Human experience capture (Teach Mode, session packages) | **Implemented** |
| **P2.1** | Splash / readiness + finalize UX | **Complete** |
| **P2.2** | Gameplay flicker (`recording_extract` observations) | **Complete** |
| **P2.3** | Decoupled startup (`start` before tab capture) | **Complete** |
| **P2.4** | DOM keyboard/mouse (multi-frame, decoupled) | **Automated pass** |
| **P2.5** | Gamepad API experience capture | **Physical human pass** (`sess-1798113272774-05d1b084`) |
| **P3** | Input replay / imitation learning substrate | **Not started** |
| **P4+** | Training, autonomous play, production pipeline | **Not started** |

---

## P1 — Recording (validated)

**Goal:** Record synchronized browser gameplay video and audio with automation, without modifying third-party game source.

**Delivered:**

- In-browser `MediaRecorder` → WebM chunk stream → FFmpeg H.264/AAC MP4
- Capture modes: `fixture`, `game-canvas`, `tab`
- `npm run poc`, `npm run validate`, `npm run stabilize`
- Outputs under `recordings/<run-id>/`

**Acceptance:** Stabilization suite T1–T6 and validation matrix documented in [docs/TESTING.md](docs/TESTING.md). Historical detail: [docs/archive/p1/](docs/archive/p1/).

---

## P2 — Experience capture (implemented)

**Goal:** Human testers play while GamePilot records A/V, inputs, and sparse visual observations into reusable **session packages** under `sessions/<session-id>/`.

**Delivered:**

- **Teach Mode** CLI (`npm run teach`)
- Session artifacts: `gameplay.mp4`, `actions.jsonl`, `observations.jsonl`, `markers.jsonl`, `screenshots/`, `session.json`
- Human input: keyboard/mouse/wheel, `sessionMs` timeline, `activeKeys`, hold duration
- **Decoupled startup** (default for external games): browser opens → navigate → type **`start`** → tab share → record
- **Observation policy:** `recording_extract` (FFmpeg frames from MP4 after stop; no live `page.screenshot` during play)

**Acceptance:**

| Milestone | Automated | Human |
|-----------|-----------|-------|
| P2 core (T1–T7) | **Pass** | Enemy Down long-session optional |
| P2.2 flicker | Regression pass | Sign-off recommended after one headed run |
| P2.3 decoupled | Startup smoke pass | Validated in decoupled human session (A/V) |
| P2.4 keyboard | `input-capture-test` 3/3 | **Pass** (keyboard human optional for gamepad play) |
| P2.5 gamepad | `gamepad-capture-test` | **Pass** (virtual pad); **human pass** — `sess-1798113272774-05d1b084` |
| P2 human A/V (Enemy Down) | `validateRecordingOutput` on session MP4 | **Pass** — `sess-1798111591063-8794dd76` (pre-P2.5 `actions.jsonl`) |

**Historical reports:** [docs/archive/p2/](docs/archive/p2/).

---

## P3 — Replay and learning (not started)

**Planned direction** (from P2 reports; not implemented):

- Replay driver reading `actions.jsonl` timed by `sessionMs` / `elapsedMs` (keyboard/mouse via Playwright; gamepad via in-page `getGamepads()` injection — see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md))
- Normalize decoupled sessions: `t = 0` at `recording_start`, not wall `session_start`
- Optional screenshot diff against `observations.jsonl`
- Video-centric workflows acceptable before dense input replay is proven

**Prerequisites before P3 coding:**

- P2.5 **physical human gamepad** acceptance **complete** — `sess-1798113272774-05d1b084` ([docs/TESTING.md](docs/TESTING.md))
- **Gamepad-dense** Enemy Down package: `sess-1798113272774-05d1b084` (`gameplay.mp4` recovered from `browser-av.webm`)
- Fix **MP4 finalize timeout** for long tab recordings (see § Known issue below) before relying on stop-time MP4 without manual recovery

### Known issue — tab WebM → MP4 finalize timeout (2026-12-24)

Session `sess-1798113272774-05d1b084`: in-page recording **146.2 s** (`inPageDurationMs` 146204). Stop-time transcode used `reencode: true` with **`MP4_TRANSCODE_TIMEOUT_MS = 180_000`** (`recording-poc/lib/browser-recorder.js`). FFmpeg wall time **~201 s** at stop (timer fired at **180 s**, then partial `browser-av.transcoding.mp4`; logged error **EBUSY** on temp unlink). Offline recovery with **`timeoutMs: 600_000`** via `transcodeToMp4Atomic` succeeded in **~538 s**; output validated (H.264/AAC, **146.11 s**, mean audio **−23.6 dB**).

**Evidence:** preserved WebM decodes with `[matroska,webm] Invalid track number 963` and **~146k** decoded video frames for **146 s** (~**1000 effective fps** in probes), inflating libx264 work beyond realtime. **Recommendation (not implemented):** scale transcode timeout with source duration (e.g. `max(180_000, durationSec * 4000)`) and on timeout **await FFmpeg exit** before deleting `.transcoding.mp4` on Windows so the root timeout error is not masked by **EBUSY**.

---

## P4 and beyond (not started)

Out of scope for current repo; no committed design in tree. Expectations from project direction:

- Behavioral cloning / policy training (not in P1–P2)
- Cloud or multi-user capture
- Non-browser platforms

---

## Technical decisions (retained)

| Decision | Rationale |
|----------|-----------|
| **Browser-only capture** | Aligns with web games; avoids kernel drivers and game patches |
| **MediaRecorder primary** | Low latency; game audio via tab capture or Web Audio tap |
| **No Enemy Down source edits** | Third-party games must be capturable via injection only |
| **Tab capture for original SFX** | `game-canvas` mode is often video-only; Enemy Down uses headed `tab` |
| **Decoupled `start`** | Avoids `getDisplayMedia` during splash/menus (P2.1/P2.3) |
| **Passive input API at launch** | All frames get `GamePilotInput` before navigation (P2.4) |
| **Observations from MP4** | Eliminates WebGL flicker from Playwright screenshots (P2.2) |
| **No OBS in P1–P2** | Reduces ops complexity; revisit only if tab capture blocked |

---

## Known unresolved / limitations

- Prior Enemy Down human runs used a **physical controller** — sparse keyboard rows were **misinterpreted** as a capture defect; P2.5 adds Gamepad API logging
- **Intermittent startup / splash freeze** before `start` — **unresolved** (decoupled mitigates; not confirmed fixed)
- **Headless tab audio** deferred (same as P1)
- **Cross-origin iframes** — input not instrumented
- **Gamepad** — captured via **Gamepad API** poll in-page (~60 Hz); requires browser-visible pads; no OS hooks
- **Sub-frame navigation during tab record** — input can re-arm; MediaRecorder may not survive full reload
- **IL / keyboard-only replay** of Enemy Down Stage 1 — not validated until post-P2.4 session
- **Git hosting / CI** — project may be local-only; not a product blocker for POC

---

## References

- [README.md](README.md) — install and run
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system design
- [docs/TESTING.md](docs/TESTING.md) — automated and human tests
- [docs/archive/](docs/archive/) — full phase reports