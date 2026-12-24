import { describe, expect, it } from 'vitest';

import vectors from '../../fixtures/message-lifetime.vectors.json';
import { composeConversationPreview } from '../conversation-preview';
import { formatMessageLifetime } from '../conversation-preview-strings';
import {
  isMessageLifetimeRunning,
  isMessageLifetimeSeconds,
  isWithinMessageLifetime,
  lifetimeEndsAfterReception,
  messageLifetimeAppliesTo,
  messageLifetimeAtSend,
  messageLifetimeParts,
  MESSAGE_LIFETIME_BOUNDS_SECONDS,
  MESSAGE_LIFETIME_PRESETS_SECONDS,
  servedMessageLifetime,
  servedMessageLifetimeFor,
  withinMessageLifetime,
} from '../message-lifetime';

const MINUTE = 60;
const HOUR = 3600;
const DAY = 24 * HOUR;
const YEAR = 365 * DAY;
const LONGEST = 5 * YEAR;
const sentAt = new Date('2026-12-24T10:00:00.000Z');
const after = (seconds: number) => new Date(sentAt.getTime() + seconds * 1000);
/** Le français colle le nombre à son unité par une espace insécable. */
const plainSpaces = (text: string) => text.replace(/\s/g, ' ');

describe('#26334 — les durées admises (vecteurs communs aux trois clients)', () => {
  it.each(vectors.admission)('$_label ($input s) : $expected', ({ input, expected }) => {
    expect(isMessageLifetimeSeconds(input)).toBe(expected);
  });

  it('refuse ce qui n’est pas un nombre fini', () => {
    for (const refused of [Number.NaN, Number.POSITIVE_INFINITY, '3600', true, [60], null, undefined]) {
      expect(isMessageLifetimeSeconds(refused)).toBe(false);
    }
  });

  it('les durées proposées et les bornes sont celles des vecteurs', () => {
    expect([...MESSAGE_LIFETIME_PRESETS_SECONDS]).toEqual(vectors.presetsSeconds);
    expect(MESSAGE_LIFETIME_PRESETS_SECONDS.every(isMessageLifetimeSeconds)).toBe(true);
    expect(MESSAGE_LIFETIME_BOUNDS_SECONDS).toEqual(vectors.bounds);
  });
});

