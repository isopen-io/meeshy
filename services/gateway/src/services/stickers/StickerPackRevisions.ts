/**
 * LES VERSIONS DES PACKS DE STICKERS (#23141, #23143, #23144) — ce qu'une
 * référence de sticker (`{ kind: 'pack', pack, rev, key }`) désigne : le
 * manifeste IMMUABLE de la version `rev` du pack `pack`.
 *
 * `StickerPackRevisions` est l'interface STABLE que lisent la route des
 * manifestes, l'admission d'une référence et la migration :
 * - `revision(slug, rev)` : le manifeste de cette version, ou `null` ;
 * - `current(slug)` : celui de la version courante du pack, ou `null`.
 * Une source peut s'ajouter derrière elle (les versions des packs de tiers,
 * gardées en base) sans qu'elle change.
 *
 * Une version se lit dans un manifeste GARDÉ, vérifié contre l'empreinte que
 * son registre grave, jugé par `readStickerPackRevision` (le seul juge du
 * format, celui que rejouent les clients) — et se rend avec ses octets exacts,
 * que la route sert à l'octet sous l'ETag de leur empreinte. Elle doit se dire
 * de CE pack et de CETTE version : un manifeste rangé sous un autre numéro ne
 * se sert jamais.
 *
 * Les packs OFFICIELS (Meeshy) se lisent au registre du dépôt
 * (`packages/shared/design/sticker-packs/packs.json` : la version courante de
 * chaque pack, son `contract` étant le manifeste) et à leurs versions quittées
 * (`sticker-packs/retained.json`, `parseStickerPackRetained`), toutes servies
 * tant qu'un message peut les citer. `PackIndex` les lit au démarrage par
 * `stickerPackShelf`, qui n'en garde que les RÉFÉRENCES : un manifeste pèse
 * jusqu'à un demi-mégaoctet, et chaque version retenue s'ajoute aux autres ;
 * les octets se relisent à la demande, et les plus demandés restent en
 * mémoire, en nombre borné (`STICKER_PACK_REVISIONS_MEMO`).
 *
 * Les packs de TIERS se lisent en base (`StickerPackRevision`, #23143) : chaque
 * approbation d'une proposition y publie la version N+1 de son slug, et rien ne
 * la réécrit ni ne la retire. `layeredStickerPackRevisions` les sert sous la
 * même interface, APRÈS le registre officiel : un slug que ce registre nomme ne
 * se lit jamais en base, quoi qu'elle garde.
 *
 * @see packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isFreePack, type PackAssetRef, type PackDefault } from '@meeshy/shared/types/content-pack';
import { parseStickerPackRetained, type PackIndexEntry, type RetainedStickerPackRevision } from '@meeshy/shared/types/content-pack-index';
import { readStickerPackRevision, stickerAssetFile, type StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'StickerPackRevisions' });

/** Une version de pack de stickers, telle que gardée et jugée. */
export type StickerPackRevisionFile = {
  /** Le manifeste jugé : la copie que rend `readStickerPackRevision`, champs connus seulement. */
  readonly manifest: StickerPackRevision;
  /** Les octets gardés : ce que sert `GET /api/v1/sticker-packs/:slug/revisions/:rev`, à l'octet. */
  readonly bytes: Buffer;
  /** L'empreinte SHA-256 de ces octets, en hexadécimal minuscule : l'ETag fort de cette route. */
  readonly sha256: string;
};

export interface StickerPackRevisions {
  /** Le manifeste de la version `rev` du pack `slug`, ou `null` : version inconnue, illisible, ou qui se dit une autre. */
  revision(slug: string, rev: number): Promise<StickerPackRevisionFile | null>;
  /** Le manifeste de la version COURANTE du pack `slug`, ou `null` pour un pack qui n'en sert aucune. */
  current(slug: string): Promise<StickerPackRevisionFile | null>;
}

const sha256Hex = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/**
 * Lit un manifeste gardé : les octets doivent être ceux que sa référence grave (poids et empreinte), un
 * JSON que la loi du format admet. `null` sinon — un manifeste altéré ne se sert jamais sous une version
 * que des clients tiennent pour immuable.
 */
