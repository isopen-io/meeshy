import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { attachmentDefaults, message } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import type { KernelKeptPreview } from '@/lib/kernel/kernel-kept-preview';
import { lossOf } from '@/lib/kernel/kernel-leftover';
import { createActMounter } from '@/test-support/act-mount';
import { patchGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, secretFile, settle } from '@/test-support/kernel-bench';
import { keepSheetBench, type KeepRead } from '@/test-support/kernel-keep-sheet-bench';
import { frozenMessage } from '@/test-support/kernel-kept-parcel';

import { itemOf, keepEndPill } from './kernel-keep-door';

const ITEMS = '/api/v1/me/kernel/items';
const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
beforeEach(() => {
  tab = 'visible';
  giveBack = patchGlobal(document, 'visibilityState', { get: () => tab });
});
afterEach(async () => {
  await mounter.unmountAll();
  giveBack();
});
afterAll(() => releaseHappyDomIfRegistered());

/** L'onglet passe derrière un autre, ou revient. */
let tab: DocumentVisibilityState = 'visible';
const see = (state: DocumentVisibilityState): void => {
  tab = state;
  document.dispatchEvent(new Event('visibilitychange'));
};
let giveBack: () => void = () => undefined;

const PREVIEW: KernelKeptPreview = { author: 'Awa', sentAt: '2026-12-20T08:30:00.000Z', messageType: 'image', excerpt: 'Rendez-vous à 8 h', shape: 'several', pieces: 3, categories: ['IMAGE', 'VIDEO'] };
const bench = keepSheetBench(mounter);
const messageItem = (read: KeepRead, change: Partial<KernelKeptPreview> = {}): KernelKeepItem => ({ id: 'message:m-1', name: 'Awa', category: 'KEPT', message: { ...PREVIEW, ...change }, read });
const messageSheet = (read: KeepRead, change?: Partial<KernelKeptPreview>) => bench(read, undefined, 'u:lea', [], 'fr', [], messageItem(read, change));
type Sheet = Awaited<ReturnType<typeof messageSheet>>;
/** Le Kernel tient déjà ce message. */
const HOLDS_IT: Parameters<typeof bench>[1] = async ({ another }) => {
  const maker = another();
  await maker.create(CODE, 'alphanumeric');
  await maker.library.add(frozenMessage().incoming);
  await maker.leave();
};
const heldSheet = (read: KeepRead, more: readonly KernelKeepItem[] = []) => {
  const item = messageItem(read);
  return bench(item.read, HOLDS_IT, 'u:lea', more, 'fr', [], more.length === 0 ? item : undefined);
};
const MAYBE = { kind: 'warning', message: 'Impossible de vérifier si le message est gardé. Regarde dans ton Kernel.', retries: false };

const text = () => kernelTextOf('fr');
const pills = (s: Sheet) => s.seen.ends.map((end) => keepEndPill(end, text(), () => undefined)).map((pill) => ({ kind: pill.kind, message: pill.message, retries: pill.action !== undefined }));
const waiting = (s: Sheet): readonly string[] => s.session.leftover.store.getState().map(({ id }) => id);
/** Un message dont la lecture attend qu'on la laisse finir. */
const slow = () => {
  const { incoming, refuse } = frozenMessage();
  const seen: { arrive: () => void; signal?: AbortSignal } = { arrive: () => undefined };
  const gate = new Promise<void>((resolve) => (seen.arrive = resolve));
  const read: KeepRead = (signal) => {
    seen.signal = signal;
    return gate.then((): KernelIncoming => incoming);
  };
  return { incoming, refuse, read, seen };
};
/** Le premier pas nommé échoue, après que la passerelle l'a fait. */
const losing = ({ bench: { gateway } }: Sheet, step: string): void =>
  gateway.answer(ITEMS, () => {
    const request = gateway.seen.at(-1)!;
    const response = gateway.respond(request);
    if (request.method === 'POST')
      gateway.answer(`${ITEMS}/${[...gateway.items.keys()].at(-1)}/${step}`, () => {
        gateway.respond(gateway.seen.at(-1)!);
        return gateway.refuse(500, 'INTERNAL_ERROR');
      });
    return response;
  });

