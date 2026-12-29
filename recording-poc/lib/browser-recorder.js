import fs from 'node:fs';
import path from 'node:path';
import { attachChunkWriter } from './chunk-stream.js';
import {
  transcodeToMp4Atomic,
  probeMedia,
  validateRecordingOutput,
  analyzeWebmTranscode,
  computeTranscodeTimeoutMs,
} from './ffmpeg.js';
import { GAMEPILOT_AV_PAGE_API } from './av-page-api.js';
import { withTimeout } from './finalize-progress.js';

const RECORDER_STOP_TIMEOUT_MS = 45_000;

/**
 * @param {import('playwright').Page} page
 * @param {import('./action-log.js').ActionLog} log
 * @param {{ fps?: number; outDir: string; baseName: string; mode?: 'fixture' | 'tab' | 'game-canvas' }} opts
 */
export async function recordBrowserAv(page, log, opts) {
  const { fps = 60, outDir, baseName, mode = 'fixture' } = opts;
  fs.mkdirSync(outDir, { recursive: true });

  const webmPath = path.join(outDir, `${baseName}.webm`);
  const mp4Path = path.join(outDir, `${baseName}.mp4`);
  const writer = await attachChunkWriter(page, webmPath);

  page.setDefaultTimeout(600_000);

  log.log('browser_record_start', { fps, mode });

  let startInfo;
  if (mode === 'tab') {
    startInfo = await page.evaluate(async (f) => window.GamePilotAv.startTabCapture(f), fps);
  } else if (mode === 'game-canvas') {
    startInfo = await page.evaluate(async (f) => window.GamePilotAv.startGameCanvasCapture(f), fps);
  } else {
    startInfo = await page.evaluate(async (f) => window.GamePilotFixture.startRecording(f), fps);
  }

  return createRecorderHandle({
    page,
    log,
    writer,
    webmPath,
    mp4Path,
    mode,
    startInfo,
    fps,
  });
}

/**
 * @param {object} ctx
 */
function createRecorderHandle(ctx) {
  const { page, log, writer, webmPath, mp4Path, mode, fps } = ctx;

  return {
    startInfo: ctx.startInfo,
    async stop() {
      let result;
      try {
        const stopEval =
          mode === 'tab' || mode === 'game-canvas'
            ? page.evaluate(() => window.GamePilotAv.stopActive(), null, { timeout: RECORDER_STOP_TIMEOUT_MS + 5_000 })
            : page.evaluate(() => window.GamePilotFixture.stopRecording(), null, {
                timeout: RECORDER_STOP_TIMEOUT_MS + 5_000,
              });
        result = await withTimeout(stopEval, RECORDER_STOP_TIMEOUT_MS, 'MediaRecorder stop');
      } catch (e) {
        try {
          if (mode === 'tab' || mode === 'game-canvas') {
            await page.evaluate(() => window.GamePilotAv.abortActive()).catch(() => {});
          } else {
            await page.evaluate(() => window.GamePilotFixture.abortRecording()).catch(() => {});
          }
        } catch {
          /* ignore */
        }
        await writer.closeWriter().catch(() => {});
        throw e;
      }

      await page.waitForTimeout(200);
      if (result.streamed || result.streamedLive || writer.streamedBytes > 0) {
        await writer.closeWriter();
      } else if (result.bytes?.length) {
        fs.writeFileSync(webmPath, Buffer.from(result.bytes));
      } else {
        await writer.closeWriter();
      }

      const sizeBytes = fs.existsSync(webmPath) ? fs.statSync(webmPath).size : 0;
      log.log('browser_record_stopped', {
        webmPath,
        mimeType: result.mimeType,
        inPageDurationMs: result.durationMs,
        chunkCount: result.chunkCount ?? writer.chunkCount,
        sizeBytes: result.sizeBytes ?? sizeBytes,
        streamed: !!(result.streamed || result.streamedLive || writer.streamedBytes > 0),
      });

      return {
        webmPath,
        mp4Path,
        sizeBytes,
        async finalizeMp4() {
          return finalizeRecordingMp4(webmPath, mp4Path, log, { targetFps: fps });
        },
      };
    },
    async pause() {
      const state =
        mode === 'tab' || mode === 'game-canvas'
          ? await page.evaluate(() => window.GamePilotAv.pauseActive())
          : await page.evaluate(() => window.GamePilotFixture.pauseRecording());
      log.log('browser_record_paused', state);
      return state;
    },
    async resume() {
      const state =
        mode === 'tab' || mode === 'game-canvas'
          ? await page.evaluate(() => window.GamePilotAv.resumeActive())
          : await page.evaluate(() => window.GamePilotFixture.resumeRecording());
      log.log('browser_record_resumed', state);
      return state;
    },
    async abort() {
      try {
        if (mode === 'tab' || mode === 'game-canvas') {
          await page.evaluate(() => window.GamePilotAv.abortActive()).catch(() => {});
        } else {
          await page.evaluate(() => window.GamePilotFixture.abortRecording()).catch(() => {});
          await page.waitForTimeout(400);
        }
      } finally {
        await writer.closeWriter().catch(() => {});
        log.log('browser_record_aborted');
      }
    },
  };
}

