/**
 * `bun run sticker-packs:check-versions [--baseline <réf git>] [--mutate lower-version]` (#23144) — le
 * cliquet des versions des packs de stickers officiels.
 *
 * Une référence de sticker cite `{ pack, rev, key }`, et un client garde le manifeste d'une version pour
 * toujours (décision #23141) : une version est IMMUABLE. `generate:sticker-packs` dérive la version de la
 * valeur COMMITÉE ; son témoin de fraîcheur ne voit ni une version abaissée à la main, ni deux branches
 * qui montent chacune 1 en 2 avec deux manifestes, ni une version publiée qui disparaît. Ce cliquet
 * confronte le registre à TROIS références :
 *
 * - `sticker-packs/retained.json` : une clé `<slug>@<n>` est une version QUITTÉE. Une version courante
 *   inférieure à n, ou égale pour un autre manifeste, la réutilise (`reuses-retained`) ;
 * - la BASE (`--baseline origin/<branche cible>`) : une version plus basse redescend (`below-baseline`) ;
 *   une version égale pour un autre manifeste sert deux contenus sous un numéro (`reuses-baseline`), et
 *   se répare en fusionnant la base dans la branche, puis par `generate:sticker-packs -- --baseline <la
 *   même réf>` ;
 * - ce que la base SERT — la version courante de chaque pack de son registre et chaque version de son
 *   `retained.json` : la branche le sert encore, sous le même numéro et le même manifeste
 *   (`drops-published`). Un message cite pour toujours la version qu'il a reçue ; une version publiée ne
 *   disparaît ni d'un `retained.json` qu'on élague, ni avec un pack qui quitte le catalogue.
 *
 * « Même version ⇒ mêmes fichiers » se juge au MANIFESTE : il nomme chaque actif par son empreinte, et
 * c'est l'empreinte que la passerelle compare (`stickerPackShelf`). Une version sous 1 n'en est pas une
 * (`not-a-version`).
 *
 * `--mutate lower-version` abaisse chaque version de 1 avant de vérifier : la CI s'en sert pour prouver que
 * le cliquet rougit, et la preuve exige que CHAQUE pack tombe, nommé, à sa version abaissée
 * (`lowerVersionProofHolds`). Sortie 1 sur violation (ou preuve tenue sous mutation, et seulement alors),
 * 2 sur registre ou base illisible — jamais lus comme vides — et sur toute erreur inattendue.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/mini';
import type { PackAssetRef } from '../types/content-pack.js';
import { PackAssetRefSchema, parseStickerPackRetained } from '../types/content-pack-index.js';
import { REGISTRY_FILE, RETAINED_FILE, argumentAfter, gitShowRegistry, gitShowRetained } from './generate-sticker-packs.js';

/** Ce que le cliquet lit d'une entrée du registre : son slug, sa version, son manifeste. */
export type StickerPackVersion = { readonly slug: string; readonly version: number; readonly contract: PackAssetRef };

export type StickerPackVersionViolation =
  | { readonly kind: 'not-a-version'; readonly slug: string; readonly version: number }
  | { readonly kind: 'reuses-retained'; readonly slug: string; readonly version: number; readonly retained: number }
  | { readonly kind: 'below-baseline'; readonly slug: string; readonly version: number; readonly baseline: number }
  | { readonly kind: 'reuses-baseline'; readonly slug: string; readonly version: number }
  | { readonly kind: 'drops-published'; readonly slug: string; readonly version: number };

export type StickerPackVersionInput = {
  /** Le registre candidat (la branche). */
  readonly registry: readonly StickerPackVersion[];
  /** `<slug>@<n>` → le manifeste de la version quittée. */
  readonly retained: Readonly<Record<string, PackAssetRef>>;
  /** Le registre de la branche cible ; `null` quand il n'est pas confronté. */
  readonly baseline: readonly StickerPackVersion[] | null;
  /** Les versions quittées de la branche cible ; aucune quand elle n'en porte pas. */
  readonly baselineRetained?: Readonly<Record<string, PackAssetRef>>;
};

/** Une entrée telle que le cliquet la lit : un entier quelconque pour version, pour qu'une version 0 se DISE au lieu de taire le registre. */
const VersionSchema = z.object({ slug: z.string(), version: z.int(), contract: PackAssetRefSchema });