describe('« Ajouter au Kernel » sur un message (#26055)', () => {
  test('la feuille dit d’emblée qui, quoi et combien de fichiers partent avec lui, sans attendre de les lire', async () => {
    const s = await messageSheet(slow().read);
    await s.shows('[data-kernel-code-form]');
    const line = s.host.querySelector('[data-kernel-keep-line]');
    ['Awa', 'Rendez-vous à 8 h', 'Le message et ses fichiers (3) se rangent ensemble dans Conversations.'].forEach((words) => expect(line?.textContent).toContain(words));
    const summary = document.getElementById(s.host.querySelector('dialog')?.getAttribute('aria-describedby') ?? '');
    expect(summary?.textContent).toContain('se rangent ensemble dans Conversations.');
  });

  const shapes: readonly (readonly [KernelKeptPreview['shape'], string])[] = [
    ['text', 'Le message entier se range dans Conversations.'],
    ['photo', 'Le message et sa photo se rangent ensemble dans Conversations.'],
    ['video', 'Le message et sa vidéo se rangent ensemble dans Conversations.'],
    ['voice', 'Le vocal et sa transcription se rangent ensemble dans Conversations.'],
    ['file', 'Le message et son fichier se rangent ensemble dans Conversations.'],
  ];
  for (const [shape, words] of shapes) test(`« ${words} »`, async () => (await messageSheet(slow().read, { shape, excerpt: null })).says(words));

  const ownCode = 'Gardés dans un message, photos et fichiers s’ouvrent avec le code du Kernel.';
  const sheetWithOwnCode = (categories: KernelKeptPreview['categories']) =>
    bench(slow().read, async ({ another }) => {
      const maker = another();
      await maker.create(CODE, 'alphanumeric');
      await maker.setOwnCode('482913', 'VIDEO');
      await maker.leave();
    }, 'u:lea', [], 'fr', [], messageItem(slow().read, { categories }));

  test('la vidéo du message a d’ordinaire son propre code : la feuille dit lequel l’ouvrira ici', async () => {
    const s = await sheetWithOwnCode(['IMAGE', 'VIDEO']);
    await s.says(ownCode);
    const summary = document.getElementById(s.host.querySelector('dialog')?.getAttribute('aria-describedby') ?? '');
    expect(summary?.textContent).toContain(ownCode);
  });

  test('aucune de ses pièces n’a son propre code : la feuille n’en dit rien', async () => {
    const photo = await sheetWithOwnCode(['IMAGE']);
    await photo.shows('[data-kernel-code-form]');
    expect(photo.host.textContent).not.toContain('code du Kernel.');
    const plain = await messageSheet(slow().read);
    await plain.shows('[data-kernel-code-form]');
    expect(plain.host.textContent).not.toContain('code du Kernel.');
  });

  test('le code, puis le message se garde et la feuille le dit ; rien ne se pose dans le navigateur', async () => {
    const s = await messageSheet(async () => frozenMessage().incoming);
    await s.typeCode(CODE);
    await s.says('Message gardé dans le Kernel');
    expect([...s.bench.gateway.items.values()].map(({ json, state }) => [json.category, state])).toEqual([['KEPT', 'COMMITTED']]);
    expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
    await mounter.unmountAll();
    expect(s.seen.ends).toEqual([]);
  });

  test('refusé au dernier moment : la feuille dit pourquoi, sans « Réessayer », et rien n’en reste', async () => {
    const { incoming, refuse } = frozenMessage();
    refuse('gone');
    const s = await messageSheet(async () => incoming);
    await s.typeCode(CODE);
    await s.says('Ce message n’est plus disponible.');
    expect(s.host.querySelector('[data-kernel-action="keep-retry"]')).toBeNull();
    await mounter.unmountAll();
    expect([incoming.itemKey(), s.bench.gateway.items.size, waiting(s), s.seen.ends]).toEqual([null, 0, [], []]);
  });

  test('la feuille fermée en route, il finit seul et le dit', async () => {
    const late = slow();
    const s = await messageSheet(late.read);
    await s.typeCode(CODE);
    await s.says('Chiffrement et envoi');
    await mounter.unmountAll();
    late.seen.arrive();
    await s.until('la fin', () => s.seen.ends.length === 1);
    expect(pills(s)).toEqual([{ kind: 'success', message: 'Message gardé dans le Kernel', retries: false }]);
  });

  test('la feuille fermée en route, puis refusé : la pastille dit pourquoi, sans « Réessayer »', async () => {
    const late = slow();
    const s = await messageSheet(late.read);
    await s.typeCode(CODE);
    await s.says('Chiffrement et envoi');
    await mounter.unmountAll();
    late.refuse('protected');
    late.seen.arrive();
    await s.until('la fin', () => s.seen.ends.length === 1);
    expect(pills(s)).toEqual([{ kind: 'warning', message: 'Ce message disparaît ou se masque : il ne se garde pas.', retries: false }]);
    expect(waiting(s)).toEqual([]);
  });
});

