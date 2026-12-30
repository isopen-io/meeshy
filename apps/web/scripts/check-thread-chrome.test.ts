import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/**
 * LA LECTURE DE LA LANGUE SERVIE ATTEND UN FAIT, JAMAIS UN DÉLAI (#9260).
 *
 * `check-thread-chrome.mjs` § 6 mesure que la langue choisie au composeur
 * descend jusque dans la bulle SERVIE. La lecture était gardée par un
 * `waitForTimeout(500)` ; le fil étant VIRTUALISÉ
 * (`check-thread-virtualization.mjs`, `MAX_CELLS = 60` sur 500 messages), la
 * rangée envoyée n'est pas montée à cet instant, et `rows[rows.length - 1]`
 * rend une rangée de FIXTURE — toutes en `fr`
 * (`src/lib/api/fixtures-catchup.ts`). Le pari produisait donc un FAUX ROUGE
 * qui accusait le produit quand c'était la charge de la machine.
 *
 * CE TÉMOIN NE DEMANDE PAS « ZÉRO DÉLAI », et c'est la moitié qui compte. Ce
 * fichier porte vingt-deux `waitForTimeout` LÉGITIMES : attendre une
 * TRANSITION (une opacité de chrome qui se stabilise après un geste) n'a aucun
 * fait à sonder, le délai EST l'instrument. Exiger zéro ici convertirait les
 * transitions par imitation et rendrait le gate plus lent sans le rendre plus
 * sûr — l'erreur symétrique de celle qu'on corrige. Le cliquet frère
 * (`lib/no-fixed-delays.test.ts`, #7054) peut exiger zéro parce qu'il garde le
 * gate des ÉTATS, dont toutes les lectures ont une condition ; celui-ci garde
 * UNE lecture nommée.
 *
 * Il assert donc deux choses, et deux seulement :
 *   1. la lecture passe par la SSOT `awaitCondition` (`lib/await-fact.mjs`) ;
 *   2. aucun délai ne subsiste ENTRE l'envoi et cette lecture.
 *
 * La seconde est celle qui tombe si quelqu'un remet un pari : la première
 * resterait verte si l'on ajoutait un `waitForTimeout` à côté de l'attente.
 */

const gatePath = fileURLToPath(new URL('./check-thread-chrome.mjs', import.meta.url));

const ENVOI = "await page.keyboard.press('Enter');";
const LECTURE = 'const servedInEnglish = await awaitCondition(page, () => {';

describe('le gate du chrome du fil attend la bulle servie (#9260)', () => {
  test('la lecture de la langue servie passe par la SSOT awaitCondition', async () => {
    const source = await readFile(gatePath, 'utf8');

    expect(source).toContain("import { awaitCondition } from './lib/await-fact.mjs';");
    expect(source).toContain(LECTURE);
  });

  test("aucun délai ne s'intercale entre l'envoi du message et cette lecture", async () => {
    const source = await readFile(gatePath, 'utf8');

    // Le § 6 est le seul endroit du fichier qui envoie un message au composeur
    // puis lit une langue : la borne de gauche est son `press('Enter')`, la
    // borne de droite l'attente elle-même. Les deux repères sont vérifiés
    // présents AVANT d'être employés comme bornes — un `indexOf` qui rend -1
    // ferait une tranche silencieusement fausse, et un témoin qui mesure une
    // tranche vide est vert sans rien attester.
    const envoi = source.lastIndexOf(ENVOI);
    const lecture = source.indexOf(LECTURE);
    expect(envoi).toBeGreaterThan(-1);
    expect(lecture).toBeGreaterThan(envoi);

    const entreLesDeux = source.slice(envoi + ENVOI.length, lecture);
    expect(entreLesDeux).not.toContain('page.waitForTimeout(');
  });
});

/**
 * LES GESTES TENUS PARTENT DU BAS DU FIL (#26856).
 *
 * `c-rattrapage` s'ouvre sur le séparateur de non-lus (D-L2,
 * `unread-separator.ts:74-77`) — jamais tout en haut. Le geste tenu de
 * `touch(page, 'move', dy)` fait `scrollTop -= dy`, borné à 0 : depuis
 * l'ouverture, rien ne défile, aucun `scroll` n'est émis, et le repli du
 * chrome n'a aucune raison de se produire. Le bloc clavier (l'ancien 7)
 * savait déjà partir du bas (`toBottom`, `scrollTop = scrollHeight`,
 * attente `scrollTop > 600`) ; le premier bloc (Focal) et le bloc Bulles
 * l'ignoraient, d'où leurs échecs en clair comme en sombre.
 *
 * Ce témoin garde donc le remède, pas le symptôme : un `toBottom(page)`
 * unique au niveau module, appelé avant l'observateur et le geste tenu du
 * premier bloc, avant le geste Bulles, et par le bloc clavier à la place
 * de sa définition locale — sans toucher à l'ouverture (`openThread` ne
 * positionne rien) ni à une seule assertion.
 */

