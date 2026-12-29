/**
 * In-page virtual Gamepad supplier for automated P2.5 tests (no OS hooks).
 * @param {import('playwright').Page} page
 */
export async function installGamepadTestHarness(page) {
  await page.evaluate(() => {
    window.__gamePilotGamepadTest = {
      pads: new Map(),
      build(index = 0) {
        const pad = {
          index,
          connected: true,
          id: 'Virtual Gamepad (GamePilot test)',
          mapping: 'standard',
          timestamp: performance.now(),
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
        };
        this.pads.set(index, pad);
        this.syncSupplier();
        return pad;
      },
      get(index) {
        return this.pads.get(index);
      },
      disconnect(index = 0) {
        const pad = this.pads.get(index);
        if (pad) pad.connected = false;
        this.syncSupplier();
      },
      reconnect(index = 0) {
        const pad = this.pads.get(index);
        if (pad) {
          pad.connected = true;
        } else {
          this.build(index);
        }
        this.syncSupplier();
      },
      syncSupplier() {
        window.__gamePilotGamepadSupplier = () =>
          Array.from(window.__gamePilotGamepadTest.pads.values()).filter((p) => p.connected);
      },
    };
    window.__gamePilotGamepadTest.syncSupplier();
  });
}

/**
 * @param {import('playwright').Page} page
 * @param {number} index
 * @param {{ buttons?: Array<{ index: number, pressed?: boolean, value?: number }>, axes?: number[] }} patch
 */
export async function setVirtualGamepadState(page, index, patch) {
  await page.evaluate(
    ({ idx, p }) => {
      const pad = window.__gamePilotGamepadTest?.get(idx) || window.__gamePilotGamepadTest?.build(idx);
      if (p.axes) {
        for (let i = 0; i < p.axes.length; i++) pad.axes[i] = p.axes[i];
      }
      if (p.buttons) {
        for (const b of p.buttons) {
          const btn = pad.buttons[b.index];
          if (!btn) continue;
          if (b.pressed != null) btn.pressed = b.pressed;
          if (b.value != null) btn.value = b.value;
          else if (b.pressed != null) btn.value = b.pressed ? 1 : 0;
        }
      }
      pad.timestamp = performance.now();
      window.__gamePilotGamepadTest.syncSupplier();
    },
    { idx: index, p: patch },
  );
}