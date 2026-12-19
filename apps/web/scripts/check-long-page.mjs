#!/usr/bin/env node
/**
 * LE GABARIT DES PAGES LONGUES, MESURÉ DANS UN VRAI NAVIGATEUR (#21170,
 * planche `docs/product/planche-vitrine-meeshy.html` § 5).
 *
 * `src/institutional/long-page.test.tsx` lit le HTML ; ce gate-ci mesure ce
 * que le navigateur en FAIT, sur les pages PRÉRENDUES de `dist/`, sans service
 * worker, dans les deux schémas :
 *
 *   1. sur téléphone (320 et 375 px) : aucun défilement de côté ; le
 *      sommaire de bureau est absent ; celui du téléphone est replié au-delà
 *      de six sections (`/privacy`, `/terms`) et ouvert en deçà
 *      (`/partners`), s'ouvre au toucher sans script, et chacune de ses
 *      entrées est une cible de 44 px ; le titre fait 30 px ; toucher une
 *      entrée amène sa section SOUS l'en-tête collant, jamais dessous ;
 *   2. au clavier, le volet du sommaire montre son anneau de focus ;
 *   3. le fil d'Ariane et la date se lisent à 4,5:1 au moins ;
 *   4. sur grand écran (1280 et 1440 px) : le sommaire du téléphone
 *      disparaît, celui du bureau se tient à GAUCHE de la colonne, reste à
 *      l'écran quand on descend, la colonne garde 44 rem au plus, le titre
 *      monte à 44 px ;
 *   5. la carte d'aide finale porte un seul appel principal.
 *
 *   node scripts/check-long-page.mjs        après `bun run build`
 */
import { launchChromium } from './lib/browser.mjs';
import { contrastOf } from './lib/contrast.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const DIST = process.env.DIST ?? new URL('../dist/', import.meta.url).pathname;
const PAGES = [
  { path: '/privacy', folded: true },
  { path: '/terms', folded: true },
  { path: '/partners', folded: false },
];
const PHONES = [320, 375];
const DESKS = [1280, 1440];
const SCHEMES = ['dark', 'light'];

const served = await startDistServer(DIST, { serviceWorker: false });
const browser = await launchChromium();
const failures = [];
let measures = 0;
const constate = (ok, what) => {
  measures += 1;
  if (!ok) failures.push(what);
};

/** Le défilement est posé quand deux images de suite ne bougent plus — jamais un délai fixe. */
const settled = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        let last = -1;
        let still = 0;
        const frame = () => {
          still = window.scrollY === last ? still + 1 : 0;
          last = window.scrollY;
          if (still >= 2) resolve(undefined);
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );

const layout = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector);
      if (el === null || getComputedStyle(el).display === 'none') return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const toc = document.querySelector('.inst-toc');
    const h1 = document.querySelector('.inst-h1');
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      side: box('.inst-toc-side'),
      phone: box('.inst-toc-phone'),
      column: box('.inst-column'),
      open: toc?.open ?? null,
      h1: h1 === null ? null : parseFloat(getComputedStyle(h1).fontSize),
      crumb: box('.inst-crumb'),
      primaries: document.querySelectorAll('.inst-help .ld-btn--primary').length,
    };
  });

