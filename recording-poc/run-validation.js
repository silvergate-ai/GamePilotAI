/**
 * P1 validation matrix — runs measurable scenarios and writes validation-results.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const RESULTS_PATH = path.join(REPO_ROOT, 'recording-poc', 'validation-results.json');

/** @type {Array<{ id: string; name: string; args: string[]; timeoutMs: number }>} */
const SCENARIOS = [
  {
    id: '720p-30s',
    name: '720p recording (~30s)',
    args: ['--w', '1280', '--h', '720', '--fps', '30', '--duration', '30'],
    timeoutMs: 10 * 60_000,
  },
  {
    id: '1080p-30fps-30s',
    name: '1080p @ 30 FPS (~30s)',
    args: ['--w', '1920', '--h', '1080', '--fps', '30', '--duration', '30'],
    timeoutMs: 12 * 60_000,
  },
  {
    id: '720p-60fps-20s',
    name: '60 FPS feasibility (720p ~20s)',
    args: ['--w', '1280', '--h', '720', '--fps', '60', '--duration', '20'],
    timeoutMs: 10 * 60_000,
  },
  {
    id: 'automation-av-sync-15s',
    name: 'Keyboard/mouse automation during recording (~15s)',
    args: ['--w', '1280', '--h', '720', '--fps', '30', '--duration', '15'],
    timeoutMs: 8 * 60_000,
  },
  {
    id: 'long-10min',
    name: 'Continuous 10-minute gameplay recording',
    args: ['--w', '1280', '--h', '720', '--fps', '30', '--duration', '600', '--no-playwright-video'],
    timeoutMs: 35 * 60_000,
  },
];

function runPoc(extraArgs, outDir, timeoutMs) {
  const script = path.join(__dirname, 'run-poc.js');
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [script, ...extraArgs, '--out', outDir], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
      resolve({ ok: false, timedOut: true, stdout, stderr });
    }, timeoutMs);

    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      let manifest = null;
      try {
        const manifestPath = path.join(outDir, 'manifest.json');
        if (fs.existsSync(manifestPath)) {
          manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        }
      } catch { /* ignore */ }
      resolve({ ok: code === 0, code, stdout, stderr, manifest, outDir });
    });
  });
}

async function runInterruptionTest() {
  const outDir = path.join(REPO_ROOT, 'recordings', 'validation-interruption');
  fs.mkdirSync(outDir, { recursive: true });
  const { chromium } = await import('playwright');
  const { ActionLog } = await import('./lib/action-log.js');
  const { launchGameSession, runAutomationScript } = await import('./lib/browser-session.js');
  const { recordBrowserAv } = await import('./lib/browser-recorder.js');

  const port = 8766;
  const server = spawn(process.execPath, [path.join(__dirname, 'lib/static-server.js')], {
    env: { ...process.env, GAMEPILOT_FIXTURE_PORT: String(port) },
    stdio: 'ignore',
  });

  await new Promise((r) => setTimeout(r, 800));
  const log = new ActionLog(path.join(outDir, 'actions.jsonl'));

  let result = { id: 'interruption-recovery', executed: true, recovered: false, partialFile: false };

  try {
    const { browser, context, page } = await launchGameSession({
      width: 1280,
      height: 720,
      fixtureUrl: `http://127.0.0.1:${port}/?fps=30`,
      outDir,
      recordPlaywrightVideo: false,
      headless: true,
    });

    const rec = await recordBrowserAv(page, log, { fps: 30, outDir, baseName: 'interrupted' });
    await runAutomationScript(page, log, 3000);
    await rec.abort();
    log.log('forced_abort');

    await page.waitForTimeout(500);
    const rec2 = await recordBrowserAv(page, log, { fps: 30, outDir, baseName: 'recovered' });
    await runAutomationScript(page, log, 5000);
    const stopped = await rec2.stop();
    const stop = await stopped.finalizeMp4();

    result.recovered = !!stop.mp4Path || !!stop.webmPath;
    result.partialFile = fs.existsSync(path.join(outDir, 'interrupted.webm'));
    result.probe = stop.probeMp4 || stop.probeWebm;
    result.outDir = outDir;

    await context.close();
    await browser.close();
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
  } finally {
    server.kill();
  }

  return result;
}

async function main() {
  const quick = process.argv.includes('--quick');
  const scenarios = quick
    ? SCENARIOS.filter((s) => s.id !== 'long-10min')
    : SCENARIOS;

  const results = {
    generatedAt: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    scenarios: [],
    interruption: null,
  };

  for (const scenario of scenarios) {
    console.log(`\n=== Running: ${scenario.name} ===`);
    const outDir = path.join(REPO_ROOT, 'recordings', `validation-${scenario.id}`);
    fs.mkdirSync(outDir, { recursive: true });
    const run = await runPoc(scenario.args, outDir, scenario.timeoutMs);

    const av = run.manifest?.outputs?.browserAv;
    const webmSize = av?.webmPath && fs.existsSync(av.webmPath) ? fs.statSync(av.webmPath).size : null;
    const mp4Size = av?.mp4Path && fs.existsSync(av.mp4Path) ? fs.statSync(av.mp4Path).size : null;

    results.scenarios.push({
      id: scenario.id,
      name: scenario.name,
      executed: true,
      passed: run.ok && !!av?.probeWebm?.audio && !!av?.probeWebm?.video,
      runOk: run.ok,
      timedOut: !!run.timedOut,
      outDir: run.outDir,
      durationSec: av?.probeWebm?.durationSec ?? av?.probeMp4?.durationSec,
      resolution: run.manifest?.opts ? `${run.manifest.opts.width}x${run.manifest.opts.height}` : null,
      fpsRequested: run.manifest?.opts?.fps,
      fpsProbed: av?.probeWebm?.fps ?? av?.probeMp4?.fps,
      hasAudioStream: !!av?.probeWebm?.audio,
      hasVideoStream: !!av?.probeWebm?.video,
      webmSizeBytes: webmSize,
      mp4SizeBytes: mp4Size,
      playwrightHasAudio: !!run.manifest?.outputs?.playwrightVideo?.probe?.audio,
      metrics: run.manifest?.metrics,
      errors: run.manifest?.errors,
    });
  }

  console.log('\n=== Interruption / recovery test ===');
  results.interruption = await runInterruptionTest();

  fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
  console.log(`\nWrote ${RESULTS_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});