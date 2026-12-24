import { act, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { TranslationRequest } from '@meeshy/shared/types/translation-request';

import type { Message } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';
import type { MessageTranslationHost } from '@/lib/view/message-translation';
import { translationRequestStore } from '@/lib/translation/request-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { translationHostOf, WithTranslation, type TranslationGesture } from '@/test-support/message-translation';

import { Bubble } from './bubble';
import { FocalRow } from './focal-row';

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

for (const [skin, row] of Object.entries(SKINS))
  describe(`« Voir en français » sous un message — ${skin} (#26314)`, () => {
    const show = async (params: { readonly message?: Message; readonly chosen?: string; readonly host?: Partial<MessageTranslationHost>; readonly place?: Partial<PlacedMessage>; readonly languages?: readonly string[] } = {}) => {
      const journal: TranslationGesture[] = [];
      const node = row(placeOf(params.message ?? messageOf(), params.place), { languages: params.languages ?? NOTHING_SERVED, ...(params.chosen === undefined ? {} : { displayLanguage: params.chosen }) });
      const host = await mounter.mount(<WithTranslation host={translationHostOf(journal, params.host)}>{node}</WithTranslation>);
      const toggle = () => host.querySelector<HTMLButtonElement>('[data-kit-translation-mark] button');
      return { host, journal, toggle };
    };

    test('par défaut, l’original se lit et l’action propose la langue de l’interface', async () => {
      const { host, toggle } = await show();
      expect(host.textContent).toContain('See you tomorrow');
      expect(host.textContent).not.toContain('À demain');
      expect(toggle()?.textContent).toBe('Voir en français');
    });

    test('la toucher demande la version française de toute la suite', async () => {
      const { journal, toggle } = await show({ place: { flagGroup: ['m-0', 'm-1'] } });
      act(() => toggle()?.click());
      expect(journal).toEqual([['show', 'm-1', 'fr', ['m-0', 'm-1']]]);
    });

    test('une fois choisie, le français se lit et l’action ramène à l’original', async () => {
      const { host, journal, toggle } = await show({ chosen: 'fr' });
      expect(host.textContent).toContain('À demain');
      expect(toggle()?.textContent).toBe('Voir l’original');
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

    test('la demande partie, l’action dit qu’elle est en cours et l’original reste', async () => {
      const { host, toggle } = await show({ message: messageOf({ translations: [] }), chosen: 'fr' });
      act(() => translationRequestStore.begin({ target: { kind: 'message', id: 'm-1' }, language: 'fr', place: null, engine: 'meeshy', mayReachServer: true, now: AT.getTime() }));
      expect(host.textContent).toContain('See you tomorrow');
      expect(toggle()?.textContent).toBe('Traduction en cours…');
      expect(toggle()?.getAttribute('aria-disabled')).toBe('true');
    });

    test('après un échec, l’action se propose de nouveau', async () => {
      const failed: TranslationRequest = {
        target: { kind: 'message', id: 'm-1' }, sourceLanguage: 'en', targetLanguage: 'fr', contentVersion: 'v1', engine: 'meeshy',
        stages: [{ kind: 'text', state: 'failed', failure: 'timeout' }], state: 'failed', failure: 'timeout', requestedAt: AT.toISOString(), updatedAt: AT.toISOString(),
      };
      translationRequestStore.receive(failed);
      const { toggle } = await show({ message: messageOf({ translations: [] }), chosen: 'fr' });
      expect(toggle()?.textContent).toBe('Voir en français');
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
