#!/usr/bin/env node
/**
 * « VISIBILITÉ… » : LE NIVEAU CHOISI OUVRE LA RAISON (#26974).
 *
 * La feuille des niveaux se démonte quand celle du motif la remplace, et le
 * navigateur POSTE son `close` après coup. Sous Preact, le moteur servi,
 * l'écouteur du nœud parti répond encore : ce `close` annulait tout, et le
 * motif ne s'ouvrait jamais. Les témoins `bun test` tournent sous React, qui
 * ne le rejoue pas : seul ce montage, la vraie feuille sous Preact dans un
 * vrai navigateur, le voit.
 */
import { fileURLToPath } from 'node:url';

import { build } from 'vite';

import { launchChromium } from './lib/browser.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const ENTRY = `${ROOT}/__moderation-visibility-gate.js`;
const source = `
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadModerationVisibilityCatalog } from '@/lib/i18n-moderation-visibility-catalog';
import { ModerationVisibilitySheet } from '@/components/moderation-visibility-sheet';
const App = () => {
  const [open, setOpen] = useState(true);
  return open
    ? h(ModerationVisibilitySheet, {
        audiences: ['FRIENDS', 'PRIVATE'],
        reasonRule: 'optional-silent',
        onConfirm: (visibility, reason) => { window.confirmed = [visibility, reason]; setOpen(false); },
        onCancel: () => { window.cancelled = true; setOpen(false); },
      })
    : h('p', { id: 'closed' }, 'closed');
};
Promise.all([loadInterfaceCatalog('fr'), loadModerationVisibilityCatalog('fr')]).then(() => createRoot(document.body).render(h(App)));
`;

const alias = (find, replacement) => ({ find, replacement });
process.env.NODE_ENV = 'production';
const built = await build({
  root: ROOT,
  configFile: false,
  logLevel: 'error',
  resolve: {
    alias: [
      alias(/^react$/, 'preact/compat'),
      alias(/^react-dom$/, 'preact/compat'),
      alias(/^react-dom\/client$/, 'preact/compat/client'),
      alias(/^react\/jsx-runtime$/, 'preact/jsx-runtime'),
      alias(/^@\//, `${ROOT}/src/`),
    ],
  },
  build: { write: false, rollupOptions: { input: 'virtual:gate', output: { inlineDynamicImports: true } } },
  plugins: [{ name: 'gate-entry', resolveId: (id) => (id === 'virtual:gate' ? ENTRY : null), load: (id) => (id === ENTRY ? source : null) }],
});
const code = [built].flat()[0].output.find((file) => file.type === 'chunk').code;

const failures = [];
const expect = (ok, what) => {
  console.log(`  ${ok ? 'ok   ' : 'ÉCHEC'} ${what}`);
  if (!ok) failures.push(what);
};

const browser = await launchChromium();
const opened = async () => {
  const page = await browser.newPage({ locale: 'fr-FR' });
  await page.setContent('<body></body>');
  await page.addScriptTag({ content: code, type: 'module' });
  await page.waitForSelector('[data-moderation-audience=PRIVATE]');
  return page;
};

const choosing = await opened();
await choosing.click('[data-moderation-audience=PRIVATE]');
/* Le `close` tardif arrive en une tâche : deux images laissent la tâche en attente s'exécuter, sans dépendre de la vitesse de la machine. */
await choosing.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
expect((await choosing.locator('[data-content-removal-sheet]').count()) === 1, 'le niveau choisi ouvre la feuille du motif, et elle reste');
expect((await choosing.evaluate(() => window.cancelled)) === undefined, 'le choix n’a rien annulé');
if (failures.length === 0) {
  await choosing.click('[data-content-removal=confirm]');
  expect(JSON.stringify(await choosing.evaluate(() => window.confirmed)) === '["PRIVATE",null]', '« Accepter » rend le niveau choisi, sans motif');
}

const leaving = await opened();
await leaving.keyboard.press('Escape');
await leaving.waitForSelector('#closed');
expect((await leaving.evaluate(() => window.cancelled)) === true, 'Échap sur les niveaux annule');

await browser.close();
if (failures.length > 0) {
  console.error(`\n${failures.length} échec(s)`);
  process.exit(1);
}
