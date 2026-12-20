/**
 * « Médias partagés » de la fiche d'un autre (#19200) : les pièces jointes des
 * conversations où le lecteur ET la cible sont participants actifs, par type
 * (Photos · Vidéos · Audio · Fichiers), comptées et paginées.
 *
 * Mêmes garanties de périmètre que `GET /attachments/search` (#5170), composées
 * et jamais réécrites :
 *   1. appartenance — les DEUX participations actives ;
 *   2. plancher d'historique DU LECTEUR, fail-CLOSED (`loadHistoryFloorsOrFail`) ;
 *   3. masquage personnel du lecteur (effacer l'historique, supprimer pour moi) ;
 *   4. contenu protégé exclu — éphémère, vue unique, flouté, chiffré, au niveau
 *      du message ET de la pièce (`protectedAttachmentFilter.ts`).
 * Et une cinquième : une conversation chiffrée de bout en bout ne rend RIEN —
 * le serveur n'y détient que du chiffré, et rien de ce qu'il en sait (nom,
 * type, taille d'une pièce) ne sort par la fiche d'un autre.
 *
 * Les NOMBRES se comptent sur les lignes déjà passées par les quatre filtres,
 * dans une fenêtre des {@link SHARED_MEDIA_COUNT_SCAN} pièces les plus récentes
 * (`countsCapped` le dit) : un nombre compté avant le second passage compterait
 * ce que la liste refuse de montrer.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { buildCursorPaginationMeta } from '../../utils/pagination';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, historyFloorClause, loadHistoryFloorsOrFail } from '../historyFloor';
import { loadPersonalHistoryHidingByConversation, type PersonalHistoryHiding } from '../personalHistoryFilter';
import { readerFileUrlSignerFromEnv } from '../attachments/readerFileSignature';
import { signAttachmentsForReader } from '../attachments/signServedAttachments';
import {
  PROTECTION_ATTACHMENT_SELECT,
  PROTECTION_MESSAGE_SELECT,
  isProtectedAttachmentRow,
  messageProtectionWhereExclusion,
} from '../attachments/protectedAttachmentFilter';

/** Les types d'une PIÈCE JOINTE ; les liens (`sharedLinks.ts`) se lisent dans le texte des messages. */
export const SHARED_ATTACHMENT_KINDS = ['image', 'video', 'audio', 'file'] as const;
export type SharedAttachmentKind = (typeof SHARED_ATTACHMENT_KINDS)[number];

/** Les onglets de la planche, dans son ordre : Photos · Vidéos · Audio · Liens · Fichiers. */
export const SHARED_MEDIA_KINDS = ['image', 'video', 'audio', 'link', 'file'] as const;
export type SharedMediaKind = (typeof SHARED_MEDIA_KINDS)[number];

export const isSharedMediaKind = (value: unknown): value is SharedMediaKind =>
  typeof value === 'string' && (SHARED_MEDIA_KINDS as readonly string[]).includes(value);

export const SHARED_MEDIA_COUNT_SCAN = 1000;
const MEMBERSHIP_LIMIT = 5000;
const E2EE_MODE = 'e2ee';

const MIME_PREFIX: Readonly<Record<Exclude<SharedAttachmentKind, 'file'>, string>> = {
  image: 'image/',
  video: 'video/',
  audio: 'audio/',
};

export const sharedMediaKindOf = (mimeType: string): SharedAttachmentKind => {
  const found = (Object.keys(MIME_PREFIX) as Array<keyof typeof MIME_PREFIX>).find((kind) => mimeType.startsWith(MIME_PREFIX[kind]));
  return found ?? 'file';
};

const KIND_WHERE: Readonly<Record<SharedAttachmentKind, Record<string, unknown>>> = {
  image: { mimeType: { startsWith: 'image/' } },
  video: { mimeType: { startsWith: 'video/' } },
  audio: { mimeType: { startsWith: 'audio/' } },
  // `file` est le REPLI, exactement comme en mémoire (`sharedMediaKindOf` rend
  // `found ?? 'file'`) — et le repli doit donc nommer l'absence du champ.
  //
  // `MessageAttachment.mimeType` est un `String?`, et sur le connecteur MongoDB
  // un champ absent ne matche ni `null` ni `NOT null` : la seule négation
  // écartait donc la pièce sans type des QUATRE genres à la fois — `startsWith`
  // l'excluant des trois premiers et `NOT` du quatrième. Invisible sous tout
  // filtre, pendant que la mémoire la déclarait `file`. Le symptôme n'était pas
  // une erreur mais une ABSENCE (#19285, garde #8309).
  file: {
    OR: [
      {
        NOT: [{ mimeType: { startsWith: 'image/' } }, { mimeType: { startsWith: 'video/' } }, { mimeType: { startsWith: 'audio/' } }],
      },
      { mimeType: { isSet: false } },
    ],
  },
};

