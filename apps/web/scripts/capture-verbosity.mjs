#!/usr/bin/env node
/**
 * LES MOTS VISIBLES DE CHAQUE VUE (#17587, épure #17584).
 *
 * Ouvre le `dist` (source fixtures) à 390 × 844, l'horloge figée comme
 * `capture.mjs`, pour chaque vue de `verbosity-views.json` ; attend que l'écran
 * soit peint et que le compte se soit STABILISÉ (deux relevés égaux à
 * 250 ms d'écart, `lib/settle-value.mjs` — jamais un délai fixe suivi d'une
 * lecture) ; reprise tant qu'il rend 0 mot ; compte les mots des nœuds texte
 * VISIBLES — au total et dans le premier écran, où chaque MOT est situé
 * (un paragraphe qui affleure au bas de l'écran ne compte que ses mots
 * à l'écran, jamais son texte entier) — et capture la vue dans
 * `render/verbosity/`. Le relevé part dans `render/verbosity-measure.json`, que
 * `check-verbosity.mjs` confronte aux budgets.
 *
 * Un jeton fait seulement de pictogrammes (le badge d'humeur d'un avatar) n'est
 * pas un mot, ni un texte écrit DANS un dessin SVG (le niveau de batterie posé
 * sur l'avatar) : #25440, `lib/visible-words.mjs`.
 *
 * Un texte `sr-only` (la note d'un (i) replié) n'est pas compté : il n'est pas
 * VU. Le contenu d'un volet `<details>` FERMÉ ne l'est pas non plus (#21170) :
 * Chromium le range sous `content-visibility: hidden`, mais `getBoundingClientRect`
 * lui calcule quand même une boîte — seul `checkVisibility()` dit qu'il n'est
 * pas peint. Sans cette garde, la FAQ comptait ses vingt-quatre réponses
 * repliées et le sommaire replié d'une page longue toutes ses entrées. Une vue
 * qui ne se peint pas en fixtures est rangée « non couverte », avec sa raison —
 * jamais omise.
 *
 * Une vue sans adresse — la recherche globale, présentée PAR-DESSUS la liste
 * (#25825) — s'atteint par les GESTES de sa ligne (`steps` : toucher, taper,
 * attendre, `lib/verbosity-gesture.mjs`) et ne compte que les mots de son
 * élément (`scope`) : la liste qu'elle recouvre n'est pas lue.
 *
 * `--write-budgets` réécrit `verbosity-budgets.json` depuis le relevé : c'est
 * ainsi qu'on ABAISSE un budget après une épure. Les relèvements motivés
 * (`releves`) inscrits à la main y sont gardés tels quels.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { waitForValueSettled } from './lib/settle-value.mjs';
import { budgetsFromMeasure } from './lib/verbosity-budgets.mjs';
import { gestureProblems, playGesture } from './lib/verbosity-gesture.mjs';
import { DRAWN_TEXT, PICTOGRAM_TOKEN } from './lib/visible-words.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = `${ROOT}dist/`;
const OUTPUT = `${ROOT}render/verbosity/`;
const INSTANT = new Date('2026-09-07T10:00:00Z');
const ATTEMPTS = 4;
const { viewport, views } = JSON.parse(readFileSync(`${ROOT}verbosity-views.json`, 'utf8'));

const malformed = gestureProblems(views);
if (malformed.length > 0) {
  for (const problem of malformed) console.error(`ECHEC ${problem}`);
  process.exit(1);
}

mkdirSync(OUTPUT, { recursive: true });

const countVisibleWords = ({ screenHeight, pictogram, drawn, scope }) => {
  const pictogramToken = new RegExp(pictogram.source, pictogram.flags);
  const root = scope === null ? document.body : document.querySelector(scope);
  if (root === null) return { total: 0, firstScreen: 0 };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const figures = new Set();
  let total = 0;
  let firstScreen = 0;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent.trim();
    const element = node.parentElement;
    if (text === '' || element === null) continue;
    if (element.closest('[data-player-banner]') !== null) continue;
    if (element.closest(drawn) !== null) continue;
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    if (box.width < 2 || box.height < 2 || style.visibility === 'hidden' || style.opacity === '0') continue;
    if (!element.checkVisibility()) continue;
    const figure = element.closest('[data-kit-figure-value]');
    if (figure !== null) {
      if (figures.has(figure)) continue;
      figures.add(figure);
      total += 1;
      const whole = figure.getBoundingClientRect();
      if (whole.top < screenHeight && whole.bottom > 0) firstScreen += 1;
      continue;
    }
    const words = [...node.textContent.matchAll(/\S+/g)].filter((word) => !pictogramToken.test(word[0]));
    total += words.length;
    if (box.top >= screenHeight || box.bottom <= 0) continue;
    for (const word of words) {
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const rect = range.getBoundingClientRect();
      if (rect.top < screenHeight && rect.bottom > 0) firstScreen += 1;
    }
  }
  return { total, firstScreen };
};

const served = await startDistServer(DIST, { serviceWorker: false });
const browser = await launchChromium();
const context = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: 'light', locale: 'fr-FR' });

const measureView = async ({ name, path, scope = null, steps }) => {
  let gestureFailure = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const page = await context.newPage();
    await page.clock.setFixedTime(INSTANT);
    await page.goto(`${served.base}${path}`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.body.innerText.trim().split(/\s+/).length > 12, null, { timeout: 8000 }).catch(() => {});
    gestureFailure = await playGesture(page, steps).then(() => null, (error) => String(error.message ?? error).split('\n')[0]);
    if (gestureFailure !== null) {
      await page.close();
      continue;
    }
    await page.evaluate(() => document.fonts.ready);
    const counted = await waitForValueSettled(page, countVisibleWords, { screenHeight: viewport.height, pictogram: { source: PICTOGRAM_TOKEN.source, flags: PICTOGRAM_TOKEN.flags }, drawn: DRAWN_TEXT, scope }, { stepMs: 250, attempts: 40, pret: (value) => value.total > 0 });
    if (counted !== undefined) await page.screenshot({ path: `${OUTPUT}${name}.png` });
    await page.close();
    if (counted !== undefined) return { counted };
  }
  if (gestureFailure !== null) return { reason: `geste impossible après ${ATTEMPTS} essais sur ${path} : ${gestureFailure}` };
  return { reason: `0 mot visible après ${ATTEMPTS} essais sur ${path}` };
};

const measured = { views: {}, uncovered: {} };
for (const view of views) {
  if (view.uncovered !== undefined) {
    measured.uncovered[view.name] = view.uncovered;
    console.log(`  non couverte  ${view.name} — ${view.uncovered}`);
    continue;
  }
  const { counted, reason } = await measureView(view);
  if (counted === undefined) {
    measured.uncovered[view.name] = reason;
    console.log(`  non couverte  ${view.name} — ${reason}`);
    continue;
  }
  measured.views[view.name] = counted;
  console.log(`  ${String(counted.total).padStart(5)} mots · ${String(counted.firstScreen).padStart(4)} au premier écran  ${view.name}`);
}

await context.close();
await browser.close();
served.close();

const result = budgetsFromMeasure(measured);
writeFileSync(`${ROOT}render/verbosity-measure.json`, `${JSON.stringify(result, null, 2)}\n`);
if (process.argv.includes('--write-budgets')) {
  const current = JSON.parse(readFileSync(`${ROOT}verbosity-budgets.json`, 'utf8'));
  writeFileSync(`${ROOT}verbosity-budgets.json`, `${JSON.stringify(budgetsFromMeasure(measured, current), null, 2)}\n`);
}
console.log(`\n  relevé : render/verbosity-measure.json · captures : render/verbosity/`);
