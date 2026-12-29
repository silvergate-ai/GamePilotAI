import { HUMAN_INPUT_PAGE_API } from './human-input-page-api.js';
import { ensureHumanInputInAllFrames } from './browser-session.js';

const keyDownTimes = new Map();
const gamepadButtonDownTimes = new Map();
const exposedPages = new WeakSet();

/**
 * @param {import('playwright').BrowserContext} context
 */
export async function installHumanInputApi(context) {
  await context.addInitScript(HUMAN_INPUT_PAGE_API);
}

/**
 * @param {import('playwright').Page} page
 * @param {import('./action-log.js').ActionLog} log
 * @param {(event: object) => void} [onSignificantAction]
 */
async function ensureHumanInputBridge(page, log, onSignificantAction) {
  if (exposedPages.has(page)) return;
  try {
    await page.exposeFunction('__gamePilotHumanInput', (payload) => {
      const entry = { kind: 'human_input', ...payload };
      if (payload.source === 'lifecycle_stop' || payload.source === 'disconnect_flush') {
        entry.lifecycle = 'stop_flush';
      }
      if (payload.type === 'keyboard.down' && !payload.repeat) {
        keyDownTimes.set(payload.code, payload.sessionMs);
      } else if (payload.type === 'keyboard.up') {
        if (payload.holdMs == null) {
          const downMs = keyDownTimes.get(payload.code);
          if (downMs != null) {
            entry.holdMs = Math.round((payload.sessionMs - downMs) * 100) / 100;
          }
        }
        keyDownTimes.delete(payload.code);
      } else if (payload.type === 'gamepad.button.down') {
        gamepadButtonDownTimes.set(`${payload.gamepadIndex}:${payload.button}`, payload.sessionMs);
      } else if (payload.type === 'gamepad.button.up') {
        if (payload.holdMs == null) {
          const downMs = gamepadButtonDownTimes.get(`${payload.gamepadIndex}:${payload.button}`);
          if (downMs != null) {
            entry.holdMs = Math.round((payload.sessionMs - downMs) * 100) / 100;
          }
        }
        gamepadButtonDownTimes.delete(`${payload.gamepadIndex}:${payload.button}`);
      }
      log.log('human_input', entry);
      const sig =
        payload.type === 'keyboard.down' ||
        payload.type === 'mouse.down' ||
        payload.type === 'gamepad.button.down' ||
        payload.type === 'wheel';
      if (sig && onSignificantAction) onSignificantAction(entry);
    });
    exposedPages.add(page);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.includes('has been already registered')) throw e;
    exposedPages.add(page);
  }
}

/**
 * @param {import('playwright').Page} page
 * @param {number} anchorPerf
 */
async function startCaptureInAllFrames(page, anchorPerf) {
  for (const frame of page.frames()) {
    try {
      await frame.evaluate((a) => {
        if (window.GamePilotInput) window.GamePilotInput.startCapture(a);
      }, anchorPerf);
    } catch {
      /* cross-origin or detached */
    }
  }
}

/**
 * @param {import('playwright').BrowserContext} context
 * @param {import('playwright').Page} page
 * @param {import('./action-log.js').ActionLog} log
 * @param {(event: object) => void} [onSignificantAction]
 */
export async function startHumanInputCapture(page, log, onSignificantAction) {
  const context = page.context();
  await ensureHumanInputInAllFrames(context, page);
  await ensureHumanInputBridge(page, log, onSignificantAction);

  const anchorPerf = await page.evaluate(() => performance.now());
  await startCaptureInAllFrames(page, anchorPerf);

  const onFrame = async (frame) => {
    try {
      const has = await frame.evaluate(() => !!window.GamePilotInput);
      if (!has) await frame.addScriptTag({ content: HUMAN_INPUT_PAGE_API });
      await frame.evaluate((a) => window.GamePilotInput.startCapture(a), anchorPerf);
    } catch {
      /* ignore */
    }
  };
  page.on('frameattached', onFrame);
  log._gamePilotFrameHandler = onFrame;

  log.log('human_input_capture_start', { anchorPerf });
  return anchorPerf;
}

/**
 * @param {import('playwright').Page} page
 * @param {import('./action-log.js').ActionLog} log
 */
export async function stopHumanInputCapture(page, log) {
  if (log._gamePilotFrameHandler) {
    page.off('frameattached', log._gamePilotFrameHandler);
    delete log._gamePilotFrameHandler;
  }
  for (const frame of page.frames()) {
    try {
      await frame.evaluate(() => window.GamePilotInput?.stopCapture());
    } catch {
      /* page may be closed */
    }
  }
  log.log('human_input_capture_stop', {});
  keyDownTimes.clear();
  gamepadButtonDownTimes.clear();
}

/**
 * Re-arm input capture after full navigation while recording (decoupled / SPA reload).
 * @param {import('playwright').Page} page
 * @param {import('./action-log.js').ActionLog} log
 * @param {number} anchorPerf
 */
export async function rearmHumanInputAfterNavigation(page, log, anchorPerf) {
  await ensureHumanInputInAllFrames(page.context(), page);
  await startCaptureInAllFrames(page, anchorPerf);
  log.log('human_input_capture_rearm', { anchorPerf });
}