export const kindWhere = (kind: SharedAttachmentKind | undefined): Record<string, unknown> => (kind ? KIND_WHERE[kind] : {});

const SHARED_MEDIA_SELECT = {
  id: true,
  messageId: true,
  originalName: true,
  mimeType: true,
  fileSize: true,
  fileUrl: true,
  thumbnailUrl: true,
  thumbHash: true,
  imageVariants: true,
  duration: true,
  width: true,
  height: true,
  uploadedBy: true,
  createdAt: true,
  isEncrypted: true,
  ...PROTECTION_ATTACHMENT_SELECT,
  message: { select: { conversationId: true, createdAt: true, ...PROTECTION_MESSAGE_SELECT } },
} as const;

const SHARED_MEDIA_COUNT_SELECT = {
  messageId: true,
  mimeType: true,
  isEncrypted: true,
  ...PROTECTION_ATTACHMENT_SELECT,
  message: { select: { conversationId: true, createdAt: true, ...PROTECTION_MESSAGE_SELECT } },
} as const;

type SharedMediaRow = {
  id: string;
  messageId: string | null;
  originalName: string;
  mimeType: string;
  fileSize: number;
  fileUrl: string;
  thumbnailUrl: string | null;
  thumbHash: string | null;
  imageVariants?: unknown;
  duration: number | null;
  width: number | null;
  height: number | null;
  uploadedBy: string;
  createdAt: Date;
  isEncrypted: boolean;
  isViewOnce: boolean;
  isBlurred: boolean;
  effectFlags: number;
  message: {
    conversationId: string;
    createdAt: Date;
    isEncrypted: boolean;
    isViewOnce: boolean;
    isBlurred: boolean;
    effectFlags: number;
    expiresAt: Date | null;
  } | null;
};

type SharedMediaCountRow = Pick<SharedMediaRow, 'messageId' | 'mimeType' | 'isEncrypted' | 'isViewOnce' | 'isBlurred' | 'effectFlags' | 'message'>;

/** #25225 — une variante responsive telle que la bulle la charge (et la met en cache) : largeur et adresse servies. */
export type SharedImageVariant = {
  readonly width: number;
  readonly url: string;
  readonly height?: number;
  readonly size?: number;
  readonly format?: string;
};

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Seules les variantes à largeur et adresse valides partent ; une colonne absente ou mal formée sert `null`. */
export const servedImageVariants = (raw: unknown): readonly SharedImageVariant[] | null => {
  if (!Array.isArray(raw)) return null;
  const variants = raw.flatMap((entry: unknown): SharedImageVariant[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { width, url, height, size, format } = entry as Record<string, unknown>;
    if (!isFiniteNumber(width) || typeof url !== 'string' || url.length === 0) return [];
    return [{
      width,
      url,
      ...(isFiniteNumber(height) ? { height } : {}),
      ...(isFiniteNumber(size) ? { size } : {}),
      ...(typeof format === 'string' ? { format } : {}),
    }];
  });
  return variants.length > 0 ? variants : null;
};

export type SharedMediaItem = {
  readonly id: string;
  readonly kind: SharedAttachmentKind;
  readonly messageId: string | null;
  readonly conversationId: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly fileSize: number;
  readonly fileUrl: string;
  readonly thumbnailUrl: string | null;
  readonly thumbHash: string | null;
  readonly imageVariants: readonly SharedImageVariant[] | null;
  readonly duration: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly uploadedBy: string;
  readonly createdAt: Date;
};

export type SharedMediaPage = {
  readonly counts: Readonly<Record<SharedMediaKind, number>>;
  readonly countsCapped: boolean;
  readonly items: readonly SharedMediaItem[];
  readonly pagination: { readonly limit: number; readonly hasMore: boolean; readonly nextCursor: string | null };
};

