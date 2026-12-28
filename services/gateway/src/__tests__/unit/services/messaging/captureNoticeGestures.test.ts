/**
 * Audit #9629 (1) — un avis de capture n'est pas un contenu. On ne le cite, ne
 * le transfère, ne le met en favori ni ne l'épingle — pour personne : chacun de
 * ces gestes le ferait voyager hors de son audience. Réagir lui était déjà
 * refusé (`ReactionService` refuse tout message système).
 *
 * Et chaque lecture PAR IDENTIFIANT passe par `captureNoticeWithheldFrom` :
 * le témoin de comportement de `GET /messages/:id` vit dans
 * `routes/capture-notice-by-id-and-retention.test.ts` ; celui-ci compte les
 * appels dans chaque route et rougit si l'un disparaît.
 *
 * @jest-environment node
 */

import { OPEN_HISTORY_READER, openHistoryPrisma } from '../../../helpers/open-history-reader';
import { describe, it, expect, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

// Le droit de LIRE est écarté : ce témoin juge ce qu'un avis de capture
// REFUSE, pas la loi de lecture, qui a ses propres suites. La surcharge est
// CIBLÉE au-dessus de `requireActual` — donc elle est indexée par le NOM de la
// porte qu'appelle la production, et un lot qui change de porte la contourne en
// silence (`services/gateway/CLAUDE.md`, « un double PARTIEL d'un module perd
// ce que le module GAGNE »). C'est arrivé avec #16604 : la pose du favori est
// passée de `readerMayReadMessage` à `readerParticipationForMessage` pour tenir
// la clé de lecteur des accusés, et la loi réelle a heurté un faux Prisma sans
// modèle `participant`. Les DEUX portes sont donc surchargées, et toute porte
// neuve de cette loi doit rejoindre cette liste.
jest.mock('../../../../services/messaging/messageReadAccess', () => ({
  ...(jest.requireActual('../../../../services/messaging/messageReadAccess') as object),
  loadMessageReadableByParticipant: async () => ({ id: '6757aa0000000000000000ce', conversationId: 'conv' }),
  readerMayReadMessage: async () => true,
  readerParticipationForMessage: async () => ({ id: 'p-reader' }),
}));

import { admitAttachmentReply } from '../../../../services/messaging/attachmentReplyAdmission';
import { admitMessageForward } from '../../../../services/messaging/forwardAdmission';
import { MessageStarWriter } from '../../../../services/messaging/messageStars/MessageStarWriter';

const CONV = 'conv';

// #22270 — LA FORME AVANT LA LECTURE : `admitAttachmentReply` refuse un
// `replyToId` qui n'est pas un ObjectId avant d'ouvrir la base. Des
// identifiants lisibles (`'notice'`, `'plain'`) y tombent donc sur la garde de
// FORME, et le témoin cesse de juger ce qu'il nomme : le cas ORDINAIRE se fait
// refuser, et le cas de l'AVIS passe pour la mauvaise raison — vert sans rien
// prouver. Les deux identifiants sont des ObjectIds depuis #23616.
const NOTICE_ID = '6757aa0000000000000000ce';
const PLAIN_ID = '6757aa00000000000000ba11';
const NOTICE = {
  id: NOTICE_ID,
  conversationId: CONV,
  senderId: 'p-capturer',
  deletedAt: null,
  createdAt: new Date('2026-10-08T10:05:00.000Z'),
  messageType: 'system',
  metadata: { kind: 'content-capture', capturedMessageId: 'captured' },
  isViewOnce: false,
  isBlurred: false,
  isEncrypted: false,
  effectFlags: 0,
  ephemeralDuration: null,
  expiresAt: new Date('2026-10-16T10:00:00.000Z'),
  attachments: [],
  _count: { attachments: 0 },
};
const BEFORE_NOTICE_EXPIRY = new Date('2026-10-08T10:10:00.000Z');
const PLAIN = { ...NOTICE, id: PLAIN_ID, messageType: 'text', metadata: null, expiresAt: null };

const prismaWith = (row: typeof NOTICE) => ({
  ...openHistoryPrisma(),
  message: { findUnique: jest.fn<any>().mockResolvedValue(row) },
  messageAttachment: { findUnique: jest.fn<any>().mockResolvedValue(null) },
  messageStar: { create: jest.fn<any>().mockResolvedValue({ conversationId: CONV, createdAt: new Date() }) },
});

describe('un avis de capture ne se cite pas', () => {
  it('refuse la réponse qui le cite, admet celle qui cite un message ordinaire', async () => {
    expect((await admitAttachmentReply(prismaWith(NOTICE) as never, { conversationId: CONV, senderParticipantId: OPEN_HISTORY_READER.id, replyToId: NOTICE_ID })).ok).toBe(false);
    expect((await admitAttachmentReply(prismaWith(PLAIN) as never, { conversationId: CONV, senderParticipantId: OPEN_HISTORY_READER.id, replyToId: PLAIN_ID })).ok).toBe(true);
  });
});

describe('un avis de capture ne se transfère pas', () => {
  it('refuse le transfert d’un avis comme une source introuvable, admet celui d’un message ordinaire', async () => {
    const params = { forwardedFromId: NOTICE_ID, senderParticipantId: 'p-capturer', at: BEFORE_NOTICE_EXPIRY, bodyOnlyFromSource: true };
    expect(await admitMessageForward(prismaWith(NOTICE) as never, params)).toEqual({ admitted: false, reason: 'forward-source-unavailable' });
    expect((await admitMessageForward(prismaWith(PLAIN) as never, { ...params, forwardedFromId: PLAIN_ID, bodyOnlyFromSource: false })).admitted).toBe(true);
  });
});

describe('un avis de capture ne se met pas en favori', () => {
  it('rend « non mis en favori » pour un avis, pose l’étoile sur un message ordinaire', async () => {
    const beforeNoticeExpiry = () => BEFORE_NOTICE_EXPIRY;
    expect(await new MessageStarWriter(prismaWith(NOTICE) as never, beforeNoticeExpiry).star('u-1', NOTICE_ID)).toEqual({ kind: 'not-starrable' });
    expect((await new MessageStarWriter(prismaWith(PLAIN) as never, beforeNoticeExpiry).star('u-1', PLAIN_ID)).kind).toBe('starred');
  });
});

describe('chaque lecture par identifiant et chaque épingle passent par la loi', () => {
  const ROUTES = join(__dirname, '../../../../routes');
  const count = (file: string, needle: string) => readFileSync(join(ROUTES, file), 'utf8').split(needle).length - 1;

  it.each([
    ['messages-reads.ts', 'captureNoticeWithheldFrom(prisma', 3],
    ['conversations/receipts.ts', 'captureNoticeWithheldFrom(ctx.prisma', 1],
    ['reactions.ts', 'captureNoticeWithheldFrom(prisma', 1],
    ['mentions.ts', 'captureNoticeWithheldFrom(prisma', 1],
    ['conversations/threads.ts', 'captureNoticeWithheldFrom(prisma', 1],
    ['conversations/messages-pin.ts', 'refusesContentGesture(message)', 1],
    ['conversations/messages-pin.ts', 'withoutCaptureNotices({ conversationId, pinnedAt', 1],
  ])('%s appelle %s (%i fois)', (file, needle, times) => {
    expect(count(file, needle)).toBe(times);
  });
});