describe('le brouillon d’un message ne survit pas à la sortie (#26055)', () => {
  const EXITS: readonly (readonly [string, (s: Sheet) => unknown])[] = [
    ['verrouiller', (s) => s.bench.vault.lock()],
    ['quitter l’onglet', () => see('hidden')],
  ];
  for (const [name, exit] of EXITS) {
    test(`${name} pendant la lecture : le téléchargement s’arrête, la feuille se ferme, et on le dit`, async () => {
      const late = slow();
      const s = await messageSheet(late.read);
      await s.typeCode(CODE);
      await s.says('Chiffrement et envoi');
      await act(async () => void (await exit(s)));
      expect([late.seen.signal?.aborted, s.seen.closed > 0]).toEqual([true, true]);
      await mounter.unmountAll();
      late.seen.arrive();
      await act(() => settle(20));
      expect([late.incoming.itemKey(), waiting(s), s.bench.gateway.items.size]).toEqual([null, [], 0]);
      expect(pills(s)).toEqual([{ kind: 'warning', message: 'Message non gardé. Recommence depuis la conversation.', retries: false }]);
    });
  }

  test('changer de compte efface tout, sans un mot', async () => {
    const { incoming } = frozenMessage();
    const s = await messageSheet(async () => incoming);
    await act(() => settle(10));
    await s.become('u:tom');
    await mounter.unmountAll();
    expect([incoming.itemKey(), waiting(s), s.seen.ends]).toEqual([null, [], []]);
  });

  test('taper le code ailleurs que dans l’onglet reste possible : tant que le Kernel n’est pas ouvert, la feuille attend', async () => {
    const s = await messageSheet(async () => frozenMessage().incoming);
    await s.shows('[data-kernel-code-form]');
    await act(async () => see('hidden'));
    await act(async () => see('visible'));
    expect(s.seen.closed).toBe(0);
    await s.typeCode(CODE);
    await s.says('Message gardé dans le Kernel');
  });
});

