/**
 * #26334 — le minuteur d'un message direct, de l'envoi à l'échéance, par le vrai
 * gel de réception : il part quand le pair a reçu, au plus tard 30 jours après
 * l'envoi, et le message vit alors la durée choisie, ENTIÈRE.
 *
 * @jest-environment node
 */
import { servedMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import { freezeMessageStatus } from '../../../services/messaging/freezeMessageStatus';
import { lifetimeAtSend, startLifetimesNobodyAwaits } from '../../../services/messaging/messageLifetime';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { findManyIn, findUniqueIn, matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { startsTimersIn } from './fixtures';

const SENT = new Date('2026-12-24T10:00:00.000Z');
const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
const YEAR = 365 * DAY;
const LONGEST = 5 * YEAR;
const at = (seconds: number) => new Date(SENT.getTime() + seconds * 1000);

type Row = MongoDocument;

/** Les bornes que le double n'évalue pas, vraies de toute ligne de ce monde : une directe réglée, un message à durée. */
const evaluable = ({ conversation: _setting, lifetimeSeconds: _duration, ...where }: Row): Row => where;

const updateManyOf = (rows: Row[]) => async ({ where, data }: { where: Row; data: Row }) => {
  const matched = rows.filter((row) => matchesMongoWhere(row, where));
  matched.forEach((row) => Object.assign(row, data));
  return { count: matched.length };
};

async function directMessage(lifetimeSeconds: number) {
  clearPrivacyPreferencesCache();
  const ghosts: string[] = [];
  const messages: Row[] = [];
  const entries: Row[] = [];
  const notifications: Row[] = [];
  const members: Row[] = [
    { id: 'p-awa', userId: 'u-awa', conversationId: 'c1', isActive: true },
    { id: 'p-bob', userId: 'u-bob', conversationId: 'c1', isActive: true },
  ];
  const readIn = (rows: Row[]) => (args: { where: Row }) => findManyIn(rows).findMany({ ...args, where: evaluable(args.where) });
  const prisma = {
    conversation: { findUnique: findUniqueIn([{ id: 'c1', type: 'direct', messageLifetimeSeconds: lifetimeSeconds }]) },
    participant: { findMany: readIn(members) },
    message: { findMany: readIn(messages) },
    $runCommandRaw: startsTimersIn(messages),
    messageStatusEntry: {
      findMany: findManyIn(entries).findMany,
      createMany: async ({ data }: { data: Row[] }) => { entries.push(...data); return { count: data.length }; },
      updateMany: updateManyOf(entries),
    },
    notification: { updateMany: updateManyOf(notifications) },
    userPreferences: { findMany: async () => ghosts.map((userId) => ({ userId, privacy: { showDeliveryReceipts: false } })) },
    userPreference: { findMany: async () => [] },
    userRelation: { findMany: async () => [] },
    friendRequest: { findMany: async () => [] },
    user: { findMany: async () => [], findUnique: async () => null },
  } as never;

  const stamp = await lifetimeAtSend(prisma, { conversationId: 'c1', senderId: 'p-awa', now: SENT });
  const message: Row = { id: 'm1', conversationId: 'c1', senderId: 'p-awa', createdAt: SENT, deletedAt: null, ...stamp };
  messages.push(message);
  const endsAt = message.lifetimeEndsAt as Date;
  notifications.push(
    { id: 'annonce', userId: 'u-bob', messageId: 'm1', expiresAt: endsAt },
    { id: 'reaction', userId: 'u-awa', messageId: 'm1', expiresAt: endsAt },
    { id: 'flamme', userId: 'u-bob', messageId: 'm1', expiresAt: at(1) },
    { id: 'autre message', userId: 'u-bob', messageId: 'm2', expiresAt: endsAt },
  );

  return {
    message,
    servedAt: (seconds: number) => servedMessageLifetime(message, at(seconds)).lifetimeEndsAt,
    notified: () => Object.fromEntries(notifications.map((row) => [row.id, row.expiresAt])),
    receivedAt: (seconds: number) =>
      freezeMessageStatus(prisma, { participantId: 'p-bob', conversationId: 'c1', since: null, at: at(seconds), field: 'deliveredAt', messageIds: ['m1'] }),
    peerBecomesGhostAt: async (seconds: number) => {
      ghosts.push('u-bob');
      clearPrivacyPreferencesCache();
      await startLifetimesNobodyAwaits(prisma, 'u-bob', at(seconds));
    },
  };
}

describe('une durée d’un an', () => {
  it('jamais reçu : le minuteur part 30 jours après l’envoi, le message vit encore un an entier', async () => {
    const sent = await directMessage(YEAR);
    expect(sent.message.lifetimeEndsAt).toEqual(at(30 * DAY + YEAR));
    expect(sent.servedAt(30 * DAY - 1)).toBeNull();
    expect(sent.servedAt(30 * DAY)).toEqual(at(30 * DAY + YEAR));
  });

  it('reçu le dixième jour : un an à partir de là', async () => {
    const sent = await directMessage(YEAR);
    await sent.receivedAt(10 * DAY);
    expect(sent.message.lifetimeEndsAt).toEqual(at(10 * DAY + YEAR));
    expect(sent.servedAt(10 * DAY)).toEqual(at(10 * DAY + YEAR));
  });

  it('reçu après 45 jours : le minuteur est déjà parti, la réception ne le repousse pas', async () => {
    const sent = await directMessage(YEAR);
    await sent.receivedAt(45 * DAY);
    expect(sent.message.lifetimeEndsAt).toEqual(at(30 * DAY + YEAR));
    expect(sent.servedAt(45 * DAY)).toEqual(at(30 * DAY + YEAR));
  });
});

describe('la plus longue, cinq ans', () => {
  it('cinq fois 365 jours, au plus tard comptés 30 jours après l’envoi', async () => {
    const sent = await directMessage(LONGEST);
    expect(sent.message.lifetimeEndsAt).toEqual(new Date('2032-01-22T10:00:00.000Z'));
    await sent.receivedAt(MINUTE);
    expect(sent.message.lifetimeEndsAt).toEqual(new Date('2031-12-23T10:01:00.000Z'));
    expect(sent.servedAt(LONGEST)).toEqual(new Date('2031-12-23T10:01:00.000Z'));
  });
});

describe('une durée d’une minute', () => {
  it('reçu cinq secondes après l’envoi : la minute part de la réception', async () => {
    const sent = await directMessage(MINUTE);
    await sent.receivedAt(5);
    expect(sent.message.lifetimeEndsAt).toEqual(at(5 + MINUTE));
  });

  it('une seconde réception ne repousse rien', async () => {
    const sent = await directMessage(MINUTE);
    await sent.receivedAt(5);
    await sent.receivedAt(20);
    expect(sent.message.lifetimeEndsAt).toEqual(at(5 + MINUTE));
  });
});

describe('les notifications du message', () => {
  it('s’arrêtent avec lui dès que le minuteur part — celle de l’auteur ne le dit pas', async () => {
    const sent = await directMessage(MINUTE);
    const before = sent.message.lifetimeEndsAt;
    await sent.receivedAt(5);
    expect(sent.notified()).toEqual({ annonce: at(5 + MINUTE), reaction: before, flamme: at(1), 'autre message': before });
  });

  it('de même quand le pair cesse de partager sa réception', async () => {
    const sent = await directMessage(MINUTE);
    const before = sent.message.lifetimeEndsAt;
    await sent.peerBecomesGhostAt(DAY);
    expect(sent.message.lifetimeEndsAt).toEqual(at(DAY + MINUTE));
    expect(sent.notified()).toEqual({ annonce: at(DAY + MINUTE), reaction: before, flamme: at(1), 'autre message': before });
  });

  it('une réception tardive ne les touche pas', async () => {
    const sent = await directMessage(YEAR);
    await sent.receivedAt(45 * DAY);
    expect(sent.notified()).toMatchObject({ annonce: at(30 * DAY + YEAR), flamme: at(1) });
  });
});
