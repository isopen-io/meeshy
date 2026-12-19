#!/usr/bin/env node
/**
 * LE CADRE DE LA VITRINE, MESURÉ DANS UN VRAI NAVIGATEUR (#21170, planche
 * `docs/product/planche-vitrine-meeshy.html` § 3).
 *
 * Les témoins de `src/landing/site-chrome.test.tsx` lisent le HTML et la
 * feuille ; ce qu'ils ne peuvent pas voir, c'est ce que le navigateur en FAIT.
 * Ce gate ouvre les pages PRÉRENDUES de `dist/` (la landing française, la
 * landing arabe, `/privacy`), sans service worker, dans les deux schémas, et
 * mesure :
 *
 *   1. sur téléphone (320, 375, 390 px) : la barre tient sur UNE rangée ; la
 *      navigation, la langue et « Télécharger » n'y sont plus ; le bouton du
 *      menu fait 44 × 44 px au moins ; le document ne défile pas de côté ;
 *   2. le menu `<details>` s'ouvre au toucher, SANS script de la page, et sa
 *      feuille tient dans la largeur de l'écran ; elle porte la navigation et
 *      les sept langues, chacune sur une cible de 44 px ; un second toucher la
 *      referme ;
 *   3. au clavier, le bouton du menu montre son anneau de focus ;
 *   4. sur grand écran (1280 px) : le menu disparaît, la navigation est là, la
 *      barre tient sur une rangée ;
 *   5. le pied montre ses trois groupes et « Supprimer mon compte », chaque
 *      lien sur une cible de 44 px, l'encre des liens à 4,5:1 au moins sur le
 *      fond du pied, dans les deux schémas.
 *
 *   node scripts/check-vitrine-chrome.mjs        après `bun run build`
 */
import { launchChromium } from './lib/browser.mjs';
import { contrastOf } from './lib/contrast.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const DIST = process.env.DIST ?? new URL('../dist/', import.meta.url).pathname;
const PAGES = ['/landing', '/ar', '/privacy'];
const PHONES = [320, 375, 390];
const SCHEMES = ['dark', 'light'];

const served = await startDistServer(DIST, { serviceWorker: false });
const browser = await launchChromium();
const failures = [];
let measures = 0;
const constate = (ok, what) => {
  measures += 1;
  if (!ok) failures.push(what);
};