/** Le registre et les versions quittées, lus ; une forme qui ne se lit pas est une erreur, jamais un registre vide. */
export function readStickerPackVersions(texts: { readonly registry: string; readonly retained: string }): {
  readonly registry: readonly StickerPackVersion[];
  readonly retained: Readonly<Record<string, PackAssetRef>>;
} {
  const registry = z.array(VersionSchema).safeParse(JSON.parse(texts.registry) as unknown);
  if (!registry.success) throw new Error(`registre illisible : ${registry.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.')} ${issue.message}`).join(', ')}`);
  const retained = parseStickerPackRetained(JSON.parse(texts.retained) as unknown);
  if (retained.rejected > 0) throw new Error(`retained.json : ${retained.rejected} version(s) quittée(s) illisible(s)`);
  return {
    registry: registry.data.map(({ slug, version, contract }) => ({ slug, version, contract })),
    retained: Object.fromEntries(retained.revisions.map((revision) => [`${revision.slug}@${revision.rev}`, revision.manifest])),
  };
}

const RETAINED_KEY = /^([^@]+)@(\d+)$/;

const retainedVersions = (retained: Readonly<Record<string, PackAssetRef>>, slug: string) =>
  Object.entries(retained).flatMap(([key, manifest]) => {
    const match = RETAINED_KEY.exec(key);
    return match !== null && match[1] === slug ? [{ version: Number(match[2]), manifest }] : [];
  });

function retainedViolations(entry: StickerPackVersion, retained: Readonly<Record<string, PackAssetRef>>): readonly StickerPackVersionViolation[] {
  return retainedVersions(retained, entry.slug)
    .filter((quitted) => entry.version < quitted.version || (entry.version === quitted.version && entry.contract.sha256 !== quitted.manifest.sha256))
    .map((quitted) => ({ kind: 'reuses-retained', slug: entry.slug, version: entry.version, retained: quitted.version }));
}

function baselineViolations(entry: StickerPackVersion, baseline: readonly StickerPackVersion[] | null): readonly StickerPackVersionViolation[] {
  const reference = baseline?.find((candidate) => candidate.slug === entry.slug);
  if (reference === undefined) return [];
  if (entry.version < reference.version) return [{ kind: 'below-baseline', slug: entry.slug, version: entry.version, baseline: reference.version }];
  if (entry.version === reference.version && entry.contract.sha256 !== reference.contract.sha256) return [{ kind: 'reuses-baseline', slug: entry.slug, version: entry.version }];
  return [];
}

/** Ce qu'un registre et ses versions quittées servent : `<slug>@<n>` → le manifeste servi sous ce numéro. */
const servedVersions = (registry: readonly StickerPackVersion[], retained: Readonly<Record<string, PackAssetRef>>): ReadonlyMap<string, PackAssetRef> =>
  new Map([...Object.entries(retained), ...registry.map((entry) => [`${entry.slug}@${entry.version}`, entry.contract] as const)]);

/** Chaque version que la base sert et que la branche ne sert plus à l'octet, dans l'ordre de la base. */
function droppedVersions(input: StickerPackVersionInput): readonly StickerPackVersionViolation[] {
  if (input.baseline === null) return [];
  const served = servedVersions(input.registry, input.retained);
  return [...servedVersions(input.baseline, input.baselineRetained ?? {})].flatMap(([key, manifest]) => {
    const match = RETAINED_KEY.exec(key);
    if (match === null || served.get(key)?.sha256 === manifest.sha256) return [];
    return [{ kind: 'drops-published', slug: match[1] ?? key, version: Number(match[2]) } as const];
  });
}

/** Toutes les violations du registre candidat, dans l'ordre du registre puis de la base ; vide ⇒ le cliquet tient. */
export const stickerPackVersionViolations = (input: StickerPackVersionInput): readonly StickerPackVersionViolation[] => [
  ...input.registry.flatMap((entry) => [
    ...(entry.version < 1 ? [{ kind: 'not-a-version', slug: entry.slug, version: entry.version } as const] : []),
    ...retainedViolations(entry, input.retained),
    ...baselineViolations(entry, input.baseline),
  ]),
  ...droppedVersions(input),
];

/** La mutation de preuve : chaque version abaissée de 1. */
export const lowerVersions = (registry: readonly StickerPackVersion[]): readonly StickerPackVersion[] => registry.map((entry) => ({ ...entry, version: entry.version - 1 }));

/**
 * Un pack tombe, abaissé, sous la référence qui CONNAÎT sa version abaissée. Avec une base : SOUS elle,
 * la base (`below-baseline`) ; À son numéro, la base pour un autre manifeste (`reuses-baseline`) ;
 * AU-DESSUS, `retained.json` seul (`reuses-retained`). Sans base (un pack né sur la branche) : sa version
 * abaissée est une version qu'il a quittée (`reuses-retained`), ou n'en est plus une (`not-a-version`).
 */
const fallsAtLoweredVersion = (violation: StickerPackVersionViolation, entry: StickerPackVersion, baseVersion: number | null): boolean => {
  const lowered = entry.version - 1;
  if (violation.slug !== entry.slug || violation.version !== lowered) return false;
  if (baseVersion === null) return violation.kind === 'reuses-retained' || violation.kind === 'not-a-version';
  if (violation.kind === 'below-baseline') return violation.baseline === baseVersion && lowered < baseVersion;
  if (violation.kind === 'reuses-baseline') return lowered === baseVersion;
  if (violation.kind === 'reuses-retained') return lowered >= baseVersion;
  return false;
};

/**
 * La preuve de ROUGE tient si CHAQUE pack du registre (non muté) tombe, nommé, à sa version abaissée de
 * 1 — quelles que soient les autres violations que la mutation produit. Un pack que la base ne connaît pas
 * encore ne s'en exempte pas : le premier lot qui publie un pack le publie en version 1, et sa version
 * abaissée n'en est plus une. Sans base confrontée, ou sans aucun pack, rien n'est prouvé.
 */
export const lowerVersionProofHolds = ({
  registry,
  violations,
  baseline,
}: {
  readonly registry: readonly StickerPackVersion[];
  readonly violations: readonly StickerPackVersionViolation[];
  readonly baseline: readonly StickerPackVersion[] | null;
}): boolean => {
  if (baseline === null || registry.length === 0) return false;
  return registry.every((entry) => {
    const baseVersion = baseline.find((candidate) => candidate.slug === entry.slug)?.version ?? null;
    return violations.some((violation) => fallsAtLoweredVersion(violation, entry, baseVersion));
  });
};

export const describeViolation = (violation: StickerPackVersionViolation): string => {
  if (violation.kind === 'not-a-version') return `${violation.slug}@${violation.version} n'est pas une version : une version commence à 1`;
  if (violation.kind === 'reuses-retained') return `${violation.slug}@${violation.version} réutilise une version quittée (retained.json tient ${violation.slug}@${violation.retained})`;
  if (violation.kind === 'below-baseline') return `${violation.slug}@${violation.version} redescend sous la base (${violation.slug}@${violation.baseline})`;
  if (violation.kind === 'drops-published') return `${violation.slug}@${violation.version}, que la base sert, n'est plus servi à l'octet : une version publiée reste au registre ou dans retained.json, sous son manifeste`;
  return `${violation.slug}@${violation.version} porte un autre manifeste que la base sous le même numéro : fusionner la base dans la branche, puis régénérer depuis elle (bun run generate:sticker-packs -- --baseline <réf de la base>)`;
};

