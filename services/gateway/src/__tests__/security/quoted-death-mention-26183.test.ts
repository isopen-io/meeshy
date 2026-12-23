/**
 * #26183 — une réponse à un éphémère échu pour un lecteur est morte pour lui :
 * cette sortie ne lui en porte pas le texte. Lecture impossible ⇒ rien ne part.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { emitMentionCreated } from '../../socketio/emitMentionCreated';
import { NO_SEALED_QUOTE, UNRESOLVED_QUOTE, type SealedQuoteAudience } from '../../socketio/quotedEphemeralAudience';
import { reconcileEditedMentions } from '../../services/messaging/messageMentions';
import { CONV, REPLY, world, quoteOf, recorder, type World } from '../helpers/quoted-death-world';

describe('#26183 — la mention', () => {
  const mention = async (quote: SealedQuoteAudience) => {
    const wire = recorder();
    await emitMentionCreated({
      io: wire.io, prisma: world(), quote, newlyMentionedUserIds: ['u-dead', 'u-live'], messageId: REPLY, conversationId: CONV,
      editorUserId: 'u-author', content: 'secret', timestamp: new Date(),
    });
    return wire;
  };

  it('ne porte rien à qui le message cité est échu, et prévient les autres', async () => {
    const wire = await mention(await quoteOf(world()));
    expect([wire.reaches('u-dead'), wire.reaches('u-live')]).toEqual([false, true]);
  });

  it.each(['unreadable', 'truncated'] as const)('échéances %s : rien ne part', async (deadlines) => {
    expect((await mention(await quoteOf(world({ deadlines })))).emitted).toEqual([]);
  });

  it('une audience que l’appelant n’a pas résolue ne laisse rien partir', async () => {
    expect((await mention(UNRESOLVED_QUOTE)).emitted).toEqual([]);
    expect((await mention(NO_SEALED_QUOTE)).emitted).toHaveLength(2);
  });
});

describe('#26183 — la bannière d’une mention ajoutée par une modification', () => {
  const notify = async (deadlines: World['deadlines']) => {
    const failures: string[] = [];
    const batch = jest.fn(async (_userIds: readonly string[]) => 1);
    const prisma = world({ deadlines });
    await reconcileEditedMentions({
      prisma, quote: await quoteOf(prisma),
      mentionService: {
        extractMentions: () => ['u-dead', 'u-live'], extractMentionsWithParticipants: () => ['u-dead', 'u-live'],
        resolveUsernames: async () => new Map(['u-dead', 'u-live'].map((id) => [id, { id, username: id }])),
        validateMentionPermissions: async () => ({ validUserIds: ['u-dead', 'u-live'] }), createMentions: async () => undefined,
      },
      notificationService: { createMentionNotificationsBatch: batch },
      message: { id: REPLY, conversationId: CONV, senderId: 'p-author', expiresAt: null },
      content: 'secret @u-dead @u-live', editorUserId: 'u-author', onError: (error: unknown) => { failures.push(String(error)); },
    } as never);
    expect(failures).toEqual([]);
    return batch.mock.calls.flatMap(([userIds]) => userIds);
  };

  it('ne sonne pas chez qui le message cité est échu', async () => {
    expect(await notify('read')).toEqual(['u-live']);
  });

  it('échéances illisibles : ne sonne chez personne', async () => {
    expect(await notify('unreadable')).toEqual([]);
  });
});
