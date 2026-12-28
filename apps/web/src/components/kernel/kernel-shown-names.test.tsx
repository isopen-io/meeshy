import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { deviceFile } from '@/lib/kernel/device-file';
import { exportedFile } from '@/lib/kernel/kernel-export';
import { kernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelEntry } from '@/lib/kernel/kernel-library';
import { shownKernelName } from '@/lib/kernel/kernel-names';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench } from '@/test-support/kernel-bench';
import { keepMessage } from '@/test-support/kernel-kept-bench';

import { itemOf } from './kernel-keep-door';
import { KernelScreen } from './kernel-screen';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

const UUID = '3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0';
const MADE = { image: `compressed_${UUID}.jpg`, document: `${UUID}.pdf` } as const;
const READABLE = { image: /^Photo \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.jpg$/, document: /^Document \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.pdf$/ } as const;

async function opened() {
  const bench = await kernelBench();
  const phone = bench.another();
  await phone.create(CODE, 'alphanumeric');
  await phone.library.add(kernelIncoming({ source: new Blob(['sable']), name: MADE.image, mimeType: 'image/jpeg' }));
  await phone.library.add(kernelIncoming({ source: new Blob(['contrat']), name: MADE.document, mimeType: 'application/pdf' }));
  await keepMessage({ gateway: bench.gateway, vault: phone }, {}, [{ bytes: 'zip', mimeType: 'application/zip', name: `${UUID}.zip` }]);
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
  const host = await mounter.mount(<KernelScreen session={session} account="u:lea" text={kernelTextOf('fr')} names={[]} sendPasswordLink={async () => true} onLeave={() => undefined} onOpenLink={() => undefined} onOpenConversation={() => undefined} readFile={deviceFile} />);
  const shows = (selector: string) => mounter.settleUntil(() => host.querySelector(selector) !== null, selector);
  const press = async (selector: string) => {
    await shows(selector);
    await mounter.click(host.querySelector<HTMLElement>(selector) as HTMLElement);
  };
  await shows('[data-kernel-code-form] input');
  mounter.type(host, '[data-kernel-code-form] input', CODE);
  await act(async () => void host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await shows('[data-kernel-home]');
  return { bench, session, host, shows, press };
}

const mediaOf = (originalName: string) => ({ media: { id: 'm1', fileUrl: 'https://media.invalid/a.jpg', mimeType: 'image/jpeg', originalName } });

describe('un nom qu’une app a fabriqué ne se montre pas (#26578)', () => {
  test('dans la grille, un élément sans nom choisi se dit par son genre et son instant', async () => {
    const s = await opened();
    await s.press('[data-kernel-tab="IMAGE"]');
    await s.shows('[data-kernel-entry]');
    expect(s.host.querySelector('[data-kernel-entry]')?.getAttribute('aria-label')).toMatch(READABLE.image);
  });

  test('dans la liste et la visionneuse, de même, jusqu’au fichier téléchargé', async () => {
    const s = await opened();
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.press('[data-kernel-entry]');
    await s.shows('[data-kernel-viewer] h2');
    const title = s.host.querySelector('[data-kernel-viewer] h2')?.textContent ?? '';
    expect(title).toMatch(READABLE.document);
    await s.shows('[data-kernel-action="download"]');
    expect(s.host.querySelector('[data-kernel-action="download"]')?.getAttribute('download')).toBe(title);
    expect(s.host.textContent).not.toContain(UUID);
  });

  test('le fichier d’un message gardé dit « Fichier », jamais son identifiant', async () => {
    const s = await opened();
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.press('[data-kernel-entry]');
    await s.shows('[data-kernel-piece]');
    expect(s.host.querySelector('[data-kernel-piece]')?.textContent).toContain('Fichier');
    expect(s.host.textContent).not.toContain(UUID);
  });

  test('la copie envoyée porte le nom montré', () => {
    const manifest = { name: MADE.image, mimeType: 'image/jpeg', plainSize: 1, addedAtMs: Date.UTC(2026, 11, 7) };
    expect(exportedFile({ manifest } as KernelEntry, new Blob(['x']), kernelTextOf('fr')).name).toBe(shownKernelName(manifest, kernelTextOf('fr')));
  });
});

describe('un nouvel élément se scelle sous un nom lisible (#26578)', () => {
  test('un fichier de l’appareil : son nom choisi, sinon son genre et l’instant', async () => {
    const text = kernelTextOf('fr');
    expect((await deviceFile(new File(['x'], 'plage.jpg', { type: 'image/jpeg' }), text)).name).toBe('plage.jpg');
    expect((await deviceFile(new File(['x'], MADE.image, { type: 'image/jpeg' }), text)).name).toMatch(READABLE.image);
  });

  test('un média de Meeshy : la feuille montre déjà le nom qu’il portera', () => {
    const text = kernelTextOf('fr');
    expect(itemOf(mediaOf('plage.jpg'), text).name).toBe('plage.jpg');
    expect(itemOf(mediaOf(MADE.image), text).name).toMatch(READABLE.image);
    expect(itemOf(mediaOf(''), text).name).toMatch(/^Photo .*\.jpeg$/);
  });

  test('choisis ensemble, deux fichiers du même nom ne se répètent pas', async () => {
    const s = await opened();
    const picker = s.host.querySelector<HTMLInputElement>('input[type="file"]');
    if (picker === null) throw new Error('aucun sélecteur de fichier');
    const files = [new File(['un'], 'bail.pdf', { type: 'application/pdf' }), new File(['deux'], 'bail.pdf', { type: 'application/pdf' })];
    Object.defineProperty(picker, 'files', { value: files, configurable: true });
    await act(async () => void picker.dispatchEvent(new Event('change', { bubbles: true })));
    const shown = () => [...s.host.querySelectorAll('[data-kernel-entry]')].map((row) => row.textContent ?? '');
    await mounter.settleUntil(() => shown().some((said) => said.includes('bail (2).pdf')) && shown().some((said) => said.includes('bail.pdf')), 'les deux baux');
  });
});
