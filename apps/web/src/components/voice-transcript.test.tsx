import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { LONG_TRANSCRIPT_THRESHOLD } from '@meeshy/shared/utils/voice-transcript';

import { messagesOf } from '@/lib/api/fixtures';
import { MEDIA_CONVERSATION_ID, MEDIA_VOICE_EN_WITNESS_ID } from '@/lib/api/fixtures-media';
import type { Attachment, Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { audioCarryStore, publishCarriedPlayback } from '@/lib/view/audio-carry';
import { MessageTranslationContext, type MessageTranslationHost } from '@/lib/view/message-translation';
import { UnfoldStoreContext, createUnfoldStore } from '@/lib/view/unfold-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';

import { Attachments } from './attachment-blocks';

/** LES LANGUES D'UN VOCAL ET SA TRANSCRIPTION DÉPLIANTE (#26780). */

isolateInterfaceLanguage();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  document.documentElement.lang = 'fr';
  await loadInterfaceCatalog('fr');
});
afterEach(() => {
  mounter.unmountAll();
  audioCarryStore.setState({ carried: null, serial: 0, live: null });
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const message = (): Message => {
  const found = messagesOf(MEDIA_CONVERSATION_ID).find((m) => m.id === MEDIA_VOICE_EN_WITNESS_ID);
  if (found === undefined) throw new Error('témoin introuvable');
  return found;
};
const voice = (patch: Partial<Attachment> = {}): Attachment => {
  const piece = message().attachments?.[0];
  if (piece === undefined) throw new Error('vocal introuvable');
  return { ...piece, ...patch };
};
/** Le vocal anglais du jeu de témoins, sans aucune traduction. */
const untranslated = (patch: Partial<Attachment> = {}): Attachment => {
  const { translations: _translations, ...bare } = voice(patch);
  return bare;
};

const SENTENCE = 'Alors voilà, je voulais te raconter ma journée.';
const spoken = (count: number, language = 'en') => ({
  type: 'audio' as const,
  transcribedText: Array.from({ length: count }, () => SENTENCE).join(' '),
  language,
  confidence: 0.9,
  source: 'whisper' as const,
  segments: Array.from({ length: count }, (_, i) => ({ startMs: i * 1000, endMs: (i + 1) * 1000, text: SENTENCE })),
});
const long = (patch: Partial<Attachment> = {}): Attachment => untranslated({ transcription: spoken(12), ...patch } as Partial<Attachment>);

type Shown = { readonly language: string };
const hostOf = (shown: Shown[]): MessageTranslationHost =>
  ({ interfaceLanguage: 'fr', readerLanguages: ['fr'], canRequest: () => true, isOnline: true, hasAccount: true, explore: () => {}, show: (_message: Message, language: string) => shown.push({ language }) }) as unknown as MessageTranslationHost;

const bubble = ({ piece, displayLanguage, shown = [], inThread = true }: { readonly piece: Attachment; readonly displayLanguage?: string; readonly shown?: Shown[]; readonly inThread?: boolean }) => {
  const node = (
    <Attachments
      attachments={[piece]}
      languages={['fr', 'en']}
      fallbackLanguage="en"
      mediaFrame="box"
      {...(inThread ? { message: { ...message(), attachments: [piece] } } : {})}
      {...(displayLanguage === undefined ? {} : { displayLanguage })}
    />
  );
  return <MessageTranslationContext.Provider value={inThread ? hostOf(shown) : null}>{node}</MessageTranslationContext.Provider>;
};

const transcriptOf = (host: ParentNode): string => (host.querySelector('[data-transcript]')?.textContent ?? '').trim();
const foldButton = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-voice-unfold]');
const flags = (host: ParentNode) => [...host.querySelectorAll<HTMLButtonElement>('[data-voice-language]')];

describe('une transcription longue se replie', () => {
  test('repliée, elle finit sur « … » et le bouton le dit', async () => {
    const host = await mounter.mount(bubble({ piece: long() }));
    expect(transcriptOf(host).endsWith('…')).toBe(true);
    expect(transcriptOf(host).length).toBeLessThanOrEqual(LONG_TRANSCRIPT_THRESHOLD + 1);
    expect(foldButton(host)?.getAttribute('aria-expanded')).toBe('false');
    expect(foldButton(host)?.getAttribute('aria-label')).toBe('Transcription complète');
    expect(foldButton(host)?.getAttribute('aria-controls')).toBe(host.querySelector('[data-transcript]')?.id ?? 'absent');
  });

  test('le même bouton déplie tout le texte, puis le replie', async () => {
    const host = await mounter.mount(bubble({ piece: long() }));
    const folded = transcriptOf(host);
    await mounter.click(foldButton(host));
    expect(transcriptOf(host).replace(/\s+/gu, ' ')).toBe(spoken(12).transcribedText);
    expect(foldButton(host)?.getAttribute('aria-expanded')).toBe('true');
    await mounter.click(foldButton(host));
    expect(transcriptOf(host)).toBe(folded);
  });

  test('sortie de l’écran puis revenue, elle reste comme on l’a laissée, et la rangée garde son haut', async () => {
    const unfolds = createUnfoldStore();
    const piece = long();
    const inOpenThread = () => <UnfoldStoreContext.Provider value={unfolds}>{bubble({ piece })}</UnfoldStoreContext.Provider>;
    const host = await mounter.mount(inOpenThread());
    await mounter.click(foldButton(host));
    expect(unfolds.releasesTopHold(message().id)).toBe(true);
    mounter.unmountAll();
    const again = await mounter.mount(inOpenThread());
    expect(foldButton(again)?.getAttribute('aria-expanded')).toBe('true');
    await mounter.click(foldButton(again));
    expect(foldButton(again)?.getAttribute('aria-expanded')).toBe('false');
    expect(unfolds.releasesTopHold(message().id)).toBe(false);
  });

  test('une transcription courte n’a pas de bouton', async () => {
    const host = await mounter.mount(bubble({ piece: untranslated({ transcription: spoken(2) } as Partial<Attachment>) }));
    expect(transcriptOf(host).endsWith('…')).toBe(false);
    expect(foldButton(host)).toBeNull();
  });

  test('hors du fil aussi, elle se replie', async () => {
    const host = await mounter.mount(bubble({ piece: long(), inThread: false }));
    expect(foldButton(host)).not.toBeNull();
  });

  test('changer de langue garde le dépliage', async () => {
    const piece = { ...long(), translations: { fr: { type: 'audio', transcription: spoken(12).transcribedText, url: '/fr.m4a', createdAt: '' } } } as Attachment;
    const host = await mounter.mount(bubble({ piece, displayLanguage: 'en' }));
    await mounter.click(foldButton(host));
    await mounter.rerender(host, bubble({ piece, displayLanguage: 'fr' }));
    expect(host.querySelector('audio')?.getAttribute('data-track-language')).toBe('fr');
    expect(foldButton(host)?.getAttribute('aria-expanded')).toBe('true');
    expect(transcriptOf(host).endsWith('…')).toBe(false);
  });
});

describe('les langues d’un vocal, en drapeaux sous sa transcription', () => {
  test('la langue parlée d’abord, puis ses pistes ; l’écoutée se dit sans la couleur', async () => {
    const host = await mounter.mount(bubble({ piece: voice(), displayLanguage: 'fr' }));
    expect(flags(host).map((flag) => [flag.dataset.voiceLanguage, flag.getAttribute('aria-pressed'), flag.getAttribute('aria-label')])).toEqual([
      ['en', 'false', 'Écouter en anglais'],
      ['de', 'false', 'Écouter en allemand'],
      ['fr', 'true', 'Écouter en français'],
    ]);
    expect(flags(host).map((flag) => flag.querySelector('[data-voice-language-mark]') !== null)).toEqual([false, false, true]);
    expect(host.querySelector('[data-voice-languages]')?.getAttribute('role')).toBe('group');
  });

  test('toucher un drapeau choisit cette langue pour ce message', async () => {
    const shown: Shown[] = [];
    const host = await mounter.mount(bubble({ piece: voice(), displayLanguage: 'fr', shown }));
    await mounter.click(flags(host)[0] ?? null);
    await mounter.click(flags(host)[1] ?? null);
    expect(shown).toEqual([{ language: 'en' }, { language: 'de' }]);
  });

  test('ils se posent sous la transcription, et restent quand il n’y en a pas', async () => {
    const host = await mounter.mount(bubble({ piece: voice() }));
    const row = host.querySelector('[data-voice-languages]');
    expect((host.querySelector('[data-transcript]')?.compareDocumentPosition(row as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const { transcription: _transcription, ...silent } = voice();
    const bare = await mounter.mount(bubble({ piece: silent as Attachment, displayLanguage: 'en' }));
    expect(bare.querySelector('[data-transcript]')).toBeNull();
    expect(flags(bare)).toHaveLength(3);
  });

  test('une seule langue, ou un vocal hors du fil : aucune rangée', async () => {
    expect(flags(await mounter.mount(bubble({ piece: untranslated() })))).toHaveLength(0);
    expect(flags(await mounter.mount(bubble({ piece: voice(), inThread: false })))).toHaveLength(0);
  });

  test('une langue sans piste à entendre ne s’offre pas ; sans drapeau connu, elle dit son code', async () => {
    const translations = {
      es: { type: 'audio', transcription: 'Hola equipo', url: '', createdAt: '' },
      xyz: { type: 'audio', transcription: 'Xx yy', url: '/xyz.m4a', createdAt: '' },
    };
    const host = await mounter.mount(bubble({ piece: voice({ translations } as Partial<Attachment>) }));
    expect(flags(host).map((flag) => flag.textContent)).toEqual(['🇬🇧', 'XYZ']);
  });

  test('le vocal que joue le mini-lecteur y cesse quand on choisit une autre langue', async () => {
    const piece = voice();
    const shown: Shown[] = [];
    const host = await mounter.mount(bubble({ piece, displayLanguage: 'fr', shown }));
    act(() => {
      audioCarryStore.setState({ carried: { attachment: piece, trackUrl: '/fr', trackLanguage: 'fr', positionMs: 0, rate: 1, title: null } });
      publishCarriedPlayback({ attachmentId: piece.id, trackLanguage: 'fr', status: 'playing', progress: 0, position: 0, duration: 12, rate: 1, element: null, toggle: () => {}, seek: () => {}, setRate: () => {} });
    });
    await mounter.click(flags(host)[0] ?? null);
    expect(audioCarryStore.getState().carried).toBeNull();
    expect(shown).toEqual([{ language: 'en' }]);
  });
});
