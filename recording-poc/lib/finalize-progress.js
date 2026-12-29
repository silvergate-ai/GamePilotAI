/**
 * @param {string} phase
 * @param {{ log?: (msg: string) => void }} [opts]
 */
export function reportFinalizePhase(phase, opts = {}) {
  const log = opts.log ?? ((msg) => console.log(msg));
  const messages = {
    stopping_input: 'Stopping input capture…',
    stopping_recorder: 'Finalizing tab recording (waiting for MediaRecorder, max 45s)…',
    closing_webm: 'Closing WebM stream…',
    transcoding: 'Transcoding gameplay MP4 (ffmpeg, duration-aware timeout)…',
    observations: 'Extracting observation frames from recording…',
    writing_session: 'Writing session artifacts…',
    cleanup: 'Closing browser…',
  };
  log(messages[phase] || phase);
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs
 * @param {string} label
 */
export async function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}