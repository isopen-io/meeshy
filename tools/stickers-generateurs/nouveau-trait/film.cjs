const { chromium } = require('playwright'); const fs = require('fs');
const [,, html, outDir, w, h] = process.argv; const FPS = 8, N = 18;
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: +w, height: +h } });
  await p.goto('file://' + html); await p.waitForFunction('window.READY===true', null, { timeout: 90000 });
  await p.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
  fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
  for (let i = 0; i < N; i++) { await p.evaluate((t) => document.getAnimations().forEach((a) => { a.currentTime = t; }), (i * 1000) / FPS); await p.screenshot({ path: `${outDir}/${String(i).padStart(3, '0')}.png`, omitBackground: true }); }
  await b.close(); })();
