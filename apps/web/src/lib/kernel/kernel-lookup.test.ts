import { describe, expect, test } from 'bun:test';
import { KERNEL_LIMITS } from '@meeshy/shared/types/kernel-kept';
import { kernelContentDigest, kernelPartDigest } from '@meeshy/shared/types/kernel-object';

import vectors from '../../../../../packages/shared/fixtures/kernel-object.vectors.json';

import { CODE, kernelBench, settle } from '@/test-support/kernel-bench';
import { kernelDepositBench, settled } from '@/test-support/kernel-deposit-bench';
import type { FakeKernelGateway } from '@/test-support/fake-kernel-gateway';
import { paged, reader } from '@/test-support/kernel-pages';
import { stubGlobal } from '@/test-support/global-patch';

import { concatBytes, utf8, type Bytes } from './bytes';
import { openManifestText, sealManifest, sealPart, sealText } from './kernel-crypto';
import { contentDigestOf, isHeld, kernelIncoming, kernelLink, manifestOf, type KernelIncoming } from './kernel-incoming';
import type { KernelLinkTarget } from './kernel-kept';
import { decodeManifest, encodeManifest } from './kernel-manifest';
import { KernelRefused } from './kernel-refusal';
import type { KernelResponse } from './kernel-transport';
import type { KernelVault } from './kernel-vault';
import type { KernelFolder } from './kernel-wire';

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

/** Un fichier de l'appareil : ce qu'il contient à chaque lecture, comptée depuis 1. */
const file = (textAt: (reading: number) => string): Blob => {
  let readings = 0;
  return Object.assign(new Blob([PHOTO]), { slice: (from?: number, to?: number): Blob => new Blob([textAt((readings += 1))]).slice(from, to) });
};
const mediaIn = (source: Blob): KernelIncoming => kernelIncoming({ source, name: 'plage.jpg', mimeType: 'image/jpeg' });

/** La réponse de la vraie route à la demande en cours. */
const honest = (gateway: FakeKernelGateway): KernelResponse => {
  const request = gateway.seen.at(-1);
  if (request === undefined) throw new Error('attendu');
  return gateway.respond(request);
};
/** Dès que la prochaine ligne est créée, `then` reçoit son adresse. */
const onceCreated = (gateway: FakeKernelGateway, then: (path: string) => void): void =>
  gateway.answer(ITEMS, () => {
    const reply = honest(gateway);
    if (gateway.seen.at(-1)?.method === 'POST') then(`${ITEMS}/${String([...gateway.items.keys()].at(-1))}`);
    return reply;
  });
/** `then`, juste après la dernière lecture d'avant la réponse : l'empreinte de la première part de `kept`, relue. */
const onceReread = (gateway: FakeKernelGateway, kept: KernelIncoming, then: () => void): (() => void) => {
  const { subtle } = crypto;
  const digest = subtle.digest.bind(subtle);
  let isDownloaded = false;
  let digests = 0;
  gateway.answer(`${ITEMS}/${rowOf(gateway, kept).id}/parts/0`, () => {
    isDownloaded = true;
    return honest(gateway);
  });
  return stubGlobal(subtle, 'digest', async (...given: Parameters<typeof digest>) => {
    const made = await digest(...given);
    if (isDownloaded) digests += 1;
    if (isDownloaded && digests === 2) then();
    return made;
  });
};
const down = (gateway: FakeKernelGateway) => (): KernelResponse => gateway.refuse(500, 'INTERNAL_ERROR');
const unreachable = (): Promise<KernelResponse> => Promise.reject(new KernelRefused({ kind: 'unreachable' }));
const committed = (gateway: FakeKernelGateway) => [...gateway.items.values()].filter(({ state }) => state === 'COMMITTED');

const sentSince = (gateway: FakeKernelGateway) => {
  const from = gateway.paths().length;
  return () => gateway.paths().slice(from).map((path) => path.split('?')[0] ?? '');
};
const downloads = (paths: readonly string[]) => paths.filter((path) => path.startsWith('GET') && path.includes('/parts/'));

