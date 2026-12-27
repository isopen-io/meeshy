/**
 * Le domaine `sticker` du moteur des packs (#9141, #10148) : ses intégrés
 * (Mee, Meo, Mee & Meo — dessinés par le client, servis sans image), son
 * magasin communautaire (la table `StickerPack`) et sa projection — celle que
 * servent les clients publiés, identique à l'octet
 * (`__tests__/unit/routes/sticker-packs-frozen-responses.test.ts`).
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  BUILTIN_STICKER_PACKS,
  STICKER_KINDS,
  STICKER_PACK_AUTHOR_MEESHY,
  publishedStickerPackCombinations,
  storedStickerPackCombinations,
  type StickerKind,
  type StickerPackDetail,
  type StickerPackItem,
  type StickerPackItemFilm,
  type StickerPackStatus,
  type StickerPackSummary,
  type StickerTextZone,
} from '@meeshy/shared/types/sticker-pack';
import type { PackAssetRef } from '@meeshy/shared/types/content-pack';
import { stickerPackAssetRef, stickerPackFilm } from '@meeshy/shared/types/sticker-pack-asset';
import { MEESHY_PUBLISHER, type PackPublisherRef } from '@meeshy/shared/types/pack-publisher';
import type { CommunityPackStore, PackDomainSpec, PackViewer, RegistryPack } from './PackCatalog';
import type { PackIndex } from './PackIndex';
import { PACK_ASSET_PATH } from './gloryFramePackSpec';
import { defaultPackPublishers, servedAuthor, withPublishers, type PackPublishers } from './PackPublishers';
import type { StickerPackAliases } from '@meeshy/shared/types/sticker-pack-aliases';
import { aliasedPackSuccessors, startupStickerPackAliases } from '../stickers/stickerPackAliases';
import { listedStickerPacks } from './retiredStickerPacks';

export type StickerItemRow = {
  readonly key: string;
  readonly title: string;
  readonly emoji: string;
  readonly kind: string;
  readonly mimeType: string;
  readonly filePath: string;
  /** Absente sur un fichier proposé avant #10188 et pas encore rattrapé : il n'est servi que par `fileUrl`. */
  readonly sha256?: string | null;
  readonly sizeBytes?: number;
  readonly width: number;
  readonly height: number;
  readonly zones: Prisma.JsonValue | null;
  readonly position: number;
  /** Le film d'un « cinématique » (#22860) : cinq colonnes posées ensemble, ou aucune. */
  readonly filmPath?: string | null;
  readonly filmSha256?: string | null;
  readonly filmBytes?: number | null;
  readonly filmFrames?: number | null;
  readonly filmLoopFrom?: number | null;
};

export type StickerPackRow = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly author: string;
  readonly submitterId: string;
  readonly status: string;
  readonly reviewNote: string | null;
  readonly installCount: number;
  /** Les combinaisons déclarées par le pack (#22861), telles que gardées ; absentes sur un pack d'avant ce lot. */
  readonly combinations?: Prisma.JsonValue | null;
  readonly items: readonly StickerItemRow[];
};

export const STICKER_PACK_INCLUDE = { items: { orderBy: { position: 'asc' } } } as const;

const KINDS: ReadonlySet<string> = new Set(STICKER_KINDS);

const asKind = (value: string): StickerKind => (KINDS.has(value) ? (value as StickerKind) : 'static');

const asZones = (value: Prisma.JsonValue | null): readonly StickerTextZone[] =>
  Array.isArray(value) ? (value as unknown as readonly StickerTextZone[]) : [];

const kindsOf = (items: readonly { readonly kind: string }[]): readonly StickerKind[] =>
  STICKER_KINDS.filter((kind) => items.some((item) => item.kind === kind));

/**
 * L'adresse du fichier dans le magasin `/pack-assets` (#10188), quand son empreinte est gravée ET que le pack est
 * publié : `/pack-assets` ne sert que les packs `approved`, une adresse annoncée avant la modération serait une image
 * cassée chez le premier client qui la préfère à `fileUrl`.
 */
const assetOf = (row: StickerItemRow, status: string): PackAssetRef | null =>
  status === 'approved' ? stickerPackAssetRef({ sha256: row.sha256, mimeType: row.mimeType, sizeBytes: row.sizeBytes ?? -1 }) : null;

/**
 * Le film servi avec un sticker (#22860) : lisible par `fileUrl` dès la proposition, comme l'image, et par son
 * adresse `src` du magasin une fois le pack publié. Une ligne dont le film est incomplet n'en annonce aucun.
 */
