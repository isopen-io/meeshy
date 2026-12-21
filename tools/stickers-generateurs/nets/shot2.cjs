const { chromium } = require('playwright'); const fs = require('fs');
(async () => { const b = await chromium.launch();
  for (const n of process.argv.slice(2)) { const svg = fs.readFileSync(`out/${n}.svg`, 'utf8'); const m = svg.match(/width="(\d+)" height="(\d+)"/); const W = 1080, H = Math.round(W * m[2] / m[1]);
    fs.writeFileSync(`out/p-${n}.html`, `<!doctype html><body style="margin:0;background:#ece8fb"><img src="${n}.svg" style="width:${W}px;display:block"></body>`);
    const p = await b.newPage({ viewport: { width: W, height: Math.min(H, 1260) }, deviceScaleFactor: 1 }); await p.goto(`file://${process.cwd()}/out/p-${n}.html`); await p.waitForTimeout(700);
    for (let y = 0, j = 0; y < H; y += 1260, j++) { await p.setViewportSize({ width: W, height: Math.min(1260, H - y) }); await p.evaluate((yy) => window.scrollTo(0, yy), y); await p.waitForTimeout(150); await p.screenshot({ path: `out/s-${n}-${j}.png` }); }
    await p.close(); console.log(n, H); }
  await b.close(); })();
