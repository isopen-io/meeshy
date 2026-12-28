import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

// @ts-expect-error — module .mjs sans déclaration de types ; ce témoin
// interroge son API publique exactement comme le pilote le fait.
import { collectPrototypeSites, verdict } from './check-test-prototype-restoration.mjs';

/**
 * LE CLIQUET REFUSE AUSSI L'AFFECTATION D'UNE PROPRIÉTÉ PROPRE JAMAIS RENDUE (#24561).
 *
 * `check-test-prototype-restoration.mjs` (#21718) refusait l'ombre (affectation
 * d'une propriété héritée) et la pose par `defineProperty` sans capture, mais
 * laissait passer `Element.prototype.animate = espion` / `HTMLMediaElement.prototype.play = espion`
 * posés une fois et jamais rendus : `verdict()` ne contrôlait le « non-rendu »
 * que pour `kind === 'define'`. La fuite polluait tout le reste du processus
 * `bun test`, comme les cinq fichiers de #21658.
 *
 * Ce témoin juge des sources synthétiques par l'API publique du cliquet
 * (`collectPrototypeSites` + `verdict`, appartenance synthétique mesurée
 * comme dans le `--self-test` du script) : une affectation propre n'est
 * saine que si le descripteur a été capturé, ou si une affectation ultérieure
 * réaffecte une lecture capturée AVANT la pose. Un `delete` ne rend pas une
 * propriété propre, une lecture après la pose ne prouve rien, et les formes
 * sans preuve statique (destructuring, `Object.assign`, clé non littérale)
 * sont refusées. Les formes héritées, l'accesseur nu et le `rendre` jeté
 * restent refusés comme avant.
 */
const webRoot = fileURLToPath(new URL('..', import.meta.url));
const ts: typeof import('typescript') = createRequire(join(webRoot, 'package.json'))('typescript');
const script = join(webRoot, 'scripts/check-test-prototype-restoration.mjs');

// `animate` / `scrollIntoView` / `getBoundingClientRect` sont propres à
// `Element`, `offsetHeight` à `HTMLElement`, `play` / `pause` / `load` à
// `HTMLMediaElement`, `show` à `HTMLDialogElement` ; `HTMLElement.prototype.animate`
// est donc héritée. Toute autre classe est introuvable (`null`).
const appartient = (cible: string, propriete: string): boolean | null => {
  const table: Readonly<Record<string, ReadonlySet<string>>> = {
    Element: new Set(['animate', 'scrollIntoView', 'getBoundingClientRect']),
    HTMLElement: new Set(['offsetHeight']),
    HTMLMediaElement: new Set(['play', 'pause', 'load']),
    HTMLDialogElement: new Set(['show', 'showModal', 'close']),
  };
  const propres = table[cible];
  return propres === undefined ? null : propres.has(propriete);
};

const juger = (source: string) => verdict(collectPrototypeSites(ts, source, 'x.test.tsx'), appartient);
const regles = (source: string): string => juger(source).map((m: { regle: string }) => m.regle).sort().join(',');

