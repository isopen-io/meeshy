import { describe, expect, test } from 'bun:test';
import { kernelContentDigest, kernelPartDigest } from '@meeshy/shared/types/kernel-object';

import vectors from '../../../../../packages/shared/fixtures/kernel-object.vectors.json';

import { CODE, kernelBench } from '@/test-support/kernel-bench';
import { kernelDepositBench, settled } from '@/test-support/kernel-deposit-bench';
import type { FakeKernelGateway } from '@/test-support/fake-kernel-gateway';

import { concatBytes, utf8, type Bytes } from './bytes';
import { openManifestText, sealManifest, sealPart, sealText } from './kernel-crypto';
import { contentDigestOf, kernelIncoming, kernelLink, manifestOf, type KernelIncoming } from './kernel-incoming';
import type { KernelLinkTarget } from './kernel-kept';
import { decodeManifest, encodeManifest } from './kernel-manifest';
import { createKernelService } from './kernel-service';
import type { KernelResponse, KernelTransport } from './kernel-transport';
import { createKernelVault, type KernelVault } from './kernel-vault';
import type { KernelFolder } from './kernel-wire';
import { opaqueEngine } from './opaque-engine';

const ITEMS = '/api/v1/me/kernel/items';
const PHOTO = 'les octets d’une photo';
const SAME_SIZE = PHOTO.replace('photo', 'phota');
const NOW = Date.parse('2026-12-24T10:00:00Z');
const ALREADY = { kept: true, already: true } as const;

const media = (text: string, { name = 'plage.jpg', mimeType = 'image/jpeg', origin }: { readonly name?: string; readonly mimeType?: string; readonly origin?: string } = {}): KernelIncoming =>
  kernelIncoming({ source: new Blob([text]), name, mimeType, ...(origin === undefined ? {} : { origin }) });

const namesIn = (vault: KernelVault, folder: KernelFolder = 'IMAGE') => (vault.store.getState().library.entries[folder] ?? []).map(({ manifest }) => manifest.name);

async function opened() {
  const bench = await kernelBench();
  await bench.vault.refresh();
  expect(await bench.vault.create(CODE, 'alphanumeric')).toBe('created');
  return bench;
}

const keyOf = (incoming: KernelIncoming): Bytes => {
  const key = incoming.itemKey();
  if (key === null) throw new Error('attendu');
  return key;
};

const rowOf = (gateway: FakeKernelGateway, incoming: KernelIncoming) => {
  const row = [...gateway.items.values()].find(({ json }) => json.clientItemId === incoming.clientItemId);
  if (row === undefined) throw new Error('attendu');
  return row;
};

const reseal = (gateway: FakeKernelGateway, incoming: KernelIncoming, encryptedManifest: string): void => {
  const row = rowOf(gateway, incoming);
  gateway.items.set(row.id, { ...row, json: { ...row.json, encryptedManifest } });
};

/** Gardé par une version d'avant : la même ligne, sans marque. */
async function addUnmarked({ vault, gateway }: { readonly vault: KernelVault; readonly gateway: FakeKernelGateway }, incoming: KernelIncoming) {
  const dek = keyOf(incoming);
  expect(await vault.library.add(incoming)).toEqual({ kept: true });
  reseal(gateway, incoming, await sealManifest(manifestOf(incoming, NOW), dek));
  return rowOf(gateway, incoming);
}

/** La même ligne, servie `count` fois de plus, plus récentes qu'elle. */
const repeat = (gateway: FakeKernelGateway, incoming: KernelIncoming, count: number): void => {
  const row = rowOf(gateway, incoming);
  Array.from({ length: count }, (_, at) => gateway.items.set(`leurre-${String(at)}`, { ...row, id: `leurre-${String(at)}` }));
};

const sentSince = (gateway: FakeKernelGateway) => {
  const from = gateway.paths().length;
  return () => gateway.paths().slice(from).map((path) => path.split('?')[0] ?? '');
};
const downloads = (paths: readonly string[]) => paths.filter((path) => path.startsWith('GET') && path.includes('/parts/'));

