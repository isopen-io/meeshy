import { act, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { TranslationFailureCode, TranslationRequest } from '@meeshy/shared/types/translation-request';
import { translationEntryKey, type TranslationPlace } from '@meeshy/shared/utils/translation-request-ledger';

import type { Message } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';
import type { MessageTranslationHost } from '@/lib/view/message-translation';
import { translationRequestStore } from '@/lib/translation/request-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { translationHostOf, WithTranslation, type TranslationGesture } from '@/test-support/message-translation';

import { IOS_ALIAS_PATH, loadIosSchemes, resolveColor, wcagContrastRatio } from '../../scripts/lib/glass-contrast.mjs';

import { Bubble } from './bubble';
import { FocalRow } from './focal-row';
import { useMessageTranslation, type MessageTranslation } from './message-translation-mark';

const AT = new Date('2026-12-24T09:00:00.000Z');
const translationInto = (targetLanguage: string, translatedContent: string) => ({ id: `t-${targetLanguage}`, messageId: 'm-1', targetLanguage, translatedContent, translationModel: 'medium', createdAt: AT });

const messageOf = (over: Partial<Message> = {}): Message =>
  ({
    id: 'm-1',
    conversationId: 'c-1',
    senderId: 'u-ana',
    content: 'See you tomorrow',
    originalLanguage: 'en',
    messageType: 'text',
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
    translations: [translationInto('fr', 'À demain')],
    sender: { id: 'p-ana', conversationId: 'c-1', userId: 'u-ana', displayName: 'Ana', type: 'user', role: 'member', language: 'en', isActive: true, joinedAt: AT, isOnline: false },
    ...over,
  }) as unknown as Message;

const NOTHING_SERVED: readonly string[] = [];
const placeOf = (message: Message, over: Partial<PlacedMessage> = {}): PlacedMessage => ({ message, head: true, tail: true, opensDay: null, ...over });

const SKINS: Readonly<Record<string, (place: PlacedMessage, extra: { readonly displayLanguage?: string; readonly languages: readonly string[] }) => ReactElement>> = {
  bulle: (place, extra) => <Bubble place={place} isGrouped viewerId="u-me" ephemeralDeadline={{ state: 'none' }} onJumpToMessage={() => {}} {...extra} />,
  focal: (place, extra) => <FocalRow mode="focal" place={place} viewerId="u-me" ephemeralDeadline={{ state: 'none' }} onJumpToMessage={() => {}} {...extra} />,
};

const mounter = createActMounter();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => translationRequestStore.bind('u-me'));
afterEach(async () => {
  await mounter.unmountAll();
  translationRequestStore.bind(null);
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

describe('une rangée ne se rend à nouveau que pour ses propres demandes (#26426)', () => {
  test('la demande d’un autre message ne la redessine pas, la sienne si', async () => {
    const message = messageOf({ translations: [] });
    const host = translationHostOf();
    const seen: (MessageTranslation | null)[] = [];
    function Probe() {
      seen.push(useMessageTranslation({ message, chosen: 'fr', languages: NOTHING_SERVED, isProtected: false }));
      return null;
    }
    await mounter.mount(
      <WithTranslation host={host}>
        <Probe />
      </WithTranslation>,
    );
    const rendered = seen.length;
    const ask = (id: string) => act(() => translationRequestStore.begin({ target: { kind: 'message', id }, language: 'fr', place: null, engine: 'meeshy', mayReachServer: true, now: AT.getTime() }));
    ask('m-autre');
    expect(seen.length).toBe(rendered);
    ask('m-1');
    expect(seen.length).toBe(rendered + 1);
    expect(seen.at(-1)?.action).toEqual({ action: 'translate', language: 'fr', state: 'pending' });
  });
});

describe('sur une bulle à soi, ce qui arrive à la traduction se lit à l’encre entière (#26426)', () => {
  const sheet = readFileSync(fileURLToPath(new URL('../styles/message-translation.css', import.meta.url)), 'utf8');
  const aliases = Object.fromEntries([...readFileSync(IOS_ALIAS_PATH, 'utf8').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]));
  type Rgba = ReturnType<typeof resolveColor>;
  const over = (top: Rgba, bottom: Rgba): Rgba => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const inkOnOwnBubble = (property: string): string => {
    const declared = new RegExp(`\\.translation-on-own-bubble\\s*\\{[^}]*?${property}:\\s*([^;]+);`).exec(sheet);
    if (declared?.[1] === undefined) throw new Error(`${property} n’est pas remise sur une bulle à soi`);
    return declared[1].trim();
  };
  const markUnder = async (message: Message) => {
    const node = SKINS.bulle?.(placeOf(message), { languages: NOTHING_SERVED });
    const host = await mounter.mount(<WithTranslation host={translationHostOf()}>{node}</WithTranslation>);
    return host.querySelector('[data-kit-translation-mark]');
  };

  test('la bulle à soi pose sa marque sous l’encre de la marque, la bulle reçue non', async () => {
    const mine = await markUnder(messageOf({ senderId: 'u-me' }));
    expect(mine).not.toBeNull();
    expect(mine?.closest('.translation-on-own-bubble')).not.toBeNull();
    await mounter.unmountAll();
    const received = await markUnder(messageOf());
    expect(received).not.toBeNull();
    expect(received?.closest('.translation-on-own-bubble')).toBeNull();
  });

  for (const [scheme, tokens] of Object.entries(loadIosSchemes()))
    test(`${scheme} : en cours, en attente, à retenter, indisponible y tiennent le contraste de l’encre posée sur la marque, plus que celle du pied`, () => {
      const vars = { ...aliases, ...tokens };
      const bubble = resolveColor('var(--color-bubble-mine)', vars);
      const against = (ink: Rgba): number => wcagContrastRatio(over(ink, bubble), bubble);
      const full = against(resolveColor('var(--color-ios-on-brand)', vars));
      expect(full).toBeGreaterThan(against(resolveColor('var(--color-meta-mine)', vars)));
      for (const property of ['--kit-translation-status-ink', '--kit-translation-error-ink']) expect(against(resolveColor(inkOnOwnBubble(property), vars))).toBe(full);
    });
});

for (const [skin, row] of Object.entries(SKINS))
  describe(`le drapeau de la langue sous un message — ${skin} (#26314, #26779)`, () => {
    const show = async (params: { readonly message?: Message; readonly chosen?: string; readonly host?: Partial<MessageTranslationHost>; readonly place?: Partial<PlacedMessage>; readonly languages?: readonly string[] } = {}) => {
      const journal: TranslationGesture[] = [];
      const node = row(placeOf(params.message ?? messageOf(), params.place), { languages: params.languages ?? NOTHING_SERVED, ...(params.chosen === undefined ? {} : { displayLanguage: params.chosen }) });
      const under = (over: Partial<MessageTranslationHost> = {}) => <WithTranslation host={translationHostOf(journal, { ...params.host, ...over })}>{node}</WithTranslation>;
      const host = await mounter.mount(under());
      const toggle = () => host.querySelector<HTMLButtonElement>('[data-kit-translation-mark] button');
      const said = () => toggle()?.getAttribute('aria-label');
      const hold = () => act(() => void toggle()?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
      return { host, journal, toggle, said, hold, network: (isOnline: boolean) => mounter.rerender(host, under({ isOnline })) };
    };
    const bare = () => messageOf({ translations: [] });
    const begin = (over: { readonly target?: TranslationRequest['target']; readonly place?: TranslationPlace | null } = {}) =>
      act(() => translationRequestStore.begin({ target: over.target ?? { kind: 'message', id: 'm-1' }, language: 'fr', place: over.place ?? null, engine: 'meeshy', mayReachServer: true, now: AT.getTime() }));
    const served = (over: Partial<TranslationRequest>): TranslationRequest => ({
      target: { kind: 'message', id: 'm-1' }, sourceLanguage: 'en', targetLanguage: 'fr', contentVersion: 'v1', engine: 'meeshy',
      stages: [{ kind: 'text', state: 'running' }], state: 'running', failure: null, requestedAt: AT.toISOString(), updatedAt: AT.toISOString(), ...over,
    });
    const failedWith = (failure: TranslationFailureCode, over: Partial<TranslationRequest> = {}): TranslationRequest =>
      served({ stages: [{ kind: 'text', state: 'failed', failure }], state: 'failed', failure, ...over });

    test('par défaut, l’original se lit et l’action propose la langue de l’interface', async () => {
      const { host, toggle, said } = await show();
      expect(host.textContent).toContain('See you tomorrow');
      expect(host.textContent).not.toContain('À demain');
      expect(said()).toBe('Voir en français');
      expect(toggle()?.textContent).toBe('🇫🇷');
      expect(host.querySelector('[data-kit-translation-mark]')?.textContent).toBe('🇫🇷');
    });

    test('le retour montre le drapeau de la langue d’origine du message, pas celui qu’on lit', async () => {
      for (const [originalLanguage, flag] of [['en', '🇬🇧'], ['es', '🇪🇸'], ['pt-BR', '🇵🇹'], ['xx', 'XX']] as const) {
        const { toggle, said } = await show({ message: messageOf({ originalLanguage }), chosen: 'fr' });
        expect([toggle()?.textContent, said()]).toEqual([flag, 'Voir l’original']);
        await mounter.unmountAll();
      }
    });

    test('un message sans langue connue garde sa phrase : rien ne se dessine à la place d’un drapeau', async () => {
      const { toggle } = await show({ message: messageOf({ originalLanguage: '' }), chosen: 'fr' });
      expect(toggle()?.textContent).toBe('Voir l’original');
    });

    test('chaque état pose son petit signe contre le drapeau, sans phrase', async () => {
      const signOf = (host: HTMLElement) => host.querySelector('[data-kit-translation-mark] button [data-kit-translation-glyph]')?.getAttribute('data-glyph') ?? null;
      const { host, toggle, network } = await show({ message: bare(), chosen: 'fr' });
      const seen = () => [toggle()?.textContent, signOf(host)];
      expect(seen()).toEqual(['🇫🇷', null]);
      begin();
      expect(seen()).toEqual(['🇫🇷', 'ring']);
      await network(false);
      expect(seen()).toEqual(['🇫🇷', 'offline']);
      act(() => void translationRequestStore.receive(failedWith('timeout', { updatedAt: new Date(AT.getTime() + 1000).toISOString() })));
      expect(seen()).toEqual(['🇫🇷', 'retry']);
      act(() => void translationRequestStore.receive(failedWith('unsupported-pair', { updatedAt: new Date(AT.getTime() + 2000).toISOString() })));
      expect(seen()).toEqual(['🇫🇷', 'blocked']);
    });

    test('la toucher demande la version française de toute la suite', async () => {
      const { journal, toggle } = await show({ place: { flagGroup: ['m-0', 'm-1'] } });
      act(() => toggle()?.click());
      expect(journal).toEqual([['show', 'm-1', 'fr', ['m-0', 'm-1']]]);
    });

    test('une fois choisie, le français se lit et l’action ramène à l’original', async () => {
      const { host, journal, toggle, said } = await show({ chosen: 'fr' });
      expect(host.textContent).toContain('À demain');
      expect(said()).toBe('Voir l’original');
      act(() => toggle()?.click());
      expect(journal).toEqual([['show', 'm-1', 'en', undefined]]);
    });

    test('rien sous un message que la personne sait lire', async () => {
      const { toggle } = await show({ message: messageOf({ originalLanguage: 'fr', content: 'À demain', translations: [] }) });
      expect(toggle()).toBeNull();
    });

    test('rien quand rien n’est prêt et qu’aucun moteur n’a le droit de traduire', async () => {
      const { toggle } = await show({ message: messageOf({ translations: [] }), host: { canRequest: () => false } });
      expect(toggle()).toBeNull();
    });

    test('rien sous un message flouté : sa langue ne se devine pas', async () => {
      const { host, toggle } = await show({ message: messageOf({ isBlurred: true }) });
      expect(toggle()).toBeNull();
      expect(host.textContent).not.toContain('Voir en');
    });

    test('une seule action par suite : la rangée du milieu n’en porte pas', async () => {
      const { toggle } = await show({ place: { flagGroup: null } });
      expect(toggle()).toBeNull();
    });

    test('la demande partie, la marque dit qu’elle est en cours, à l’encre entière, et l’original reste', async () => {
      const { host, journal, toggle, said, hold } = await show({ message: bare(), chosen: 'fr' });
      begin();
      expect(host.textContent).toContain('See you tomorrow');
      expect(said()).toBe('Traduction en cours…');
      expect(toggle()?.getAttribute('aria-busy')).toBe('true');
      expect(toggle()?.disabled).toBe(false);
      expect(host.querySelector('[data-kit-translation-mark] [data-kit-progress-ring]')).not.toBeNull();
      act(() => toggle()?.click());
      expect(journal).toEqual([]);
      hold();
      expect(journal).toEqual([['explore', 'm-1']]);
    });

    test('quand le moteur mesure, l’anneau se remplit', async () => {
      const { host, said } = await show({ message: bare(), chosen: 'fr' });
      act(() => void translationRequestStore.receive(served({ stages: [{ kind: 'text', state: 'running', progress: 0.6 }] })));
      expect(said()).toBe('Traduction en cours…');
      expect(host.querySelector('[data-kit-translation-mark] [data-kit-progress-ring]')?.getAttribute('data-form')).toBe('determinate');
    });

    test('un vocal dit son étape : la transcription, puis la voix', async () => {
      const voice = messageOf({ content: '', translations: [], attachments: [{ id: 'a-1', mimeType: 'audio/webm', fileUrl: '/a.webm', originalName: 'a.webm' }] } as unknown as Partial<Message>);
      const { said } = await show({ message: voice, chosen: 'fr' });
      const place = { kind: 'message', conversationId: 'c-1', messageId: 'm-1' } as const;
      const target = { kind: 'attachment', id: 'a-1' } as const;
      begin({ target, place });
      act(() => void translationRequestStore.receive(served({ target, stages: [{ kind: 'transcription', state: 'running' }, { kind: 'text', state: 'pending' }, { kind: 'voice', state: 'pending' }] })));
      expect(said()).toBe('Transcription…');
      act(() => void translationRequestStore.receive(served({ target, updatedAt: new Date(AT.getTime() + 1000).toISOString(), stages: [{ kind: 'transcription', state: 'ready' }, { kind: 'text', state: 'ready' }, { kind: 'voice', state: 'running' }] })));
      expect(said()).toBe('Traduction de la voix…');
    });

    test('sous un vocal, les drapeaux du lecteur suffisent : la marque ne montre pas la même langue une seconde fois', async () => {
      const track = { type: 'audio', transcription: 'À demain', url: 'https://cdn.meeshy.me/fr.m4a', createdAt: AT.toISOString() };
      const voice = (fr: object) =>
        messageOf({ content: '', translations: [], attachments: [{ id: 'a-1', mimeType: 'audio/webm', fileUrl: '/a.webm', originalName: 'a.webm', transcription: { type: 'audio', text: 'See you tomorrow', language: 'en' }, translations: { fr } }] } as unknown as Partial<Message>);
      const flagsOf = (host: HTMLElement) => host.querySelector('[data-voice-languages]');
      for (const chosen of [undefined, 'fr']) {
        const { host, toggle } = await show({ message: voice(track), ...(chosen === undefined ? {} : { chosen }) });
        expect(flagsOf(host)?.textContent).toContain('🇫🇷');
        expect(toggle()).toBeNull();
        await mounter.unmountAll();
      }
      const { host, said } = await show({ message: voice({ ...track, url: '' }) });
      expect(flagsOf(host)).toBeNull();
      expect(said()).toBe('Voir en français');
    });

    test('hors ligne, la demande gardée attend le réseau : le toucher ne relance rien, et l’état s’efface au retour du réseau', async () => {
      const { journal, toggle, said, hold, network } = await show({ message: bare(), chosen: 'fr', host: { isOnline: false } });
      begin();
      expect(said()).toBe('En attente du réseau');
      expect(toggle()?.hasAttribute('aria-busy')).toBe(false);
      act(() => toggle()?.click());
      expect(journal).toEqual([]);
      hold();
      expect(journal).toEqual([['explore', 'm-1']]);
      await network(true);
      expect(said()).toBe('Traduction en cours…');
      await network(false);
      expect(said()).toBe('En attente du réseau');
    });

    test('après un échec, la marque dit « Réessayer », et un toucher relance la demande de la suite', async () => {
      translationRequestStore.receive(failedWith('timeout'));
      const { journal, toggle, said } = await show({ message: bare(), chosen: 'fr', place: { flagGroup: ['m-0', 'm-1'] } });
      expect(said()).toBe('Réessayer');
      expect(toggle()?.hasAttribute('aria-disabled')).toBe(false);
      act(() => toggle()?.click());
      expect(journal).toEqual([['show', 'm-1', 'fr', ['m-0', 'm-1']]]);
    });

    test('l’échec arrivé sous les yeux remplace l’anneau sur place, sans autre geste', async () => {
      const { said } = await show({ message: bare(), chosen: 'fr' });
      begin();
      expect(said()).toBe('Traduction en cours…');
      act(() => translationRequestStore.settle(translationEntryKey({ kind: 'message', id: 'm-1' }, 'fr'), { state: 'failed', failure: 'unavailable' }, AT.getTime() + 1000));
      expect(said()).toBe('Réessayer');
    });

    test('une demande sans nouvelle depuis trente minutes a échoué : la marque propose de réessayer', async () => {
      const { said } = await show({ message: bare(), chosen: 'fr' });
      begin();
      act(() => translationRequestStore.expire(AT.getTime() + 30 * 60 * 1000 + 1));
      expect(said()).toBe('Réessayer');
    });

    test('un échec définitif se dit « Indisponible en français », et un toucher ouvre la feuille au lieu de redemander', async () => {
      translationRequestStore.receive(failedWith('unsupported-pair'));
      const { journal, toggle, said } = await show({ message: bare(), chosen: 'fr' });
      expect(said()).toBe('Indisponible en français');
      act(() => toggle()?.click());
      expect(journal).toEqual([['explore', 'm-1']]);
    });

    test('ce qu’on a demandé se dit encore quand plus aucun moteur n’a le droit de demander', async () => {
      translationRequestStore.receive(failedWith('timeout'));
      const { said } = await show({ message: bare(), host: { canRequest: () => false } });
      expect(said()).toBe('Indisponible en français');
    });

    test('l’échec d’avant une modification du texte ne se dit pas sur le nouveau texte', async () => {
      translationRequestStore.receive(failedWith('timeout'));
      const { said } = await show({ message: messageOf({ translations: [], isEdited: true, editedAt: new Date(AT.getTime() + 60_000) }) });
      expect(said()).toBe('Voir en français');
    });

    test('la version arrivée, la marque suit le texte : on lit le français, l’original est à un geste', async () => {
      translationRequestStore.receive(failedWith('timeout'));
      const { host, said } = await show({ chosen: 'fr' });
      expect(host.textContent).toContain('À demain');
      expect(said()).toBe('Voir l’original');
    });

    test('un appui long ouvre la feuille', async () => {
      const { journal, toggle } = await show();
      act(() => void toggle()?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
      expect(journal).toEqual([['explore', 'm-1']]);
    });

    test('en lecture seule, un texte traduit se dit traduit, sans aucun geste', async () => {
      const host = await mounter.mount(row(placeOf(messageOf()), { languages: ['fr'] }));
      expect(host.textContent).toContain('À demain');
      expect(host.querySelector('[data-kit-translation-mark]')?.textContent).toContain('Traduit');
      expect(host.querySelector('[data-kit-translation-mark] button')).toBeNull();
    });
  });
