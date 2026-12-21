const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const D = process.argv[2];
(async () => {
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 3 });
  for (const w of fs.readdirSync(D).filter(n => fs.statSync(path.join(D, n)).isDirectory())) for (const s of ['clair', 'sombre']) {
    const dir = path.join(D, w, s); const L = ['pres', 'loin', 'base'].filter(n => fs.existsSync(path.join(dir, n + '.svg')));
    const u = n => `url(data:image/svg+xml;base64,${fs.readFileSync(path.join(dir, n + '.svg')).toString('base64')})`;
    await page.setContent(`<body style="margin:0;width:430px;height:932px;background:${L.map(u).join(',')};background-size:${L.map(n => n === 'base' ? 'cover' : 'auto').join(',')}"></body>`);
    await page.waitForTimeout(120); await page.screenshot({ path: path.join(dir, 'apercu.png') });
  }
  await b.close();
})();