/**
 * @param {string} webmPath
 * @param {string} mp4Path
 * @param {import('./action-log.js').ActionLog} log
 */
async function waitForWebm(webmPath, minBytes = 256, attempts = 30) {
  for (let i = 0; i < attempts; i++) {
    if (fs.existsSync(webmPath) && fs.statSync(webmPath).size >= minBytes) {
      return fs.statSync(webmPath).size;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return fs.existsSync(webmPath) ? fs.statSync(webmPath).size : 0;
}

/**
 * @param {string} webmPath
 * @param {string} mp4Path
 * @param {import('./action-log.js').ActionLog} log
 * @param {{ targetFps?: number }} [opts]
 */
export async function finalizeRecordingMp4(webmPath, mp4Path, log, opts = {}) {
  const targetFps = opts.targetFps ?? 60;
  const webmBytes = await waitForWebm(webmPath);
  if (webmBytes < 256) {
    if (fs.existsSync(mp4Path)) fs.unlinkSync(mp4Path);
    const err = 'webm missing or too small';
    log.log('mp4_skipped', { error: err });
    return { webmPath, mp4Path: null, mp4Error: err, probeWebm: null, probeMp4: null, valid: false };
  }

  let preservedExisting = null;
  if (fs.existsSync(mp4Path)) {
    preservedExisting = await validateRecordingOutput(mp4Path);
    if (!preservedExisting.valid) preservedExisting = null;
  }

  const analysis = await analyzeWebmTranscode(webmPath, { targetFps });
  const timeoutMs = computeTranscodeTimeoutMs(analysis.durationSec, {
    needsFpsNormalize: analysis.needsFpsNormalize,
  });
  log.log('mp4_transcode_plan', {
    durationSec: analysis.durationSec,
    tbr: analysis.tbr,
    needsFpsNormalize: analysis.needsFpsNormalize,
    targetFps: analysis.targetFps,
    timeoutMs,
    legitimateFrameEstimate: analysis.legitimateFrameEstimate,
    inflatedDecodeEstimate: analysis.inflatedDecodeEstimate,
  });

  let mp4Error = null;
  let probeMp4 = null;
  let transcodeAnalysis = analysis;
  try {
    const result = await transcodeToMp4Atomic(webmPath, mp4Path, {
      reencode: true,
      targetFps,
      timeoutMs,
      analysis,
    });
    probeMp4 = result.probe;
    transcodeAnalysis = result.analysis ?? analysis;
  } catch (e) {
    mp4Error = e instanceof Error ? e.message : String(e);
    log.log('mp4_transcode_failed', { error: mp4Error });
    if (preservedExisting) {
      probeMp4 = preservedExisting.probe;
      log.log('mp4_preserved_existing', { path: mp4Path, transcodeError: mp4Error });
      mp4Error = null;
    } else if (fs.existsSync(mp4Path)) {
      const post = await validateRecordingOutput(mp4Path);
      if (!post.valid) fs.unlinkSync(mp4Path);
    }
  }

  const probeWebm = { ...(analysis.webmHeader ?? (await probeMedia(webmPath))), streamDurationSec: analysis.durationSec };
  const valid = !!probeMp4 && !mp4Error;

  return {
    webmPath,
    mp4Path: valid ? mp4Path : null,
    mp4Error,
    probeWebm,
    probeMp4,
    transcodeAnalysis,
    valid,
  };
}