describe('affectation d’une propriété PROPRE jamais rendue (#24561)', () => {
  test('la forme d’avant correctif `Element.prototype.animate = spy` seul rougit en non-rendu', () => {
    expect(regles('Element.prototype.animate = spy;')).toBe('non-rendu');
  });

  test('`HTMLMediaElement.prototype.play = spy` seul rougit, comme `pause` et `load`', () => {
    expect(regles('HTMLMediaElement.prototype.play = spy;')).toBe('non-rendu');
    expect(regles('HTMLMediaElement.prototype.pause = spy;')).toBe('non-rendu');
    expect(regles('HTMLMediaElement.prototype.load = spy;')).toBe('non-rendu');
  });

  test('trois poses propres via `window.` sans retour rougissent trois fois', () => {
    const source = [
      'window.HTMLMediaElement.prototype.play = spy;',
      'window.HTMLMediaElement.prototype.pause = spy;',
      'window.HTMLMediaElement.prototype.load = spy;',
    ].join('\n');
    expect(regles(source)).toBe('non-rendu,non-rendu,non-rendu');
  });

  test('une pose propre par accès indexé rougit', () => {
    expect(regles("HTMLMediaElement.prototype['play'] = spy;")).toBe('non-rendu');
  });

  test('une pose propre via un alias de prototype rougit', () => {
    expect(regles('const proto = HTMLMediaElement.prototype;\nproto.play = spy;')).toBe('non-rendu');
  });

  test('deux poses propres sans retour rougissent par site', () => {
    expect(regles('Element.prototype.animate = spy;\nElement.prototype.animate = autreEspion;')).toBe('non-rendu,non-rendu');
  });

  test('le manquement nomme la propriété et sa ligne', () => {
    const manquements = juger('\nElement.prototype.animate = spy;');
    expect(manquements).toHaveLength(1);
    expect(manquements[0]?.regle).toBe('non-rendu');
    expect(manquements[0]?.quoi).toBe('Element.animate');
    expect(manquements[0]?.line).toBe(2);
  });

  test('un `delete` ne rend pas une propriété propre', () => {
    expect(regles('Element.prototype.animate = spy;\ndelete Element.prototype.animate;')).toBe('non-rendu');
  });

  test('un `Reflect.deleteProperty` ne rend pas une propriété propre', () => {
    expect(regles('Element.prototype.animate = spy;\nReflect.deleteProperty(Element.prototype, \'animate\');')).toBe('non-rendu');
  });

  test('une lecture capturée APRÈS la pose ne rend rien', () => {
    expect(regles('Element.prototype.animate = spy;\nconst original = Element.prototype.animate;\nElement.prototype.animate = original;')).toContain('non-rendu');
  });

  test('une lecture destructurée ne prouve pas un retour', () => {
    expect(regles('const { animate: originalAnimate } = Element.prototype;\nElement.prototype.animate = spy;\nElement.prototype.animate = originalAnimate;')).toContain('non-rendu');
  });

  test('un retour par `Object.assign` ne prouve pas un retour', () => {
    expect(
      regles('const original = HTMLMediaElement.prototype.play;\nHTMLMediaElement.prototype.play = spy;\nObject.assign(HTMLMediaElement.prototype, { play: original });'),
    ).toContain('non-rendu');
  });

  test('une lecture par clé non littérale (boucle) ne prouve pas un retour', () => {
    expect(
      regles('const name = \'play\';\nconst original = HTMLMediaElement.prototype[name];\nHTMLMediaElement.prototype.play = spy;\nHTMLMediaElement.prototype.play = original;'),
    ).toContain('non-rendu');
  });

  test('réaffecter la lecture d’une AUTRE propriété ne rend pas celle-ci', () => {
    expect(
      regles('const originalPlay = HTMLMediaElement.prototype.play;\nHTMLMediaElement.prototype.pause = spy;\nHTMLMediaElement.prototype.pause = originalPlay;'),
    ).toContain('non-rendu');
  });

  test('capturer le descripteur d’une AUTRE propriété ne rend pas celle-ci', () => {
    expect(regles('const avant = Object.getOwnPropertyDescriptor(Element.prototype, \'scrollIntoView\');\nElement.prototype.animate = spy;')).toBe('non-rendu');
  });

  test('rendre `play` ne rend pas `pause`', () => {
    const source = [
      'const originalPlay = HTMLMediaElement.prototype.play;',
      'const originalPause = HTMLMediaElement.prototype.pause;',
      'HTMLMediaElement.prototype.play = spy;',
      'HTMLMediaElement.prototype.pause = spy;',
      'HTMLMediaElement.prototype.play = originalPlay;',
    ].join('\n');
    expect(regles(source)).toBe('non-rendu');
  });

  test('une seconde pose après un retour, sans nouveau retour, rougit', () => {
    const source = [
      'const original = Element.prototype.animate;',
      'Element.prototype.animate = spy;',
      'Element.prototype.animate = original;',
      'Element.prototype.animate = autreEspion;',
    ].join('\n');
    expect(regles(source)).toBe('non-rendu');
  });
});

