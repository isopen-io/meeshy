/**
 * LA LIGNE DE COMMANDE DU RENDU WEBP (#23144) — lue strictement. Une option
 * inconnue, une option sans sa valeur, une sélection qui ne trouve rien sont
 * REFUSÉES : deviner rendait vert un rejeu qui n'avait rien comparé (un dossier
 * mal orthographié), et un `--index` sans valeur écrivait dans l'index du dépôt.
 */
import type { CatalogueWebpSource } from './sources';

export type CatalogueWebpOptions = {
  /** Un dossier du catalogue ; ses variantes de langue suivent (`moqueurs` prend `moqueurs/en`). */
  readonly only: string | null;
  readonly ids: readonly string[] | null;
  /** Rejoue et confronte, sans rien écrire. */
  readonly check: boolean;
  /** Rend et juge, sans rien écrire. */
  readonly dry: boolean;
  readonly workers: number;
  readonly store: string;
  readonly index: string;
};

export type ParsedCatalogueWebpArgs = { readonly ok: true; readonly options: CatalogueWebpOptions } | { readonly ok: false; readonly error: string };

const VALUED = ['--only', '--ids', '--workers', '--store', '--index'] as const;
const SWITCHES = ['--check', '--dry'] as const;
type Valued = (typeof VALUED)[number];
type Switch = (typeof SWITCHES)[number];

const isValued = (arg: string): arg is Valued => VALUED.some((option) => option === arg);
const isSwitch = (arg: string): arg is Switch => SWITCHES.some((option) => option === arg);

type Read = { readonly values: ReadonlyMap<Valued, string>; readonly switches: ReadonlySet<Switch> };

function read(argv: readonly string[], acc: Read): Read | string {
  const [arg, value, ...rest] = argv;
  if (arg === undefined) return acc;
  if (isSwitch(arg)) return read(argv.slice(1), { ...acc, switches: new Set([...acc.switches, arg]) });
  if (!isValued(arg)) return `option inconnue : ${arg}`;
  if (value === undefined || value.startsWith('--')) return `${arg} : une valeur attendue`;
  return read(rest, { ...acc, values: new Map([...acc.values, [arg, value]]) });
}

export function parseCatalogueWebpArgs(argv: readonly string[], defaults: { readonly store: string; readonly index: string }): ParsedCatalogueWebpArgs {
  const parsed = read(argv, { values: new Map(), switches: new Set() });
  if (typeof parsed === 'string') return { ok: false, error: parsed };
  const { values, switches } = parsed;
  const workers = values.get('--workers') ?? '4';
  if (!/^[0-9]+$/.test(workers) || Number(workers) < 1) return { ok: false, error: '--workers : un entier positif' };
  const idsText = values.get('--ids');
  const ids =
    idsText === undefined
      ? null
      : idsText
          .split(',')
          .map((name) => name.trim())
          .filter((name) => name !== '');
  if (ids !== null && ids.length === 0) return { ok: false, error: '--ids : au moins un nom attendu' };
  return {
    ok: true,
    options: {
      only: values.get('--only') ?? null,
      ids,
      check: switches.has('--check'),
      dry: switches.has('--dry'),
      workers: Number(workers),
      store: values.get('--store') ?? defaults.store,
      index: values.get('--index') ?? defaults.index,
    },
  };
}

type Selection = Pick<CatalogueWebpOptions, 'only' | 'ids'>;
type Selectable = Pick<CatalogueWebpSource, 'folder' | 'name'>;

const inFolder = (only: string | null, source: Selectable): boolean => only === null || source.folder === only || source.folder.startsWith(`${only}/`);

/** La sélection prend-elle ce dessin ? Un dossier prend ses variantes de langue. */
export const selected =
  ({ only, ids }: Selection) =>
  (source: Selectable): boolean =>
    inFolder(only, source) && (ids === null || ids.includes(source.name));

/** Ce que la sélection demande et qu'aucun dessin ne porte : un dossier vide, un nom absent de son dossier. */
export function unmatchedSelection(sources: readonly Selectable[], { only, ids }: Selection): readonly string[] {
  const folder = sources.filter((source) => inFolder(only, source));
  if (only !== null && folder.length === 0) return [`--only ${only}`];
  return (ids ?? []).filter((name) => !folder.some((source) => source.name === name)).map((name) => `--ids ${name}`);
}
