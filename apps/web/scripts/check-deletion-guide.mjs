#!/usr/bin/env node
/**
 * LE GUIDE DE `/account/deletion`, MESURÉ DANS UN VRAI NAVIGATEUR (#21170,
 * planche `docs/product/planche-vitrine-meeshy.html` § 8).
 *
 * `src/institutional/deletion-guide-document.test.ts` lit le HTML ; ce gate-ci
 * mesure ce que le navigateur en FAIT, sur les documents PRÉRENDUS de `dist/`
 * (`account-deletion/<langue>.html`, ceux que nginx sert sans jeton ni
 * compte), sans service worker, dans les deux schémas :
 *
 *   1. sur téléphone (320 et 375 px) : aucun défilement de côté ; les quatre
 *      étapes, puis le bouton « Se connecter pour supprimer mon compte » sur
 *      toute la largeur et à 44 px au moins, puis « supprimé », « conservé »,
 *      le délai et l'aide, dans l'ordre du document ; aucun glyphe dans le
 *      contenu ; titres, étapes et listes à 4,5:1 au moins ;
 *   2. sur grand écran (1280 et 1440 px) : la démarche (étapes, bouton) au
 *      début de la ligne, les quatre cartes en face (supprimé, conservé,
 *      délai, aide), empilées sans trou ; en arabe, le tout retourné.
 *
 *   node scripts/check-deletion-guide.mjs        après `bun run build`
 */
import { launchChromium } from './lib/browser.mjs';
import { contrastOf } from './lib/contrast.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const DIST = process.env.DIST ?? new URL('../dist/', import.meta.url).pathname;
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

const layout = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector);
      if (el === null) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top + window.scrollY), bottom: Math.round(r.bottom + window.scrollY), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const main = document.querySelector('main');
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      steps: document.querySelectorAll('.dg-stepper > li').length,
      glyphs: main === null ? -1 : main.querySelectorAll('svg, img').length,
      signIn: box('.dg-steps .ld-btn'),
      stepsBox: box('.dg-steps'),
      deleted: box('.dg-deleted'),
      kept: box('.dg-kept'),
      delay: box('.dg-delay'),
      help: box('.dg-help'),
      main: box('.dg-main'),
    };
  });

for (const scheme of SCHEMES) {
  for (const width of PHONES) {
    const context = await browser.newContext({ viewport: { width, height: 740 }, colorScheme: scheme, hasTouch: true });
    const page = await context.newPage();
    const tag = `/account/deletion @ ${width} px, ${scheme}`;
    await page.goto(`${served.base}/account-deletion/fr.html`, { waitUntil: 'load' });
    const l = await layout(page);
    constate(l.steps === 4, `${tag} : ${l.steps} étapes — le gate ne mesure rien`);
    constate(l.overflow <= 0, `${tag} : la page défile de côté de ${l.overflow} px`);
    constate(l.glyphs === 0, `${tag} : ${l.glyphs} glyphe(s) dans le contenu — la page est une information, pas une alerte`);
    /* repos : document institutionnel prérendu, sans couche animée — rien à attendre (#24609). */
    constate(l.signIn !== null && l.signIn.height >= 44, `${tag} : le bouton de connexion mesure ${l.signIn?.height} px`);
    constate(l.signIn !== null && l.stepsBox !== null && Math.abs(l.signIn.width - l.stepsBox.width) <= 1, `${tag} : le bouton de connexion ne tient pas toute la largeur`);
    const order = [l.stepsBox, l.deleted, l.kept, l.delay, l.help];
    constate(
      order.every((b) => b !== null) && order.every((b, i) => i === 0 || b.top >= order[i - 1].bottom),
      `${tag} : l'ordre étapes, supprimé, conservé, délai, aide n'est pas celui de la page (${JSON.stringify(order.map((b) => b?.top))})`,
    );
    if (width === 375) {
      for (const selector of ['.dg-h1', '.dg-intro', '.dg-h2', '.dg-stepper li:nth-child(2)', '.dg-card h2', '.dg-list li', '.dg-card p', '.dg-crumb ol']) {
        const ratio = await contrastOf(page, selector);
        constate(ratio !== null && ratio >= 4.5, `${tag} : ${selector} se lit à ${ratio}:1`);
      }
    }
    await context.close();
  }

  for (const width of DESKS) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
    const page = await context.newPage();
    for (const language of ['fr', 'ar']) {
      const tag = `/account/deletion?lang=${language} @ ${width} px, ${scheme}`;
      await page.goto(`${served.base}/account-deletion/${language}.html`, { waitUntil: 'load' });
      const l = await layout(page);
      const rtl = language === 'ar';
      const startSide = (a, b) => (rtl ? a.left >= b.right : a.right <= b.left);
      constate(l.overflow <= 0, `${tag} : la page défile de côté`);
      constate(l.stepsBox !== null && l.deleted !== null && startSide(l.stepsBox, l.deleted), `${tag} : la démarche n'est pas du côté du début de ligne`);
      const cards = [l.deleted, l.kept, l.delay, l.help];
      constate(
        cards.every((b) => b !== null) && cards.every((b) => b.left === cards[0].left) && cards.every((b, i) => i === 0 || (b.top >= cards[i - 1].bottom && b.top - cards[i - 1].bottom <= 16)),
        `${tag} : supprimé, conservé, délai et aide ne s'empilent pas collés dans la colonne d'en face (${JSON.stringify(cards)})`,
      );
      constate(l.signIn !== null && l.stepsBox !== null && l.signIn.width < l.stepsBox.width, `${tag} : le bouton de connexion s'étire sur toute la colonne en bureau`);
    }
    await context.close();
  }
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`\n  check-deletion-guide — ${failures.length} écart(s) sur ${measures} mesures :\n`);
  for (const failure of failures) console.error(`    · ${failure}`);
  process.exit(1);
}
console.log(`\n  check-deletion-guide — ${measures} mesures : le guide de /account/deletion se lit sans glyphe d'alerte, sans défilement de côté, étapes puis bouton puis données sur téléphone, la démarche et ses quatre cartes en deux colonnes sans trou en bureau (retournées en arabe), en clair et en sombre ✓\n`);
