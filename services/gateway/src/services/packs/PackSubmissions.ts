/**
 * Les PROPOSITIONS de packs par des tiers, et leur modération (#9141),
 * extraites telles quelles de `StickerPacks.ts` par LP0 (#10148). Seul un
 * domaine qui déclare une `SubmissionSpec` les reçoit — en v1, les stickers ;
 * les cadres n'ont ni `/submissions`, ni `/pending`, ni `/:slug/review`.
 *
 * - **proposer** — un manifeste (`validateManifest`, la même fonction que
 *   l'éditeur web) et un fichier par élément. Chaque fichier passe par
 *   `normalizeAsset`, seule porte d'entrée des octets (type lu dans les
 *   octets, ré-encodage) ; le GENRE déclaré est confronté à l'animation
 *   RÉELLE. L'empreinte des octets GARDÉS (`sha256`) est gravée avec eux :
 *   c'est l'adresse du fichier dans le magasin `/pack-assets` (#10188). Le
 *   pack naît `pending` ;
 * - **le film d'un sticker animé** (#22860) — un « cinématique » peut joindre
 *   le JSON de son animation. `normalizeFilm` le juge par la loi du format
 *   ouvert et l'empaquette LUI-MÊME : aucune archive d'un tiers n'est jamais
 *   ouverte ni gardée. L'image reste l'affiche, et le repli des clients qui
 *   ne lisent pas le film. Le dépôt de films s'ouvre par `acceptsFilms`, et
 *   une proposition n'apporte pas plus de films que `maxFilmsBytes` ;
 * - **les combinaisons d'un pack** (#22861) — un pack peut déclarer deux
 *   moitiés et le sticker entier que leur réunion affiche. Le validateur les
 *   a jugées avec le manifeste ; elles sont gardées telles quelles, et ne
 *   rejoignent la table servie aux lecteurs qu'une fois le pack publié. Leur
 *   dépôt s'ouvre par `acceptsCombinations` ;
 * - **son budget** (#23144) — une proposition ne fait décoder que `maxDecoding`, des pixels et des
 *   images, et ne fait garder que `maxStoredBytes` d'images ré-encodées : la première qui fait dépasser
 *   l'arrête, avant toute écriture. Ce qu'elle ferait décoder se lit dans les en-têtes, une image après
 *   l'autre, seulement une fois son auteur, son nom et ses packs en attente admis, et avant qu'une seule
 *   image soit décodée. Le nombre de stickers d'un pack ne borne pas ce travail, son budget le borne ;
 * - **garder** — les fichiers d'une proposition sont écrits tous, ou aucun :
 *   une écriture qui échoue attend la fin des autres avant que tout soit
 *   retiré, sans quoi celles encore en vol laisseraient des orphelins ;
 * - **modérer** — `approved` le publie, `rejected` le renvoie à son auteur
 *   avec un mot, et l'auteur peut reproposer sous le même slug.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  STICKER_PACK_LIMITS,
  validateStickerPackManifest,
  type StickerKind,
  type StickerPackCombinationManifest,
  type StickerPackDetail,
  type StickerPackItemManifest,
  type StickerPackProblem,
  type StickerPackSubmissionRules,
} from '@meeshy/shared/types/sticker-pack';
import type { StickerMimeType } from '@meeshy/shared/types/sticker-definition';
import type { StickerFilmRefusal } from '@meeshy/shared/utils/sticker-film-format';
import type { NormalizedStickerFilm, StickerFilmOutcome } from '../stickers/stickerFilm';
import type { NormalizedStickerImage, StickerDecodingWork, StickerImageOutcome } from '../stickers/stickerImage';
import type { StickerFileStore } from '../stickers/StickerLibrary';
import { claimedPublisherSlug } from '@meeshy/shared/types/pack-publisher';
import { isUniqueViolation } from './PackCatalog';
import { defaultPackPublishers, withPublishers, type PackPublishers, type PublicationRefusal } from './PackPublishers';
import { STICKER_PACK_INCLUDE, stickerPackDetail, type StickerPackRow } from './stickerPackSpec';

export type StickerAssetRefusal = 'missing' | 'not-an-image' | 'too-large' | 'kind-mismatch';

export type SubmitStickerPackOutcome =
  | { readonly kind: 'submitted'; readonly pack: StickerPackDetail }
  | { readonly kind: 'invalid'; readonly problems: readonly StickerPackProblem[] }
  | { readonly kind: 'asset-refused'; readonly key: string; readonly reason: StickerAssetRefusal }
  | { readonly kind: 'film-refused'; readonly key: string; readonly refusals: readonly StickerFilmRefusal[] }
  | { readonly kind: 'films-closed' }
  | { readonly kind: 'combinations-closed' }
  | { readonly kind: 'too-large' }
  | { readonly kind: 'slug-taken' }
  | { readonly kind: 'too-many-pending' }
  | { readonly kind: 'refused'; readonly reason: PublicationRefusal };

export type ReviewDecision = 'approve' | 'reject';

/** Ce qu'un domaine fournit pour recevoir des propositions : son validateur, sa porte des octets, son stockage. */
export type SubmissionSpec = {
  readonly validateManifest: typeof validateStickerPackManifest;
  readonly normalizeAsset: (bytes: Buffer) => Promise<StickerImageOutcome>;
  /** La porte du film d'un sticker : son JSON jugé, puis empaqueté sous l'identifiant donné. */
  readonly normalizeFilm: (source: Buffer, id: string) => Promise<StickerFilmOutcome>;
  /** Le dépôt de films est-il ouvert ? Fermé, une proposition qui en nomme un est refusée. */
  readonly acceptsFilms: () => boolean;
  /** Le dépôt de combinaisons est-il ouvert ? Fermé, une proposition qui en déclare est refusée. */
  readonly acceptsCombinations: () => boolean;
  /** Le poids de tous les films d'une proposition, tels que déposés. */
  readonly maxFilmsBytes: number;
  /** Ce que `normalizeAsset` décoderait pour ces octets, pixels et images, lu sans rien décoder ; rien pour ce qu'elle refuse d'emblée. */
  readonly measureAsset: (bytes: Buffer) => Promise<StickerDecodingWork>;
  /** Ce que décoder toute une proposition peut coûter ; au-delà des pixels ou des images, elle est refusée avant qu'une seule image soit décodée. */
  readonly maxDecoding: StickerDecodingWork;
  /** Le poids de toutes les images GARDÉES d'une proposition, ré-encodées ; la première qui le fait dépasser l'arrête. */
  readonly maxStoredBytes: number;
  readonly files: StickerFileStore;
};