export function readStickerPackRevisionFile(bytes: Buffer | null, manifest: Pick<PackAssetRef, 'bytes' | 'sha256'>): StickerPackRevisionFile | null {
  if (bytes === null || bytes.length !== manifest.bytes) return null;
  const sha256 = sha256Hex(bytes);
  if (sha256 !== manifest.sha256) return null;
  try {
    const reading = readStickerPackRevision(JSON.parse(bytes.toString('utf8')) as unknown);
    return reading.ok ? { manifest: reading.revision, bytes, sha256 } : null;
  } catch {
    return null;
  }
}

/** Le manifeste se dit-il de ce pack et de cette version ? */
export const isStickerPackRevisionOf = (file: StickerPackRevisionFile, slug: string, rev: number): boolean =>
  file.manifest.pack === slug && file.manifest.rev === rev;

/** Un manifeste est un `<sha16>.json` du magasin : un registre qui en nomme un sous une autre extension ne sert rien. */
const MANIFEST_SRC = /^[0-9a-f]{16}\.json$/;

/** Les fichiers qu'une version ouvre au magasin : son manifeste, et l'actif de chaque variante de chaque item. */
const assetsOf = (manifest: PackAssetRef, file: StickerPackRevisionFile): readonly string[] => [
  manifest.src,
  ...file.manifest.items.flatMap((item) => item.variants.map(stickerAssetFile)),
];

/** Ce que l'index garde des packs de stickers officiels, une fois leurs manifestes lus. */
export type ShelvedStickerPacks = {
  /** `<slug>@<rev>` → la référence du manifeste de cette version, lu, vérifié, jugé. */
  readonly manifests: ReadonlyMap<string, PackAssetRef>;
  /** Les fichiers que ces versions ouvrent au magasin. */
  readonly assets: readonly string[];
  /** Les clés des items de la version COURANTE de chaque pack du registre, dans l'ordre du manifeste. */
  readonly itemKeys: ReadonlyMap<string, readonly string[]>;
  /** Les versions retenues illisibles, et les manifestes qui ne se lisent pas ou se disent une autre version. */
  readonly rejected: number;
};

export type StickerPackShelf = {
  /**
   * Une entrée du registre reprend-elle une version retenue ? Sous la plus haute, ou égale pour un AUTRE
   * manifeste : des clients tiennent déjà ce numéro, et le servir avec un autre contenu ne les mettrait
   * jamais à jour. Égale pour le MÊME manifeste : une restauration à l'identique, admise.
   */
  readonly reusesRetainedRevision: (entry: PackIndexEntry) => boolean;
  /** Lit les manifestes des entrées gardées du registre et des versions retenues. */
  readonly shelve: (current: readonly PackIndexEntry[]) => ShelvedStickerPacks;
};

export type StickerPackShelfSources = {
  /** Le contenu brut de `sticker-packs/retained.json`. */
  readonly retained: unknown;
  /** Lit et juge un manifeste au magasin (`readStickerPackRevisionFile`) ; `null` s'il ne se lit pas. */
  readonly manifest: (manifest: PackAssetRef) => StickerPackRevisionFile | null;
};

type Candidate = { readonly slug: string; readonly rev: number; readonly manifest: PackAssetRef; readonly current: boolean };

