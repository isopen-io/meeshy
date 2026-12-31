import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelIncoming, kernelLink, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepEnd, KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import { KernelRefused } from '@/lib/kernel/kernel-refusal';
import { createKernelTransport, type KernelResponse, type KernelTransport } from '@/lib/kernel/kernel-transport';
import { createKernelLeftover } from '@/lib/kernel/kernel-leftover';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelFolder, KernelItemRow } from '@/lib/kernel/kernel-wire';
import { idleFetch } from '@/lib/media/idle-fetch';
import { idleUpload } from '@/lib/media/idle-upload';
import { createActMounter } from '@/test-support/act-mount';
import { FakeXhr } from '@/test-support/fake-xhr';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, secretFile, settle, until } from '@/test-support/kernel-bench';
import { kernelDepositBench, LEA, settled } from '@/test-support/kernel-deposit-bench';
import { frozenMessage } from '@/test-support/kernel-kept-parcel';

import { keepWithoutCode } from './kernel-deposit-door';
import { KernelAddedWithoutCode, KernelCodeOnAdd, KernelUnreadableDeposits } from './kernel-deposit-parts';
import { keepEndPill, readMedia } from './kernel-keep-door';
import { KernelKeepSheet } from './kernel-keep-sheet';
import { KernelTextProvider } from './kernel-parts';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

const photo = (name = 'plage.jpg', text = name): KernelIncoming => secretFile({ name, mimeType: 'image/jpeg', text });
const itemOf = (read: KernelKeepItem['read'], id = 'm1'): KernelKeepItem => ({ id, name: 'plage.jpg', category: 'IMAGE', read });

/** Le vrai transport, devant un réseau qui ne prend plus un octet. */
const stuck: KernelTransport = createKernelTransport({ base: '', credential: () => null, identity: () => LEA, upload: (url, init) => idleUpload(20, url, init, () => new FakeXhr()) });

/** Un navigateur qui a déjà ouvert son coffre une fois, refermé ; et ce que la porte répond. */
async function door({ deposits = true, opened = true, through }: { readonly deposits?: boolean; readonly opened?: boolean; readonly through?: (gateway: KernelTransport) => KernelTransport } = {}) {
  const bench = await kernelDepositBench({ deposits });
  const browser = bench.browser(undefined, through);
  const vault = browser.open();
  if (opened) {
    await vault.create(CODE, 'alphanumeric');
    await settled(vault);
    await vault.leave();
  }
  let who: string | null = LEA;
  const watchers = new Set<(account: string | null) => void>();
  const leftover = createKernelLeftover();
  const seen = { ends: [] as KernelKeepEnd[], code: [] as (readonly KernelKeepItem[])[], keptBefore: [] as (readonly KernelFolder[])[], isMessage: [] as boolean[], busy: 0, refreshed: 0 };
  const keep = (items: readonly KernelKeepItem[]): Promise<boolean> =>
    keepWithoutCode({
      session: { leftover, refreshOpen: async () => void (seen.refreshed += 1), account: () => who, watchAccount: (listener) => (watchers.add(listener), () => void watchers.delete(listener)) },
      depositor: browser.depositor,
      owner: LEA,
      items,
      onBusy: () => void (seen.busy += 1),
      onEnd: (end) => void seen.ends.push(end),
      onCode: (rest, kept, isMessage) => void (seen.code.push(rest), seen.keptBefore.push(kept), seen.isMessage.push(isMessage)),
    });
  const become = (next: string | null): void => {
    who = next;
    watchers.forEach((listener) => listener(next));
  };
  /** La passerelle valide le prochain élément, et l'onglet n'en sait rien. */
  const loseTheCommit = (answer: () => Promise<KernelResponse> | KernelResponse = () => Promise.reject(new KernelRefused({ kind: 'unreachable' }))): void => {
    const { gateway } = bench;
    gateway.answer('/api/v1/me/kernel/deposits', () => {
      const created = gateway.respond(gateway.seen.at(-1)!);
      const id = [...gateway.items.keys()].at(-1);
      gateway.answer(`/api/v1/me/kernel/deposits/${id}/commit`, () => {
        gateway.respond(gateway.seen.at(-1)!);
        return answer();
      });
      return created;
    });
  };
  return { bench, browser, vault, seen, keep, become, watchers, leftover, loseTheCommit };
}