/** Une passerelle qui sert les dossiers page par page ; `broken` : la page qui ne vient pas. */
const paged = (gateway: FakeKernelGateway, size: number, broken?: number): KernelTransport => async (request) => {
  const reply = await gateway.transport(request);
  const url = new URL(request.path, 'https://kernel.test');
  if (request.method !== 'GET' || url.pathname !== ITEMS || reply.status !== 200) return reply;
  const page = Number(url.searchParams.get('cursor') ?? 0);
  if (page === broken) return gateway.refuse(500, 'INTERNAL_ERROR');
  const { data } = JSON.parse(new TextDecoder().decode(reply.body)) as { readonly data: readonly unknown[] };
  const hasMore = (page + 1) * size < data.length;
  const body = { success: true, data: data.slice(page * size, (page + 1) * size), pagination: { nextCursor: hasMore ? String(page + 1) : null, hasMore } };
  return { status: 200, body: new TextEncoder().encode(JSON.stringify(body)) };
};

async function reader(transport: KernelTransport): Promise<KernelVault> {
  const vault = createKernelVault({ service: createKernelService({ transport }), opaque: opaqueEngine, now: () => NOW });
  expect(await vault.unlock(CODE)).toEqual({ kind: 'opened' });
  return vault;
}

describe('un média déjà gardé ne se garde pas une seconde fois (C2)', () => {
  test('même contenu, autre nom, autre porte : rien n’est envoyé', async () => {
    const { vault, gateway } = await opened();
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
    const since = sentSince(gateway);
    expect(await vault.library.add(media(PHOTO, { name: 'copie (2).jpg', origin: 'conversation' }))).toEqual(ALREADY);
    expect(since()).toEqual(['GET /items']);
    expect([gateway.items.size, namesIn(vault)]).toEqual([1, ['plage.jpg']]);
  });

  test('un octet différent, à taille égale, est un autre élément', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    expect(new Blob([SAME_SIZE]).size).toBe(new Blob([PHOTO]).size);
    expect(await vault.library.add(media(SAME_SIZE))).toEqual({ kept: true });
    expect(gateway.items.size).toBe(2);
  });

  test('dans un autre dossier, il se garde', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    expect(await vault.library.add(media(PHOTO, { mimeType: 'application/pdf' }))).toEqual({ kept: true });
    expect(gateway.items.size).toBe(2);
  });

  test('deux fichiers vides sont le même', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media('', { mimeType: 'text/plain' }));
    expect(await vault.library.add(media('', { mimeType: 'text/plain', name: 'vide.txt' }))).toEqual(ALREADY);
    expect(gateway.items.size).toBe(1);
  });

  test('un lot de cinq, un jumeau et un déjà gardé : trois éléments de plus', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media('déjà là'));
    const outcomes = [];
    for (const text of ['un', 'deux', 'un', 'déjà là', 'trois']) outcomes.push(await vault.library.add(media(text)));
    expect(outcomes).toEqual([{ kept: true }, { kept: true }, ALREADY, ALREADY, { kept: true }]);
    expect(gateway.items.size).toBe(4);
  });

  test('gardé par un autre appareil, il se reconnaît', async () => {
    const { vault, another, gateway } = await opened();
    const second = another();
    await second.unlock(CODE);
    await vault.library.add(media(PHOTO));
    expect(await second.library.add(media(PHOTO))).toEqual(ALREADY);
    expect(gateway.items.size).toBe(1);
  });

  test('retiré du Kernel, il se garde de nouveau', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    const [entry] = vault.store.getState().library.entries.IMAGE ?? [];
    expect(await vault.library.remove(entry!)).toBeNull();
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
    expect(gateway.items.size).toBe(1);
  });

  test('les doublons d’avant restent, visibles, et rien ne se retire tout seul (C10)', async () => {
    const bench = await opened();
    const first = media(PHOTO, { name: 'avant.jpg' });
    await addUnmarked(bench, first);
    repeat(bench.gateway, first, 1);
    expect(await bench.vault.library.add(media(PHOTO))).toEqual(ALREADY);
    expect([bench.gateway.items.size, namesIn(bench.vault)]).toEqual([2, ['avant.jpg', 'avant.jpg']]);
    expect(bench.gateway.paths().some((path) => path.startsWith('DELETE'))).toBe(false);
  });
});

