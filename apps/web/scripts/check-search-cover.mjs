/**
 * LA RECHERCHE GÉNÉRALE COUVRE LE BANDEAU DU HAUT (#25904) — le témoin
 * navigateur, dans les deux schémas.
 *
 * Sur iOS, `GlobalSearchView` est un `fullScreenCover` : il couvre la racine
 * et ses surimpressions, la bannière du joueur comprise. Le bandeau du web
 * (`top-band.tsx`, `fixed z-40`) se peignait par-dessus la recherche ouverte,
 * montée avant lui au même étage. La recherche est désormais un `<dialog>`
 * modal, dans la couche supérieure du navigateur.
 *
 * Ce que le témoin mesure, par `document.elementFromPoint` — QUI reçoit le
 * doigt, jamais une comparaison de rectangles :
 *
 *  1. avant : la bannière du joueur est PEINTE et reçoit le doigt à son centre
 *     (garde de vacuité : sans elle, rien ne serait couvert) ;
 *  2. recherche ouverte : au centre de la bannière ET au centre de l'écran,
 *     l'élément touché appartient au dialogue ;
 *  3. au clavier : quarante tabulations ne posent jamais le focus dans le
 *     bandeau ;
 *  4. son en-tête se pose sous l'encoche nue, pas sous la hauteur que la
 *     coquille réserve au bandeau qu'elle couvre ;
 *  5. fermée par sa croix : la bannière reçoit de nouveau le doigt.
 *
 * `CAPTURE_DIR=<dossier>` écrit la capture de chaque schéma, recherche ouverte.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { INSTANT } from './lib/instant.mjs';
import { topBandSettled } from './lib/screen-top.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;
const CAPTURE_DIR = process.env.CAPTURE_DIR ?? null;
if (CAPTURE_DIR !== null) await mkdir(CAPTURE_DIR, { recursive: true });
const TABULATIONS = 40;

const browser = await launchChromium();
const failures = [];
const constate = (ok, what) => {
  if (!ok) failures.push(what);
};

/** Le centre de la bannière et de l'écran, et à qui chacun appartient. */
const touche = (page) =>
  page.evaluate(() => {
    const slot = document.querySelector('[data-top-bars] [data-player-slot="shown"]');
    const box = slot?.getBoundingClientRect() ?? null;
    const at = (x, y) => {
      const hit = document.elementFromPoint(x, y);
      return {
        dialogue: hit?.closest('[data-global-search]') !== null && hit !== null,
        bandeau: hit?.closest('[data-top-bars]') !== null && hit !== null,
      };
    };
    return {
      peinte: box !== null && box.height > 0 && box.width > 0,
      banniere: box === null ? null : at(box.left + box.width / 2, box.top + box.height / 2),
      ecran: at(window.innerWidth / 2, window.innerHeight / 2),
    };
  });

for (const scheme of ['light', 'dark']) {
  const tag = `recherche ${scheme} 390×844`;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
  const page = await context.newPage();
  await page.clock.setFixedTime(INSTANT);

  await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
  await topBandSettled(page);
  const avant = await touche(page);
  constate(avant.peinte, `${tag} : la bannière du joueur n'est pas peinte avant l'ouverture — rien à couvrir, le témoin serait vide`);
  constate(avant.banniere?.bandeau === true, `${tag} : avant l'ouverture, la bannière ne reçoit pas le doigt (${JSON.stringify(avant.banniere)})`);

  await page.evaluate(() => {
    window.history.pushState(null, '', '/chats?search=li');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.waitForSelector('[data-global-search][aria-label]');
  await page.waitForFunction(() => document.querySelector('[data-global-search]')?.getAnimations().every((a) => a.playState === 'finished') === true, undefined, { timeout: 5_000 });
  const ouverte = await touche(page);
  constate(ouverte.peinte, `${tag} : la bannière a quitté le bandeau à l'ouverture — la mesure ne dit plus rien de la couverture`);
  constate(ouverte.banniere?.dialogue === true, `${tag} : au centre de la bannière, le doigt n'atteint pas la recherche (${JSON.stringify(ouverte.banniere)})`);
  const croix = await page.evaluate(() => {
    const sonde = document.createElement('div');
    sonde.style.cssText = 'position:fixed;top:env(safe-area-inset-top, 0px)';
    document.body.appendChild(sonde);
    const encoche = sonde.getBoundingClientRect().top;
    sonde.remove();
    return { haut: document.querySelector('[data-global-search-close]')?.getBoundingClientRect().top ?? null, encoche };
  });
  constate(
    croix.haut !== null && croix.haut <= croix.encoche + 16,
    `${tag} : l'en-tête de la recherche descend sous la hauteur réservée au bandeau qu'elle couvre (croix à ${croix.haut}, encoche ${croix.encoche})`,
  );
  constate(ouverte.ecran.dialogue === true, `${tag} : au centre de l'écran, le doigt n'atteint pas la recherche (${JSON.stringify(ouverte.ecran)})`);
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `search-cover.${scheme}.png`) });

  const fuites = [];
  for (let i = 0; i < TABULATIONS; i += 1) {
    await page.keyboard.press('Tab');
    const fuite = await page.evaluate(() => document.activeElement?.closest('[data-top-bars]') !== null && document.activeElement !== null);
    if (fuite) fuites.push(i + 1);
  }
  constate(fuites.length === 0, `${tag} : le clavier atteint le bandeau sous la recherche (tabulations ${fuites.join(', ')})`);

  await page.click('[data-global-search-close]');
  await page.waitForFunction(() => document.querySelector('[data-global-search]') === null, undefined, { timeout: 5_000 });
  await page.waitForFunction(() => document.querySelector('[data-dialog-ghost]') === null, undefined, { timeout: 5_000 });
  const fermee = await touche(page);
  constate(fermee.banniere?.bandeau === true, `${tag} : fermée, la bannière ne reçoit plus le doigt (${JSON.stringify(fermee.banniere)})`);

  await context.close();
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`check-search-cover : ${failures.length} échec(s)`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check-search-cover : vert — 2 schémas : la recherche ouverte reçoit le doigt au centre de la bannière et de l'écran, ${TABULATIONS} tabulations sans focus dans le bandeau, la bannière revient à la fermeture.`);
