/**
 * LE TÉMOIN DES GÉNÉRATEURS DU CATALOGUE (#22813) — chaque dossier de dessins
 * du catalogue servi se rattache à son générateur, gardé dans
 * `tools/stickers-generateurs/`. Ce témoin rougit quand un dossier n'est pas
 * déclaré, quand un générateur déclaré manque, ou quand un dossier sans
 * générateur ne dit pas pourquoi (issue ou raison).
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Famille = {
  readonly generateur: string | null;
  readonly statut: 'sources' | 'atelier-v6' | 'gele';
  readonly issue?: number;
  readonly raison?: string;
};

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TOOLS = join(ROOT, 'tools/stickers-generateurs');
const SVG = join(ROOT, 'apps/web/public/stickers/catalogue/svg');
const familles = (JSON.parse(readFileSync(join(TOOLS, 'familles.json'), 'utf8')) as { readonly familles: Readonly<Record<string, Famille>> }).familles;
const dossiers = readdirSync(SVG, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

describe('les générateurs du catalogue de stickers', () => {
  test('chaque dossier du catalogue est déclaré, et rien de ce qui est déclaré n’a disparu du catalogue', () => {
    expect(dossiers.filter((dossier) => familles[dossier] === undefined)).toEqual([]);
    expect(Object.keys(familles).filter((dossier) => !dossiers.includes(dossier))).toEqual([]);
  });

  test('un dossier aux sources déclare un générateur présent dans le dépôt', () => {
    const absents = Object.entries(familles).filter(
      ([, famille]) => famille.statut === 'sources' && (famille.generateur === null || !existsSync(join(TOOLS, famille.generateur))),
    );
    expect(absents.map(([dossier]) => dossier)).toEqual([]);
  });

  test('un dossier sans générateur dit pourquoi : une issue qui le rentrera, ou la raison de son gel', () => {
    const muets = Object.entries(familles).filter(
      ([, famille]) => famille.statut !== 'sources' && famille.issue === undefined && (famille.raison ?? '').length === 0,
    );
    expect(muets.map(([dossier]) => dossier)).toEqual([]);
  });

  test('le dossier garde le code, jamais ses sorties', () => {
    const files = (dir: string): readonly string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : [entry.name]));
    expect(files(TOOLS).filter((name) => /\.(svg|lottie|webp|png|html|ttf|otf|woff2?)$/.test(name))).toEqual([]);
  });
});
