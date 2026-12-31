import type { KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { messageOf } from '@/lib/kernel/kernel-kept-message';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench } from '@/test-support/kernel-bench';
import { keepMessage, type KeptBytes } from '@/test-support/kernel-kept-bench';

import { KernelKeptReader } from './kernel-kept-reader';
import { KernelTextProvider } from './kernel-parts';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

const PACK = { kind: 'pack', pack: 'meeshy-bulles', rev: 4, key: 'coucou', alt: '👋' } as const;
const JPEG = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3));

/** Un message gardé, relu dans un coffre réel, puis ouvert. */
async function reading(body: Partial<KernelKeptMessageBody>, files: readonly KeptBytes[] = []) {
  const bench = await kernelBench();
  await bench.vault.create(CODE, 'alphanumeric');
  await keepMessage(bench, body, files);
  const reader = bench.another();
  await reader.unlock(CODE);
  await reader.library.loadReadable();
  const entry = reader.store.getState().library.entries.KEPT?.at(-1);
  const message = entry === undefined ? null : messageOf(entry);
  if (entry === undefined || message === null) throw new Error('le message gardé ne se relit pas');
  const host = await mounter.mount(
    <KernelTextProvider value={kernelTextOf('fr')}>
      <KernelKeptReader library={reader.library} entry={entry} message={message} chats={{ answer: async () => 'unreachable' }} onOpenConversation={() => undefined} onClose={() => undefined} />
    </KernelTextProvider>,
  );
  const links = (selector: string) => [...host.querySelectorAll<HTMLAnchorElement>(`${selector} a`)].map((link) => [link.getAttribute('href'), link.target, link.rel]);
  return { host, links };
}

const written = (content: string) => ({ text: { content, language: 'fr', translations: [] } });

describe('les adresses d’un message gardé (#26550)', () => {
  test('une adresse s’ouvre ailleurs, sans dire d’où l’on vient', async () => {
    const { host, links } = await reading(written('Le plan : https://exemple.fr/plan, à demain'));
    expect(links('[data-kernel-kept-text]')).toEqual([['https://exemple.fr/plan', '_blank', 'noopener noreferrer']]);
    expect(host.querySelector('[data-kernel-kept-text]')?.textContent).toContain('Le plan : ');
  });

  test('un lien suivi resté inconnu ne s’ouvre pas, ni rien d’autre dans ce texte', async () => {
    for (const tracked of ['https://meeshy.me/l/AbC-12', 'm+AbC-12']) {
      const { host, links } = await reading(written(`${tracked} ou https://exemple.fr/plan`));
      expect(links('[data-kernel-kept-text]')).toEqual([]);
      expect(host.querySelector('[data-kernel-kept-text]')?.textContent).toBe(`${tracked} ou https://exemple.fr/plan`);
    }
  });

  test('ce qu’un invité a écrit reste du texte, comme dans la conversation', async () => {
    const { links } = await reading({ ...written('https://exemple.fr/plan'), author: { displayName: 'Awa', isGuest: true } });
    expect(links('[data-kernel-kept-text]')).toEqual([]);
  });

  test('un pseudo ne mène nulle part : la copie n’en dit pas plus que le message', async () => {
    const { links } = await reading(written('Demande à @moussa'));
    expect(links('[data-kernel-kept-text]')).toEqual([]);
  });

  test('un lieu s’ouvre dans une carte, sans dire d’où l’on vient', async () => {
    const { host } = await reading({ messageType: 'location', place: { latitude: 48.8566, longitude: 2.3522, name: 'Le Marais' } });
    const link = [...host.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent?.includes('Le Marais'));
    expect([link?.href.includes('48.8566'), link?.target, link?.rel]).toEqual([true, '_blank', 'noopener noreferrer']);
  });

  test('la légende d’une pièce suit la même règle', async () => {
    const { host, links } = await reading({ messageType: 'image' }, [{ mimeType: 'image/jpeg', bytes: 'photo', caption: { text: 'https://exemple.fr/album' } }]);
    await mounter.settleUntil(() => host.querySelector('figcaption a') !== null, 'la légende');
    expect(links('figcaption')).toEqual([['https://exemple.fr/album', '_blank', 'noopener noreferrer']]);
  });
});

describe('un sticker gardé par sa référence (#26550)', () => {
  test('rien ne se lit avant « Afficher l’image », et ce toucher la demande', async () => {
    const asked: string[] = [];
    const network = stubGlobal(globalThis, 'fetch', (url: unknown) => {
      asked.push(String(url));
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    try {
      const { host } = await reading({ messageType: 'sticker', sticker: { ref: PACK, emoji: '👋' } });
      expect(host.textContent).toContain('👋');
      expect(asked).toEqual([]);
      const show = host.querySelector<HTMLElement>('[data-kernel-action="show-sticker"]');
      expect(show?.textContent).toBe('Afficher l’image');
      await mounter.click(show);
      await mounter.settleUntil(() => asked.length > 0, 'la lecture du sticker');
      expect(asked[0]).toContain('/meeshy-bulles/');
      expect(host.querySelector('[data-kernel-action="show-sticker"]')).toBeNull();
      await mounter.settleUntil(() => (host.textContent ?? '').includes('👋'), 'le repli du sticker');
    } finally {
      network();
    }
  });

  test('sans image à demander, aucun bouton : un emoji, ou une image que ce client ne sait pas encore lire', async () => {
    const klipy = { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'danse-1', title: 'Danse', width: 200, height: 100 } as const;
    for (const [sticker, said] of [[{ emoji: '🎉' }, '🎉'], [{ ref: klipy }, 'Danse']] as const) {
      const { host } = await reading({ messageType: 'sticker', sticker });
      expect(host.textContent).toContain(said);
      expect(host.querySelector('[data-kernel-action="show-sticker"]')).toBeNull();
    }
  });
});

describe('qui l’a écrit (#26550)', () => {
  test('son portrait vient de la copie, comme une image', async () => {
    const made: Blob[] = [];
    const making = stubGlobal(URL, 'createObjectURL', (source: Blob) => `blob:kernel-${made.push(source)}`);
    try {
      const { host } = await reading({ ...written('Bonjour'), author: { displayName: 'Awa Diop', avatar: JPEG } });
      expect(host.querySelector('[data-kernel-kept-author] img')?.getAttribute('src')).toBe('blob:kernel-1');
      expect([made[0]?.type, made[0]?.size]).toEqual(['image/jpeg', 7]);
      expect(host.querySelector('[data-kernel-kept-author]')?.textContent).toContain('Awa Diop');
    } finally {
      making();
    }
  });

  test('sans portrait, ses initiales', async () => {
    const { host } = await reading({ ...written('Bonjour'), author: { displayName: 'Awa Diop' } });
    expect(host.querySelector('[data-kernel-kept-author] img')).toBeNull();
    expect(host.querySelector('[data-kernel-kept-author] [data-avatar-initials]')?.textContent).toBe('AD');
  });
});
