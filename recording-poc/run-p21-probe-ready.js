import { chromium } from 'playwright';

const url = process.env.GAMEPILOT_P21_URL || 'http://localhost:5173/';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(url, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 40; i++) {
  const info = await page.evaluate(() => {
    const canvas = document.querySelector('#game-root canvas');
    const keys = Object.keys(window).filter((k) => /game|phaser|enemy/i.test(k)).slice(0, 20);
    let sceneKeys = null;
    try {
      const g = window.game || window.__PHASER_GAME__;
      sceneKeys = g?.scene?.keys ? Object.keys(g.scene.keys) : null;
    } catch {}
    return {
      keys,
      sceneKeys,
      canvas: canvas ? { w: canvas.width, h: canvas.height } : null,
      text: (document.body.innerText || '').slice(0, 80),
    };
  });
  console.log(JSON.stringify(info));
  await page.waitForTimeout(1000);
}
await browser.close();