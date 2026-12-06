const { chromium } = require('playwright');
const path = require('path');
const canvas = require('./canvas.json');
const vues = canvas.order.map((f) => f.replace('.dc.html', ''));
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  for (const vue of vues) {
    await page.goto('file://' + path.join(__dirname, 'src', vue + '.dc.html'));
    await page.screenshot({ path: path.join(__dirname, 'vues', vue + '.png') });
  }
  await browser.close();
})();