export type PackSubmissionsDeps = {
  readonly prisma: PrismaClient;
  readonly spec: SubmissionSpec;
  /** Qui peut publier, et sous quel éditeur (#16274) ; par défaut, la base et le compte officiel de l'environnement. */
  readonly publishers?: PackPublishers;
  readonly now?: () => Date;
  readonly newFileId?: () => string;
};

const EXTENSION: Readonly<Record<StickerMimeType, string>> = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

/** Un « fixe » ne bouge pas, un « cinématique » bouge, par son image ou par son film ; un Instant peut l'un ou l'autre. */
const kindMatches = (kind: StickerKind, animated: boolean): boolean =>
  kind === 'static' ? !animated : kind === 'cinematic' ? animated : true;

type KeptSticker = { readonly image: NormalizedStickerImage; readonly film: NormalizedStickerFilm | null };

type RefusedSticker =
  | { readonly kind: 'asset-refused'; readonly key: string; readonly reason: StickerAssetRefusal }
  | { readonly kind: 'film-refused'; readonly key: string; readonly refusals: readonly StickerFilmRefusal[] }
  | { readonly kind: 'too-large' };

const sha256Of = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** Les colonnes du film d'un sticker : toutes posées, ou aucune. */
const filmColumns = (film: NormalizedStickerFilm | null, filmPath: string | null) =>
  film === null || filmPath === null
    ? {}
    : { filmPath, filmSha256: sha256Of(film.bytes), filmBytes: film.bytes.length, filmFrames: film.frames, filmLoopFrom: film.loopFrom };

/** La colonne des combinaisons : posée quand le pack en déclare, absente sinon. */
const declaredCombinations = (combinations: readonly StickerPackCombinationManifest[] | undefined) =>
  combinations === undefined || combinations.length === 0 ? {} : { combinations: combinations as unknown as Prisma.InputJsonValue };

export class PackSubmissions {
  private readonly prisma: PrismaClient;
  private readonly spec: SubmissionSpec;
  private readonly publishers: PackPublishers;
  private readonly now: () => Date;
  private readonly newFileId: () => string;

  constructor(deps: PackSubmissionsDeps) {
    this.prisma = deps.prisma;
    this.spec = deps.spec;
    this.publishers = deps.publishers ?? defaultPackPublishers(deps.prisma);
    this.now = deps.now ?? (() => new Date());
    this.newFileId = deps.newFileId ?? randomUUID;
  }

  /** Ce que `submit` admet à cet instant, dit par les juges mêmes qu'il consulte. */
  rules(): StickerPackSubmissionRules {
    return { films: this.spec.acceptsFilms(), combinations: this.spec.acceptsCombinations() };
  }

