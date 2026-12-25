import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { apiDeps } from '@/lib/api/deps';
import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import { sessionStore } from '@/lib/api/session';
import { loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelSession } from '@/lib/kernel/kernel';
import { createKernelSession, type KernelSession } from '@/lib/kernel/kernel-session';
import type { PendingAttachment } from '@/lib/send/attachments';
import { modalLayersOpen } from '@/lib/view/modal-layers';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench, secretFile, settle } from '@/test-support/kernel-bench';

import { Composer } from './composer';
import { resumeKernelKeep } from './kernel/kernel-keep-door';

const mounter = createActMounter();
const before = sessionStore.getState().session;
const undo: (() => void)[] = [];
let session: KernelSession;
let gateway: Awaited<ReturnType<typeof kernelBench>>['gateway'];

beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
/** Le coffre de l'application devient celui du banc : même session, passerelle en mémoire. */
beforeEach(async () => {
  const bench = await kernelBench();
  gateway = bench.gateway;
  const maker = bench.another();
  await maker.create(CODE, 'alphanumeric');
  await maker.library.add(secretFile({ name: 'ordonnance.jpg', mimeType: 'image/jpeg', text: 'sable' }));
  await maker.leave();
  session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
  undo.push(
    ...(['adding', 'leftover', 'account', 'watchAccount', 'enter', 'keep'] as const).map((name) => stubGlobal(kernelSession, name, session[name])),
    stubGlobal(apiDeps, 'source', 'gateway'),
    stubGlobal(apiDeps.transport, 'request', async ({ path }: { readonly path: string }) => (path === '/api/v1/me/kernel' || path.startsWith('/api/v1/me/media-library') ? { ok: true, data: [] } : { ok: false, status: 404, error: 'x' })),
  );
  sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-lea', username: 'lea' }, token: 't' } as never });
});
afterEach(async () => {
  await mounter.unmountAll();
  undo.splice(0).forEach((restore) => restore());
  sessionStore.setState({ session: before });
  mediaLibraryAvailability.learnServed();
});
afterAll(() => releaseHappyDomIfRegistered());

const find = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector);
const until = async (fact: string, holds: () => boolean): Promise<void> => {
  for (let turn = 0; turn < 600 && !holds(); turn += 1) await act(() => settle(5));
  if (!holds()) throw new Error(`jamais vu : ${fact} — ${document.body.textContent}`);
};
const press = async (selector: string): Promise<void> => {
  await until(selector, () => find(selector) !== null);
  await act(async () => find(selector)?.click());
};
const typeCode = async (): Promise<void> => {
  await until('le code', () => find('[data-kernel-code-form] input') !== null);
  mounter.type(document.body, '[data-kernel-code-form] input', CODE);
  await act(async () => void find('[data-kernel-code-form]')?.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
};

describe('le vrai composeur et le Kernel (#24421)', () => {
  const joined = async () => {
    const sent: PendingAttachment[] = [];
    await mounter.mount(<Composer onSend={({ attachments }) => void sent.push(...attachments)} />);
    await press('[aria-label="Ouvrir le menu des pièces jointes"]');
    await press('[data-composer-source="meeshy"]');
    await press('[data-own-tab="kernel"]');
    await typeCode();
    await press('[data-kernel-entry]');
    await press('[data-kernel-action="export"]');
    await until('la pièce', () => find('[aria-label="Supprimer ordonnance.jpg"]') !== null);
    return sent;
  };

  test('la pièce envoyée porte sa source et son interdit de disque', async () => {
    const sent = await joined();
    await press('[data-composer-send]');
    await until('l’envoi', () => sent.length === 1);
    expect(sent.map(({ name, memoryOnly, sourceKey }) => [name, memoryOnly, sourceKey?.startsWith('kernel:')])).toEqual([['ordonnance.jpg', true, true]]);
  });

  test('retoucher la vignette dans le panneau retire la pièce', async () => {
    await joined();
    await press('[data-kernel-entry]');
    await until('la pièce partie', () => find('[aria-label="Supprimer ordonnance.jpg"]') === null);
    expect(find('[data-kernel-entry]')?.getAttribute('aria-pressed')).toBe('false');
  });
});

test('« Réessayer » rouvre la feuille sur ce qui manquait, et le range (#24422)', async () => {
  await act(async () => session.leftover.put([{ id: 'm2', name: 'mer.mp4', category: 'VIDEO', read: async () => secretFile({ name: 'mer.mp4', mimeType: 'video/mp4' }) }]));
  await act(() => resumeKernelKeep());
  await until('la feuille', () => (document.body.textContent ?? '').includes('mer.mp4'));
  await typeCode();
  await until('le média gardé', () => (document.body.textContent ?? '').includes('Gardé dans Vidéos'));
  expect([gateway.items.size, session.leftover.store.getState()]).toEqual([2, []]);
  // La feuille se monte dans sa propre racine : aucun hôte ne la démonte, la fermer est à la charge du témoin.
  await press('[data-kernel-action="keep-close"]');
  await until('la feuille fermée', () => !modalLayersOpen());
});
