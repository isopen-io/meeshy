#!/usr/bin/env node
/**
 * L'AIDE ET LE CONTACT, MESURÉS DANS UN VRAI NAVIGATEUR (#21170, planche
 * `docs/product/planche-vitrine-meeshy.html` § 6 et § 7).
 *
 * `src/institutional/help-faq.test.tsx` lit le HTML ; ce gate-ci mesure ce que
 * le navigateur en FAIT, sur les pages PRÉRENDUES de `dist/`, sans service
 * worker, dans les deux schémas :
 *
 *   1. /faq sur téléphone (320 et 375 px) : aucun défilement de côté de la
 *      page ; les thèmes sont une rangée de puces de 44 px qui défile en
 *      elle-même ; chaque question est un volet d'au moins 44 px, la première
 *      ouverte, les autres repliées ; un toucher ouvre un volet SANS script et
 *      laisse l'autre ouvert ; au clavier, le volet montre son anneau de focus ;
 *      surtitre, puces et questions se lisent à 4,5:1 au moins ;
 *   2. /faq#qui-traduit-mes-messages ouvre le volet de la question, et la
 *      question arrive sous l'en-tête collant, jamais dessous ;
 *   3. /contact sur téléphone : trois cartes empilées, l'e-mail en tête, des
 *      appels de 44 px, aucun défilement de côté ;
 *   4. sur grand écran (1280 et 1440 px) : /faq garde son sommaire « Thèmes »
 *      à gauche de la colonne et retire les puces ; /contact pose ses trois
 *      cartes sur une rangée.
 *
 *   node scripts/check-help-pages.mjs        après `bun run build`
 */
import { launchChromium } from './lib/browser.mjs';
import { contrastOf } from './lib/contrast.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const DIST = process.env.DIST ?? new URL('../dist/', import.meta.url).pathname;
const PHONES = [320, 375];
const DESKS = [1280, 1440];
const SCHEMES = ['dark', 'light'];
const ANCHOR = 'qui-traduit-mes-messages';

const served = await startDistServer(DIST, { serviceWorker: false });
const browser = await launchChromium();
const failures = [];
let measures = 0;
const constate = (ok, what) => {
  measures += 1;
  if (!ok) failures.push(what);
};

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

const faqLayout = (page) =>
  page.evaluate(() => {
    const visible = (el) => el !== null && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
    const panels = [...document.querySelectorAll('details.inst-qa')];
    const chipsRow = document.querySelector('.inst-chips ul');
    const column = document.querySelector('.inst-column')?.getBoundingClientRect();
    const side = document.querySelector('.inst-toc-side');
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      panels: panels.length,
      opened: panels.map((d) => d.open),
      summaries: panels.map((d) => d.querySelector('summary').getBoundingClientRect().height),
      chips: visible(chipsRow) ? [...chipsRow.querySelectorAll('a')].map((a) => a.getBoundingClientRect().height) : null,
      chipsScrollInside: chipsRow === null ? null : getComputedStyle(chipsRow).overflowX,
      folded: document.querySelector('.inst-toc') !== null,
      side: visible(side) ? { right: side.getBoundingClientRect().right, label: side.querySelector('h2')?.textContent ?? '' } : null,
      columnLeft: column?.left ?? null,
    };
  });

const contactLayout = (page) =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll('.inst-contact-card')].map((el) => {
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), left: Math.round(r.left), title: el.querySelector('h2')?.textContent ?? '' };
    });
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      cards,
      buttons: [...document.querySelectorAll('.inst-contact-card .ld-btn')].map((a) => a.getBoundingClientRect().height),
      mailto: document.querySelector('.inst-contact-card a[href^="mailto:"]')?.getAttribute('href') ?? null,
    };
  });

