/**
 * #26183 — une réponse à un éphémère échu pour un lecteur est morte pour lui :
 * cette sortie ne lui en porte pas le texte. Lecture impossible ⇒ rien ne part.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { messageReadership, messageTextReadership } from '../../socketio/editedAudience';
import { emitAttachmentUpdated } from '../../socketio/emitAttachmentUpdated';
import { flooredAudience } from '../../socketio/flooredAudience';
import { CONV, REPLY, ORDINARY, world, recorder, type World } from '../helpers/quoted-death-world';

describe('#26183 — transcription, traduction audio, pièce enrichie', () => {
  it('le lectorat du TEXTE écarte ceux pour qui le message cité est échu ; celui d’une modification les garde, elle leur part vide', async () => {
    const text = await messageTextReadership(world(), CONV, REPLY);
    expect(text).toMatchObject({ kind: 'readers', excludedQueueKeys: new Set(['u-dead', 'p-guest']) });
    expect(await messageReadership(world(), CONV, REPLY)).toEqual({ kind: 'room' });
    expect(await messageTextReadership(world(), CONV, ORDINARY)).toEqual({ kind: 'room' });
  });

  it('échéances illisibles : le lectorat est inconnu, et la transcription se tait', async () => {
    expect(await messageTextReadership(world({ deadlines: 'unreadable' }), CONV, REPLY)).toEqual({ kind: 'unknown' });
    expect(await flooredAudience(world({ deadlines: 'unreadable' }), CONV, REPLY)).toEqual({ kind: 'unknown' });
  });

  it('ligne de la réponse illisible : on ne sait pas ce qu’elle cite, le lectorat est inconnu', async () => {
    expect(await messageTextReadership(world({ facts: 'unreadable' }), CONV, REPLY)).toEqual({ kind: 'unknown' });
  });

  it('la transcription d’une réponse n’atteint pas qui le message cité est échu', async () => {
    const audience = await flooredAudience(world(), CONV, REPLY);
    expect(JSON.stringify(audience, (_key, value) => (value instanceof Set ? [...value] : value))).toMatch(/u-dead/);
  });
});

describe('#26183 — la pièce enrichie', () => {
  const enrich = async (deadlines: World['deadlines']) => {
    const wire = recorder();
    const queued: string[] = [];
    await emitAttachmentUpdated({
      io: wire.io, prisma: world({ deadlines }), connectedUsers: new Map(), conversationId: CONV, messageId: REPLY,
      deliveryQueue: { enqueue: async (key: string) => { queued.push(key); } },
      attachment: { id: 'att', mimeType: 'audio/mp4', transcription: { text: 'secret' } },
    } as never);
    return { wire, queued: queued.sort() };
  };

  it('ne part ni en direct ni en file à qui le message cité est échu', async () => {
    const { wire, queued } = await enrich('read');
    expect(['u-dead', 'p-guest', 'u-live'].map(wire.reaches)).toEqual([false, false, true]);
    expect(queued).toEqual(['u-author', 'u-live']);
  });

  it('échéances illisibles : rien ne part', async () => {
    const { wire, queued } = await enrich('unreadable');
    expect([wire.emitted, queued]).toEqual([[], []]);
  });
});
