/**
 * LES PACKS DE STICKERS (#9141) — la FAÇADE du moteur des packs sur le
 * domaine `sticker` (#10148, LP0). Ses points d'entrée et ses types exportés
 * ne changent pas : `new StickerPacks(deps)` et `stickerPacksRoutes(fastify,
 * { packs })` restent la façon d'injecter le service.
 *
 * - boutique, packs installés, détail, installation : `services/packs/PackCatalog.ts`,
 *   paramétré par `stickerPackSpec` (Mee, Meo et Mee & Meo installés par
 *   défaut, packs publiés par des tiers) ;
 * - propositions et modération : `services/packs/PackSubmissions.ts` — approuver
 *   y publie la version suivante du slug, un manifeste immuable (#23143).
 *
 * Un pack non publié n'existe que pour son auteur et les modérateurs : pour
 * tout autre, il rend le même « absent » qu'un slug inconnu.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { validateStickerPackManifest, type StickerPackDetail, type StickerPackSubmissionRules, type StickerPackSummary } from '@meeshy/shared/types/sticker-pack';
import { PackCatalog, type PackInstallationBroadcast, type PackViewer } from '../packs/PackCatalog';
import {
  PackSubmissions,
  type ReviewDecision,
  type ReviewStickerPackOutcome,
  type StickerPackPublicationDeps,
  type SubmitStickerPackOutcome,
} from '../packs/PackSubmissions';
import { stickerPackSpec } from '../packs/stickerPackSpec';
import { defaultPackPublishers, type PackPublishers } from '../packs/PackPublishers';
import { normalizeStickerImage, stickerDecodingWork, type StickerDecodingWork, type StickerImageOutcome } from './stickerImage';
import { STICKER_PACK_SUBMISSION_BUDGET } from './stickerPackBudget';
import { CREATOR_PACK_FILMS_MAX_JSON_BYTES } from '@meeshy/shared/utils/sticker-film-format';
import { normalizeStickerFilm, type StickerFilmOutcome } from './stickerFilm';
import { stickerPackCombinationsEnabled } from './stickerCombinationsFlag';
import { stickerPackFilmsEnabled } from './stickerFilmsFlag';
import type { StickerFileStore } from './StickerLibrary';
import type { PackIndex } from '../packs/PackIndex';

export type {
  StickerAssetRefusal,
  SubmitStickerPackOutcome,
  ReviewDecision,
  ReviewStickerPackOutcome,
  StickerPackPublicationDeps,
  StickerPackPublicationRefusal,
} from '../packs/PackSubmissions';

export type StickerPackViewer = PackViewer;

export type StickerPacksDeps = {
  readonly prisma: PrismaClient;
  readonly files: StickerFileStore;
  readonly normalize?: (bytes: Buffer) => Promise<StickerImageOutcome>;
  /** Ce que `normalize` ferait décoder pour ces octets, lu sans rien décoder ; par défaut, celui de la porte de la passerelle. */
  readonly measure?: (bytes: Buffer) => Promise<StickerDecodingWork>;
  /** La porte du film d'un sticker (#22860) ; par défaut, la loi du format ouvert et l'empaqueteur de la passerelle. */
  readonly normalizeFilm?: (source: Buffer, id: string) => Promise<StickerFilmOutcome>;
  /** Le dépôt de films est-il ouvert ? Par défaut, le drapeau de l'environnement, fermé tant que la relecture ne joue pas le film (#22935). */
  readonly acceptsFilms?: () => boolean;
  /** Le dépôt de combinaisons est-il ouvert (#22861) ? Par défaut, le drapeau de l'environnement. */
  readonly acceptsCombinations?: () => boolean;
  /** Le poids de tous les films d'une proposition ; par défaut, celui du format ouvert. */
  readonly maxFilmsBytes?: number;
  readonly now?: () => Date;
  readonly newFileId?: () => string;
  /** `pack:installation-updated` vers les autres appareils du compte ; absent ⇒ rien n'est diffusé. */
  readonly broadcast?: PackInstallationBroadcast;
  /** Les éditeurs (#16274) : qui peut publier, et l'éditeur servi avec chaque pack. */
  readonly publishers?: PackPublishers;
  /** Approuver publie la version suivante du slug (#23143) ; absent, approuver ne fait que changer l'état. */
  readonly publication?: StickerPackPublicationDeps;
  /** L'index des packs officiels versionnés, qui s'installent par leur slug (#23246) ; absent, aucun n'est connu. */
  readonly official?: () => PackIndex;
};

