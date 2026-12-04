#!/usr/bin/env node
/**
 * LA LANDING, MESURÉE DANS UN VRAI NAVIGATEUR (#21170, planche
 * `docs/product/planche-vitrine-meeshy.html` § 4 et § 12).
 *
 * Les témoins de `src/landing/*.test.tsx` lisent le HTML et la feuille ; ce
 * gate mesure ce que le navigateur en FAIT, sur les landings PRÉRENDUES de
 * `dist/` (française, allemande — la plus longue —, arabe), sans service
 * worker, dans les deux schémas :
 *
 *   1. sur téléphone tactile (320, 375 px) : le héros se lit promesse →
 *      boutiques → aperçu → lien vers /world ; le QR s'efface (on ne flashe
 *      pas son propre écran) et le lien reste ; le document ne défile pas de
 *      côté ; le titre ne descend pas sous 36 px ;
 *   2. sur grand écran (1280, 1440 px) : deux colonnes — la promesse puis le
 *      QR d'un côté, les boutiques à hauteur du titre puis l'aperçu de
 *      l'autre (retournées en arabe) ; le titre ne dépasse pas 60 px ; les
 *      trois étapes tiennent sur une rangée, les quatre atouts aussi ;
 *   3. partout : le halo s'arrête à 520 px, la première étape nomme le lien
 *      /world, la section World Wide ne porte plus de QR, et le texte des
 *      étapes tient 4,5:1, et « Créer un compte » est le bouton principal de
 *      la barre (même dégradé, même encre — son contraste est celui de la
 *      barre, que `check-vitrine-chrome.mjs` couvre).
 *
 *   node scripts/check-landing-hero.mjs        après `bun run build`
 */
import { launchChromium } from './lib/browser.mjs';
import { contrastOf } from './lib/contrast.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const DIST = process.env.DIST ?? new URL('../dist/', import.meta.url).pathname;
const PAGES = ['/landing', '/de', '/ar'];
const SCHEMES = ['dark', 'light'];

const served = await startDistServer(DIST, { serviceWorker: false });
const browser = await launchChromium();
const failures = [];
let measures = 0;
const constate = (ok, what) => {
  measures += 1;
  if (!ok) failures.push(what);
};

const measure = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector);
      if (el === null || getComputedStyle(el).display === 'none') return null;
      const r = el.getBoundingClientRect();
      return { top: r.top + scrollY, bottom: r.bottom + scrollY, left: r.left, right: r.right, width: r.width, height: r.height };
    };
    const tops = (selector) => [...document.querySelectorAll(selector)].map((el) => Math.round(el.getBoundingClientRect().top));
    return {
      rtl: document.documentElement.dir === 'rtl',
      title: box('.ld-hero h1'),
      titleSize: Number.parseFloat(getComputedStyle(document.querySelector('.ld-hero h1')).fontSize),
      copy: box('.ld-hero-copy'),
      stores: box('.ld-hero > .ld-stores'),
      preview: box('.ld-hero > .ld-preview'),
      entry: box('.ld-hero-entry'),
      qrImage: box('.ld-hero .ld-qr img'),
      link: box('.ld-hero [data-world-link]'),
      glow: box('.ld-glow'),
      firstStep: document.querySelector('#comment li')?.textContent ?? '',
      worldQr: document.querySelectorAll('#world [data-world-qr]').length,
      steps: tops('#comment li'),
      features: tops('.ld-feature'),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });

const ordered = (...values) => values.every((value, index) => index === 0 || values[index - 1] <= value);