function filmOf(row: StickerItemRow, status: string): StickerPackItemFilm | null {
  if (typeof row.filmPath !== 'string') return null;
  const film = stickerPackFilm({ sha256: row.filmSha256, sizeBytes: row.filmBytes, frames: row.filmFrames, loopFrom: row.filmLoopFrom });
  if (film === null) return null;
  const { src, ...measures } = film;
  return { ...measures, fileUrl: row.filmPath, ...(status === 'approved' ? { src } : {}) };
}

/** Un sticker tel qu'il est servi : son image, et son film s'il en a un. Les adresses du magasin ne sont annoncées que pour un pack publié. */
export function stickerPackItem(row: StickerItemRow, status: string): StickerPackItem {
  const asset = assetOf(row, status);
  const film = filmOf(row, status);
  return {
    key: row.key,
    title: row.title,
    emoji: row.emoji,
    kind: asKind(row.kind),
    mimeType: row.mimeType,
    fileUrl: row.filePath,
    width: row.width,
    height: row.height,
    zones: asZones(row.zones),
    ...(asset === null ? {} : { asset }),
    ...(film === null ? {} : { film }),
  };
}

/** Un pack proposé par un tiers. Le mot du modérateur n'est servi qu'à son auteur et aux modérateurs. */
export function stickerPackDetail(row: StickerPackRow, installed: boolean, viewer?: PackViewer, publisher?: PackPublisherRef): StickerPackDetail {
  const cover = row.items[0] === undefined ? null : assetOf(row.items[0], row.status);
  const ownView = viewer !== undefined && (viewer.userId === row.submitterId || viewer.canModerate);
  const combinations = publishedStickerPackCombinations(row.slug, storedStickerPackCombinations(row.combinations));
  return {
    slug: row.slug,
    name: row.name,
    description: row.description,
    author: servedAuthor(row.author, publisher),
    ...(publisher === undefined ? {} : { publisher }),
    builtin: false,
    status: row.status as StickerPackStatus,
    itemCount: row.items.length,
    kinds: kindsOf(row.items),
    coverUrl: row.items[0]?.filePath ?? null,
    installed,
    installCount: row.installCount,
    items: row.items.map((item) => stickerPackItem(item, row.status)),
    ...(combinations.length === 0 ? {} : { combinations }),
    ...(cover === null ? {} : { cover }),
    ...(ownView ? { reviewNote: row.reviewNote } : {}),
  };
}

/** Le résumé d'un pack : ni ses stickers, ni ses combinaisons, ni le mot du modérateur — ce que la vitrine sert de chaque pack. */
export const stickerPackSummary = ({ items: _items, combinations: _combinations, reviewNote: _note, ...summary }: StickerPackDetail): StickerPackSummary => summary;

export const isStickerPackVisible = (row: Pick<StickerPackRow, 'status' | 'submitterId'>, viewer: PackViewer): boolean =>
  row.status === 'approved' || row.submitterId === viewer.userId || viewer.canModerate;

const STICKER_REGISTRY: readonly RegistryPack<StickerPackDetail>[] = BUILTIN_STICKER_PACKS.map((pack) => ({
  slug: pack.slug,
  installedByDefault: pack.installedByDefault,
  removable: false,
  hidden: false,
  project: (installed: boolean): StickerPackDetail => ({
    slug: pack.slug,
    name: pack.name,
    description: pack.description,
    author: STICKER_PACK_AUTHOR_MEESHY,
    publisher: MEESHY_PUBLISHER,
    builtin: true,
    status: 'approved',
    itemCount: 0,
    kinds: pack.kinds,
    coverUrl: null,
    installed,
    installCount: 0,
    items: [],
  }),
}));

/**
 * Les packs de stickers OFFICIELS versionnés (#23246, #23735), lus à l'index (`sticker-packs/packs.json`) :
 * ceux que l'éditeur Meeshy publie, hors intégrés. Ils s'installent et se retirent au geste de l'utilisateur,
 * et la vitrine unique les montre ; la boutique et les installés de `/sticker-packs`, figés à l'octet, jamais.
 * Leur contenu vit dans leur manifeste de version, que le client lit par `/:slug/revisions/:rev` : la
 * projection n'en sert ni les stickers ni les sortes.
 */
