/**
 * P1.1 bounded stabilization tests T1–T6.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActionLog } from './lib/action-log.js';
import {
  launchBrowserSession,
  runAutomationScript,
  runExternalGameAutomation,
  closeBrowserSafe,
} from './lib/browser-session.js';
import { recordBrowserAv } from './lib/browser-recorder.js';
import { executeRecordingRun, startStaticServer, waitForServer } from './lib/recording-run.js';
import { probeMedia } from './lib/ffmpeg.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ENEMY_DOWN_WWW = path.resolve(REPO_ROOT, '..', 'EnemyDown', 'www');
const RESULTS_PATH = path.join(REPO_ROOT, 'recording-poc', 'stabilization-results.json');

function summarizeManifest(manifest, outDir) {
  const av = manifest?.outputs?.browserAv;
  return {
    outDir,
    ok: !!manifest?.ok,
    errors: manifest?.errors ?? [],
    mp4: av?.mp4Path ?? null,
    valid: av?.valid ?? false,
    probeMp4: av?.probeMp4 ?? null,
    probeWebm: av?.probeWebm ?? null,
    metrics: manifest?.metrics ?? null,
    actionLog: manifest?.actionLog ?? null,
  };
}

async function runT1() {
  const outDir = path.join(REPO_ROOT, 'recordings', 'p1.1-t1-720p-30s');
  return summarizeManifest(
    (await executeRecordingRun({
      outDir,
      width: 1280,
      height: 720,
      fps: 30,
      durationSec: 30,
      gameUrl: `http://127.0.0.1:8765/?fps=30`,
      requireFixture: true,
      captureMode: 'fixture',
      headless: true,
      port: 8765,
    })).manifest,
    outDir,
  );
}

async function runT2() {
  const outDir = path.join(REPO_ROOT, 'recordings', 'p1.1-t2-1080p-60s');
  return summarizeManifest(
    (await executeRecordingRun({
      outDir,
      width: 1920,
      height: 1080,
      fps: 30,
      durationSec: 60,
      gameUrl: `http://127.0.0.1:8766/?fps=30`,
      requireFixture: true,
      captureMode: 'fixture',
      headless: true,
      port: 8766,
    })).manifest,
    outDir,
  );
}

async function runT3() {
  const outDir = path.join(REPO_ROOT, 'recordings', 'p1.1-t3-10min');
  const timeoutMs = 12 * 60 * 1000;
  const runPromise = executeRecordingRun({
    outDir,
    width: 1280,
    height: 720,
    fps: 30,
    durationSec: 600,
    gameUrl: `http://127.0.0.1:8767/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8767,
    screenshots: false,
  });

  let timedOut = false;
  const result = await Promise.race([
    runPromise,
    new Promise((resolve) => {
      setTimeout(() => {
        timedOut = true;
        resolve({ ok: false, manifest: { errors: ['test timeout 12min'], ok: false }, outDir });
      }, timeoutMs);
    }),
  ]);

  const summary = summarizeManifest(result.manifest, outDir);
  summary.timedOut = timedOut;
  return summary;
}

async function runT4() {
  const outDir = path.join(REPO_ROOT, 'recordings', 'p1.1-t4-reload');
  const port = 8768;
  const server = startStaticServer(port);
  const log = new ActionLog(path.join(outDir, 'actions.jsonl'));
  let browser;
  let context;
  const result = { id: 'T4', ok: false, outDir, errors: [], recovered: false, probes: {} };

  try {
    fs.mkdirSync(outDir, { recursive: true });
    await waitForServer(port);
    const session = await launchBrowserSession({
      width: 1280,
      height: 720,
      gameUrl: `http://127.0.0.1:${port}/?fps=30`,
      outDir,
      requireFixture: true,
      headless: true,
    });
    browser = session.browser;
    context = session.context;
    const { page } = session;

    const rec1 = await recordBrowserAv(page, log, { fps: 30, outDir, baseName: 'pre-reload', mode: 'fixture' });
    await runAutomationScript(page, log, 4000);
    await rec1.abort();
    log.log('navigation_reload');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.GamePilotFixture != null, null, { timeout: 15000 });
    await page.evaluate(() => window.GamePilotFixture.resumeAudio());

    const rec2 = await recordBrowserAv(page, log, { fps: 30, outDir, baseName: 'post-reload', mode: 'fixture' });
    await runAutomationScript(page, log, 8000);
    const stopped = await rec2.stop();
    const fin = await stopped.finalizeMp4();
    result.recovered = fin.valid;
    result.probes.postReload = fin.probeMp4;
    result.ok = fin.valid;
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ ok: fin.valid, outputs: { postReload: fin } }, null, 2));
  } catch (e) {
    result.errors.push(e instanceof Error ? e.message : String(e));
  } finally {
    if (browser && context) await closeBrowserSafe(browser, context);
    server.kill();
  }
  return result;
}

async function runT5() {
  const outDir = path.join(REPO_ROOT, 'recordings', 'p1.1-t5-interruption');
  const port = 8769;
  const server = startStaticServer(port);
  const log = new ActionLog(path.join(outDir, 'actions.jsonl'));
  let browser;
  let context;
  const result = { id: 'T5', ok: false, outDir, errors: [], recovered: false, probe: null };

  try {
    fs.mkdirSync(outDir, { recursive: true });
    await waitForServer(port);
    const session = await launchBrowserSession({
      width: 1280,
      height: 720,
      gameUrl: `http://127.0.0.1:${port}/?fps=30`,
      outDir,
      requireFixture: true,
      headless: true,
    });
    browser = session.browser;
    context = session.context;
    const { page } = session;

    const rec1 = await recordBrowserAv(page, log, { fps: 30, outDir, baseName: 'interrupted', mode: 'fixture' });
    await runAutomationScript(page, log, 3000);
    await rec1.abort();
    log.log('forced_abort');

    const rec2 = await recordBrowserAv(page, log, { fps: 30, outDir, baseName: 'recovered', mode: 'fixture' });
    await runAutomationScript(page, log, 6000);
    const stopped = await rec2.stop();
    const fin = await stopped.finalizeMp4();
    result.recovered = fin.valid;
    result.probe = fin.probeMp4;
    result.ok = fin.valid;
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ ok: fin.valid, outputs: { recovered: fin } }, null, 2));
  } catch (e) {
    result.errors.push(e instanceof Error ? e.message : String(e));
  } finally {
    if (browser && context) await closeBrowserSafe(browser, context);
    server.kill();
  }
  return result;
}

async function runT6() {
  const outDir = path.join(REPO_ROOT, 'recordings', 'p1.1-t6-enemy-down');
  const port = 8770;
  if (!fs.existsSync(path.join(ENEMY_DOWN_WWW, 'index.html'))) {
    return {
      id: 'T6',
      ok: false,
      blocked: true,
      outDir,
      errors: [`Enemy Down www not found at ${ENEMY_DOWN_WWW}`],
    };
  }

  const hookResult = await executeRecordingRun({
    outDir: path.join(outDir, 'game-canvas-hook'),
    width: 1280,
    height: 720,
    fps: 30,
    durationSec: 25,
    gameUrl: `http://127.0.0.1:${port}/`,
    requireFixture: false,
    captureMode: 'game-canvas',
    headless: true,
    port,
    serveRoot: ENEMY_DOWN_WWW,
    screenshots: true,
  });

  const summary = summarizeManifest(hookResult.manifest, hookResult.outDir);
  summary.id = 'T6';
  summary.captureMode = 'game-canvas';
  summary.game = 'Enemy Down: Last Stand';
  summary.gameUrl = `http://127.0.0.1:${port}/`;
  summary.note = 'Runtime AudioContext tap + canvas capture; Enemy Down source files unchanged';

  let tabSummary = null;
  if (!summary.ok) {
    summary.canvasHookFailed = true;
    try {
      const tabResult = await executeRecordingRun({
        outDir: path.join(outDir, 'tab-capture'),
        width: 1280,
        height: 720,
        fps: 30,
        durationSec: 20,
        gameUrl: `http://127.0.0.1:${port}/`,
        requireFixture: false,
        captureMode: 'tab',
        headless: false,
        port,
        serveRoot: ENEMY_DOWN_WWW,
        screenshots: true,
      });
      tabSummary = summarizeManifest(tabResult.manifest, tabResult.outDir);
      tabSummary.captureMode = 'tab';
    } catch (e) {
      tabSummary = { ok: false, error: e instanceof Error ? e.message : String(e), captureMode: 'tab' };
    }
    summary.tabCaptureFallback = tabSummary;
  }

  return summary;
}

async function main() {
  const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];
  const results = {
    generatedAt: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    tests: {},
  };

  const plan = [
    ['T1', runT1],
    ['T2', runT2],
    ['T3', runT3],
    ['T4', runT4],
    ['T5', runT5],
    ['T6', runT6],
  ];

  for (const [id, fn] of plan) {
    if (only && only !== id) continue;
    console.log(`\n=== ${id} ===`);
    try {
      results.tests[id] = await fn();
      console.log(JSON.stringify(results.tests[id], null, 2));
    } catch (e) {
      results.tests[id] = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
  console.log(`\nWrote ${RESULTS_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});