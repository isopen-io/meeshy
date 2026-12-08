/**
 * « Mes stickers » — la bibliothèque SERVEUR des stickers d'un utilisateur (#7938).
 *
 * Avant ce lot, un sticker créé depuis une image n'existait que sur l'appareil
 * qui l'avait créé (iOS : `StickerLibraryStore`, un index JSON local) et le web
 * n'en créait aucun. La bibliothèque vit désormais ici, une ligne `UserSticker`
 * par sticker, un fichier par ligne sous `stickers/<userId>/` :
 *
 * - **créer** — depuis un fichier, un collage, un détourage ou un sticker
 *   reçu. Les octets passent par `normalizeStickerImage`, seule porte d'entrée ;
 *   re-créer la MÊME image (même empreinte SHA-256 des octets source) remonte
 *   le sticker existant en tête au lieu d'en ajouter un double ;
 * - **lister** — du plus récemment utilisé au plus ancien ;
 * - **utiliser** — remonter un sticker en tête quand il part dans un message ;
 * - **retirer** — la ligne ET le fichier.
 *
 * Tout est borné au PROPRIÉTAIRE : un identifiant d'autrui rend le même « absent »
 * qu'un identifiant inexistant — on ne confirme pas l'existence d'un sticker
 * qu'on n'a pas le droit de nommer.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  STICKER_LIMITS,
  type StickerDefinition,
  type StickerMimeType,
  type StickerOrigin,
} from '@meeshy/shared/types/sticker-definition';
import type { StickerLibraryUpdatedEventData } from '@meeshy/shared/types/socketio-events';
import { parseStickerSemantics, type StickerSemantics } from '@meeshy/shared/types/sticker-copy';
import { normalizeStickerImage, type StickerImageOutcome, type StickerImageRefusal } from './stickerImage';
import { EngagementService } from '../engagement/EngagementService';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'StickerLibrary' });

type StickerEngagement = Pick<EngagementService, 'recordActivity'>;

/**
 * Pose l'événement `sticker:library-updated` sur la room personnelle du
 * compte. Le TRANSPORT est injecté — le service reste sans Fastify et sans
 * Socket.IO — mais l'OBLIGATION vit ici, chez l'écrivain unique de
 * `UserSticker` : un cinquième chemin d'écriture ne peut plus honorer la
 * persistance sans la diffusion.
 *
 * Elle est APPELÉE pour chaque écriture qui a réellement eu lieu, et jamais
 * pour un identifiant inconnu ou le sticker d'autrui — un « rien n'a changé »
 * diffusé enverrait les autres appareils réconcilier un non-événement.
 *
 * @see services/stickers/stickerLibraryAnnounce.ts — le transport de production.
 */
export type StickerLibraryAnnounce = (event: StickerLibraryUpdatedEventData) => void;

export interface StickerFileStore {
  write(relativePath: string, bytes: Buffer): Promise<void>;
  remove(relativePath: string): Promise<void>;
}

type StickerRow = {
  readonly id: string;
  readonly name: string | null;
  readonly origin: string;
  readonly mimeType: string;
  readonly filePath: string;
  readonly width: number;
  readonly height: number;
  readonly sizeBytes: number;
  readonly animated: boolean;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
  readonly semantics?: unknown;
};

export type CreateStickerInput = {
  readonly bytes: Buffer;
  readonly origin: StickerOrigin;
  readonly name?: string | null;
  /** Ce que le sticker veut dire, quand il est copié depuis un sticker reçu (#22809) ; relu champ par champ. */
  readonly semantics?: unknown;
};

export type CreateStickerOutcome =
  | { readonly kind: 'created'; readonly sticker: StickerDefinition }
  | { readonly kind: 'existing'; readonly sticker: StickerDefinition }
  | { readonly kind: 'refused'; readonly reason: StickerImageRefusal }
  | { readonly kind: 'library-full' };