describe('un message déjà dans le Kernel (#26055, #26489)', () => {
  const media = (id: string, name: string, read: KeepRead): KernelKeepItem => ({ id, name, category: 'IMAGE', read });

  test('la feuille le dit, ne dit pas « gardé », et n’en ajoute pas', async () => {
    const s = await heldSheet(async () => frozenMessage().incoming);
    await s.typeCode(CODE);
    await s.says('Déjà dans ton Kernel');
    expect([s.host.textContent?.includes('Awa'), s.host.textContent?.includes('Message gardé'), s.bench.gateway.items.size]).toEqual([true, false, 1]);
  });

  test('la feuille fermée en route, la pastille le dit', async () => {
    const late = slow();
    const s = await heldSheet(late.read);
    await s.typeCode(CODE);
    await s.says('Chiffrement et envoi');
    await mounter.unmountAll();
    late.seen.arrive();
    await s.until('la fin', () => s.seen.ends.length === 1);
    expect(pills(s)).toEqual([{ kind: 'success', message: 'Déjà dans ton Kernel', retries: false }]);
  });

  test('trouvé, puis on quitte le Kernel avant la fin du lot : on ne dit ni « gardé » ni « non gardé »', async () => {
    const late = slow();
    const found = { ...messageItem(async () => frozenMessage().incoming), id: 'message:m-found' };
    const s = await bench(async () => secretFile({ name: 'plage.jpg', mimeType: 'image/jpeg', text: 'sable' }), HOLDS_IT, 'u:lea', [found, media('m3', 'dune.jpg', late.read)]);
    await s.typeCode(CODE);
    await s.says('2 sur 3 déjà gardés');
    await act(async () => s.bench.vault.lock());
    await mounter.unmountAll();
    expect(s.seen.ends.map(({ reason, kept, already, loss, rest }) => [reason, kept, already, loss, rest.map(({ id }) => id)])).toEqual([['locked', ['IMAGE'], 0, 'unconfirmed', ['m3']]]);
    expect(pills(s)[0]?.message).toContain('Impossible de vérifier si le message est gardé. Regarde dans ton Kernel.');
    late.seen.arrive();
  });
});

describe('verrouillé pendant que la passerelle répond (#26055)', () => {
  /** La passerelle retient sa réponse à `isHeld`, déjà appliquée, jusqu'à `go`. */
  const holdingBack = ({ bench: { gateway } }: Sheet, isHeld: (path: string) => boolean) => {
    const seen = { arrived: false, go: (): void => undefined };
    const watch = (path: string): void =>
      gateway.answer(path, () => {
        const request = gateway.seen.at(-1)!;
        const reply = gateway.respond(request);
        if (request.method === 'POST' && request.path === ITEMS) watch(`${ITEMS}/${String([...gateway.items.keys()].at(-1))}/commit`);
        if (!isHeld(request.path)) return reply;
        seen.arrived = true;
        return new Promise((done) => (seen.go = () => done(reply)));
      });
    watch(ITEMS);
    return seen;
  };

  test('la validation était partie, et elle aboutit : le message se dit gardé, jamais « non gardé »', async () => {
    const s = await messageSheet(async () => frozenMessage().incoming);
    const reply = holdingBack(s, (path) => path.endsWith('/commit'));
    await s.typeCode(CODE);
    await s.until('la validation partie', () => reply.arrived);
    await act(async () => s.bench.vault.lock());
    expect(s.seen.closed).toBe(0);
    reply.go();
    await s.says('Message gardé dans le Kernel');
    await mounter.unmountAll();
    expect([s.seen.ends, [...s.bench.gateway.items.values()].map(({ state }) => state)]).toEqual([[], ['COMMITTED']]);
  });

  test('gardé, et le verrou tombe pendant que la liste se relit : il se dit gardé aussi', async () => {
    const s = await messageSheet(async () => frozenMessage().incoming);
    let committed = false;
    const status = { arrived: false, go: (): void => undefined };
    s.bench.gateway.answer(ITEMS, () => {
      const { gateway } = s.bench;
      const request = gateway.seen.at(-1)!;
      const reply = gateway.respond(request);
      if (request.method !== 'POST') return reply;
      gateway.answer(`${ITEMS}/${String([...gateway.items.keys()].at(-1))}/commit`, () => {
        const done = gateway.respond(gateway.seen.at(-1)!);
        committed = true;
        gateway.answer('/api/v1/me/kernel', () => {
          const read = gateway.respond(gateway.seen.at(-1)!);
          if (status.arrived) return read;
          status.arrived = true;
          return new Promise((answer) => (status.go = () => answer(read)));
        });
        return done;
      });
      return reply;
    });
    await s.typeCode(CODE);
    await s.until('la relecture partie', () => committed && status.arrived);
    await act(async () => void s.bench.vault.lock());
    status.go();
    s.bench.gateway.restore();
    await s.says('Message gardé dans le Kernel');
    expect(s.seen.ends).toEqual([]);
  });
});