describe('un média déjà gardé ne se garde pas une seconde fois (C2)', () => {
  test('même contenu, autre nom, autre porte : rien n’est envoyé', async () => {
    const { vault, gateway } = await opened();
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
    const since = sentSince(gateway);
    expect(await vault.library.add(media(PHOTO, { name: 'copie (2).jpg', origin: 'conversation' }))).toEqual(ALREADY);
    expect(since()).toEqual(['GET /items', `GET /items/${String([...gateway.items.keys()][0])}/parts/0`]);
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

describe('« déjà » se prouve sur le contenu, juste avant de se dire', () => {
  const POST: KernelLinkTarget = { kind: 'post', id: '64f0c0ffee0000000000b001', type: 'REEL' };
  for (const [what, element] of [
    ['un média', () => media(PHOTO)],
    ['un lien', () => kernelLink(POST, 'Le marché de Léa')],
  ] as const) test(`${what} dont les octets sont partis, sa ligne encore servie : le vrai se range à côté`, async () => {
    const { vault, gateway } = await opened();
    const first = element();
    await vault.library.add(first);
    rowOf(gateway, first).parts.clear();
    expect(await vault.library.add(element())).toEqual({ kept: true });
    expect(gateway.items.size).toBe(2);
    expect(await vault.library.add(element())).toEqual(ALREADY);
  });

  test('un contenu qui ne vient pas ne prouve rien', async () => {
    const { vault, gateway } = await opened();
    const first = media(PHOTO);
    await vault.library.add(first);
    gateway.answer(`${ITEMS}/${rowOf(gateway, first).id}/parts/0`, () => gateway.refuse(404, 'NOT_FOUND'));
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
    expect(gateway.items.size).toBe(2);
  });

  test('une ligne gardée avec le code dont le contenu dément la marque ne tient pas lieu du vrai', async () => {
    const { vault, gateway } = await opened();
    const liar = media(SAME_SIZE);
    const dek = keyOf(liar);
    await vault.library.add(liar);
    reseal(gateway, liar, await sealManifest({ ...manifestOf(liar, NOW), object: `media:${await contentDigestOf(new Blob([PHOTO]))}` }, dek));
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
    expect(gateway.items.size).toBe(2);
  });

  const film = (): KernelIncoming => kernelIncoming({ source: new Blob([new Uint8Array(2 * KERNEL_LIMITS.plainPartBytes + 5).fill(7)]), name: 'film.mp4', mimeType: 'video/mp4' });
  test('d’un gros fichier, seules la première et la dernière part se relisent', async () => {
    const { vault, gateway } = await opened();
    const first = film();
    await vault.library.add(first);
    const since = sentSince(gateway);
    expect(await vault.library.add(film())).toEqual(ALREADY);
    expect(downloads(since())).toEqual([0, 2].map((part) => `GET /items/${rowOf(gateway, first).id}/parts/${String(part)}`));
  }, 30_000);

  test('d’un gros fichier, la dernière part manque : le vrai se range à côté', async () => {
    const { vault, gateway } = await opened();
    const first = film();
    await vault.library.add(first);
    rowOf(gateway, first).parts.delete(2);
    expect(await vault.library.add(film())).toEqual({ kept: true });
    expect(gateway.items.size).toBe(2);
  }, 30_000);

  test('retiré pendant que le dossier se lit : il se garde, et il est là', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    const [entry] = vault.store.getState().library.entries.IMAGE ?? [];
    gateway.answer(ITEMS, async () => {
      const reply = honest(gateway);
      gateway.restore();
      expect(await vault.library.remove(entry!)).toBeNull();
      return reply;
    });
    expect(await vault.library.add(media(PHOTO, { name: 'neuve.jpg' }))).toEqual({ kept: true });
    expect([committed(gateway).length, namesIn(vault)]).toEqual([1, ['neuve.jpg']]);
  });

  test('un retrait parti après la relecture de son contenu l’emporte aussi', async () => {
    const { vault, gateway } = await opened();
    const first = media(PHOTO);
    await vault.library.add(first);
    const [entry] = vault.store.getState().library.entries.IMAGE ?? [];
    const removals: Promise<unknown>[] = [];
    const restore = onceReread(gateway, first, () => void removals.push(vault.library.remove(entry!)));
    const outcome = await vault.library.add(media(PHOTO)).finally(restore);
    expect(outcome).toEqual({ kept: true });
    expect([removals.length, committed(gateway).length]).toEqual([1, 1]);
  });
});

describe('un fichier qui change pendant qu’on le garde', () => {
  const REFUSED = { kept: false, problem: 'file-changed' } as const;
  const holdsWhatItSays = async (vault: KernelVault): Promise<void> => {
    const [entry, ...others] = vault.store.getState().library.entries.IMAGE ?? [];
    if (entry === undefined) throw new Error('attendu');
    const content = await vault.library.content(entry);
    if (!('blob' in content)) throw new Error('illisible');
    expect([others, entry.manifest.object]).toEqual([[], `media:${await contentDigestOf(content.blob)}`]);
  };

  test('entre son empreinte et son envoi : rien ne se valide, et l’essai suivant porte la bonne marque', async () => {
    const { vault, gateway } = await opened();
    const incoming = mediaIn(file((reading) => (reading === 1 ? PHOTO : SAME_SIZE)));
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'generic' });
    expect([gateway.items.size, isHeld(incoming)]).toEqual([0, true]);
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    await holdsWhatItSays(vault);
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
  });

  test('entre deux essais : la ligne du premier, marquée de l’ancien contenu, ne se valide jamais', async () => {
    const { vault, gateway } = await opened();
    let text = PHOTO;
    const incoming = mediaIn(file(() => text));
    onceCreated(gateway, (path) => gateway.answer(`${path}/parts/0`, down(gateway)));
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'generic' });
    expect(gateway.items.size).toBe(1);
    gateway.restore();
    text = SAME_SIZE;
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'generic' });
    expect(gateway.items.size).toBe(0);
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    await holdsWhatItSays(vault);
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
  });

  for (const [what, read] of [['plus courte', 'court'], ['vide', ''], ['plus longue', `${PHOTO}${PHOTO}`]] as const) test(`une part ${what} que sa taille ne se scelle pas : rien n’est gardé, sa clé reste (#26489)`, async () => {
    const { vault, gateway } = await opened();
    let isMissed = true;
    const incoming = mediaIn(
      file((reading) => {
        if (reading === 1) throw new Error('NotReadableError');
        return isMissed ? read : PHOTO;
      }),
    );
    expect(await vault.library.add(incoming)).toEqual(REFUSED);
    expect([gateway.items.size, isHeld(incoming)]).toEqual([0, true]);
    isMissed = false;
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    await holdsWhatItSays(vault);
  });

  const unreadable = (): KernelIncoming =>
    mediaIn(
      file(() => {
        throw new Error('NotReadableError');
      }),
    );

  test('illisible avant toute validation : il se dit changé, et sa ligne s’en va (#26489)', async () => {
    const { vault, gateway } = await opened();
    expect(await vault.library.add(unreadable())).toEqual(REFUSED);
    expect(gateway.items.size).toBe(0);
  });

  test('illisible, et sa ligne ne se retire pas : il se dit changé quand même (#26489)', async () => {
    const { vault, gateway } = await opened();
    onceCreated(gateway, (path) => gateway.answer(path, unreachable));
    expect(await vault.library.add(unreadable())).toEqual(REFUSED);
    expect(committed(gateway)).toHaveLength(0);
  });

  test('une panne du réseau, ou une sortie du Kernel, n’est pas un fichier changé (#26489)', async () => {
    const { vault, gateway } = await opened();
    onceCreated(gateway, (path) => gateway.answer(`${path}/parts/0`, unreachable));
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    const left = mediaIn(
      file((reading) => {
        if (reading === 1) return PHOTO;
        void vault.leave();
        throw new Error('NotReadableError');
      }),
    );
    expect(await vault.library.add(left)).toEqual({ kept: false, problem: 'locked' });
  });

  /** Gardé par la passerelle, sa réponse perdue. */
  const lostCommit = async (incoming: KernelIncoming) => {
    const { vault, gateway } = await opened();
    onceCreated(gateway, (path) => gateway.answer(`${path}/commit`, () => (honest(gateway), unreachable())));
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    expect(committed(gateway)).toHaveLength(1);
    return { vault, gateway };
  };

  test('gardé sans que la réponse arrive, puis changé : la ligne de l’ancien contenu ne passe pas pour le nouveau', async () => {
    let text = PHOTO;
    const incoming = mediaIn(file(() => text));
    const { vault, gateway } = await lostCommit(incoming);
    text = SAME_SIZE;
    expect(await vault.library.add(incoming)).toEqual(REFUSED);
    expect(await vault.library.add(media(SAME_SIZE))).toEqual({ kept: true });
    expect(committed(gateway)).toHaveLength(2);
    text = PHOTO;
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect(committed(gateway)).toHaveLength(2);
  });

  /** Sa validation n'atteint pas la passerelle, un même contenu y étant déjà gardé ou non. */
  const unsentCommit = async (hasTwin: boolean) => {
    const { vault, gateway } = await opened();
    const incoming = media(PHOTO);
    onceCreated(gateway, (path) => gateway.answer(`${path}/commit`, unreachable));
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    if (hasTwin) expect(await vault.library.add(media(PHOTO, { name: 'jumelle.jpg' }))).toEqual({ kept: true });
    return { vault, gateway, incoming };
  };

  test('après une validation sans réponse, sa ligne n’y est pas : un jumeau vaut « déjà » (#26489)', async () => {
    const { vault, gateway, incoming } = await unsentCommit(true);
    expect(await vault.library.add(incoming)).toEqual(ALREADY);
    expect([committed(gateway).length, isHeld(incoming), incoming.provenance.isUnconfirmed()]).toEqual([1, false, false]);
  });

  test('après une validation sans réponse, ni sa ligne ni un jumeau : il se garde (#26489)', async () => {
    const { vault, gateway, incoming } = await unsentCommit(false);
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect([committed(gateway).length, namesIn(vault)]).toEqual([1, ['plage.jpg']]);
  });

  test('après une validation sans réponse, un dossier lu à moitié ne prouve rien : il se garde (#26489)', async () => {
    const { vault, gateway, incoming } = await unsentCommit(true);
    gateway.answer(ITEMS, () => (gateway.seen.at(-1)?.method === 'GET' ? down(gateway)() : honest(gateway)));
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect(committed(gateway)).toHaveLength(2);
  });

  test('après une validation sans réponse, sa ligne est là : il ne se prend pas pour son jumeau, ni un jumeau pour lui (#26489)', async () => {
    const incoming = media(PHOTO);
    const { vault, gateway } = await lostCommit(incoming);
    const { id, json } = rowOf(gateway, incoming);
    gateway.items.set('jumelle', { ...rowOf(gateway, incoming), id: 'jumelle', json: { ...json, clientItemId: 'jumelle' } });
    const since = sentSince(gateway);
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect([downloads(since()), committed(gateway).map((row) => row.id)]).toEqual([[], [id, 'jumelle']]);
  });

  test('gardé sans que la réponse arrive, puis illisible : rien ne dit que c’est le même, il ne se dit pas gardé', async () => {
    let isGone = false;
    const incoming = mediaIn(
      file(() => {
        if (isGone) throw new Error('NotReadableError');
        return PHOTO;
      }),
    );
    const { vault, gateway } = await lostCommit(incoming);
    isGone = true;
    expect(await vault.library.add(incoming)).toEqual(REFUSED);
    expect([committed(gateway).length, isHeld(incoming)]).toEqual([1, true]);
  });

  test('illisible à sa première lecture, puis scellé et gardé sans réponse : c’est ce qui fut scellé qui compte', async () => {
    let text = PHOTO;
    const incoming = mediaIn(
      file((reading) => {
        if (reading === 1) throw new Error('NotReadableError');
        return text;
      }),
    );
    const { vault } = await lostCommit(incoming);
    text = SAME_SIZE;
    expect(await vault.library.add(incoming)).toEqual(REFUSED);
    text = PHOTO;
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
  });

  test('sa ligne ne se retire pas : elle ne se valide pas non plus, et le suivant recommence', async () => {
    const { vault, gateway } = await opened();
    const incoming = mediaIn(file((reading) => (reading === 1 ? PHOTO : SAME_SIZE)));
    onceCreated(gateway, (path) => gateway.answer(path, down(gateway)));
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'generic' });
    expect([...gateway.items.values()].map(({ state }) => state)).toEqual(['PENDING']);
    gateway.restore();
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'generic' });
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    await holdsWhatItSays(vault);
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

  /** Le Kernel se quitte `later` microtâches après la dernière lecture d'avant la réponse. */
  async function leavingAfter(later: number) {
    const { vault, gateway } = await opened();
    const first = media(PHOTO);
    await vault.library.add(first);
    const waiting = media(PHOTO);
    let wasHeld = false;
    let rereads = 0;
    const leave = async (): Promise<void> => {
      for (let turn = 0; turn < later; turn += 1) await null;
      wasHeld = waiting.itemKey() !== null;
      void vault.leave();
    };
    const restore = onceReread(gateway, first, () => {
      rereads += 1;
      void leave();
    });
    const outcome = await vault.library.add(waiting).finally(restore);
    expect(rereads).toBe(1);
    return { vault, gateway, waiting, outcome, wasHeld };
  }

  test('« Écarter » pendant la toute première lecture : le dossier finit de se lire pour l’écran', async () => {
    const { vault: first, gateway } = await opened();
    await first.library.add(media('une autre'));
    const vault = await reader(gateway.transport);
    const discarded = new AbortController();
    gateway.answer(ITEMS, () => {
      discarded.abort();
      return honest(gateway);
    });
    expect(await vault.library.add(media(PHOTO), undefined, discarded.signal)).toEqual({ kept: false, problem: 'locked' });
    for (let turn = 0; turn < 100 && vault.store.getState().library.listing.length > 0; turn += 1) await settle(5);
    const { entries, listing, failed } = vault.store.getState().library;
    expect([entries.IMAGE?.length, listing, failed]).toEqual([1, [], {}]);
  });

  test('sorti dès la fin de la lecture du dossier, « déjà » ne se répond pas de mémoire', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media(PHOTO));
    const waiting = media(PHOTO);
    let wasListing = false;
    const stop = vault.store.subscribe(({ library }) => {
      const isListing = library.listing.includes('IMAGE');
      const hasJustRead = wasListing && !isListing;
      wasListing = isListing;
      if (hasJustRead) void vault.leave();
    });
    const outcome = await vault.library.add(waiting);
    stop();

    expect(outcome).toEqual({ kept: false, problem: 'locked' });
    expect([waiting.itemKey() === null, gateway.items.size]).toEqual([false, 1]);
    await vault.unlock(CODE);
    expect(await vault.library.add(waiting)).toEqual(ALREADY);
  });

  test('sorti à n’importe quel instant avant la réponse, elle n’est jamais « déjà »', async () => {
    const runs: Awaited<ReturnType<typeof leavingAfter>>[] = [];
    for (let later = 0; later < 16; later += 1) runs.push(await leavingAfter(later));
    const heldRuns = runs.filter(({ wasHeld }) => wasHeld);
    // Le balayage va d'une sortie avant la réponse à une sortie après elle : il a donc couvert tout l'intervalle.
    expect([heldRuns.length > 1, heldRuns.length < runs.length]).toEqual([true, true]);
    expect(heldRuns.map(({ outcome }) => outcome)).toEqual(heldRuns.map(() => ({ kept: false, problem: 'locked' })));
  }, 30_000);

  test('un essai dont la validation a pu partir se cherche, et ne se prend pas pour un autre : il garde son chemin', async () => {
    const { vault, gateway } = await opened();
    const begun = media(PHOTO);
    onceCreated(gateway, (path) => gateway.answer(`${path}/commit`, () => (honest(gateway), unreachable())));
    expect(await vault.library.add(begun)).toEqual({ kept: false, problem: 'offline' });
    expect(committed(gateway)).toHaveLength(1);
    gateway.restore();
    const since = sentSince(gateway);
    expect(await vault.library.add(begun)).toEqual({ kept: true });
    expect([since().slice(0, 2), downloads(since())]).toEqual([['GET /items', 'POST /items'], []]);
    expect(gateway.items.size).toBe(1);
  });

  for (const [when, cut] of [
    ['à la création', (gateway: FakeKernelGateway) => gateway.answer(ITEMS, () => (gateway.seen.at(-1)?.method === 'POST' ? unreachable() : honest(gateway)))],
    ['à l’envoi', (gateway: FakeKernelGateway) => onceCreated(gateway, (path) => gateway.answer(`${path}/parts/0`, unreachable))],
  ] as const) test(`réseau coupé ${when}, « Réessayer » cherche de nouveau : ni le déjà gardé ni le jumeau ne se doublent`, async () => {
    const { vault, gateway } = await opened();
    const known = media(PHOTO, { name: 'copie.jpg' });
    const twins = [media('dune'), media('dune', { name: 'dune (2).jpg' })];
    const lot = [known, ...twins];
    cut(gateway);
    for (const incoming of lot) expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    await vault.library.add(media(PHOTO));
    const outcomes = [];
    for (const incoming of lot) outcomes.push(await vault.library.add(incoming));
    expect(outcomes).toEqual([ALREADY, { kept: true }, ALREADY]);
    expect(committed(gateway)).toHaveLength(2);
  });

  test('« Écarter » arrête la lecture du dossier : une passerelle aux pages sans fin ne retient pas la file', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(media('une autre'));
    const discarded = new AbortController();
    let pages = 0;
    let isEndless = false;
    const endless = await reader(async (request) => {
      const reply = await gateway.transport(request);
      if (!isEndless || request.method !== 'GET' || !request.path.startsWith(`${ITEMS}?`)) return reply;
      pages += 1;
      if (pages === 5) discarded.abort();
      if (pages > 50) throw new Error('la lecture ne s’arrête pas');
      const body = { ...(JSON.parse(new TextDecoder().decode(reply.body)) as object), pagination: { nextCursor: String(pages), hasMore: true } };
      return { status: 200, body: new TextEncoder().encode(JSON.stringify(body)) };
    });
    await endless.library.loadReadable();
    isEndless = true;
    const waiting = media(PHOTO);
    expect(await endless.library.add(waiting, undefined, discarded.signal)).toEqual({ kept: false, problem: 'locked' });
    expect([pages, endless.store.getState().library.listing, endless.store.getState().library.failed]).toEqual([5, [], {}]);
    expect([gateway.items.size, endless.store.getState().phase.kind]).toEqual([1, 'open']);
  });

  test('un fichier que l’appareil ne sait plus lire le dit (#26489)', async () => {
    const { vault, gateway } = await opened();
    const gone = kernelIncoming({ source: { size: 4, slice: () => ({ arrayBuffer: () => Promise.reject(new Error('parti')) }) } as unknown as Blob, name: 'parti.jpg', mimeType: 'image/jpeg' });
    expect(await vault.library.add(gone)).toEqual({ kept: false, problem: 'file-changed' });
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
  /** `isLost` : la passerelle l'a gardé, et sa réponse s'est perdue. */
  async function deposited(incoming: KernelIncoming, before: (vault: KernelVault) => Promise<void> = async () => undefined, isLost = false) {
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
    const deposits = '/api/v1/me/kernel/deposits';
    if (isLost)
      gateway.answer(deposits, () => {
        const reply = honest(gateway);
        gateway.answer(`${deposits}/${String([...gateway.items.keys()].at(-1))}/commit`, () => (honest(gateway), unreachable()));
        return reply;
      });
    const isThere = await here.depositor.deposit(incoming, decision.pin, new AbortController().signal).then(() => true, () => false);
    expect(isThere).toBe(!isLost);
    gateway.restore();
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

  test('gardé sans code, sa réponse perdue : repris avec le code, il ne se trouve pas lui-même', async () => {
    const incoming = media(PHOTO);
    const { gateway, open } = await deposited(incoming, undefined, true);
    const vault = await open();
    const since = sentSince(gateway);
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect(downloads(since())).toEqual([]);
    expect(gateway.items.size).toBe(1);
  });

  test('gardé sans code, sa réponse perdue, puis changé : repris avec le code, l’ancien contenu ne passe pas pour le nouveau', async () => {
    let text = PHOTO;
    const incoming = mediaIn(file(() => text));
    const { gateway, open } = await deposited(incoming, undefined, true);
    const vault = await open();
    text = SAME_SIZE;
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'file-changed' });
    expect(gateway.items.size).toBe(1);
  });

  test('gardé sans code sans empreinte connue, sa réponse perdue, puis illisible : rien ne le prouve, il ne se dit pas gardé', async () => {
    let isGone = false;
    const incoming = mediaIn(
      file((reading) => {
        if (isGone || reading === 1) throw new Error('NotReadableError');
        return PHOTO;
      }),
    );
    const { gateway, open } = await deposited(incoming, undefined, true);
    const vault = await open();
    isGone = true;
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'file-changed' });
    expect(gateway.items.size).toBe(1);
  });

  /** Un fichier que la première lecture manque, puis dont le contenu est `now()`. */
  const missedFirst = (now: () => string): KernelIncoming =>
    mediaIn(
      file((reading) => {
        if (reading === 1) throw new Error('NotReadableError');
        return now();
      }),
    );

  test('gardé sans code sans première empreinte, sa réponse perdue, puis changé : repris avec le code, l’ancien contenu ne passe pas pour le nouveau', async () => {
    let text = PHOTO;
    const incoming = missedFirst(() => text);
    const { gateway, open } = await deposited(incoming, undefined, true);
    const vault = await open();
    text = SAME_SIZE;
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'file-changed' });
    expect(gateway.items.size).toBe(1);
  });

  test('gardé sans code sans première empreinte, sa réponse perdue, resté le même : repris avec le code, il est gardé', async () => {
    const incoming = missedFirst(() => PHOTO);
    const { gateway, open } = await deposited(incoming, undefined, true);
    const vault = await open();
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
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

describe('retirer un élément déjà parti ailleurs (#26489)', () => {
  const REFUSALS = [['inconnu', 404, 'NOT_FOUND'], ['refusé', 400, 'KERNEL_INVALID_INPUT']] as const;
  const shown = async () => {
    const { vault, gateway } = await opened();
    const incoming = media(PHOTO);
    await vault.library.add(incoming);
    await vault.library.add(media(SAME_SIZE, { name: 'autre.jpg' }));
    const row = rowOf(gateway, incoming);
    const entry = vault.store.getState().library.entries.IMAGE?.find(({ id }) => id === row.id);
    if (entry === undefined) throw new Error('attendu');
    return { vault, gateway, row, entry, refuse: (status: number, code: string) => gateway.answer(`${ITEMS}/${row.id}`, () => gateway.refuse(status, code)) };
  };

  for (const [what, status, code] of REFUSALS) test(`${what} de la passerelle, et absent du dossier relu : le retrait est fait`, async () => {
    const { vault, gateway, row, entry, refuse } = await shown();
    refuse(status, code);
    gateway.items.delete(row.id);
    expect(await vault.library.remove(entry)).toBeNull();
    expect(namesIn(vault)).toEqual(['autre.jpg']);
    expect(await vault.library.add(media(PHOTO))).toEqual({ kept: true });
  });

  test('encore dans le dossier, même s’il ne s’ouvre plus : le retrait a échoué, et le dit', async () => {
    const { vault, gateway, row, entry, refuse } = await shown();
    refuse(400, 'KERNEL_INVALID_INPUT');
    expect(await vault.library.remove(entry)).toBe('generic');
    expect(namesIn(vault).toSorted()).toEqual(['autre.jpg', 'plage.jpg']);
    gateway.items.set(row.id, { ...row, json: { ...row.json, encryptedManifest: 'AAAA' } });
    expect(await vault.library.remove(entry)).toBe('generic');
  });

  test('le dossier ne se relit pas : rien ne se conclut', async () => {
    const { vault, gateway, row, entry, refuse } = await shown();
    refuse(400, 'KERNEL_INVALID_INPUT');
    gateway.answer(ITEMS, down(gateway));
    gateway.items.delete(row.id);
    expect(await vault.library.remove(entry)).toBe('generic');
  });

  test('sans réponse de la passerelle, le dossier ne se relit pas', async () => {
    const { vault, gateway, row, entry } = await shown();
    gateway.answer(`${ITEMS}/${row.id}`, unreachable);
    const since = sentSince(gateway);
    expect(await vault.library.remove(entry)).toBe('offline');
    expect(since()).toEqual([`DELETE /items/${row.id}`]);
  });
});
