/**
 * PendingOriginalPushes (#14274) — l'issue d'un envoi d'origine soldé reste
 * capturable un court instant : un producteur externe qui a lu
 * `pushSent: false` avant le règlement, puis annonce après, retrouve
 * l'issue au lieu de perdre la révocation. La rétention est bornée :
 * passée, la capture retombe sur la lecture reçue.
 *
 * @jest-environment node
 */

jest.mock('../../../utils/logger-enhanced', () => ({
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn() },
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn() })) },
}));

import { describe, it, expect, jest } from '@jest/globals';
import { PendingOriginalPushes, SETTLED_ORIGINAL_PUSH_RETENTION_MS } from '../pendingOriginalPushes';

const USER_ID = '64a000000000000000000001';
const NOTIF_ID = '64d000000000000000000004';
const CONVERSATION_ID = '507f1f77bcf86cd799439021';

const stale = (pushSent = false) => ({
  id: NOTIF_ID,
  userId: USER_ID,
  conversationId: CONVERSATION_ID,
  type: 'new_message',
  pushSent,
});

describe('PendingOriginalPushes — issue soldée retenue (#14274)', () => {
  it('une capture après le règlement retrouve l’issue et la force sur la lecture périmée', async () => {
    const registry = new PendingOriginalPushes();
    const settle = registry.track(NOTIF_ID, USER_ID, CONVERSATION_ID, 'new_message');
    expect(settle).toBeDefined();

    settle?.(true);

    const captured = registry.capture([stale(false)]);
    expect(captured.size).toBe(1);
    await expect(registry.resolveRevoked([stale(false)], captured)).resolves.toEqual([stale(true)]);
  });

  it('une capture après un règlement en échec ne force pas `pushSent`', async () => {
    const registry = new PendingOriginalPushes();
    registry.track(NOTIF_ID, USER_ID, CONVERSATION_ID, 'new_message')?.(false);

    const captured = registry.capture([stale(false)]);
    await expect(registry.resolveRevoked([stale(false)], captured)).resolves.toEqual([stale(false)]);
  });

  it('une capture après la rétention retombe sur la lecture reçue', async () => {
    let now = 1_000;
    const registry = new PendingOriginalPushes(() => now);
    registry.track(NOTIF_ID, USER_ID, CONVERSATION_ID, 'new_message')?.(true);

    now += SETTLED_ORIGINAL_PUSH_RETENTION_MS;

    const captured = registry.capture([stale(false)]);
    expect(captured.size).toBe(0);
    await expect(registry.resolveRevoked([stale(false)], captured)).resolves.toEqual([stale(false)]);
  });

  it('une bannière soldée ne réapparaît pas dans `bannersFor`, qui ne voit que les envois en vol', () => {
    const registry = new PendingOriginalPushes();
    registry.track(NOTIF_ID, USER_ID, CONVERSATION_ID, 'new_message')?.(true);

    expect(registry.bannersFor(USER_ID, CONVERSATION_ID)).toEqual([]);
  });

  it('le règlement est idempotent : un second règlement ne change pas l’issue retenue', async () => {
    const registry = new PendingOriginalPushes();
    const settle = registry.track(NOTIF_ID, USER_ID, CONVERSATION_ID, 'new_message');
    settle?.(true);
    settle?.(false);

    const captured = registry.capture([stale(false)]);
    await expect(registry.resolveRevoked([stale(false)], captured)).resolves.toEqual([stale(true)]);
  });
});