/** Le registre des packs de stickers officiels et ses versions retenues, tels que `PackIndex` les lit au démarrage. */
export function stickerPackShelf(sources: StickerPackShelfSources): StickerPackShelf {
  const { revisions: retained, rejected: unreadableKeys } = parseStickerPackRetained(sources.retained);
  const retainedBySlug = retained.reduce(
    (bySlug, revision) => bySlug.set(revision.slug, [...(bySlug.get(revision.slug) ?? []), revision]),
    new Map<string, readonly RetainedStickerPackRevision[]>(),
  );
  const reusesRetainedRevision = (entry: PackIndexEntry): boolean =>
    entry.domain === 'sticker' &&
    (retainedBySlug.get(entry.slug) ?? []).some(
      (revision) => entry.version < revision.rev || (entry.version === revision.rev && revision.manifest.sha256 !== entry.contract.sha256),
    );
  const shelve = (current: readonly PackIndexEntry[]): ShelvedStickerPacks => {
    const judged = new Map<string, StickerPackRevisionFile | null>();
    const judge = (manifest: PackAssetRef): StickerPackRevisionFile | null => {
      const key = `${manifest.src}:${manifest.bytes}:${manifest.sha256}`;
      const known = judged.get(key);
      if (known !== undefined) return known;
      const file = MANIFEST_SRC.test(manifest.src) ? sources.manifest(manifest) : null;
      judged.set(key, file);
      return file;
    };
    const candidates: readonly Candidate[] = [
      ...retained.map((revision) => ({ ...revision, current: false })),
      ...current.map((entry) => ({ slug: entry.slug, rev: entry.version, manifest: entry.contract, current: true })),
    ];
    const read = candidates.map((candidate) => {
      const file = judge(candidate.manifest);
      return { candidate, file: file !== null && isStickerPackRevisionOf(file, candidate.slug, candidate.rev) ? file : null };
    });
    const served = read.flatMap(({ candidate, file }) => (file === null ? [] : [{ candidate, file }]));
    return {
      manifests: new Map(served.map(({ candidate }) => [`${candidate.slug}@${candidate.rev}`, candidate.manifest])),
      assets: served.flatMap(({ candidate, file }) => assetsOf(candidate.manifest, file)),
      itemKeys: new Map(served.filter(({ candidate }) => candidate.current).map(({ candidate, file }) => [candidate.slug, file.manifest.items.map((item) => item.key)])),
      rejected: unreadableKeys + (read.length - served.length),
    };
  };
  return { reusesRetainedRevision, shelve };
}

/** Lit un manifeste au magasin, à la demande : `null` s'il manque ou ne se lit pas. */
export type StickerPackManifestReader = (manifest: PackAssetRef) => Promise<Buffer | null>;

/** Le magasin adressé par contenu sur le disque (`services/gateway/assets/packs`). */
export const storeManifestReader =
  (assetsDir: string): StickerPackManifestReader =>
  async (manifest) => {
    if (!MANIFEST_SRC.test(manifest.src)) return null;
    return readFile(join(assetsDir, manifest.src)).catch((error: unknown) => {
      logger.warn('Sticker pack manifest listed but unreadable', { file: manifest.src, error: error instanceof Error ? error.message : String(error) });
      return null;
    });
  };

/** Les versions lues les plus récemment, gardées en mémoire : celles des packs qu'on envoie le plus. */
export const STICKER_PACK_REVISIONS_MEMO = 32;

/** Les versions officielles, telles que `PackIndex` les a lues au démarrage. */
export type OfficialStickerPackShelf = {
  readonly entries: (domain: 'sticker') => readonly PackIndexEntry[];
  readonly stickerRevision: (slug: string, rev: number) => PackAssetRef | null;
};

export type OfficialStickerPackRevisionsDeps = {
  readonly shelf: OfficialStickerPackShelf;
  readonly read: StickerPackManifestReader;
  /** Combien de versions lues restent en mémoire, les plus récemment demandées ; `STICKER_PACK_REVISIONS_MEMO` par défaut. */
  readonly memo?: number;
};

/**
 * Les versions des packs OFFICIELS : toutes celles du registre du dépôt, courantes et retenues. Une version
 * que l'index ne nomme pas ne touche jamais le magasin. Une version nommée se relit et se rejuge à chaque
 * lecture hors mémoire : un fichier altéré depuis le démarrage ne se sert pas, et ne se garde pas. La
 * courante d'un pack est celle de son entrée, masquée comprise — masquer un pack le retire de la boutique,
 * jamais des messages qui le citent.
 */
type RevisionLoading = Promise<StickerPackRevisionFile | null>;

/**
 * Une mémoire BORNÉE des versions lues : les `capacity` plus récemment demandées restent, une lecture en
 * cours se partage, et une lecture qui échoue ou ne rend rien s'oublie — une version absente ne se garde
 * jamais, celle qui se publie ensuite se lit aussitôt. Une version est immuable : la garder ne la périme pas.
 */
