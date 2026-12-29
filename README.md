# GamePilot AI

Browser game **recording** and **human experience capture** for the GamePilot AI platform. Targets **web games only** (Chromium via Playwright)—no native game hooks or OBS in current phases.

**Status (2026-12-24):**

| Phase | Status |
|-------|--------|
| **P1** | Recording validated (automation + MP4 pipeline) |
| **P2** | Experience capture implemented (Teach Mode, session packages) |
| **P2.4** | DOM keyboard/mouse automated pass; keyboard human sign-off optional for gamepad titles |
| **P2.5** | **Gamepad API capture**; automated pass; **physical acceptance pass** (`sess-1798113272774-05d1b084`) |
| **P3+** | Not started |

Deeper planning: [GAMEPILOT-ROADMAP.md](GAMEPILOT-ROADMAP.md). Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Testing: [docs/TESTING.md](docs/TESTING.md). Historical reports: [docs/archive/](docs/archive/).

---

## Prerequisites

- **Node.js** 20+ (validated on v26.x)
- **Windows** for some process metrics (recording works on other OSes)
- `npm install` runs `playwright install chromium`

---

## Setup

```powershell
cd D:\Silvergate-AI\GamePilotAI
npm install
```

---

## Quick start — local fixture

```powershell
npm run fixture
# http://127.0.0.1:8765/
```

### P1 automated recording (30 s)

```powershell
node recording-poc/run-poc.js --w 1280 --h 720 --fps 30 --duration 30 --out recordings\my-run
```

| Flag | Default | Description |
|------|---------|-------------|
| `--w` / `--h` | 1280×720 | Viewport |
| `--fps` | 30 | Capture frame rate |
| `--duration` | 30 | Automation + recording (seconds) |
| `--headed` | headless | Show browser |
| `--port` | 8765 | Static server port |
| `--out` | `recordings/run-<ts>` | Output directory |
| `--url` | (fixture) | External game URL |
| `--capture` | `fixture` | `fixture`, `game-canvas`, or `tab` |

### External game (no source changes)

```powershell
$env:GAMEPILOT_SERVE_ROOT="D:\Silvergate-AI\EnemyDown\www"
$env:GAMEPILOT_FIXTURE_PORT="8770"
npm run fixture
node recording-poc/run-poc.js --url http://127.0.0.1:8770/ --capture game-canvas --duration 25 --out recordings\enemy-down
```

For **original game audio** on titles like Enemy Down, use **Teach Mode** with `--capture tab` (headed). See below.

---

## Teach Mode (P2 human capture)

```powershell
npm run teach -- --url http://127.0.0.1:8765/?fps=30
```

**Enemy Down (headed, tab audio, decoupled startup):**

```powershell
node recording-poc/teach-mode.js --url http://localhost:5173/ --capture tab --headed
```

1. Browser opens — navigate menus (no recording yet).  
2. Type **`start`** when ready → accept **tab share** (audio on).  
3. Commands: **`pause`** | **`resume`** | **`mark <label>`** | **`stop`**.  
4. **`stop`** before **`start`** cancels without a gameplay MP4.

**Outputs:** `sessions/<session-id>/` — `gameplay.mp4`, `actions.jsonl`, `observations.jsonl`, `markers.jsonl`, `screenshots/`, `session.json`, `session-summary.md`.

```powershell
node recording-poc/analyze-session-package.js sessions/<session-id>
```

---

## Automated test suites

```powershell
npm run validate           # P1 legacy matrix
npm run stabilize          # P1.1 T1–T6
npm run experience-test    # P2 T1–T7
npm run input-capture-test # P2.4 decoupled input
npm run gamepad-capture-test # P2.5 Gamepad API poll + regressions
```

Human acceptance (Enemy Down): [docs/TESTING.md](docs/TESTING.md) — **gamepad 60–90 s** run required for P2.5 sign-off (prior sessions used a controller; keyboard-only criteria do not apply).

---

## Output layouts

**P1 run (`recordings/<run>/`):** `browser-av.webm`, `browser-av.mp4`, `actions.jsonl`, `manifest.json`, screenshots.

**P2 session (`sessions/<id>/`):** as above plus observation/markers logs and extracted PNGs.

---

## Architecture (short)

Playwright loads the game → in-browser **MediaRecorder** (fixture canvas, hooked canvas, or **tab** capture) → WebM chunks to Node → **FFmpeg** validated MP4. P2 adds passive **DOM input** logging and post-record observation frame extract. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Known limitations

- **Browser-only;** cross-origin iframes not instrumented for input  
- **Tab capture** needs headed browser and user share approval  
- **Headless tab audio** not supported  
- **Gamepad** only if it emits DOM keyboard/mouse events  
- **No OBS** in P1–P2  
- **P3 replay / training** not implemented  
- **Gamepad** inputs captured via **Gamepad API** (~60 Hz poll, change-based logging) into `actions.jsonl`
- **P2.5** physical controller acceptance **passed** — `sess-1798113272774-05d1b084` (see TESTING.md); long tab recordings may need **offline MP4 recovery** if finalize hits the 180 s FFmpeg cap
- **Intermittent startup freeze** before `start` remains an **unresolved** Enemy Down issue (P2.3)

---

## Repository layout

```
GamePilotAI/
  README.md
  GAMEPILOT-ROADMAP.md
  docs/
    ARCHITECTURE.md
    TESTING.md
    archive/          # phase reports (P1, P2)
  game-fixture/
  recording-poc/
  recordings/         # P1 outputs
  sessions/           # P2 outputs (gitignored)
```

---

## License / attribution

Private POC (`package.json`: `gamepilot-recording-poc`). Enemy Down and other games remain separate projects; capture does not modify their source.