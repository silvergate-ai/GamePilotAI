import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import fs from 'node:fs';

const DEFAULT_TRANSCODE_TIMEOUT_MS = 180_000;
const MIN_TRANSCODE_TIMEOUT_MS = 120_000;
const MAX_TRANSCODE_TIMEOUT_MS = 600_000;
/** Abnormal WebM timebase (e.g. Chrome tab capture reporting 1k tbr). */
const ABNORMAL_TBR_THRESHOLD = 250;

/** @returns {string} */
export function getFfmpegPath() {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
    throw new Error('ffmpeg-static binary not available');
  }
  return ffmpegPath;
}

/**
 * @param {string} token e.g. `1k`, `60`, `29.97`
 */
export function parseFfmpegRateToken(token) {
  if (!token) return null;
  const s = String(token).trim().toLowerCase();
  if (s.endsWith('k')) {
    const n = parseFloat(s.slice(0, -1));
    return Number.isFinite(n) ? n * 1000 : null;
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {string} clock `H:MM:SS.cs`
 */
export function parseFfmpegClock(clock) {
  const m = String(clock).trim().match(/^(\d+):(\d+):([\d.]+)$/);
  if (!m) return null;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

/**
 * Duration from stream copy (authoritative for WebM when container Duration is N/A).
 * @param {string} filePath
 */
export function probeStreamDurationSec(filePath) {
  const ffmpeg = getFfmpegPath();
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-v', 'error', '-stats', '-i', filePath, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'];
    const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', () => {
      const times = [...stderr.matchAll(/time=(\d+:\d+:\d+(?:\.\d+)?)/g)];
      const last = times.at(-1);
      resolve(last ? parseFfmpegClock(last[1]) : null);
    });
    proc.on('error', reject);
  });
}

function waitForProcessClose(proc) {
  return new Promise((resolve) => {
    if (proc.exitCode !== null) {
      resolve(proc.exitCode ?? 1);
      return;
    }
    const done = (code) => resolve(code ?? 1);
    proc.once('close', done);
    proc.once('error', () => done(1));
  });
}

