/**
 * P2.5 — browser Gamepad API capture (virtual pad harness + regressions).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExperienceSession, REPO_ROOT } from './lib/experience-session.js';
import { installGamepadTestHarness, setVirtualGamepadState } from './lib/gamepad-test-harness.js';
import { runT1, runT4 } from './run-experience-tests.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_PATH = path.join(__dirname, 'p25-gamepad-capture-results.json');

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

async function runWithVirtualPad(testId, port, steps) {
  const sessionDir = path.join(REPO_ROOT, 'sessions', testId);
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:${port}/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port,
    sessionDir,
    screenshotIntervalMs: 120_000,
    deferRecordingUntilStart: true,
    commandController: async (ctl) => {
      await installGamepadTestHarness(ctl.page);
      await ctl.page.evaluate(() => window.__gamePilotGamepadTest.build(0));
      await ctl.start();
      await steps(ctl.page);
      await ctl.page.waitForTimeout(2800);
      await ctl.stop();
    },
  });
  const events = humanEvents(path.join(sessionDir, 'actions.jsonl'));
  return { r, events, sessionDir };
}

async function runP25ButtonHold() {
  const { r, events, sessionDir } = await runWithVirtualPad('p25-button-hold', 8784, async (page) => {
    await setVirtualGamepadState(page, 0, { buttons: [{ index: 0, pressed: true, value: 1 }] });
    await page.waitForTimeout(180);
    await setVirtualGamepadState(page, 0, { buttons: [{ index: 0, pressed: false, value: 0 }] });
    await page.waitForTimeout(80);
  });
  const downs = events.filter((e) => e.type === 'gamepad.button.down');
  const ups = events.filter((e) => e.type === 'gamepad.button.up' && e.button === 0);
  const pass = r.ok && downs.length >= 1 && ups.length >= 1 && ups.some((e) => e.holdMs >= 80);
  return { test: 'P25_button_hold', pass, downs: downs.length, ups: ups.length, sessionDir };
}

async function runP25Analog() {
  const { r, events, sessionDir } = await runWithVirtualPad('p25-analog', 8785, async (page) => {
    await setVirtualGamepadState(page, 0, { axes: [0, 0, 0, 0] });
    await page.waitForTimeout(50);
    await setVirtualGamepadState(page, 0, { axes: [0.65, -0.4, 0, 0] });
    await page.waitForTimeout(50);
    await setVirtualGamepadState(page, 0, { buttons: [{ index: 7, pressed: true, value: 0.55 }] });
    await page.waitForTimeout(50);
    await setVirtualGamepadState(page, 0, { buttons: [{ index: 7, pressed: true, value: 0.9 }] });
    await page.waitForTimeout(50);
  });
  const axes = events.filter((e) => e.type === 'gamepad.axis');
  const triggerVal = events.filter((e) => e.type === 'gamepad.button.value');
  const pass = r.ok && axes.length >= 2 && triggerVal.length >= 1;
  return {
    test: 'P25_analog_axes_triggers',
    pass,
    axisEvents: axes.length,
    triggerValueEvents: triggerVal.length,
    sessionDir,
  };
}

async function runP25Simultaneous() {
  const { r, events, sessionDir } = await runWithVirtualPad('p25-simultaneous', 8786, async (page) => {
    await setVirtualGamepadState(page, 0, {
      buttons: [
        { index: 0, pressed: true, value: 1 },
        { index: 1, pressed: true, value: 1 },
      ],
    });
    await page.waitForTimeout(100);
    await setVirtualGamepadState(page, 0, {
      buttons: [
        { index: 0, pressed: false, value: 0 },
        { index: 1, pressed: false, value: 0 },
      ],
    });
    await page.waitForTimeout(80);
  });
  const dual = events.filter(
    (e) => e.type === 'gamepad.button.down' && e.activeButtons && e.activeButtons.length >= 2,
  );
  const pass = r.ok && dual.length >= 1;
  return { test: 'P25_simultaneous_buttons', pass, dualDown: dual.length, sessionDir };
}

async function runP25Disconnect() {
  const { r, events, sessionDir } = await runWithVirtualPad('p25-disconnect', 8787, async (page) => {
    await setVirtualGamepadState(page, 0, { buttons: [{ index: 2, pressed: true, value: 1 }] });
    await page.waitForTimeout(60);
    await page.evaluate(() => window.__gamePilotGamepadTest.disconnect(0));
    await page.waitForTimeout(80);
  });
  const disconnected = events.filter((e) => e.type === 'gamepad.disconnected');
  const flush = events.filter(
    (e) => e.type === 'gamepad.button.up' && e.button === 2 && e.lifecycle === 'stop_flush',
  );
  const pass = r.ok && disconnected.length >= 1 && flush.length >= 1;
  return { test: 'P25_disconnect_flush', pass, disconnected: disconnected.length, flush, sessionDir };
}

async function runP25Reconnect() {
  const { r, events, sessionDir } = await runWithVirtualPad('p25-reconnect', 8788, async (page) => {
    await page.evaluate(() => window.__gamePilotGamepadTest.disconnect(0));
    await page.waitForTimeout(60);
    await page.evaluate(() => window.__gamePilotGamepadTest.reconnect(0));
    await page.waitForTimeout(60);
    await setVirtualGamepadState(page, 0, { buttons: [{ index: 3, pressed: true, value: 1 }] });
    await page.waitForTimeout(80);
    await setVirtualGamepadState(page, 0, { buttons: [{ index: 3, pressed: false, value: 0 }] });
    await page.waitForTimeout(50);
  });
  const connects = events.filter((e) => e.type === 'gamepad.connected');
  const downs = events.filter((e) => e.type === 'gamepad.button.down' && e.button === 3);
  const pass = r.ok && connects.length >= 1 && downs.length >= 1;
  return { test: 'P25_reconnect', pass, connects: connects.length, downs: downs.length, sessionDir };
}

async function runP25KeyboardRegression() {
  const sessionDir = path.join(REPO_ROOT, 'sessions', 'p25-kbd-regression');
  const r = await runExperienceSession({
    gameUrl: `http://127.0.0.1:8789/?fps=30`,
    requireFixture: true,
    captureMode: 'fixture',
    headless: true,
    port: 8789,
    sessionDir,
    screenshotIntervalMs: 120_000,
    automationFn: async (page) => {
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(120);
      await page.keyboard.up('KeyW');
      await page.mouse.click(640, 360);
    },
    runDurationMs: 5000,
  });
  const events = humanEvents(path.join(sessionDir, 'actions.jsonl'));
  const downs = events.filter((e) => e.type === 'keyboard.down');
  const pass = r.ok && downs.length >= 1;
  return { test: 'P25_keyboard_mouse_regression', pass, keyDowns: downs.length, sessionDir };
}

const TESTS = [
  runP25ButtonHold,
  runP25Analog,
  runP25Simultaneous,
  runP25Disconnect,
  runP25Reconnect,
  runP25KeyboardRegression,
];

async function main() {
  const results = {};
  for (const fn of TESTS) {
    const row = await fn();
    results[row.test] = row;
    console.log(JSON.stringify(row, null, 2));
  }

  console.log('Running experience T1 keyboard regression…');
  results.T1_regression = await runT1();
  console.log(JSON.stringify(results.T1_regression, null, 2));

  console.log('Running experience T4 A/V alignment regression…');
  results.T4_regression = await runT4();
  console.log(JSON.stringify(results.T4_regression, null, 2));

  fs.writeFileSync(RESULTS_PATH, JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2));
  const allPass = Object.values(results).every((r) => r.pass);
  if (!allPass) process.exitCode = 1;
  console.log(`Results: ${RESULTS_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});