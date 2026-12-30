import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelLink } from '@/lib/kernel/kernel-incoming';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, FOLDER_CODE, kernelBench } from '@/test-support/kernel-bench';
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

const DIGITS = '582916';

/** Un message et une publication gardés ailleurs, l'écran ouvert avec le code du Kernel ; `own` : ce genre a déjà son code. */
async function screen({ own, spoilt = false }: { readonly own?: 'KEPT_MESSAGE' | 'KEPT_POST'; readonly spoilt?: boolean } = {}) {
  const bench = await kernelBench({ separates: true });
  const phone = bench.another();
  await phone.create(CODE, 'alphanumeric');
  await keepMessage({ gateway: bench.gateway, vault: phone });
  await phone.library.add(kernelLink({ kind: 'post', id: 'p1', type: 'POST' }, 'titre gardé'));
  if (own !== undefined) expect(await phone.setOwnCode(FOLDER_CODE, own)).toBeNull();
  if (own !== undefined && spoilt) bench.gateway.spoilKeys(own);
  await phone.leave();
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
  const host = await mounter.mount(
    <KernelScreen session={session} account="u:lea" text={kernelTextOf('fr')} names={[]} sendPasswordLink={async () => true} onLeave={() => undefined} onOpenLink={() => undefined} onOpenConversation={() => undefined} linkReader={{ card: async () => ({ state: 'unreachable' }), picture: async () => null }} />,
  );
  const shows = (selector: string) => mounter.settleUntil(() => host.querySelector(selector) !== null, selector, 600);
  const says = (phrase: string) => mounter.settleUntil(() => (host.textContent ?? '').includes(phrase), phrase, 600);
  const press = async (selector: string) => {
    await shows(selector);
    await mounter.click(host.querySelector<HTMLElement>(selector) as HTMLElement);
  };
  const type = async (code: string) => {
    await shows('[data-kernel-code-form] input');
    mounter.type(host, '[data-kernel-code-form] input', code);
    await act(async () => void host.querySelector('[data-kernel-code-form]')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  };
  await type(CODE);
  await shows('[data-kernel-home]');
  return { bench, host, shows, says, press, type };
}

type Screen = Awaited<ReturnType<typeof screen>>;

/** La porte d'un dossier part du pavé de chiffres : ce code-ci s'écrit en lettres. */
async function typeFolderCode({ host, press, type }: Screen): Promise<void> {
  if (host.querySelector('[data-kernel-code-form] input') === null) await press('[data-kernel-action="code-kind"]');
  await type(FOLDER_CODE);
}

describe('un genre gardé peut avoir son propre code, à l’écran (#26896)', () => {
  test('sa puce demande SON code et ne montre rien avant ; les autres s’ouvrent avec celui du Kernel', async () => {
    const s = await screen({ own: 'KEPT_MESSAGE' });
    await s.press('[data-kernel-tab="PUBLICATIONS"]');
    await s.shows('[data-kernel-entry]');
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.says('Conversations');
    await s.shows('.kernel-gate');
    expect(s.host.querySelector('[data-kernel-entry]')).toBeNull();
    await typeFolderCode(s);
    await s.shows('[data-kernel-entry]');
    expect(s.host.querySelector('.kernel-gate')).toBeNull();
  });

  test('une publication qui ne s’ouvre pas se montre dans SA puce', async () => {
    const s = await screen({ own: 'KEPT_POST', spoilt: true });
    await s.press('[data-kernel-tab="PUBLICATIONS"]');
    await s.shows('.kernel-gate');
    await typeFolderCode(s);
    await s.shows('[data-kernel-entry]');
    expect(s.host.textContent).toContain(kernelTextOf('fr').say('kernel.kept.unreadable'));
  });

  test('les réglages l’offrent aux trois genres, et disent ce que cela change', async () => {
    const s = await screen();
    await s.press('[data-kernel-action="settings"]');
    await s.shows('[data-kernel-own]');
    expect([...s.host.querySelectorAll<HTMLElement>('[role="switch"][data-kernel-own]')].map((line) => line.dataset.kernelOwn)).toEqual(['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'KEPT_MESSAGE', 'KEPT_POST', 'KEPT_COMMUNITY']);
    expect(s.host.textContent).toContain('Ce que tu ajoutes ensuite rejoint son dossier');
    expect(s.host.textContent).toContain('Gardés dans un message');

    await s.press('[data-kernel-own="KEPT_MESSAGE"]');
    for (const stage of ['choose', 'confirm']) {
      await s.shows(`[data-kernel-new-code="${stage}"]`);
      for (const digit of DIGITS) await s.press(`[data-kernel-key="${digit}"]`);
    }
    await mounter.settleUntil(() => s.host.querySelector('[data-kernel-own="KEPT_MESSAGE"]')?.getAttribute('aria-checked') === 'true', 'code posé', 600);
    expect(s.bench.gateway.places()).toEqual(['KEPT_MESSAGE', 'KEPT']);
    expect(s.host.textContent).not.toContain('Gardés dans un message');
  });

  test('retirer le code d’un genre fermé le demande, puis ramène tout', async () => {
    const s = await screen({ own: 'KEPT_MESSAGE' });
    await s.press('[data-kernel-action="settings"]');
    await s.press('[data-kernel-own="KEPT_MESSAGE"]');
    await s.shows('[data-kernel-settings="return"] .kernel-gate');
    await typeFolderCode(s);
    await s.shows('[data-kernel-settings="home"]');
    expect(s.host.querySelector('[data-kernel-own="KEPT_MESSAGE"]')?.getAttribute('aria-checked')).toBe('false');
    expect(s.bench.gateway.places()).toEqual(['KEPT', 'KEPT']);
  });

  test('ce qui ne s’ouvre pas garde le code, et l’écran le dit', async () => {
    const s = await screen({ own: 'KEPT_MESSAGE', spoilt: true });
    await s.press('[data-kernel-action="settings"]');
    await s.press('[data-kernel-own="KEPT_MESSAGE"]');
    await s.shows('[data-kernel-settings="return"] .kernel-gate');
    await typeFolderCode(s);
    await s.says('Des éléments de ce dossier ne s’ouvrent pas.');
    expect(s.bench.gateway.places()).toEqual(['KEPT_MESSAGE', 'KEPT']);
  });
});
