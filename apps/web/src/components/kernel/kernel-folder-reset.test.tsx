import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, FOLDER_CODE, kernelBench, settle } from '@/test-support/kernel-bench';

import { KernelFolderDoor } from './kernel-folder-door';
import { KernelTextProvider } from './kernel-parts';
import { KernelSettings, type SettingsPage } from './kernel-settings';

const LANGUAGES: readonly InterfaceLanguage[] = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];
const NEXT = 'autre-code-88';
const WRONG = 'faux-code-3';
const say = (key: Parameters<ReturnType<typeof kernelTextOf>['say']>[0]): string => kernelTextOf('fr').say(key);

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await Promise.all(LANGUAGES.map(loadKernelCatalog));
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

/** Le Kernel ouvert, devant le dossier VIDEO fermé sous son propre code ; `page` : dans les réglages. */
async function closed({ copied = true, recovers = true, page }: { readonly copied?: boolean; readonly recovers?: boolean; readonly page?: SettingsPage } = {}) {
  const bench = await kernelBench({ recovers });
  await bench.vault.create(CODE, 'alphanumeric');
  await bench.vault.setOwnCode(FOLDER_CODE, 'VIDEO');
  await bench.vault.lock();
  await bench.vault.unlock(CODE);
  if (!copied) bench.gateway.forgetRecovery('VIDEO');
  await bench.vault.refresh();
  const pages: SettingsPage[] = [];
  const shown = (current: SettingsPage | undefined) => (
    <KernelTextProvider value={kernelTextOf('fr')}>
      {current === undefined ? <KernelFolderDoor vault={bench.vault} category="VIDEO" /> : <KernelSettings vault={bench.vault} names={[]} page={current} onPage={(next) => pages.push(next)} sendPasswordLink={async () => true} />}
    </KernelTextProvider>
  );
  const host = await mounter.mount(shown(page));
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 600 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const press = async (action: string): Promise<void> => {
    const selector = `[data-kernel-action="${action}"]`;
    await until(selector, () => host.querySelector(selector) !== null);
    await mounter.click(host.querySelector<HTMLElement>(selector) as HTMLElement);
  };
  const type = async (code: string): Promise<void> => {
    const field = '[data-kernel-code-form] input';
    await until('le pavé du code', () => host.querySelector(`${field}, [data-kernel-action="code-kind"]`) !== null);
    if (host.querySelector(field) === null) await press('code-kind');
    await until('le champ du code', () => host.querySelector(field) !== null);
    mounter.type(host, '[data-kernel-code-form] input', code);
    await act(async () => void host.querySelector('[data-kernel-code-form]')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  };
  return { ...bench, host, until, press, type, pages };
}

describe('« Code oublié », sur la porte d’un dossier (#26902)', () => {
  test('le code du Kernel, puis un nouveau code tapé deux fois : le dossier s’ouvre', async () => {
    const s = await closed();
    await s.press('folder-forgot');
    expect(s.host.textContent).toContain(say('kernel.unlock.prompt'));
    await s.type(CODE);
    await s.press('reset-new');
    await s.type(NEXT);
    await s.until('la confirmation', () => s.host.querySelector('[data-kernel-new-code="confirm"]') !== null);
    await s.type(NEXT);
    await s.until('le dossier ouvert', () => s.vault.isReadable('VIDEO'));
    expect(s.vault.mode('VIDEO')).toBe('OWN_CODE');
  });

  test('« Ouvrir avec le code du Kernel » retire le code', async () => {
    const s = await closed();
    await s.press('folder-forgot');
    await s.type(CODE);
    await s.press('reset-none');
    await s.until('le dossier hérite', () => s.vault.mode('VIDEO') === 'INHERITED' && s.vault.isReadable('VIDEO'));
  });

  test('un code faux y compte pour le Kernel, et l’écran dit ce qui reste', async () => {
    const s = await closed();
    await s.press('folder-forgot');
    await s.type(WRONG);
    await s.until('le refus', () => (s.host.querySelector('[role="alert"]')?.textContent ?? '') !== '');
    expect(s.host.querySelector('[role="alert"]')?.textContent).not.toBe(say('kernel.unlock.wrong'));
    expect(s.gateway.failures()).toBe(1);
  });

  test('le code du dossier, lui, est seulement dit faux, même quand il ne reste qu’un essai au Kernel', async () => {
    const s = await closed();
    s.gateway.setFailures(9);
    await act(() => s.vault.refresh());
    await s.type(WRONG);
    await s.until('le refus', () => (s.host.querySelector('[role="alert"]')?.textContent ?? '') !== '');
    expect(s.host.querySelector('[role="alert"]')?.textContent).toBe(say('kernel.unlock.wrong'));
    expect([s.gateway.failures(), s.gateway.state()]).toEqual([9, 'ACTIVE']);
  });

  test('sans copie, l’écran dit de l’ouvrir d’abord avec son code, et ne demande rien', async () => {
    const s = await closed({ copied: false });
    await s.press('folder-forgot');
    expect(s.host.textContent).toContain(say('kernel.forgot.unavailable'));
    expect(s.host.querySelector('[data-kernel-code-form]')).toBeNull();
    await s.press('reset-cancel');
    expect(s.host.querySelector('[data-kernel-action="code-kind"]')).not.toBeNull();
  });

  test('une passerelle plus ancienne : rien n’est offert', async () => {
    const s = await closed({ recovers: false });
    expect(s.host.querySelector('[data-kernel-action="folder-forgot"]')).toBeNull();
  });

  test('les réglages y mènent aussi, et y reviennent', async () => {
    const door = await closed({ page: { kind: 'return', category: 'VIDEO' } });
    await door.press('folder-forgot');
    expect(door.pages).toEqual([{ kind: 'forgot', category: 'VIDEO' }]);
    const reset = await closed({ page: { kind: 'forgot', category: 'VIDEO' } });
    await reset.type(CODE);
    await reset.press('reset-none');
    await reset.until('le retour', () => reset.pages.length > 0);
    expect([reset.pages, reset.vault.mode('VIDEO')]).toEqual([[{ kind: 'home' }], 'INHERITED']);
  });
});