for (const scheme of SCHEMES) {
  for (const width of [320, 375]) {
    const context = await browser.newContext({ viewport: { width, height: 740 }, colorScheme: scheme, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    for (const path of PAGES) {
      const tag = `${path} @ ${width} px, ${scheme}`;
      await page.goto(`${served.base}${path}`, { waitUntil: 'load' });
      const m = await measure(page);
      if (m.title === null || m.stores === null || m.preview === null || m.entry === null) {
        constate(false, `${tag} : le héros n'a pas ses quatre zones — le gate ne mesure rien`);
        continue;
      }
      constate(ordered(m.title.bottom, m.stores.top, m.preview.top, m.entry.top), `${tag} : le héros ne se lit pas promesse → boutiques → aperçu → lien (${Math.round(m.title.bottom)}, ${Math.round(m.stores.top)}, ${Math.round(m.preview.top)}, ${Math.round(m.entry.top)})`);
      constate(m.qrImage === null, `${tag} : le QR reste affiché sur un écran tactile`);
      constate(m.link !== null && m.link.height > 0, `${tag} : le lien en clair vers /world n'est pas affiché`);
      constate(m.titleSize >= 36, `${tag} : le titre descend à ${m.titleSize} px`);
      constate(m.overflow <= 0, `${tag} : le document défile de côté de ${m.overflow} px`);
      constate(m.glow !== null && m.glow.height <= 520, `${tag} : le halo descend à ${m.glow?.height} px`);
      constate(m.firstStep.includes('meeshy.me/world'), `${tag} : la première étape ne nomme pas le lien /world`);
      constate(m.worldQr === 0, `${tag} : la section World Wide porte encore un QR`);
      const step = await contrastOf(page, '#comment li p');
      constate(step !== null && step >= 4.5, `${tag} : le texte d'une étape est à ${step}:1`);
    }
    await context.close();
  }

  for (const width of [1280, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
    const page = await context.newPage();
    for (const path of PAGES) {
      const tag = `${path} @ ${width} px, ${scheme}`;
      await page.goto(`${served.base}${path}`, { waitUntil: 'load' });
      const m = await measure(page);
      if (m.copy === null || m.stores === null || m.preview === null || m.entry === null || m.title === null) {
        constate(false, `${tag} : le héros n'a pas ses quatre zones`);
        continue;
      }
      const side = m.rtl ? m.stores.right <= m.copy.left : m.stores.left >= m.copy.right;
      constate(side, `${tag} : les boutiques ne sont pas dans la colonne en face de la promesse`);
      constate(Math.abs(m.stores.top - m.title.top) <= 40, `${tag} : les boutiques ne sont pas à hauteur du titre (${Math.round(m.stores.top - m.title.top)} px d'écart)`);
      constate(m.preview.top >= m.stores.bottom && Math.abs(m.preview.left - m.stores.left) <= 1, `${tag} : l'aperçu ne suit pas les boutiques dans leur colonne`);
      constate(m.entry.top >= m.copy.bottom && Math.abs(m.entry.left - m.copy.left) <= 1, `${tag} : le QR ne suit pas la promesse dans sa colonne`);
      constate(m.qrImage !== null && m.qrImage.width >= 120, `${tag} : le QR n'est pas affiché sur grand écran`);
      constate(m.titleSize <= 60, `${tag} : le titre monte à ${m.titleSize} px`);
      constate(new Set(m.steps).size === 1 && m.steps.length === 3, `${tag} : les trois étapes ne tiennent pas sur une rangée (${m.steps.join(', ')})`);
      constate(new Set(m.features).size === 1 && m.features.length === 4, `${tag} : les quatre atouts ne tiennent pas sur une rangée (${m.features.join(', ')})`);
      constate(m.overflow <= 0, `${tag} : le document défile de côté`);
      const account = await page.evaluate(() => {
        const look = (selector) => {
          const el = document.querySelector(selector);
          return el === null ? null : `${getComputedStyle(el).backgroundImage} / ${getComputedStyle(el).color}`;
        };
        return { world: look('#world [data-session-visitor]'), header: look('.ld-bar .ld-btn--primary') };
      });
      constate(account.world !== null && account.world.includes('gradient') && account.world === account.header, `${tag} : « Créer un compte » n'est pas le bouton principal de la vitrine (${account.world})`);
    }
    await context.close();
  }
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`\n  check-landing-hero — ${failures.length} écart(s) sur ${measures} mesures :\n`);
  for (const failure of failures) console.error(`    · ${failure}`);
  process.exit(1);
}
console.log(`\n  check-landing-hero — ${measures} mesures : le héros se lit promesse → boutiques → aperçu → lien sur téléphone, en deux colonnes sur grand écran, le halo borné, les étapes commencent par le QR, en clair et en sombre ✓\n`);