function killFfmpegProcess(proc) {
  if (!proc?.pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/t', '/f'], { stdio: 'ignore' });
    } else {
      proc.kill('SIGKILL');
    }
  } catch {
    try {
      proc.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
}

/**
 * @param {string} path
 * @param {{ retries?: number; delayMs?: number }} [opts]
 */
export async function safeUnlink(path, opts = {}) {
  const { retries = 10, delayMs = 300 } = opts;
  for (let i = 0; i < retries; i++) {
    try {
      if (fs.existsSync(path)) fs.unlinkSync(path);
      return;
    } catch (e) {
      const code = e && typeof e === 'object' && 'code' in e ? e.code : null;
      if (i === retries - 1 || !['EBUSY', 'EPERM', 'EACCES'].includes(code)) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/**
 * @param {number | null | undefined} durationSec
 * @param {{ needsFpsNormalize?: boolean }} [hints]
 */
export function computeTranscodeTimeoutMs(durationSec, hints = {}) {
  const floor = MIN_TRANSCODE_TIMEOUT_MS;
  const cap = MAX_TRANSCODE_TIMEOUT_MS;
  if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0) {
    return DEFAULT_TRANSCODE_TIMEOUT_MS;
  }
  const msPerSec = hints.needsFpsNormalize ? 1_200 : 4_000;
  const slackMs = hints.needsFpsNormalize ? 45_000 : 90_000;
  return Math.min(cap, Math.max(floor, Math.round(durationSec * msPerSec + slackMs)));
}

/**
 * Detect inflated decode work from abnormal WebM timestamps (tab capture 1k tbr).
 * @param {string} input
 * @param {{ targetFps?: number }} [opts]
 */
export async function analyzeWebmTranscode(input, opts = {}) {
  const targetFps = opts.targetFps ?? 60;
  const header = await probeMedia(input);
  const streamDurationSec = await probeStreamDurationSec(input);
  const durationSec = streamDurationSec ?? header.durationSec;
  const tbr = header.tbr;
  const needsFpsNormalize = tbr != null && tbr >= ABNORMAL_TBR_THRESHOLD;
  const nominalFps = needsFpsNormalize ? targetFps : (header.fps ?? targetFps);
  const legitimateFrameEstimate =
    durationSec != null && nominalFps ? Math.round(durationSec * nominalFps) : null;
  const inflatedDecodeEstimate =
    needsFpsNormalize && durationSec != null && tbr != null
      ? Math.round(durationSec * tbr)
      : null;

  return {
    durationSec,
    tbr,
    headerFps: header.fps,
    webmHeader: header,
    needsFpsNormalize,
    targetFps: needsFpsNormalize ? targetFps : null,
    videoFilter: needsFpsNormalize ? `fps=${targetFps}` : null,
    legitimateFrameEstimate,
    inflatedDecodeEstimate,
    duplicateFrameInflation:
      needsFpsNormalize && legitimateFrameEstimate != null && inflatedDecodeEstimate != null
        ? Math.max(0, inflatedDecodeEstimate - legitimateFrameEstimate)
        : null,
  };
}

/**
 * @param {string} input
 * @param {string} output
 * @param {{ reencode?: boolean; timeoutMs?: number; videoFilter?: string | null; analysis?: ReturnType<typeof analyzeWebmTranscode> extends Promise<infer T> ? T : never }} [opts]
 */
export function transcodeToMp4(input, output, opts = {}) {
  const ffmpeg = getFfmpegPath();
  const args = ['-y', '-i', input];
  const videoFilter = opts.videoFilter ?? opts.analysis?.videoFilter ?? null;
  if (videoFilter) args.push('-vf', videoFilter);
  args.push('-f', 'mp4');
  if (opts.reencode) {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-c', 'copy');
  }
  args.push('-movflags', '+faststart', output);

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TRANSCODE_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let killed = false;
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(async () => {
      killed = true;
      const err = new Error(`ffmpeg transcoding timed out after ${timeoutMs}ms`);
      killFfmpegProcess(proc);
      await waitForProcessClose(proc);
      finish(reject, err);
    }, timeoutMs);

    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      if (killed) return;
      if (code === 0) finish(resolve, { stderr });
      else finish(reject, new Error(`ffmpeg exited ${code}: ${stderr.slice(-2000)}`));
    });
    proc.on('error', (err) => finish(reject, err));
  });
}

/**
 * Write to temp file, probe, then rename — never leaves corrupt MP4 at final path.
 * @param {string} input
 * @param {string} output
 * @param {{ reencode?: boolean; targetFps?: number; timeoutMs?: number; analysis?: Awaited<ReturnType<typeof analyzeWebmTranscode>> }} [opts]
 */
export async function transcodeToMp4Atomic(input, output, opts = {}) {
  const tmp = output.replace(/\.mp4$/i, '') + '.transcoding.mp4';
  await safeUnlink(tmp).catch(() => {});

  let analysis = opts.analysis ?? null;
  if (opts.reencode && !analysis) {
    analysis = await analyzeWebmTranscode(input, { targetFps: opts.targetFps });
  }
  const transcodeOpts = {
    ...opts,
    analysis: analysis ?? undefined,
    videoFilter: opts.videoFilter ?? analysis?.videoFilter ?? undefined,
    timeoutMs:
      opts.timeoutMs
      ?? (analysis ? computeTranscodeTimeoutMs(analysis.durationSec, { needsFpsNormalize: analysis.needsFpsNormalize }) : DEFAULT_TRANSCODE_TIMEOUT_MS),
  };

  try {
    await transcodeToMp4(input, tmp, transcodeOpts);
    const validation = await validateRecordingOutput(tmp);
    if (!validation.valid) {
      await safeUnlink(tmp);
      throw new Error(validation.errors.join('; '));
    }
    if (fs.existsSync(output)) await safeUnlink(output);
    fs.renameSync(tmp, output);
    return { probe: validation.probe, analysis, validation };
  } catch (e) {
    await safeUnlink(tmp).catch(() => {});
    throw e;
  }
}