const emptyCounts = (): Record<SharedMediaKind, number> => ({ image: 0, video: 0, audio: 0, link: 0, file: 0 });

const emptyPage = (limit: number): SharedMediaPage => ({
  counts: emptyCounts(),
  countsCapped: false,
  items: [],
  pagination: { limit, hasMore: false, nextCursor: null },
});

/**
 * Une conversation dont le serveur peut servir le contenu par la fiche d'un
 * autre : ni chiffrée de bout en bout, ni rendue obsolète (#14643 : `isActive`
 * faux et `deletedAt` posé, contenu illisible tout de suite). `deletedAt` se lit
 * en mémoire — sur Mongo, un champ absent ne matche pas `null`.
 */
const isReadableConversation = (conversation: {
  readonly encryptionMode: string | null;
  readonly isActive: boolean;
  readonly deletedAt: Date | null;
}): boolean => conversation.encryptionMode !== E2EE_MODE && conversation.isActive !== false && !conversation.deletedAt;

/**
 * Les conversations lisibles par le lecteur ET où la cible est active, hors
 * bout en bout, hors obsolètes, hors celles que le lecteur a supprimées pour
 * lui (`deletedForMe` : cachée pour toujours, elle ne ressort pas par la fiche).
 */
/**
 * `readerParticipantIds` : la participation du LECTEUR dans chaque conversation partagée. Un fichier scellé au repos
 * ne sort que par l'adresse signée de son lecteur (#13100) ; l'adresse nue rend 404, d'où le flou de la fiche (#25225).
 */
export type SharedScope = {
  readonly conversationIds: readonly string[];
  readonly historyFloor: Record<string, unknown>;
  readonly readerParticipantIds: ReadonlyMap<string, string>;
};