describe('une ligne sans marque se relit et se compare', () => {
  test('le même contenu, gardé par une version d’avant, est reconnu', async () => {
    const bench = await opened();
    const row = await addUnmarked(bench, media(PHOTO));
    const since = sentSince(bench.gateway);
    expect(await bench.vault.library.add(media(PHOTO, { name: 'copie.jpg' }))).toEqual(ALREADY);
    expect(downloads(since())).toEqual([`GET /items/${row.id}/parts/0`]);
    expect(bench.gateway.items.size).toBe(1);
  });

  test('à taille égale, un contenu différent se garde ; à taille ou type différents, rien ne se télécharge', async () => {
    const bench = await opened();
    await addUnmarked(bench, media(PHOTO));
    const since = sentSince(bench.gateway);
    expect(await bench.vault.library.add(media(SAME_SIZE))).toEqual({ kept: true });
    expect(downloads(since())).toHaveLength(1);
    expect(await bench.vault.library.add(media(`${PHOTO} !`))).toEqual({ kept: true });
    expect(await bench.vault.library.add(media(PHOTO, { mimeType: 'image/png' }))).toEqual({ kept: true });
    expect(downloads(since())).toHaveLength(1);
    expect(bench.gateway.items.size).toBe(4);
  });

  test('un contenu qui ne se lit pas n’empêche pas de garder, ni de reconnaître la ligne suivante', async () => {
    const bench = await opened();
    const first = media(PHOTO);
    const row = await addUnmarked(bench, first);
    bench.gateway.answer(`${ITEMS}/${row.id}/parts/0`, () => bench.gateway.refuse(500, 'INTERNAL_ERROR'));
    expect(await bench.vault.library.add(media(PHOTO))).toEqual({ kept: true });
    expect(bench.gateway.items.size).toBe(2);
    expect(await bench.vault.library.add(media(PHOTO))).toEqual(ALREADY);
  });

  test('des milliers de leurres ne retiennent pas l’ajout : 64 lectures au plus', async () => {
    const bench = await opened();
    const lure = media(SAME_SIZE);
    await addUnmarked(bench, media(PHOTO));
    await addUnmarked(bench, lure);
    repeat(bench.gateway, lure, 62);
    const within = sentSince(bench.gateway);
    expect(await bench.vault.library.add(media(PHOTO))).toEqual(ALREADY);
    expect(downloads(within())).toHaveLength(64);

    repeat(bench.gateway, lure, 63);
    const beyond = sentSince(bench.gateway);
    expect(await bench.vault.library.add(media(PHOTO))).toEqual({ kept: true });
    expect(downloads(beyond())).toHaveLength(64);
  });

  test('un manifeste qui n’est pas de l’UTF-8 ne désigne rien, marque ou non', async () => {
    const { vault, gateway } = await opened();
    const first = media(PHOTO, { name: 'NOM' });
    const dek = keyOf(first);
    await vault.library.add(first);
    const [before = '', after = ''] = (await openManifestText(String(rowOf(gateway, first).json.encryptedManifest), dek)).split('NOM');
    reseal(gateway, first, await sealText(concatBytes(utf8(before), new Uint8Array([0xff]), utf8(after)), dek, 'manifest:v1'));
    const since = sentSince(gateway);
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
    expect(downloads(since())).toEqual([]);
    expect(gateway.items.size).toBe(2);
  });
});

