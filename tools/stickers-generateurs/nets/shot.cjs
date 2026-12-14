const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const names = process.argv.slice(2); const W = 960, CH = 1280; const b = await chromium.launch();
  for (const n of names) {
    fs.writeFileSync(`out/p-${n}.html`, `<!doctype html><body style="margin:0;background:#ece8fb"><img id="i" src="nets-${n}.svg" style="width:${W}px;display:block"></body>`);
    const p = await b.newPage({ viewport: { width: W, height: 800 }, deviceScaleFactor: 1 });
    p.on('console', (m) => console.log('console', m.text()));
    await p.goto(`file://${process.cwd()}/out/p-${n}.html`);
    await p.waitForFunction(() => document.getElementById('i').complete, null, { timeout: 20000 });
    const info = await p.evaluate(() => { const i = document.getElementById('i'); return { h: i.getBoundingClientRect().height, nw: i.naturalWidth }; });
    for (let y = 0, j = 0; y < info.h; y += CH, j++) await p.screenshot({ path: `out/shot-${n}-${j}.png`, clip: { x: 0, y, width: W, height: Math.min(CH, info.h - y) }, fullPage: true });
    console.log(n, JSON.stringify(info)); await p.close();
  }
  await b.close();
})();