describe('#26334 — comment une durée se dit (vecteurs communs aux trois clients)', () => {
  it.each(vectors.display)('$_label ($input min)', ({ input, expected }) => {
    expect(messageLifetimeParts(input)).toEqual(expected);
  });

  it('chaque durée proposée se dit en une seule unité, sans rien arrondir', () => {
    for (const seconds of MESSAGE_LIFETIME_PRESETS_SECONDS) {
      expect(messageLifetimeParts(seconds / 60)).toMatchObject({ parts: [expect.anything()], approximate: false });
    }
  });

  it.each([
    ['fr', 90 * MINUTE, '1 h 30 min'],
    ['fr', 7 * DAY, '7 jours'],
    ['fr', 100_000 * MINUTE, '≈ 2 mois 9 jours'],
    ['fr', DAY, '24 h'],
    ['fr', YEAR, '1 an'],
    ['fr', LONGEST, '5 ans'],
    ['en', 31 * DAY, '1 month 1 day'],
    ['es', 2 * DAY, '2 días'],
    ['pt', 30 * DAY, '1 mês'],
    ['de', 7 * DAY, '7 Tage'],
    ['it', 2 * 30 * DAY, '2 mesi'],
    ['ar', 7 * DAY, '7 أيام'],
  ])('dans la langue du lecteur (%s, %s s)', (language, seconds, text) => {
    expect(plainSpaces(formatMessageLifetime(language, seconds))).toBe(text);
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

  it('en directe, elle attend la réception : au plus tard 30 jours après l’envoi, puis la durée ENTIÈRE', () => {
    for (const lifetimeSeconds of [MINUTE, 7 * DAY, YEAR, LONGEST]) {
      expect(messageLifetimeAtSend({ conversationType: 'direct', lifetimeSeconds, sentAt, awaitsReception: true })).toEqual({
        lifetimeSeconds,
        lifetimeStartedAt: null,
        lifetimeEndsAt: after(30 * DAY + lifetimeSeconds),
      });
    }
  });

  it('la plus longue : cinq fois 365 jours, à la seconde', () => {
    const inGroup = messageLifetimeAtSend({ conversationType: 'group', lifetimeSeconds: LONGEST, sentAt, awaitsReception: false });
    expect(inGroup?.lifetimeEndsAt).toEqual(new Date('2031-12-23T10:00:00.000Z'));
    const waiting = messageLifetimeAtSend({ conversationType: 'direct', lifetimeSeconds: LONGEST, sentAt, awaitsReception: true });
    expect(waiting?.lifetimeEndsAt).toEqual(new Date('2032-01-22T10:00:00.000Z'));
  });

  it('en directe, sans personne à attendre, elle part de l’envoi', () => {
    expect(messageLifetimeAtSend({ conversationType: 'direct', lifetimeSeconds: DAY, sentAt, awaitsReception: false })).toEqual({
      lifetimeSeconds: DAY,
      lifetimeStartedAt: sentAt,
      lifetimeEndsAt: after(DAY),
    });
  });

  it('ne pose rien sans réglage, avec une valeur refusée, ni dans la conversation globale', () => {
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
    for (const lifetime of [MINUTE, HOUR]) {
      const row = { lifetimeEndsAt: after(lifetime) };
      expect(isWithinMessageLifetime(row, new Date(after(lifetime).getTime() - 1))).toBe(true);
      expect(isWithinMessageLifetime(row, after(lifetime))).toBe(false);
      expect(isWithinMessageLifetime(row, after(2 * lifetime))).toBe(false);
    }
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

describe('#26334 — ce que CE lecteur reçoit', () => {
  const written = { messageSource: 'user', lifetimeSeconds: HOUR };
  const running = { ...written, lifetimeStartedAt: sentAt, lifetimeEndsAt: after(HOUR) };
  const waiting = { ...written, lifetimeStartedAt: null, lifetimeEndsAt: after(30 * DAY + HOUR) };
  const readerAt = (now: Date) => ({ readsDeadline: true, now });

  it('l’échéance d’un minuteur qui court, à qui a le droit de la lire', () => {
    expect(servedMessageLifetimeFor(running, readerAt(sentAt))).toEqual({ lifetimeSeconds: HOUR, lifetimeEndsAt: after(HOUR) });
    expect(servedMessageLifetimeFor(waiting, readerAt(after(30 * DAY)))).toEqual({ lifetimeSeconds: HOUR, lifetimeEndsAt: after(30 * DAY + HOUR) });
  });

  it('`null` tant que la réception est attendue, et à qui n’a pas le droit de savoir quand l’autre a reçu', () => {
    expect(servedMessageLifetimeFor(waiting, readerAt(after(30 * DAY - 1)))).toEqual({ lifetimeSeconds: HOUR, lifetimeEndsAt: null });
    expect(servedMessageLifetimeFor(running, { readsDeadline: false, now: sentAt })).toEqual({ lifetimeSeconds: HOUR, lifetimeEndsAt: null });
    expect([30 * DAY - 1, 30 * DAY].map((seconds) => isMessageLifetimeRunning(waiting, after(seconds)))).toEqual([false, true]);
  });

  it('une ligne système ne dit sa durée que si son échéance se lit : réécrite, elle compterait depuis sa première réception', () => {
    const line = { messageSource: 'system' };
    expect(servedMessageLifetimeFor({ ...running, ...line }, readerAt(sentAt))).toEqual({ lifetimeSeconds: HOUR, lifetimeEndsAt: after(HOUR) });
    expect(servedMessageLifetimeFor({ ...waiting, ...line }, readerAt(sentAt))).toEqual({ lifetimeSeconds: null, lifetimeEndsAt: null });
    expect(servedMessageLifetimeFor({ ...running, ...line }, { readsDeadline: false, now: sentAt })).toEqual({ lifetimeSeconds: null, lifetimeEndsAt: null });
  });

  it('aucune clé sur un message sans durée', () => {
    expect(servedMessageLifetimeFor({ messageSource: 'system' }, readerAt(sentAt))).toEqual({});
    expect(servedMessageLifetimeFor({ messageSource: 'user', lifetimeSeconds: null, lifetimeEndsAt: null }, readerAt(sentAt))).toEqual({});
  });
});

describe('#26334 — ce qu’un client reçoit', () => {
  const waiting = { lifetimeSeconds: HOUR, lifetimeStartedAt: null, lifetimeEndsAt: after(30 * DAY + HOUR) };

  it('l’échéance dès que le minuteur court', () => {
    expect(servedMessageLifetime({ lifetimeSeconds: HOUR, lifetimeStartedAt: sentAt, lifetimeEndsAt: after(HOUR) }, sentAt)).toEqual({
      lifetimeSeconds: HOUR,
      lifetimeEndsAt: after(HOUR),
    });
  });

  it('`null` tant que la réception est attendue, puis la date : 30 jours après l’envoi, il est parti sans elle', () => {
    expect(servedMessageLifetime(waiting, after(30 * DAY - 1))).toEqual({ lifetimeSeconds: HOUR, lifetimeEndsAt: null });
    expect(servedMessageLifetime(waiting, after(30 * DAY))).toEqual({ lifetimeSeconds: HOUR, lifetimeEndsAt: after(30 * DAY + HOUR) });
    const iso = { ...waiting, lifetimeEndsAt: waiting.lifetimeEndsAt.toISOString() };
    expect(servedMessageLifetime(iso, after(30 * DAY))).toEqual({ lifetimeSeconds: HOUR, lifetimeEndsAt: iso.lifetimeEndsAt });
  });

  it('aucune clé sur un message sans durée', () => {
    expect(servedMessageLifetime({})).toEqual({});
    expect(servedMessageLifetime({ lifetimeSeconds: null, lifetimeEndsAt: null })).toEqual({});
  });

  it.each([
    [HOUR, 'fr', 'Awa a réglé la durée de vie sur 1 h'],
    [100_000 * MINUTE, 'fr', 'Awa a réglé la durée de vie sur ≈ 2 mois 9 jours'],
    [7 * DAY, 'en', 'Awa set the message lifetime to 7 days'],
    [0, 'en', 'Awa turned off the message lifetime'],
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
    expect(plainSpaces(line.segments.map((segment) => segment.text).join(''))).toBe(text);
  });
});
