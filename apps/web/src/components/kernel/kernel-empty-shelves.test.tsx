import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import { kernelLink } from '@/lib/kernel/kernel-incoming';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench } from '@/test-support/kernel-bench';
import { keepMessage } from '@/test-support/kernel-kept-bench';

import { KernelScreen } from './kernel-screen';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

const POST: KernelLinkTarget = { kind: 'post', id: 'p1', type: 'POST' };
const ADD = '[data-kernel-home] > * button:not([data-kernel-tab])';

type Kept = { readonly links?: readonly KernelLinkTarget[]; readonly message?: boolean; /** Les listes ne répondent pas. */ readonly isDown?: boolean };

/** Un Kernel créé ailleurs, avec ou sans rien de gardé ; `kept` : cette passerelle garde aussi messages, publications et communautés. */
async function screen({ kept = true, links = [], message = false, isDown = false }: Kept & { readonly kept?: boolean } = {}) {
  const bench = await kernelBench({ kept });
  const phone = bench.another();
  await phone.create(CODE, 'alphanumeric');
  if (message) await keepMessage({ gateway: bench.gateway, vault: phone });
  for (const link of links) await phone.library.add(kernelLink(link, 'titre gardé'));
  if (isDown) bench.gateway.answer('/api/v1/me/kernel/items', () => bench.gateway.refuse(503, ''));
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
  const host = await mounter.mount(
    <KernelScreen session={session} account="u:lea" text={kernelTextOf('fr')} names={[]} sendPasswordLink={async () => true} onLeave={() => undefined} onOpenLink={() => undefined} onOpenConversation={() => undefined} linkReader={{ card: async () => ({ state: 'unreachable' }), picture: async () => null }} />,
  );
  const shows = (selector: string) => mounter.settleUntil(() => host.querySelector(selector) !== null, selector);
  const says = (phrase: string) => mounter.settleUntil(() => (host.textContent ?? '').includes(phrase), phrase);
  const press = async (selector: string) => {
    await shows(selector);
    await mounter.click(host.querySelector<HTMLElement>(selector) as HTMLElement);
  };
  await shows('[data-kernel-code-form] input');
  mounter.type(host, '[data-kernel-code-form] input', CODE);
  await act(async () => void host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await shows('[data-kernel-home]');
  return { bench, phone, host, shows, says, press, tabs: () => [...host.querySelectorAll<HTMLElement>('[data-kernel-tab]')].map((tab) => tab.dataset.kernelTab) };
}

const FILES = ['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO'];
const PHRASES = {
  CONVERSATIONS: 'Appuie longuement sur un message pour le garder ici',
  PUBLICATIONS: '« Ajouter au Kernel » sur une publication ou une story garde son lien ici',
  COMMUNITIES: '« Ajouter au Kernel » sur une communauté garde son lien ici',
} as const;

describe('Conversations, Publications et Communautés ont leur place même vides (#26081)', () => {
  test('la passerelle les garde : leurs trois puces suivent Récents, avant les dossiers', async () => {
    expect((await screen()).tabs()).toEqual(['RECENTS', 'CONVERSATIONS', 'PUBLICATIONS', 'COMMUNITIES', ...FILES]);
  });

  test('une passerelle qui ne garde que des fichiers : aucune de ces puces', async () => {
    expect((await screen({ kept: false })).tabs()).toEqual(['RECENTS', ...FILES]);
  });

  for (const [tab, phrase] of Object.entries(PHRASES)) {
    test(`${tab} vide dit quoi faire, sans offrir d’y ranger un fichier`, async () => {
      const s = await screen();
      await s.press(`[data-kernel-tab="${tab}"]`);
      await s.says(phrase);
      expect(s.host.querySelector(ADD)).toBeNull();
      expect(s.host.textContent).not.toContain('Rien ici pour l’instant');
    });
  }

  test('un étage vide à côté d’un étage rempli a bien sa propre phrase', async () => {
    const s = await screen({ message: true, links: [POST] });
    await s.press('[data-kernel-tab="COMMUNITIES"]');
    await s.says(PHRASES.COMMUNITIES);
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.shows('[data-kernel-entry]');
    expect(s.host.textContent).not.toContain(PHRASES.CONVERSATIONS);
  });

  test('tant que la liste se lit, l’étage ne se dit pas vide', async () => {
    const bench = await kernelBench();
    const phone = bench.another();
    await phone.create(CODE, 'alphanumeric');
    await keepMessage({ gateway: bench.gateway, vault: phone });
    const { shelfOf } = await import('./kernel-home');
    await bench.vault.unlock(CODE);
    const reading = shelfOf(bench.vault, bench.vault.store.getState().library, 'CONVERSATIONS');
    expect([reading.entries.length, reading.isListing]).toEqual([0, true]);
    await bench.vault.library.loadReadable();
    const read = shelfOf(bench.vault, bench.vault.store.getState().library, 'CONVERSATIONS');
    expect([read.entries.length, read.isListing]).toEqual([1, false]);
  });

  test('une liste en panne le dit et se redemande, elle ne se dit pas vide', async () => {
    const s = await screen({ message: true, isDown: true });
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.shows('[data-kernel-action="load-retry"]');
    expect(s.host.textContent).not.toContain(PHRASES.CONVERSATIONS);
    s.bench.gateway.restore();
    await s.press('[data-kernel-action="load-retry"]');
    await s.shows('[data-kernel-entry]');
  });

  test('gardé depuis un autre appareil quand rien ne l’avait encore été : l’étage se lit, il ne se dit pas vide', async () => {
    const s = await screen();
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.says(PHRASES.CONVERSATIONS);
    await keepMessage({ gateway: s.bench.gateway, vault: s.phone });
    await act(async () => {
      await s.bench.vault.refresh();
      await s.bench.vault.library.loadReadable();
    });
    await s.shows('[data-kernel-entry]');
  });
});
