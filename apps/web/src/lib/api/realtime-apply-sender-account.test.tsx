import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'bun:test';

import type { SocketIOMessage } from '@meeshy/shared/types/socketio-events/message';

import { Bubble } from '@/components/bubble';
import { FocalRow } from '@/components/focal-row';

import { rawMessageFromSocket } from './realtime-apply';

/**
 * #24665 — L'AVATAR D'UN NOUVEAU VENU MÈNE À SON PROFIL DÈS SON PREMIER MESSAGE.
 *
 * La passerelle sert l'auteur de `message:new` à PLAT
 * (`buildSenderPayload`, `services/gateway/src/socketio/messageNewPayload.ts` :
 * `username` à la racine, aucun `user` imbriqué — contrat
 * `SocketIOMessageSender`). Le fil lit le pseudo sous `sender.user.username` :
 * sans repli, l'avatar et le nom d'un membre arrivé dans la conversation —
 * dont aucun message n'a jamais été lu par la liste REST — restaient MUETS
 * jusqu'au rechargement.
 */
const liveFromNewcomer = (sender: Record<string, unknown>): SocketIOMessage =>
  ({
    id: 'm-live',
    conversationId: 'c-1',
    senderId: 'p-newcomer',
    content: 'Salut tout le monde',
    originalLanguage: 'fr',
    messageType: 'text',
    createdAt: '2026-12-18T09:00:00.000Z',
    sender,
  }) as unknown as SocketIOMessage;

const NEWCOMER = { id: 'p-newcomer', displayName: 'Nouvelle Venue', type: 'user', userId: 'u-newcomer', username: 'nouvelle_venue' };

describe('message:new — le pseudo de l’auteur arrive là où le fil le lit (#24665)', () => {
  test('le pseudo servi à la racine est replié sous `sender.user.username`', () => {
    const message = rawMessageFromSocket(liveFromNewcomer(NEWCOMER));
    expect(message.sender?.user?.username).toBe('nouvelle_venue');
  });

  test('un invité garde son pseudo de session hors de toute adresse de profil', () => {
    const message = rawMessageFromSocket(liveFromNewcomer({ id: 'p-guest', displayName: 'Invité', type: 'anonymous', username: 'ano_x1' }));
    expect(message.sender?.user?.username).toBeUndefined();
  });

  test('bulles et rangée plate : l’avatar du nouveau venu est un lien vers son profil', () => {
    const message = rawMessageFromSocket(liveFromNewcomer(NEWCOMER));
    const place = { message, head: true, tail: true, opensDay: null };
    const bubble = renderToStaticMarkup(
      <Bubble place={place} languages={['fr']} isGrouped viewerId="u-viewer" ephemeralDeadline={{ state: 'none' }} onJumpToMessage={() => {}} />,
    );
    const row = renderToStaticMarkup(
      <FocalRow mode="focal" group place={place} languages={['fr']} viewerId="u-viewer" ephemeralDeadline={{ state: 'none' }} onJumpToMessage={() => {}} />,
    );
    expect(bubble).toContain('/u/nouvelle_venue');
    expect(row).toContain('/u/nouvelle_venue');
  });
});
