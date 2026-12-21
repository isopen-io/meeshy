const { chromium } = require('playwright');
(async () => { const [,, html, out, w, t] = process.argv; const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: Number(w || 1200), height: 800 } });
  p.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); }); p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await p.goto('file://' + html); await p.waitForFunction('window.READY===true', null, { timeout: 60000 });
  await p.evaluate((tt) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = tt; }), Number(t || 1500));
  await p.screenshot({ path: out, fullPage: true, omitBackground: false }); await b.close(); })();
