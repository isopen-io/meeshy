import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { SocketIOMessage } from '@meeshy/shared/types/socketio-events';

import { Bubble } from '@/components/bubble';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { decodeMessage } from './decode';
import { rawMessageFromSocket } from './realtime-apply';

/**
 * L'ORIGINE D'UN MESSAGE REÇU EN DIRECT ARRIVE JUSQU'À LA BULLE (#21295).
 *
 * La passerelle sert `origin` sur `message:new` (`buildMessageNewPayload`),
 * mais `rawMessageFromSocket` énumère ce qu'il recopie et l'oubliait : un
 * texte collé reçu en direct entrait au cache sans origine, et « ⇲ » ne
 * paraissait qu'après un rechargement. La chaîne exercée est celle de la
 * production : trame → `rawMessageFromSocket` → `decodeMessage` → `<Bubble>`.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const frame = (partial: Record<string, unknown> = {}): SocketIOMessage =>
  ({
    id: 'm-direct',
    conversationId: 'c-direct',
    senderId: 'u-zoe',
    content: 'Recette 21180 live collé',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    createdAt: '2026-12-02T10:00:00.000Z',
    ...partial,
  }) as unknown as SocketIOMessage;

const received = (partial: Record<string, unknown> = {}) => decodeMessage(rawMessageFromSocket(frame(partial)));

const render = (partial: Record<string, unknown> = {}): string =>
  renderToStaticMarkup(
    <Bubble
      place={{ message: received(partial), head: true, tail: true, opensDay: null }}
      languages={['fr']}
      isGrouped
      viewerId="u-viewer"
      ephemeralDeadline={{ state: 'none' }}
      onJumpToMessage={() => {}}
      onPickLanguage={() => {}}
    />,
  );

describe('message:new garde l’origine du texte (#21295)', () => {
  test('un texte collé reçu en direct porte « ⇲ », lu « Contenu externe »', () => {
    const html = render({ origin: 'pasted' });
    expect(html).toContain('data-origin-mark="external"');
    expect(html).toContain('⇲');
    expect(html).toContain('aria-label="Contenu externe"');
  });

  test('un transfert reçu en direct porte la marque', () => {
    expect(render({ origin: 'forwarded', forwardedFromId: 'm-source' })).toContain('data-origin-mark="external"');
  });

  test('un texte tapé reçu en direct reste nu', () => {
    expect(received({ origin: 'typed' }).origin).toBe('typed');
    expect(render({ origin: 'typed' })).not.toContain('data-origin-mark');
  });

  test('sans origine, ou avec une origine inconnue, rien n’est inventé', () => {
    expect('origin' in received()).toBe(false);
    expect('origin' in received({ origin: 'teleported' })).toBe(false);
    expect(render({ origin: 'teleported' })).not.toContain('data-origin-mark');
  });

  test('l’origine, la nature et l’appel d’une pièce traversent à côté de celle du texte', () => {
    const message = received({
      origin: 'pasted',
      attachments: [{ id: 'a1', mimeType: 'audio/mp4', fileUrl: 'v.m4a', origin: 'captured', audioKind: 'voicemail', voicemailCallId: '6b0f9bcbfb94e43baf489723' }],
    });
    expect(message.origin).toBe('pasted');
    expect(message.attachments?.[0]).toMatchObject({ origin: 'captured', audioKind: 'voicemail', voicemailCallId: '6b0f9bcbfb94e43baf489723' });
  });
});
