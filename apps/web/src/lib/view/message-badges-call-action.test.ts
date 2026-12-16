import { describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';

import { composeMessageLabel } from './message-a11y-label';
import { systemRowOf, systemRowText } from './message-badges';

/* L'ACTION FAITE PENDANT UN APPEL (#24124) — la passerelle pose
   `metadata.kind = 'call-action'` et un repli FRANÇAIS dans `content`. La
   rangée se compose chez le lecteur, dans SA langue, et la capture d'écran ne
   se confond jamais avec l'enregistrement d'écran (#24123). */

const message = (action: string, partial: Partial<Message> = {}): Message =>
  ({
    id: 'm-call-action',
    conversationId: 'c-a',
    senderId: 'p-karim',
    content: 'Karim a fait une capture d’écran de l’appel',
    originalLanguage: 'fr',
    messageType: 'system',
    messageSource: 'system',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 0,
    readCount: 0,
    reactionCount: 0,
    isEncrypted: false,
    translations: [],
    createdAt: new Date('2026-12-16T09:00:00.000Z'),
    metadata: { kind: 'call-action', actor: { participantId: 'p-karim', displayName: 'Karim' }, action, callId: 'call-1' },
    ...partial,
  }) as Message;

describe('la rangée d’une action d’appel (#24124)', () => {
  test('se lit comme un avis d’action d’appel, jamais comme le repli français', () => {
    const row = systemRowOf(message('screenshot'));
    expect(row?.kind).toBe('callAction');
  });

  test('se dit dans la langue du lecteur', () => {
    const row = systemRowOf(message('screen-recording'));
    expect(row === null ? null : systemRowText(row, 'en')).toBe('Karim started a screen recording of the call');
    expect(row === null ? null : systemRowText(row, 'fr')).toBe('Karim a lancé un enregistrement d’écran de l’appel');
  });

  test('distingue la capture d’écran de l’enregistrement d’écran', () => {
    const screenshot = systemRowOf(message('screenshot'));
    const recording = systemRowOf(message('screen-recording'));
    expect(screenshot === null || recording === null ? null : systemRowText(screenshot, 'fr')).not.toBe(recording === null ? null : systemRowText(recording, 'fr'));
  });

  test('une action inconnue retombe sur le texte servi', () => {
    expect(systemRowOf(message('teleport'))).toEqual({ kind: 'notice', text: 'Karim a fait une capture d’écran de l’appel' });
  });

  test('le lecteur d’écran entend la même phrase', () => {
    const label = composeMessageLabel({ message: message('screen-share'), isMine: false, servedText: '', delivery: null, protection: 'standard', language: 'fr' });
    expect(label).toContain('Karim a partagé son écran');
  });
});