describe('garder sans code (#25160)', () => {
  test('le lot part sans feuille et dit où il s’est rangé', async () => {
    const d = await door();
    expect(await d.keep([itemOf(async () => photo()), itemOf(async () => photo('soir.jpg'), 'm2')])).toBe(true);
    await until('fini', () => d.seen.ends.length === 1);
    expect(d.seen.ends[0]).toEqual({ reason: 'kept', kept: ['IMAGE', 'IMAGE'], rest: [] });
    expect([...d.bench.gateway.items.values()].map(({ state }) => state)).toEqual(['DEPOSITED', 'DEPOSITED']);
    expect(d.watchers.size).toBe(0);
  });

  test('une pièce gardée sans son message le dit à la fin, comme sur iPhone (#26551)', async () => {
    const d = await door();
    const piece: KernelKeepItem = { ...itemOf(async () => photo()), pieceOnly: true };
    const saying = () => keepEndPill(d.seen.ends.at(-1)!, kernelTextOf('fr'), () => undefined).message;
    await d.keep([piece]);
    await until('fini', () => d.seen.ends.length === 1);
    expect(saying()).toBe('Gardé dans Images. Seulement la pièce, pas le message.');
    await d.keep([{ ...piece, id: 'm2' }, itemOf(async () => photo('soir.jpg'), 'm3')]);
    await until('le lot est fini', () => d.seen.ends.length === 2);
    expect(saying()).toBe('2 médias gardés dans le Kernel. Seulement la pièce, pas le message.');
    await d.keep([itemOf(async () => photo('soir.jpg'), 'm4')]);
    await until('un média sans message', () => d.seen.ends.length === 3);
    expect(saying()).toBe('Gardé dans Images');
  });

  test('un jumeau dans le même lot ne part qu’une fois, et la fin dit « Gardé » sans compter (#26489)', async () => {
    const d = await door();
    const twin = photo('copie.jpg', 'sable');
    const other = secretFile({ name: 'sable.pdf', mimeType: 'application/pdf', text: 'sable' });
    await d.keep([itemOf(async () => photo('plage.jpg', 'sable')), itemOf(async () => twin, 'm2'), itemOf(async () => other, 'm3')]);
    await until('fini', () => d.seen.ends.length === 1);
    expect(d.seen.ends[0]).toEqual({ reason: 'kept', kept: ['IMAGE', 'DOCUMENT'], rest: [] });
    expect([d.bench.gateway.items.size, twin.itemKey(), d.leftover.underWay.getState().size, d.leftover.store.getState()]).toEqual([2, null, 0, []]);
  });

  test('un fichier changé depuis une validation sans réponse : la fin le dit, sans « Réessayer » ni code (#26489)', async () => {
    const d = await door();
    let text = 'sable';
    const source = Object.assign(new Blob([text]), { slice: (from?: number, to?: number): Blob => new Blob([text]).slice(from, to) });
    d.loseTheCommit();
    await d.keep([itemOf(async () => kernelIncoming({ source, name: 'plage.jpg', mimeType: 'image/jpeg' }))]);
    await until('arrêté', () => d.seen.ends.length === 1);
    d.bench.gateway.restore();
    text = 'dunes';
    await d.keep(d.leftover.among(['m1']));
    await until('dit', () => d.seen.ends.length === 2);
    const pill = keepEndPill(d.seen.ends[1]!, kernelTextOf('fr'), () => undefined);
    expect([pill.message, pill.action]).toEqual(['Ce fichier a changé ou ne se lit plus. Choisis-le de nouveau pour le garder.', undefined]);
    expect([d.seen.code, d.leftover.store.getState(), d.bench.gateway.items.size]).toEqual([[], [], 1]);
  });

  test('un fichier illisible avant toute validation : la fin le dit, sans « Réessayer » ni code, et le reste du lot se garde (#26489)', async () => {
    const d = await door();
    const source = Object.assign(new Blob(['sable']), {
      slice: (): Blob => {
        throw new Error('NotReadableError');
      },
    });
    await d.keep([itemOf(async () => kernelIncoming({ source, name: 'plage.jpg', mimeType: 'image/jpeg' })), itemOf(async () => photo('soir.jpg'), 'm2')]);
    await until('dit', () => d.seen.ends.length === 1);
    expect(d.seen.ends).toEqual([{ reason: 'kept', kept: ['IMAGE'], rest: [], loss: 'file-changed' }]);
    expect(keepEndPill(d.seen.ends[0]!, kernelTextOf('fr'), () => undefined).action).toBeUndefined();
    expect([d.seen.code, d.leftover.store.getState(), d.bench.gateway.items.size]).toEqual([[], [], 1]);
  });

  test('réseau coupé avant la validation, puis repris : le jumeau ne part toujours qu’une fois (#26489)', async () => {
    const d = await door();
    d.bench.gateway.answer('/api/v1/me/kernel/deposits', () => Promise.reject(new KernelRefused({ kind: 'unreachable' })));
    await d.keep([itemOf(async () => photo('plage.jpg', 'sable')), itemOf(async () => photo('copie.jpg', 'sable'), 'm2')]);
    await until('arrêté', () => d.seen.ends.length === 1);
    d.bench.gateway.restore();
    await d.keep(d.leftover.among(['m1', 'm2']));
    await until('repris', () => d.seen.ends.length === 2);
    expect([d.seen.ends[1]?.kept, d.bench.gateway.items.size, d.leftover.store.getState()]).toEqual([['IMAGE'], 1, []]);
  });

  test('déjà dans le Kernel ou non, l’ajout sans code demande les mêmes choses et dit la même : il ne cherche rien (#26489)', async () => {
    const d = await door();
    const askedFor = async (file: KernelIncoming, times: number): Promise<readonly string[]> => {
      const from = d.bench.gateway.seen.length;
      await d.keep([itemOf(async () => file)]);
      await until('gardé', () => d.seen.ends.length === times);
      await settle(20);
      return d.bench.gateway.paths().slice(from).map((path) => path.replace(/[0-9a-f-]{16,}|item-\d+|\/\d+/gi, '/#'));
    };
    const unknown = await askedFor(photo('plage.jpg', 'sable'), 1);
    const known = await askedFor(photo('plage.jpg', 'sable'), 2);
    expect(known).toEqual(unknown);
    expect(d.seen.ends[1]).toEqual(d.seen.ends[0]!);
    expect(d.bench.gateway.items.size).toBe(2);
  });

  test('deux liens d’un même lot ne sont pas des jumeaux (#26489)', async () => {
    const d = await door();
    const vault = d.browser.open();
    await vault.unlock(CODE);
    await vault.library.add(kernelLink({ kind: 'community', id: 'c1' }, 'Photographes'));
    await settled(vault);
    await vault.leave();
    const linkItem = (id: string): KernelKeepItem => {
      const target = { kind: 'post', id, type: 'POST' } as const;
      return { id: `link:post:${id}`, name: id, category: 'KEPT', link: target, read: async () => kernelLink(target, id) };
    };
    expect(await d.keep([linkItem('p1'), linkItem('p2')])).toBe(true);
    await until('gardés', () => d.seen.ends.length === 1);
    expect([d.seen.ends[0]?.kept, d.bench.gateway.items.size]).toEqual([['KEPT', 'KEPT'], 3]);
  });

  test('la passerelle ne l’annonce pas : le code, sans rien lire ni demander', async () => {
    const d = await door({ deposits: false });
    const from = d.bench.gateway.seen.length;
    let reads = 0;
    expect(await d.keep([itemOf(async () => ((reads += 1), photo()))])).toBe(false);
    expect([reads, d.bench.gateway.seen.length - from]).toEqual([0, 0]);
  });

  const messageItem = (incoming: KernelIncoming): KernelKeepItem => ({ id: 'message:m-1', name: 'Awa', category: 'KEPT', message: { author: 'Awa', sentAt: '2026-12-20T08:30:00.000Z', messageType: 'text', excerpt: 'Bonjour', shape: 'text', pieces: 0, categories: [] }, read: async () => incoming });
  const said = (end: KernelKeepEnd | undefined) => (end === undefined ? undefined : keepEndPill(end, kernelTextOf('fr'), () => undefined));

  /** Le dossier des éléments gardés existe déjà, et sa clé d'ajout est connue de ce navigateur. */
  const doorWithFolder = async () => {
    const d = await door();
    await d.vault.unlock(CODE);
    await d.vault.library.add(kernelLink({ kind: 'community', id: 'c-1' }, 'Photographes'));
    await d.vault.leave();
    await d.vault.unlock(CODE);
    await settled(d.vault);
    await d.vault.leave();
    return d;
  };

  test('un message entier part sans code, et se dit message (#26055)', async () => {
    const d = await doorWithFolder();
    expect(await d.keep([messageItem(frozenMessage().incoming)])).toBe(true);
    await until('fini', () => d.seen.ends.length === 1);
    expect(said(d.seen.ends[0])).toMatchObject({ kind: 'success', message: 'Message gardé dans le Kernel' });
    expect([...d.bench.gateway.items.values()].map(({ json, state }) => [json.category ?? json.folder, state])).toEqual([['KEPT', 'COMMITTED'], ['KEPT', 'DEPOSITED']]);
  });

  test('deux messages d’un même lot aux contenus pareils ne sont pas des jumeaux : chacun part (#26055, #26489)', async () => {
    const d = await doorWithFolder();
    const other = frozenMessage({ ref: { conversationId: 'c-awa', messageId: 'm-2', wasE2EE: false } }).incoming;
    await d.keep([messageItem(frozenMessage().incoming), { ...messageItem(other), id: 'message:m-2' }]);
    await until('fini', () => d.seen.ends.length === 1);
    expect(d.seen.ends[0]).toEqual({ reason: 'kept', kept: ['KEPT', 'KEPT'], isMessage: true, rest: [] });
    expect(d.bench.gateway.items.size).toBe(3);
  });

  test('un message parti sans code, puis le code pour le reste : la suite sait que c’était un message (#26055, #26489)', async () => {
    const d = await doorWithFolder();
    const refused = async (): Promise<KernelIncoming> => {
      d.bench.gateway.answer('/api/v1/me/kernel/deposits', () => d.bench.gateway.refuse(409, 'KERNEL_DEPOSIT_INBOX_FULL'));
      return photo('soir.jpg');
    };
    await d.keep([messageItem(frozenMessage().incoming), itemOf(refused, 'm2')]);
    await until('le code', () => d.seen.code.length === 1);
    expect([d.seen.keptBefore, d.seen.isMessage]).toEqual([[['KEPT']], [true]]);
    expect(said({ reason: 'kept', kept: ['KEPT'], already: 1, isMessage: true, rest: [] })?.message).toBe('Message gardé dans le Kernel · Déjà dans ton Kernel : 1');
  });

  test('supprimé pendant l’envoi, un message ne se garde pas ; on le dit, et ni le code ni « Réessayer » ne se proposent (#26055)', async () => {
    const d = await doorWithFolder();
    const { incoming, refuse } = frozenMessage();
    const reading: KernelKeepItem = { ...messageItem(incoming), read: async () => (refuse('gone'), incoming) };
    await d.keep([reading]);
    await until('fini', () => d.seen.ends.length === 1);
    expect([d.seen.code.length, d.bench.gateway.items.size, incoming.itemKey(), d.leftover.store.getState()]).toEqual([0, 1, null, []]);
    const pill = said(d.seen.ends[0]);
    expect([pill?.message, pill?.action]).toEqual(['Ce message n’est plus disponible.', undefined]);
  });

  /** La copie d'un message refusé après coup attend la prochaine ouverture du Kernel (#26565). */
  const refusedAfterwards = async (d: Awaited<ReturnType<typeof doorWithFolder>>) => {
    const pill = said(d.seen.ends.at(-1));
    expect([pill?.message, pill?.action, d.leftover.store.getState(), d.seen.code.length]).toEqual(['Ce message n’est plus disponible.', undefined, [], 0]);
    const due = d.browser.pins.pin(LEA)?.withdrawals ?? [];
    expect(due).toEqual([[...d.bench.gateway.items.keys()].at(-1)!]);
    return due[0]!;
  };
  const openShelf = async (d: Awaited<ReturnType<typeof doorWithFolder>>) => {
    const from = d.bench.gateway.seen.length;
    d.vault.reads(true);
    await d.vault.unlock(CODE);
    await settled(d.vault);
    await d.vault.library.loadReadable();
    const asked = d.bench.gateway.seen.slice(from).map(({ method, path }) => `${method} ${path.replace('/api/v1/me/kernel', '').split('&')[0]}`);
    return { asked, shown: d.vault.store.getState().library.entries.KEPT?.length };
  };

  test('supprimé pendant que la réponse de sa validation se perd : on le dit, et sa copie part à la prochaine ouverture, avant la liste (#26565)', async () => {
    const d = await doorWithFolder();
    const { incoming, refuse } = frozenMessage();
    d.loseTheCommit(() => {
      refuse('gone');
      return Promise.reject(new KernelRefused({ kind: 'unreachable' }));
    });
    await d.keep([messageItem(incoming)]);
    await until('fini', () => d.seen.ends.length === 1);
    const copy = await refusedAfterwards(d);
    expect(incoming.itemKey()).toBeNull();
    d.bench.gateway.restore();
    const { asked, shown } = await openShelf(d);
    expect([shown, d.bench.gateway.items.has(copy), d.browser.pins.pin(LEA)?.withdrawals]).toEqual([1, false, []]);
    expect(asked.indexOf(`DELETE /items/${copy}`)).toBeGreaterThan(-1);
    expect(asked.indexOf(`DELETE /items/${copy}`)).toBeLessThan(asked.indexOf('GET /items?category=KEPT'));
    expect(asked).toContain('GET /items?category=KEPT');
  });

  test('la passerelle répond « déjà gardé » : le portillon se relit, et refuse le message supprimé entre-temps (#26565)', async () => {
    const d = await doorWithFolder();
    const { incoming, refuse } = frozenMessage();
    d.loseTheCommit();
    await d.keep([messageItem(incoming)]);
    await until('arrêté', () => d.seen.ends.length === 1);
    expect([d.seen.ends[0]?.reason, d.browser.pins.pin(LEA)?.withdrawals]).toEqual(['offline', []]);
    d.bench.gateway.restore();
    refuse('gone');
    await d.keep(d.leftover.store.getState());
    await until('refusé', () => d.seen.ends.length === 2);
    await refusedAfterwards(d);
  });

  test('« déjà gardé » et toujours là : il est gardé, une fois, et rien n’est à retirer (#26565)', async () => {
    const d = await doorWithFolder();
    d.loseTheCommit();
    await d.keep([messageItem(frozenMessage().incoming)]);
    await until('arrêté', () => d.seen.ends.length === 1);
    d.bench.gateway.restore();
    await d.keep(d.leftover.store.getState());
    await until('gardé', () => d.seen.ends.length === 2);
    expect([said(d.seen.ends[1])?.message, d.bench.gateway.items.size, d.browser.pins.pin(LEA)?.withdrawals]).toEqual(['Message gardé dans le Kernel', 2, []]);
  });

  test('un retrait qui échoue reste à faire ; une copie déjà partie est retirée (#26565)', async () => {
    const d = await doorWithFolder();
    const { incoming, refuse } = frozenMessage();
    d.loseTheCommit(() => {
      refuse('gone');
      return Promise.reject(new KernelRefused({ kind: 'unreachable' }));
    });
    await d.keep([messageItem(incoming)]);
    await until('fini', () => d.seen.ends.length === 1);
    const copy = await refusedAfterwards(d);
    d.bench.gateway.restore();
    d.bench.gateway.answer(`/api/v1/me/kernel/items/${copy}`, () => Promise.reject(new KernelRefused({ kind: 'unreachable' })));
    expect([(await openShelf(d)).shown, d.browser.pins.pin(LEA)?.withdrawals]).toEqual([2, [copy]]);
    await d.vault.leave();
    d.bench.gateway.restore();
    d.bench.gateway.items.delete(copy);
    expect([(await openShelf(d)).shown, d.browser.pins.pin(LEA)?.withdrawals]).toEqual([1, []]);
  });

  test('une validation refusée n’a rien gardé : il n’y a rien à retirer (#26565)', async () => {
    const d = await doorWithFolder();
    const { incoming, refuse } = frozenMessage();
    const { gateway } = d.bench;
    gateway.answer('/api/v1/me/kernel/deposits', () => {
      const created = gateway.respond(gateway.seen.at(-1)!);
      gateway.answer(`/api/v1/me/kernel/deposits/${[...gateway.items.keys()].at(-1)}/commit`, () => {
        refuse('gone');
        return gateway.refuse(409, 'KERNEL_QUOTA_EXCEEDED');
      });
      return created;
    });
    await d.keep([messageItem(incoming)]);
    await until('arrêté', () => d.seen.ends.length === 1);
    expect([d.seen.ends[0]?.reason, d.browser.pins.pin(LEA)?.withdrawals]).toEqual(['full', []]);
  });

  test('le compte sort pendant la validation : la conversation effacée ne fait rien retirer (#26565)', async () => {
    const d = await doorWithFolder();
    const { incoming, refuse } = frozenMessage();
    d.loseTheCommit(() => {
      refuse('gone');
      d.become(null);
      return Promise.reject(new KernelRefused({ kind: 'unreachable' }));
    });
    await d.keep([messageItem(incoming)]);
    await until('arrêté', () => d.watchers.size === 0);
    expect([d.seen.ends, d.browser.pins.pin(LEA)?.withdrawals]).toEqual([[], []]);
  });

  test('un refus en route : la feuille du code reprend le MÊME élément et le reste, sans un mot', async () => {
    const d = await door();
    d.bench.gateway.answer('/api/v1/me/kernel/deposits', () => d.bench.gateway.refuse(409, 'KERNEL_DEPOSIT_INBOX_FULL'));
    const first = photo();
    expect(await d.keep([itemOf(async () => first), itemOf(async () => photo(), 'm2')])).toBe(true);
    await until('le code', () => d.seen.code.length === 1);
    expect(d.seen.ends).toEqual([]);
    const [rest] = d.seen.code;
    expect(rest?.map(({ id }) => id)).toEqual(['m1', 'm2']);
    expect(await rest?.[0]?.read(new AbortController().signal)).toBe(first);
    first.release();
    expect(await rest?.[0]?.read(new AbortController().signal)).toBe(first);
  });

  test('un lot entamé puis refusé : la feuille sait ce qui est gardé, et le reste se reprend même sans elle', async () => {
    const d = await door();
    const path = '/api/v1/me/kernel/deposits';
    const refuseNext = async (): Promise<KernelIncoming> => {
      d.bench.gateway.answer(path, () => d.bench.gateway.refuse(409, 'KERNEL_DEPOSIT_INBOX_FULL'));
      return photo('soir.jpg');
    };
    await d.keep([itemOf(async () => photo()), itemOf(refuseNext, 'm2'), itemOf(async () => photo(), 'm3')]);
    await until('le code', () => d.seen.code.length === 1);
    expect([d.bench.gateway.items.size, d.seen.keptBefore]).toEqual([1, [['IMAGE']]]);
    expect(d.leftover.store.getState().map(({ id }) => id)).toEqual(['m2', 'm3']);
  });

  test('sans réseau : ce qui manque se dit, et « Réessayer » reprend le même élément', async () => {
    const d = await door();
    let reads = 0;
    const path = '/api/v1/me/kernel/deposits';
    d.bench.gateway.answer(path, () => Promise.reject(new KernelRefused({ kind: 'unreachable' })));
    await d.keep([itemOf(async () => ((reads += 1), photo()))]);
    await until('arrêté', () => d.seen.ends.length === 1);
    expect(d.seen.ends[0]?.reason).toBe('offline');
    expect(d.leftover.store.getState().map(({ id }) => id)).toEqual(['m1']);
    d.bench.gateway.restore();
    expect(await d.keep(d.leftover.among(d.seen.ends[0]!.rest.map(({ id }) => id)))).toBe(true);
    await until('gardé', () => d.seen.ends.length === 2);
    expect([d.seen.ends[1]?.reason, d.bench.gateway.items.size, d.leftover.store.getState()]).toEqual(['kept', 1, []]);
    const sent = d.bench.gateway.seen.filter((request) => request.method === 'POST' && request.path === path).map(({ json }) => [json?.clientItemId, json?.depositSeal]);
    expect([reads, sent.length, new Set(sent.map(String)).size]).toEqual([1, 2, 1]);
  });

  test('la validation appliquée, sa réponse perdue : repris par le reliquat, l’élément n’est pas gardé deux fois', async () => {
    const d = await door();
    const { gateway } = d.bench;
    d.loseTheCommit();
    let reads = 0;
    await d.keep([itemOf(async () => ((reads += 1), photo()))]);
    await until('arrêté', () => d.seen.ends.length === 1);
    expect([d.seen.ends[0]?.reason, gateway.items.size]).toEqual(['offline', 1]);
    gateway.restore();
    await d.keep(d.leftover.store.getState());
    await until('gardé', () => d.seen.ends.length === 2);
    expect([d.seen.ends[1]?.reason, gateway.items.size, reads, d.leftover.store.getState()]).toEqual(['kept', 1, 1, []]);
  });

  test('deux gestes sur le même média, pendant que le premier part : un seul élément', async () => {
    const d = await door();
    const twice = await Promise.all([d.keep([itemOf(async () => photo())]), d.keep([itemOf(async () => photo())])]);
    await until('gardé', () => d.seen.ends.length === 1);
    await settle(50);
    expect([twice, d.seen.busy, d.bench.gateway.items.size, d.seen.ends.length]).toEqual([[true, true], 1, 1, 1]);
  });

  test('« Réessayer » deux fois sur le reliquat : chaque média une fois', async () => {
    const d = await door();
    d.leftover.put([itemOf(async () => photo()), itemOf(async () => photo('soir.jpg'), 'm2')]);
    await Promise.all([d.keep(d.leftover.store.getState()), d.keep(d.leftover.store.getState())]);
    await until('gardés', () => d.seen.ends.length === 1);
    await settle(50);
    expect([d.bench.gateway.items.size, d.seen.ends.length, d.leftover.store.getState()]).toEqual([2, 1, []]);
  });

  test('un média déjà gardé, et dit gardé, se garde de nouveau si on le redemande', async () => {
    const d = await door();
    for (const times of [1, 2]) {
      await d.keep([itemOf(async () => photo())]);
      await until('gardé', () => d.seen.ends.length === times);
    }
    expect([d.bench.gateway.items.size, d.seen.busy]).toEqual([2, 0]);
  });

  test('le geste refait sur le média reprend l’élément que le reliquat tient', async () => {
    const d = await door();
    d.loseTheCommit();
    await d.keep([itemOf(async () => photo())]);
    await until('arrêté', () => d.seen.ends.length === 1);
    d.bench.gateway.restore();
    let reads = 0;
    await d.keep([itemOf(async () => ((reads += 1), photo()))]);
    await until('gardé', () => d.seen.ends.length === 2);
    expect([d.bench.gateway.items.size, reads, d.leftover.store.getState()]).toEqual([1, 0, []]);
  });

  test('validé, puis un 502 : le code est demandé, le reliquat tient l’élément, et le geste suivant ne le double pas', async () => {
    const d = await door();
    d.loseTheCommit(() => d.bench.gateway.refuse(502, ''));
    await d.keep([itemOf(async () => photo())]);
    await until('le code', () => d.seen.code.length === 1);
    expect(d.leftover.store.getState().map(({ id }) => id)).toEqual(['m1']);
    d.bench.gateway.restore();
    await d.keep([itemOf(async () => photo())]);
    await until('gardé', () => d.seen.ends.length === 1);
    expect(d.bench.gateway.items.size).toBe(1);
  });

  test('« Écarter » pendant la reprise l’arrête : rien de plus n’est gardé, ni dit', async () => {
    const d = await door();
    const first = photo();
    d.leftover.put([itemOf(async () => first), itemOf(async () => photo('soir.jpg'), 'm2')]);
    await d.keep(d.leftover.store.getState());
    d.leftover.clear();
    await settle(300);
    expect([[...d.bench.gateway.items.values()].filter(({ state }) => state === 'DEPOSITED').length, d.seen.ends, d.leftover.store.getState(), first.itemKey()]).toEqual([0, [], [], null]);
    await d.keep([itemOf(async () => photo())]);
    await until('un geste neuf', () => d.seen.ends.length === 1);
    expect(d.seen.ends[0]?.reason).toBe('kept');
  });

  test('« Écarter » pendant que le statut se lit, le code exigé : la feuille ne s’ouvre que pour ce qui reste', async () => {
    const d = await door();
    const { gateway } = d.bench;
    /** Le réglage vient d'être activé ailleurs, et le reliquat s'écarte avant que le statut ne le dise. */
    const discardedMeanwhile = (items: readonly KernelKeepItem[]): Promise<boolean> => {
      gateway.answer('/api/v1/me/kernel', async () => {
        d.leftover.clear();
        return gateway.refuse(503, '');
      });
      return d.keep(items);
    };
    d.leftover.put([itemOf(async () => photo())]);
    expect([await discardedMeanwhile(d.leftover.store.getState()), d.seen.code, d.seen.ends]).toEqual([true, [], []]);
    d.leftover.put([itemOf(async () => photo())]);
    expect(await discardedMeanwhile([...d.leftover.store.getState(), itemOf(async () => photo('soir.jpg'), 'm2')])).toBe(true);
    expect(d.seen.code.map((rest) => rest.map(({ id }) => id))).toEqual([['m2']]);
    expect([d.seen.keptBefore, d.leftover.underWay.getState().size]).toEqual([[[]], 0]);
  });

  test('le téléchargement se fige : le média va au reliquat, et se reprend', async () => {
    const d = await door();
    const frozen: typeof fetch = (async () => new Response(new ReadableStream({ start: (controller) => controller.enqueue(new Uint8Array([1])) }), { headers: { 'Content-Length': '9' } })) as unknown as typeof fetch;
    const media = { id: 'm1', fileUrl: 'https://media.invalid/a.jpg', mimeType: 'image/jpeg', originalName: 'plage.jpg' };
    let turn = 0;
    await d.keep([itemOf((signal) => (turn++ === 0 ? readMedia(media, signal, kernelTextOf('fr'), idleFetch(30, frozen)) : Promise.resolve(photo())))]);
    await until('arrêté', () => d.seen.ends.length === 1);
    expect([d.seen.ends[0]?.reason, d.leftover.store.getState().map(({ id }) => id), d.leftover.underWay.getState().size]).toEqual(['offline', ['m1'], 0]);
    expect(keepEndPill(d.seen.ends[0]!, kernelTextOf('fr'), () => undefined).action?.label).toBe('Réessayer');
    await d.keep(d.leftover.store.getState());
    await until('gardé', () => d.seen.ends.length === 2);
    expect(d.bench.gateway.items.size).toBe(1);
  });

  test('l’envoi se fige : le lot va au reliquat, « Réessayer » le reprend, et rien n’est gardé deux fois (#26492)', async () => {
    const sending = { frozen: true };
    const d = await door({ through: (gateway) => (request) => (request.bytes !== undefined && sending.frozen ? stuck(request) : gateway(request)) });
    const lot = [itemOf(async () => photo()), itemOf(async () => photo('soir.jpg'), 'm2')];
    await d.keep(lot);
    await until('arrêté', () => d.seen.ends.length === 1);
    expect([d.seen.ends[0]?.reason, d.leftover.store.getState().map(({ id }) => id), d.leftover.underWay.getState().size]).toEqual(['offline', ['m1', 'm2'], 0]);
    expect(said(d.seen.ends[0])?.action?.label).toBe('Réessayer');
    sending.frozen = false;
    await d.keep(d.leftover.store.getState());
    await until('gardés', () => d.seen.ends.length === 2);
    expect([[...d.bench.gateway.items.values()].map(({ state }) => state), d.leftover.store.getState()]).toEqual([['DEPOSITED', 'DEPOSITED'], []]);
  });

  test('ce qui vient d’être gardé se relit dans le Kernel ouvert', async () => {
    const d = await door();
    await d.keep([itemOf(async () => photo())]);
    await until('relu', () => d.seen.refreshed === 1);
  });

  test('le compte sort pendant la lecture : tout s’arrête sans un mot, et l’élément s’efface', async () => {
    const d = await door();
    const file = photo();
    let give = (): void => undefined;
    await d.keep([itemOf(() => new Promise((done) => { give = () => done(file); }))]);
    d.become(null);
    give();
    await settle(20);
    expect([d.seen.ends, d.seen.code, d.bench.gateway.items.size, file.itemKey()]).toEqual([[], [], 0, null]);
  });

  test('un lien part sans code dès que son dossier existe ; avant, le code (#26059)', async () => {
    const d = await door();
    const target = { kind: 'post', id: 'p1', type: 'POST' } as const;
    const item: KernelKeepItem = { id: 'link:post:p1', name: 'Au port', category: 'KEPT', link: target, read: async () => kernelLink(target, 'Au port') };
    expect(await d.keep([item])).toBe(false);
    const vault = d.browser.open();
    await vault.unlock(CODE);
    await vault.library.add(kernelLink({ kind: 'community', id: 'c1' }, 'Photographes'));
    await vault.leave();
    const again = d.browser.open();
    await again.unlock(CODE);
    await settled(again);
    await again.leave();
    expect(await d.keep([item])).toBe(true);
    await until('gardé', () => d.seen.ends.length === 1);
    expect(d.seen.ends[0]).toMatchObject({ reason: 'kept', kept: ['KEPT'], rest: [] });
  });
});

