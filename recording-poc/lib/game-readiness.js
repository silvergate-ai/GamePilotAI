/**
 * Generic browser-game readiness probes (no game source changes).
 */

async function readinessProbe({ requireFixture, timeoutMs, pollMs }) {
  const deadline = Date.now() + timeoutMs;

  function fixtureReady() {
    return window.GamePilotFixture != null;
  }

  function canvasInfo() {
    const root = document.querySelector('#game-root') || document.body;
    const canvases = Array.from(root.querySelectorAll('canvas'));
    const canvas = canvases.sort((a, b) => b.width * b.height - a.width * a.height)[0] || null;
    if (!canvas || canvas.width < 32 || canvas.height < 32) {
      return { canvas: null, phaserScene: null, pixelDelta: 0 };
    }
    let phaserScene = null;
    try {
      const scenes = canvas.__PhaserGame__?.scene?.getScenes?.(true);
      if (scenes?.length) phaserScene = scenes.map((s) => s.scene?.key).filter(Boolean);
    } catch (_) { /* ignore */ }
    return { canvas: { width: canvas.width, height: canvas.height }, phaserScene, pixelDelta: 0, canvasEl: canvas };
  }

  async function samplePixelDelta(canvas) {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return 0;
    const w = Math.min(32, canvas.width);
    const h = Math.min(32, canvas.height);
    const buf1 = new Uint8Array(w * h * 4);
    const buf2 = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf1);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise((r) => setTimeout(r, 120));
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf2);
    let delta = 0;
    for (let i = 0; i < buf1.length; i++) if (buf1[i] !== buf2[i]) delta++;
    return delta;
  }

  function runtimeScreenSignal() {
    const screen = window.game?.state?.screen;
    if (typeof screen === 'string' && screen.length > 0) {
      if (screen === 'splash' || screen === 'boot' || screen === 'loading') {
        return { ready: false, screen };
      }
      return { ready: true, signal: 'game_state_screen', screen };
    }
    return null;
  }

  function menuHeuristic() {
    const text = (document.body?.innerText || '').toUpperCase();
    if (text.includes('NEW GAME') || text.includes('SELECT STAGE') || text.includes('BOSS RUSH')) {
      return 'dom_menu_text';
    }
    return null;
  }

  if (requireFixture) {
    while (Date.now() < deadline) {
      if (fixtureReady()) return { ready: true, signal: 'GamePilotFixture', waitedMs: timeoutMs - (deadline - Date.now()) };
      await new Promise((r) => setTimeout(r, pollMs));
    }
    return { ready: false, signal: 'fixture_timeout', waitedMs: timeoutMs };
  }

  let lastInfo = null;
  let stableFrames = 0;
  while (Date.now() < deadline) {
    const info = canvasInfo();
    lastInfo = info;
    const runtime = runtimeScreenSignal();
    if (runtime?.ready) {
      return {
        ready: true,
        signal: runtime.signal,
        screen: runtime.screen,
        canvas: info.canvas,
        phaserScene: info.phaserScene,
        waitedMs: timeoutMs - (deadline - Date.now()),
      };
    }
    if (runtime && runtime.ready === false && runtime.screen) {
      await new Promise((r) => setTimeout(r, pollMs));
      continue;
    }

    const menu = menuHeuristic();
    if (menu) {
      return { ready: true, signal: menu, canvas: info.canvas, phaserScene: info.phaserScene, waitedMs: timeoutMs - (deadline - Date.now()) };
    }
    if (info.canvasEl) {
      const delta = await samplePixelDelta(info.canvasEl);
      info.pixelDelta = delta;
      if (delta > 48) stableFrames = 0;
      else if (info.canvas) stableFrames++;
      const scenes = info.phaserScene || [];
      const pastBoot = scenes.some((k) => /menu|title|hub|main/i.test(String(k)));
      if (pastBoot && info.canvas) {
        return { ready: true, signal: 'phaser_scene', canvas: info.canvas, phaserScene: scenes, waitedMs: timeoutMs - (deadline - Date.now()) };
      }
      if (info.canvas.width >= 640 && info.canvas.height >= 360 && stableFrames >= 8 && delta < 24) {
        return { ready: true, signal: 'canvas_stable', canvas: info.canvas, phaserScene: scenes, pixelDelta: delta, waitedMs: timeoutMs - (deadline - Date.now()) };
      }
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return { ready: false, signal: 'external_timeout', canvas: lastInfo?.canvas ?? null, phaserScene: lastInfo?.phaserScene ?? null, waitedMs: timeoutMs };
}

/**
 * @param {import('playwright').Page} page
 * @param {{ requireFixture?: boolean; timeoutMs?: number; pollMs?: number; onProgress?: (msg: string) => void }} [opts]
 */
export async function waitForGameReady(page, opts = {}) {
  const {
    requireFixture = false,
    timeoutMs = 90_000,
    pollMs = 400,
    onProgress = null,
  } = opts;

  if (onProgress) onProgress(`Waiting for game readiness (timeout ${Math.round(timeoutMs / 1000)}s)…`);

  const result = await page.evaluate(readinessProbe, { requireFixture, timeoutMs, pollMs });
  if (!result.ready && onProgress) {
    onProgress(`Game readiness not confirmed (${result.signal}). Continuing with caution.`);
  } else if (onProgress && result.ready) {
    onProgress(`Game ready (${result.signal}) after ~${Math.round(result.waitedMs || 0)}ms poll window.`);
  }
  return result;
}