for (const scheme of SCHEMES) {
  for (const width of PHONES) {
    const context = await browser.newContext({ viewport: { width, height: 740 }, colorScheme: scheme, hasTouch: true });
    const page = await context.newPage();
    for (const { path, folded } of PAGES) {
      const tag = `${path} @ ${width} px, ${scheme}`;
      await page.goto(`${served.base}${path}`, { waitUntil: 'load' });
      const before = await layout(page);
      if (before.phone === null) {
        constate(false, `${tag} : aucun sommaire de téléphone — le gate ne mesure rien`);
        continue;
      }
      constate(before.overflow <= 0, `${tag} : le document défile de côté de ${before.overflow} px`);
      constate(before.side === null, `${tag} : le sommaire du bureau s'affiche sur téléphone`);
      constate(before.open === !folded, `${tag} : le sommaire est ${before.open ? 'ouvert' : 'replié'} au chargement`);
      constate(before.h1 !== null && before.h1 >= 30 && before.h1 <= 34, `${tag} : le titre mesure ${before.h1} px`);
      constate(before.crumb !== null, `${tag} : aucun fil d'Ariane`);
      constate(before.primaries === 1, `${tag} : la carte d'aide porte ${before.primaries} appels principaux`);

      if (folded) {
        await page.locator('.inst-toc > summary').tap();
        constate(await page.evaluate(() => document.querySelector('.inst-toc')?.open === true), `${tag} : le sommaire ne s'ouvre pas au toucher`);
      }
      const targets = await page.evaluate(() => [...document.querySelectorAll('.inst-toc a')].map((a) => a.getBoundingClientRect().height));
      /* repos : document long prérendu, sans couche animée — rien à attendre (#24609). */
      constate(targets.length > 0 && Math.min(...targets) >= 44, `${tag} : une entrée du sommaire mesure ${Math.min(...targets)} px`);

      const last = page.locator('.inst-toc a').last();
      const id = ((await last.getAttribute('href')) ?? '').slice(1);
      await last.tap();
      await page.waitForFunction((anchor) => location.hash === `#${anchor}`, id);
      await settled(page);
      const landing = await page.evaluate((anchor) => {
        const heading = document.getElementById(anchor)?.querySelector('h2')?.getBoundingClientRect();
        const header = document.querySelector('.ld-header')?.getBoundingClientRect();
        return heading === undefined || header === undefined ? null : { heading: heading.top, header: header.bottom };
      }, id);
      constate(landing !== null && landing.heading >= landing.header - 1, `${tag} : la section #${id} arrive sous l'en-tête collant (${JSON.stringify(landing)})`);

      if (width === 375) {
        for (const selector of ['.inst-crumb ol', '.inst-meta']) {
          const ratio = await contrastOf(page, selector);
          constate(ratio !== null && ratio >= 4.5, `${tag} : ${selector} se lit à ${ratio}:1`);
        }
      }
    }

    await page.goto(`${served.base}/privacy`, { waitUntil: 'load' });
    const ring = await (async () => {
      for (let step = 0; step < 24; step += 1) {
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => {
          const el = document.activeElement;
          return el !== null && el.matches('.inst-toc > summary') ? getComputedStyle(el).outlineStyle : null;
        });
        if (focused !== null) return focused;
      }
      return null;
    })();
    constate(ring !== null && ring !== 'none', `/privacy @ ${width} px, ${scheme} : le volet du sommaire n'a pas d'anneau de focus au clavier (${ring})`);
    await context.close();
  }

  for (const width of DESKS) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: scheme });
    const page = await context.newPage();
    for (const { path } of PAGES) {
      const tag = `${path} @ ${width} px, ${scheme}`;
      await page.goto(`${served.base}${path}`, { waitUntil: 'load' });
      const view = await layout(page);
      if (view.side === null || view.column === null) {
        constate(false, `${tag} : le sommaire du bureau est absent`);
        continue;
      }
      constate(view.phone === null, `${tag} : le sommaire du téléphone reste affiché`);
      constate(view.side.right <= view.column.left, `${tag} : le sommaire n'est pas à gauche de la colonne`);
      constate(view.column.width <= 704 + 1, `${tag} : la colonne mesure ${Math.round(view.column.width)} px, au-delà de 44 rem`);
      constate(view.h1 === 44, `${tag} : le titre mesure ${view.h1} px`);
      constate(view.overflow <= 0, `${tag} : le document défile de côté`);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
      await settled(page);
      const stuck = await page.evaluate(() => {
        const r = document.querySelector('.inst-toc-side')?.getBoundingClientRect();
        return r === undefined ? null : r.top;
      });
      constate(stuck !== null && stuck >= 0 && stuck < 200, `${tag} : le sommaire ne reste pas à l'écran quand on descend (haut à ${stuck} px)`);
    }
    await context.close();
  }
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`\n  check-long-page — ${failures.length} écart(s) sur ${measures} mesures :\n`);
  for (const failure of failures) console.error(`    · ${failure}`);
  process.exit(1);
}
console.log(`\n  check-long-page — ${measures} mesures : sommaire replié sur téléphone et collé à gauche en bureau, sections sous l'en-tête, titre de 30 à 44 px, en clair et en sombre ✓\n`);