const show = (node: React.ReactNode) => mounter.mount(<KernelTextProvider value={kernelTextOf('fr')}>{node}</KernelTextProvider>);
const waits = async (fact: string, holds: () => boolean): Promise<void> => {
  for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
  if (!holds()) throw new Error(`jamais vu : ${fact}`);
};
const open = async (vault: KernelVault): Promise<void> => {
  await vault.unlock(CODE);
  await settled(vault);
};

describe('ce qui se montre', () => {
  test('l’interrupteur bascule et se retient ; absent si la passerelle a fermé l’ajout sans code', async () => {
    const d = await door();
    await open(d.vault);
    const host = await show(<KernelCodeOnAdd vault={d.vault} />);
    const toggle = (): HTMLElement | null => host.querySelector('[data-kernel-setting="code-on-add"]');
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    await act(async () => toggle()?.click());
    await waits('activé', () => toggle()?.getAttribute('aria-checked') === 'true' && d.bench.gateway.deposits.setting.requiresCode);
    d.bench.gateway.deposits.served.available = false;
    await act(async () => {
      await d.vault.refresh();
    });
    expect(host.textContent).toBe('');
  });

  test('le code se demande en une phrase, même au navigateur qui n’a pas encore de clé (#26179)', async () => {
    const d = await door();
    const session = createKernelSession({ createVault: () => d.bench.browser().open(), identity: () => LEA, watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
    const host = await mounter.mount(<KernelKeepSheet session={session} owner={LEA} items={[itemOf(async () => photo())]} text={kernelTextOf('fr')} names={[]} sendPasswordLink={async () => true} onClose={() => undefined} onOpenKernel={() => undefined} onEnd={() => undefined} />);
    await waits('le code', () => host.querySelector('[data-kernel-code-form]') !== null && host.textContent?.includes('Se range dans') === true);
    const pad = host.querySelector('[data-kernel-code-form]')!;
    const above = [...host.querySelectorAll('h2:not([data-sheet-title]), p')].filter((node) => (node.compareDocumentPosition(pad) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
    expect(above.map((node) => node.textContent).filter((words) => words !== '')).toEqual(['Saisis ton code Kernel']);
  });

  test('un élément ajouté sans code le dit, un autre non', async () => {
    const row = { isDeposit: true } as KernelItemRow;
    expect((await show(<KernelAddedWithoutCode row={row} />)).textContent).toBe('Ajouté sans code');
    expect((await show(<KernelAddedWithoutCode row={{ ...row, isDeposit: false }} />)).textContent).toBe('');
  });

  test('les ajouts illisibles se comptent et se retirent d’un geste', async () => {
    const d = await door();
    await d.keep([itemOf(async () => photo())]);
    await until('gardé', () => d.seen.ends.length === 1);
    const [item] = [...d.bench.gateway.items.values()];
    d.bench.gateway.items.set(item!.id, { ...item!, json: { ...item!.json, depositSeal: 'A'.repeat(108) } });
    d.vault.reads(true);
    await open(d.vault);
    await d.vault.library.loadReadable();
    const host = await show(<KernelUnreadableDeposits vault={d.vault} onProblem={() => undefined} />);
    expect(host.textContent).toContain('Ajout illisible');
    await act(async () => host.querySelector<HTMLElement>('[data-kernel-action="remove-unreadable"]')?.click());
    await waits('retiré', () => host.textContent === '' && d.bench.gateway.items.size === 0);
  });
});