describe('verrouillé avant de savoir s’il est déjà là (#26055, #26489)', () => {
  test('pendant la recherche : on ne dit ni « gardé » ni « non gardé »', async () => {
    const s = await heldSheet(async () => frozenMessage().incoming);
    const { gateway, vault } = s.bench;
    const list = { asked: false, go: (): void => undefined };
    gateway.answer(ITEMS, () => {
      const request = gateway.seen.at(-1)!;
      const reply = gateway.respond(request);
      if (!request.path.includes('KEPT')) return reply;
      list.asked = true;
      return new Promise((answer) => (list.go = () => answer(reply)));
    });
    await s.typeCode(CODE);
    await s.until('la recherche partie', () => list.asked);
    await mounter.unmountAll();
    await act(async () => void (await vault.lock()));
    list.go();
    await s.until('la fin', () => s.seen.ends.length === 1);
    expect([pills(s), gateway.items.size]).toEqual([[MAYBE], 1]);
  });

  test('entre la réponse « déjà » et sa lecture : pareil', async () => {
    const s = await heldSheet(async () => frozenMessage().incoming);
    const { vault, gateway } = s.bench;
    const { add } = vault.library;
    const answers: unknown[] = [];
    Object.assign(vault.library, {
      add: async (...given: Parameters<typeof add>) => {
        answers.push(await add(...given));
        void vault.lock();
        return answers[0];
      },
    });
    await s.typeCode(CODE);
    await s.until('la fin', () => s.seen.closed > 0);
    await mounter.unmountAll();
    await act(() => settle(20));
    expect([answers, pills(s), gateway.items.size]).toEqual([[{ kept: true, already: true }], [MAYBE], 1]);
  });
});

describe('un envoi coupé se reprend, jamais deux copies (#26055)', () => {
  test('« Réessayer » dans la feuille repart du même élément', async () => {
    let reads = 0;
    const { incoming } = frozenMessage();
    const s = await messageSheet(async () => ((reads += 1), incoming));
    losing(s, 'parts/0');
    await s.typeCode(CODE);
    await s.shows('[data-kernel-action="keep-retry"]');
    s.bench.gateway.restore();
    await s.press('[data-kernel-action="keep-retry"]');
    await s.says('Message gardé dans le Kernel');
    expect([reads, [...s.bench.gateway.items.values()].map(({ json, state }) => [json.clientItemId, state])]).toEqual([1, [[incoming.clientItemId, 'COMMITTED']]]);
  });

  const doubtful = async () => {
    const { incoming } = frozenMessage();
    const s = await messageSheet(async () => incoming);
    losing(s, 'commit');
    await s.typeCode(CODE);
    await s.shows('[data-kernel-action="keep-retry"]');
    await mounter.unmountAll();
    s.bench.gateway.restore();
    return { s, incoming };
  };

  test('sa réponse perdue et la feuille fermée : il est peut-être gardé, on le dit, et le reprendre ne le double pas', async () => {
    const { s, incoming } = await doubtful();
    expect(pills(s)).toEqual([{ kind: 'warning', message: 'Ce message est peut-être déjà gardé. Réessaie : il ne sera pas gardé deux fois.', retries: true }]);
    const [held] = s.session.leftover.store.getState();
    expect([held?.held?.incoming === incoming, incoming.itemKey() !== null]).toEqual([true, true]);
    const { vault, exit } = s.session.enter();
    expect((await vault.unlock(CODE)).kind).toBe('opened');
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect(s.bench.gateway.items.size).toBe(1);
    await act(async () => exit());
  });

  test('l’onglet quitté, ce brouillon s’efface aussi ; reste à regarder dans le Kernel', async () => {
    const { s, incoming } = await doubtful();
    expect(lossOf(s.session.leftover.store.getState())).toBe('unconfirmed');
    await act(async () => see('hidden'));
    expect([waiting(s), incoming.itemKey()]).toEqual([[], null]);
  });

  test('ce qui échoue onglet masqué ne s’attarde pas : la fin dit qu’il n’est pas gardé', async () => {
    const { s, incoming } = await doubtful();
    await act(async () => see('hidden'));
    const again = frozenMessage().incoming;
    expect(s.session.leftover.put([{ ...messageItem(async () => again), held: { incoming: again, item: messageItem(async () => again) } }])).toBe('not-kept');
    expect([again.itemKey(), incoming.itemKey(), waiting(s)]).toEqual([null, null, []]);
  });
});

