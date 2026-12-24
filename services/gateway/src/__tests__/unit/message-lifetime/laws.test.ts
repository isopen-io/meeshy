/**
 * #26334 — les lois partagées qui décident si un message est encore servi
 * tiennent TOUTES l'échéance de durée de vie, à la seconde.
 */
import { expectLifetimeFilter } from '../../helpers/lifetime-where';
import { carrierMessageStillServesBytes, carrierMessageStillServesWhere, CARRIER_LIFECYCLE_SELECT } from '../../../services/attachments/carrierMessageLifecycle';
import { MESSAGE_LIVENESS_SELECT, messageLivenessOf, messageLivenessRowOf } from '../../../services/messages/message-liveness';
import { openedByHistory, readerMayReadMessage, readerMayReadMessages, READER_VISIBLE_MESSAGE_SELECT } from '../../../services/messaging/messageReadAccess';
import { keepAliveForReader } from '../../../services/messaging/quoteCascade';
import { starredMessageVerdict } from '../../../services/messaging/messageStars/starredMessageVerdict';
import { mapMessageProtectionFields, MESSAGE_PROTECTION_SELECT } from '../../../routes/conversations/messageProtectionProjection';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const LATER = new Date('2026-12-24T10:00:01.000Z');

describe('message-liveness — push et file hors ligne', () => {
  it('un message échu est mort, à la seconde', () => {
    expect(messageLivenessOf({ lifetimeEndsAt: NOW }, NOW)).toEqual({ liveness: 'gone', cause: 'lifetime-ended' });
    expect(messageLivenessOf({ lifetimeEndsAt: LATER }, NOW)).toEqual({ liveness: 'live' });
  });

  it('la colonne est lue et recopiée', () => {
    expect(MESSAGE_LIVENESS_SELECT).toMatchObject({ lifetimeEndsAt: true });
    expect(messageLivenessRowOf({ lifetimeEndsAt: NOW }).lifetimeEndsAt).toBe(NOW);
  });
});

describe('carrierMessageLifecycle — les octets et les pièces listées', () => {
  it('ne rend plus d’octets à l’échéance', () => {
    expect(carrierMessageStillServesBytes({ lifetimeEndsAt: NOW }, NOW)).toBe(false);
    expect(carrierMessageStillServesBytes({ lifetimeEndsAt: LATER }, NOW)).toBe(true);
    expect(CARRIER_LIFECYCLE_SELECT).toMatchObject({ lifetimeEndsAt: true });
  });

  it('la forme requête exclut l’échu', () => {
    expectLifetimeFilter(carrierMessageStillServesWhere(new Date()));
  });
});

describe('messageReadAccess — le message seul et tout geste sur lui', () => {
  const participation = { id: 'p1', userId: 'u1', role: 'member', joinedAt: new Date(0), shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null };
  const prisma = {
    participant: { findFirst: async () => participation },
    conversationShareLink: { findUnique: async () => null },
    userMessageDeletion: { findMany: async () => [] },
    userConversationPreferences: { findFirst: async () => null, findUnique: async () => null, findMany: async () => [] },
  };
  const reader = { kind: 'user', userId: 'u1' } as const;
  const message = (lifetimeEndsAt: Date | null) =>
    ({ id: '507f1f77bcf86cd799439011', conversationId: 'c1', createdAt: new Date(1), deletedAt: null, lifetimeEndsAt });

  it('la forme unitaire refuse l’échu', async () => {
    const verdict = (row: ReturnType<typeof message>) =>
      readerMayReadMessage(prisma as never, { reader, message: row, now: NOW, whenHidingUnreadable: 'serve' });
    expect(await verdict(message(null))).toBe(true);
    expect(await verdict(message(LATER))).toBe(true);
    expect(await verdict(message(NOW))).toBe(false);
  });

  it('la forme ensembliste aussi', async () => {
    const read = await readerMayReadMessages(prisma as never, {
      reader, conversationId: 'c1', messages: [message(NOW), { ...message(LATER), id: 'vivant' }], now: NOW, whenHidingUnreadable: 'serve',
    });
    expect([...read]).toEqual(['vivant']);
    expect(READER_VISIBLE_MESSAGE_SELECT).toMatchObject({ lifetimeEndsAt: true });
  });

  it('la porte des gestes aussi', async () => {
    expect(await openedByHistory(prisma as never, reader, message(NOW), NOW)).toBeNull();
    expect(await openedByHistory(prisma as never, reader, message(LATER), NOW)).toMatchObject({ participantId: 'p1' });
  });
});

describe('quoteCascade — second verrou de toute page', () => {
  it('retire l’échu même si le `where` l’a laissé passer', async () => {
    const prisma = { message: { findMany: async () => [] }, messageStatusEntry: { findMany: async () => [] } };
    const rows = [{ id: 'echu', lifetimeEndsAt: NOW }, { id: 'vivant', lifetimeEndsAt: LATER }, { id: 'sans', lifetimeEndsAt: null }];
    const { alive } = await keepAliveForReader(prisma as never, rows, 'p1', NOW);
    expect(alive.map((row) => row.id)).toEqual(['vivant', 'sans']);
  });
});

describe('favoris', () => {
  const row = {
    id: 'm1', messageType: 'text', createdAt: new Date(0), deletedAt: null, expiresAt: null, ephemeralDuration: null,
    isViewOnce: false, isBlurred: false, isEncrypted: false, effectFlags: 0,
  };
  it('une étoile ne sert ni n’accepte un message échu', () => {
    expect(starredMessageVerdict({ ...row, lifetimeEndsAt: NOW }, { now: NOW, ephemeralReader: undefined })).toBe('gone');
    expect(starredMessageVerdict({ ...row, lifetimeEndsAt: LATER }, { now: NOW, ephemeralReader: undefined })).toBe('served');
  });
});

describe('ce que la page sert', () => {
  const line = { messageSource: 'user', lifetimeSeconds: 3600 };

  it('la durée et l’échéance, `null` tant que le minuteur n’est pas parti', () => {
    expect(MESSAGE_PROTECTION_SELECT).toMatchObject({ lifetimeSeconds: true, lifetimeStartedAt: true, lifetimeEndsAt: true });
    expect(mapMessageProtectionFields({ ...line, lifetimeStartedAt: NOW, lifetimeEndsAt: LATER }, undefined, true)).toMatchObject({ lifetimeSeconds: 3600, lifetimeEndsAt: LATER });
    const latest = new Date(Date.now() + 2 * 3600 * 1000);
    expect(mapMessageProtectionFields({ ...line, lifetimeStartedAt: null, lifetimeEndsAt: latest }, undefined, true)).toMatchObject({ lifetimeSeconds: 3600, lifetimeEndsAt: null });
    expect(JSON.stringify(mapMessageProtectionFields({ messageSource: 'user' }, undefined, true))).not.toContain('lifetime');
  });

  it('`null` aussi au lecteur à qui l’échéance n’est pas servie, ou dont le droit n’a pas été résolu', () => {
    const started = { ...line, lifetimeStartedAt: NOW, lifetimeEndsAt: LATER };
    expect(mapMessageProtectionFields(started, undefined, false)).toMatchObject({ lifetimeSeconds: 3600, lifetimeEndsAt: null });
    expect(mapMessageProtectionFields(started)).toMatchObject({ lifetimeSeconds: 3600, lifetimeEndsAt: null });
  });
});
