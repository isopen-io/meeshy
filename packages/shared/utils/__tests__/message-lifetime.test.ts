import { describe, expect, it } from 'vitest';

import { composeConversationPreview } from '../conversation-preview';
import {
  isMessageLifetimeSeconds,
  isWithinMessageLifetime,
  lifetimeEndsAfterReception,
  messageLifetimeAppliesTo,
  messageLifetimeAtSend,
  MESSAGE_LIFETIME_SECONDS,
  servedMessageLifetime,
  withinMessageLifetime,
} from '../message-lifetime';

const HOUR = 3600;
const DAY = 24 * HOUR;
const sentAt = new Date('2026-12-24T10:00:00.000Z');
const after = (seconds: number) => new Date(sentAt.getTime() + seconds * 1000);

describe('#26334 — les durées admises', () => {
  it('sont 1 h, 24 h, 7 j, 30 j et 90 j, et rien d’autre', () => {
    expect([...MESSAGE_LIFETIME_SECONDS]).toEqual([HOUR, DAY, 7 * DAY, 30 * DAY, 90 * DAY]);
    expect(MESSAGE_LIFETIME_SECONDS.every(isMessageLifetimeSeconds)).toBe(true);
    for (const refused of [0, -HOUR, 60, 3601, Number.NaN, '3600', null, undefined]) {
      expect(isMessageLifetimeSeconds(refused)).toBe(false);
    }
  });
});

describe('#26334 — l’échéance posée à l’envoi', () => {
  it('en groupe, elle part de l’envoi, que quelqu’un attende ou non', () => {
    for (const conversationType of ['group', 'public', 'external']) {
      expect(messageLifetimeAtSend({ conversationType, lifetimeSeconds: HOUR, sentAt, awaitsReception: true })).toEqual({
        lifetimeSeconds: HOUR,
        lifetimeStartedAt: sentAt,
        lifetimeEndsAt: after(HOUR),
      });
    }
  });

  it('en directe, elle attend la réception, et s’arrête 30 jours après l’envoi si elle ne vient jamais', () => {
    for (const lifetimeSeconds of [HOUR, 90 * DAY]) {
      expect(messageLifetimeAtSend({ conversationType: 'direct', lifetimeSeconds, sentAt, awaitsReception: true })).toEqual({
        lifetimeSeconds,
        lifetimeStartedAt: null,
        lifetimeEndsAt: after(30 * DAY),
      });
    }
  });

  it('en directe, sans personne à attendre, elle part de l’envoi', () => {
    expect(messageLifetimeAtSend({ conversationType: 'direct', lifetimeSeconds: DAY, sentAt, awaitsReception: false })).toEqual({
      lifetimeSeconds: DAY,
      lifetimeStartedAt: sentAt,
      lifetimeEndsAt: after(DAY),
    });
  });

  it('ne pose rien sans réglage, avec une valeur hors liste, ni dans la conversation globale', () => {
    expect(messageLifetimeAtSend({ conversationType: 'group', lifetimeSeconds: null, sentAt, awaitsReception: false })).toBeNull();
    expect(messageLifetimeAtSend({ conversationType: 'group', lifetimeSeconds: 42, sentAt, awaitsReception: false })).toBeNull();
    expect(messageLifetimeAtSend({ conversationType: 'global', lifetimeSeconds: HOUR, sentAt, awaitsReception: false })).toBeNull();
    expect(messageLifetimeAppliesTo('global')).toBe(false);
    expect(messageLifetimeAppliesTo('direct')).toBe(true);
  });

  it('repart de la réception pour la durée gravée avec le message', () => {
    expect(lifetimeEndsAfterReception({ lifetimeSeconds: HOUR, receivedAt: after(5 * DAY) })).toEqual(after(5 * DAY + HOUR));
  });
});

