import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { decodeMessage } from '@/lib/api/decode';
import type { Attachment, Message } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { Bubble } from '@/components/bubble';

import { carriesExternalOrigin } from './content-origin';
import { composeMessageLabel } from './message-a11y-label';

beforeAll(async () => {
  ensureHappyDomRegistered();
  await Promise.all((['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const).map((language) => loadInterfaceCatalog(language)));
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  document.documentElement.lang = 'fr';
});

const message = (partial: Record<string, unknown> = {}): Message =>
  ({
    id: 'm-origine',
    conversationId: 'c-origine',
    senderId: 'u-zoe',
    content: 'Le train a 20 min de retard',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 1,
    readCount: 0,
    reactionCount: 0,
    isEncrypted: false,
    translations: [],
    createdAt: new Date('2026-11-30T14:06:00.000Z'),
    timestamp: new Date('2026-11-30T14:06:00.000Z'),
    ...partial,
  }) as Message;

const piece = (partial: Partial<Attachment>): Attachment => ({ id: 'a1', mimeType: 'image/jpeg', ...partial }) as Attachment;

const placed = (m: Message): PlacedMessage => ({ message: m, head: true, tail: true, opensDay: null });

const render = (m: Message): string =>
  renderToStaticMarkup(
    <Bubble
      place={placed(m)}
      languages={['fr']}
      isGrouped
      viewerId="u-viewer"
      ephemeralDeadline={{ state: 'none' }}
      onJumpToMessage={() => {}}
      onPickLanguage={() => {}}
    />,
  );

describe('ce qui vient d’ailleurs se reconnaît, le direct reste nu (#21177)', () => {
  test('collé, importé et transféré sont externes, sur le texte comme sur une pièce', () => {
    expect(carriesExternalOrigin(message({ origin: 'pasted' }))).toBe(true);
    expect(carriesExternalOrigin(message({ origin: 'forwarded' }))).toBe(true);
    expect(carriesExternalOrigin(message({ origin: 'typed', attachments: [piece({ origin: 'imported' })] }))).toBe(true);
  });

  test('tapé, capturé ou sans origine ne portent rien', () => {
    expect(carriesExternalOrigin(message({ origin: 'typed' }))).toBe(false);
    expect(carriesExternalOrigin(message({ attachments: [piece({ origin: 'captured' })] }))).toBe(false);
    expect(carriesExternalOrigin(message())).toBe(false);
  });

  test('une origine inconnue vaut absente', () => {
    expect(carriesExternalOrigin(message({ origin: 'teleported', attachments: [piece({ origin: 'PASTED' })] }))).toBe(false);
  });
});

describe('le décodage de l’origine est tolérant (#21177)', () => {
  test('une valeur connue traverse, une valeur inconnue disparaît, le message reste lisible', () => {
    const decoded = decodeMessage(
      message({
        origin: 'teleported',
        attachments: [piece({ id: 'a1', origin: 'imported', audioKind: 'voice' }), piece({ id: 'a2', origin: 42 as unknown as string, audioKind: 'podcast' })],
      }),
    );
    expect('origin' in decoded).toBe(false);
    expect(decoded.attachments?.[0]?.origin).toBe('imported');
    expect(decoded.attachments?.[0]?.audioKind).toBe('voice');
    expect(decoded.attachments?.[1] !== undefined && 'origin' in decoded.attachments[1]).toBe(false);
    expect(decoded.attachments?.[1] !== undefined && 'audioKind' in decoded.attachments[1]).toBe(false);
    expect(decodeMessage(message({ origin: 'pasted' })).origin).toBe('pasted');
  });
});

describe('la bulle pose « ⇲ » à côté de l’heure, lue « Contenu externe » (#21177)', () => {
  test('un texte collé porte la marque, nommée pour le lecteur d’écran', () => {
    const html = render(message({ origin: 'pasted' }));
    expect(html).toContain('data-origin-mark="external"');
    expect(html).toContain('⇲');
    expect(html).toContain('aria-label="Contenu externe"');
  });

  test('un texte tapé et un message d’avant la version ne portent aucune marque', () => {
    expect(render(message({ origin: 'typed' }))).not.toContain('data-origin-mark');
    expect(render(message())).not.toContain('data-origin-mark');
  });

  test('le transfert garde sa ligne « Transféré » en plus de la marque', () => {
    const html = render(message({ origin: 'forwarded', forwardedFromId: 'm-source' }));
    expect(html).toContain('data-origin-mark="external"');
    expect(html).toContain('Transféré');
  });

  test('le libellé suit la langue d’interface', () => {
    document.documentElement.lang = 'en';
    expect(render(message({ origin: 'imported' }))).toContain('aria-label="External content"');
  });
});

describe('la rangée se prononce « contenu externe » (#21177)', () => {
  const label = (m: Message, language: 'fr' | 'ar' = 'fr') =>
    composeMessageLabel({ message: m, isMine: false, servedText: m.content, delivery: null, protection: 'standard', language });

  test('collé : le segment suit l’heure ; tapé : rien', () => {
    expect(label(message({ origin: 'pasted' }))).toContain('contenu externe');
    expect(label(message({ origin: 'typed' }))).not.toContain('externe');
    expect(label(message())).not.toContain('externe');
  });

  test('en arabe, le mot vient du catalogue', () => {
    expect(label(message({ origin: 'imported' }), 'ar')).toContain('محتوى خارجي');
  });
});
