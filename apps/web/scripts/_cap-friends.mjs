import { join } from 'node:path';
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
const OUT = process.env.OUT;
const served = await startDistServer(new URL('../dist/', import.meta.url).pathname, { serviceWorker: false });
const browser = await launchChromium();
try {
  for (const scheme of ['light', 'dark']) {
    for (const dir of (process.env.RTL ? ['ltr', 'rtl'] : ['ltr'])) {
      const context = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: scheme, locale: dir === 'rtl' ? 'ar' : 'fr-FR', deviceScaleFactor: 2 });
      const page = await context.newPage();
      page.on('pageerror', (e) => console.log('pageerror', e.message));
      await page.goto(served.base + '/chats');
      await page.waitForSelector('[data-row]');
      await page.evaluate(() => { const s=[...document.querySelectorAll('*')].find(e=>e.scrollHeight>e.clientHeight+50 && getComputedStyle(e).overflowY!=='visible' && e.querySelector('[data-row]')); if(s) s.scrollTop=s.scrollHeight; window.scrollTo(0, document.body.scrollHeight); });
      await page.waitForSelector('[data-friend-suggestions] [data-suggestion]', { timeout: 15000, state: 'attached' });
      await page.waitForTimeout(700);
      const strip = await page.$('[data-friend-suggestions]');
      await strip.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(OUT, `bande-${scheme}-${dir}.png`) });
      await strip.screenshot({ path: join(OUT, `bande-zoom-${scheme}-${dir}.png`) });
      await page.goto(served.base + '/discover');
      await page.waitForSelector('[data-friends-section="suggestions"]', { timeout: 15000 });
      await page.waitForTimeout(700);
      for (const name of ['received', 'suggestions', 'sent']) {
        const el = await page.$(`[data-friends-section="${name}"]`);
        await el.scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);
        await el.screenshot({ path: join(OUT, `amis-${name}-${scheme}-${dir}.png`) });
      }
      await (await page.$('[data-friends-section="suggestions"]')).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(OUT, `amis-${scheme}-${dir}.png`) });
      await context.close();
    }
  }
} finally {
  await browser.close();
  await served.close?.();
}
process.exit(0);
