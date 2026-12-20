/**
 * « Mes stickers » — la bibliothèque SERVEUR des stickers d'un utilisateur (#7938), par RÉFÉRENCE (#23143,
 * décision #23141 § 5).
 *
 * Avant #7938, un sticker créé depuis une image n'existait que sur l'appareil qui l'avait créé. La
 * bibliothèque vit ici, une ligne `UserSticker` par sticker, un fichier par ligne sous `stickers/<userId>/` :
 *
 * - **ranger une source** (`add`) — un Genmoji, un sticker du clavier, une image d'une autre app. Le client
 *   nomme la source AVANT toute conversion (`sourceKey`) ; une source déjà rangée rend le sticker existant
 *   sans repasser par le portail, une source neuve passe par le portail des actifs (`admitStickerAsset`) et
 *   sort en WebP de 512 sans métadonnée. Le même Genmoji envoyé cent fois, depuis n'importe quel appareil
 *   du compte, ne se téléverse qu'une fois ;
 * - **retrouver une source** (`resolve`) — « cette source, l'ai-je déjà ? », sans un octet ;
 * - **créer depuis une image** (`create`) — l'ancienne route `/me/stickers`, qui garde sa porte
 *   (`normalizeStickerImage`) et retrouve une image par l'empreinte de ses octets ;
 * - **lister**, **remonter** (`markUsed`) et **retirer** (`remove`, `removeByPublicId`).
 *
 * Chaque sticker porte un identifiant OPAQUE (`publicId`), 128 bits tirés au hasard : c'est lui qu'un
 * message cite, et ni le compte ni la source n'en dérivent. Une ligne neuve le reçoit à sa création. Une
 * ligne d'avant #23143 le reçoit quand un client la demande par référence (`resolve`, `add`), ou par le
 * rattrapage (`backfillUserStickerPublicIds`) ; les chemins de l'ancienne route ne l'écrivent jamais.
 *
 * Retirer est une suppression LOGIQUE : la ligne quitte la bibliothèque (`deletedAt`), n'est plus listée ni
 * résolue, mais un sticker qu'un message a cité reste gardé, fichier compris, pour ce que ce message a déjà
 * montré. Un sticker qu'aucun message n'a cité part tout entier, comme avant #23143 : rien ne le lit plus,
 * et un compte ne peut pas remplir le disque en retirant puis en rajoutant. Un sticker retiré par la
 * modération n'est jamais effacé ainsi, et sa source ne le ressuscite pas.
 *
 * Tout est borné au PROPRIÉTAIRE : un identifiant ou une source d'autrui rend le même « absent » qu'un
 * identifiant inexistant. Aucune source ne se compare d'un compte à l'autre.
 *
 * QUATRE écritures ne passent pas par les méthodes de Prisma : poser un identifiant qui manque, adopter une
 * source qui manque, marquer cité, effacer ce que personne ne lit. Le `updateMany` et le `deleteMany` du
 * connecteur Mongo lisent d'abord les identifiants qui répondent au filtre, puis écrivent par identifiant :
 * le filtre n'est plus jugé au moment de l'écriture, et le compte rendu est celui de la lecture. Un
 * identifiant opaque déjà servi pourrait être réécrit, une citation posée entre les deux perdue. Ces
 * quatre-là sont une seule commande Mongo, dont le filtre est jugé par la base au moment même où elle écrit
 * (`STICKER_COLLECTION`).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  STICKER_LIMITS,
  isStickerPublicId,
  stickerSourceKeyDigest,
  type StickerDefinition,
  type StickerMimeType,
  type StickerOrigin,
} from '@meeshy/shared/types/sticker-definition';
import { STICKER_REF_LIMITS, isFilledStickerText } from '@meeshy/shared/types/sticker-ref';
import type { StickerLibraryUpdatedEventData } from '@meeshy/shared/types/socketio-events';
import { parseStickerSemantics, type StickerSemantics } from '@meeshy/shared/types/sticker-copy';
import { judgeStickerWebp } from '@meeshy/shared/utils/sticker-webp-format';
import { normalizeStickerImage, type NormalizedStickerImage, type StickerImageOutcome, type StickerImageRefusal } from './stickerImage';
import { admitStickerAsset, type StickerAssetGate, type StickerAssetRefusalReason } from './stickerAssetGate';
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
  readonly publicId?: string | null;
  readonly sourceKey?: string | null;
  readonly sha256?: string | null;
  readonly description?: string | null;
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
  readonly deletedAt?: Date | null;
  readonly moderationHiddenAt?: Date | null;
};

type StickerExtras = {
  readonly semantics: StickerSemantics | null;
  readonly description: string | null;
};

const NO_EXTRAS: StickerExtras = { semantics: null, description: null };

export type CreateStickerInput = {
  readonly bytes: Buffer;
  readonly origin: StickerOrigin;
  readonly name?: string | null;
  /** Ce que le sticker veut dire, quand il est copié depuis un sticker reçu (#22809) ; relu champ par champ. */
  readonly semantics?: unknown;
};