const sliceBetween = (source: string, start: RegExp, end: RegExp): string => {
  const startMatch = start.exec(source);
  if (startMatch === null) throw new Error(`repère absent : ${String(start)}`);
  const rest = source.slice(startMatch.index + 1);
  const endMatch = end.exec(rest);
  if (endMatch === null) throw new Error(`repère absent après ${String(start)} : ${String(end)}`);
  return source.slice(startMatch.index, startMatch.index + 1 + endMatch.index);
};

const firstBlock = (source: string) => sliceBetween(source, /1 \+ 2/, /^\s*\/\/ -+ 7$/m);
const keyboardBlock = (source: string) => sliceBetween(source, /^\s*\/\/ -+ 7$/m, /^\s*\/\/ -+ 3$/m);
const bubblesBlock = (source: string) => sliceBetween(source, /le mode BULLES/, /^\s*\/\/ -+ 6$/m);
const openThreadSource = (source: string) =>
  sliceBetween(source, /const openThread = async/, /const close = async/);

describe('les gestes tenus du chrome partent du bas du fil (#26856)', () => {
  test('un toBottom(page) unique vit au niveau module, juste après close', async () => {
    const source = await readFile(gatePath, 'utf8');

    const definition = source.indexOf('const toBottom = async (page) => {');
    expect(definition).toBeGreaterThan(source.indexOf('const close = async'));
    expect(definition).toBeGreaterThan(-1);
    expect(definition).toBeLessThan(source.indexOf("for (const scheme of ['light', 'dark'])"));
    // Une seule définition, et au niveau module — pas une copie locale
    // indentée dans un bloc.
    expect(source.split('const toBottom =').length - 1).toBe(1);
    expect(source).not.toContain('\n    const toBottom');

    const helper = sliceBetween(source, /const toBottom = async \(page\) => \{/, /for \(const scheme of/);
    expect(helper).toContain('page.evaluate');
    expect(helper).toContain('m.scrollTop = m.scrollHeight');
    expect(helper).toContain('scrollTop > 600');
  });

  test('le premier bloc (Focal) descend en bas avant l’observateur et le geste tenu', async () => {
    const source = await readFile(gatePath, 'utf8');
    const block = firstBlock(source);

    const call = block.indexOf('await toBottom(page);');
    expect(call).toBeGreaterThan(block.indexOf('openThread(scheme'));
    expect(call).toBeGreaterThan(-1);
    expect(call).toBeLessThan(block.indexOf('__chromeObserver'));
    expect(call).toBeLessThan(block.indexOf('for (let i = 0; i < 8'));
  });

  test('le bloc Bulles descend en bas avant son geste tenu', async () => {
    const source = await readFile(gatePath, 'utf8');
    const block = bubblesBlock(source);

    const call = block.indexOf('await toBottom(page);');
    expect(call).toBeGreaterThan(block.indexOf('openThread(scheme'));
    expect(call).toBeGreaterThan(-1);
    expect(call).toBeLessThan(block.indexOf("await touch(page, 'start')"));
  });

  test('le bloc clavier utilise l’helper partagé, sans définition locale', async () => {
    const source = await readFile(gatePath, 'utf8');
    const block = keyboardBlock(source);

    expect(block).not.toContain('const toBottom =');
    expect(block).not.toContain('await toBottom();');
    // Départ initial, après le geste lent, avant le second geste : les
    // trois appels existants, désormais avec la page en argument.
    expect(block.split('await toBottom(page);').length - 1).toBe(3);
  });

  test('les assertions de repli ne sont ni retirées ni affaiblies', async () => {
    const source = await readFile(gatePath, 'utf8');

    const focal = firstBlock(source);
    expect(focal).toContain("held.dataHeader === 'entire' && held.dataComposer === 'hidden'");
    expect(focal).toContain("held.header.opacity === '0' && held.header.pointerEvents === 'none'");
    expect(focal).toContain("held.composer.opacity === '0' && held.composer.pointerEvents === 'none'");
    expect(focal).toContain('le bouton « revenir en bas » RESTE visible et joignable');
    expect(focal).toContain('mutations > 0 && mutations <= 4');

    const bubbles = bubblesBlock(source);
    expect(bubbles).toContain("held.dataHeader === 'actions' && held.dataComposer === null");
    expect(bubbles).toContain("held.actions.opacity === '0' && held.actions.pointerEvents === 'none'");
    expect(bubbles).toContain("held.header.opacity === '1' && held.composer.opacity === '1'");
  });

  test('l’ouverture du fil ne change pas : openThread ne positionne rien', async () => {
    const source = await readFile(gatePath, 'utf8');

    const opening = openThreadSource(source);
    expect(opening).not.toContain('scrollTop');
    expect(opening).not.toContain('toBottom');
    expect(source).toContain("for (const scheme of ['light', 'dark'])");
  });
});
