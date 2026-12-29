/**
 * P2 experience package validator (single session dir).
 */
import fs from 'node:fs';
import path from 'node:path';

const sessionDir = process.argv[2];
if (!sessionDir) {
  console.error('Usage: node analyze-session-package.js <sessionDir>');
  process.exit(1);
}

function readJsonl(fp) {
  if (!fs.existsSync(fp)) return [];
  return fs.readFileSync(fp, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

const session = JSON.parse(fs.readFileSync(path.join(sessionDir, 'session.json'), 'utf8'));
const actions = readJsonl(path.join(sessionDir, 'actions.jsonl'));
const observations = readJsonl(path.join(sessionDir, 'observations.jsonl'));

const human = actions.filter((a) => a.action === 'human_input');
const downs = human.filter((e) => e.type === 'keyboard.down');
const ups = human.filter((e) => e.type === 'keyboard.up');
const mice = human.filter((e) => e.type?.startsWith('mouse.'));

const downByCode = new Map();
const orderingIssues = [];
for (const u of ups) {
  const stack = downByCode.get(u.code) || 0;
  if (stack <= 0) orderingIssues.push({ issue: 'up_without_down', code: u.code, sessionMs: u.sessionMs });
  else downByCode.set(u.code, stack - 1);
}
for (const d of downs) {
  downByCode.set(d.code, (downByCode.get(d.code) || 0) + 1);
}
for (const [code, extra] of downByCode) {
  if (extra > 0) orderingIssues.push({ issue: 'down_without_up', code, count: extra });
}

const dualDown = human.filter((e) => e.type === 'keyboard.down' && e.activeKeys?.length >= 2);
const holds = ups.filter((u) => u.holdMs != null && u.holdMs > 0);

const gpConnect = human.filter((e) => e.type === 'gamepad.connected');
const gpDisconnect = human.filter((e) => e.type === 'gamepad.disconnected');
const gpDown = human.filter((e) => e.type === 'gamepad.button.down');
const gpUp = human.filter((e) => e.type === 'gamepad.button.up');
const gpAxis = human.filter((e) => e.type === 'gamepad.axis');
const gpDual = human.filter(
  (e) => e.type === 'gamepad.button.down' && e.activeButtons?.length >= 2,
);
const gpHolds = gpUp.filter((u) => u.holdMs != null && u.holdMs > 0);

const screenEvents = actions.filter((a) => a.action === 'observation_screenshot');

console.log(
  JSON.stringify(
    {
      sessionId: session.sessionId,
      recordingDurationSec: session.recordingDurationSec,
      video: session.outputs?.probe ?? null,
      input: {
        humanEvents: human.length,
        keyDown: downs.length,
        keyUp: ups.length,
        mouseEvents: mice.length,
        simultaneousKeyDowns: dualDown.length,
        holdsWithDuration: holds.length,
        orderingIssues: orderingIssues.slice(0, 20),
        orderingIssueCount: orderingIssues.length,
      },
      gamepad: {
        connected: gpConnect.length,
        disconnected: gpDisconnect.length,
        buttonDown: gpDown.length,
        buttonUp: gpUp.length,
        axisChanges: gpAxis.length,
        simultaneousButtonDowns: gpDual.length,
        holdsWithDuration: gpHolds.length,
      },
      observations: {
        count: observations.length,
        periodic: observations.filter((o) => o.reason === 'periodic').length,
        significantAction: observations.filter((o) => o.reason === 'significant_action').length,
        screenshotLogEvents: screenEvents.length,
      },
      p3Readiness: {
        hasGameplayMp4: fs.existsSync(path.join(sessionDir, 'gameplay.mp4')),
        hasActions: actions.length > 10,
        hasAnchors: human.some((h) => h.sessionMs != null),
        orderingClean: orderingIssues.length === 0,
      },
    },
    null,
    2,
  ),
);