describe('la recherche ne perd jamais un ajout (C4)', () => {
  test('un dossier qui ne se lit pas : il se garde', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    const listing = { times: 0 };
    gateway.answer(ITEMS, () => {
      listing.times += 1;
      gateway.restore();
      return gateway.refuse(500, 'INTERNAL_ERROR');
    });
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
    expect([listing.times, gateway.items.size, vault.store.getState().library.failed]).toEqual([1, 2, {}]);
  });

  test('un dossier lu en partie : rien ne se conclut, même d’une ligne lue', async () => {
    const { vault, gateway } = await opened();
    for (const text of ['un', 'deux', 'trois']) await vault.library.add(media(text));
    const broken = await reader(paged(gateway, 2, 1));
    expect(await broken.library.add(media('trois'))).toEqual({ kept: true });
    expect(gateway.items.size).toBe(4);
    const whole = await reader(paged(gateway, 2));
    expect(await whole.library.add(media('un'))).toEqual(ALREADY);
  });

  for (const [served, looping, reads] of [
    ['toujours la même page', '1', 2],
    ['des pages en cycle', '2', 3],
  ] as const) test(`une passerelle qui rend ${served} n’enferme pas l’ajout, et rien ne se conclut`, async () => {
    const { vault, gateway } = await opened();
    for (const text of ['un', 'deux', 'trois']) await vault.library.add(media(text));
    /** La page demandée par ce curseur est la première, encore. */
    const phone = await reader((request) => paged(gateway, 1)({ ...request, path: request.path.replace(`cursor=${looping}`, 'cursor=0') }));
    const since = sentSince(gateway);
    expect(await phone.library.add(media('trois'))).toEqual({ kept: true });
    const sent = since();
    expect(sent.slice(0, sent.indexOf('POST /items'))).toEqual(Array.from({ length: reads }, () => 'GET /items'));
    expect(gateway.items.size).toBe(4);
  });

  test('au-delà des 2 000 lignes affichées, la recherche va jusqu’au bout', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    const other = media('une autre');
    await vault.library.add(other);
    repeat(gateway, other, 2_100);
    const phone = await reader(paged(gateway, 500));
    expect(await phone.library.add(media(PHOTO))).toEqual(ALREADY);
    expect(namesIn(phone)).toHaveLength(2_000);
    expect(gateway.items.size).toBe(2_102);
  }, 60_000);

  test('sortir du Kernel pendant la recherche l’arrête : rien n’est créé, l’élément reste à garder', async () => {
    const bench = await opened();
    const { vault, gateway } = bench;
    const row = await addUnmarked(bench, media(PHOTO));
    for (const path of [ITEMS, `${ITEMS}/${row.id}/parts/0`]) {
      const waiting = media(PHOTO);
      const since = sentSince(gateway);
      gateway.answer(path, (): KernelResponse => {
        const request = gateway.seen.at(-1);
        if (request === undefined) throw new Error('attendu');
        const reply = gateway.respond(request);
        void vault.leave();
        return reply;
      });
      expect(await vault.library.add(waiting)).toEqual({ kept: false, problem: 'locked' });
      expect(since().filter((sent) => sent === 'POST /items')).toEqual([]);
      expect(waiting.itemKey()).not.toBeNull();
      gateway.restore();
      await vault.unlock(CODE);
    }
    expect(gateway.items.size).toBe(1);
  });

  /** Le Kernel se quitte `later` microtâches après que le dossier a fini de se lire. */
  async function leavingAfter(later: number) {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    const waiting = media(PHOTO);
    let wasHeld = false;
    let wasListing = false;
    const leave = async (): Promise<void> => {
      for (let turn = 0; turn < later; turn += 1) await null;
      wasHeld = waiting.itemKey() !== null;
      void vault.leave();
    };
    const stop = vault.store.subscribe(({ library }) => {
      const isListing = library.listing.includes('IMAGE');
      const hasJustRead = wasListing && !isListing;
      wasListing = isListing;
      if (hasJustRead) void leave();
    });
    const outcome = await vault.library.add(waiting);
    stop();
    return { vault, gateway, waiting, outcome, wasHeld };
  }

  test('sorti juste après la lecture, « déjà » ne se répond pas de mémoire', async () => {
    const { vault, gateway, waiting, outcome } = await leavingAfter(0);
    expect(outcome).toEqual({ kept: false, problem: 'locked' });
    expect([waiting.itemKey() === null, gateway.items.size]).toEqual([false, 1]);
    await vault.unlock(CODE);
    expect(await vault.library.add(waiting)).toEqual(ALREADY);
  });

  test('sorti à n’importe quel instant avant la réponse, elle n’est jamais « déjà »', async () => {
    const runs = await Promise.all(Array.from({ length: 16 }, (_, later) => leavingAfter(later)));
    const heldRuns = runs.filter(({ wasHeld }) => wasHeld);
    // Le balayage va d'une sortie avant la réponse à une sortie après elle : il a donc couvert tout l'intervalle.
    expect([heldRuns.length > 1, heldRuns.length < runs.length]).toEqual([true, true]);
    expect(heldRuns.map(({ outcome }) => outcome)).toEqual(heldRuns.map(() => ({ kept: false, problem: 'locked' })));
  }, 30_000);

  test('un essai déjà commencé garde son chemin : il se retrouverait lui-même', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    const begun = media(PHOTO);
    begun.provenance.startsWithCode();
    const since = sentSince(gateway);
    expect(await vault.library.add(begun)).toEqual({ kept: true });
    expect(since()[0]).toBe('POST /items');
    expect(gateway.items.size).toBe(2);
  });

  test('un fichier que l’appareil ne sait plus lire le dit comme avant', async () => {
    const { vault, gateway } = await opened();
    const gone = kernelIncoming({ source: { size: 4, slice: () => ({ arrayBuffer: () => Promise.reject(new Error('parti')) }) } as unknown as Blob, name: 'parti.jpg', mimeType: 'image/jpeg' });
    expect(await vault.library.add(gone)).toEqual({ kept: false, problem: 'generic' });
    expect([...gateway.items.values()].filter(({ state }) => state === 'COMMITTED')).toEqual([]);
  });
});

