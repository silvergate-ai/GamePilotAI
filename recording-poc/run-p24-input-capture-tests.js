/**
 * P2.4 — bounded input-capture reliability tests (decoupled + DOM keyboard path).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExperienceSession, REPO_ROOT } from './lib/experience-session.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_PATH = path.join(__dirname, 'p24-input-capture-results.json');

function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  return fs
    .readFileSync(filePath, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function humanEvents(actionsPath) {
  return readJsonl(actionsPath).filter((e) => e.action === 'human_input');
}

/** Dispatch KeyboardEvent on window (closer to physical DOM path than Playwright CDP alone). */
async function dispatchWindowKeys(page, codes) {
  for (const code of codes) {
    await page.evaluate((c) => {
      const opts = {
        code: c,
        key: c,
        bubbles: true,
        cancelable: true,
      };
      window.dispatchEvent(new KeyboardEvent('keydown', opts));
      window.dispatchEvent(new KeyboardEvent('keyup', opts));
    }, code);
    await page.waitForTimeout(40);
  }
}

async function runP24DecoupledFixture() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p24-decoupled-keyboard');
  let ctlRef = null;
  const runPromise = runExperienceSession({
    gameUrl: `http://127.0.0.1:8781/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8781,
    sessionDir,
    screenshotIntervalMs: 120_000,
    deferRecordingUntilStart: true,
    commandController: async (ctl) => {
      ctlRef = ctl;
      await ctl.page.waitForTimeout(400);
      await ctl.start();
      await dispatchWindowKeys(ctl.page, ['ArrowRight', 'KeyW', 'KeyD', 'Space']);
      await ctl.page.keyboard.down('ArrowLeft');
      await ctl.page.waitForTimeout(120);
      await ctl.page.keyboard.up('ArrowLeft');
      await ctl.page.waitForTimeout(2500);
      await ctl.stop();
    },
  });
  const r = await runPromise;
  const actionsPath = path.join(sessionDir, 'actions.jsonl');
  const events = humanEvents(actionsPath);
  const downs = events.filter((e) => e.type === 'keyboard.down');
  const ups = events.filter((e) => e.type === 'keyboard.up');
  const session = JSON.parse(fs.readFileSync(path.join(sessionDir, 'session.json'), 'utf8'));
  const pass =
    r.ok &&
    session.startupMode === 'decoupled' &&
    downs.length >= 5 &&
    ups.length >= 5 &&
    ups.some((e) => e.holdMs != null && e.holdMs >= 0);
  return {
    test: 'P24_decoupled_fixture_keyboard',
    pass,
    downs: downs.length,
    ups: ups.length,
    sessionDir,
  };
}

async function runP24NavigationRearm() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p24-nav-rearm');
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:8782/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8782,
    sessionDir,
    screenshotIntervalMs: 120_000,
    deferRecordingUntilStart: true,
    commandController: async (ctl) => {
      await ctl.start();
      await dispatchWindowKeys(ctl.page, ['KeyA']);
      await ctl.page.reload({ waitUntil: 'domcontentloaded' });
      await ctl.page.waitForTimeout(300);
      await dispatchWindowKeys(ctl.page, ['KeyB', 'KeyC']);
      await ctl.stop();
    },
  });
  const actions = readJsonl(path.join(sessionDir, 'actions.jsonl'));
  const events = humanEvents(path.join(sessionDir, 'actions.jsonl'));
  const codes = events.filter((e) => e.type === 'keyboard.down').map((e) => e.code);
  const pass =
    codes.includes('KeyA') &&
    codes.includes('KeyB') &&
    codes.includes('KeyC') &&
    actions.some((e) => e.action === 'human_input_capture_rearm');
  return {
    test: 'P24_navigation_rearm',
    pass,
    keyDownCodes: codes,
    rearmed: actions.some((e) => e.action === 'human_input_capture_rearm'),
    sessionOk: r.ok,
    sessionDir,
  };
}

async function runP24StopFlush() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p24-stop-flush');
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:8783/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8783,
    sessionDir,
    screenshotIntervalMs: 120_000,
    automationFn: async (page) => {
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(200);
    },
    runDurationMs: 4000,
  });
  const events = humanEvents(path.join(sessionDir, 'actions.jsonl'));
  const flush = events.filter((e) => e.type === 'keyboard.up' && e.lifecycle === 'stop_flush');
  const pass = r.ok && flush.length >= 1 && flush.some((e) => e.code === 'KeyW');
  return { test: 'P24_stop_flush', pass, flushUps: flush.length, sessionDir };
}

const TESTS = [runP24DecoupledFixture, runP24NavigationRearm, runP24StopFlush];

async function main() {
  const results = {};
  for (const fn of TESTS) {
    const row = await fn();
    results[row.test] = row;
    console.log(JSON.stringify(row, null, 2));
  }
  fs.writeFileSync(RESULTS_PATH, JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2));
  const allPass = Object.values(results).every((r) => r.pass);
  if (!allPass) process.exitCode = 1;
  console.log(`Results: ${RESULTS_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});