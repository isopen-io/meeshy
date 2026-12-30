#!/usr/bin/env node
/**
 * UN ÉCRAN DONT LE CHUNK NE VIENT PAS LE DIT, ET LE RESTE DE L'APPLICATION CONTINUE (#12915).
 *
 * Preact 11 abandonne toute sa file de rendu quand une erreur n'a pas de frontière : l'application se figeait. Le
 * témoin coupe le réseau sans service worker, ouvre par un lien un écran jamais chargé, lit l'état d'erreur, revient
 * en arrière, rouvre, puis rend le réseau : l'écran s'ouvre, seul ou par « Réessayer ». Chromium garde l'échec d'un
 * script jusqu'au rechargement de la page : selon ce que la coupure a retenu, la reprise au retour du réseau suffit ou
 * non, et le bouton recharge alors la page (`isGone`, `components/screen-failure.tsx`).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { awaitFact } from './lib/await-fact.mjs';
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const CAPTURE_DIR = process.env.CAPTURE_DIR ?? null;
const served = await startDistServer(new URL('../dist/', import.meta.url).pathname, { serviceWorker: false });
const browser = await launchChromium();
const failures = [];
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok   ' : 'ECHEC'} ${label}`);
  if (!ok) failures.push(label);
};

try {
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme, locale: 'fr-FR' });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(`${served.base}/feed`, { waitUntil: 'networkidle' });
    const link = page.locator('a[href^="/post/"]').first();
    const failure = page.locator('[data-kit-state-block]');
    const list = page.locator('[data-feed-card]').first();
    const label = colorScheme === 'light' ? 'clair' : 'sombre';
    check(await awaitFact(link, { state: 'visible' }), `${label} : le Flux propose une publication à ouvrir`);

    await context.setOffline(true);
    await link.click();
    check(await awaitFact(failure, { state: 'visible' }), `${label} : hors ligne, l'écran jamais chargé montre un état dessiné, pas une page figée`);
    check((await failure.getAttribute('data-kind')) === 'offline' && (await failure.textContent())?.includes('Hors ligne') === true, `${label} : l'état dit « Hors ligne »`);
    if (CAPTURE_DIR !== null) {
      mkdirSync(CAPTURE_DIR, { recursive: true });
      await page.screenshot({ path: join(CAPTURE_DIR, `ecran-perdu-${colorScheme}.png`) });
    }

    await page.goBack();
    check(await awaitFact(list, { state: 'visible' }), `${label} : le reste de l'application se repeint, le Flux revient`);

    await link.click();
    check(await awaitFact(failure.getByRole('button', { name: 'Réessayer' }), { state: 'visible' }), `${label} : l'état offre « Réessayer »`);
    await context.setOffline(false);
    const opened = page.locator('header h1');
    await awaitFact(opened.or(failure.and(page.locator('[data-kind="error"]'))), { state: 'visible' });
    if (!(await opened.isVisible())) await failure.getByRole('button', { name: 'Réessayer' }).click();
    check((await awaitFact(failure, { state: 'detached' })) && (await awaitFact(opened, { state: 'visible' })), `${label} : le réseau revenu, l'écran s'ouvre, au plus par « Réessayer »`);
    await context.close();
  }
} finally {
  await browser.close();
  served.close();
}

if (failures.length > 0) {
  console.error(`\n  ${failures.length} invariant(s) rompu(s).`);
  process.exit(1);
}
console.log('\n  Un écran qui ne vient pas le dit, et rien d’autre ne se fige.\n');
