/**
 * #26183 — une réponse à un éphémère échu pour un lecteur est morte pour lui :
 * cette sortie ne lui en porte pas le texte. Lecture impossible ⇒ rien ne part.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import { authorizeDrainedEntries } from '../../socketio/drainAuthorization';
import { readRepliesDeadForReader } from '../../services/messaging/quoteCascade';
import { floorRefusalIsProven } from '../../socketio/drainHistoryFloor';
import { CONV, REPLY, QUOTED, ORDINARY, TO_ORDINARY, DIED, LEFT_DOUBLE, world, type World } from '../helpers/quoted-death-world';

describe('#26183 — le rejeu au retour en ligne', () => {
  const entry = (messageId: string, eventType: string | undefined, payload: Record<string, unknown> = {}) =>
    ({ messageId, conversationId: CONV, ...(eventType ? { eventType } : {}), payload: { id: messageId, content: 'secret', ...payload } }) as unknown as QueuedMessagePayload;
  const drain = async (reader: { key: string; isAnonymous: boolean }, entries: QueuedMessagePayload[], state: World = {}) => {
    const { kept, flooredRefusals } = await authorizeDrainedEntries({ prisma: world(state), reader, entries });
    return { kept, refusals: flooredRefusals.map(({ reason }) => ({ reason, proven: floorRefusalIsProven(reason) })) };
  };
  const DEAD = { key: 'u-dead', isAnonymous: false };
  const TEXT_EVENTS = [undefined, 'edited', 'translation', 'attachment-updated', 'link-message'];

  it.each(TEXT_EVENTS)('une entrée `%s` ne se rejoue pas à qui le message cité est échu', async (eventType) => {
    const { kept, refusals } = await drain(DEAD, [entry(REPLY, eventType)]);
    expect(kept).toEqual([]);
    expect(refusals).toEqual([{ reason: 'quoted-message-died', proven: true }]);
  });

  it('un invité est jugé sur son propre participant', async () => {
    expect((await drain({ key: 'p-guest', isAnonymous: true }, [entry(REPLY, undefined)])).kept).toEqual([]);
  });

  it('les autres la reçoivent, comme un message ordinaire et un rappel', async () => {
    const reply = entry(REPLY, undefined);
    const ordinary = entry(ORDINARY, undefined);
    const recall = entry(REPLY, 'deleted');
    expect((await drain({ key: 'u-live', isAnonymous: false }, [reply])).kept).toEqual([reply]);
    expect((await drain(DEAD, [ordinary, reply, recall])).kept).toEqual([ordinary, recall]);
  });

  it('l’auteur du message cité garde la réponse', async () => {
    const reply = entry(REPLY, undefined);
    expect((await drain(DEAD, [reply], { quotedAuthor: 'p-dead' })).kept).toEqual([reply]);
  });

  it('une charge déjà scellée à l’enfilage part : elle annonce la mort sans rien porter', async () => {
    const sealed = entry(REPLY, 'edited', { content: '', attachments: [], replyToId: QUOTED, expiresAt: DIED.toISOString() });
    expect((await drain(DEAD, [sealed])).kept).toEqual([sealed]);
  });

  it('une charge vide et échue qui porte encore un sticker n’est pas scellée', async () => {
    const sticker = entry(REPLY, 'edited', { content: '', attachments: [], replyToId: QUOTED, expiresAt: DIED.toISOString(), sticker: { id: 's' } });
    expect((await drain(DEAD, [sticker])).kept).toEqual([]);
  });

  it('échéances illisibles : la réponse est retenue et sa conversation est à relire, le reste part', async () => {
    const ordinary = entry(ORDINARY, undefined);
    const innocent = entry(TO_ORDINARY, undefined);
    const { kept, refusals } = await drain(DEAD, [entry(REPLY, undefined), ordinary, innocent], { deadlines: 'unreadable' });
    expect(kept).toEqual([ordinary, innocent]);
    expect(refusals).toEqual([{ reason: 'quote-unreadable', proven: false }]);
  });

  it('participants du lecteur illisibles : la réponse est retenue et sa conversation est à relire, le reste part', async () => {
    const ordinary = entry(ORDINARY, undefined);
    const { kept, refusals } = await drain(DEAD, [entry(REPLY, undefined), ordinary], { readers: 'unreadable' });
    expect(kept).toEqual([ordinary]);
    expect(refusals).toEqual([{ reason: 'quote-unreadable', proven: false }]);
  });

  it('compte présent deux fois : une échéance portée par sa ligne quittée compte encore', async () => {
    const { kept, refusals } = await drain(DEAD, [entry(REPLY, undefined)], { alsoMembers: [LEFT_DOUBLE], diedFor: 'p-dead-left' });
    expect(kept).toEqual([]);
    expect(refusals).toEqual([{ reason: 'quoted-message-died', proven: true }]);
  });

  it('compte sans participant : aucune échéance n’est à lui, rien n’est inconnu ; l’appartenance l’écarte', async () => {
    const stranger = { key: 'u-stranger', isAnonymous: false };
    const read = await readRepliesDeadForReader(world(), [{ id: REPLY, replyToId: QUOTED }], stranger, new Date());
    expect([...read.dead, ...read.unproven]).toEqual([]);
    expect((await drain(stranger, [entry(REPLY, undefined)])).kept).toEqual([]);
  });

  it('ligne illisible : la charge dit ce qu’elle cite ; une traduction, qui ne le dit pas, est retenue', async () => {
    const ordinary = entry(ORDINARY, undefined);
    const translation = { ...entry(REPLY, 'translation'), payload: { messageId: REPLY, translations: [{ translatedContent: 'secret' }] } } as unknown as QueuedMessagePayload;
    const { kept, refusals } = await drain(DEAD, [entry(REPLY, undefined, { replyToId: QUOTED }), translation, ordinary], { facts: 'unreadable' });
    expect(kept).toEqual([ordinary]);
    expect(refusals.map(({ reason }) => reason)).toEqual(['quoted-message-died', 'quote-unreadable']);
  });
});
