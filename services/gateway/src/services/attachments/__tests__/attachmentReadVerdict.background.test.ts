/**
 * #26356 — le fichier d'un FOND devant les verdicts de lecture : les OCTETS par
 * identifiant et l'adresse signée s'ouvrent aux membres tant que c'est le fond commun en
 * cours ; traduire, transcrire et analyser restent à qui l'a envoyé ; un message, quand il
 * y en a un, garde le dernier mot.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  backgroundPiece, backgroundPrisma, BANNED, CONVERSATION, GONE, GUEST, MEMBER, OTHER_PIECE, photo, PIECE, SENDER, STRANGER, type BackgroundWorld, type Reader,
} from '../../../__tests__/helpers/background-file-world';
import { resolveAttachmentBytesVerdict, resolveAttachmentReadVerdict, resolveSignedReaderVerdict } from '../attachmentReadVerdict';

const MESSAGE = '507f1f77bcf86cd799439e01';
const HOUR = 3_600_000;

/** Le contexte que pose l'authentification : chez un invité, `userId` porte sa participation. */
const requestOf = (reader: Reader | null) => ({
  authContext: reader === null ? { isAuthenticated: false }
    : reader.user ? { isAuthenticated: true, isAnonymous: false, userId: reader.user }
      : { isAuthenticated: true, isAnonymous: true, userId: reader.seat, participantId: reader.seat },
}) as never;

const pieceOf = (world: BackgroundWorld) => (world.pieces ?? [backgroundPiece()])[0] as never;
const bytes = (world: BackgroundWorld, reader: Reader | null) => resolveAttachmentBytesVerdict(requestOf(reader), pieceOf(world), backgroundPrisma(world) as never);
const content = (world: BackgroundWorld, reader: Reader | null) => resolveAttachmentReadVerdict(requestOf(reader), pieceOf(world), backgroundPrisma(world) as never);
const signed = (world: BackgroundWorld, reader: Reader) => resolveSignedReaderVerdict(backgroundPrisma(world) as never, { attachmentId: PIECE, readerParticipantId: reader.seat, now: new Date() });

const CURRENT: BackgroundWorld = { sharedBackground: photo() };
const FORMER: BackgroundWorld = { sharedBackground: photo(OTHER_PIECE) };

describe('le fond commun en cours', () => {
  it.each([['qui l’a envoyé', SENDER], ['un membre', MEMBER], ['un invité', GUEST]] as const)('%s lit ses octets, par identifiant et par adresse signée', async (_label, reader) => {
    expect(await bytes(CURRENT, reader)).toBe('allow');
    expect(await signed(CURRENT, reader)).toBe('allow');
  });

  it.each([['un membre parti', GONE], ['un membre banni', BANNED], ['un étranger', STRANGER]] as const)('%s : refus', async (_label, reader) => {
    expect(await bytes(CURRENT, reader)).toBe('forbidden');
    expect(await signed(CURRENT, reader)).toBe('forbidden');
  });

  it('sans session : refus', async () => {
    expect(await bytes(CURRENT, null)).toBe('forbidden');
  });

  it('traduire, transcrire, analyser : à qui l’a envoyé seulement', async () => {
    expect(await content(CURRENT, SENDER)).toBe('allow');
    for (const reader of [MEMBER, GUEST, STRANGER]) expect(await content(CURRENT, reader)).toBe('forbidden');
  });
});

describe('un ancien fond commun, ou un fond personnel', () => {
  it.each([['ancien', FORMER], ['personnel', {}]] as const)('%s : seul son expéditeur le lit encore', async (_label, world) => {
    expect(await bytes(world, SENDER)).toBe('allow');
    expect(await signed(world, SENDER)).toBe('allow');
    for (const reader of [MEMBER, GUEST, GONE, STRANGER]) {
      expect(await bytes(world, reader)).toBe('forbidden');
      expect(await signed(world, reader)).toBe('forbidden');
    }
  });
});

describe('un dépôt sans marque', () => {
  const pending: BackgroundWorld = { ...CURRENT, pieces: [backgroundPiece({ wallpaperConversationId: null })] };

  it('reste à qui le dépose, et son adresse signée n’ouvre rien', async () => {
    expect(await bytes(pending, SENDER)).toBe('allow');
    expect(await bytes(pending, MEMBER)).toBe('forbidden');
    for (const reader of [SENDER, MEMBER]) expect(await signed(pending, reader)).toBe('forbidden');
  });

  it('une pièce qui n’existe pas : refus', async () => {
    expect(await signed({ ...CURRENT, pieces: [] }, MEMBER)).toBe('forbidden');
  });
});

describe('un fond parti dans un message', () => {
  const carried = (message: Record<string, unknown>): BackgroundWorld => ({
    ...CURRENT,
    pieces: [backgroundPiece({ messageId: MESSAGE })],
    messages: [{ id: MESSAGE, conversationId: CONVERSATION, senderId: SENDER.seat, createdAt: new Date(Date.now() - HOUR), deletedAt: null, expiresAt: null, viewOnceBurnAt: null, isViewOnce: false, effectFlags: 0, ephemeralDuration: null, ...message }],
  });

  it('se lit comme ce message', async () => {
    expect(await bytes(carried({}), MEMBER)).toBe('allow');
    expect(await signed(carried({}), MEMBER)).toBe('allow');
  });

  it('un message retiré l’emporte, même s’il est encore le fond commun', async () => {
    for (const reader of [SENDER, MEMBER]) {
      expect(await bytes(carried({ deletedAt: new Date() }), reader)).toBe('gone');
      expect(await signed(carried({ deletedAt: new Date() }), reader)).toBe('gone');
    }
  });
});

describe('la marque se relit au moment de servir', () => {
  it('un fond parti dans un message entre les deux lectures ne s’ouvre pas par la loi des fonds', async () => {
    const prisma = backgroundPrisma({ ...CURRENT, pieces: [backgroundPiece({ messageId: MESSAGE })] });
    expect(await resolveAttachmentBytesVerdict(requestOf(MEMBER), backgroundPiece() as never, prisma as never)).toBe('forbidden');
  });
});