export type AddStickerInput = CreateStickerInput & {
  /** L'identité de la source, calculée par le client avant toute conversion (`readStickerSourceKey`). */
  readonly sourceKey: string;
  /** La description d'un Genmoji ; gardée si elle suit la loi d'un repli, ignorée sinon. */
  readonly description?: string | null;
};

/** Un sticker de la bibliothèque. `restored` : il en avait été retiré, et sa source l'y rend. */
export type KeptSticker = {
  readonly kind: 'created' | 'existing' | 'restored';
  readonly sticker: StickerDefinition;
};

/** Le même, sous son identifiant OPAQUE : ce que rend la route par référence. */
export type AddedSticker = KeptSticker & { readonly id: string };

type Unavailable = { readonly kind: 'library-full' } | { readonly kind: 'withdrawn' };

export type CreateStickerOutcome = KeptSticker | Unavailable | { readonly kind: 'refused'; readonly reason: StickerImageRefusal };

export type AddStickerRefusal = 'too-large' | 'not-an-image' | 'not-convertible';

export type AddStickerOutcome = AddedSticker | Unavailable | { readonly kind: 'refused'; readonly reason: AddStickerRefusal };

export type StickerLibraryDeps = {
  readonly prisma: PrismaClient;
  readonly files: StickerFileStore;
  readonly normalize?: (bytes: Buffer) => Promise<StickerImageOutcome>;
  /** Le portail des actifs, porte de `add` ; `admitStickerAsset` par défaut. */
  readonly gate?: StickerAssetGate;
  readonly now?: () => Date;
  readonly newFileId?: () => string;
  /** Un tirage d'identifiant opaque ; `newStickerPublicId` par défaut. */
  readonly newPublicId?: () => string;
  /** Un double en test ; absent ⇒ le moteur de `prisma`, créé au premier crédit. */
  readonly engagement?: StickerEngagement;
  /** Absent ⇒ les écritures se font sans rien diffuser (doubles de test, scripts). */
  readonly announce?: StickerLibraryAnnounce;
};

type StoredImage = {
  readonly bytes: Buffer;
  readonly mimeType: StickerMimeType;
  readonly width: number;
  readonly height: number;
  readonly animated: boolean;
};

/**
 * Ce qui retrouve une source dans la bibliothèque du compte : la clé que le client a calculée, puis
 * l'empreinte des octets reçus. Une clé présente est aussi une demande PAR RÉFÉRENCE : la ligne trouvée y
 * reçoit ses identités (`identified`).
 */
type SourceIdentity = { readonly sourceKey?: string; readonly contentHash: string | null };

type NewSticker = {
  readonly sourceKey?: string;
  readonly contentHash: string;
  readonly extras: StickerExtras;
  readonly origin: StickerOrigin;
  readonly name?: string | null;
  readonly image: StoredImage;
};