export class StickerPacks {
  /** Le moteur sur le domaine `sticker` — ce que la fabrique de routes sert. */
  readonly catalog: PackCatalog<StickerPackSummary, StickerPackDetail>;
  private readonly proposals: PackSubmissions;

  constructor(deps: StickerPacksDeps) {
    const publishers = deps.publishers ?? defaultPackPublishers(deps.prisma);
    this.catalog = new PackCatalog({ prisma: deps.prisma, spec: stickerPackSpec(deps.prisma, publishers, deps.official), now: deps.now, broadcast: deps.broadcast });
    this.proposals = new PackSubmissions({
      prisma: deps.prisma,
      publishers,
      publication: deps.publication,
      spec: {
        validateManifest: validateStickerPackManifest,
        normalizeAsset: deps.normalize ?? normalizeStickerImage,
        normalizeFilm: deps.normalizeFilm ?? normalizeStickerFilm,
        acceptsFilms: deps.acceptsFilms ?? stickerPackFilmsEnabled,
        acceptsCombinations: deps.acceptsCombinations ?? stickerPackCombinationsEnabled,
        maxFilmsBytes: deps.maxFilmsBytes ?? CREATOR_PACK_FILMS_MAX_JSON_BYTES,
        measureAsset: deps.measure ?? stickerDecodingWork,
        maxDecoding: { pixels: STICKER_PACK_SUBMISSION_BUDGET.decodedPixels, frames: STICKER_PACK_SUBMISSION_BUDGET.decodedFrames },
        maxStoredBytes: STICKER_PACK_SUBMISSION_BUDGET.storedBytes,
        files: deps.files,
      },
      now: deps.now,
      newFileId: deps.newFileId,
    });
  }

  /** La boutique : les packs intégrés, puis les packs publiés, du plus installé au moins installé. */
  catalogue(userId: string): Promise<readonly StickerPackSummary[]> {
    return this.catalog.catalogue(userId);
  }

  /** Les packs installés, avec leurs stickers : ce que la feuille de stickers montre, un onglet par pack. */
  installed(userId: string): Promise<readonly StickerPackDetail[]> {
    return this.catalog.installed(userId);
  }

  /** Un pack et ses stickers — publié pour tous ; en attente ou refusé pour son auteur et les modérateurs seulement. */
  detail(slug: string, viewer: StickerPackViewer): Promise<StickerPackDetail | null> {
    return this.catalog.detail(slug, viewer);
  }

  /** Installe ou retire — `null` pour un pack que l'utilisateur ne peut pas installer (inconnu, non publié). */
  async setInstalled(userId: string, slug: string, installed: boolean): Promise<StickerPackSummary | null> {
    const outcome = await this.catalog.setInstalled(userId, slug, installed);
    return outcome.kind === 'done' ? outcome.pack : null;
  }

  submit(userId: string, input: unknown, assets: ReadonlyMap<string, Buffer>): Promise<SubmitStickerPackOutcome> {
    return this.proposals.submit(userId, input, assets);
  }

  /** Ce que le dépôt admet à cet instant : films, combinaisons (#22860). */
  submissionRules(): StickerPackSubmissionRules {
    return this.proposals.rules();
  }

  /** Les propositions d'un auteur, les plus récentes d'abord — avec le mot du modérateur. */
  submissions(userId: string): Promise<readonly StickerPackDetail[]> {
    return this.proposals.submissions(userId);
  }

  /** La file de modération, la plus ancienne proposition d'abord. */
  pending(moderatorId: string): Promise<readonly StickerPackDetail[]> {
    return this.proposals.pending(moderatorId);
  }

  /** Publie ou refuse un pack EN ATTENTE ; approuver publie d'abord sa version suivante, ou dit pourquoi elle ne peut pas l'être. */
  review(moderatorId: string, slug: string, decision: ReviewDecision, note: string | null): Promise<ReviewStickerPackOutcome> {
    return this.proposals.review(moderatorId, slug, decision, note);
  }
}
