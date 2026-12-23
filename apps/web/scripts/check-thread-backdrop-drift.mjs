#!/usr/bin/env node
/**
 * LE FOND DÉFILE EN PROFONDEUR SOUS LE FIL (#24363, #25916).
 *
 * Les témoins `bun test` prouvent que chaque plan DÉCLARE sa dérive
 * (`data-drift`, `--drift-period`, `--drift-factor`). Ce gate mesure, dans un
 * MOTEUR RÉEL et avec la feuille du dépôt (`thread-scene.css`), ce que le CSS
 * en fait :
 *
 *  1. défiler le fil de D fait glisser un plan de D × son facteur, modulo sa
 *     période — la tuile d'un fond simple à ×0,25, chaque couche de profondeur
 *     à SA vitesse (×0,08, ×0,15) ; la tuile se répète, la boucle ne se voit pas ;
 *  2. le glissement passe par `translate` (compositeur), jamais par la position
 *     du fond (repeint) ;
 *  3. sous « Réduire les animations », tout reste fixe ;
 *  4. un plan sans `data-drift` (scène, couche tournée, fond de profondeur,
 *     photo, couleur) reste fixe.
 *
 * Aucune construction n'est requise : un harnais statique pose la racine du fil,
 * la couche et le défileur tels que `routes/thread.tsx` et `design-backdrop.tsx`
 * les rendent.
 */
import { readFileSync } from 'node:fs';

import { launchChromium, reportOpenPages } from './lib/browser.mjs';

const SCENE = readFileSync(new URL('../src/styles/thread-scene.css', import.meta.url), 'utf8').replace(/@import[^;]+;/g, '');
const STRIPES = (period) => `background-image: linear-gradient(#3730A3 0 4px, transparent 4px); background-size: 40px ${period}px; background-repeat: repeat`;

const drifting = (period, factor) => `data-drift style="--drift-period: ${period}px; --drift-factor: ${factor}; ${STRIPES(period)}"`;

/** Un fond simple : la couche ENTIÈRE dérive, à ×0,25. */
const plain = ({ drift }) => `
    <div class="thread-backdrop" data-appearance="design" aria-hidden="true"
      ${drift ? drifting(120, 0.25) : `style="--drift-period: 120px; --drift-factor: 0.25; ${STRIPES(120)}"`}></div>`;

/** Un fond qui porte sa profondeur : la couche du fond reste, ses plans dérivent chacun à sa vitesse. */
const LAYERS = [
  { id: 'lointaine', period: 80, factor: 0.08 },
  { id: 'proche', period: 100, factor: 0.15 },
  { id: 'tuile', period: 120, factor: 0.25 },
  { id: 'tournee', period: 90, factor: null },
];
const deep = () => `
    <div class="thread-backdrop" data-appearance="design" aria-hidden="true" style="background-color: #F7F6FB">
      ${LAYERS.map(({ id, period, factor }) => `<div class="thread-backdrop-layer" data-plan="${id}" ${factor === null ? `style="${STRIPES(period)}"` : drifting(period, factor)}></div>`).join('\n      ')}
    </div>`;

const harness = (backdrop) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
${SCENE}
html, body { margin: 0; }
.thread-root { position: relative; width: 360px; height: 640px; overflow: hidden; }
main.thread-column { position: absolute; inset: 0; overflow-y: auto; }
.spacer { height: 20000px; }
</style></head>
<body>
  <div class="thread-root" style="--accent: #6366F1">${backdrop}
    <main class="thread-column"><div class="spacer"></div></main>
  </div>
</body></html>`;

const offsetsAfter = (page, scrollTop, selectors) =>
  page.evaluate(
    async ({ top, targets }) => {
      document.querySelector('main.thread-column').scrollTop = top;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return targets.map((selector) => {
        const style = getComputedStyle(document.querySelector(selector));
        return { translate: style.translate === 'none' ? 0 : Number.parseFloat(style.translate.split(' ')[1] ?? '0'), backgroundPosition: style.backgroundPosition };
      });
    },
    { top: scrollTop, targets: selectors },
  );

const expected = (scrollTop, period, factor) => (factor === null ? 0 : -((scrollTop * factor) % period));
const SCROLLS = [200, 440, 1000, 4800, 12345];
const failures = [];

const measure = async (page, { label, planes, moves }) => {
  const selectors = planes.map((plane) => plane.selector);
  const start = await offsetsAfter(page, 0, selectors);
  for (const scrollTop of SCROLLS) {
    const offsets = await offsetsAfter(page, scrollTop, selectors);
    planes.forEach((plane, index) => {
      const { translate, backgroundPosition } = offsets[index];
      const want = moves ? expected(scrollTop, plane.period, plane.factor) : 0;
      console.log(`  ${label} · ${plane.name} · défilé ${scrollTop}px → ${translate.toFixed(1)}px (attendu ${want.toFixed(1)})`);
      if (Math.abs(translate - want) > 1) failures.push(`${label} · ${plane.name} : à ${scrollTop}px le plan glisse de ${translate}px, attendu ${want}px`);
      if (backgroundPosition !== start[index].backgroundPosition) failures.push(`${label} · ${plane.name} : la position du fond a changé (${backgroundPosition}) — le glissement doit passer par translate`);
    });
  }
};

const browser = await launchChromium();
try {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const page = await browser.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 1, reducedMotion });
    const moves = reducedMotion === 'no-preference';
    for (const drift of [true, false]) {
      await page.setContent(harness(plain({ drift })));
      await measure(page, {
        label: `${reducedMotion} · fond simple`,
        planes: [{ name: drift ? 'tuile ×0,25' : 'sans dérive', selector: '.thread-backdrop', period: 120, factor: drift ? 0.25 : null }],
        moves,
      });
    }
    await page.setContent(harness(deep()));
    await measure(page, {
      label: `${reducedMotion} · profondeur`,
      planes: [
        { name: 'fond', selector: '.thread-backdrop', period: 1, factor: null },
        ...LAYERS.map(({ id, period, factor }) => ({ name: factor === null ? `${id} (fixe)` : `${id} ×${factor}`, selector: `[data-plan="${id}"]`, period, factor })),
      ],
      moves,
    });
    await page.close();
  }
} catch (error) {
  reportOpenPages();
  throw error;
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`✗ check-thread-backdrop-drift : ${failures.length} défaut(s)\n${failures.map((line) => `  - ${line}`).join('\n')}`);
  process.exit(1);
}
console.log('✓ check-thread-backdrop-drift : chaque plan glisse à sa vitesse (×0,25, ×0,15, ×0,08) modulo sa période, par translate ; tout reste fixe sous « Réduire les animations » ou sans dérive');
