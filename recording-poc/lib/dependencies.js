import fs from 'node:fs';
import { chromium } from 'playwright';
import { getFfmpegPath } from './ffmpeg.js';

/**
 * @returns {{ ok: boolean; errors: string[]; hints: string[] }}
 */
export async function checkRecordingDependencies() {
  const errors = [];
  const hints = [];

  try {
    getFfmpegPath();
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
    hints.push('Run npm install in the GamePilotAI repo (ffmpeg-static).');
  }

  try {
    const exe = chromium.executablePath();
    if (!exe || !fs.existsSync(exe)) {
      errors.push(`Playwright Chromium missing at ${exe || '(unknown path)'}`);
      hints.push('Run: npx playwright install chromium');
    }
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
    hints.push('Run: npx playwright install chromium');
  }

  return { ok: errors.length === 0, errors, hints };
}

/**
 * @param {{ label?: string }} [opts]
 */
export async function assertRecordingDependencies(opts = {}) {
  const label = opts.label ? `[${opts.label}] ` : '';
  const check = await checkRecordingDependencies();
  if (!check.ok) {
  const lines = [
      `${label}Recording dependencies missing:`,
      ...check.errors.map((e) => `  - ${e}`),
      ...check.hints.map((h) => `  → ${h}`),
    ];
    throw new Error(lines.join('\n'));
  }
  return check;
}