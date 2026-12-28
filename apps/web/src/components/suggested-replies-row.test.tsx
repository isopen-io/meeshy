import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Conversation, Message } from '@/lib/api/types';
import { composerInsertStore } from '@/lib/view/composer-insert';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SuggestedReplies, SuggestedRepliesRowView, type SuggestedRepliesSource } from './suggested-replies-row';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
const stops: (() => void)[] = [];
afterEach(() => {
  mounter.unmountAll();
  stops.splice(0).forEach((stop) => stop());
});

const ROW = {
  anchorId: 'm1',
  language: 'fr',
  replies: [
    { stance: 'positive', text: 'Oui, avec plaisir' },
    { stance: 'neutral', text: 'Je te redis' },
    { stance: 'negative', text: 'Pas ce soir' },
  ],
} as const;

const inserted = (): string[] => {
  const chunks: string[] = [];
  stops.push(composerInsertStore.subscribe((chunk) => chunks.push(chunk)));
  return chunks;
};

const chipsOf = (host: ParentNode): string[] => [...host.querySelectorAll('button')].map((button) => button.textContent ?? '');

describe('la rangée des réponses suggérées', () => {
  test('ses puces sont des boutons, sous le nom « Réponses suggérées », dans la langue servie', async () => {
    const host = await mounter.mount(<SuggestedRepliesRowView row={ROW} />);
    expect(chipsOf(host)).toEqual(['Oui, avec plaisir', 'Je te redis', 'Pas ce soir']);
    expect(host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Réponses suggérées');
    const region = host.querySelector('[data-suggested-replies]');
    expect(region?.getAttribute('lang')).toBe('fr');
    expect(region?.getAttribute('dir')).toBe('ltr');
    expect(region?.getAttribute('aria-live')).toBe('polite');
  });

  test('en arabe, la rangée se lit de droite à gauche', async () => {
    const host = await mounter.mount(<SuggestedRepliesRowView row={{ anchorId: 'm1', language: 'ar', replies: [{ stance: 'positive', text: 'نعم' }, { stance: 'neutral', text: 'سأرى' }] }} />);
    expect(host.querySelector('[data-suggested-replies]')?.getAttribute('dir')).toBe('rtl');
  });

  test('toucher une puce l’insère dans le composer, et n’envoie rien', async () => {
    const chunks = inserted();
    let submitted = 0;
    const host = await mounter.mount(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted += 1;
        }}
      >
        <SuggestedRepliesRowView row={ROW} />
      </form>,
    );
    await mounter.click([...host.querySelectorAll('button')].find((button) => button.textContent === 'Je te redis') ?? null);
    expect(chunks).toEqual(['Je te redis']);
    expect(submitted).toBe(0);
  });

  test('elle se révèle UNE fois par ancre : revenue après la frappe, elle est déjà là', async () => {
    const revealOf = (host: HTMLElement): string | null => host.querySelector('[data-suggested-replies]')?.getAttribute('data-reveal') ?? null;
    const host = await mounter.mount(<SuggestedRepliesRowView row={ROW} />);
    expect(revealOf(host)).toBe('enter');
    await mounter.rerender(host, <SuggestedRepliesRowView row={null} />);
    await mounter.rerender(host, <SuggestedRepliesRowView row={ROW} />);
    expect(host.querySelectorAll('button').length).toBe(ROW.replies.length);
    expect(revealOf(host)).toBeNull();
    await mounter.rerender(host, <SuggestedRepliesRowView row={{ ...ROW, anchorId: 'm2' }} />);
    expect(revealOf(host)).toBe('enter');
  });

  test('sans rangée, rien ne se dessine : ni puce ni hauteur', async () => {
    const host = await mounter.mount(<SuggestedRepliesRowView row={null} />);
    expect(host.querySelectorAll('button').length).toBe(0);
    expect(host.querySelector('[data-suggested-replies]')?.childElementCount ?? 0).toBe(0);
  });
});

const conversation = { id: 'c1', type: 'direct', memberCount: 2 } as unknown as Conversation;

const incoming = {
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u-awa',
  content: 'Tu viens au cinéma ce soir ?',
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  translations: [],
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  isEncrypted: false,
  createdAt: new Date('2026-12-26T09:00:00Z'),
} as unknown as Message;

/** Le plancher se montre en un tour de micro-tâches : trois tours laissent à une rangée fautive le temps de paraître. */
const settleFully = async (): Promise<void> => {
  for (let turn = 0; turn < 3; turn += 1) await mounter.settle();
};

const source = (over: Partial<SuggestedRepliesSource> = {}): SuggestedRepliesSource => ({
  conversation,
  messages: [incoming],
  viewer: { id: 'u-me', handle: 'moi' },
  readerLanguage: 'fr',
  displayLanguages: ['fr'],
  anchorShown: true,
  encryptionMode: null,
  enabled: true,
  ...over,
});

describe('les réponses suggérées branchées sur le fil', () => {
  test('sans modèle sur l’appareil, le plancher se montre sous un message reçu', async () => {
    const host = await mounter.mount(<SuggestedReplies source={source()} composerEmpty />);
    await settleFully();
    expect(chipsOf(host).length).toBeGreaterThanOrEqual(2);
  });

  test('cachées quand le composer n’est pas vide', async () => {
    const host = await mounter.mount(<SuggestedReplies source={source()} composerEmpty={false} />);
    await settleFully();
    expect(host.querySelectorAll('button').length).toBe(0);
  });

  test('rien quand le dernier message est le mien', async () => {
    const mine = { ...incoming, id: 'm2', senderId: 'u-me', content: 'Oui !' } as Message;
    const host = await mounter.mount(<SuggestedReplies source={source({ messages: [incoming, mine] })} composerEmpty />);
    await settleFully();
    expect(host.querySelectorAll('button').length).toBe(0);
  });

  test('dans une conversation chiffrée de bout en bout, le web se tait', async () => {
    const host = await mounter.mount(<SuggestedReplies source={source({ encryptionMode: 'e2ee' })} composerEmpty />);
    await settleFully();
    expect(host.querySelectorAll('button').length).toBe(0);
  });
});
