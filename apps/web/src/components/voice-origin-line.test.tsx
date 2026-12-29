import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment, Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { dropCarriedAudio, publishCarriedPlayback } from '@/lib/view/audio-carry';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { WithTranslation } from '@/test-support/message-translation';

import { Bubble } from './bubble';
import MediaViewer from './media-viewer';

/** #26429, loi 7 — un vocal traduit s'écoute, et la voix qu'on entend se nomme tant qu'elle joue. */

const AT = new Date('2026-12-24T09:00:00.000Z');
const SPANISH = 'https://cdn.meeshy.me/es.m4a';
const FRENCH = 'https://cdn.meeshy.me/fr.m4a';

const voice = (track: { readonly cloned?: boolean } | null = {}): Attachment =>
  ({
    ...attachmentDefaults,
    id: 'a-1',
    messageId: 'm-1',
    fileName: 'voix.m4a',
    originalName: 'voix.m4a',
    mimeType: 'audio/mp4',
    fileSize: 4096,
    fileUrl: SPANISH,
    uploadedBy: 'u-lucia',
    duration: 12_000,
    transcription: { type: 'audio', text: 'Quedamos a las siete', language: 'es' },
    translations: track === null ? {} : { fr: { type: 'audio', transcription: 'On se voit à sept heures', url: FRENCH, createdAt: AT, ...track } },
  }) as unknown as Attachment;

const messageOf = (attachment: Attachment): Message =>
  ({
    id: 'm-1',
    conversationId: 'c-1',
    senderId: 'u-lucia',
    content: '',
    originalLanguage: 'es',
    messageType: 'audio',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 1,
    readCount: 1,
    reactionCount: 0,
    isEncrypted: false,
    createdAt: AT,
    timestamp: AT,
    translations: [],
    attachments: [attachment],
    sender: { id: 'p-lucia', conversationId: 'c-1', userId: 'u-lucia', displayName: 'Lucía Ortega', type: 'user', role: 'member', language: 'es', isActive: true, joinedAt: AT, isOnline: false },
  }) as unknown as Message;

const mounter = createActMounter();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});
afterEach(async () => {
  await mounter.unmountAll();
  dropCarriedAudio();
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const bubble = (attachment: Attachment, displayLanguage?: string) =>
  mounter.mount(
    <WithTranslation>
      <Bubble
        place={{ message: messageOf(attachment), head: true, tail: true, opensDay: null }}
        isGrouped
        viewerId="u-me"
        ephemeralDeadline={{ state: 'none' }}
        onJumpToMessage={() => {}}
        languages={[]}
        {...(displayLanguage === undefined ? {} : { displayLanguage })}
      />
    </WithTranslation>,
  );

const origin = (host: ParentNode): string | null => host.querySelector('[data-voice-origin]')?.textContent ?? null;
const heardFlag = (host: ParentNode): string | null => host.querySelector('[data-voice-language][aria-pressed="true"]')?.getAttribute('data-voice-language') ?? null;
const mark = (host: ParentNode): string => host.querySelector('[data-kit-translation-mark] button')?.getAttribute('aria-label') ?? '';
const say = (host: ParentNode, event: 'play' | 'pause') => act(() => void host.querySelector('audio')?.dispatchEvent(new Event(event)));

describe('sous un vocal, dans le fil', () => {
  test('la voix française n’existe pas encore : la marque la demande, « Écouter en français »', async () => {
    const host = await bubble(voice(null));
    expect(mark(host)).toBe('Écouter en français');
    expect(heardFlag(host)).toBeNull();
  });

  test('elle existe : les drapeaux du lecteur portent l’aller et le retour, la marque s’efface (#26779)', async () => {
    for (const [chosen, heard] of [[undefined, 'es'], ['fr', 'fr']] as const) {
      const host = await bubble(voice(), chosen);
      expect(mark(host)).toBe('');
      expect(heardFlag(host)).toBe(heard);
      await mounter.unmountAll();
    }
  });

  test('la voix clonée se nomme tant qu’elle joue, et plus à la pause', async () => {
    const host = await bubble(voice({ cloned: true }), 'fr');
    expect(origin(host)).toBeNull();
    say(host, 'play');
    expect(origin(host)).toBe('Voix clonée de Lucía, en français');
    say(host, 'pause');
    expect(origin(host)).toBeNull();
  });

  test('une piste qui n’est pas clonée se dit de synthèse', async () => {
    const host = await bubble(voice(), 'fr');
    say(host, 'play');
    expect(origin(host)).toBe('Voix de synthèse, en français');
  });

  test('la voix de l’auteur ne porte aucune ligne', async () => {
    const host = await bubble(voice({ cloned: true }));
    say(host, 'play');
    expect(origin(host)).toBeNull();
  });

  test('le mini-lecteur joue l’original : la bulle, repassée en français, ne l’annonce pas clonée', async () => {
    const host = await bubble(voice({ cloned: true }), 'fr');
    const playing = { attachmentId: 'a-1', status: 'playing', progress: 0, position: 0, duration: 12, rate: 1, element: null, toggle: () => {}, seek: () => {}, setRate: () => {} } as const;
    act(() => publishCarriedPlayback({ ...playing, trackLanguage: 'es' }));
    expect(origin(host)).toBeNull();
    act(() => publishCarriedPlayback({ ...playing, trackLanguage: 'fr' }));
    expect(origin(host)).toBe('Voix clonée de Lucía, en français');
  });
});

describe('dans le lecteur plein écran', () => {
  test('la voix clonée se nomme par son auteur pendant la lecture', async () => {
    const carrier = { caption: null, sender: { displayName: 'Lucía Ortega', avatarUrl: null }, sentAt: AT.toISOString() };
    await mounter.mount(<MediaViewer items={[voice({ cloned: true })]} startIndex={0} onClose={() => {}} languages={['fr']} fallbackLanguage="es" carrier={carrier} />);
    const page = () => document.body.querySelector('[data-viewer-audio="a-1"]');
    for (let tries = 0; tries < 100 && page() === null; tries += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    say(page() as ParentNode, 'play');
    expect(origin(page() as ParentNode)).toBe('Voix clonée de Lucía, en français');
    say(page() as ParentNode, 'pause');
    expect(origin(page() as ParentNode)).toBeNull();
  });
});
