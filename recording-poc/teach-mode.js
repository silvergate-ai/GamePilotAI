/**
 * Teach Mode — local CLI for human gameplay experience capture.
 */
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSessionId, runExperienceSession, REPO_ROOT } from './lib/experience-session.js';
import { assertRecordingDependencies } from './lib/dependencies.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = {
    url: null,
    objectives: '',
    instructions: '',
    width: 1280,
    height: 720,
    fps: 30,
    capture: null,
    port: 8765,
    headed: true,
    serveRoot: process.env.GAMEPILOT_SERVE_ROOT || null,
    out: null,
    screenshotIntervalMs: 30_000,
    immediateStart: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') opts.url = argv[++i];
    else if (a === '--objectives') opts.objectives = argv[++i];
    else if (a === '--instructions') opts.instructions = argv[++i];
    else if (a === '--w') opts.width = parseInt(argv[++i], 10);
    else if (a === '--h') opts.height = parseInt(argv[++i], 10);
    else if (a === '--fps') opts.fps = parseInt(argv[++i], 10);
    else if (a === '--capture') opts.capture = argv[++i];
    else if (a === '--port') opts.port = parseInt(argv[++i], 10);
    else if (a === '--serve-root') opts.serveRoot = path.resolve(argv[++i]);
    else if (a === '--out') opts.out = path.resolve(argv[++i]);
    else if (a === '--screenshot-ms') opts.screenshotIntervalMs = parseInt(argv[++i], 10);
    else if (a === '--headless') opts.headed = false;
    else if (a === '--immediate-start') opts.immediateStart = true;
  }
  return opts;
}

function inferCaptureMode(url, explicit) {
  if (explicit) return explicit;
  if (!url || url.includes('127.0.0.1:8765') || url.includes('localhost:8765')) return 'fixture';
  return 'tab';
}

async function promptLines(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) =>
    new Promise((resolve) => {
      rl.question(q, (ans) => resolve(ans.trim()));
    });
  const objectives = await ask('Gameplay objectives (natural language): ');
  const instructions = await ask('Optional navigation / start instructions (Enter to skip): ');
  rl.close();
  return { objectives, instructions };
}

async function runInteractiveCommands(ctl) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('\nTeach Mode — commands: start | pause | resume | mark <label> | stop');
  console.log('Before start: navigate the game freely; stop cancels without saving a recording.\n');

  let stopping = false;
  const done = new Promise((resolve) => {
    rl.on('line', async (line) => {
      const parts = line.trim().split(/\s+/);
      const cmd = (parts[0] || '').toLowerCase();
      try {
        if (cmd === 'start') {
          if (ctl.isRecording?.()) {
            console.log('Recording already active.');
            return;
          }
          console.log('Starting tab capture and input logging…');
          await ctl.start();
          console.log('Recording active. pause | resume | mark <label> | stop');
        } else if (cmd === 'pause') {
          await ctl.pause();
          console.log('Recording paused.');
        } else if (cmd === 'resume') {
          await ctl.resume();
          console.log('Recording resumed.');
        } else if (cmd === 'mark') {
          const label = parts.slice(1).join(' ') || 'event';
          await ctl.mark(label);
          console.log(`Marker: ${label}`);
        } else if (cmd === 'stop') {
          if (stopping) return;
          stopping = true;
          if (ctl.isRecording?.()) {
            console.log('Stopping capture…');
          } else {
            console.log('Cancelling session…');
          }
          rl.close();
          await ctl.stop();
          resolve();
        } else if (line.trim()) {
          console.log('Unknown command. Use: start | pause | resume | mark <label> | stop');
        }
      } catch (e) {
        console.error(e instanceof Error ? e.message : String(e));
      }
    });
  });

  await done;
}

async function main() {
  await assertRecordingDependencies({ label: 'Teach Mode' });
  const opts = parseArgs(process.argv);
  let gameUrl = opts.url;
  let objectives = opts.objectives;
  let instructions = opts.instructions;

  if (!gameUrl) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    gameUrl = await new Promise((r) => rl.question('Game URL (local or public): ', r));
    rl.close();
    gameUrl = gameUrl.trim();
  }

  if (!objectives) {
    const p = await promptLines();
    objectives = p.objectives;
    instructions = p.instructions || instructions;
  }

  const requireFixture = !opts.url || gameUrl.includes(`127.0.0.1:${opts.port}`) || gameUrl.includes(`localhost:${opts.port}`);
  if (requireFixture && !gameUrl.includes('://')) {
    gameUrl = `http://127.0.0.1:${opts.port}/?fps=${opts.fps}`;
  }

  const captureMode = inferCaptureMode(gameUrl, opts.capture);
  const sessionDir = opts.out || path.join(REPO_ROOT, 'sessions', createSessionId());
  const deferRecording = !opts.immediateStart && !requireFixture;

  console.log(`Session: ${sessionDir}`);
  console.log(`URL: ${gameUrl}  capture=${captureMode}  headed=${opts.headed}`);
  console.log(`Startup: ${deferRecording ? 'decoupled (type start to record)' : 'immediate'}`);

  const result = await runExperienceSession({
    gameUrl,
    gameName: requireFixture ? 'GamePilot Fixture' : new URL(gameUrl).hostname,
    objectives,
    instructions,
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    captureMode,
    headless: !opts.headed,
    port: opts.port,
    serveRoot: opts.serveRoot,
    requireFixture,
    sessionDir,
    screenshotIntervalMs: opts.screenshotIntervalMs,
    deferRecordingUntilStart: deferRecording,
    commandController: async (ctl) => {
      if (opts.immediateStart || requireFixture) {
        console.log('Recording active. pause | resume | mark <label> | stop when finished.');
      }
      await runInteractiveCommands(ctl);
    },
  });

  console.log(JSON.stringify({ ok: result.ok, sessionDir: result.sessionDir, status: result.session?.recordingStatus }, null, 2));
  if (!result.ok && result.session?.recordingStatus !== 'cancelled') process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});