const barRow = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector('.ld-bar');
    if (bar === null) return null;
    const shown = [...bar.children].filter((el) => {
      const r = el.getBoundingClientRect();
      return getComputedStyle(el).display !== 'none' && r.width > 0 && r.height > 0;
    });
    const centers = shown.map((el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    const display = (selector) => {
      const el = document.querySelector(selector);
      return el === null ? 'absent' : getComputedStyle(el).display;
    };
    const button = document.querySelector('.ld-menu-button')?.getBoundingClientRect();
    return {
      spread: Math.max(...centers) - Math.min(...centers),
      nav: display('.ld-nav'),
      language: display('.ld-bar-language'),
      download: display('.ld-bar > a[data-download]'),
      menu: display('.ld-menu'),
      button: button === undefined ? null : { width: button.width, height: button.height },
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });

for (const scheme of SCHEMES) {
  for (const width of PHONES) {
    const context = await browser.newContext({ viewport: { width, height: 740 }, colorScheme: scheme, hasTouch: true, javaScriptEnabled: true });
    const page = await context.newPage();
    for (const path of PAGES) {
      const tag = `${path} @ ${width} px, ${scheme}`;
      await page.goto(`${served.base}${path}`, { waitUntil: 'load' });
      const row = await barRow(page);
      if (row === null) {
        constate(false, `${tag} : aucune .ld-bar — le gate ne mesure rien`);
        continue;
      }
      constate(row.spread <= 4, `${tag} : la barre passe sur plusieurs rangées (écart de ${Math.round(row.spread)} px entre centres)`);
      constate(row.nav === 'none' && row.language === 'none' && row.download === 'none', `${tag} : la navigation, la langue ou « Télécharger » restent dans la barre (${row.nav}, ${row.language}, ${row.download})`);
      /* repos : ces pages sont les documents PRÉRENDUS de `dist/`, ouverts SANS script de page
         (§ 2 ci-dessus) — aucune couche n'y entre, donc aucune mise au repos (#24609). */
      constate(row.button !== null && row.button.width >= 44 && row.button.height >= 44, `${tag} : le bouton du menu mesure moins de 44 × 44 px`);
      constate(row.overflow <= 0, `${tag} : le document défile de côté de ${row.overflow} px`);

      await page.locator('.ld-menu-button').tap();
      const sheet = await page.evaluate(() => {
        const details = document.querySelector('.ld-menu');
        const panel = document.querySelector('.ld-sheet');
        if (details === null || panel === null) return null;
        const r = panel.getBoundingClientRect();
        const targets = [...panel.querySelectorAll('a')].map((a) => a.getBoundingClientRect().height);
        return {
          open: details.open,
          left: r.left,
          right: r.right,
          viewport: document.documentElement.clientWidth,
          links: panel.querySelectorAll('nav a').length,
          languages: panel.querySelectorAll('a[hreflang]').length,
          smallest: Math.min(...targets),
        };
      });
      if (sheet === null) {
        constate(false, `${tag} : aucun menu`);
        continue;
      }
      constate(sheet.open, `${tag} : le menu ne s'ouvre pas au toucher`);
      constate(sheet.left >= 0 && sheet.right <= sheet.viewport, `${tag} : la feuille du menu sort de l'écran (${Math.round(sheet.left)} → ${Math.round(sheet.right)} sur ${sheet.viewport})`);
      constate(sheet.links >= 3 && sheet.languages === 7, `${tag} : la feuille porte ${sheet.links} liens et ${sheet.languages} langues`);
      constate(sheet.smallest >= 44, `${tag} : une cible du menu mesure ${sheet.smallest} px`);
      await page.locator('.ld-menu-button').tap();
      constate(!(await page.evaluate(() => document.querySelector('.ld-menu')?.open ?? true)), `${tag} : un second toucher ne referme pas le menu`);

      if (width === 375) {
        await page.goto(`${served.base}${path}`, { waitUntil: 'load' });
        const ring = await (async () => {
          for (let step = 0; step < 12; step += 1) {
            await page.keyboard.press('Tab');
            const focused = await page.evaluate(() => {
              const el = document.activeElement;
              return el !== null && el.matches('.ld-menu-button') ? getComputedStyle(el).outlineStyle : null;
            });
            if (focused !== null) return focused;
          }
          return null;
        })();
        constate(ring !== null && ring !== 'none', `${tag} : le bouton du menu n'a pas d'anneau de focus au clavier (${ring})`);

        const footer = await page.evaluate(() => ({
          headings: [...document.querySelectorAll('.ld-footer-heading')].map((h) => h.textContent),
          deletion: document.querySelector('.ld-footer a[href="/account/deletion"]') !== null,
          smallest: Math.min(...[...document.querySelectorAll('.ld-footer-group a, .ld-footer-langs a')].map((a) => a.getBoundingClientRect().height)),
        }));
        constate(footer.headings.length === 3, `${tag} : le pied montre ${footer.headings.length} groupes`);
        constate(footer.deletion, `${tag} : le pied ne mène pas à /account/deletion`);
        constate(footer.smallest >= 44, `${tag} : un lien du pied mesure ${footer.smallest} px`);
        const contrast = await contrastOf(page, '.ld-footer-group a');
        constate(contrast !== null && contrast >= 4.5, `${tag} : l'encre d'un lien du pied est à ${contrast}:1`);
        const heading = await contrastOf(page, '.ld-footer-heading');
        constate(heading !== null && heading >= 4.5, `${tag} : l'en-tête d'un groupe du pied est à ${heading}:1`);
      }
    }
    await context.close();
  }

  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: scheme });
  const page = await desk.newPage();
  for (const path of PAGES) {
    const tag = `${path} @ 1280 px, ${scheme}`;
    await page.goto(`${served.base}${path}`, { waitUntil: 'load' });
    const row = await barRow(page);
    if (row === null) {
      constate(false, `${tag} : aucune .ld-bar`);
      continue;
    }
    constate(row.menu === 'none', `${tag} : le menu reste affiché sur grand écran`);
    constate(row.nav === 'flex', `${tag} : la navigation n'est pas dans la barre (${row.nav})`);
    constate(row.spread <= 4, `${tag} : la barre passe sur plusieurs rangées`);
    constate(row.overflow <= 0, `${tag} : le document défile de côté`);
  }
  await desk.close();
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`\n  check-vitrine-chrome — ${failures.length} écart(s) sur ${measures} mesures :\n`);
  for (const failure of failures) console.error(`    · ${failure}`);
  process.exit(1);
}
console.log(`\n  check-vitrine-chrome — ${measures} mesures : la barre tient sur une rangée, le menu s'ouvre sans script et tient dans l'écran, le pied montre ses trois groupes, en clair et en sombre ✓\n`);