describe('la lecture d’avant l’ajout remplace celle d’après', () => {
  test('une seule lecture du dossier ; l’élément paraît en tête et son contenu se lit', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media('ancienne', { name: 'ancienne.jpg' }));
    const since = sentSince(gateway);
    await vault.library.add(media(PHOTO, { name: 'neuve.jpg' }));
    expect(since().filter((path) => path === 'GET /items')).toHaveLength(1);
    expect(namesIn(vault)).toEqual(['neuve.jpg', 'ancienne.jpg']);
    const [entry] = vault.store.getState().library.entries.IMAGE ?? [];
    const content = await vault.library.content(entry!);
    expect('blob' in content && (await content.blob.text())).toBe(PHOTO);
    const shown = () => vault.store.getState().library.entries.IMAGE?.map(({ id, manifest }) => ({ id, manifest }));
    const before = shown();
    await vault.library.loadEntries('IMAGE');
    expect(shown()).toEqual(before);
  });
});

describe('la marque', () => {
  const markIn = async (gateway: FakeKernelGateway, incoming: KernelIncoming, dek: Bytes) => decodeManifest(await openManifestText(String(rowOf(gateway, incoming).json.encryptedManifest), dek))?.object;

  test('elle s’écrit dans le manifeste scellé, et nulle part ailleurs (C11)', async () => {
    const { vault, gateway } = await opened();
    const incoming = media(PHOTO);
    const dek = keyOf(incoming);
    await vault.library.add(incoming);
    const digest = await kernelContentDigest([await kernelPartDigest(utf8(PHOTO))]);
    expect(await markIn(gateway, incoming, dek)).toBe(`media:${digest}`);
    const [sent] = gateway.seen.filter(({ method, path }) => method === 'POST' && path === ITEMS);
    expect(Object.keys(sent?.json ?? {}).toSorted()).toEqual(['category', 'cipherSize', 'clientItemId', 'encryptedManifest', 'partCount', 'wrappedDek']);
    expect(sent?.json?.clientItemId).toBe(incoming.clientItemId);
    const wire = gateway.seen.map(({ path, json }) => `${path} ${JSON.stringify(json ?? {})}`).join('\n');
    expect(wire).not.toContain(digest);
    expect(wire).not.toContain('media:');
  });

  test('repris après un échec, l’élément la porte aussi', async () => {
    const { vault, gateway } = await opened();
    const incoming = media(PHOTO);
    const dek = keyOf(incoming);
    gateway.answer(ITEMS, () => (gateway.seen.at(-1)?.method === 'POST' ? gateway.refuse(409, 'KERNEL_QUOTA_EXCEEDED') : gateway.respond(gateway.seen.at(-1)!)));
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'full' });
    gateway.restore();
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect(await markIn(gateway, incoming, dek)).toMatch(/^media:/);
  });

  test('un manifeste d’avant se lit sans elle ; avec elle, rien d’autre ne change', () => {
    const before = { name: 'plage.jpg', mimeType: 'image/jpeg', plainSize: 3, addedAtMs: NOW };
    expect(decodeManifest(encodeManifest(before))).toEqual(before);
    const { object, ...rest } = JSON.parse(encodeManifest({ ...before, object: 'media:x' })) as { readonly object: string };
    expect(object).toBe('media:x');
    expect(rest).toEqual(JSON.parse(encodeManifest(before)));
    expect(decodeManifest(encodeManifest({ ...before, object: 'media:x' }))).toEqual({ ...before, object: 'media:x' });
  });

  test('l’empreinte d’un contenu suit la loi commune, part après part', async () => {
    for (const { parts, digest } of vectors.digests.filter(({ parts }) => parts.reduce((sum, { longueur }) => sum + longueur, 0) <= 16 * 1_048_576)) {
      expect(await contentDigestOf(new Blob(parts.map(({ octet, longueur }) => new Uint8Array(longueur).fill(octet))))).toBe(digest);
    }
  }, 60_000);
});