export type StickerLibraryDeps = {
  readonly prisma: PrismaClient;
  readonly files: StickerFileStore;
  readonly normalize?: (bytes: Buffer) => Promise<StickerImageOutcome>;
  readonly now?: () => Date;
  readonly newFileId?: () => string;
  /** Un double en test ; absent ⇒ le moteur de `prisma`, créé au premier crédit. */
  readonly engagement?: StickerEngagement;
  /** Absent ⇒ les écritures se font sans rien diffuser (doubles de test, scripts). */
  readonly announce?: StickerLibraryAnnounce;
};

const EXTENSION: Readonly<Record<StickerMimeType, string>> = {
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const UNIQUE_VIOLATION = 'P2002';

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === UNIQUE_VIOLATION;
}

function cleanName(name: string | null | undefined): string | null {
  const trimmed = name?.trim() ?? '';
  return trimmed.length === 0 ? null : trimmed.slice(0, STICKER_LIMITS.maxNameLength);
}

export function toStickerDefinition(row: StickerRow): StickerDefinition {
  return {
    id: row.id,
    name: row.name,
    origin: row.origin as StickerOrigin,
    mimeType: row.mimeType as StickerMimeType,
    fileUrl: row.filePath,
    width: row.width,
    height: row.height,
    sizeBytes: row.sizeBytes,
    animated: row.animated,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt.toISOString(),
    ...semanticsOf(row.semantics),
  };
}

/** La base ne rend que ce que `parseStickerSemantics` reconnaît : une ligne abîmée sert le sticker sans sa sémantique. */
function semanticsOf(raw: unknown): { readonly semantics?: StickerSemantics } {
  const semantics = raw === undefined || raw === null ? null : parseStickerSemantics(raw);
  return semantics === null ? {} : { semantics };
}

export class StickerLibrary {
  private readonly prisma: PrismaClient;
  private readonly files: StickerFileStore;
  private readonly normalize: (bytes: Buffer) => Promise<StickerImageOutcome>;
  private readonly now: () => Date;
  private readonly newFileId: () => string;
  private engagement?: StickerEngagement;
  private readonly announce?: StickerLibraryAnnounce;

  constructor(deps: StickerLibraryDeps) {
    this.prisma = deps.prisma;
    this.files = deps.files;
    this.normalize = deps.normalize ?? normalizeStickerImage;
    this.now = deps.now ?? (() => new Date());
    this.newFileId = deps.newFileId ?? randomUUID;
    this.engagement = deps.engagement;
    this.announce = deps.announce;
  }

  async list(userId: string): Promise<readonly StickerDefinition[]> {
    const rows = await this.prisma.userSticker.findMany({
      where: { userId },
      orderBy: { lastUsedAt: 'desc' },
      take: STICKER_LIMITS.maxCount,
    });
    return rows.map(toStickerDefinition);
  }

  async create(userId: string, input: CreateStickerInput): Promise<CreateStickerOutcome> {
    const contentHash = createHash('sha256').update(input.bytes).digest('hex');
    const semantics = input.semantics === undefined ? null : parseStickerSemantics(input.semantics);
    const known = await this.touchByHash(userId, contentHash, semantics);
    if (known) return { kind: 'existing', sticker: known };

    const count = await this.prisma.userSticker.count({ where: { userId } });
    if (count >= STICKER_LIMITS.maxCount) return { kind: 'library-full' };

    const outcome = await this.normalize(input.bytes);
    if ('reason' in outcome) return { kind: 'refused', reason: outcome.reason };

    const { image } = outcome as Extract<StickerImageOutcome, { ok: true }>;
    const filePath = `stickers/${userId}/${this.newFileId()}.${EXTENSION[image.mimeType]}`;
    await this.files.write(filePath, image.bytes);

    const at = this.now();
    try {
      const row = await this.prisma.userSticker.create({
        data: {
          userId,
          name: cleanName(input.name),
          origin: input.origin,
          mimeType: image.mimeType,
          filePath,
          width: image.width,
          height: image.height,
          sizeBytes: image.bytes.length,
          animated: image.animated,
          contentHash,
          createdAt: at,
          lastUsedAt: at,
          ...(semantics === null ? {} : { semantics }),
        },
      });
      if (input.origin !== 'received') this.creditCreation(userId);
      const sticker = toStickerDefinition(row);
      this.tell({ userId, change: 'added', sticker, at: sticker.createdAt });
      return { kind: 'created', sticker };
    } catch (error) {
      await this.files.remove(filePath).catch(() => undefined);
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.touchByHash(userId, contentHash, semantics);
      if (!raced) throw error;
      return { kind: 'existing', sticker: raced };
    }
  }

