import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getFfmpegPath } from './ffmpeg.js';

/**
 * @param {import('playwright').Page} page
 * @param {string} dir
 * @param {string} baseName
 * @param {{ minIntervalMs?: number }} [opts]
 */
export async function takeObservationScreenshotThrottled(page, dir, baseName, opts = {}) {
  const minIntervalMs = opts.minIntervalMs ?? 2000;
  const g = takeObservationScreenshotThrottled;
  const now = Date.now();
  if (g._lastAt != null && now - g._lastAt < minIntervalMs) return null;
  if (g._inFlight) await g._inFlight;
  g._inFlight = (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const fileName = `${baseName}.png`;
    const full = path.join(dir, fileName);
    await page.screenshot({ path: full, type: 'png', animations: 'disabled', caret: 'hide' });
    g._lastAt = Date.now();
    return fileName;
  })();
  try {
    return await g._inFlight;
  } finally {
    g._inFlight = null;
  }
}

/**
 * @param {string} videoPath
 * @param {number} elapsedMs
 * @param {string} outputPng
 */
export function extractFrameAtMs(videoPath, elapsedMs, outputPng) {
  const ffmpeg = getFfmpegPath();
  const sec = Math.max(0, elapsedMs / 1000);
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(sec),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-y',
      outputPng,
    ];
    const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    proc.stderr.on('data', (d) => {
      err += d.toString();
    });
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPng)) resolve(outputPng);
      else reject(new Error(`ffmpeg extract frame failed: ${err.slice(-500)}`));
    });
  });
}

/**
 * @param {{
 *   videoPath: string;
 *   screenshotsDir: string;
 *   anchors: Array<{ elapsedMs: number; sessionMs?: number; reason: string; actionType?: string }>;
 *   obs: ReturnType<import('./observation-capture.js').createObservationWriter>;
 *   log?: import('./action-log.js').ActionLog;
 * }} opts
 */
export async function materializeObservationFramesFromRecording(opts) {
  const { videoPath, screenshotsDir, anchors, obs, log } = opts;
  if (!fs.existsSync(videoPath)) return { extracted: 0, skipped: anchors.length };

  fs.mkdirSync(screenshotsDir, { recursive: true });
  let extracted = 0;
  let serial = 0;
  for (const anchor of anchors) {
    serial++;
    const base = `${anchor.reason === 'periodic' ? 'periodic' : 'action'}-${String(serial).padStart(4, '0')}`;
    const out = path.join(screenshotsDir, `${base}.png`);
    try {
      await extractFrameAtMs(videoPath, anchor.elapsedMs, out);
      const fileName = `${base}.png`;
      obs.logScreenshot({
        elapsedMs: anchor.elapsedMs,
        sessionMs: anchor.sessionMs ?? null,
        fileName: `screenshots/${fileName}`,
        reason: anchor.reason,
        actionType: anchor.actionType ?? null,
        source: 'recording_extract',
      });
      log?.log('observation_screenshot', {
        fileName,
        reason: anchor.reason,
        elapsedMs: anchor.elapsedMs,
        source: 'recording_extract',
      });
      extracted++;
    } catch (e) {
      log?.log('observation_extract_failed', {
        elapsedMs: anchor.elapsedMs,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return { extracted, skipped: anchors.length - extracted };
}