describe('un ajout sans code ne prouve rien par sa marque', () => {
  async function deposited(incoming: KernelIncoming, before: (vault: KernelVault) => Promise<void> = async () => undefined) {
    const { gateway, browser } = await kernelDepositBench();
    const here = browser();
    const vault = here.open();
    await vault.refresh();
    await vault.create(CODE, 'alphanumeric');
    await before(vault);
    await settled(vault);
    await vault.lock();
    const decision = await here.depositor.decide([incoming.category]);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    await here.depositor.deposit(incoming, decision.pin, new AbortController().signal);
    const open = async (): Promise<KernelVault> => {
      const opening = here.open();
      expect(await opening.unlock(CODE)).toEqual({ kind: 'opened' });
      await settled(opening);
      return opening;
    };
    return { gateway, open };
  }

  test('une marque mensongère n’écarte pas le vrai média, convertie ou non', async () => {
    const liar = media(SAME_SIZE);
    const dek = keyOf(liar);
    const { gateway, open } = await deposited(liar);
    const object = `media:${await contentDigestOf(new Blob([PHOTO]))}`;
    reseal(gateway, liar, await sealManifest({ ...manifestOf(liar, NOW), object }, dek));
    const vault = await open();
    const again = await open();
    expect(rowOf(gateway, liar).json).toMatchObject({ origin: 'deposit' });
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
    expect(gateway.items.size).toBe(2);
    expect(await again.library.add(media(PHOTO))).toEqual(ALREADY);
  });

  test('le même contenu, ajouté sans code, est reconnu une fois relu', async () => {
    const { gateway, open } = await deposited(media(PHOTO));
    const vault = await open();
    const since = sentSince(gateway);
    expect(await vault.library.add(media(PHOTO, { name: 'copie.jpg' }))).toEqual(ALREADY);
    expect(downloads(since())).toHaveLength(1);
    expect(gateway.items.size).toBe(1);
  });

  test('il porte sa marque, scellée, et rien d’autre n’en part (#26487)', async () => {
    const incoming = media(PHOTO);
    const dek = keyOf(incoming);
    const { gateway } = await deposited(incoming);
    const digest = await contentDigestOf(new Blob([PHOTO]));
    const manifest = decodeManifest(await openManifestText(String(rowOf(gateway, incoming).json.encryptedManifest), dek));
    expect([manifest?.name, manifest?.object]).toEqual(['plage.jpg', `media:${digest}`]);
    expect(JSON.stringify(gateway.seen.map(({ path, json }) => [path, json]))).not.toContain(digest);
  });

  const POST: KernelLinkTarget = { kind: 'post', id: '64f0c0ffee0000000000b001', type: 'REEL' };
  const link = (target: KernelLinkTarget = POST) => kernelLink(target, 'Le marché de Léa');
  type Fields = Readonly<Record<string, unknown>>;

  /** Un lien ajouté sans code, puis réécrit par qui l'a déposé : son manifeste, ses octets. */
  async function depositedLink({ rewrite = (manifest) => manifest, content }: { readonly rewrite?: (manifest: Fields) => Fields; readonly content?: Bytes } = {}) {
    const theirs = link();
    const dek = keyOf(theirs);
    const bench = await deposited(theirs, async (vault) => void (await vault.library.add(link({ kind: 'community', id: '64f0c0ffee0000000000c001' }))));
    const written = JSON.parse(await openManifestText(String(rowOf(bench.gateway, theirs).json.encryptedManifest), dek)) as Fields;
    reseal(bench.gateway, theirs, await sealText(utf8(JSON.stringify(rewrite(written))), dek, 'manifest:v1'));
    if (content !== undefined) rowOf(bench.gateway, theirs).parts.set(0, await sealPart(new Blob([content]), 0, dek));
    return { ...bench, row: rowOf(bench.gateway, theirs), vault: await bench.open() };
  }

  test('un lien ajouté sans code se reconnaît une fois son contenu relu, à la date de garde près', async () => {
    const { vault, gateway, row } = await depositedLink({
      rewrite: ({ kept, ...manifest }) => {
        const { body, ...rest } = kept as { readonly body: Fields };
        return { kept: { body: { ...body, keptAt: '2026-01-01T00:00:00.000Z' }, ...rest }, ...manifest, addedAt: 1, pad: 'xx', object: 'post:autre' };
      },
    });
    const since = sentSince(gateway);
    expect(await vault.library.add(link())).toEqual(ALREADY);
    expect(downloads(since())).toEqual([`GET /items/${row.id}/parts/0`]);
    expect(gateway.items.size).toBe(2);
  });

  const inBody = (more: Fields) => ({ kept, ...manifest }: Fields): Fields => ({ ...manifest, kept: { ...(kept as Fields), body: { ...((kept as Fields).body as Fields), ...more } } });
  const FORGED: readonly (readonly [string, Parameters<typeof depositedLink>[0]])[] = [
    ['un champ de plus à la racine', { rewrite: (manifest) => ({ ...manifest, note: 'x' }) }],
    ['un autre nom à la racine', { rewrite: (manifest) => ({ ...manifest, name: 'Autre' }) }],
    ['une taille mensongère', { rewrite: (manifest) => ({ ...manifest, plainSize: 8192 }) }],
    ['un champ de plus dans le corps', { rewrite: inBody({ note: 'x' }) }],
    ['un autre genre de publication', { rewrite: inBody({ ref: { postId: POST.id, type: 'POST' } }) }],
    ['d’autres octets', { content: new Uint8Array(4096).fill(1) }],
  ];
  for (const [gap, forged] of FORGED) test(`${gap} : ce lien ajouté sans code n’en tient pas lieu, le vrai se range à côté`, async () => {
    const { vault, gateway } = await depositedLink(forged);
    expect(await vault.library.add(link())).toEqual({ kept: true });
    expect(gateway.items.size).toBe(3);
    expect(await vault.library.add(link())).toEqual(ALREADY);
  });

  test('un lien ajouté sans code dont le contenu ne se relit pas n’en tient pas lieu', async () => {
    const { vault, gateway, row } = await depositedLink();
    gateway.answer(`${ITEMS}/${row.id}/parts/0`, () => gateway.refuse(500, 'INTERNAL_ERROR'));
    expect(await vault.library.add(link())).toEqual({ kept: true });
    expect(gateway.items.size).toBe(3);
  });
});