  async markUsed(userId: string, stickerId: string): Promise<StickerDefinition | null> {
    const owned = await this.prisma.userSticker.findFirst({ where: { id: stickerId, userId }, select: { id: true } });
    if (!owned) return null;
    const row = await this.prisma.userSticker.update({ where: { id: owned.id }, data: { lastUsedAt: this.now() } });
    const sticker = toStickerDefinition(row);
    this.tell({ userId, change: 'promoted', sticker, at: sticker.lastUsedAt });
    return sticker;
  }

  async remove(userId: string, stickerId: string): Promise<boolean> {
    const owned = await this.prisma.userSticker.findFirst({
      where: { id: stickerId, userId },
      select: { id: true, filePath: true },
    });
    if (!owned) return false;
    await this.prisma.userSticker.delete({ where: { id: owned.id } });
    await this.files.remove(owned.filePath).catch(() => undefined);
    this.tell({ userId, change: 'removed', stickerId: owned.id, at: this.now().toISOString() });
    return true;
  }

  /**
   * `tool.sticker_created` (#8959) — un sticker NEUF que l'utilisateur a fait
   * (fichier, collage, détourage). Un sticker reçu et gardé n'est pas une
   * création, et une image déjà connue remonte l'existant sans rien créditer.
   */
  private creditCreation(userId: string): void {
    try {
      this.engagement ??= new EngagementService(this.prisma);
      this.engagement
        .recordActivity(userId, 'tool.sticker_created')
        .catch((error: unknown) => logger.warn('engagement tool.sticker_created non crédité', { error }));
    } catch (error) {
      logger.warn('engagement tool.sticker_created non crédité', { error });
    }
  }

  /**
   * Recopier une image déjà rangée la remonte en tête ; si elle arrive avec une
   * sémantique et que le sticker n'en avait pas, elle la lui apporte. Une
   * sémantique déjà gardée n'est jamais écrasée : le premier sens reste.
   */
  private async touchByHash(userId: string, contentHash: string, semantics: StickerSemantics | null): Promise<StickerDefinition | null> {
    const existing = await this.prisma.userSticker.findFirst({ where: { userId, contentHash }, select: { id: true, semantics: true } });
    if (!existing) return null;
    const enrich = semantics !== null && semanticsOf(existing.semantics).semantics === undefined;
    const row = await this.prisma.userSticker.update({
      where: { id: existing.id },
      data: { lastUsedAt: this.now(), ...(enrich ? { semantics } : {}) },
    });
    const sticker = toStickerDefinition(row);
    this.tell({ userId, change: 'promoted', sticker, at: sticker.lastUsedAt });
    return sticker;
  }

  /**
   * La diffusion est un canal LATÉRAL : une écriture qui a eu lieu ne se
   * rapporte jamais comme un échec — l'utilisateur rejouerait un geste qui a
   * déjà pris effet. Le `try` est ici, au SITE D'APPEL, et non délégué à la
   * bonne volonté du transport : qu'un collaborateur avale ses erreurs est
   * une propriété du collaborateur, pas une garantie du site d'appel.
   */
  private tell(event: StickerLibraryUpdatedEventData): void {
    try {
      this.announce?.(event);
    } catch (error) {
      logger.warn('sticker:library-updated non diffusé', { error, change: event.change });
    }
  }
}
