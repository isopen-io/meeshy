#!/usr/bin/env node
/**
 * LE MENU DE L'APERÇU TENU SE VOIT (#21773).
 *
 * Un clic droit sur une rangée de la liste ouvre la grappe d'aperçu
 * (`ConversationPeekCluster`, #17243) : la carte, puis le menu qu'on tire. La loi
 * (`lib/view/peek-sheet.ts`) donne les décalages ; seul un moteur réel dit si
 * le menu, posé par la feuille de style, tombe DANS l'écran. Mesuré sur le
 * `dist` construit (source fixtures), à 390 × 844 et à 1280 × 900 :
 *
 *  1. au cran compact, la poignée et les trois premières actions sont dans
 *     l'écran ET dans la grappe (qui coupe ce qui dépasse en bas) ;
 *  2. étendu, toutes les actions le sont.
 */
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });

const failures = [];
let invariants = 0;
const check = (ok, what) => {
  invariants += 1;
  if (!ok) failures.push(what);
};

const settled = (page) =>
  page.waitForFunction(
    () =>
      document.getAnimations().every((animation) => {
        const timing = animation.effect?.getComputedTiming();
        return animation.playState !== 'running' || timing === undefined || timing.endTime === Infinity || Number(timing.endTime) > 2_000;
      }),
    null,
    { timeout: 5_000 },
  );

const visibleRows = (page) =>
  page.evaluate(() => {
    const cluster = document.querySelector('[data-conversation-peek]')?.getBoundingClientRect();
    const inside = (r) => cluster !== undefined && r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.top >= cluster.top - 0.5 && r.bottom <= cluster.bottom + 0.5;
    const handle = document.querySelector('[data-peek-handle]');
    const rows = [...document.querySelectorAll('[data-peek-sheet] [role^="menuitem"]')];
    return {
      poignee: handle === null ? null : inside(handle.getBoundingClientRect()),
      lignes: rows.map((row) => inside(row.getBoundingClientRect())),
      menu: Math.round(document.querySelector('[data-peek-sheet]')?.getBoundingClientRect().top ?? -1),
    };
  });

const browser = await launchChromium();
try {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    const g = `${viewport.width}×${viewport.height}`;
    const context = await browser.newContext({ viewport, locale: 'fr-FR' });
    const page = await context.newPage();
    await page.goto(`${served.base}/chats`, { waitUntil: 'load' });
    await page.waitForSelector('[data-row]');
    await page.click('[data-row]', { button: 'right' });
    await page.waitForSelector('[data-peek-sheet]');
    await settled(page);
    const compact = await visibleRows(page);
    check(compact.lignes.length >= 3, `${g} : le menu de l'aperçu porte au moins trois actions (${compact.lignes.length})`);
    check(compact.poignee !== false, `${g} : au cran compact, la poignée est dans l'écran (haut du menu ${compact.menu})`);
    check(
      compact.lignes.slice(0, 3).every(Boolean),
      `${g} : au cran compact, les trois premières actions sont dans l'écran (haut du menu ${compact.menu}) — ${JSON.stringify(compact.lignes)}`,
    );
    if (compact.poignee === true) {
      await page.click('[data-peek-handle]');
      await settled(page);
    }
    const etendu = await visibleRows(page);
    check(etendu.lignes.length > 0 && etendu.lignes.every(Boolean), `${g} : étendu, toutes les actions sont dans l'écran — ${JSON.stringify(etendu.lignes)}`);
    await context.close();
  }
} finally {
  await browser.close();
  await served.close?.();
}

if (failures.length > 0) {
  console.error(`check-conversation-peek : ${failures.length} invariant(s) rompu(s) sur ${invariants}`);
  for (const failure of failures) console.error(`  · ${failure}`);
  process.exit(1);
}
console.log(`check-conversation-peek : vert — ${invariants} invariants : au cran compact la poignée et trois actions, étendu toutes, dans l'écran, à 390×844 et 1280×900.`);