function revisionMemo(capacity: number): (key: string, load: () => RevisionLoading) => RevisionLoading {
  const bound = Math.max(0, capacity);
  const memo = new Map<string, RevisionLoading>();
  const remember = (key: string, loading: RevisionLoading): void => {
    memo.delete(key);
    memo.set(key, loading);
    [...memo.keys()].slice(0, Math.max(0, memo.size - bound)).forEach((oldest) => memo.delete(oldest));
  };
  const forget = (key: string, loading: RevisionLoading): void => {
    if (memo.get(key) === loading) memo.delete(key);
  };
  return (key, load) => {
    const known = memo.get(key);
    const loading = known ?? load();
    remember(key, loading);
    if (known === undefined) {
      void loading.then(
        (file) => (file === null ? forget(key, loading) : undefined),
        () => forget(key, loading),
      );
    }
    return loading;
  };
}

export function officialStickerPackRevisions(deps: OfficialStickerPackRevisionsDeps): StickerPackRevisions {
  const recall = revisionMemo(deps.memo ?? STICKER_PACK_REVISIONS_MEMO);
  const load = async (slug: string, rev: number, manifest: PackAssetRef): Promise<StickerPackRevisionFile | null> => {
    const file = readStickerPackRevisionFile(await deps.read(manifest), manifest);
    return file !== null && isStickerPackRevisionOf(file, slug, rev) ? file : null;
  };
  const revision = (slug: string, rev: number): Promise<StickerPackRevisionFile | null> => {
    const manifest = deps.shelf.stickerRevision(slug, rev);
    if (manifest === null) return Promise.resolve(null);
    return recall(`${slug}@${rev}`, () => load(slug, rev, manifest));
  };
  return {
    revision,
    current: (slug) => {
      const entry = deps.shelf.entries('sticker').find((candidate) => candidate.slug === slug);
      return entry === undefined ? Promise.resolve(null) : revision(entry.slug, entry.version);
    },
  };
}

export type CommunityStickerPackRevisionsDb = Pick<PrismaClient, 'stickerPackRevision'>;

export type CommunityStickerPackRevisionsDeps = {
  readonly prisma: CommunityStickerPackRevisionsDb;
  /** Combien de versions lues restent en mémoire ; `STICKER_PACK_REVISIONS_MEMO` par défaut. */
  readonly memo?: number;
};

const COMMUNITY_REVISION_SELECT = { slug: true, rev: true, manifestJson: true, sha256: true, bytes: true } as const;

type CommunityRevisionRow = { readonly slug: string; readonly rev: number; readonly manifestJson: string; readonly sha256: string; readonly bytes: number };

/** Une version gardée en base, relue comme un manifeste du magasin : ses octets, son empreinte, son poids, sa loi, son nom. */
const servedCommunityRevision = (row: CommunityRevisionRow | null, slug: string, rev: number): StickerPackRevisionFile | null => {
  if (row === null) return null;
  const file = readStickerPackRevisionFile(Buffer.from(row.manifestJson, 'utf8'), { bytes: row.bytes, sha256: row.sha256 });
  return file !== null && isStickerPackRevisionOf(file, slug, rev) ? file : null;
};

/**
 * Les versions PUBLIÉES des packs de tiers (#23143), telles que la base les garde. Chacune se relit et se
 * rejuge comme un manifeste du magasin : des octets qui ne sont plus ceux que la ligne grave, ou qui se
 * disent une autre version, ne se servent jamais. La version courante d'un pack de tiers est sa plus haute.
 */
export function communityStickerPackRevisions(deps: CommunityStickerPackRevisionsDeps): StickerPackRevisions {
  const recall = revisionMemo(deps.memo ?? STICKER_PACK_REVISIONS_MEMO);
  const load = async (slug: string, rev: number): Promise<StickerPackRevisionFile | null> => {
    const row = await deps.prisma.stickerPackRevision.findUnique({ where: { slug_rev: { slug, rev } }, select: COMMUNITY_REVISION_SELECT });
    return servedCommunityRevision(row, slug, rev);
  };
  const revision = (slug: string, rev: number): Promise<StickerPackRevisionFile | null> => recall(`${slug}@${rev}`, () => load(slug, rev));
  return {
    revision,
    current: async (slug) => {
      const latest = await deps.prisma.stickerPackRevision.findFirst({ where: { slug }, orderBy: { rev: 'desc' }, select: { rev: true } });
      return latest === null ? null : revision(slug, latest.rev);
    },
  };
}

