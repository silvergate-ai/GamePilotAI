/**
 * Controlled browser game fixture: canvas animation, keyboard movement, Web Audio SFX.
 * Exposes window.GamePilotFixture for automation and in-browser A/V recording.
 */
(function () {
  const params = new URLSearchParams(location.search);
  const width = Math.max(640, parseInt(params.get('w') || '1280', 10));
  const height = Math.max(480, parseInt(params.get('h') || '720', 10));
  const targetFps = Math.min(120, Math.max(15, parseInt(params.get('fps') || '60', 10)));

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d', { alpha: false });
  canvas.width = width;
  canvas.height = height;

  const statusEl = document.getElementById('status');
  const tickEl = document.getElementById('tick');
  const syncMarker = document.getElementById('sync-marker');

  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const masterGain = audioCtx.createGain();
  masterGain.gain.value = 0.35;
  const recordDest = audioCtx.createMediaStreamDestination();
  masterGain.connect(audioCtx.destination);
  masterGain.connect(recordDest);

  let beepCount = 0;
  let frameCount = 0;
  let lastFrameTime = performance.now();
  let simTick = 0;

  const player = { x: width / 2, y: height / 2, r: 14, vx: 0, vy: 0, hue: 200 };
  const keys = new Set();
  const particles = [];

  function playTone(freq, durationSec, type = 'square', when = 0) {
    const t0 = audioCtx.currentTime + when;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.6, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.02);
  }

  function sfxMove() {
    playTone(220 + Math.random() * 40, 0.06, 'sawtooth');
  }

  function sfxCollect() {
    playTone(880, 0.08, 'square');
    playTone(1320, 0.1, 'square', 0.05);
    beepCount += 1;
  }

  function sfxSyncBeep() {
    playTone(440, 0.12, 'sine');
    beepCount += 1;
    syncMarker.style.background = '#fff';
    setTimeout(() => { syncMarker.style.background = '#222'; }, 80);
  }

  document.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
  });
  document.addEventListener('keyup', (e) => keys.delete(e.code));

  function spawnParticle(x, y) {
    for (let i = 0; i < 6; i++) {
      particles.push({
        x, y,
        vx: (Math.random() - 0.5) * 4,
        vy: (Math.random() - 0.5) * 4,
        life: 40 + Math.random() * 20,
        hue: 40 + Math.random() * 30,
      });
    }
  }

  let nextSyncAt = performance.now() + 1000;

  function update(dt) {
    const speed = 280 * (dt / 1000);
    let moved = false;
    if (keys.has('ArrowLeft') || keys.has('KeyA')) { player.x -= speed; player.vx = -1; moved = true; }
    if (keys.has('ArrowRight') || keys.has('KeyD')) { player.x += speed; player.vx = 1; moved = true; }
    if (keys.has('ArrowUp') || keys.has('KeyW')) { player.y -= speed; player.vy = -1; moved = true; }
    if (keys.has('ArrowDown') || keys.has('KeyS')) { player.y += speed; player.vy = 1; moved = true; }
    if (!moved) { player.vx *= 0.9; player.vy *= 0.9; }

    player.x = Math.max(player.r, Math.min(width - player.r, player.x));
    player.y = Math.max(player.r, Math.min(height - player.r, player.y));

    if (moved && frameCount % 8 === 0) sfxMove();

    const now = performance.now();
    if (now >= nextSyncAt) {
      sfxSyncBeep();
      nextSyncAt = now + 1000;
    }

    simTick += dt;
    const orbitX = width / 2 + Math.cos(simTick / 500) * (width * 0.35);
    const orbitY = height / 2 + Math.sin(simTick / 700) * (height * 0.3);
    const dx = player.x - orbitX;
    const dy = player.y - orbitY;
    if (dx * dx + dy * dy < (player.r + 12) ** 2) {
      spawnParticle(orbitX, orbitY);
      sfxCollect();
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.life -= 1;
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  function draw() {
    const t = simTick / 1000;
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, `hsl(${220 + Math.sin(t) * 15}, 45%, 12%)`);
    bg.addColorStop(1, `hsl(${260 + Math.cos(t * 0.7) * 15}, 35%, 8%)`);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(100, 180, 255, 0.15)';
    for (let gx = 0; gx < width; gx += 40) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    for (let gy = 0; gy < height; gy += 40) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }

    const ox = width / 2 + Math.cos(simTick / 500) * (width * 0.35);
    const oy = height / 2 + Math.sin(simTick / 700) * (height * 0.3);
    ctx.beginPath();
    ctx.arc(ox, oy, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#f1c40f';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.stroke();

    for (const p of particles) {
      ctx.fillStyle = `hsla(${p.hue}, 90%, 60%, ${p.life / 60})`;
      ctx.fillRect(p.x, p.y, 3, 3);
    }

    ctx.beginPath();
    ctx.arc(player.x, player.y, player.r, 0, Math.PI * 2);
    ctx.fillStyle = `hsl(${player.hue + Math.sin(t * 3) * 20}, 80%, 55%)`;
    ctx.fill();
    ctx.strokeStyle = '#ecf0f1';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '14px Consolas, monospace';
    ctx.fillText(`GamePilot fixture ${width}x${height} @${targetFps}fps`, 12, height - 16);
    ctx.fillText(`frame ${frameCount}`, 12, height - 32);
  }

  let recorder = null;
  let recordedChunks = [];
  let recordStartedAt = 0;
  let liveStreamedBytes = 0;
  let pendingChunkWrites = [];

  async function streamChunkToNode(blob) {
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

  const fixture = {
    width,
    height,
    targetFps,
    async resumeAudio() {
      if (audioCtx.state === 'suspended') await audioCtx.resume();
    },
    getState() {
      return {
        frameCount,
        beepCount,
        player: { ...player },
        recording: !!recorder && recorder.state === 'recording',
        audioState: audioCtx.state,
      };
    },
  };

  fixture.startRecording = async function startRecording(fps = targetFps) {
    await fixture.resumeAudio();
    recordedChunks = [];
    pendingChunkWrites = [];
    const videoStream = canvas.captureStream(fps);
    const audioTracks = recordDest.stream.getAudioTracks();
    const combined = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...audioTracks,
    ]);

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    if (!mimeType) throw new Error('MediaRecorder: no supported WebM mime type');

    liveStreamedBytes = 0;

    recorder = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 6_000_000 });
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        recordedChunks.push(e.data);
        pendingChunkWrites.push(
          streamChunkToNode(e.data).then((n) => { liveStreamedBytes += n; }),
        );
      }
    };
    recordStartedAt = performance.now();
    recorder.start(500);
    return { mimeType, fps };
  };

  fixture.stopRecording = function stopRecording() {
    return new Promise((resolve, reject) => {
      if (!recorder) {
        reject(new Error('No active recorder'));
        return;
      }
      const rec = recorder;
      recorder = null;
      rec.onstop = async () => {
        await Promise.all(pendingChunkWrites);
        pendingChunkWrites = [];
        const chunks = recordedChunks;
        const totalSize = chunks.reduce((n, c) => n + (c.size || 0), 0);
        const meta = {
          mimeType: rec.mimeType || 'video/webm',
          durationMs: performance.now() - recordStartedAt,
          chunkCount: chunks.length,
          sizeBytes: totalSize,
          liveStreamedBytes,
        };
        recordedChunks = [];
        if (liveStreamedBytes > 0) {
          resolve({ ...meta, streamed: true });
        } else if (typeof window.__gamePilotWriteChunk === 'function' && chunks.length) {
          const blob = new Blob(chunks, { type: meta.mimeType });
          await streamChunkToNode(blob);
          resolve({ ...meta, streamed: true });
        } else if (chunks.length) {
          const blob = new Blob(chunks, { type: meta.mimeType });
          const ab = await blob.arrayBuffer();
          resolve({ ...meta, bytes: Array.from(new Uint8Array(ab)), streamed: false });
        } else {
          resolve({ ...meta, streamed: false });
        }
      };
      rec.stop();
      for (const t of recordDest.stream.getAudioTracks()) t.enabled = true;
    });
  };

  fixture.pauseRecording = function pauseRecording() {
    if (recorder && recorder.state === 'recording') recorder.pause();
    return { state: recorder ? recorder.state : 'inactive' };
  };

  fixture.resumeRecording = function resumeRecording() {
    if (recorder && recorder.state === 'paused') recorder.resume();
    return { state: recorder ? recorder.state : 'inactive' };
  };

  fixture.abortRecording = function abortRecording() {
    return new Promise((resolve) => {
      if (!recorder || recorder.state === 'inactive') {
        recorder = null;
        recordedChunks = [];
        liveStreamedBytes = 0;
        pendingChunkWrites = [];
        resolve();
        return;
      }
      const rec = recorder;
      recorder = null;
      rec.onstop = async () => {
        await Promise.all(pendingChunkWrites);
        pendingChunkWrites = [];
        recordedChunks = [];
        liveStreamedBytes = 0;
        resolve();
      };
      try { rec.stop(); } catch (_) { resolve(); }
    });
  };

  window.GamePilotFixture = fixture;

  statusEl.textContent = `Ready ${width}x${height} — WASD/arrows, collect yellow orb`;

  function loop(now) {
    const dt = Math.min(50, now - lastFrameTime);
    lastFrameTime = now;
    update(dt);
    draw();
    frameCount += 1;
    if (frameCount % 30 === 0) {
      tickEl.textContent = `tick: ${simTick | 0} | beeps: ${beepCount}`;
    }
    requestAnimationFrame(loop);
  }

  requestAnimationFrame(loop);
})();