describe('le pas-de-deux par lecture d’une propriété propre passe (#24561)', () => {
  test('lecture par `const` avant la pose, puis réaffectation', () => {
    expect(regles('const original = Element.prototype.animate;\nElement.prototype.animate = spy;\nElement.prototype.animate = original;')).toBe('');
  });

  test('lecture via `window.` avant la pose, puis réaffectation', () => {
    expect(
      regles('const originalPlay = window.HTMLMediaElement.prototype.play;\nwindow.HTMLMediaElement.prototype.play = spy;\nwindow.HTMLMediaElement.prototype.play = originalPlay;'),
    ).toBe('');
  });

  test('lecture affectée à un `let` avant la pose, puis réaffectation gardée', () => {
    const source = [
      'let originalAnimate: typeof Element.prototype.animate | undefined;',
      'originalAnimate = Element.prototype.animate;',
      'Element.prototype.animate = spy;',
      'if (originalAnimate !== undefined) Element.prototype.animate = originalAnimate;',
    ].join('\n');
    expect(regles(source)).toBe('');
  });

  test('lecture portée par un objet (`original.scroll`), puis réaffectation par le même chemin', () => {
    const source = [
      'const original: { scroll?: typeof Element.prototype.scrollIntoView } = {};',
      'original.scroll = Element.prototype.scrollIntoView;',
      'Element.prototype.scrollIntoView = spy;',
      'Element.prototype.scrollIntoView = original.scroll;',
    ].join('\n');
    expect(regles(source)).toBe('');
  });

  test('lecture et réaffectation via un alias de prototype', () => {
    expect(regles('const proto = HTMLMediaElement.prototype;\nconst original = proto.play;\nproto.play = spy;\nproto.play = original;')).toBe('');
  });

  test('lecture via `window.` et alias, puis réaffectation', () => {
    expect(
      regles('const proto = window.HTMLMediaElement.prototype;\nconst original = proto.play;\nproto.play = spy;\nproto.play = original;'),
    ).toBe('');
  });

  test('lecture par chaîne optionnelle (`globalThis.…?.prototype.…`), puis réaffectation', () => {
    expect(
      regles('const originalShow = globalThis.HTMLDialogElement?.prototype.show;\nHTMLDialogElement.prototype.show = spy;\nHTMLDialogElement.prototype.show = originalShow;'),
    ).toBe('');
  });

  test('capture du descripteur avant la pose, sans réaffectation visible', () => {
    expect(regles('const avant = Object.getOwnPropertyDescriptor(Element.prototype, \'animate\');\nElement.prototype.animate = spy;')).toBe('');
  });

  test('capture du descripteur via un alias avant la pose', () => {
    expect(regles('const proto = Element.prototype;\nconst avant = Object.getOwnPropertyDescriptor(proto, \'animate\');\nproto.animate = spy;')).toBe('');
  });

  test('le helper gardé passe, comme avant', () => {
    expect(regles('const rendre = stubPrototype(Element.prototype, \'animate\', spy);\nafterEach(rendre);')).toBe('');
    expect(regles('const r = patchPrototypes([[Element.prototype, \'animate\', { value: spy }]]);')).toBe('');
  });
});

describe('les refus hérités ne changent pas (#21718)', () => {
  test('l’ombre : affectation d’une propriété seulement héritée', () => {
    expect(regles('HTMLElement.prototype.animate = original;')).toBe('ombre');
    expect(regles("HTMLElement.prototype['animate'] = original;")).toBe('ombre');
  });

  test('une propriété héritée posée puis rendue par lecture reste une ombre, deux fois', () => {
    expect(regles('const proto = HTMLElement.prototype;\nconst original = proto.animate;\nproto.animate = spy;\nproto.animate = original;')).toBe('ombre,ombre');
  });

  test('une propriété héritée posée par affectation et retirée par `delete` passe', () => {
    expect(regles('HTMLElement.prototype.animate = spy;\ndelete HTMLElement.prototype.animate;')).toBe('');
  });

  test('l’accesseur sans mutateur et le non-rendu restent deux manquements distincts', () => {
    expect(
      regles('Object.defineProperty(HTMLElement.prototype, \'offsetHeight\', { configurable: true, get() { return 10; } });'),
    ).toBe('accesseur-sans-mutateur,non-rendu');
  });

  test('un `rendre` de helper jeté rougit', () => {
    expect(regles('stubPrototype(Element.prototype, \'animate\', spy);')).toBe('rendre-jete');
  });

  test('une classe introuvable rougit, jamais un silence', () => {
    expect(regles('ClasseInconnue.prototype.truc = original;')).toBe('appartenance-non-mesurable');
  });

  test('un alias d’alias hérité rougit', () => {
    expect(regles('const a = HTMLElement.prototype;\nconst b = a;\nb.animate = spy;')).toBe('ombre');
  });

  test('une ombre derrière un `as` rougit', () => {
    expect(regles('(HTMLElement.prototype as { animate?: unknown }).animate = original;')).toBe('ombre');
  });
});

describe('le cliquet sur le dépôt', () => {
  test('le `--self-test` du script est vert', () => {
    expect(spawnSync('node', [script, '--self-test'], { cwd: webRoot, encoding: 'utf8' }).status).toBe(0);
  });

  /* Le cliquet balaie chaque fichier de témoins du web : sa durée croît avec le dépôt, et elle a
     franchi les 5 s par défaut de `bun test` (5,3 s mesurées, 5,5 s en CI). */
  test('le cliquet sur les fichiers de témoins du web est vert', () => {
    expect(spawnSync('node', [script], { cwd: webRoot, encoding: 'utf8' }).status).toBe(0);
  }, 60_000);
});
