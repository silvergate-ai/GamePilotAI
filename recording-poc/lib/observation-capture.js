import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {string} observationsPath - observations.jsonl
 */
export function createObservationWriter(observationsPath) {
  fs.mkdirSync(path.dirname(observationsPath), { recursive: true });
  let count = 0;

  function write(row) {
    fs.appendFileSync(observationsPath, `${JSON.stringify(row)}\n`, 'utf8');
    count++;
    return row;
  }

  return {
    count: () => count,
    reset() {
      count = 0;
      fs.writeFileSync(observationsPath, '', 'utf8');
    },
    logScreenshot: ({ elapsedMs, sessionMs, fileName, reason, actionType, source }) =>
      write({
        ts: new Date().toISOString(),
        elapsedMs,
        sessionMs: sessionMs ?? null,
        type: 'screenshot',
        file: fileName,
        reason: reason || 'periodic',
        actionType: actionType || null,
        source: source || 'live',
      }),
  };
}

/**
 * Schedule observation timestamps only (no Playwright screenshot — avoids WebGL flicker).
 * @param {{ intervalMs: number; getElapsedMs: () => number; onAnchor: (elapsedMs: number) => void }} opts
 */
export function startPeriodicObservationAnchors(opts) {
  const { intervalMs, getElapsedMs, onAnchor } = opts;
  let stopped = false;

  const tick = () => {
    if (stopped) return;
    try {
      onAnchor(getElapsedMs());
    } catch {
      /* ignore */
    }
    if (!stopped) setTimeout(tick, intervalMs);
  };

  const handle = setTimeout(tick, intervalMs);
  return () => {
    stopped = true;
    clearTimeout(handle);
  };
}

/**
 * @param {import('playwright').Page} page
 * @param {string} dir
 * @param {string} baseName
 */
export async function takeObservationScreenshot(page, dir, baseName) {
  fs.mkdirSync(dir, { recursive: true });
  const fileName = `${baseName}.png`;
  const full = path.join(dir, fileName);
  await page.screenshot({ path: full, type: 'png' });
  return fileName;
}

/**
 * @param {import('playwright').Page} page
 * @param {ReturnType<typeof createObservationWriter>} obs
 * @param {import('./action-log.js').ActionLog} log
 * @param {{ screenshotsDir: string; intervalMs: number; getElapsedMs: () => number }} opts
 */
export function startPeriodicScreenshots(page, obs, log, opts) {
  const { screenshotsDir, intervalMs, getElapsedMs } = opts;
  let n = 0;
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    try {
      n++;
      const fileName = await takeObservationScreenshot(page, screenshotsDir, `periodic-${String(n).padStart(4, '0')}`);
      const elapsedMs = getElapsedMs();
      obs.logScreenshot({ elapsedMs, fileName, reason: 'periodic' });
      log.log('observation_screenshot', { fileName, reason: 'periodic', elapsedMs });
    } catch {
      /* ignore between stop and close */
    }
    if (!stopped) setTimeout(tick, intervalMs);
  };

  const handle = setTimeout(tick, intervalMs);
  return () => {
    stopped = true;
    clearTimeout(handle);
  };
}