/**
 * @param {string} filePath
 */
export function probeMedia(filePath) {
  const ffmpeg = getFfmpegPath();
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-i', filePath, '-f', 'null', '-'];
    const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', () => {
      const durationMatch = stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
      const videoMatch = stderr.match(/Video: ([^\n]+)/);
      const audioMatch = stderr.match(/Audio: ([^\n]+)/);
      const fpsMatch = stderr.match(/,\s*(\d+(?:\.\d+)?)\s*fps/i);
      const tbrMatch = stderr.match(/,\s*(\d+(?:\.\d+)?k?)\s*tbr/i);
      const resMatch = stderr.match(/,\s*(\d{2,5})x(\d{2,5})[\s,\[]/);
      let durationSec = null;
      if (durationMatch) {
        durationSec =
          parseInt(durationMatch[1], 10) * 3600
          + parseInt(durationMatch[2], 10) * 60
          + parseFloat(durationMatch[3]);
      }
      resolve({
        durationSec,
        video: videoMatch ? videoMatch[1].trim() : null,
        audio: audioMatch ? audioMatch[1].trim() : null,
        fps: fpsMatch ? parseFloat(fpsMatch[1]) : null,
        tbr: tbrMatch ? parseFfmpegRateToken(tbrMatch[1]) : null,
        width: resMatch ? parseInt(resMatch[1], 10) : null,
        height: resMatch ? parseInt(resMatch[2], 10) : null,
        stderrTail: stderr.slice(-1500),
      });
    });
    proc.on('error', reject);
  });
}

/**
 * @param {string} mp4Path
 * @param {{ minDurationSec?: number; minAudioBitrateKbps?: number }} [rules]
 */
export async function validateRecordingOutput(mp4Path, rules = {}) {
  const { minDurationSec = 0.5, minAudioBitrateKbps = 8 } = rules;
  const errors = [];
  if (!fs.existsSync(mp4Path)) {
    return { valid: false, errors: ['mp4 missing'], probe: null };
  }
  const size = fs.statSync(mp4Path).size;
  if (size < 1024) errors.push(`mp4 too small (${size} bytes)`);

  const probe = await probeMedia(mp4Path);
  if (!probe.video) errors.push('no video stream');
  else if (!/h264|avc1/i.test(probe.video)) errors.push('video not H.264');
  if (!probe.audio) errors.push('no audio stream');
  else if (!/aac|mp4a/i.test(probe.audio)) errors.push('audio not AAC');

  if (probe.durationSec != null && probe.durationSec < minDurationSec) {
    errors.push(`duration too short (${probe.durationSec}s)`);
  }

  const audioBr = probe.audio?.match(/(\d+)\s*kb\/s/i);
  if (audioBr && parseInt(audioBr[1], 10) < minAudioBitrateKbps) {
    errors.push(`audio bitrate low (${audioBr[1]} kb/s) — possible silence`);
  }

  try {
    const vol = await measureMeanVolume(mp4Path);
    if (vol.meanDb != null && vol.meanDb < -55) {
      errors.push(`audio very quiet (mean ${vol.meanDb} dB)`);
    }
    probe.audioMeanDb = vol.meanDb;
    probe.audioMaxDb = vol.maxDb;
  } catch {
    /* volumedetect optional */
  }

  return { valid: errors.length === 0, errors, probe };
}

/**
 * @param {string} filePath
 */
function measureMeanVolume(filePath) {
  const ffmpeg = getFfmpegPath();
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-i', filePath, '-af', 'volumedetect', '-f', 'null', '-'];
    const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      if (code !== 0 && !stderr.includes('mean_volume')) {
        reject(new Error(stderr.slice(-500)));
        return;
      }
      const mean = stderr.match(/mean_volume:\s*([-\d.]+)\s*dB/);
      const max = stderr.match(/max_volume:\s*([-\d.]+)\s*dB/);
      resolve({
        meanDb: mean ? parseFloat(mean[1]) : null,
        maxDb: max ? parseFloat(max[1]) : null,
      });
    });
  });
}