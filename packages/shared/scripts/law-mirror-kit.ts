/**
 * L'outillage commun des lois de DIMENSION à miroirs générés (#22621, #22624) : une loi vit en TypeScript dans
 * `utils/`, ses miroirs Swift et Kotlin et ses fixtures en sont RENDUS, jamais écrits à la main.
 *
 * Trois garanties, tenues ici pour chaque loi :
 *   - les CONSTANTES des miroirs sont lues dans l'objet de la loi : `battery.offsetXRatio` → `batteryOffsetXRatio` ;
 *   - le GABARIT de formule d'un langage ne peut ni citer une constante que la loi n'a pas, ni en oublier une ;
 *   - `--check` échoue quand un fichier committé n'est plus le rendu de la loi.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAW_MIRROR_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export type GeneratedMirror = { readonly path: string; readonly content: string };

export type LawConstant = { readonly name: string; readonly value: number };

type Law = Readonly<Record<string, Readonly<Record<string, number>>>>;

const capitalize = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/** Le nom d'une constante est son chemin dans la loi. */
export const lawConstants = (law: Law): readonly LawConstant[] =>
  Object.entries(law).flatMap(([group, values]) =>
    Object.entries(values).map(([key, value]) => ({ name: `${group}${capitalize(key)}`, value })),
  );

export const decimal = (value: number): string => (Number.isInteger(value) ? `${value}.0` : `${value}`);

/** `batteryOffsetXRatio` → `BATTERY_OFFSET_X_RATIO` : la convention des constantes Kotlin. */
export const screaming = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toUpperCase();

const LAW_REFERENCE = /\bLaw\.([A-Za-z0-9]+)/g;

export const screamLawReferences = (template: string): string =>
  template.replace(LAW_REFERENCE, (_, name: string) => `Law.${screaming(name)}`);

export const assertTemplateMatchesLaw = ({
  law,
  language,
  template,
  constants,
}: {
  readonly law: string;
  readonly language: string;
  readonly template: string;
  readonly constants: readonly LawConstant[];
}): void => {
  const cited = new Set([...template.matchAll(LAW_REFERENCE)].map((match) => match[1] ?? ''));
  const declared = new Set(constants.map((constant) => constant.name));
  const unknown = [...cited].filter((name) => !declared.has(name));
  const unused = [...declared].filter((name) => !cited.has(name));
  if (unknown.length > 0 || unused.length > 0) {
    throw new Error(
      `gabarit ${language} désaccordé de ${law} — constantes inconnues : [${unknown.join(', ')}], constantes non lues : [${unused.join(', ')}]`,
    );
  }
};

/** Arrondi à 1e-4, zéro négatif ramené à zéro : ce que les trois plateformes comparent. */
export const roundDeep = (value: unknown): unknown => {
  if (typeof value === 'number') {
    const rounded = Math.round(value * 10_000) / 10_000;
    return rounded === 0 ? 0 : rounded;
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, roundDeep(inner)]));
  }
  return value;
};

/** Un cas par ligne : un écart de fixture se lit dans le diff. */
export const renderFixtures = ({
  header,
  cases,
}: {
  readonly header: Readonly<Record<string, string>>;
  readonly cases: readonly unknown[];
}): string =>
  [
    '{',
    ...Object.entries(header).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)},`),
    '  "cases": [',
    cases.map((entry) => `    ${JSON.stringify(entry)}`).join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');

const readOrEmpty = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

/** Écrit les miroirs qui ont dérivé, ou — sous `--check` — échoue en les nommant. Ne fait rien à l'import. */
export const runMirrorCli = ({
  moduleUrl,
  render,
  command,
}: {
  readonly moduleUrl: string;
  readonly render: () => readonly GeneratedMirror[];
  readonly command: string;
}): void => {
  const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(moduleUrl);
  if (!isMain) return;
  const drifted = render().filter((mirror) => readOrEmpty(resolve(LAW_MIRROR_REPO_ROOT, mirror.path)) !== mirror.content);
  if (process.argv.includes('--check')) {
    drifted.forEach((mirror) => console.error(`${mirror.path} a dérivé de la loi — ${command}`));
    process.exit(drifted.length === 0 ? 0 : 1);
  }
  drifted.forEach((mirror) => writeFileSync(resolve(LAW_MIRROR_REPO_ROOT, mirror.path), mirror.content));
  console.log(drifted.length === 0 ? 'miroirs à jour' : `régénérés : ${drifted.map((mirror) => mirror.path).join(', ')}`);
};
