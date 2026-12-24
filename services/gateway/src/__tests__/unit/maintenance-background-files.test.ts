/**
 * #26356 — le ménage quotidien et le fichier d'un FOND de conversation. Un fond n'est porté
 * par aucun message : pour ce ménage, il a l'air d'un dépôt abandonné. Il reste tant qu'un
 * réglage le nomme, et part dès que plus aucun ne le nomme.
 *
 * Le disque et la base réels : `services/appearance/__tests__/background-file-life-on-mongo.test.ts`.
 */
import { MaintenanceService } from '../../services/MaintenanceService';
import {
  CONVERSATION, ELSEWHERE, MEMBER, OTHER_PIECE, PIECE, SENDER,
  backgroundPiece, backgroundPrisma, photo, video, type BackgroundWorld, type Reader,
} from '../helpers/background-file-world';
import type { MongoDocument } from '../helpers/mongo-where';

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const LONG_AGO = new Date('2026-07-01T00:00:00Z');
const orphan = (id: string, over: MongoDocument = {}): MongoDocument =>
  backgroundPiece({ id, createdAt: LONG_AGO, originalName: `${id}.jpg`, fileSize: 1000, fileUrl: `/api/v1/attachments/file/${id}.jpg`, ...over });
const personal = (reader: Reader, appearance: unknown = photo(), conversationId = CONVERSATION): MongoDocument => ({ userId: reader.user, conversationId, appearance });

type Night = { readonly world: BackgroundWorld; readonly onDelete?: () => void; readonly break?: 'conversation' | 'userConversationPreferences' };

/** Une passe du ménage ; rend les pièces dont elle a demandé la suppression. */
async function night({ world, onDelete, ...options }: Night): Promise<readonly string[]> {
  const tables = backgroundPrisma({ pieces: [orphan(PIECE)], ...world });
  const nobody = { findFirst: async () => null };
  const prisma = { ...tables, user: nobody, community: nobody, conversation: { ...tables.conversation, ...nobody } };
  if (options.break) prisma[options.break] = { ...prisma[options.break], findUnique: async () => { throw new Error('mongo est parti'); } } as never;
  const deleted: string[] = [];
  const attachmentService = { deleteAttachment: async (id: string) => { deleted.push(id); onDelete?.(); } };
  const service = new MaintenanceService(prisma as never, attachmentService as never);
  await (service as unknown as { cleanupOrphanedAttachments: () => Promise<void> }).cleanupOrphanedAttachments();
  return deleted;
}

describe('le ménage des orphelins devant un fond de conversation (#26356)', () => {
  it.each<[string, BackgroundWorld]>([
    ['la photo du fond commun en cours', { sharedBackground: photo() }],
    ['la vidéo du fond commun en cours', { sharedBackground: video() }],
    ['le fond personnel de qui l’a envoyé', { preferences: [personal(SENDER)] }],
    ['un fond commun écrit par une version que celle-ci ne lit pas', { sharedBackground: { v: 2, scene: { file: PIECE } } }],
    ['un fond personnel écrit par une version que celle-ci ne lit pas', { preferences: [personal(SENDER, { v: 2, scene: { file: PIECE } })] }],
    ['le fond d’une conversation supprimée, jusqu’à sa purge', { conversations: [{ id: CONVERSATION, sharedBackground: photo(), deletedAt: LONG_AGO }] }],
  ])('%s : gardé', async (_label, world) => {
    expect(await night({ world })).toEqual([]);
  });

  it.each<[string, BackgroundWorld]>([
    ['un ancien fond commun', { sharedBackground: photo(OTHER_PIECE) }],
    ['un fond commun revenu à l’origine', { sharedBackground: null }],
    ['une conversation sans la clé du fond commun', { conversations: [{ id: CONVERSATION }] }],
    ['un ancien fond personnel', { preferences: [personal(SENDER, photo(OTHER_PIECE))] }],
    ['le réglage d’un autre membre, qui ne lirait pas ce fichier', { preferences: [personal(MEMBER)] }],
    ['le réglage de son auteur dans une autre conversation', { preferences: [personal(SENDER, photo(), ELSEWHERE)] }],
    ['une conversation détruite', { conversations: [] }],
    ['un dépôt qui n’est le fond de rien', { sharedBackground: photo(), pieces: [orphan(PIECE, { wallpaperConversationId: undefined })] }],
  ])('%s : supprimé', async (_label, world) => {
    expect(await night({ world })).toEqual([PIECE]);
  });

  it.each(['conversation', 'userConversationPreferences'] as const)('sans réponse de la base (%s), rien ne part', async (table) => {
    expect(await night({ world: { sharedBackground: photo(OTHER_PIECE) }, break: table })).toEqual([]);
  });

  it('choisi comme fond pendant la passe, il est gardé : la liste lue au début ne décide pas', async () => {
    const conversation: MongoDocument = { id: CONVERSATION };
    const late = orphan(OTHER_PIECE, { wallpaperConversationId: null });
    const pieces = [orphan(PIECE), late];
    const choose = () => {
      late.wallpaperConversationId = CONVERSATION;
      conversation.sharedBackground = photo(OTHER_PIECE);
    };
    expect(await night({ world: { conversations: [conversation], pieces }, onDelete: choose })).toEqual([PIECE]);
  });
});
