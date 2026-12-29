/**
 * P2 human gameplay experience session lifecycle and artifacts.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ActionLog } from './action-log.js';
import {
  launchBrowserSession,
  closeBrowserSafe,
  installCaptureApis,
} from './browser-session.js';
import { waitForGameReady } from './game-readiness.js';
import { assertRecordingDependencies } from './dependencies.js';
import { reportFinalizePhase } from './finalize-progress.js';
import { recordBrowserAv } from './browser-recorder.js';
import { startStaticServer, waitForServer } from './recording-run.js';
import {
  startHumanInputCapture,
  stopHumanInputCapture,
  rearmHumanInputAfterNavigation,
} from './human-input-capture.js';
import {
  createObservationWriter,
  startPeriodicObservationAnchors,
} from './observation-capture.js';
import { materializeObservationFramesFromRecording } from './recording-observations.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

/**
 * @param {object} meta
 */
export function createSessionId() {
  return `sess-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

function markersPath(sessionDir) {
  return path.join(sessionDir, 'markers.jsonl');
}

function writeMarker(sessionDir, log, { label, elapsedMs, sessionMs }) {
  const row = {
    ts: new Date().toISOString(),
    elapsedMs,
    sessionMs: sessionMs ?? null,
    label,
  };
  fs.appendFileSync(markersPath(sessionDir), `${JSON.stringify(row)}\n`, 'utf8');
  log.log('marker', row);
  return row;
}

function persistSessionJson(sessionDir, session) {
  fs.writeFileSync(path.join(sessionDir, 'session.json'), JSON.stringify(session, null, 2));
}

function writeSessionSummary(sessionDir, session) {
  const lines = [
    '# GamePilot Experience Session Summary',
    '',
    `**Session ID:** ${session.sessionId}`,
    `**Game:** ${session.gameName || '—'} (${session.gameUrl})`,
    `**Started:** ${session.startedAt}`,
    `**Ended:** ${session.endedAt || '—'}`,
    `**Duration:** ${session.recordingDurationSec ?? '—'}s`,
    '',
    '## Objectives',
    session.objectives || '_none_',
    '',
    '## Instructions',
    session.instructions || '_none_',
    '',
    '## Counts',
    `- Human inputs: ${session.inputEventCount ?? 0}`,
    `- Observations: ${session.observationCount ?? 0}`,
    `- Markers: ${session.markerCount ?? 0}`,
    '',
    '## Status',
    `- Recording: ${session.recordingStatus}`,
    `- Errors: ${(session.errors || []).join('; ') || 'none'}`,
    '',
    '## Artifacts',
    '- `gameplay.mp4` — synced gameplay video',
    '- `actions.jsonl` — input + lifecycle timeline',
    '- `observations.jsonl` — screenshot metadata',
    '- `markers.jsonl` — manual event markers',
    '- `screenshots/` — PNG frames',
  ];
  fs.writeFileSync(path.join(sessionDir, 'session-summary.md'), lines.join('\n'), 'utf8');
}

/**
 * @param {object} opts
 */
export async function runExperienceSession(opts) {
  const {
    gameUrl,
    gameName = null,
    objectives = '',
    instructions = '',
    width = 1280,
    height = 720,
    fps = 30,
    captureMode = 'fixture',
    headless = false,
    port = 8765,
    serveRoot = null,
    requireFixture = false,
    sessionDir = path.join(REPO_ROOT, 'sessions', createSessionId()),
    screenshotIntervalMs = 30_000,
    actionObservationMinIntervalMs = 3000,
    livePageObservations = false,
    commandController = null,
    automationFn = null,
    runDurationMs = null,
    deferRecordingUntilStart = false,
  } = opts;

  fs.mkdirSync(sessionDir, { recursive: true });
  const screenshotsDir = path.join(sessionDir, 'screenshots');
  fs.mkdirSync(screenshotsDir, { recursive: true });
  const markersFile = markersPath(sessionDir);
  if (!fs.existsSync(markersFile)) fs.writeFileSync(markersFile, '', 'utf8');

  const sessionId = path.basename(sessionDir);
  const session = {
    sessionId,
    phase: 'P2',
    gameUrl,
    gameName,
    objectives,
    instructions,
    startedAt: new Date().toISOString(),
    endedAt: null,
    viewport: { width, height },
    fps,
    captureMode,
    browser: { headless },
    pauseIntervals: [],
    recordingStatus: 'pending',
    errors: [],
    limitations: [],
    inputEventCount: 0,
    observationCount: 0,
    markerCount: 0,
    recordingDurationSec: null,
    observationPolicy: livePageObservations ? 'live_page_screenshot' : 'recording_extract',
    startupMode: deferRecordingUntilStart ? 'decoupled' : 'immediate',
  };

  /** @type {Array<{ elapsedMs: number; sessionMs?: number; reason: string; actionType?: string }>} */
  const observationAnchors = [];
  let lastActionObservationMs = -Infinity;

  const actionsPath = path.join(sessionDir, 'actions.jsonl');
  const observationsPath = path.join(sessionDir, 'observations.jsonl');
  const log = new ActionLog(actionsPath);
  const obs = createObservationWriter(observationsPath);
  log.log('session_start', { sessionId, gameUrl, objectives, instructions, captureMode });

  const cliLog = (msg) => {
    console.log(msg);
    log.log('cli_status', { message: msg });
  };

  await assertRecordingDependencies({ label: 'Teach Mode' });

  const server = serveRoot || requireFixture ? startStaticServer(port, serveRoot) : null;
  let browser;
  let context;
  let page;
  let recorder;
  let stopPeriodic = null;
  let recordingPerfAnchor = null;
  let pausedAt = null;
  let recordingWallT0 = null;
  let recordingStarted = false;
  /** @type {((frame: import('playwright').Frame) => void) | null} */
  let onMainFrameNavigated = null;

  const getElapsedMs = () => Date.now() - log.t0;
  const getObservationElapsedMs = () =>
    recordingWallT0 == null ? getElapsedMs() : Date.now() - recordingWallT0;

  try {
    if (server) await waitForServer(port);

    const captureScriptsAtLaunch = !deferRecordingUntilStart;
    const sessionLaunch = await launchBrowserSession({
      width,
      height,
      gameUrl,
      outDir: sessionDir,
      headless,
      requireFixture,
      injectTabCapture: captureScriptsAtLaunch && (captureMode === 'tab' || captureMode === 'game-canvas'),
      // Passive input API only (no listeners until startCapture). Safe at launch; avoids P2.3 getDisplayMedia freeze.
      injectHumanInput: true,
    });
    browser = sessionLaunch.browser;
    context = sessionLaunch.context;
    page = sessionLaunch.page;

    session.browser.userAgent = await page.evaluate(() => navigator.userAgent);

    if (deferRecordingUntilStart) {
      session.recordingStatus = 'awaiting_start';
      cliLog('Browser open — no recording yet. Navigate the game, then type start when ready.');
      persistSessionJson(sessionDir, session);
    } else {
      const readiness = await waitForGameReady(page, {
        requireFixture,
        onProgress: cliLog,
      });
      session.gameReadiness = readiness;
      if (!readiness.ready) {
        session.limitations.push(`game_readiness:${readiness.signal}`);
      }
      persistSessionJson(sessionDir, session);
    }

    const onSignificantAction = async (entry) => {
      session.inputEventCount++;
      const elapsedMs = getObservationElapsedMs();
      if (elapsedMs - lastActionObservationMs < actionObservationMinIntervalMs) return;
      lastActionObservationMs = elapsedMs;
      observationAnchors.push({
        elapsedMs,
        sessionMs: entry.sessionMs,
        reason: 'significant_action',
        actionType: entry.type,
      });
    };

    const beginRecording = async () => {
      if (recordingStarted) return;
      recordingStarted = true;
      recordingWallT0 = Date.now();
      log.log('recording_start', { wallElapsedMs: getElapsedMs(), captureMode });

      await installCaptureApis(context, page);

      if (captureMode === 'tab' || captureMode === 'game-canvas') {
        cliLog('Accept the browser share prompt for this tab (audio on), then play.');
      }

      if (captureMode === 'game-canvas') {
        await page.waitForTimeout(500);
        await page.mouse.click(Math.round(width / 2), Math.round(height * 0.62));
      }

      recorder = await recordBrowserAv(page, log, {
        fps,
        outDir: sessionDir,
        baseName: 'browser-av',
        mode: captureMode,
      });

      recordingPerfAnchor = await startHumanInputCapture(page, log, onSignificantAction);
      log.log('recording_anchor', {
        recordingPerfAnchor,
        wallElapsedMs: getElapsedMs(),
        recordingElapsedMs: getObservationElapsedMs(),
      });

      onMainFrameNavigated = async (frame) => {
        if (frame !== page.mainFrame() || !recordingStarted || recordingPerfAnchor == null) return;
        await rearmHumanInputAfterNavigation(page, log, recordingPerfAnchor);
      };
      page.on('framenavigated', onMainFrameNavigated);

      session.recordingStatus = 'recording';
      persistSessionJson(sessionDir, session);

      stopPeriodic = startPeriodicObservationAnchors({
        intervalMs: screenshotIntervalMs,
        getElapsedMs: getObservationElapsedMs,
        onAnchor: (elapsedMs) => {
          observationAnchors.push({ elapsedMs, reason: 'periodic' });
        },
      });
    };

    if (!deferRecordingUntilStart) {
      await beginRecording();
    }

    const cancelBeforeRecord = async () => {
      session.recordingStatus = 'cancelled';
      session.endedAt = new Date().toISOString();
      session.recordingDurationSec = Math.round((Date.now() - log.t0) / 10) / 100;
      log.log('session_cancelled', { beforeRecording: true });
      cliLog('Session cancelled (no recording started).');
      persistSessionJson(sessionDir, session);
      writeSessionSummary(sessionDir, session);
    };

    const finalizeRecording = async () => {
      if (!recordingStarted || !recorder) {
        await cancelBeforeRecord();
        return;
      }
      const tStop0 = Date.now();
      if (stopPeriodic) stopPeriodic();
      stopPeriodic = null;
      reportFinalizePhase('stopping_input', { log: cliLog });
      if (onMainFrameNavigated) {
        page.off('framenavigated', onMainFrameNavigated);
        onMainFrameNavigated = null;
      }
      await stopHumanInputCapture(page, log);
      session.recordingStatus = 'stopping';
      persistSessionJson(sessionDir, session);

      reportFinalizePhase('stopping_recorder', { log: cliLog });
      const tRec0 = Date.now();
      const stopped = await recorder.stop();
      const recorderStopMs = Date.now() - tRec0;
      cliLog(`MediaRecorder finalize: ${recorderStopMs}ms`);
      log.log('recorder_finalize_ms', { recorderStopMs });

      reportFinalizePhase('closing_webm', { log: cliLog });
      log.log('gameplay_webm', { path: stopped.webmPath, bytes: stopped.sizeBytes });

      reportFinalizePhase('transcoding', { log: cliLog });
      const tFf0 = Date.now();
      const av = await stopped.finalizeMp4();
      const transcodeMs = Date.now() - tFf0;
      cliLog(`FFmpeg transcode: ${transcodeMs}ms`);
      log.log('transcode_finalize_ms', { transcodeMs, totalStopMs: Date.now() - tStop0 });

      let gameplayMp4 = null;
      if (av.valid && av.mp4Path) {
        gameplayMp4 = path.join(sessionDir, 'gameplay.mp4');
        fs.copyFileSync(av.mp4Path, gameplayMp4);
        session.outputs = { gameplayMp4, webm: stopped.webmPath, probe: av.probeMp4 };
      } else {
        session.errors.push(av.mp4Error || 'mp4 validation failed');
        if (fs.existsSync(stopped.webmPath)) {
          session.outputs = { ...(session.outputs || {}), webm: stopped.webmPath, recoverableWebm: stopped.webmPath };
          cliLog(`Recording preserved at ${stopped.webmPath}`);
        }
      }
      session.recordingStatus = av.valid ? 'completed' : fs.existsSync(stopped.webmPath) ? 'partial' : 'failed';

      const extractVideo = gameplayMp4 && fs.existsSync(gameplayMp4) ? gameplayMp4 : stopped.webmPath;
      if (extractVideo && fs.existsSync(extractVideo) && observationAnchors.length > 0) {
        reportFinalizePhase('observations', { log: cliLog });
        if (cliLog) cliLog('Extracting observation frames from recording (no live page screenshots)…');
        obs.reset();
        observationAnchors.sort((a, b) => a.elapsedMs - b.elapsedMs);
        const mat = await materializeObservationFramesFromRecording({
          videoPath: extractVideo,
          screenshotsDir,
          anchors: observationAnchors,
          obs,
          log,
        });
        session.observationMaterialize = mat;
        session.observationCount = obs.count();
        cliLog(`Observation frames extracted: ${mat.extracted}/${observationAnchors.length}`);
        log.log('observation_materialize', mat);
      }
    };

    if (commandController) {
      await commandController({
        page,
        log,
        session,
        sessionDir,
        mark: (label) => {
          if (!recordingStarted) {
            cliLog('Recording not started — mark ignored. Type start first.');
            return Promise.resolve();
          }
          session.markerCount++;
          const elapsedMs = getObservationElapsedMs();
          const row = writeMarker(sessionDir, log, { label, elapsedMs });
          observationAnchors.push({
            elapsedMs,
            reason: 'marker',
            actionType: row.label,
          });
          return Promise.resolve();
        },
        start: beginRecording,
        pause: async () => {
          if (!recordingStarted || !recorder) {
            cliLog('Recording not started.');
            return;
          }
          if (pausedAt != null) return;
          pausedAt = getObservationElapsedMs();
          await recorder.pause();
          session.recordingStatus = 'paused';
          persistSessionJson(sessionDir, session);
        },
        resume: async () => {
          if (!recordingStarted || !recorder) return;
          if (pausedAt == null) return;
          session.pauseIntervals.push({ fromMs: pausedAt, toMs: getObservationElapsedMs() });
          pausedAt = null;
          await recorder.resume();
          session.recordingStatus = 'recording';
          persistSessionJson(sessionDir, session);
        },
        stop: finalizeRecording,
        isRecording: () => recordingStarted,
      });
    } else if (automationFn) {
      await automationFn(page, log, runDurationMs);
      if (runDurationMs != null) {
        const remaining = runDurationMs - (Date.now() - log.t0);
        if (remaining > 0) await page.waitForTimeout(remaining);
      }
      await finalizeRecording();
    } else if (runDurationMs != null) {
      await page.waitForTimeout(runDurationMs);
      await finalizeRecording();
    } else {
      throw new Error('Experience session requires commandController, automationFn, or runDurationMs');
    }

    if (pausedAt != null) {
      session.pauseIntervals.push({ fromMs: pausedAt, toMs: getElapsedMs() });
      pausedAt = null;
    }

    session.inputEventCount = log.entries.filter((e) => e.action === 'human_input').length;
    session.observationCount = obs.count();
    session.endedAt = new Date().toISOString();
    session.recordingDurationSec = Math.round((Date.now() - log.t0) / 10) / 100;
    session.actionLog = log.summary();
    persistSessionJson(sessionDir, session);
    writeSessionSummary(sessionDir, session);

    const okStatuses = ['completed'];
    return {
      ok: session.errors.length === 0 && okStatuses.includes(session.recordingStatus),
      sessionDir,
      session,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    session.errors.push(msg);
    session.recordingStatus = 'error';
    session.endedAt = new Date().toISOString();
    persistSessionJson(sessionDir, session);
    writeSessionSummary(sessionDir, session);
    try {
      if (recorder) await recorder.abort();
    } catch {
      /* ignore */
    }
    return { ok: false, sessionDir, session, error: msg };
  } finally {
    reportFinalizePhase('cleanup', { log: (msg) => console.log(msg) });
    if (browser && context) await closeBrowserSafe(browser, context);
    if (server) server.kill();
  }
}

export { REPO_ROOT };