export async function sharedScope(prisma: PrismaClient, viewerId: string, targetId: string): Promise<SharedScope | null> {
  const mine = await prisma.participant.findMany({
    where: { userId: viewerId, isActive: true },
    select: { id: true, conversationId: true, deletedForMe: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
    take: MEMBERSHIP_LIMIT,
  });
  const kept = mine.filter((m) => !m.deletedForMe);
  if (kept.length === 0) return null;
  const theirs = await prisma.participant.findMany({
    where: { userId: targetId, isActive: true, conversationId: { in: kept.map((m) => m.conversationId) } },
    select: { conversationId: true },
    take: MEMBERSHIP_LIMIT,
  });
  if (theirs.length === 0) return null;
  const conversations = await prisma.conversation.findMany({
    where: { id: { in: [...new Set(theirs.map((p) => p.conversationId))] } },
    select: { id: true, encryptionMode: true, isActive: true, deletedAt: true },
    take: MEMBERSHIP_LIMIT,
  });
  const readable = new Set(conversations.filter(isReadableConversation).map((c) => c.id));
  const participations = kept.filter((m) => readable.has(m.conversationId));
  if (participations.length === 0) return null;

  const { floors, unreadableConversationIds } = await loadHistoryFloorsOrFail(prisma, participations);
  const unreadable = new Set(unreadableConversationIds);
  const conversationIds = participations.map((p) => p.conversationId).filter((id) => !unreadable.has(id));
  if (conversationIds.length === 0) return null;
  return {
    conversationIds,
    historyFloor: historyFloorClause(conversationIds, floors),
    readerParticipantIds: new Map(participations.map((p) => [p.conversationId, p.id])),
  };
}

/** Chaque média signé pour le participant du lecteur dans SA conversation, l'ordre de la page gardé. */
async function signedForReader(
  prisma: PrismaClient,
  items: readonly SharedMediaItem[],
  readerParticipantIds: ReadonlyMap<string, string>,
): Promise<SharedMediaItem[]> {
  const signer = readerFileUrlSignerFromEnv(new Date());
  if (!signer || items.length === 0) return [...items];
  const conversationIds = [...new Set(items.map((item) => item.conversationId))];
  const groups = await Promise.all(conversationIds.map((conversationId) => signAttachmentsForReader(prisma, {
    attachments: items.filter((item) => item.conversationId === conversationId),
    readerParticipantId: readerParticipantIds.get(conversationId),
    signer,
  })));
  const signedById = new Map(groups.flat().map((item) => [item.id, item]));
  return items.map((item) => signedById.get(item.id) ?? item);
}

/** Le masquage personnel du lecteur (supprimer pour moi, effacer l'historique). */
export const hiddenFromReader = (
  hiding: ReadonlyMap<string, PersonalHistoryHiding>,
  message: { readonly id: string | null; readonly conversationId: string; readonly createdAt: Date },
): boolean => {
  const own = hiding.get(message.conversationId);
  if (!own) return false;
  if (message.id && own.hiddenMessageIds.includes(message.id)) return true;
  return own.clearHistoryBefore !== null && message.createdAt < own.clearHistoryBefore;
};

const hiddenByReader = (row: SharedMediaCountRow, hiding: ReadonlyMap<string, PersonalHistoryHiding>): boolean =>
  row.message !== null &&
  hiddenFromReader(hiding, { id: row.messageId, conversationId: row.message.conversationId, createdAt: row.message.createdAt });

const servable = (row: SharedMediaCountRow, hiding: ReadonlyMap<string, PersonalHistoryHiding>): boolean =>
  row.message !== null && !row.isEncrypted && !isProtectedAttachmentRow(row) && !hiddenByReader(row, hiding);

const itemOf = (row: SharedMediaRow): SharedMediaItem => ({
  id: row.id,
  kind: sharedMediaKindOf(row.mimeType),
  messageId: row.messageId,
  conversationId: row.message!.conversationId,
  originalName: row.originalName,
  mimeType: row.mimeType,
  fileSize: row.fileSize,
  fileUrl: row.fileUrl,
  thumbnailUrl: row.thumbnailUrl ?? null,
  thumbHash: row.thumbHash ?? null,
  imageVariants: servedImageVariants(row.imageVariants),
  duration: row.duration ?? null,
  width: row.width ?? null,
  height: row.height ?? null,
  uploadedBy: row.uploadedBy,
  createdAt: row.createdAt,
});

export async function sharedMedia(
  prisma: PrismaClient,
  params: {
    readonly scope?: SharedScope | null;
    readonly viewerId: string;
    readonly targetId: string;
    readonly kind?: SharedAttachmentKind;
    readonly cursor?: string;
    readonly limit: number;
  },
): Promise<SharedMediaPage> {
  const scope = params.scope === undefined ? await sharedScope(prisma, params.viewerId, params.targetId) : params.scope;
  if (!scope) return emptyPage(params.limit);

  const baseWhere = {
    isViewOnce: false,
    isBlurred: false,
    message: {
      conversationId: { in: [...scope.conversationIds] },
      deletedAt: null,
      ...scope.historyFloor,
      ...messageProtectionWhereExclusion(),
    },
  };

  const cursorRow = params.cursor
    ? await prisma.messageAttachment.findFirst({ where: { id: params.cursor }, select: { createdAt: true } })
    : null;

  const [page, window, hiding] = await Promise.all([
    prisma.messageAttachment.findMany({
      where: { ...baseWhere, ...kindWhere(params.kind), ...(cursorRow ? { createdAt: { lt: cursorRow.createdAt } } : {}) },
      select: SHARED_MEDIA_SELECT,
      orderBy: { createdAt: 'desc' },
      take: params.limit,
    }) as unknown as Promise<SharedMediaRow[]>,
    prisma.messageAttachment.findMany({
      where: baseWhere,
      select: SHARED_MEDIA_COUNT_SELECT,
      orderBy: { createdAt: 'desc' },
      take: SHARED_MEDIA_COUNT_SCAN,
    }) as unknown as Promise<SharedMediaCountRow[]>,
    loadPersonalHistoryHidingByConversation(prisma, { userId: params.viewerId, conversationIds: [...scope.conversationIds] }),
  ]);

  const counts = window
    .filter((row) => servable(row, hiding))
    .reduce((acc, row) => ({ ...acc, [sharedMediaKindOf(row.mimeType)]: acc[sharedMediaKindOf(row.mimeType)] + 1 }), emptyCounts());

  const items = await signedForReader(prisma, page.filter((row) => servable(row, hiding)).map(itemOf), scope.readerParticipantIds);
  return {
    counts,
    countsCapped: window.length >= SHARED_MEDIA_COUNT_SCAN,
    items,
    pagination: buildCursorPaginationMeta(params.limit, page.length, page.length > 0 ? page[page.length - 1].id : null),
  };
}
