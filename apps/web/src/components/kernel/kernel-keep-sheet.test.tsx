import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, FOLDER_CODE, kernelBench, secretFile, settle } from '@/test-support/kernel-bench';

import { KernelKeepSheet } from './kernel-keep-sheet';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

type Read = (signal: AbortSignal) => Promise<KernelIncoming | KernelProblem>;

async function sheet(read: Read, prepare: (bench: Awaited<ReturnType<typeof kernelBench>>) => Promise<unknown> = async ({ another }) => {
  const maker = another();
  await maker.create(CODE, 'alphanumeric');
  await maker.leave();
}, initially = 'u:lea') {
  const bench = await kernelBench();
  await prepare(bench);
  let who = initially;
  let heard = (): void => undefined;
  const session = createKernelSession({
    createVault: () => bench.vault,
    identity: () => who,
    watchIdentity: (listener) => {
      heard = listener;
      return () => undefined;
    },
    watchState: () => () => undefined,
    document,
    window,
  });
  const seen = { closed: 0, opened: 0 };
  const host = await mounter.mount(
    <KernelKeepSheet
      session={session}
      owner="u:lea"
      name="plage.jpg"
      read={read}
      text={kernelTextOf('fr')}
      names={['lea']}
      sendPasswordLink={async () => true}
      onClose={() => {
        seen.closed += 1;
      }}
      onOpenKernel={() => {
        seen.opened += 1;
      }}
    />,
  );
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const shows = (selector: string): Promise<void> => until(selector, () => host.querySelector(selector) !== null);
  const says = (words: string): Promise<void> => until(words, () => host.textContent?.includes(words) === true);
  const press = async (selector: string): Promise<void> => {
    await shows(selector);
    await act(async () => host.querySelector<HTMLElement>(selector)?.click());
  };
  const typeCode = async (code: string): Promise<void> => {
    await shows('[data-kernel-code-form] input');
    mounter.type(host, '[data-kernel-code-form] input', code);
    await act(async () => host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  };
  const become = (next: string): Promise<void> =>
    act(async () => {
      who = next;
      heard();
    });
  return { bench, host, session, seen, until, shows, says, press, typeCode, become };
}

const photo = (): KernelIncoming => secretFile({ name: 'plage.jpg', mimeType: 'image/jpeg', text: 'sable' });

describe('« Ajouter au Kernel » (#22603)', () => {
  test('le code, puis le média se range et la feuille dit où', async () => {
    const s = await sheet(async () => photo());
    await s.says('plage.jpg');
    await s.typeCode(CODE);
    await s.says('Gardé dans Images');
    expect(s.bench.gateway.items.size).toBe(1);
    await s.press('[data-kernel-action="keep-open"]');
    expect(s.seen.opened).toBe(1);
  });

  test('un média illisible le dit, « Réessayer » le relit', async () => {
    let turn = 0;
    const s = await sheet(async () => (turn++ === 0 ? 'offline' : photo()));
    await s.typeCode(CODE);
    await s.says('Pas de connexion');
    await s.press('[data-kernel-action="keep-retry"]');
    await s.says('Gardé dans Images');
  });

  test('un envoi refusé se reprend avec le MÊME élément : jamais deux fois', async () => {
    let reads = 0;
    const s = await sheet(async () => { reads += 1; return photo(); });
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => s.bench.gateway.refuse(409, 'KERNEL_QUOTA_EXCEEDED'));
    await s.typeCode(CODE);
    await s.shows('[data-kernel-action="keep-retry"]');
    s.bench.gateway.restore();
    await s.press('[data-kernel-action="keep-retry"]');
    await s.says('Gardé dans Images');
    expect([reads, s.bench.gateway.items.size]).toEqual([1, 1]);
  });

  test('un dossier à code propre demande le sien', async () => {
    const s = await sheet(async () => photo(), async ({ another }) => {
      const maker = another();
      await maker.create(CODE, 'alphanumeric');
      await maker.setOwnCode(FOLDER_CODE, 'IMAGE');
      await maker.leave();
    });
    await s.typeCode(CODE);
    await s.says('Saisis le code du dossier Images');
    await s.press('[data-kernel-action="code-kind"]');
    await s.typeCode(FOLDER_CODE);
    await s.says('Gardé dans Images');
  });

  test('fermer avant la fin n’envoie rien : la clé s’efface, la file reste vide', async () => {
    const incoming = photo();
    const s = await sheet(async () => incoming);
    await s.says('plage.jpg');
    await act(async () => settle(10));
    await mounter.unmountAll();
    expect(incoming.itemKey()).toBeNull();
    expect(s.session.adding.store.getState()).toEqual([]);
    expect(s.bench.gateway.items.size).toBe(0);
  });

  test('un autre compte ferme la feuille, et rien ne se range', async () => {
    const incoming = photo();
    const s = await sheet(async () => incoming);
    await act(async () => settle(10));
    await s.typeCode(CODE);
    await s.become('u:tom');
    expect(s.seen.closed).toBe(1);
    await mounter.unmountAll();
    expect(incoming.itemKey()).toBeNull();
    expect(s.host.textContent).not.toContain('Gardé');
  });

  test('le compte a changé avant l’ouverture : la feuille se ferme aussitôt, sans rien lire ni ranger', async () => {
    let reads = 0;
    const s = await sheet(async () => { reads += 1; return photo(); }, undefined, 'u:tom');
    expect([s.seen.closed, reads, s.bench.gateway.items.size]).toEqual([1, 0, 0]);
  });

  test('fermer annule le téléchargement en cours', async () => {
    let signal: AbortSignal | undefined;
    await sheet((given) => { signal = given; return new Promise(() => undefined); });
    expect(signal?.aborted).toBe(false);
    await mounter.unmountAll();
    expect(signal?.aborted).toBe(true);
  });

  test('les octets arrivés après la fermeture sont jetés', async () => {
    const incoming = photo();
    let arrive = (_: KernelIncoming): void => undefined;
    await sheet(() => new Promise((resolve) => { arrive = resolve; }));
    await mounter.unmountAll();
    arrive(incoming);
    await settle();
    expect(incoming.itemKey()).toBeNull();
  });
});