  async submit(userId: string, input: unknown, assets: ReadonlyMap<string, Buffer>): Promise<SubmitStickerPackOutcome> {
    const validation = this.spec.validateManifest(input);
    if ('problems' in validation) return { kind: 'invalid', problems: validation.problems };
    const { manifest } = validation;
    const films = manifest.items.flatMap((item) => (item.film === undefined ? [] : [item.film]));
    if (films.length > 0 && !this.spec.acceptsFilms()) return { kind: 'films-closed' };
    if ((manifest.combinations ?? []).length > 0 && !this.spec.acceptsCombinations()) return { kind: 'combinations-closed' };
    if (films.reduce((sum, name) => sum + (assets.get(name)?.length ?? 0), 0) > this.spec.maxFilmsBytes) return { kind: 'too-large' };
    const vetting = await this.publishers.vetPublication(userId, { author: manifest.author, claimed: claimedPublisherSlug(input) });
    if (vetting.kind === 'refused') return vetting;

    const existing = await this.prisma.stickerPack.findUnique({ where: { slug: manifest.slug }, include: STICKER_PACK_INCLUDE });
    const replacing = existing !== null && existing.submitterId === userId && existing.status === 'rejected';
    if (existing !== null && !replacing) return { kind: 'slug-taken' };
    const pending = await this.prisma.stickerPack.count({ where: { submitterId: userId, status: 'pending' } });
    if (pending >= STICKER_PACK_LIMITS.maxPendingPerAuthor) return { kind: 'too-many-pending' };

    if (!(await this.withinDecodingBudget(manifest.items, assets))) return { kind: 'too-large' };
    const kept = await this.normalizeAll(manifest.items, assets);
    if ('kind' in kept) return kept;
    const authorization = await vetting.commit();
    if (authorization.kind === 'refused') return authorization;

    const folder = `sticker-packs/${this.newFileId()}`;
    const stored = manifest.items.map((item, position) => {
      const { image, film } = kept.byKey.get(item.key) as KeptSticker;
      const filePath = `${folder}/${item.key}.${EXTENSION[image.mimeType]}`;
      return { item, image, film, position, filePath, filmPath: film === null ? null : `${folder}/${item.key}.lottie` };
    });
    const written = stored.flatMap(({ filePath, image, film, filmPath }) => [
      { path: filePath, bytes: image.bytes },
      ...(film === null || filmPath === null ? [] : [{ path: filmPath, bytes: film.bytes }]),
    ]);
    try {
      await this.writeAll(written);
      if (existing !== null) await this.discard(existing);
      const row = await this.prisma.stickerPack.create({
        data: {
          slug: manifest.slug,
          name: manifest.name,
          description: manifest.description,
          author: manifest.author,
          submitterId: userId,
          status: 'pending',
          createdAt: this.now(),
          ...declaredCombinations(manifest.combinations),
          items: {
            create: stored.map(({ item, image, film, position, filePath, filmPath }) => ({
              key: item.key,
              title: item.title,
              emoji: item.emoji,
              kind: item.kind,
              mimeType: image.mimeType,
              filePath,
              sha256: sha256Of(image.bytes),
              width: image.width,
              height: image.height,
              sizeBytes: image.bytes.length,
              zones: item.kind === 'instant' ? ((item.zones ?? []) as unknown as Prisma.InputJsonValue) : undefined,
              position,
              ...filmColumns(film, filmPath),
            })),
          },
        },
        include: STICKER_PACK_INCLUDE,
      });
      return { kind: 'submitted', pack: stickerPackDetail(row, false, { userId, canModerate: false }, authorization.publisher) };
    } catch (error) {
      await Promise.all(written.map(({ path }) => this.spec.files.remove(path).catch(() => undefined)));
      if (isUniqueViolation(error)) return { kind: 'slug-taken' };
      throw error;
    }
  }

  /** Les propositions d'un auteur, les plus récentes d'abord — avec le mot du modérateur. */
  async submissions(userId: string): Promise<readonly StickerPackDetail[]> {
    const rows = await this.prisma.stickerPack.findMany({ where: { submitterId: userId }, include: STICKER_PACK_INCLUDE, orderBy: { createdAt: 'desc' } });
    return withPublishers(this.publishers, rows, (row) => stickerPackDetail(row, false, { userId, canModerate: false }));
  }

