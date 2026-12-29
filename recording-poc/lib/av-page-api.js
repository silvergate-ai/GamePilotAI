/**
 * Browser-side recording API injected for tab/canvas capture (no game source changes).
 */
export const GAMEPILOT_AV_PAGE_API = String.raw`
window.GamePilotAv = window.GamePilotAv || (function() {
  let recorder = null;
  let recordStartedAt = 0;
  let liveStreamedBytes = 0;
  let mimeType = '';

  async function streamBlob(blob) {
    if (!blob || !blob.size || typeof window.__gamePilotWriteChunk !== 'function') return 0;
    const ab = await blob.arrayBuffer();
    const u8 = new Uint8Array(ab);
    const CHUNK = 256 * 1024;
    for (let i = 0; i < u8.length; i += CHUNK) {
      const part = u8.subarray(i, i + CHUNK);
      let binary = '';
      for (let j = 0; j < part.length; j++) binary += String.fromCharCode(part[j]);
      await window.__gamePilotWriteChunk(btoa(binary));
    }
    return u8.length;
  }

  function pickMime() {
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  }

  function installAudioContextTap() {
    if (window.__gamePilotAudioTapInstalled) return;
    window.__gamePilotAudioTapInstalled = true;
    const tapDest = (ctx) => {
      if (ctx.__gamePilotTap) return ctx.__gamePilotTap;
      const recordDest = ctx.createMediaStreamDestination();
      ctx.__gamePilotTap = { recordDest };
      return ctx.__gamePilotTap;
    };
    const origConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function connectTap(target, ...rest) {
      const ctx = this.context;
      const tap = ctx && ctx.__gamePilotTap;
      if (tap && (target === ctx.destination || target instanceof AudioDestinationNode)) {
        try { origConnect.call(this, tap.recordDest, ...rest); } catch (_) { /* ignore */ }
      }
      return origConnect.call(this, target, ...rest);
    };
    const Orig = window.AudioContext || window.webkitAudioContext;
    if (!Orig) return;
    window.__gamePilotContexts = window.__gamePilotContexts || [];
    function WrappedAudioContext(...args) {
      const ctx = new Orig(...args);
      window.__gamePilotContexts.push(ctx);
      tapDest(ctx);
      return ctx;
    }
    WrappedAudioContext.prototype = Orig.prototype;
    window.AudioContext = WrappedAudioContext;
    if (window.webkitAudioContext) window.webkitAudioContext = WrappedAudioContext;
  }

  async function startGameCanvasCapture(fps) {
    if (recorder) throw new Error('Recorder already active');
    installAudioContextTap();
    mimeType = pickMime();
    if (!mimeType) throw new Error('MediaRecorder: no supported WebM mime type');

    const deadline = performance.now() + 25000;
    let canvas = null;
    let audioTracks = [];
    while (performance.now() < deadline) {
      const list = Array.from(document.querySelectorAll('canvas'));
      canvas = list.sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
      audioTracks = [];
      for (const ctx of window.__gamePilotContexts || []) {
        if (ctx.__gamePilotTap) {
          audioTracks.push(...ctx.__gamePilotTap.recordDest.stream.getAudioTracks());
        }
      }
      const hasCanvas = canvas && canvas.width > 32 && canvas.height > 32;
      const hasAudio = audioTracks.length > 0;
      if (hasCanvas && (hasAudio || performance.now() > deadline - 2000)) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!canvas) throw new Error('No game canvas found');

    const videoStream = canvas.captureStream(fps);

    const combined = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...audioTracks,
    ]);

    recorder = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 6_000_000 });
    recorder.ondataavailable = async (e) => {
      if (e.data && e.data.size) liveStreamedBytes += await streamBlob(e.data);
    };
    recordStartedAt = performance.now();
    liveStreamedBytes = 0;
    recorder.start(1000);
    return {
      mimeType,
      mode: 'game-canvas',
      canvas: { width: canvas.width, height: canvas.height },
      audioTracks: audioTracks.length,
    };
  }

  async function startTabCapture(fps) {
    if (recorder) throw new Error('Recorder already active');
    mimeType = pickMime();
    if (!mimeType) throw new Error('MediaRecorder: no supported WebM mime type');

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: fps,
        width: { ideal: window.innerWidth },
        height: { ideal: window.innerHeight },
      },
      audio: true,
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      systemAudio: 'exclude',
    });
    const videoTracks = stream.getVideoTracks();
    const audioTracks = stream.getAudioTracks();
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
    recorder.ondataavailable = async (e) => {
      if (e.data && e.data.size) liveStreamedBytes += await streamBlob(e.data);
    };
    recordStartedAt = performance.now();
    liveStreamedBytes = 0;
    recorder.start(1000);
    return {
      mimeType,
      mode: 'tab',
      videoTracks: videoTracks.length,
      audioTracks: audioTracks.length,
      audioLabels: audioTracks.map((t) => t.label),
    };
  }

  function stopActive() {
    return new Promise((resolve, reject) => {
      if (!recorder) {
        reject(new Error('No active recorder'));
        return;
      }
      const rec = recorder;
      recorder = null;
      const settle = (extra) => {
        try {
          for (const t of rec.stream.getTracks()) t.stop();
        } catch (_) { /* ignore */ }
        resolve({
          mimeType: rec.mimeType || mimeType,
          durationMs: performance.now() - recordStartedAt,
          liveStreamedBytes,
          streamedLive: liveStreamedBytes > 0,
          ...extra,
        });
      };
      const watchdog = setTimeout(() => settle({ stopTimedOut: true }), 40000);
      rec.onstop = async () => {
        clearTimeout(watchdog);
        settle({});
      };
      try {
        if (typeof rec.requestData === 'function') rec.requestData();
        rec.stop();
      } catch (e) {
        clearTimeout(watchdog);
        reject(e);
      }
    });
  }

  function pauseActive() {
    if (recorder && recorder.state === 'recording') {
      recorder.pause();
      return { state: recorder.state };
    }
    return { state: recorder ? recorder.state : 'inactive' };
  }

  function resumeActive() {
    if (recorder && recorder.state === 'paused') {
      recorder.resume();
      return { state: recorder.state };
    }
    return { state: recorder ? recorder.state : 'inactive' };
  }

  function recorderState() {
    return { state: recorder ? recorder.state : 'inactive' };
  }

  function abortActive() {
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch (_) { /* ignore */ }
    }
    recorder = null;
    liveStreamedBytes = 0;
  }

  return {
    startTabCapture,
    startGameCanvasCapture,
    stopActive,
    pauseActive,
    resumeActive,
    recorderState,
    abortActive,
  };
})();
`;