const EXTENSION: Readonly<Record<StickerMimeType, string>> = {
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** Ce que le portail refuse parce que ce n'est pas une image qu'il sait lire ; le reste, il n'a pas su le ramener au format. */
const NOT_AN_IMAGE: ReadonlySet<StickerAssetRefusalReason> = new Set(['unknown-format', 'unexpected-format', 'not-an-image', 'unsupported']);

const UNIQUE_VIOLATION = 'P2002';

/** Dans la bibliothèque : jamais retiré par son propriétaire, ou rendu depuis. */
const LIVE: Prisma.UserStickerWhereInput = { OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] };
/** Retiré par son propriétaire. Une négation exige la clé présente sous Mongo : l'absence n'y entre pas. */
const DELETED: Prisma.UserStickerWhereInput = { deletedAt: { not: null } };
/** Servi : jamais retiré par la modération, ou rétabli depuis. */
const SERVED: Prisma.UserStickerWhereInput = { OR: [{ moderationHiddenAt: null }, { moderationHiddenAt: { isSet: false } }] };
const WITHOUT_PUBLIC_ID: Prisma.UserStickerWhereInput = { OR: [{ publicId: null }, { publicId: { isSet: false } }] };

const inLibrary = (where: Prisma.UserStickerWhereInput): Prisma.UserStickerWhereInput => ({ AND: [where, LIVE, SERVED] });

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === UNIQUE_VIOLATION;

const sha256Hex = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** Un identifiant opaque : 128 bits tirés au hasard, en hexadécimal minuscule — ni le compte, ni la source n'en dérivent. */
export const newStickerPublicId = (): string => randomBytes(16).toString('hex');

// ── Les trois écritures jugées par la base ────────────────────────────────

/** La collection de `UserSticker`, sans `@@map` : le nom du modèle. */
export const STICKER_COLLECTION = 'UserSticker';

const DUPLICATE_KEY = 11000;

type RawWrite = { readonly matched: number; readonly duplicate: boolean };

const isJsonObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function rawWrite(prisma: PrismaClient, command: Prisma.InputJsonObject): Promise<RawWrite> {
  const outcome = await prisma.$runCommandRaw(command);
  const errors = Array.isArray(outcome.writeErrors) ? outcome.writeErrors : [];
  const duplicate = errors.some((error) => isJsonObject(error) && error.code === DUPLICATE_KEY);
  if (errors.length > 0 && !duplicate) throw new Error(`Écriture de UserSticker refusée par la base : ${JSON.stringify(errors)}`);
  return { matched: typeof outcome.n === 'number' ? outcome.n : 0, duplicate };
}

/**
 * Pose `field` sur la ligne qui ne le porte pas encore. Dans un filtre Mongo, `null` retient l'absence comme
 * la valeur nulle. `written` : posé ; `taken` : la ligne le portait déjà, ou n'existe plus ; `duplicate` :
 * une autre ligne porte cette valeur, l'index unique l'a refusée.
 */
export async function setStickerFieldIfUnset(
  prisma: PrismaClient,
  rowId: string,
  field: 'publicId' | 'sourceKey',
  value: string,
): Promise<'written' | 'taken' | 'duplicate'> {
  const write = await rawWrite(prisma, {
    update: STICKER_COLLECTION,
    updates: [{ q: { _id: { $oid: rowId }, [field]: null }, u: { $set: { [field]: value } } }],
  });
  if (write.duplicate) return 'duplicate';
  return write.matched > 0 ? 'written' : 'taken';
}

/**
 * Marque CITÉE la ligne qu'un message, un commentaire ou une publication vient de nommer
 * (`UserStickerCitations.record`). Une commande brute, parce que `n` y compte ce que la base a ÉCRIT : le
 * `updateMany` de Prisma sous Mongo relit les identifiants puis écrit par `$in`, et compte ce qu'il a LU —
 * une ligne effacée entre les deux y passerait pour marquée. `eraseUnread` juge la marque dans la même
 * écriture que l'effacement : l'une voit toujours l'autre. `false` : la ligne n'existe plus, ou la
 * modération l'a retirée entre-temps.
 */
export async function markStickerCited(prisma: PrismaClient, rowId: string, at: Date): Promise<boolean> {
  const write = await rawWrite(prisma, {
    update: STICKER_COLLECTION,
    updates: [{ q: { _id: { $oid: rowId }, moderationHiddenAt: null }, u: { $set: { lastCitedAt: { $date: at.toISOString() } } } }],
  });
  return write.matched > 0;
}