describe('les fichiers du message se lisent en mémoire, tous ou aucun (#26055)', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => void (globalThis.fetch = realFetch));
  const file = (id: string) => ({ ...attachmentDefaults, id, fileName: `${id}.pdf`, originalName: `${id}.pdf`, mimeType: 'application/pdf', fileUrl: `https://cdn.meeshy.me/${id}` }) as Attachment;
  const asked = () => ({
    message: {
      message: message({ id: 'm-1', conversationId: 'c-a', senderId: 'p-awa', content: 'Deux fichiers', originalLanguage: 'fr', createdAt: new Date('2026-12-20T08:30:00.000Z'), translations: [], attachments: [file('un'), file('deux')] }),
      authorName: 'Awa',
      conversationTitle: 'Famille',
      wasE2EE: false,
      languages: ['fr'],
      keptAtMs: Date.parse('2026-12-23T10:00:00.000Z'),
      recheck: () => null,
    },
  });
  const read = async (answer: (url: string) => Response) => {
    const requests: (readonly [string, RequestCache | undefined])[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push([String(input), init?.cache]);
      return answer(String(input));
    }) as typeof fetch;
    return { result: await itemOf(asked(), kernelTextOf('fr')).read(new AbortController().signal), requests };
  };
  const pdf = (text: string): Response => new Response(new Blob([text], { type: 'application/pdf' }), { status: 200, headers: { 'content-type': 'application/pdf' } });

  test('chacun une fois, hors de tout cache, à sa place dans la copie', async () => {
    const { result, requests } = await read((url) => pdf(url.endsWith('un') ? 'premier' : 'second fichier'));
    expect(requests).toEqual([['https://cdn.meeshy.me/un', 'no-store'], ['https://cdn.meeshy.me/deux', 'no-store']]);
    if (typeof result === 'string') throw new Error(result);
    expect(result.message?.body.pieces.map(({ name, offset, size }) => [name, offset, size])).toEqual([['un.pdf', 0, 7], ['deux.pdf', 7, 14]]);
    expect(await result.source.slice(0, 21).text()).toBe('premiersecond fichier');
    result.release();
  });

  test('l’un manque : rien ne se garde, et on le dit', async () => {
    const { result } = await read((url) => (url.endsWith('un') ? pdf('premier') : new Response(null, { status: 404 })));
    expect(result).toBe('generic');
  });

  test('l’élément porte l’identifiant du message : le refaire reprend celui qui attend, jamais un second', () => {
    expect(itemOf(asked(), kernelTextOf('fr'))).toMatchObject({ id: 'message:m-1', category: 'KEPT', message: { author: 'Awa', excerpt: 'Deux fichiers', shape: 'several', pieces: 2 } });
  });
});
