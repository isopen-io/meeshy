import { describe, expect, test } from 'bun:test';

import { CODE, FOLDER_CODE, kernelBench, settle, until } from '@/test-support/kernel-bench';
import { kernelDepositBench, LEA, settled } from '@/test-support/kernel-deposit-bench';
import { keepMessage } from '@/test-support/kernel-kept-bench';
import { frozenMessage } from '@/test-support/kernel-kept-parcel';

import { kernelIncoming, kernelLink } from './kernel-incoming';
import type { KernelShelf } from './kernel-kept';
import { owingWithdrawal } from './kernel-deposit-pin';
import type { KernelEntry } from './kernel-library';
import { doorOf, keptOn, placeOfEntry } from './kernel-screen-laws';
import type { KernelVault } from './kernel-vault';
import type { KernelCodeFolder } from './kernel-wire';

const MOVE = '/api/v1/me/kernel/items/move';
const POST = { kind: 'post', id: '65f0c0c0c0c0c0c0c0c0c0c1', type: 'POST' } as const;

const idsOn = (vault: KernelVault, shelf: KernelShelf): readonly string[] => keptOn(vault, vault.store.getState().library, shelf).map(({ id }) => id);

/** Un message et une publication gardés avec le code du Kernel ; le coffre reste ouvert. */
async function keptBoth() {
  const bench = await kernelBench({ separates: true });
  const { gateway, vault } = bench;
  await vault.create(CODE, 'alphanumeric');
  await keepMessage({ gateway, vault });
  await vault.library.add(kernelLink(POST, 'titre'));
  return { ...bench, moves: () => gateway.seen.filter(({ path }) => path === MOVE) };
}

/** Les messages ont leur code, et le coffre s'est refermé depuis. */
async function separated(folder: KernelCodeFolder = 'KEPT_MESSAGE') {
  const bench = await keptBoth();
  expect(await bench.vault.setOwnCode(FOLDER_CODE, folder)).toBeNull();
  await bench.vault.leave();
  await bench.vault.unlock(CODE);
  return bench;
}

const openedWith = async (vault: KernelVault, folder: KernelCodeFolder): Promise<void> => {
  expect(await vault.unlock(FOLDER_CODE, folder)).toEqual({ kind: 'opened' });
  await vault.library.loadReadable();
};