  /** La file de modération, la plus ancienne proposition d'abord. */
  async pending(moderatorId: string): Promise<readonly StickerPackDetail[]> {
    const rows = await this.prisma.stickerPack.findMany({ where: { status: 'pending' }, include: STICKER_PACK_INCLUDE, orderBy: { createdAt: 'asc' } });
    return withPublishers(this.publishers, rows, (row) => stickerPackDetail(row, false, { userId: moderatorId, canModerate: true }));
  }

  /** Publie ou refuse un pack EN ATTENTE — `null` s'il n'y en a pas sous ce slug. */
  async review(moderatorId: string, slug: string, decision: ReviewDecision, note: string | null): Promise<StickerPackDetail | null> {
    const row = await this.prisma.stickerPack.findUnique({ where: { slug }, include: STICKER_PACK_INCLUDE });
    if (row === null || row.status !== 'pending') return null;
    const updated = await this.prisma.stickerPack.update({
      where: { id: row.id },
      data: {
        status: decision === 'approve' ? 'approved' : 'rejected',
        reviewNote: note?.trim().slice(0, STICKER_PACK_LIMITS.maxReviewNoteLength) || null,
        reviewerId: moderatorId,
        reviewedAt: this.now(),
      },
      include: STICKER_PACK_INCLUDE,
    });
    return stickerPackDetail(updated, false, { userId: moderatorId, canModerate: true });
  }

  private async normalizeAll(
    items: readonly StickerPackItemManifest[],
    assets: ReadonlyMap<string, Buffer>,
  ): Promise<{ readonly byKey: ReadonlyMap<string, KeptSticker> } | RefusedSticker> {
    const byKey = new Map<string, KeptSticker>();
    let storedBytes = 0;
    for (const item of items) {
      const kept = await this.normalizeOne(item, assets);
      if ('kind' in kept) return kept;
      storedBytes += kept.image.bytes.length;
      if (storedBytes > this.spec.maxStoredBytes) return { kind: 'too-large' };
      byKey.set(item.key, kept);
    }
    return { byKey };
  }

  /**
   * Lit, une image après l'autre, ce que les normaliser ferait décoder, et s'arrête à la première qui fait
   * dépasser le budget : une proposition n'occupe jamais plus d'un fil du décodeur, et ne fait lire aucun
   * en-tête au-delà de ce qu'elle peut coûter. Une image que deux stickers nomment compte deux fois.
   */
  private async withinDecodingBudget(items: readonly StickerPackItemManifest[], assets: ReadonlyMap<string, Buffer>): Promise<boolean> {
    const budget = this.spec.maxDecoding;
    let pixels = 0;
    let frames = 0;
    for (const item of items) {
      const bytes = assets.get(item.asset);
      if (bytes === undefined) continue;
      const work = await this.spec.measureAsset(bytes);
      pixels += work.pixels;
      frames += work.frames;
      if (pixels > budget.pixels || frames > budget.frames) return false;
    }
    return true;
  }

  private async normalizeOne(item: StickerPackItemManifest, assets: ReadonlyMap<string, Buffer>): Promise<KeptSticker | RefusedSticker> {
    const refused = (reason: StickerAssetRefusal): RefusedSticker => ({ kind: 'asset-refused', key: item.key, reason });
    const bytes = assets.get(item.asset);
    if (bytes === undefined) return refused('missing');
    const outcome = await this.spec.normalizeAsset(bytes);
    if ('reason' in outcome) return refused(outcome.reason);
    if (item.film === undefined) return kindMatches(item.kind, outcome.image.animated) ? { image: outcome.image, film: null } : refused('kind-mismatch');
    const source = assets.get(item.film);
    if (source === undefined) return refused('missing');
    const film = await this.spec.normalizeFilm(source, item.key);
    return 'refusals' in film ? { kind: 'film-refused', key: item.key, refusals: film.refusals } : { image: outcome.image, film: film.film };
  }

  /** Écrit chaque fichier, et n'échoue qu'une fois TOUTES les écritures finies : ce qui est retiré ensuite l'est pour de bon. */
  private async writeAll(files: readonly { readonly path: string; readonly bytes: Buffer }[]): Promise<void> {
    const settled = await Promise.allSettled(files.map(({ path, bytes }) => this.spec.files.write(path, bytes)));
    const failed = settled.find((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
    if (failed !== undefined) throw failed.reason;
  }

  private async discard(row: StickerPackRow): Promise<void> {
    await this.prisma.stickerPack.delete({ where: { id: row.id } });
    const paths = row.items.flatMap((item) => [item.filePath, ...(typeof item.filmPath === 'string' ? [item.filmPath] : [])]);
    await Promise.all(paths.map((path) => this.spec.files.remove(path).catch(() => undefined)));
  }
}