export const officialStickerRegistry = (index: PackIndex): readonly RegistryPack<StickerPackDetail>[] =>
  index
    .entries('sticker')
    .filter((entry) => entry.origin === 'official')
    .map((entry) => {
      const fr = entry.names.fr ?? { name: entry.slug, description: '' };
      const itemCount = index.itemCount(entry);
      return {
        slug: entry.slug,
        installedByDefault: entry.installedByDefault,
        removable: entry.removable,
        hidden: entry.hidden,
        version: entry.version,
        project: (installed: boolean): StickerPackDetail => ({
          slug: entry.slug,
          name: fr.name,
          description: fr.description,
          author: STICKER_PACK_AUTHOR_MEESHY,
          publisher: index.publisherOf(entry),
          builtin: false,
          status: 'approved',
          itemCount,
          kinds: [],
          coverUrl: `${PACK_ASSET_PATH}/${entry.cover.src}`,
          installed,
          installCount: 0,
          items: [],
        }),
      };
    });

/**
 * Le magasin communautaire des stickers : la table `StickerPack`, ses packs publiés du plus installé au moins installé,
 * chacun avec son éditeur (#16274). Sa boutique est le seul endroit qui LISTE les packs publiés : un pack retiré de
 * l'offre (#26352) n'y paraît qu'à qui l'a installé ; les lectures par slug ne le distinguent pas.
 */
export function prismaStickerPackStore(prisma: PrismaClient, publishers: PackPublishers = defaultPackPublishers(prisma)): CommunityPackStore<StickerPackDetail> {
  const publisherOf = async (row: StickerPackRow): Promise<PackPublisherRef | undefined> => (await publishers.servedFor([row])).get(row.submitterId);
  return {
    async catalogue(installedOf) {
      const rows = await prisma.stickerPack.findMany({ where: { status: 'approved' }, include: STICKER_PACK_INCLUDE, orderBy: { installCount: 'desc' } });
      return withPublishers(publishers, listedStickerPacks(rows, installedOf), (row) => stickerPackDetail(row, installedOf(row.slug)));
    },
    async installed(slugs) {
      const rows = await prisma.stickerPack.findMany({ where: { slug: { in: [...slugs] }, status: 'approved' }, include: STICKER_PACK_INCLUDE });
      const order = new Map(slugs.map((slug, index) => [slug, index]));
      const sorted = [...rows].sort((a, b) => (order.get(a.slug) ?? 0) - (order.get(b.slug) ?? 0));
      return withPublishers(publishers, sorted, (row) => stickerPackDetail(row, true));
    },
    async detail(slug, viewer, installedOf) {
      const row = await prisma.stickerPack.findUnique({ where: { slug }, include: STICKER_PACK_INCLUDE });
      if (row === null || !isStickerPackVisible(row, viewer)) return null;
      return stickerPackDetail(row, installedOf(slug), viewer, await publisherOf(row));
    },
    async installable(slug) {
      const row = await prisma.stickerPack.findUnique({ where: { slug }, include: STICKER_PACK_INCLUDE });
      if (row === null || row.status !== 'approved') return null;
      const publisher = await publisherOf(row);
      return { id: row.id, installCount: row.installCount, project: (installed, installCount) => stickerPackDetail({ ...row, installCount }, installed, undefined, publisher) };
    },
    async addInstalls(id, delta) {
      const row = await prisma.stickerPack.update({ where: { id }, data: { installCount: { increment: delta } } });
      return row.installCount;
    },
  };
}

/**
 * Le domaine `sticker` : intégrés INCLUS (non retirables, #10738), magasin communautaire, aucune garde de retrait.
 * `official` : l'index qui porte les packs officiels versionnés, lu à la demande — absent, aucun n'est connu.
 * `aliases` : la table des packs d'hier (#23999), celle du dépôt par défaut.
 */
export function stickerPackSpec(
  prisma: PrismaClient,
  publishers?: PackPublishers,
  official?: () => PackIndex,
  aliases: () => StickerPackAliases = () => startupStickerPackAliases().table,
): PackDomainSpec<StickerPackSummary, StickerPackDetail> {
  return {
    domain: 'sticker',
    successorsOf: aliasedPackSuccessors(aliases),
    registry: STICKER_REGISTRY,
    ...(official === undefined ? {} : { versioned: () => officialStickerRegistry(official()) }),
    community: prismaStickerPackStore(prisma, publishers),
    removalGuard: null,
    toSummary: stickerPackSummary,
  };
}
