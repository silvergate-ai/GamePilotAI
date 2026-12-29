/**
 * P2 automated experience-capture tests T1–T7 (human-input path + P1 regression).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExperienceSession, REPO_ROOT } from './lib/experience-session.js';
import { executeRecordingRun } from './lib/recording-run.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_PATH = path.join(__dirname, 'experience-results.json');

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

async function fixtureAutomation(page, log, durationMs = 8000) {
  log.log('test_automation_start', { durationMs });
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(400);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('ArrowDown');
  await page.waitForTimeout(300);
  await page.keyboard.up('ArrowDown');
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(250);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyD');
  await page.mouse.click(640, 360);
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(Math.max(0, durationMs - 2000));
  log.log('test_automation_end');
}

export async function runT1() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p2-t1-keyboard');
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:8771/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8771,
    sessionDir,
    screenshotIntervalMs: 60000,
    automationFn: fixtureAutomation,
    runDurationMs: 8000,
  });
  const events = humanEvents(path.join(sessionDir, 'actions.jsonl'));
  const downs = events.filter((e) => e.type === 'keyboard.down');
  const ups = events.filter((e) => e.type === 'keyboard.up');
  const holds = ups.filter((e) => e.holdMs != null && e.holdMs > 0);
  const pass = r.ok && downs.length >= 4 && ups.length >= 4 && holds.length >= 2;
  return { test: 'T1', pass, downs: downs.length, ups: ups.length, holds: holds.length, sessionDir };
}

async function runT2() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p2-t2-simultaneous');
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:8772/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8772,
    sessionDir,
    screenshotIntervalMs: 60000,
    automationFn: async (page, log) => {
      await page.keyboard.down('KeyW');
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(200);
      const mid = humanEvents(path.join(sessionDir, 'actions.jsonl'));
      log.log('test_checkpoint', { count: mid.length });
      await page.keyboard.up('KeyW');
      await page.keyboard.up('KeyD');
    },
    runDurationMs: 8000,
  });
  const events = humanEvents(path.join(sessionDir, 'actions.jsonl'));
  const dualDown = events.filter(
    (e) => e.type === 'keyboard.down' && e.activeKeys && e.activeKeys.length >= 2,
  );
  const pass = r.ok && dualDown.length >= 1;
  return { test: 'T2', pass, dualDown: dualDown.length, sessionDir };
}

async function runT3() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p2-t3-mouse');
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:8773/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8773,
    sessionDir,
    screenshotIntervalMs: 60000,
    automationFn: async (page, log) => {
      await page.mouse.move(100, 100);
      await page.mouse.down();
      await page.mouse.up();
      await page.mouse.click(500, 300);
      log.log('test_mouse_done');
    },
    runDurationMs: 8000,
  });
  const events = humanEvents(path.join(sessionDir, 'actions.jsonl'));
  const clicks = events.filter((e) => e.type === 'mouse.down' || e.type === 'mouse.up');
  const moves = events.filter((e) => e.type === 'mouse.move');
  const pass = r.ok && clicks.length >= 2 && moves.length >= 1;
  return { test: 'T3', pass, clicks: clicks.length, moves: moves.length, sessionDir };
}

export async function runT4() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p2-t4-alignment');
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:8774/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8774,
    sessionDir,
    screenshotIntervalMs: 60000,
    automationFn: async (page) => {
      await page.evaluate(() => window.GamePilotFixture.resumeAudio());
      for (let i = 0; i < 6; i++) {
        await page.keyboard.down('ArrowRight');
        await page.waitForTimeout(180);
        await page.keyboard.up('ArrowRight');
        await page.waitForTimeout(120);
      }
      await page.keyboard.press('Space');
      await page.waitForTimeout(500);
    },
    runDurationMs: 9000,
  });
  const actions = readJsonl(path.join(sessionDir, 'actions.jsonl'));
  const recordStart = actions.find((e) => e.action === 'browser_record_start');
  const anchor = actions.find((e) => e.action === 'recording_anchor');
  const firstInput = actions.find((e) => e.action === 'human_input');
  const obs = readJsonl(path.join(sessionDir, 'observations.jsonl'));
  const mp4 = path.join(sessionDir, 'gameplay.mp4');
  const aligned =
    recordStart &&
    anchor &&
    firstInput &&
    firstInput.sessionMs >= 0 &&
    obs.length >= 1 &&
    fs.existsSync(mp4);
  const pass = r.ok && !!aligned;
  return {
    test: 'T4',
    pass,
    hasMp4: fs.existsSync(mp4),
    observationCount: obs.length,
    firstInputSessionMs: firstInput?.sessionMs,
    sessionDir,
  };
}

async function runT5() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p2-t5-pause-resume');
  let ctlRef = null;
  const runPromise = runExperienceSession({
    gameUrl: `http://127.0.0.1:8775/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8775,
    sessionDir,
    screenshotIntervalMs: 60000,
    commandController: async (ctl) => {
      ctlRef = ctl;
      await ctl.pause();
      await new Promise((r) => setTimeout(r, 800));
      await ctl.resume();
      await ctl.page.keyboard.press('ArrowLeft');
      await new Promise((r) => setTimeout(r, 1200));
      await ctl.stop();
    },
  });
  const r = await runPromise;
  const session = JSON.parse(fs.readFileSync(path.join(sessionDir, 'session.json'), 'utf8'));
  const pausedLogged = readJsonl(path.join(sessionDir, 'actions.jsonl')).some(
    (e) => e.action === 'browser_record_paused',
  );
  const pass =
    r.ok && pausedLogged && session.pauseIntervals && session.pauseIntervals.length >= 1;
  return { test: 'T5', pass, pauseIntervals: session.pauseIntervals?.length ?? 0, sessionDir };
}

async function runT6() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p2-t6-persistence');
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:8776/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8776,
    sessionDir,
    screenshotIntervalMs: 10000,
    automationFn: async (page) => {
      await page.evaluate(() => window.GamePilotFixture.resumeAudio());
      await page.keyboard.down('ArrowRight');
      await page.waitForTimeout(400);
      await page.keyboard.up('ArrowRight');
      await page.keyboard.press('KeyA');
      await page.waitForTimeout(2000);
    },
    runDurationMs: 8000,
  });
  const required = [
    'session.json',
    'actions.jsonl',
    'observations.jsonl',
    'markers.jsonl',
    'session-summary.md',
    'gameplay.mp4',
  ];
  const missing = required.filter((f) => !fs.existsSync(path.join(sessionDir, f)));
  const session = JSON.parse(fs.readFileSync(path.join(sessionDir, 'session.json'), 'utf8'));
  const pass = r.ok && missing.length === 0 && session.sessionId === 'p2-t6-persistence';
  return { test: 'T6', pass, missing, sessionDir };
}

async function runT7() {
  const outDir = path.join(REPO_ROOT, 'recordings', 'p2-t7-p1-regression');
  const manifest = (
    await executeRecordingRun({
      outDir,
      width: 1280,
      height: 720,
      fps: 30,
      durationSec: 15,
      gameUrl: `http://127.0.0.1:8777/?fps=30`,
      requireFixture: true,
      captureMode: 'fixture',
      headless: true,
      port: 8777,
    })
  ).manifest;
  const pass = !!manifest.ok && manifest.outputs?.browserAv?.valid;
  return {
    test: 'T7',
    pass,
    outDir,
    valid: manifest.outputs?.browserAv?.valid,
    duration: manifest.outputs?.browserAv?.probeMp4?.duration,
  };
}

const TESTS = {
  T1: runT1,
  T2: runT2,
  T3: runT3,
  T4: runT4,
  T5: runT5,
  T6: runT6,
  T7: runT7,
};

async function main() {
  const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];
  const keys = only ? [only.toUpperCase()] : Object.keys(TESTS);
  const results = {};
  for (const k of keys) {
    if (!TESTS[k]) {
      console.error(`Unknown test ${k}`);
      process.exitCode = 1;
      continue;
    }
    console.log(`Running ${k}…`);
    try {
      results[k] = await TESTS[k]();
      console.log(JSON.stringify(results[k], null, 2));
    } catch (e) {
      results[k] = { test: k, pass: false, error: e instanceof Error ? e.message : String(e) };
      console.error(results[k]);
      process.exitCode = 1;
    }
  }
  fs.writeFileSync(RESULTS_PATH, JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2));
  const allPass = Object.values(results).every((r) => r.pass);
  if (!allPass) process.exitCode = 1;
  console.log(`Results written to ${RESULTS_PATH}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();