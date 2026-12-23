/**
 * #26199 — modifier une réponse ne réécrit ni ne réannonce la notification de
 * qui le message cité est échu. Échéances illisibles ⇒ aucune ne l'est. Le
 * texte d'avant en part dans tous les cas.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { reproduceEditedMessageNotifications } from '../../services/messaging/reproduceEditedMessageNotifications';
import { REPLY, ORDINARY, TO_ORDINARY, world, type World } from '../helpers/quoted-death-world';

const purge = (userId: string) => ({ id: `n-${userId}`, data: { context: { conversationId: 'c' } } });

describe('#26199 — la notification existante d’une réponse modifiée', () => {
  const edit = async (messageId: string, state: World = {}) => {
    const written: string[] = [];
    const purged: unknown[] = [];
    const stored: string[] = [];
    const announced: string[] = [];
    const line = (userId: string) => ({ id: `n-${userId}`, userId, type: 'new_message', content: 'avant', context: { conversationId: 'c', messageContent: 'secret', messageOriginalLanguage: 'fr', translatedContent: 'secret', translatedLanguage: 'en' }, metadata: { messagePreview: 'avant' } });
    const prisma = {
      ...(world(state) as object),
      notification: {
        findMany: jest.fn(async () => ['u-dead', 'u-live'].map(line)),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          if ('content' in data) written.push(where.id);
          else purged.push({ id: where.id, data });
          stored.push(JSON.stringify(data));
        }),
      },
    } as never;
    await reproduceEditedMessageNotifications(prisma, { messageId, content: 'nouveau texte' }, {
      announceNotificationsReproduced: async (rows: ReadonlyArray<{ userId: string }>) => { announced.push(...rows.map(({ userId }) => userId)); },
    } as never);
    expect(stored.filter((data) => data.includes('secret'))).toEqual([]);
    return { written, announced, purged };
  };

  it('ne touche que celle du lecteur pour qui le message cité vit encore', async () => {
    expect(await edit(REPLY)).toEqual({ written: ['n-u-live'], announced: ['u-live'], purged: [purge('u-dead')] });
  });

  it.each(['unreadable', 'truncated'] as const)('échéances « %s » : aucune n’est réécrite ni annoncée, le texte d’avant en part', async (deadlines) => {
    expect(await edit(REPLY, { deadlines })).toEqual({ written: [], announced: [], purged: [purge('u-dead'), purge('u-live')] });
  });

  it('l’auteur du message cité et une citation ordinaire gardent leur rafraîchissement', async () => {
    const all = { written: ['n-u-dead', 'n-u-live'], announced: ['u-dead', 'u-live'], purged: [] };
    expect(await edit(REPLY, { quotedAuthor: 'p-dead' })).toEqual(all);
    expect(await edit(TO_ORDINARY, { deadlines: 'unreadable' })).toEqual(all);
  });

  it('un message qui ne cite rien rafraîchit toutes ses notifications', async () => {
    expect(await edit(ORDINARY, { deadlines: 'unreadable' })).toEqual({ written: ['n-u-dead', 'n-u-live'], announced: ['u-dead', 'u-live'], purged: [] });
  });
});