describe('#26334 — « encore servi à l’instant t »', () => {
  it('à la seconde : servi avant l’échéance, plus à l’échéance', () => {
    const row = { lifetimeEndsAt: after(HOUR) };
    expect(isWithinMessageLifetime(row, new Date(after(HOUR).getTime() - 1))).toBe(true);
    expect(isWithinMessageLifetime(row, after(HOUR))).toBe(false);
    expect(isWithinMessageLifetime(row, after(2 * HOUR))).toBe(false);
  });

  it('un message sans échéance reste servi ; une échéance ISO se compare ; une échéance illisible se tait', () => {
    expect(isWithinMessageLifetime({}, sentAt)).toBe(true);
    expect(isWithinMessageLifetime({ lifetimeEndsAt: null }, sentAt)).toBe(true);
    expect(isWithinMessageLifetime({ lifetimeEndsAt: after(HOUR).toISOString() }, after(HOUR))).toBe(false);
    expect(isWithinMessageLifetime({ lifetimeEndsAt: after(HOUR).toISOString() }, sentAt)).toBe(true);
    expect(isWithinMessageLifetime({ lifetimeEndsAt: 'demain' }, sentAt)).toBe(false);
  });
});

describe('#26334 — le filtre Prisma', () => {
  it('apparie l’absence, le nul et l’avenir, par des branches positives', () => {
    const where = withinMessageLifetime({ conversationId: 'c1', deletedAt: null }, sentAt);
    expect(where).toEqual({
      conversationId: 'c1',
      deletedAt: null,
      AND: [{ OR: [{ lifetimeEndsAt: { isSet: false } }, { lifetimeEndsAt: null }, { lifetimeEndsAt: { gt: sentAt } }] }],
    });
    expect(JSON.stringify(where)).not.toMatch(/"not|NOT/i);
  });

  it('s’ajoute aux conditions de l’appelant sans en perdre une', () => {
    const one = withinMessageLifetime({ OR: [{ id: 'a' }], AND: { senderId: 's' } }, sentAt);
    expect(one.OR).toEqual([{ id: 'a' }]);
    expect(one.AND).toHaveLength(2);
    expect(one.AND[0]).toEqual({ senderId: 's' });
    const many = withinMessageLifetime({ AND: [{ id: 'a' }, { id: 'b' }] }, sentAt);
    expect(many.AND).toHaveLength(3);
  });
});

describe('#26334 — ce qu’un client reçoit', () => {
  it('l’échéance se tait tant que la réception est attendue, le plafond de 30 jours ne sort pas', () => {
    expect(servedMessageLifetime({ lifetimeSeconds: HOUR, lifetimeStartedAt: null, lifetimeEndsAt: after(30 * DAY) })).toEqual({
      lifetimeSeconds: HOUR,
      lifetimeEndsAt: null,
    });
    expect(servedMessageLifetime({ lifetimeSeconds: HOUR, lifetimeStartedAt: sentAt, lifetimeEndsAt: after(HOUR) })).toEqual({
      lifetimeSeconds: HOUR,
      lifetimeEndsAt: after(HOUR),
    });
    expect(servedMessageLifetime({})).toEqual({});
    expect(servedMessageLifetime({ lifetimeSeconds: null, lifetimeEndsAt: null })).toEqual({});
  });

  it.each([
    [HOUR, 'fr', 'Awa : les messages s’effacent désormais après 1 h'],
    [DAY, 'fr', 'Awa : les messages s’effacent désormais après 24 h'],
    [7 * DAY, 'en', 'Awa: messages now disappear after 7 d'],
    [0, 'en', 'Awa turned off disappearing messages'],
  ])('la ligne de liste dit le réglage (%s, %s)', (seconds, language, text) => {
    const line = composeConversationPreview({
      viewerId: 'u1',
      language,
      conversationType: 'group',
      now: sentAt,
      lastMessage: {
        id: 'm1',
        senderId: 'u2',
        content: 'repli',
        messageType: 'system',
        createdAt: sentAt,
        systemEvent: { key: 'system.message-lifetime', params: { actor: 'Awa', seconds } },
      },
    } as never);
    expect(line.segments.map((segment) => segment.text).join('')).toBe(text);
  });
});
