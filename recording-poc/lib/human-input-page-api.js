/**
 * In-page human input capture (game tab only). No clipboard; key codes only on inputs.
 */
export const HUMAN_INPUT_PAGE_API = String.raw`
window.GamePilotInput = window.GamePilotInput || (function() {
  let perfAnchor = null;
  let enabled = false;
  const activeKeys = new Map();
  let lastMoveTs = 0;
  const MOVE_MIN_MS = 40;
  const LISTENER_OPTS = { capture: true, passive: true };

  const GAMEPAD_POLL_MS = 16;
  let gamepadPollTimer = null;
  const gamepadStates = new Map();
  const gamepadButtonDownMs = new Map();
  const AXIS_DEADZONE = 0.08;
  const AXIS_EPS = 0.025;
  const TRIGGER_EPS = 0.04;

  function round3(v) {
    return Math.round(v * 1000) / 1000;
  }

  function gamepadActiveButtons(index) {
    const st = gamepadStates.get(index);
    if (!st) return [];
    return Array.from(st.activeButtons).sort((a, b) => a - b);
  }

  function getGamepadList() {
    if (typeof window.__gamePilotGamepadSupplier === 'function') {
      const supplied = window.__gamePilotGamepadSupplier();
      if (Array.isArray(supplied)) return supplied.filter((g) => g && g.connected);
    }
    if (!navigator.getGamepads) return [];
    const out = [];
    const raw = navigator.getGamepads();
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] && raw[i].connected) out.push(raw[i]);
    }
    return out;
  }

  function snapshotButtons(gp) {
    const arr = [];
    for (let i = 0; i < gp.buttons.length; i++) {
      const b = gp.buttons[i];
      arr.push({ pressed: !!b.pressed, value: b.value });
    }
    return arr;
  }

  function snapshotAxes(gp) {
    const arr = [];
    for (let i = 0; i < gp.axes.length; i++) arr.push(gp.axes[i]);
    return arr;
  }

  function emitGamepadConnected(gp) {
    emit('gamepad.connected', {
      gamepadIndex: gp.index,
      id: gp.id || '',
      mapping: gp.mapping || '',
      buttonCount: gp.buttons.length,
      axisCount: gp.axes.length,
    });
  }

  function flushGamepadIndex(index, source) {
    for (const [key, downMs] of Array.from(gamepadButtonDownMs.entries())) {
      if (!key.startsWith(index + ':')) continue;
      const button = parseInt(key.split(':')[1], 10);
      const st = gamepadStates.get(index);
      if (st) st.activeButtons.delete(button);
      emit('gamepad.button.up', {
        gamepadIndex: index,
        button,
        pressed: false,
        value: 0,
        holdMs: Math.round((sessionMs() - downMs) * 100) / 100,
        activeButtons: gamepadActiveButtons(index),
        source,
      });
      gamepadButtonDownMs.delete(key);
    }
  }

  function removeGamepad(index, reason) {
    flushGamepadIndex(index, reason === 'disconnect' ? 'disconnect_flush' : reason);
    const st = gamepadStates.get(index);
    emit('gamepad.disconnected', {
      gamepadIndex: index,
      id: st?.id || '',
      reason: reason || 'disconnect',
    });
    gamepadStates.delete(index);
  }

  function flushAllGamepadButtons(source) {
    for (const index of Array.from(gamepadStates.keys())) {
      flushGamepadIndex(index, source);
    }
  }

  function processGamepad(gp) {
    const index = gp.index;
    let st = gamepadStates.get(index);
    if (!st) {
      st = {
        id: gp.id || '',
        mapping: gp.mapping || '',
        buttons: [],
        axes: [],
        activeButtons: new Set(),
      };
      gamepadStates.set(index, st);
      emitGamepadConnected(gp);
      st.buttons = snapshotButtons(gp);
      st.axes = snapshotAxes(gp);
      for (let i = 0; i < st.buttons.length; i++) {
        if (st.buttons[i].pressed) {
          st.activeButtons.add(i);
          gamepadButtonDownMs.set(index + ':' + i, sessionMs());
          emit('gamepad.button.down', {
            gamepadIndex: index,
            button: i,
            pressed: true,
            value: round3(st.buttons[i].value),
            activeButtons: gamepadActiveButtons(index),
          });
        }
      }
      for (let a = 0; a < st.axes.length; a++) {
        const v = st.axes[a];
        if (Math.abs(v) >= AXIS_DEADZONE) {
          emit('gamepad.axis', { gamepadIndex: index, axis: a, value: round3(v) });
        }
      }
      return;
    }

    st.id = gp.id || st.id;
    st.mapping = gp.mapping || st.mapping;

    const buttons = snapshotButtons(gp);
    const len = Math.max(buttons.length, st.buttons.length);
    for (let i = 0; i < len; i++) {
      const prev = st.buttons[i] || { pressed: false, value: 0 };
      const cur = buttons[i] || { pressed: false, value: 0 };
      const key = index + ':' + i;

      if (cur.pressed && !prev.pressed) {
        gamepadButtonDownMs.set(key, sessionMs());
        st.activeButtons.add(i);
        emit('gamepad.button.down', {
          gamepadIndex: index,
          button: i,
          pressed: true,
          value: round3(cur.value),
          activeButtons: gamepadActiveButtons(index),
        });
      } else if (!cur.pressed && prev.pressed) {
        const downMs = gamepadButtonDownMs.get(key);
        const upDetail = {
          gamepadIndex: index,
          button: i,
          pressed: false,
          value: round3(cur.value),
          activeButtons: gamepadActiveButtons(index),
        };
        if (downMs != null) {
          upDetail.holdMs = Math.round((sessionMs() - downMs) * 100) / 100;
        }
        gamepadButtonDownMs.delete(key);
        st.activeButtons.delete(i);
        emit('gamepad.button.up', upDetail);
      } else if (cur.pressed && prev.pressed && Math.abs(cur.value - prev.value) >= TRIGGER_EPS) {
        emit('gamepad.button.value', {
          gamepadIndex: index,
          button: i,
          value: round3(cur.value),
        });
      }
    }
    st.buttons = buttons;

    const axes = snapshotAxes(gp);
    for (let a = 0; a < axes.length; a++) {
      const prev = st.axes[a] || 0;
      const cur = axes[a];
      const prevActive = Math.abs(prev) >= AXIS_DEADZONE;
      const curActive = Math.abs(cur) >= AXIS_DEADZONE;
      if (Math.abs(cur - prev) >= AXIS_EPS || prevActive !== curActive) {
        emit('gamepad.axis', { gamepadIndex: index, axis: a, value: round3(cur) });
      }
    }
    st.axes = axes;
  }

  function pollGamepads() {
    if (!enabled) return;
    const list = getGamepadList();
    const seen = new Set(list.map((g) => g.index));
    for (const gp of list) processGamepad(gp);
    for (const index of Array.from(gamepadStates.keys())) {
      if (!seen.has(index)) removeGamepad(index, 'disconnect');
    }
  }

  function onGamepadConnectEvent(e) {
    if (enabled && e.gamepad) processGamepad(e.gamepad);
  }

  function onGamepadDisconnectEvent(e) {
    if (!enabled) return;
    const idx = e.gamepad?.index;
    if (idx != null && gamepadStates.has(idx)) removeGamepad(idx, 'disconnect');
  }

  function startGamepadPoll() {
    stopGamepadPoll();
    const tick = () => {
      if (!enabled) return;
      pollGamepads();
      gamepadPollTimer = setTimeout(tick, GAMEPAD_POLL_MS);
    };
    tick();
    window.addEventListener('gamepadconnected', onGamepadConnectEvent, LISTENER_OPTS);
    window.addEventListener('gamepaddisconnected', onGamepadDisconnectEvent, LISTENER_OPTS);
  }

  function stopGamepadPoll() {
    if (gamepadPollTimer != null) {
      clearTimeout(gamepadPollTimer);
      gamepadPollTimer = null;
    }
    window.removeEventListener('gamepadconnected', onGamepadConnectEvent, LISTENER_OPTS);
    window.removeEventListener('gamepaddisconnected', onGamepadDisconnectEvent, LISTENER_OPTS);
  }

  function sessionMs() {
    return perfAnchor == null ? 0 : performance.now() - perfAnchor;
  }

  function emit(type, detail) {
    if (!enabled || typeof window.__gamePilotHumanInput !== 'function') return;
    const payload = {
      type,
      sessionMs: Math.round(sessionMs() * 100) / 100,
      activeKeys: Array.from(activeKeys.keys()),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      ...detail,
    };
    try {
      const r = window.__gamePilotHumanInput(payload);
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (_) { /* bridge unavailable */ }
  }

  function isPasswordTarget(el) {
    return el && (el.type === 'password' || el.getAttribute?.('autocomplete') === 'current-password');
  }

  function onKeyDown(e) {
    if (e.target && isPasswordTarget(e.target)) return;
    const firstDownMs = activeKeys.has(e.code) ? activeKeys.get(e.code) : sessionMs();
    if (!e.repeat || !activeKeys.has(e.code)) activeKeys.set(e.code, firstDownMs);
    emit('keyboard.down', {
      code: e.code,
      key: e.key.length === 1 ? '*' : e.key,
      repeat: e.repeat,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
    });
  }

  function onKeyUp(e) {
    if (e.target && isPasswordTarget(e.target)) return;
    const downMs = activeKeys.get(e.code);
    const upDetail = {
      code: e.code,
      key: e.key.length === 1 ? '*' : e.key,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
    };
    if (downMs != null) {
      upDetail.holdMs = Math.round((sessionMs() - downMs) * 100) / 100;
    }
    activeKeys.delete(e.code);
    emit('keyboard.up', upDetail);
  }

  function onMouseDown(e) {
    emit('mouse.down', {
      button: e.button,
      x: e.clientX,
      y: e.clientY,
      buttons: e.buttons,
    });
  }

  function onMouseUp(e) {
    emit('mouse.up', {
      button: e.button,
      x: e.clientX,
      y: e.clientY,
      buttons: e.buttons,
    });
  }

  function onMouseMove(e) {
    const now = performance.now();
    if (now - lastMoveTs < MOVE_MIN_MS) return;
    lastMoveTs = now;
    emit('mouse.move', {
      x: e.clientX,
      y: e.clientY,
      movementX: e.movementX,
      movementY: e.movementY,
      buttons: e.buttons,
    });
  }

  function onWheel(e) {
    emit('wheel', {
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      deltaMode: e.deltaMode,
      x: e.clientX,
      y: e.clientY,
    });
  }

  function onFocusIn(e) {
    const tag = e.target && e.target.tagName;
    emit('focus.in', { tag: tag || null });
  }

  function onFocusOut(e) {
    const tag = e.target && e.target.tagName;
    emit('focus.out', { tag: tag || null });
  }

  function onWindowBlur() {
    emit('focus.blur', { target: 'window' });
  }

  function onVisibilityChange() {
    emit('visibility.change', { hidden: document.hidden });
  }

  function attach() {
    if (window.__gamePilotInputAttached) return;
    window.__gamePilotInputAttached = true;
    const targets = [window, document, document.documentElement].filter(Boolean);
    for (const t of targets) {
      t.addEventListener('keydown', onKeyDown, LISTENER_OPTS);
      t.addEventListener('keyup', onKeyUp, LISTENER_OPTS);
      t.addEventListener('mousedown', onMouseDown, LISTENER_OPTS);
      t.addEventListener('mouseup', onMouseUp, LISTENER_OPTS);
      t.addEventListener('mousemove', onMouseMove, LISTENER_OPTS);
    }
    document.addEventListener('wheel', onWheel, { capture: true, passive: true });
    document.addEventListener('focusin', onFocusIn, LISTENER_OPTS);
    document.addEventListener('focusout', onFocusOut, LISTENER_OPTS);
    window.addEventListener('blur', onWindowBlur, LISTENER_OPTS);
    document.addEventListener('visibilitychange', onVisibilityChange, LISTENER_OPTS);
  }

  function flushHeldKeys(source) {
    for (const [code, downMs] of Array.from(activeKeys.entries())) {
      emit('keyboard.up', {
        code,
        key: code,
        holdMs: Math.round((sessionMs() - downMs) * 100) / 100,
        source,
      });
    }
    activeKeys.clear();
  }

  return {
    attach,
    startCapture(anchorPerfMs) {
      attach();
      perfAnchor = anchorPerfMs != null ? anchorPerfMs : performance.now();
      enabled = true;
      activeKeys.clear();
      gamepadStates.clear();
      gamepadButtonDownMs.clear();
      startGamepadPoll();
      emit('capture.start', {});
    },
    stopCapture() {
      flushHeldKeys('lifecycle_stop');
      stopGamepadPoll();
      flushAllGamepadButtons('lifecycle_stop');
      gamepadStates.clear();
      gamepadButtonDownMs.clear();
      enabled = false;
      emit('capture.stop', {});
    },
    getPerfAnchor() {
      return perfAnchor;
    },
    isCapturing() {
      return enabled;
    },
  };
})();
`;