const fail = (error: unknown): never => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
};

function main(): void {
  const { registry: versioned, retained } = readStickerPackVersions({ registry: readFileSync(REGISTRY_FILE, 'utf8'), retained: readFileSync(RETAINED_FILE, 'utf8') });
  const reference = argumentAfter('--baseline');
  const base = ((): ReturnType<typeof readStickerPackVersions> | null => {
    if (reference === undefined) return null;
    try {
      return readStickerPackVersions({ registry: gitShowRegistry(reference), retained: gitShowRetained(reference) });
    } catch (error) {
      return fail(new Error(`base ${reference} illisible : ${error instanceof Error ? error.message : String(error)}`));
    }
  })();
  const baseline = base?.registry ?? null;
  const mutation = argumentAfter('--mutate');
  if (mutation !== undefined && mutation !== 'lower-version') throw new Error(`mutation inconnue : ${mutation}`);
  const registry = mutation === 'lower-version' ? lowerVersions(versioned) : versioned;
  const violations = stickerPackVersionViolations({ registry, retained, baseline, baselineRetained: base?.retained ?? {} });
  violations.forEach((violation) => process.stderr.write(`${describeViolation(violation)}\n`));
  process.stdout.write(`${registry.length} pack(s) de stickers vérifié(s) contre retained.json${reference === undefined ? '' : ` et ${reference}`}${mutation === undefined ? '' : ` (mutation ${mutation})`} : ${violations.length} violation(s)\n`);
  if (mutation === undefined) process.exit(violations.length === 0 ? 0 : 1);
  const proven = lowerVersionProofHolds({ registry: versioned, violations, baseline });
  if (!proven) process.stderr.write(`preuve incomplète : un pack au moins ne tombe pas, nommé, à sa version abaissée\n`);
  process.exit(proven ? 1 : 0);
}

function run(): void {
  try {
    main();
  } catch (error) {
    fail(error);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
