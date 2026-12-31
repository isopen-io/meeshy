import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench } from '@/test-support/kernel-bench';

import { KernelScreen } from './kernel-screen';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

/** L'écran du Kernel devant une passerelle qui garde, ou non, messages, publications et communautés. */
async function screen(kept: boolean, { withVault }: { readonly withVault: boolean }) {
  const bench = await kernelBench({ kept });
  if (withVault) {
    const other = bench.another();
    await other.create(CODE, 'alphanumeric');
    await other.leave();
  }
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
  const host = await mounter.mount(
    <KernelScreen session={session} account="u:lea" text={kernelTextOf('fr')} names={[]} sendPasswordLink={async () => true} onLeave={() => undefined} onOpenLink={() => undefined} onOpenConversation={() => undefined} />,
  );
  const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
  const shows = (selector: string) => mounter.settleUntil(() => host.querySelector(selector) !== null, selector);
  const press = (selector: string) => mounter.click(host.querySelector<HTMLElement>(selector) as HTMLElement);
  return { host, all, shows, press };
}

const FOLDERS = ['Images', 'Vidéos', 'Documents', 'Audio'];
const KEPT = ['Messages', 'Publications', 'Communautés'];

describe('le Kernel dit ce qu’il garde, et rien d’autre (#26060, #26081)', () => {
  for (const kept of [true, false]) {
    const server = kept ? 'un serveur qui garde aussi messages, publications et communautés' : 'un serveur qui ne garde que des fichiers';

    test(`${server} : la présentation, avant même que le Kernel existe`, async () => {
      const { host, all, shows, press } = await screen(kept, { withVault: false });
      await shows('[data-kernel-setup="welcome"]');
      const welcome = 'Garde photos, vidéos, sons, documents, messages, publications et communautés.';
      expect(host.textContent?.includes(welcome)).toBe(kept);
      expect(host.textContent?.includes('Garde tes images, vidéos, documents et musiques sans les publier.')).toBe(!kept);

      await press('[data-kernel-setup="welcome"] button[aria-label^="Page 2"]');
      expect(host.textContent?.includes('Message ou fichier : appui long. Publication, communauté : menu. Puis « Ajouter au Kernel ».')).toBe(kept);
      expect(host.textContent?.includes('Touche « Ajouter »')).toBe(!kept);
      expect(all('[data-kernel-content]').map((kind) => kind.textContent)).toEqual(kept ? [...FOLDERS, ...KEPT] : FOLDERS);
    });

    test(`${server} : le dessin du coffre, au-dessus du code`, async () => {
      const { all, shows } = await screen(kept, { withVault: true });
      await shows('[data-kernel-vault]');
      expect(all('[data-kernel-vault] [data-folder]').map((slot) => slot.dataset.folder)).toEqual(['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO']);
      expect(all('[data-kernel-vault] [data-shelf]').map((disc) => disc.dataset.shelf)).toEqual(kept ? ['CONVERSATIONS', 'PUBLICATIONS', 'COMMUNITIES'] : []);
    });

    test(`${server} : les réglages disent quel code ouvre chaque dossier`, async () => {
      const { host, all, shows, press } = await screen(kept, { withVault: true });
      await shows('[data-kernel-code-form] input');
      mounter.type(host, '[data-kernel-code-form] input', CODE);
      await act(async () => void host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      await shows('[data-kernel-action="settings"]');
      await press('[data-kernel-action="settings"]');
      const lines = all('[data-kernel-own]').map((line) => [line.dataset.kernelOwn, line.getAttribute('role'), line.textContent]);
      expect(lines.filter(([, role]) => role === 'switch').map(([folder]) => folder)).toEqual(['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO']);
      expect(lines.filter(([, role]) => role === null)).toEqual(
        kept
          ? [
              ['CONVERSATIONS', null, 'Conversations Code du Kernel'],
              ['PUBLICATIONS', null, 'Publications Code du Kernel'],
              ['COMMUNITIES', null, 'Communautés Code du Kernel'],
            ]
          : [],
      );
      expect(host.textContent?.includes('Un second code, même identique.')).toBe(true);
      expect(host.textContent?.includes('Gardés dans un message, photos et fichiers s’ouvrent avec le code du Kernel.')).toBe(kept);
    });
  }
});