for (const scheme of SCHEMES) {
  for (const width of PHONES) {
    const context = await browser.newContext({ viewport: { width, height: 740 }, colorScheme: scheme, hasTouch: true });
    const page = await context.newPage();
    const tag = `/faq @ ${width} px, ${scheme}`;

    await page.goto(`${served.base}/faq`, { waitUntil: 'load' });
    const faq = await faqLayout(page);
    constate(faq.panels >= 20, `${tag} : ${faq.panels} volets de question — le gate ne mesure rien`);
    constate(faq.overflow <= 0, `${tag} : la page défile de côté de ${faq.overflow} px`);
    constate(faq.chips !== null && faq.chips.length >= 4, `${tag} : aucune rangée de puces de thème`);
    constate(faq.chips !== null && Math.min(...faq.chips) >= 44, `${tag} : une puce de thème mesure ${faq.chips === null ? '?' : Math.min(...faq.chips)} px`);
    constate(faq.chipsScrollInside === 'auto', `${tag} : la rangée de puces ne défile pas en elle-même (${faq.chipsScrollInside})`);
    constate(!faq.folded, `${tag} : la FAQ porte encore le sommaire replié des pages longues`);
    constate(faq.side === null, `${tag} : le sommaire du bureau s'affiche sur téléphone`);
    constate(faq.opened[0] === true && faq.opened.slice(1).every((o) => !o), `${tag} : au chargement, ouverts = ${faq.opened.filter(Boolean).length} (la première seule attendue)`);
    constate(Math.min(...faq.summaries) >= 44, `${tag} : une question mesure ${Math.min(...faq.summaries)} px`);

    await page.locator('details.inst-qa > summary').nth(1).tap();
    const both = await page.evaluate(() => [...document.querySelectorAll('details.inst-qa')].slice(0, 2).map((d) => d.open));
    constate(both[0] === true && both[1] === true, `${tag} : toucher une question ne l'ouvre pas, ou referme l'autre (${JSON.stringify(both)})`);

    if (width === 375) {
      for (const selector of ['.inst-theme-title', '.inst-chip', 'details.inst-qa > summary', '.inst-qa-answer p']) {
        const ratio = await contrastOf(page, selector);
        constate(ratio !== null && ratio >= 4.5, `${tag} : ${selector} se lit à ${ratio}:1`);
      }
    }

    const ring = await (async () => {
      for (let step = 0; step < 60; step += 1) {
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => {
          const el = document.activeElement;
          return el !== null && el.matches('details.inst-qa > summary') ? getComputedStyle(el).outlineStyle : null;
        });
        if (focused !== null) return focused;
      }
      return null;
    })();
    constate(ring !== null && ring !== 'none', `${tag} : une question n'a pas d'anneau de focus au clavier (${ring})`);

    await page.goto(`${served.base}/faq#${ANCHOR}`, { waitUntil: 'load' });
    await settled(page);
    const landing = await page.evaluate((anchor) => {
      const details = document.getElementById(anchor)?.closest('details');
      const summary = details?.querySelector('summary')?.getBoundingClientRect();
      const header = document.querySelector('.ld-header')?.getBoundingClientRect();
      return details === null || details === undefined || summary === undefined || header === undefined
        ? null
        : { open: details.open, summary: summary.top, header: header.bottom, bottom: summary.bottom };
    }, ANCHOR);
    constate(landing !== null && landing.open, `${tag} : /faq#${ANCHOR} n'ouvre pas le volet de sa question`);
    constate(
      landing !== null && landing.summary >= landing.header - 1 && landing.bottom <= 740,
      `${tag} : la question de #${ANCHOR} n'arrive pas sous l'en-tête collant (${JSON.stringify(landing)})`,
    );

    const ctag = `/contact @ ${width} px, ${scheme}`;
    await page.goto(`${served.base}/contact`, { waitUntil: 'load' });
    const contact = await contactLayout(page);
    constate(contact.cards.length === 3, `${ctag} : ${contact.cards.length} cartes de contact`);
    constate(contact.overflow <= 0, `${ctag} : la page défile de côté de ${contact.overflow} px`);
    constate(
      contact.cards.length === 3 && contact.cards[0].top < contact.cards[1].top && contact.cards[1].top < contact.cards[2].top && new Set(contact.cards.map((c) => c.left)).size === 1,
      `${ctag} : les cartes ne s'empilent pas (${JSON.stringify(contact.cards)})`,
    );
    constate(contact.cards[0]?.title === 'Nous écrire', `${ctag} : l'e-mail n'est pas en tête`);
    constate(contact.mailto === 'mailto:contact@meeshy.me', `${ctag} : l'e-mail ne s'ouvre pas d'un toucher (${contact.mailto})`);
    constate(contact.buttons.length === 2 && Math.min(...contact.buttons) >= 44 && Math.max(...contact.buttons) <= 48, `${ctag} : un appel mesure ${contact.buttons.join(', ')} px (44 au moins, une ligne)`);
    if (width === 375) {
      const ratio = await contrastOf(page, '.inst-contact-card h2');
      constate(ratio !== null && ratio >= 4.5, `${ctag} : le titre de carte se lit à ${ratio}:1`);
    }
    await context.close();
  }

  for (const width of DESKS) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: scheme });
    const page = await context.newPage();
    const tag = `/faq @ ${width} px, ${scheme}`;
    await page.goto(`${served.base}/faq`, { waitUntil: 'load' });
    const faq = await faqLayout(page);
    constate(faq.side !== null && faq.side.label === 'Thèmes', `${tag} : aucun sommaire « Thèmes » en bureau (${JSON.stringify(faq.side)})`);
    constate(faq.side !== null && faq.columnLeft !== null && faq.side.right <= faq.columnLeft, `${tag} : le sommaire des thèmes n'est pas à gauche de la colonne`);
    constate(faq.chips === null, `${tag} : les puces de thème restent affichées en bureau`);
    constate(faq.overflow <= 0, `${tag} : la page défile de côté`);

    const ctag = `/contact @ ${width} px, ${scheme}`;
    await page.goto(`${served.base}/contact`, { waitUntil: 'load' });
    const contact = await contactLayout(page);
    constate(
      contact.cards.length === 3 && new Set(contact.cards.map((c) => c.top)).size === 1,
      `${ctag} : les trois cartes ne tiennent pas sur une rangée (${JSON.stringify(contact.cards)})`,
    );
    constate(contact.overflow <= 0, `${ctag} : la page défile de côté`);
    constate(contact.buttons.length === 2 && Math.max(...contact.buttons) <= 48, `${ctag} : un appel passe sur deux lignes (${contact.buttons.join(', ')} px)`);
    await context.close();
  }
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`\n  check-help-pages — ${failures.length} écart(s) sur ${measures} mesures :\n`);
  for (const failure of failures) console.error(`    · ${failure}`);
  process.exit(1);
}
console.log(`\n  check-help-pages — ${measures} mesures : FAQ en volets sans script, une ancre ouvre sa question sous l'en-tête, thèmes en puces sur téléphone et en sommaire en bureau, contact en trois cartes, en clair et en sombre ✓\n`);
