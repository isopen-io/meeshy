/**
 * Le front du curseur tranche « rien n'a changé », pas l'horloge (#26650).
 *
 * Deux écritures dans la même milliseconde se confondaient : l'accusé
 * suivant, sans rien avoir figé, croyait l'écriture précédente à lui et se
 * diffusait. `snapshotCursorFront` lit le front AVANT l'écriture ;
 * `changedNothing` le compare au front d'après. L'horloge ne sert que de
 * repli quand aucun instantané n'a été pris.
 *
 * La diffusion est doublée : ce que le témoin juge, c'est le `unchanged`
 * que `announceReceipt` lui transmet, jamais la diffusion elle-même.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import {
  announceReceipt,
  snapshotCursorFront,
  type CursorFront,
  type WrittenReceipt,
} from '../../../routes/conversations/receipts-announcement';
import type { ReceiptContext } from '../../../routes/conversations/receipts-contracts';
import { broadcastReadStatus } from '../../../socketio/broadcastReadStatus';

jest.mock('../../../socketio/broadcastReadStatus', () => ({
  broadcastReadStatus: jest.fn(async () => undefined),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const broadcastMock = broadcastReadStatus as unknown as jest.Mock;

const CONVERSATION_ID = '507f1f77bcf86cd799439701';
const PARTICIPANT_ID = '507f1f77bcf86cd799439711';
const USER_ID = '507f1f77bcf86cd799439712';
const STARTED_AT = new Date('2026-12-30T10:00:00.000Z');
const BEFORE_START = new Date('2026-12-30T09:59:59.000Z');
const AFTER_START = new Date('2026-12-30T10:00:01.000Z');

type CursorRow = {
  readonly lastDeliveredAt: Date | null;
  readonly lastDeliveredMessageId: string | null;
  readonly lastReadAt: Date | null;
  readonly lastReadMessageId: string | null;
};

const row = (overrides: Partial<CursorRow> = {}): CursorRow => ({
  lastDeliveredAt: BEFORE_START,
  lastDeliveredMessageId: 'message-1',
  lastReadAt: null,
  lastReadMessageId: null,
  ...overrides,
});

const ctxFor = (findUnique: jest.Mock): ReceiptContext =>
  ({ prisma: { conversationReadCursor: { findUnique } }, io: () => null }) as unknown as ReceiptContext;

const receipt = (overrides: Partial<WrittenReceipt> = {}): WrittenReceipt => ({
  type: 'received',
  conversationId: CONVERSATION_ID,
  participantId: PARTICIPANT_ID,
  userId: USER_ID,
  isAnonymous: false,
  markedCount: 0,
  startedAt: STARTED_AT,
  ...overrides,
});

const unchangedSent = (): boolean | undefined =>
  (broadcastMock.mock.calls.at(-1)?.[1] as { unchanged?: boolean } | undefined)?.unchanged;

describe('snapshotCursorFront', () => {
  it('rend le front lu, champs absents en null', async () => {
    const ctx = ctxFor(jest.fn().mockResolvedValue(row({ lastDeliveredMessageId: null })));

    await expect(snapshotCursorFront(ctx, receipt())).resolves.toEqual({
      lastDeliveredAt: BEFORE_START,
      lastDeliveredMessageId: null,
      lastReadAt: null,
      lastReadMessageId: null,
    } satisfies CursorFront);
  });

  it('rend un front vide quand aucune ligne n’existe, undefined quand la lecture lève', async () => {
    await expect(snapshotCursorFront(ctxFor(jest.fn().mockResolvedValue(null)), receipt())).resolves.toEqual({
      lastDeliveredAt: null,
      lastDeliveredMessageId: null,
      lastReadAt: null,
      lastReadMessageId: null,
    });
    await expect(
      snapshotCursorFront(ctxFor(jest.fn().mockRejectedValue(new Error('base indisponible'))), receipt()),
    ).resolves.toBeUndefined();
  });
});

describe('announceReceipt — le front du curseur tranche', () => {
  beforeEach(() => {
    broadcastMock.mockClear();
  });

  it('front inchangé : silencieux, même si l’horloge du front est au départ', async () => {
    // Deux écritures dans la même milliseconde : le repli horloge verrait
    // `lastDeliveredAt >= startedAt` et se diffuserait à tort.
    const findUnique = jest.fn().mockResolvedValue(row({ lastDeliveredAt: STARTED_AT }));
    const ctx = ctxFor(findUnique);
    const cursorBefore = await snapshotCursorFront(ctx, receipt());

    await announceReceipt(ctx, receipt({ cursorBefore }));

    expect(findUnique).toHaveBeenCalledTimes(2);
    expect(unchangedSent()).toBe(true);
  });

  it('front déplacé : se diffuse, même si l’horloge du front est antérieure au départ', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce(row())
      .mockResolvedValue(row({ lastDeliveredMessageId: 'message-2' }));
    const ctx = ctxFor(findUnique);
    const cursorBefore = await snapshotCursorFront(ctx, receipt());

    await announceReceipt(ctx, receipt({ cursorBefore }));

    expect(unchangedSent()).toBe(false);
  });

  it('pour une lecture, le front de lecture seul déplacé se diffuse', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce(row())
      .mockResolvedValue(row({ lastReadAt: AFTER_START, lastReadMessageId: 'message-2' }));
    const ctx = ctxFor(findUnique);
    const cursorBefore = await snapshotCursorFront(ctx, receipt({ type: 'read' }));

    await announceReceipt(ctx, receipt({ type: 'read', cursorBefore }));

    expect(unchangedSent()).toBe(false);
  });

  it('front illisible après l’écriture : l’accusé se diffuse, comme avant', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce(row())
      .mockRejectedValue(new Error('base indisponible'));
    const ctx = ctxFor(findUnique);
    const cursorBefore = await snapshotCursorFront(ctx, receipt());

    await announceReceipt(ctx, receipt({ cursorBefore }));

    expect(unchangedSent()).toBe(false);
  });

  it('quelque chose figé : l’accusé ne relit pas le front', async () => {
    const findUnique = jest.fn().mockResolvedValue(row());
    const ctx = ctxFor(findUnique);
    const cursorBefore = await snapshotCursorFront(ctx, receipt());

    await announceReceipt(ctx, receipt({ markedCount: 1, cursorBefore }));

    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(unchangedSent()).toBe(false);
  });
});

describe('announceReceipt — repli horloge quand aucun instantané n’a été pris', () => {
  beforeEach(() => {
    broadcastMock.mockClear();
  });

  it('une horloge avancée depuis le départ : changé', async () => {
    const ctx = ctxFor(jest.fn().mockResolvedValue(row({ lastDeliveredAt: AFTER_START })));

    await announceReceipt(ctx, receipt());

    expect(unchangedSent()).toBe(false);
  });

  it('une horloge antérieure au départ : inchangé', async () => {
    const ctx = ctxFor(jest.fn().mockResolvedValue(row({ lastDeliveredAt: BEFORE_START })));

    await announceReceipt(ctx, receipt());

    expect(unchangedSent()).toBe(true);
  });

  it('pour une lecture, l’horloge de lecture seule compte', async () => {
    const ctx = ctxFor(jest.fn().mockResolvedValue(row({ lastDeliveredAt: BEFORE_START, lastReadAt: AFTER_START })));

    await announceReceipt(ctx, receipt({ type: 'read' }));

    expect(unchangedSent()).toBe(false);
  });
});