/** Efface la ligne si elle est toujours retirée, jamais citée et jamais retirée par la modération. */
async function eraseUnread(prisma: PrismaClient, rowId: string): Promise<boolean> {
  const write = await rawWrite(prisma, {
    delete: STICKER_COLLECTION,
    deletes: [{ q: { _id: { $oid: rowId }, deletedAt: { $ne: null }, lastCitedAt: null, moderationHiddenAt: null }, limit: 1 }],
  });
  return write.matched > 0;
}

// ── La définition servie ─────────────────────────────────────────────────

function cleanName(name: string | null | undefined): string | null {
  const trimmed = name?.trim() ?? '';
  return trimmed.length === 0 ? null : trimmed.slice(0, STICKER_LIMITS.maxNameLength);
}

/** Une description n'est publiée que comme repli et texte du message : elle en suit la loi, sinon elle n'est pas gardée. */
function cleanDescription(description: string | null | undefined): string | null {
  const trimmed = description?.trim() ?? '';
  return isFilledStickerText(trimmed, STICKER_REF_LIMITS.maxAltLength) ? trimmed : null;
}

const isDeleted = (row: StickerRow): boolean => row.deletedAt !== null && row.deletedAt !== undefined;
const isWithdrawn = (row: StickerRow): boolean => row.moderationHiddenAt !== null && row.moderationHiddenAt !== undefined;

const presentString = (value: string | null | undefined): value is string => typeof value === 'string' && value.length > 0;

