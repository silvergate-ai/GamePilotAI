import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import fs from 'node:fs';

/** @returns {string} */
export function getFfmpegPath() {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
    throw new Error('ffmpeg-static binary not available');
  }
  return ffmpegPath;
}

/**
 * @param {string} input
 * @param {string} output
 * @param {{ reencode?: boolean }} [opts]
 */
export function transcodeToMp4(input, output, opts = {}) {
  const ffmpeg = getFfmpegPath();
  const args = ['-y', '-i', input, '-f', 'mp4'];
  if (opts.reencode) {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-c', 'copy');
  }
  args.push('-movflags', '+faststart', output);

  const timeoutMs = opts.timeoutMs ?? 180_000;

  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      try {
        proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      reject(new Error(`ffmpeg transcoding timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (killed) return;
      if (code === 0) resolve({ stderr });
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-2000)}`));
    });
  });
}

/**
 * Write to temp file, probe, then rename — never leaves corrupt MP4 at final path.
 * @param {string} input
 * @param {string} output
 * @param {{ reencode?: boolean }} [opts]
 */
export async function transcodeToMp4Atomic(input, output, opts = {}) {
  const tmp = output.replace(/\.mp4$/i, '') + '.transcoding.mp4';
  if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  try {
    await transcodeToMp4(input, tmp, opts);
    const validation = await validateRecordingOutput(tmp);
    if (!validation.valid) {
      fs.unlinkSync(tmp);
      throw new Error(validation.errors.join('; '));
    }
    if (fs.existsSync(output)) fs.unlinkSync(output);
    fs.renameSync(tmp, output);
    return validation.probe;
  } catch (e) {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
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
      const fpsMatch = stderr.match(/(\d+(?:\.\d+)?)\s*fps/);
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