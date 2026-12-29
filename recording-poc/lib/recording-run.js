/**
 * Shared recording session lifecycle (start → automate → stop → MP4 → cleanup).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ActionLog } from './action-log.js';
import {
  launchBrowserSession,
  runAutomationScript,
  runExternalGameAutomation,
  captureGameplayScreenshot,
  closeBrowserSafe,
} from './browser-session.js';
import { recordBrowserAv } from './browser-recorder.js';
import { sampleProcessMetricsByName } from './metrics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function startStaticServer(port, serveRoot = null) {
  const env = { ...process.env, GAMEPILOT_FIXTURE_PORT: String(port) };
  if (serveRoot) env.GAMEPILOT_SERVE_ROOT = serveRoot;
  return spawn(process.execPath, [path.join(__dirname, 'static-server.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export async function waitForServer(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.ok) return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error(`HTTP server did not start on port ${port}`);
}

/**
 * @param {object} opts
 * @param {string} opts.outDir
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {number} opts.fps
 * @param {number} opts.durationSec
 * @param {string} opts.gameUrl
 * @param {boolean} [opts.requireFixture]
 * @param {'fixture'|'tab'|'game-canvas'} [opts.captureMode]
 * @param {boolean} [opts.headless]
 * @param {number} [opts.port]
 * @param {string} [opts.serveRoot]
 * @param {(page: import('playwright').Page, log: ActionLog, ms: number) => Promise<void>} [opts.automationFn]
 * @param {boolean} [opts.screenshots]
 */
export async function executeRecordingRun(opts) {
  const {
    outDir,
    width,
    height,
    fps,
    durationSec,
    gameUrl,
    requireFixture = false,
    captureMode = 'fixture',
    headless = true,
    port = 8765,
    serveRoot = null,
    automationFn = null,
    screenshots = true,
  } = opts;

  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {
    opts: { ...opts, automationFn: undefined },
    startedAt: new Date().toISOString(),
    outputs: {},
    errors: [],
  };
  const log = new ActionLog(path.join(outDir, 'actions.jsonl'));
  log.log('run_config', manifest.opts);

  const server = startStaticServer(port, serveRoot);
  let browser;
  let context;

  const metricsSamples = Math.min(60, Math.max(5, Math.ceil(durationSec / 10)));
  const metricsPromise = sampleProcessMetricsByName('chrome', 1000, metricsSamples);

  try {
    await waitForServer(port);

    const session = await launchBrowserSession({
      width,
      height,
      gameUrl,
      outDir,
      recordPlaywrightVideo: false,
      headless,
      requireFixture,
      injectTabCapture: captureMode === 'tab' || captureMode === 'game-canvas',
    });
    browser = session.browser;
    context = session.context;
    const { page } = session;

    log.log('browser_launched', { headless, captureMode });

    if (captureMode === 'game-canvas') {
      await page.waitForTimeout(2500);
      await page.mouse.click(Math.round(width / 2), Math.round(height * 0.62));
      log.log('warmup_click', { x: width / 2, y: height * 0.62 });
      await page.waitForTimeout(1200);
    }

    const recorder = await recordBrowserAv(page, log, {
      fps,
      outDir,
      baseName: 'browser-av',
      mode: captureMode,
    });

    await page.waitForTimeout(500);
    if (screenshots) {
      await captureGameplayScreenshot(page, path.join(outDir, 'screenshot-mid-setup.png'));
    }

    const automation = automationFn
      ?? (requireFixture
        ? (p, l, ms) => runAutomationScript(p, l, ms)
        : (p, l, ms) => runExternalGameAutomation(p, l, ms, { width, height }));

    await automation(page, log, durationSec * 1000);

    if (screenshots) {
      await captureGameplayScreenshot(page, path.join(outDir, 'screenshot-after-automation.png'));
    }

    const avStopped = await recorder.stop();
    log.log('browser_webm_written', { path: avStopped.webmPath, bytes: avStopped.sizeBytes });

    const browserAv = await avStopped.finalizeMp4();
    manifest.outputs.browserAv = browserAv;

    if (!browserAv.valid) {
      manifest.errors.push(browserAv.mp4Error || 'mp4 validation failed');
    }

    log.log('run_complete', { valid: browserAv.valid, mp4: browserAv.mp4Path });

    manifest.metrics = await metricsPromise;
    manifest.actionLog = log.summary();
    manifest.completedAt = new Date().toISOString();
    manifest.ok = manifest.errors.length === 0 && browserAv.valid;
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

    return { ok: manifest.ok, outDir, manifest };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    manifest.errors.push(msg);
    manifest.metrics = await metricsPromise.catch(() => null);
    manifest.completedAt = new Date().toISOString();
    manifest.ok = false;
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    return { ok: false, outDir, manifest, error: msg };
  } finally {
    if (browser && context) await closeBrowserSafe(browser, context);
    server.kill();
  }
}