export type LayeredStickerPackRevisionsDeps = {
  /** Le registre officiel : un slug qu'il nomme appartient à Meeshy. */
  readonly shelf: Pick<OfficialStickerPackShelf, 'entries'>;
  readonly official: StickerPackRevisions;
  readonly community: StickerPackRevisions;
};

/**
 * Le registre officiel, PUIS la base, sous la même interface : une version officielle se sert telle quelle,
 * et un slug que le registre nomme ne se lit jamais en base — un tiers ne fait jamais servir un manifeste
 * sous le nom d'un pack de Meeshy, même si la base en garde un.
 */
export function layeredStickerPackRevisions(deps: LayeredStickerPackRevisionsDeps): StickerPackRevisions {
  const isOfficial = (slug: string): boolean => deps.shelf.entries('sticker').some((entry) => entry.slug === slug);
  return {
    revision: async (slug, rev) => {
      const official = await deps.official.revision(slug, rev);
      if (official !== null || isOfficial(slug)) return official;
      return deps.community.revision(slug, rev);
    },
    current: (slug) => (isOfficial(slug) ? deps.official.current(slug) : deps.community.current(slug)),
  };
}

/** Une paire servie à la feuille : un pack installé et sa version courante. */
export type StickerPackRevisionPair = { readonly slug: string; readonly rev: number };

export type InstalledStickerPackRevisionsDeps = {
  /** Les slugs installés par ce lecteur : ce registre d'abord, puis ses autres choix (`PackCatalog.installedSlugs`). */
  readonly installedSlugs: (userId: string, registry: readonly PackDefault[]) => Promise<readonly string[]>;
  /** Le registre officiel et les versions qu'il sert, lus au démarrage : la paire d'un pack officiel s'y lit sans relire son manifeste. */
  readonly shelf: OfficialStickerPackShelf;
  /** La version courante de tout AUTRE pack installé : celle d'un pack de tiers, lue en base (`layeredStickerPackRevisions`). */
  readonly revisions: StickerPackRevisions;
};

/** La paire d'un pack officiel : sa version courante, si le démarrage l'a lue. Un pack PAYANT n'en a pas (fail-closed). */
const officialPair = (shelf: OfficialStickerPackShelf, entry: PackIndexEntry): StickerPackRevisionPair | null =>
  isFreePack(entry) && shelf.stickerRevision(entry.slug, entry.version) !== null ? { slug: entry.slug, rev: entry.version } : null;

const pairOf = async (deps: InstalledStickerPackRevisionsDeps, slug: string, entry: PackIndexEntry | undefined): Promise<StickerPackRevisionPair | null> => {
  if (entry !== undefined) return officialPair(deps.shelf, entry);
  const file = await deps.revisions.current(slug);
  return file === null ? null : { slug: file.manifest.pack, rev: file.manifest.rev };
};

/**
 * Les versions courantes des packs que ce lecteur a installés, dans l'ordre de sa feuille : le registre
 * officiel d'abord, puis ses autres choix. Un pack sans version servie n'y figure pas. Un pack PAYANT non
 * plus : la possession d'un pack de stickers officiel ne se lit pas encore, et il n'en a pas — fail-closed,
 * aucun pack Meeshy n'ayant de prix. La paire d'un pack officiel se lit à l'index, sans toucher au magasin :
 * ouvrir la feuille ne relit aucun manifeste, et la mémoire des manifestes reste aux messages qui les citent.
 */
export async function installedStickerPackRevisions(deps: InstalledStickerPackRevisionsDeps, userId: string): Promise<readonly StickerPackRevisionPair[]> {
  const registry = deps.shelf.entries('sticker');
  const official = new Map(registry.map((entry) => [entry.slug, entry]));
  const slugs = await deps.installedSlugs(userId, registry);
  const pairs = await Promise.all(slugs.map((slug) => pairOf(deps, slug, official.get(slug))));
  return pairs.filter((pair): pair is StickerPackRevisionPair => pair !== null);
}
