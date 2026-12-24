/**
 * Le monde des lecteurs d'un FOND de conversation (#26356) : une conversation, ses
 * membres, un étranger, et les fichiers qu'on y a posés. Les lignes se lisent comme
 * MongoDB les lit (un champ absent n'est pas un champ nul) et se projettent comme Prisma :
 * une colonne oubliée dans un `select` manque ici aussi.
 */
import { matchesMongoWhere, type MongoDocument } from './mongo-where';

export const CONVERSATION = '507f1f77bcf86cd799439abc';
export const ELSEWHERE = '507f1f77bcf86cd7994390ff';
export const PIECE = '507f1f77bcf86cd799439f01';
export const OTHER_PIECE = '507f1f77bcf86cd799439f02';
export const OPEN_LINK = '507f1f77bcf86cd799439a01';
export const CLOSED_LINK = '507f1f77bcf86cd799439a02';
export const EXPIRED_LINK = '507f1f77bcf86cd799439a03';
export const DELETED_LINK = '507f1f77bcf86cd799439a04';

const JOINED_AT = new Date('2026-06-01T00:00:00Z');
const PAST = new Date('2026-07-01T00:00:00Z');

/** `user` : l'identifiant du COMPTE, absent chez un invité. `seat` : sa participation. */
export type Reader = { readonly user?: string; readonly seat: string };

export const SENDER: Reader = { user: '507f1f77bcf86cd799439011', seat: '507f1f77bcf86cd799439c01' };
export const MEMBER: Reader = { user: '507f1f77bcf86cd799439012', seat: '507f1f77bcf86cd799439c02' };
export const GONE: Reader = { user: '507f1f77bcf86cd799439013', seat: '507f1f77bcf86cd799439c03' };
export const BANNED: Reader = { user: '507f1f77bcf86cd799439014', seat: '507f1f77bcf86cd799439c04' };
export const STRANGER: Reader = { user: '507f1f77bcf86cd799439015', seat: '507f1f77bcf86cd799439c05' };
export const GUEST: Reader = { seat: '507f1f77bcf86cd799439c06' };
export const CLOSED_GUEST: Reader = { seat: '507f1f77bcf86cd799439c07' };
export const EXPIRED_GUEST: Reader = { seat: '507f1f77bcf86cd799439c08' };
export const DELETED_GUEST: Reader = { seat: '507f1f77bcf86cd799439c09' };
export const LINKED_MEMBER: Reader = { user: '507f1f77bcf86cd799439016', seat: '507f1f77bcf86cd799439c10' };
/** Un compte sans la moindre participation : aucune ligne ne le nomme. */
export const NOBODY: Reader = { user: '507f1f77bcf86cd799439017', seat: '507f1f77bcf86cd799439c11' };

const seatOf = (reader: Reader, over: MongoDocument = {}): MongoDocument => ({
  id: reader.seat, conversationId: CONVERSATION, isActive: true, joinedAt: JOINED_AT, ...(reader.user ? { userId: reader.user } : {}), ...over,
});

const SEATS: readonly MongoDocument[] = [
  seatOf(SENDER), seatOf(MEMBER),
  seatOf(GONE, { isActive: false, leftAt: PAST }),
  seatOf(BANNED, { bannedAt: PAST }),
  seatOf(STRANGER, { conversationId: ELSEWHERE }),
  seatOf(GUEST, { shareLinkId: OPEN_LINK }),
  seatOf(CLOSED_GUEST, { shareLinkId: CLOSED_LINK }),
  seatOf(EXPIRED_GUEST, { shareLinkId: EXPIRED_LINK }),
  seatOf(DELETED_GUEST, { shareLinkId: DELETED_LINK }),
  seatOf(LINKED_MEMBER, { shareLinkId: CLOSED_LINK }),
];

const LINKS: readonly MongoDocument[] = [
  { id: OPEN_LINK, isActive: true, expiresAt: null },
  { id: CLOSED_LINK, isActive: false, expiresAt: null },
  { id: EXPIRED_LINK, isActive: true, expiresAt: PAST },
];

export const photo = (attachmentId = PIECE) => ({ v: 1, background: { kind: 'photo', attachmentId, veil: 0.3, blur: 0 } });
export const video = (attachmentId = PIECE) => ({ v: 1, background: { kind: 'video', attachmentId, veil: 0.3, blur: 0 } });

export type BackgroundWorld = {
  readonly sharedBackground?: unknown;
  readonly pieces?: readonly MongoDocument[];
  readonly messages?: readonly MongoDocument[];
  /** Remplace la ligne d'un lecteur (`null` : il n'en a plus). */
  readonly seats?: Readonly<Record<string, MongoDocument | null>>;
  readonly conversations?: readonly MongoDocument[];
  /** Les réglages PERSONNELS (`UserConversationPreferences`). */
  readonly preferences?: readonly MongoDocument[];
};

type Query = { readonly where?: MongoDocument; readonly select?: MongoDocument };

function project(row: MongoDocument, select?: MongoDocument): MongoDocument {
  if (!select) return { ...row };
  return Object.fromEntries(
    Object.keys(select).filter((key) => select[key]).map((key) => {
      const nested = (select[key] as { select?: MongoDocument }).select;
      const value = row[key] ?? null;
      return [key, nested && value !== null ? project(value as MongoDocument, nested) : value];
    }),
  );
}

/** `{ userId_conversationId: { userId, conversationId } }` : une clé composée se lit colonne par colonne. */
const byUniqueKey = (where: MongoDocument = {}): MongoDocument =>
  Object.fromEntries(Object.entries(where).flatMap(([key, value]) => (key.includes('_') ? Object.entries(value as MongoDocument) : [[key, value]])));

const table = (rows: readonly MongoDocument[]) => ({
  findUnique: async ({ where, select }: Query) => one(rows, byUniqueKey(where), select),
  findFirst: async ({ where, select }: Query) => one(rows, where, select),
  findMany: async ({ where, select }: Query) => rows.filter((row) => matchesMongoWhere(row, where)).map((row) => project(row, select)),
});

function one(rows: readonly MongoDocument[], where?: MongoDocument, select?: MongoDocument): MongoDocument | null {
  const row = rows.find((candidate) => matchesMongoWhere(candidate, where));
  return row ? project(row, select) : null;
}

/** Un dépôt sans message, marqué fond de cette conversation, tel que la porte du choix l'écrit. */
export const backgroundPiece = (over: MongoDocument = {}): MongoDocument => ({
  id: PIECE, messageId: null, uploadedBy: SENDER.user, isAnonymous: false, wallpaperConversationId: CONVERSATION,
  isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, ...over,
});

export function backgroundPrisma(world: BackgroundWorld = {}) {
  const seats = SEATS.flatMap((row) => {
    const replaced = world.seats?.[row.id as string];
    return replaced === undefined ? [row] : replaced === null ? [] : [replaced];
  });
  return {
    conversation: table(world.conversations ?? [{ id: CONVERSATION, sharedBackground: world.sharedBackground ?? null }, { id: ELSEWHERE, sharedBackground: null }]),
    participant: table(seats),
    conversationShareLink: table(LINKS),
    messageAttachment: table(world.pieces ?? [backgroundPiece()]),
    message: table(world.messages ?? []),
    messageStatusEntry: table([]),
    user: table([]),
    userMessageDeletion: table([]),
    userConversationPreferences: table(world.preferences ?? []),
  };
}

export const seatRow = seatOf;
