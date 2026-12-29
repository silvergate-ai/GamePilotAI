/**
 * Single recording run: browser automation + in-browser A/V.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeRecordingRun } from './lib/recording-run.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    width: 1280,
    height: 720,
    fps: 30,
    durationSec: 30,
    headless: true,
    port: 8765,
    url: null,
    capture: 'fixture',
    outDir: path.join(REPO_ROOT, 'recordings', `run-${Date.now()}`),
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--w') opts.width = parseInt(argv[++i], 10);
    else if (a === '--h') opts.height = parseInt(argv[++i], 10);
    else if (a === '--fps') opts.fps = parseInt(argv[++i], 10);
    else if (a === '--duration') opts.durationSec = parseFloat(argv[++i]);
    else if (a === '--headed') opts.headless = false;
    else if (a === '--out') opts.outDir = path.resolve(argv[++i]);
    else if (a === '--port') opts.port = parseInt(argv[++i], 10);
    else if (a === '--url') opts.url = argv[++i];
    else if (a === '--capture') opts.capture = argv[++i];
    else if (a === '--no-playwright-video') { /* legacy, ignored */ }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv);
  const requireFixture = !opts.url;
  const gameUrl = opts.url ?? `http://127.0.0.1:${opts.port}/?fps=${opts.fps}`;

  const result = await executeRecordingRun({
    outDir: opts.outDir,
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    durationSec: opts.durationSec,
    gameUrl,
    requireFixture,
    captureMode: opts.capture,
    headless: opts.headless,
    port: opts.port,
  });

  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

main();