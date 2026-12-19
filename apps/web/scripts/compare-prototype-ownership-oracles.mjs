#!/usr/bin/env bun
// L'oracle d'appartenance du cliquet est-il celui que la SUITE voit ? (#21718)
//
// `check-test-prototype-restoration.mjs` décide si une propriété est PROPRE à
// un prototype en instanciant `new Window()` (happy-dom), parce qu'il n'a rien
// d'autre à monter et n'a pas à polluer son propre processus. La suite, elle,
// voit les classes que `GlobalRegistrator.register()` installe en GLOBAL.
//
// Rien ne garantit a priori que les deux rendent la même hiérarchie — happy-dom
// fabrique de nouvelles classes `Element` / `HTMLDivElement` à chaque fenêtre,
// et c'est précisément ce qui effaçait la pollution d'#21658 par hasard. Ce
// script pose la question en MESURANT, sur les paires qui surprennent.
//
// Mesuré le 2026-12-05, happy-dom 20.14.6 : **zéro écart sur 12 paires.**
// La question se repose à chaque montée de happy-dom, et c'est ce script qui y
// répond — pas une lecture de code.
//
//   bun run scripts/compare-prototype-ownership-oracles.mjs

import { createRequire } from 'node:module';

import { GlobalRegistrator } from '@happy-dom/global-registrator';

// `happy-dom` n'est pas une dépendance DÉCLARÉE de `apps/web` (seul
// `@happy-dom/global-registrator` l'est), donc il ne se résout pas depuis ici.
// On passe par la résolution du registrator, qui tient quelle que soit la
// disposition d'installation — isolée (bun) ou hissée (npm). La déclarer
// coûterait une réécriture de `bun.lock`, que ce conteneur n'a pas le droit de
// committer (CLAUDE.md § bun.lock).
const requireDepuisRegistrator = createRequire(
  createRequire(import.meta.url).resolve('@happy-dom/global-registrator'),
);
const { Window } = await import(requireDepuisRegistrator.resolve('happy-dom'));

const PAIRES = [
  // les trois qui surprennent, et pour lesquelles ce script existe
  ['Document', 'hidden'],
  ['Element', 'clientHeight'],
  ['HTMLAnchorElement', 'click'],
  // les propriétaires réels des mêmes propriétés
  ['HTMLElement', 'click'],
  ['Element', 'scrollHeight'],
  // les deux formes des 200 rouges d'#21658
  ['HTMLElement', 'animate'],
  ['Element', 'animate'],
  ['HTMLDivElement', 'scrollTop'],
  // des propriétés PROPRES, le cas nominal
  ['HTMLElement', 'offsetHeight'],
  ['HTMLMediaElement', 'paused'],
  ['HTMLCanvasElement', 'captureStream'],
  // celle qui vit deux crans plus haut, sur EventTarget
  ['Element', 'addEventListener'],
];

const estPropre = (ctor, propriete) =>
  typeof ctor === 'function' && ctor.prototype
    ? Object.getOwnPropertyDescriptor(ctor.prototype, propriete) !== undefined
    : null;

const fenetre = new Window();
const parFenetre = PAIRES.map(([classe, propriete]) => estPropre(fenetre[classe], propriete));

GlobalRegistrator.register();
const parGlobal = PAIRES.map(([classe, propriete]) => estPropre(globalThis[classe], propriete));

let ecarts = 0;
for (let i = 0; i < PAIRES.length; i += 1) {
  const [classe, propriete] = PAIRES[i];
  const differe = parFenetre[i] !== parGlobal[i];
  if (differe) ecarts += 1;
  console.log(
    `${differe ? '≠≠≠' : '   '} ${classe}.prototype.${propriete}  new Window()=${parFenetre[i]}  registré=${parGlobal[i]}`,
  );
}

console.log(`\n${ecarts} écart(s) sur ${PAIRES.length} paire(s).`);
if (ecarts > 0) {
  console.error(
    "\n  L'oracle du cliquet n'est plus fidèle à ce que la suite voit : lire" +
      "\n  `mesurerAppartenance()` dans `check-test-prototype-restoration.mjs` et le faire" +
      '\n  passer par `GlobalRegistrator`, en acceptant la pollution de son processus.\n',
  );
}
process.exit(ecarts === 0 ? 0 : 1);
