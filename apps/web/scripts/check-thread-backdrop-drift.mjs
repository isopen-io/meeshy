#!/usr/bin/env node
/**
 * LE FOND EN TUILE DÉFILE EN PROFONDEUR SOUS LE FIL (#24363).
 *
 * Le témoin `bun test` prouve que la couche DÉCLARE sa période (`data-drift`,
 * `--drift-period`). Ce gate mesure, dans un MOTEUR RÉEL et avec la feuille du
 * dépôt (`thread-scene.css`), ce que le CSS en fait :
 *
 *  1. défiler le fil de D fait glisser la couche de D × 0,25, modulo une
 *     période — la tuile se répète, la boucle ne se voit pas ;
 *  2. le glissement passe par `translate` (compositeur), jamais par la position
 *     du fond (repeint) ;
 *  3. sous « Réduire les animations », la couche reste fixe ;
 *  4. une couche sans `data-drift` (scène, photo, couleur) reste fixe.
 *
 * Aucune construction n'est requise : un harnais statique pose la racine du fil,
 * la couche et le défileur tels que `routes/thread.tsx` les rend.
 */
import { readFileSync } from 'node:fs';

import { launchChromium, reportOpenPages } from './lib/browser.mjs';

const SCENE = readFileSync(new URL('../src/styles/thread-scene.css', import.meta.url), 'utf8').replace(/@import[^;]+;/g, '');
const PERIOD = 120;

const harness = ({ drift }) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
${SCENE}
html, body { margin: 0; }
.thread-root { position: relative; width: 360px; height: 640px; overflow: hidden; }
main.thread-column { position: absolute; inset: 0; overflow-y: auto; }
.spacer { height: 20000px; }
</style></head>
<body>
  <div class="thread-root" style="--accent: #6366F1">
    <div class="thread-backdrop" data-appearance="design" ${drift ? 'data-drift' : ''} aria-hidden="true"
      style="--drift-period: ${PERIOD}px; background-color: #F7F6FB; background-image: linear-gradient(#3730A3 0 4px, transparent 4px); background-size: 40px ${PERIOD}px; background-repeat: repeat"></div>
    <main class="thread-column"><div class="spacer"></div></main>
  </div>
</body></html>`;

const offsetAfter = (page, scrollTop) =>
  page.evaluate(async (top) => {
    const scroller = document.querySelector('main.thread-column');
    scroller.scrollTop = top;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const style = getComputedStyle(document.querySelector('.thread-backdrop'));
    const translate = style.translate === 'none' ? 0 : Number.parseFloat(style.translate.split(' ')[1] ?? '0');
    return { translate, backgroundPosition: style.backgroundPosition };
  }, scrollTop);

const expected = (scrollTop) => -((scrollTop * 0.25) % PERIOD);
const failures = [];
const browser = await launchChromium();
try {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const page = await browser.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 1, reducedMotion });
    for (const drift of [true, false]) {
      await page.setContent(harness({ drift }));
      const label = `${reducedMotion} · ${drift ? 'tuile' : 'sans dérive'}`;
      const start = await offsetAfter(page, 0);
      for (const scrollTop of [200, 440, 1000, 4800, 12345]) {
        const { translate, backgroundPosition } = await offsetAfter(page, scrollTop);
        const want = drift && reducedMotion === 'no-preference' ? expected(scrollTop) : 0;
        console.log(`  ${label} · défilé ${scrollTop}px → couche ${translate.toFixed(1)}px (attendu ${want.toFixed(1)})`);
        if (Math.abs(translate - want) > 1) failures.push(`${label} : à ${scrollTop}px la couche glisse de ${translate}px, attendu ${want}px`);
        if (backgroundPosition !== start.backgroundPosition) failures.push(`${label} : la position du fond a changé (${backgroundPosition}) — le glissement doit passer par translate`);
      }
    }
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
console.log('✓ check-thread-backdrop-drift : la tuile glisse à ×0,25 du fil, par translate, et reste fixe sous « Réduire les animations » ou sans dérive');