describe('messages, publications et communautés peuvent avoir leur propre code (#26896)', () => {
  test('poser un code y range ce qui est gardé de ce genre, et rien d’autre', async () => {
    const { gateway, vault } = await keptBoth();
    expect(gateway.places()).toEqual(['KEPT', 'KEPT']);

    expect(await vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE')).toBeNull();

    expect(gateway.places()).toEqual(['KEPT_MESSAGE', 'KEPT']);
    expect([vault.mode('KEPT_MESSAGE'), vault.mode('KEPT_POST')]).toEqual(['OWN_CODE', 'INHERITED']);
    expect([idsOn(vault, 'CONVERSATIONS').length, idsOn(vault, 'PUBLICATIONS').length]).toEqual([1, 1]);
  });

  test('le code du Kernel ne montre pas les messages ; le leur, oui, et ils se lisent', async () => {
    const { vault } = await separated();
    await vault.library.loadReadable();
    expect([idsOn(vault, 'CONVERSATIONS'), idsOn(vault, 'PUBLICATIONS').length]).toEqual([[], 1]);
    expect([doorOf(vault, 'CONVERSATIONS'), doorOf(vault, 'PUBLICATIONS'), doorOf(vault, 'RECENTS')]).toEqual(['KEPT_MESSAGE', null, null]);

    await openedWith(vault, 'KEPT_MESSAGE');

    expect(doorOf(vault, 'CONVERSATIONS')).toBeNull();
    const [entry] = keptOn(vault, vault.store.getState().library, 'CONVERSATIONS');
    expect(entry?.kept).toMatchObject({ state: 'ok', kind: 'message' });
    expect('blob' in (await vault.library.content(entry!))).toBe(true);
  });

  test('ajouter ne demande jamais ce code : tout va au dossier commun, et rejoint le sien à sa prochaine ouverture', async () => {
    const { gateway, vault } = await separated();
    expect(vault.mayKeep('KEPT')).toBe(true);
    await keepMessage({ gateway, vault });
    expect(gateway.places().filter((place) => place === 'KEPT')).toHaveLength(2);
    expect(idsOn(vault, 'CONVERSATIONS')).toEqual([]);

    await openedWith(vault, 'KEPT_MESSAGE');

    expect(gateway.places().filter((place) => place === 'KEPT_MESSAGE')).toHaveLength(2);
    expect(idsOn(vault, 'CONVERSATIONS')).toHaveLength(2);
  });

  test('ajouté pendant que le dossier est ouvert : il s’y voit tout de suite, une seule fois', async () => {
    const { gateway, vault } = await separated();
    await openedWith(vault, 'KEPT_MESSAGE');
    expect(await vault.library.add(frozenMessage().incoming)).toEqual({ kept: true });
    expect(idsOn(vault, 'CONVERSATIONS')).toHaveLength(2);
    await vault.library.loadReadable();
    expect(new Set(idsOn(vault, 'CONVERSATIONS')).size).toBe(2);
    expect(gateway.places().filter((place) => place === 'KEPT_MESSAGE')).toHaveLength(2);
  });

  test('sa minute passée après qu’on l’a quitté, il se referme ; quitter le Kernel oublie tout', async () => {
    const { vault, advance } = await separated();
    await openedWith(vault, 'KEPT_MESSAGE');
    vault.categoryEntered('KEPT_MESSAGE');
    advance(120_000);
    vault.tick();
    expect(vault.isReadable('KEPT_MESSAGE')).toBe(true);
    vault.categoryLeft('KEPT_MESSAGE');
    advance(60_000);
    vault.tick();
    expect([vault.isReadable('KEPT_MESSAGE'), idsOn(vault, 'CONVERSATIONS')]).toEqual([false, []]);
    expect(vault.store.getState().phase.kind).toBe('open');

    await openedWith(vault, 'KEPT_MESSAGE');
    await vault.leave();
    expect([vault.isReadable('KEPT_MESSAGE'), vault.store.getState().library.entries]).toEqual([false, {}]);
  });

  test('un code posé depuis les réglages : le dossier se referme aussi au bout d’une minute', async () => {
    const { vault, advance } = await keptBoth();
    await vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE');
    expect(vault.isReadable('KEPT_MESSAGE')).toBe(true);
    advance(60_000);
    vault.tick();
    expect(vault.isReadable('KEPT_MESSAGE')).toBe(false);
  });

  test('retirer son code demande le sien, puis ramène tout au dossier commun', async () => {
    const { gateway, vault } = await separated();
    expect(await vault.removeOwnCode('KEPT_MESSAGE')).toBe('category-closed');
    expect(gateway.places()).toEqual(['KEPT_MESSAGE', 'KEPT']);

    await openedWith(vault, 'KEPT_MESSAGE');
    expect(await vault.removeOwnCode('KEPT_MESSAGE')).toBeNull();

    expect(gateway.places()).toEqual(['KEPT', 'KEPT']);
    expect([vault.mode('KEPT_MESSAGE'), doorOf(vault, 'CONVERSATIONS'), idsOn(vault, 'CONVERSATIONS').length]).toEqual(['INHERITED', null, 1]);
    expect(await vault.setOwnCode('autre-code-88', 'KEPT_MESSAGE')).toBeNull();
    expect(gateway.places()).toEqual(['KEPT_MESSAGE', 'KEPT']);
  });

  test('un élément qui ne s’ouvre pas garde le code, et reste visible dans sa puce', async () => {
    const { gateway, vault } = await separated('KEPT_POST');
    gateway.spoilKeys('KEPT_POST');
    await openedWith(vault, 'KEPT_POST');
    expect(keptOn(vault, vault.store.getState().library, 'PUBLICATIONS').map(({ kept }) => kept?.state)).toEqual(['unreadable']);

    expect(await vault.removeOwnCode('KEPT_POST')).toBe('apart-not-emptied');

    expect([vault.mode('KEPT_POST'), gateway.places()]).toEqual(['OWN_CODE', ['KEPT', 'KEPT_POST']]);
    expect(idsOn(vault, 'PUBLICATIONS')).toHaveLength(1);
  });

  test('vidé à moitié puis coupé : le code reste, rien ne se perd, et reprendre finit', async () => {
    const { gateway, vault } = await separated();
    await openedWith(vault, 'KEPT_MESSAGE');
    gateway.answer(MOVE, () => {
      gateway.respond(gateway.seen.at(-1)!);
      return gateway.refuse(503, '');
    });
    expect(await vault.removeOwnCode('KEPT_MESSAGE')).not.toBeNull();
    gateway.restore();
    expect(vault.mode('KEPT_MESSAGE')).toBe('OWN_CODE');
    await vault.library.loadReadable();
    expect(idsOn(vault, 'CONVERSATIONS')).toHaveLength(1);
    expect(await vault.removeOwnCode('KEPT_MESSAGE')).toBeNull();
    expect(gateway.places()).toEqual(['KEPT', 'KEPT']);
  });

  test('un dossier resté sans code revient au dossier commun', async () => {
    const { gateway, vault } = await keptBoth();
    gateway.answer('/api/v1/me/kernel/code/finish', () => gateway.refuse(503, ''));
    expect(await vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE')).not.toBeNull();
    gateway.restore();
    const [message] = [...gateway.items.values()];
    // Rangé là par un autre appareil, arrêté avant de poser le code.
    const phone = await keptApart(gateway, vault, message!.id);
    expect(gateway.places()).toEqual(['KEPT_MESSAGE', 'KEPT']);

    await phone.library.loadReadable();

    expect(gateway.places()).toEqual(['KEPT', 'KEPT']);
    expect(idsOn(phone, 'CONVERSATIONS')).toHaveLength(1);
  });

  test('sans code et illisible, il ne revient pas : il se montre quand même', async () => {
    const { gateway, vault } = await keptBoth();
    gateway.answer('/api/v1/me/kernel/code/finish', () => gateway.refuse(503, ''));
    await vault.setOwnCode(FOLDER_CODE, 'KEPT_POST');
    gateway.restore();
    const phone = await keptApart(gateway, vault, [...gateway.items.keys()][1]!, 'KEPT_POST');
    gateway.spoilKeys('KEPT_POST');
    await phone.library.loadReadable();
    expect([gateway.places(), idsOn(phone, 'PUBLICATIONS').length]).toEqual([['KEPT', 'KEPT_POST'], 1]);
    const from = gateway.seen.length;
    await phone.library.loadReadable();
    expect(gateway.seen.length - from).toBe(0);
  });

  test('plus d’une page : tout est lu avant que rien ne parte, puis cinquante au plus par demande', async () => {
    const { gateway, vault, moves } = await keptBoth();
    const [model] = [...gateway.items.values()];
    for (let index = 0; index < 69; index += 1) gateway.items.set(`copie-${index}`, { ...model!, id: `copie-${index}` });
    expect(await vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE')).toBeNull();
    expect(moves().map(({ json }) => (json?.items as readonly unknown[]).length)).toEqual([50, 20]);
    expect(gateway.places().filter((place) => place === 'KEPT')).toHaveLength(1);
    const [first] = moves();
    const pagesAfter = gateway.seen.slice(gateway.seen.indexOf(first!), gateway.seen.indexOf(moves()[1]!)).filter(({ path }) => path.includes('category=KEPT&'));
    expect(pagesAfter).toEqual([]);
  });

  test('un code déjà posé par un autre appareil : le dossier est dit fermé, rien n’est écrasé', async () => {
    const { gateway, vault, another } = await keptBoth();
    const other = another();
    await other.unlock(CODE);
    await other.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE');
    expect(await vault.setOwnCode('un-autre-code-1', 'KEPT_MESSAGE')).toBe('category-closed');
    expect([vault.mode('KEPT_MESSAGE'), vault.isReadable('KEPT_MESSAGE'), gateway.places()]).toEqual(['OWN_CODE', false, ['KEPT_MESSAGE', 'KEPT']]);
  });

  test('un rangement en panne se dit, et « Réessayer » le reprend', async () => {
    const { gateway, vault } = await separated();
    await keepMessage({ gateway, vault });
    gateway.answer(MOVE, () => gateway.refuse(503, ''));
    await openedWith(vault, 'KEPT_MESSAGE');
    expect(vault.store.getState().library.failed.KEPT_MESSAGE).toBeDefined();
    expect(idsOn(vault, 'CONVERSATIONS')).toHaveLength(2);
    gateway.restore();
    await vault.library.loadReadable();
    expect([vault.store.getState().library.failed.KEPT_MESSAGE, gateway.places().filter((place) => place === 'KEPT_MESSAGE').length]).toEqual([undefined, 2]);
  });

  test('refermé pendant qu’il se lit, il ne ferme que lui', async () => {
    const { vault, advance } = await separated();
    await vault.unlock(FOLDER_CODE, 'KEPT_MESSAGE');
    const reading = vault.library.loadReadable();
    vault.categoryLeft('KEPT_MESSAGE');
    advance(60_000);
    vault.tick();
    await reading;
    expect([vault.store.getState().phase.kind, idsOn(vault, 'CONVERSATIONS')]).toEqual(['open', []]);
  });

  test('sa puce à l’écran, poser son code ne le referme pas sous les yeux', async () => {
    const { vault, advance } = await keptBoth();
    vault.categoryEntered('KEPT_MESSAGE');
    await vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE');
    advance(120_000);
    vault.tick();
    expect(vault.isReadable('KEPT_MESSAGE')).toBe(true);
  });

  test('son code posé, l’état qui ne se relit pas ne laisse pas sa clé en mémoire', async () => {
    const { gateway, vault, advance } = await keptBoth();
    gateway.answer('/api/v1/me/kernel', () => gateway.refuse(503, ''));
    await vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE');
    expect(vault.isReadable('KEPT_MESSAGE')).toBe(true);
    advance(60_000);
    vault.tick();
    expect(vault.isReadable('KEPT_MESSAGE')).toBe(false);
  });

  test('quitté puis rouvert pendant qu’on pose le code : sa clé ne revient pas en mémoire', async () => {
    const { gateway, vault } = await keptBoth();
    gateway.answer('/api/v1/me/kernel/code/finish', async () => {
      const posed = gateway.respond(gateway.seen.at(-1)!);
      await vault.leave();
      await vault.unlock(CODE);
      return posed;
    });
    await vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE');
    expect([vault.store.getState().phase.kind, vault.mode('KEPT_MESSAGE'), vault.isReadable('KEPT_MESSAGE')]).toEqual(['open', 'OWN_CODE', false]);
  });

  test('écrit par une version plus récente, ce que le dossier à part tient se montre dans sa puce', async () => {
    const { gateway, vault } = await keptBoth();
    await vault.leave();
    await vault.unlock(CODE);
    await vault.setOwnCode(FOLDER_CODE, 'KEPT_POST');
    await keepMessage({ gateway, vault }, {}, [], 2);
    const newer = [...gateway.items.values()].at(-1)!;
    // Sous la même clé que le dossier à part : l'autre appareil, lui, savait le lire.
    expect(newer.json.category).toBe('KEPT');
    await vault.library.loadReadable();
    expect(gateway.places()).toEqual(['KEPT', 'KEPT_POST', 'KEPT']);
    expect(placeOfEntry({ category: 'KEPT_POST', kept: { state: 'newer' } } as KernelEntry)).toBe('PUBLICATIONS');
  });

  test('un compte servi périmé ne cache rien : le dossier se relit avant que son code se retire', async () => {
    const { gateway, vault } = await separated();
    await openedWith(vault, 'KEPT_MESSAGE');
    vault.store.setState(({ status }) => (status === null ? {} : { status: { ...status, apart: status.apart.map((row) => ({ ...row, itemCount: 0 })) } }));
    expect(await vault.removeOwnCode('KEPT_MESSAGE')).toBeNull();
    expect(gateway.places()).toEqual(['KEPT', 'KEPT']);
  });

  test('un retour au dossier commun coupé se dit, et se reprend', async () => {
    const { gateway, vault } = await keptBoth();
    const phone = await keptApart(gateway, vault, [...gateway.items.keys()][0]!);
    gateway.answer(MOVE, () => gateway.refuse(503, ''));
    await phone.library.loadReadable();
    expect([phone.store.getState().library.failed.KEPT_MESSAGE === undefined, idsOn(phone, 'CONVERSATIONS').length]).toEqual([false, 1]);
    gateway.restore();
    await phone.library.loadReadable();
    expect([phone.store.getState().library.failed, gateway.places()]).toEqual([{}, ['KEPT', 'KEPT']]);
  });

  test('une passerelle plus ancienne n’en propose aucun, et rien ne lui est demandé de plus', async () => {
    const { gateway, vault } = await kernelBench();
    await vault.create(CODE, 'alphanumeric');
    await vault.library.add(kernelLink(POST, 'titre'));
    await vault.library.loadReadable();
    expect(vault.store.getState().status?.separates).toEqual([]);
    expect(gateway.seen.some(({ path }) => path === MOVE)).toBe(false);
  });
});

/** Un second appareil, ouvert sur un coffre où cet élément a déjà changé de dossier, sans code posé. */
async function keptApart(gateway: Awaited<ReturnType<typeof keptBoth>>['gateway'], vault: KernelVault, itemId: string, folder: 'KEPT_MESSAGE' | 'KEPT_POST' = 'KEPT_MESSAGE'): Promise<KernelVault> {
  await vault.library.loadReadable();
  const entry = vault.store.getState().library.entries.KEPT?.find(({ id }) => id === itemId);
  if (entry === undefined) throw new Error('rien à ranger');
  // Le code se pose, le rangement se fait, et le code se retire sans que le dossier se vide : l'arrêt au pire moment.
  expect(await vault.setOwnCode(FOLDER_CODE, folder)).toBeNull();
  const put = gateway.places();
  gateway.answer(MOVE, () => gateway.ok({ moved: [itemId], already: [] }));
  expect(await vault.removeOwnCode(folder)).toBeNull();
  gateway.restore();
  expect(gateway.places()).toEqual(put);
  await vault.leave();
  await vault.unlock(CODE);
  return vault;
}

describe('l’ajout sans code et les dossiers à part (#26896)', () => {
  /** Un message gardé avec le code, un autre sans, devant une passerelle qui sert les deux. */
  const deposited = async () => {
    const bench = await kernelDepositBench({ deposits: true, separates: true });
    const browser = bench.browser();
    const vault = browser.open();
    await vault.create(CODE, 'alphanumeric');
    await keepMessage({ gateway: bench.gateway, vault });
    await vault.library.loadReadable();
    await settled(vault);
    await vault.leave();
    await vault.unlock(CODE);
    await settled(vault);
    await vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE');
    await vault.leave();
    return { ...bench, chrome: browser, vault };
  };

  test('un dossier à part ne reçoit aucune clé d’ajout', async () => {
    const { gateway, chrome, vault } = await deposited();
    await vault.unlock(CODE);
    await vault.unlock(FOLDER_CODE, 'KEPT_MESSAGE');
    await settled(vault);
    expect(Object.keys(chrome.pins.pin(LEA)?.keys ?? {})).toContain('KEPT');
    expect([...gateway.deposits.pairs.keys()].filter((folder) => folder.startsWith('KEPT'))).toEqual(['KEPT']);
  });

  test('ajouté sans code, il se convertit, rejoint son dossier et s’y ouvre : l’enveloppe garde la donnée associée du dépôt', async () => {
    const { gateway, chrome, vault } = await deposited();
    const { incoming } = frozenMessage();
    const decision = await chrome.depositor.decide(['KEPT']);
    if (!('pin' in decision)) throw new Error('le code est demandé');
    await chrome.depositor.deposit(incoming, decision.pin, new AbortController().signal);
    vault.reads(true);
    await vault.unlock(CODE);
    await openedWith(vault, 'KEPT_MESSAGE');
    expect(gateway.places()).toEqual(['KEPT_MESSAGE', 'KEPT_MESSAGE']);
    const shown = keptOn(vault, vault.store.getState().library, 'CONVERSATIONS');
    expect(shown.map(({ row, kept: reading }) => [row.isDeposit, reading?.state]).sort()).toEqual([[false, 'ok'], [true, 'ok']]);
  });

  test('un retrait dû, d’un message rangé depuis dans un dossier fermé : refusé, il n’arrête rien et le Kernel reste ouvert', async () => {
    const { gateway, chrome, vault } = await deposited();
    const copy = [...gateway.items.keys()][0]!;
    chrome.pins.edit(LEA, (pin) => owingWithdrawal(owingWithdrawal(pin, copy), 'item-parti'));
    await vault.unlock(CODE);
    await vault.library.add(kernelLink(POST, 'titre'));
    await vault.library.loadReadable();
    expect(gateway.paths()).toContain(`DELETE /items/${copy}`);
    expect([vault.store.getState().phase.kind, idsOn(vault, 'PUBLICATIONS').length, chrome.pins.pin(LEA)?.withdrawals]).toEqual(['open', 1, [copy]]);

    await openedWith(vault, 'KEPT_MESSAGE');
    expect([gateway.items.has(copy), idsOn(vault, 'CONVERSATIONS'), chrome.pins.pin(LEA)?.withdrawals]).toEqual([false, [], []]);
  });

  test('dont le retrait est dû et ne passe pas, il ne se range nulle part', async () => {
    const { gateway, chrome, vault } = await deposited();
    await vault.unlock(CODE);
    await keepMessage({ gateway, vault });
    const copy = [...gateway.items.keys()].at(-1)!;
    chrome.pins.edit(LEA, (pin) => owingWithdrawal(pin, copy));
    gateway.answer(`/api/v1/me/kernel/items/${copy}`, () => gateway.refuse(503, ''));
    await openedWith(vault, 'KEPT_MESSAGE');
    expect(gateway.places()).toEqual(['KEPT_MESSAGE', 'KEPT']);
  });
});

test('un fichier se range comme avant : son dossier, jamais un dossier à part', async () => {
  const { gateway, vault } = await separated();
  await vault.library.add(kernelIncoming({ source: new Blob(['x']), name: 'a.pdf', mimeType: 'application/pdf' }));
  await until('gardé', () => gateway.items.size === 3);
  await settle();
  expect(gateway.places()).toContain('DOCUMENT');
});