export function toStickerDefinition(row: StickerRow): StickerDefinition {
  return {
    id: row.id,
    ...(presentString(row.publicId) ? { publicId: row.publicId } : {}),
    ...(presentString(row.sourceKey) ? { sourceKey: row.sourceKey } : {}),
    ...(presentString(row.sha256) ? { sha256: row.sha256 } : {}),
    ...(presentString(row.description) ? { description: row.description } : {}),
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

/**
 * Ce qu'une source déjà rangée reçoit d'un nouvel envoi : un sens et une description qu'elle n'avait pas.
 * Ce qui est déjà gardé n'est jamais écrasé : le premier reste.
 */
function enrichmentOf(row: StickerRow, extras: StickerExtras): { readonly semantics?: StickerSemantics; readonly description?: string } {
  const semantics = extras.semantics !== null && semanticsOf(row.semantics).semantics === undefined ? { semantics: extras.semantics } : {};
  const description = extras.description !== null && !presentString(row.description) ? { description: extras.description } : {};
  return { ...semantics, ...description };
}

function extrasOf(input: { readonly semantics?: unknown; readonly description?: string | null }): StickerExtras {
  return {
    semantics: input.semantics === undefined ? null : parseStickerSemantics(input.semantics),
    description: cleanDescription(input.description),
  };
}

function addressed(kept: KeptSticker): AddedSticker {
  const id = kept.sticker.publicId;
  if (id === undefined) throw new Error(`Le sticker ${kept.sticker.id} n'a pas reçu d'identifiant opaque`);
  return { ...kept, id };
}

/** Ce que la traduction d'une identité héritée lit d'un sticker possédé. */
export type OwnedStickerIdentity = { readonly publicId: string; readonly description: string | null };

export class StickerLibrary {
  private readonly prisma: PrismaClient;
  private readonly files: StickerFileStore;
  private readonly normalize: (bytes: Buffer) => Promise<StickerImageOutcome>;
  private readonly gate: StickerAssetGate;
  private readonly now: () => Date;
  private readonly newFileId: () => string;
  private readonly newPublicId: () => string;
  private engagement?: StickerEngagement;
  private readonly announce?: StickerLibraryAnnounce;

  constructor(deps: StickerLibraryDeps) {
    this.prisma = deps.prisma;
    this.files = deps.files;
    this.normalize = deps.normalize ?? normalizeStickerImage;
    this.gate = deps.gate ?? admitStickerAsset;
    this.now = deps.now ?? (() => new Date());
    this.newFileId = deps.newFileId ?? randomUUID;
    this.newPublicId = deps.newPublicId ?? newStickerPublicId;
    this.engagement = deps.engagement;
    this.announce = deps.announce;
  }

  async list(userId: string): Promise<readonly StickerDefinition[]> {
    const rows = await this.prisma.userSticker.findMany({
      where: inLibrary({ userId }),
      orderBy: { lastUsedAt: 'desc' },
      take: STICKER_LIMITS.maxCount,
    });
    return rows.map(toStickerDefinition);
  }

  /**
   * L'identifiant opaque du sticker que cette source a rangé dans la bibliothèque du compte, ou `null`.
   * Une source `sha256:` retrouve aussi un sticker de l'ancienne route par l'empreinte des octets reçus.
   */
  async resolve(userId: string, sourceKey: string): Promise<string | null> {
    const row = await this.known(userId, { sourceKey, contentHash: stickerSourceKeyDigest(sourceKey) }, inLibrary);
    if (row === null) return null;
    if (presentString(row.publicId) && presentString(row.sourceKey)) return row.publicId;
    return (await this.identified(row, sourceKey))?.publicId ?? null;
  }

  /**
   * Les stickers de LIGNE `rowIds` que ce compte garde dans sa bibliothèque (vivants et servis, l'absence de
   * `deletedAt` ou de `moderationHiddenAt` comprise), avec leur identifiant opaque — attribué à la volée à une
   * ligne d'avant #23143 — et leur description. Une ligne d'un autre compte n'y figure pas. Sert la traduction
   * des identités héritées (`legacyStickerIdentity.ts`, #23142), en UNE lecture par lot.
   */
  async ownedByRowIds(userId: string, rowIds: readonly string[]): Promise<ReadonlyMap<string, OwnedStickerIdentity>> {
    if (rowIds.length === 0) return new Map();
    const select = { id: true, publicId: true, description: true } as const;
    const rows = await this.prisma.userSticker.findMany({ where: inLibrary({ userId, id: { in: [...new Set(rowIds)] } }), select });
    const identified = await Promise.all(
      rows.map(async (row) => {
        if (presentString(row.publicId)) return row;
        await this.assignPublicId(row.id);
        return this.prisma.userSticker.findFirst({ where: inLibrary({ id: row.id, userId }), select });
      }),
    );
    return new Map(
      identified.flatMap((row) =>
        row !== null && presentString(row.publicId) ? [[row.id, { publicId: row.publicId, description: row.description ?? null }] as const] : [],
      ),
    );
  }

  /** Range une source, UNE fois : connue, elle rend le sticker existant sans repasser par le portail. */
  async add(userId: string, input: AddStickerInput): Promise<AddStickerOutcome> {
    if (input.bytes.length > STICKER_LIMITS.maxSourceBytes) return { kind: 'refused', reason: 'too-large' };
    const contentHash = sha256Hex(input.bytes);
    const extras = extrasOf(input);
    const reused = await this.reuseKnown(userId, { sourceKey: input.sourceKey, contentHash }, extras);
    if (reused !== null) return 'sticker' in reused ? addressed(reused) : reused;
    if (await this.isFull(userId)) return { kind: 'library-full' };

    const webp = await this.asWebp(input.bytes);
    if ('refusal' in webp) return { kind: 'refused', reason: webp.refusal };
    const stored = await this.store(userId, {
      sourceKey: input.sourceKey,
      contentHash,
      extras,
      origin: input.origin,
      name: input.name,
      image: webp.image,
    });
    return 'sticker' in stored ? addressed(stored) : stored;
  }

  /** L'ancienne route : une image, retrouvée par l'empreinte de ses octets, normalisée par sa porte. */
  async create(userId: string, input: CreateStickerInput): Promise<CreateStickerOutcome> {
    const contentHash = sha256Hex(input.bytes);
    const extras = extrasOf(input);
    const reused = await this.reuseKnown(userId, { contentHash }, extras);
    if (reused !== null) return reused;
    if (await this.isFull(userId)) return { kind: 'library-full' };

    const outcome = await this.normalize(input.bytes);
    if (outcome.ok === false) return { kind: 'refused', reason: outcome.reason };
    const webp = await this.asWebp(outcome.image.bytes);
    if ('refusal' in webp) return { kind: 'refused', reason: 'not-an-image' };
    return this.store(userId, { contentHash, extras, origin: input.origin, name: input.name, image: webp.image });
  }

  /**
   * Deux formats, et deux seulement (#23141 § 3) : toute image entre en WebP, par le portail des actifs, quelle que
   * soit la route. L'ancienne route rangeait le PNG et le GIF tels quels — un troisième et un quatrième format.
   */
  private async asWebp(bytes: Buffer): Promise<{ readonly image: NormalizedStickerImage } | { readonly refusal: AddStickerRefusal }> {
    const admitted = await this.gate(bytes, { format: 'webp' });
    if (admitted.ok === false) {
      return { refusal: admitted.refusals.some((refusal) => NOT_AN_IMAGE.has(refusal.reason)) ? 'not-an-image' : 'not-convertible' };
    }
    const verdict = judgeStickerWebp(admitted.asset.bytes);
    if (verdict.ok === false) return { refusal: 'not-convertible' };
    const { width, height, animated } = verdict.image;
    return { image: { bytes: admitted.asset.bytes, mimeType: 'image/webp', width, height, animated } };
  }

  async markUsed(userId: string, stickerId: string): Promise<StickerDefinition | null> {
    const row = await this.prisma.userSticker.findFirst({ where: inLibrary({ id: stickerId, userId }) });
    if (!row) return null;
    return (await this.touch(userId, row, NO_EXTRAS))?.sticker ?? null;
  }

  /** Retire un sticker de la bibliothèque, désigné par l'identifiant de sa ligne (`/me/stickers`). */
  async remove(userId: string, stickerId: string): Promise<boolean> {
    return this.removeWhere(userId, { id: stickerId });
  }

  /** Retire un sticker de la bibliothèque, désigné par son identifiant opaque. */
  async removeByPublicId(userId: string, publicId: string): Promise<boolean> {
    return isStickerPublicId(publicId) ? this.removeWhere(userId, { publicId }) : false;
  }

  /**
   * La suppression LOGIQUE, puis l'effacement de ce que personne ne lit (`eraseUnread`) : une citation posée
   * entre-temps (`lastCitedAt`), ou la même source rendue à la bibliothèque, garde la ligne et son fichier.
   */
  private async removeWhere(userId: string, where: Prisma.UserStickerWhereInput): Promise<boolean> {
    const row = await this.prisma.userSticker.findFirst({ where: { AND: [where, { userId }, LIVE] }, select: { id: true, filePath: true } });
    if (!row) return false;
    const at = this.now();
    const retired = await this.prisma.userSticker.updateMany({ where: { AND: [{ id: row.id }, LIVE] }, data: { deletedAt: at } });
    if (retired.count === 0) return false;
    await this.eraseIfUnread(row);
    this.tell({ userId, change: 'removed', stickerId: row.id, at: at.toISOString() });
    return true;
  }

  /**
   * L'effacement SUIT le retrait, qui a déjà eu lieu : une panne ici laisse une ligne retirée et gardée,
   * jamais un échec rapporté — l'utilisateur rejouerait un geste qui a pris effet, et ses autres appareils
   * n'apprendraient pas le retrait.
   */
  private async eraseIfUnread(row: { readonly id: string; readonly filePath: string }): Promise<void> {
    try {
      if (await eraseUnread(this.prisma, row.id)) await this.files.remove(row.filePath).catch(() => undefined);
    } catch (error) {
      logger.warn('sticker retiré, gardé faute d’effacement', { error, stickerId: row.id });
    }
  }

  private async isFull(userId: string): Promise<boolean> {
    return (await this.prisma.userSticker.count({ where: inLibrary({ userId }) })) >= STICKER_LIMITS.maxCount;
  }

  /** La ligne que cette source a rangée : par sa clé d'abord, sinon par l'empreinte des octets reçus. */
  private async known(
    userId: string,
    identity: SourceIdentity,
    scope: (where: Prisma.UserStickerWhereInput) => Prisma.UserStickerWhereInput = (where) => where,
  ): Promise<StickerRow | null> {
    const bySource =
      identity.sourceKey === undefined ? null : await this.prisma.userSticker.findFirst({ where: scope({ userId, sourceKey: identity.sourceKey }) });
    if (bySource !== null || identity.contentHash === null) return bySource;
    return this.prisma.userSticker.findFirst({ where: scope({ userId, contentHash: identity.contentHash }) });
  }

  /**
   * La source déjà rangée : remontée, rendue à la bibliothèque si elle en avait été retirée, ou refusée si
   * la modération l'a retirée. `null` ⇒ aucune ligne ne la porte, ou elle vient de disparaître : à créer.
   */
  private async reuseKnown(userId: string, identity: SourceIdentity, extras: StickerExtras): Promise<KeptSticker | Unavailable | null> {
    const known = await this.known(userId, identity);
    if (known === null) return null;
    if (isWithdrawn(known)) return { kind: 'withdrawn' };
    if (!isDeleted(known)) return this.touch(userId, known, extras, identity.sourceKey);
    if (await this.isFull(userId)) return { kind: 'library-full' };
    return this.restore(userId, known, extras, identity.sourceKey);
  }

  private async touch(userId: string, row: StickerRow, extras: StickerExtras, sourceKey?: string): Promise<KeptSticker | null> {
    const touched = await this.prisma.userSticker.updateMany({
      where: { AND: [{ id: row.id }, LIVE] },
      data: { lastUsedAt: this.now(), ...enrichmentOf(row, extras) },
    });
    if (touched.count === 0) return null;
    const current = await this.identified(row, sourceKey);
    if (current === null) return null;
    const sticker = toStickerDefinition(current);
    this.tell({ userId, change: 'promoted', sticker, at: sticker.lastUsedAt });
    return { kind: 'existing', sticker };
  }

  private async restore(userId: string, row: StickerRow, extras: StickerExtras, sourceKey?: string): Promise<KeptSticker | null> {
    const restored = await this.prisma.userSticker.updateMany({
      where: { AND: [{ id: row.id }, DELETED] },
      data: { deletedAt: null, lastUsedAt: this.now(), ...enrichmentOf(row, extras) },
    });
    if (restored.count === 0) return null;
    const current = await this.identified(row, sourceKey);
    if (current === null) return null;
    const sticker = toStickerDefinition(current);
    this.tell({ userId, change: 'added', sticker, at: sticker.lastUsedAt });
    return { kind: 'restored', sticker };
  }

  /**
   * La ligne relue. Demandée PAR RÉFÉRENCE (une clé de source), elle y reçoit d'abord les identités qu'elle
   * ne portait pas : la clé (une ligne de l'ancienne route que le client nomme désormais — une clé qu'une
   * autre ligne porte reste où elle est) et son identifiant opaque. Une identité posée ne change plus : celle
   * que la ligne lue porte déjà ne coûte aucune écriture.
   */
  private async identified(row: StickerRow, sourceKey: string | undefined): Promise<StickerRow | null> {
    if (sourceKey !== undefined && !presentString(row.sourceKey)) await setStickerFieldIfUnset(this.prisma, row.id, 'sourceKey', sourceKey);
    if (sourceKey !== undefined && !presentString(row.publicId)) await this.assignPublicId(row.id);
    return this.prisma.userSticker.findUnique({ where: { id: row.id } });
  }

  /** Un identifiant tiré qui en heurte un autre (2⁻¹²⁸) est retiré au sort, trois fois au plus. */
  private async assignPublicId(rowId: string, attempts = 3): Promise<void> {
    const outcome = await setStickerFieldIfUnset(this.prisma, rowId, 'publicId', this.newPublicId());
    if (outcome === 'duplicate' && attempts > 1) await this.assignPublicId(rowId, attempts - 1);
  }

  private async store(userId: string, input: NewSticker): Promise<KeptSticker | Unavailable> {
    const { image, extras } = input;
    const filePath = `stickers/${userId}/${this.newFileId()}.${EXTENSION[image.mimeType]}`;
    await this.files.write(filePath, image.bytes);

    const at = this.now();
    try {
      const row = await this.prisma.userSticker.create({
        data: {
          userId,
          publicId: this.newPublicId(),
          ...(input.sourceKey === undefined ? {} : { sourceKey: input.sourceKey }),
          name: cleanName(input.name),
          origin: input.origin,
          mimeType: image.mimeType,
          filePath,
          width: image.width,
          height: image.height,
          sizeBytes: image.bytes.length,
          animated: image.animated,
          contentHash: input.contentHash,
          sha256: sha256Hex(image.bytes),
          createdAt: at,
          lastUsedAt: at,
          ...(extras.semantics === null ? {} : { semantics: extras.semantics }),
          ...(extras.description === null ? {} : { description: extras.description }),
        },
      });
      if (input.origin !== 'received') this.creditCreation(userId);
      const sticker = toStickerDefinition(row);
      this.tell({ userId, change: 'added', sticker, at: sticker.createdAt });
      return { kind: 'created', sticker };
    } catch (error) {
      await this.files.remove(filePath).catch(() => undefined);
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.reuseKnown(userId, { sourceKey: input.sourceKey, contentHash: input.contentHash }, extras);
      if (raced === null) throw error;
      return raced;
    }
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

export type PublicIdBackfillReport = {
  /** Les lignes sans identifiant opaque relevées. */
  readonly scanned: number;
  readonly assigned: number;
  /** Une autre écriture le lui avait posé entre la lecture et l'écriture : il est gardé. */
  readonly raced: number;
  /** L'identifiant tiré en heurtait un autre : la ligne reste sans, un nouveau passage la reprend. */
  readonly failed: number;
  /** Les lignes qui en portaient déjà un au départ. */
  readonly alreadySet: number;
};

export type PublicIdBackfillOptions = {
  readonly dryRun: boolean;
  readonly newPublicId?: () => string;
  readonly batchSize?: number;
};

type Assignment = 'assigned' | 'raced' | 'failed';

type Tally = { readonly scanned: number } & Readonly<Record<Assignment, number>>;

const ASSIGNMENT: Readonly<Record<'written' | 'taken' | 'duplicate', Assignment>> = {
  written: 'assigned',
  taken: 'raced',
  duplicate: 'failed',
};

/**
 * LE RATTRAPAGE DES IDENTIFIANTS OPAQUES (#23143) : chaque ligne d'avant la bibliothèque par référence
 * reçoit son `publicId`, une écriture conditionnelle par ligne (`setStickerFieldIfUnset`) — un identifiant
 * posé entre-temps, peut-être déjà servi à un client, n'est jamais réécrit. À blanc, il compte sans rien
 * écrire. Idempotent. La façade est `scripts/backfill-user-sticker-ids.ts`.
 */
export async function backfillUserStickerPublicIds(prisma: PrismaClient, options: PublicIdBackfillOptions): Promise<PublicIdBackfillReport> {
  const draw = options.newPublicId ?? newStickerPublicId;
  const batchSize = options.batchSize ?? 500;
  const alreadySet = await prisma.userSticker.count({ where: { publicId: { not: null } } });

  const assignAll = (ids: readonly string[]): Promise<readonly Assignment[]> =>
    ids.reduce<Promise<readonly Assignment[]>>(
      async (done, id) => [...(await done), ASSIGNMENT[await setStickerFieldIfUnset(prisma, id, 'publicId', draw())]],
      Promise.resolve([]),
    );

  const page = async (after: string | null, tally: Tally): Promise<Tally> => {
    const rows = await prisma.userSticker.findMany({
      where: { AND: [WITHOUT_PUBLIC_ID, ...(after === null ? [] : [{ id: { gt: after } }])] },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    if (rows.length === 0) return tally;
    const outcomes = options.dryRun ? [] : await assignAll(rows.map((row) => row.id));
    const count = (kind: Assignment) => outcomes.filter((outcome) => outcome === kind).length;
    return page(rows[rows.length - 1]!.id, {
      scanned: tally.scanned + rows.length,
      assigned: tally.assigned + count('assigned'),
      raced: tally.raced + count('raced'),
      failed: tally.failed + count('failed'),
    });
  };

  return { ...(await page(null, { scanned: 0, assigned: 0, raced: 0, failed: 0 })), alreadySet };
}
