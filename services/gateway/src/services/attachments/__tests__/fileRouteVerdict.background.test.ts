/**
 * #26356 — le fichier d'un FOND par son CHEMIN : cette adresse ne connaît pas son lecteur,
 * et un fond ne se lit que par qui en a le droit. Le verdict le DIT ; la porte le refuse
 * toujours, bascule posée ou non.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockInfo = jest.fn<(...args: unknown[]) => void>();
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: (...a: unknown[]) => mockInfo(...a), debug: jest.fn() }) },
}));

import { backgroundPiece, backgroundPrisma, CONVERSATION, OTHER_PIECE, photo, PIECE, SENDER } from '../../../__tests__/helpers/background-file-world';
import { EPHEMERAL_ATTACHMENT_CACHE, ORDINARY_ATTACHMENT_BY_ID_CACHE, ORDINARY_ATTACHMENT_CACHE, resolveAttachmentByIdCacheControl, resolveFileRouteVerdict } from '../fileRouteVerdict';
import { admitUnsignedFile } from '../readerFileGate';

const NOW = new Date('2026-12-24T12:00:00Z');
const MESSAGE = '507f1f77bcf86cd799439e01';
const DIR = '2026/12/507f1f77bcf86cd799439011';
const KEY = `${DIR}/fond_3f2b0c1e.mp4`;
const THUMBNAIL = `${DIR}/fond_3f2b0c1e_thumb.jpg`;
const FILE = { filePath: KEY, thumbnailPath: THUMBNAIL };
const ONLY_BACKGROUND = { kind: 'serve', cacheControl: EPHEMERAL_ATTACHMENT_CACHE, readerBound: false, background: true };

const row = (over: Record<string, unknown> = {}) => backgroundPiece({ ...FILE, ...over });
const sent = (over: Record<string, unknown> = {}) => ({
  id: MESSAGE, conversationId: CONVERSATION, senderId: SENDER.seat, createdAt: new Date('2026-12-24T11:00:00Z'), deletedAt: null, expiresAt: null, lifetimeEndsAt: null,
  viewOnceBurnAt: null, isViewOnce: false, isBlurred: false, effectFlags: 0, ephemeralDuration: null, ...over,
});
const verdictOf = (pieces: readonly Record<string, unknown>[], messages: readonly Record<string, unknown>[] = [], key = KEY) =>
  resolveFileRouteVerdict(key, backgroundPrisma({ pieces, messages, sharedBackground: photo() }) as never, NOW);

const REQUEST = { route: '/api/v1/attachments/file/*', platformHeader: undefined, versionHeader: undefined, userAgent: undefined };
const admission = async (pieces: readonly Record<string, unknown>[], messages: readonly Record<string, unknown>[], enforced: boolean) =>
  admitUnsignedFile({ verdict: await verdictOf(pieces, messages), request: REQUEST, enforced, storageKey: KEY });

beforeEach(() => mockInfo.mockClear());

describe('un fichier qui n’est que le fond d’une conversation', () => {
  it.each([
    ['l’original', KEY],
    ['la miniature', THUMBNAIL],
    ['son rendu de compatibilité', `${DIR}/fond_3f2b0c1e_h264.mp4`],
    ['une piste dérivée', `translated/${PIECE}_en.mp3`],
  ])('%s se lit par lecteur, et se revalide à chaque usage', async (_label, key) => {
    expect(await verdictOf([row()], [], key)).toEqual(ONLY_BACKGROUND);
  });

  it.each([['bascule posée', true], ['pendant la transition', false]])('%s : son adresse nue est refusée, et ne compte pas dans la mesure', async (_label, enforced) => {
    expect(await admission([row()], [], enforced)).toBe('refuse');
    expect(mockInfo).not.toHaveBeenCalled();
  });

  it('un message qui le portait et qui n’est plus ne lui rend pas son adresse nue', async () => {
    const pieces = [row(), row({ id: OTHER_PIECE, messageId: MESSAGE, wallpaperConversationId: null })];
    expect(await verdictOf(pieces, [sent({ deletedAt: NOW })])).toEqual(ONLY_BACKGROUND);
    expect(await admission(pieces, [sent({ deletedAt: NOW })], false)).toBe('refuse');
  });

  it('par identifiant, il se revalide à chaque usage', async () => {
    expect(await resolveAttachmentByIdCacheControl(PIECE, backgroundPrisma({ pieces: [row()] }) as never, NOW)).toBe(EPHEMERAL_ATTACHMENT_CACHE);
  });
});

describe('ce qui ne change pas', () => {
  it.each([['à null', null], ['jamais écrite', undefined]])('un envoi en cours, marque %s, garde son adresse nue et son cache', async (_label, wallpaperConversationId) => {
    const pieces = [row({ wallpaperConversationId })];
    expect(await verdictOf(pieces)).toEqual({ kind: 'serve', cacheControl: ORDINARY_ATTACHMENT_CACHE, readerBound: false });
    expect(await admission(pieces, [], true)).toBe('serve');
    expect(await resolveAttachmentByIdCacheControl(PIECE, backgroundPrisma({ pieces }) as never, NOW)).toBe(ORDINARY_ATTACHMENT_BY_ID_CACHE);
  });

  it('un fond parti dans un message suit ce message', async () => {
    expect(await verdictOf([row({ messageId: MESSAGE })], [sent()])).toEqual({ kind: 'serve', cacheControl: ORDINARY_ATTACHMENT_CACHE, readerBound: false });
    expect(await verdictOf([row({ messageId: MESSAGE })], [sent({ deletedAt: NOW })])).toEqual({ kind: 'gone' });
  });

  it('des octets qu’un message vivant partage gardent l’adresse nue de ses lecteurs, sans cache long', async () => {
    const pieces = [row(), row({ id: OTHER_PIECE, messageId: MESSAGE, wallpaperConversationId: null })];
    expect(await verdictOf(pieces, [sent()])).toEqual({ kind: 'serve', cacheControl: EPHEMERAL_ATTACHMENT_CACHE, readerBound: false });
    expect(await admission(pieces, [sent()], true)).toBe('serve');
  });
});
