/**
 * #26183 — une réponse à un éphémère échu pour un lecteur est morte pour lui :
 * cette sortie ne lui en porte pas le texte. Lecture impossible ⇒ rien ne part.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { deliverTextTranslation } from '../../socketio/deliverTextTranslation';
import type { OfflineParticipantQueueParams } from '../../socketio/offlineParticipantQueue';
import { REPLY, world, recorder, type World } from '../helpers/quoted-death-world';

describe('#26183 — la traduction', () => {
  const translate = async (deadlines: World['deadlines']) => {
    const wire = recorder();
    const queued: OfflineParticipantQueueParams[] = [];
    await deliverTextTranslation(
      {
        prisma: world({ deadlines }), io: wire.io, normalizeConversationId: async (id: string) => id,
        enqueueForOfflineParticipants: async (params: OfflineParticipantQueueParams) => { queued.push(params); }, stats: { translations_sent: 0, errors: 0 },
      } as never,
      { taskId: 't', targetLanguage: 'en', result: { messageId: REPLY, translatedText: 'secret', sourceLanguage: 'fr', confidenceScore: 0.9 } } as never,
    );
    return { wire, translations: wire.emitted.filter(({ event }) => event === SERVER_EVENTS.MESSAGE_TRANSLATION), queued };
  };

  it('ne part ni en direct ni en file à qui le message cité est échu, invité compris', async () => {
    const { wire, queued } = await translate('read');
    expect(['u-dead', 'p-guest', 'u-live', 'u-author'].map(wire.reaches)).toEqual([false, false, true, true]);
    expect([...queued[0]!.excludedQueueKeys!].sort()).toEqual(['p-guest', 'u-dead']);
  });

  it('échéances illisibles : ni direct, ni file', async () => {
    const { translations, queued } = await translate('unreadable');
    expect([translations, queued]).toEqual([[], []]);
  });
});
