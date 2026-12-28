import { describe, expect, test } from 'bun:test';

import { CODE, FOLDER_CODE, SECRET_NAME, SECRET_TEXT, secretFile, settle, until } from '@/test-support/kernel-bench';
import { depositBox, kernelDepositBench, LEA, settled, type KernelBrowser } from '@/test-support/kernel-deposit-bench';

import { bytesOf } from './bytes';
import { randomKey } from './kernel-crypto';
import { generateDepositPair } from './kernel-deposit-crypto';
import { hardening } from './kernel-deposit-pin';
import { KernelRefused } from './kernel-refusal';
import { createKernelSession } from './kernel-session';
import { KERNEL_FOLDER_ORDER } from './kernel-wire';

type Bench = Awaited<ReturnType<typeof kernelDepositBench>>;
const KEYS = '/api/v1/me/kernel/deposit-keys';
const lots = (bench: Bench, path: string): number => bench.gateway.paths().filter((row) => row === path).length;
const keysOf = (browser: KernelBrowser) => browser.pins.pin(LEA)?.keys ?? {};
const never = new AbortController().signal;

async function created(options?: Parameters<typeof kernelDepositBench>[0]) {
  const bench = await kernelDepositBench(options);
  const browser = bench.browser();
  const vault = browser.open();
  expect(await vault.create(CODE, 'alphanumeric')).toBe('created');
  await settled(vault);
  return { bench, browser, vault };
}

async function deposited(browser: KernelBrowser, file = secretFile()): Promise<void> {
  const decision = await browser.depositor.decide([file.category]);
  if (decision.kind !== 'deposit') throw new Error(`code demandé : ${decision.reason}`);
  await browser.depositor.deposit(file, decision.pin, never);
}

describe('les clés de dépôt à une ouverture', () => {
  test('chaque dossier ouvert reçoit la sienne, épinglée ; une réouverture la prouve sans en offrir d’autre', async () => {
    const { bench, browser, vault } = await created();
    expect(Object.keys(keysOf(browser)).sort()).toEqual([...KERNEL_FOLDER_ORDER].sort());
    expect(lots(bench, 'POST /deposit-keys')).toBe(4);
    const before = keysOf(browser);
    await vault.leave();
    const again = browser.open();
    await again.unlock(CODE);
    await settled(again);
    expect(keysOf(browser)).toEqual(before);
    expect(lots(bench, 'POST /deposit-keys')).toBe(4);
  });

  test('un second navigateur épingle les MÊMES clés', async () => {
    const { bench, browser } = await created();
    const other = bench.browser();
    const vault = other.open();
    await vault.unlock(CODE);
    await settled(vault);
    expect(keysOf(other)).toEqual(keysOf(browser));
  });

  test('la passerelle qui ne l’annonce pas ou l’a fermé : rien de neuf ne part, et l’ouverture réussit', async () => {
    const old = await created({});
    expect(old.browser.pins.pin(LEA)?.keys ?? {}).toEqual({});
    expect(old.bench.gateway.paths().some((path) => path.includes('deposit'))).toBe(false);

    const bench = await kernelDepositBench();
    bench.gateway.deposits.served.available = false;
    const browser = bench.browser();
    const vault = browser.open();
    expect(await vault.create(CODE, 'alphanumeric')).toBe('created');
    await settled(vault);
    expect(keysOf(browser)).toEqual({});
    expect(bench.gateway.paths().some((path) => path.includes('deposit'))).toBe(false);
  });

  test('une route en panne ne fait pas échouer l’ouverture ; la suivante recommence', async () => {
    const bench = await kernelDepositBench();
    bench.gateway.answer(KEYS, () => bench.gateway.refuse(503, 'KERNEL_UNAVAILABLE'));
    const browser = bench.browser();
    const vault = browser.open();
    expect(await vault.create(CODE, 'alphanumeric')).toBe('created');
    await settled(vault);
    expect(keysOf(browser)).toEqual({});
    bench.gateway.restore();
    await vault.leave();
    await vault.unlock(CODE);
    await settled(vault);
    expect(Object.keys(keysOf(browser))).toHaveLength(4);
  });

  test('une paire qui rate la preuve n’est ni épinglée ni remplacée, et oublie l’épingle du dossier', async () => {
    const { bench, browser, vault } = await created();
    await vault.leave();
    const { pair } = await generateDepositPair(await depositBox(), 'IMAGE', { vaultId: bench.gateway.deposits.served.vaultId, epoch: 1 }, randomKey());
    bench.gateway.deposits.pairs.set('IMAGE', pair);
    await vault.unlock(CODE);
    await settled(vault);
    expect(keysOf(browser).IMAGE).toBeUndefined();
    expect(keysOf(browser).VIDEO).toBeDefined();
    expect(lots(bench, 'POST /deposit-keys')).toBe(4);
    expect(vault.deposits?.canJudge('IMAGE')).toBe(true);
    expect(await browser.depositor.decide(['IMAGE'])).toEqual({ kind: 'code', reason: 'never-opened-here' });
  });

  test('le coffre dont on se souvient, servi sous un autre nom : le code, rien d’épinglé ni d’écrit', async () => {
    const { bench, browser, vault } = await created();
    expect(await vault.setCodeOnAdd(true)).toBeNull();
    expect(await vault.setCodeOnAdd(false)).toBeNull();
    await vault.leave();
    bench.gateway.deposits.served.vaultId = 'd'.repeat(24);
    const written = lots(bench, 'POST /deposit-keys');
    await vault.unlock(CODE);
    await settled(vault);
    expect(keysOf(browser)).toEqual({});
    expect(vault.asksCodeOnAdd()).toBe(true);
    expect(vault.deposits?.store.getState().canChangeSetting).toBe(false);
    expect(lots(bench, 'POST /deposit-keys')).toBe(written);
  });

  test('un verrouillage pendant que la réponse arrive : elle n’épingle rien', async () => {
    const bench = await kernelDepositBench();
    let answer = (): void => undefined;
    bench.gateway.answer(KEYS, () => new Promise((done) => { answer = () => done(bench.gateway.respond(bench.gateway.seen.findLast(({ path }) => path === KEYS)!)); }));
    const browser = bench.browser();
    const vault = browser.open();
    await vault.create(CODE, 'alphanumeric');
    await until('une paire offerte', () => lots(bench, 'POST /deposit-keys') === 1);
    const going = vault.deposits?.settling();
    vault.hidden();
    answer();
    await going;
    await settle(20);
    expect(keysOf(browser)).toEqual({});
    expect(lots(bench, 'POST /deposit-keys')).toBe(1);
  });

  test('refermer une garde attend les clés en route, mais pas sans fin', async () => {
    const bench = await kernelDepositBench();
    const vault = bench.browser().open();
    const target = new EventTarget();
    const page = { addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target) };
    const session = createKernelSession({ createVault: () => vault, identity: () => LEA, watchIdentity: () => () => undefined, watchState: () => () => undefined, document: { ...page, visibilityState: 'visible' }, window: page });
    const held = session.keep();
    await vault.create(CODE, 'alphanumeric');
    held.exit();
    expect(vault.store.getState().phase.kind).toBe('open');
    await until('refermé', () => vault.store.getState().phase.kind !== 'open');
    expect(lots(bench, 'POST /deposit-keys')).toBe(4);
  });
});

describe('le réglage « Demander le code à chaque ajout »', () => {
  test('il s’active et se désactive sous sceau, et l’autre navigateur l’apprend à son ouverture', async () => {
    const { bench, browser, vault } = await created();
    expect(await vault.setCodeOnAdd(true)).toBeNull();
    expect(vault.asksCodeOnAdd()).toBe(true);
    expect(await browser.depositor.decide(['DOCUMENT'])).toEqual({ kind: 'code', reason: 'code-required' });
    const other = bench.browser();
    const second = other.open();
    await second.unlock(CODE);
    await settled(second);
    expect(second.asksCodeOnAdd()).toBe(true);
    expect(await vault.setCodeOnAdd(false)).toBeNull();
    expect(vault.asksCodeOnAdd()).toBe(false);
  });

  test('un serveur qui le retire ou l’oublie ne le relâche jamais', async () => {
    const { bench, browser, vault } = await created();
    await vault.setCodeOnAdd(true);
    await vault.leave();
    Object.assign(bench.gateway.deposits.setting, { requiresCode: false, settingSeal: null });
    await vault.unlock(CODE);
    await settled(vault);
    expect(vault.asksCodeOnAdd()).toBe(true);
    expect((await browser.depositor.decide(['IMAGE'])).kind).toBe('code');
  });

  test('un autre appareil a tranché : son choix se montre, celui-ci ne repart pas', async () => {
    const { bench, vault } = await created();
    const second = bench.browser().open();
    await second.unlock(CODE);
    await settled(second);
    await second.setCodeOnAdd(true);
    await second.setCodeOnAdd(false);
    await second.setCodeOnAdd(true);
    const before = lots(bench, 'PUT /deposit-setting');
    expect(await vault.setCodeOnAdd(true)).toBeNull();
    expect(vault.asksCodeOnAdd()).toBe(true);
    expect(lots(bench, 'PUT /deposit-setting')).toBe(before + 1);
    expect(bench.gateway.deposits.setting.settingVersion).toBe(3);
  });

  test('désactivé, il rend leurs clés aux dossiers qui n’en ont pas', async () => {
    const bench = await kernelDepositBench();
    const browser = bench.browser();
    browser.pins.edit(LEA, hardening);
    const vault = browser.open();
    await vault.create(CODE, 'alphanumeric');
    await settled(vault);
    expect(keysOf(browser)).toEqual({});
    expect(await vault.setCodeOnAdd(false)).toBeNull();
    await settled(vault);
    expect(Object.keys(keysOf(browser))).toHaveLength(4);
  });
});

describe('ajouter sans code, puis lire avec', () => {
  test('deux navigateurs : l’un dépose fermé, l’autre ouvre, lit et convertit ; aucun clair ne sort', async () => {
    const { bench, browser, vault } = await created();
    await vault.leave();
    const from = bench.gateway.seen.length;
    const file = secretFile();
    const dek = file.itemKey();
    await deposited(browser, file);
    const sent = bench.gateway.seen.slice(from);
    expect(sent.every(({ session }) => session === undefined || session === null)).toBe(true);

    const reader = bench.browser().open();
    reader.reads(true);
    await reader.unlock(CODE);
    await reader.library.loadEntries('DOCUMENT');
    const [entry] = reader.store.getState().library.entries.DOCUMENT ?? [];
    expect(entry?.manifest.name).toBe(SECRET_NAME);
    expect(entry?.row.isDeposit).toBe(true);
    const read = await reader.library.content(entry!);
    expect('blob' in read ? await read.blob.text() : read).toBe(SECRET_TEXT);
    await until('converti', () => [...bench.gateway.items.values()].every(({ json }) => json.depositSeal === undefined));
    await reader.leave();
    await reader.unlock(CODE);
    await reader.library.loadEntries('DOCUMENT');
    const [converted] = reader.store.getState().library.entries.DOCUMENT ?? [];
    expect(converted?.row.wrappedDek).not.toBe('');
    const reread = await reader.library.content(converted!);
    expect('blob' in reread ? await reread.blob.text() : reread).toBe(SECRET_TEXT);

    const wire = bench.gateway.seen.map(({ json, bytes, path }) => `${path}${JSON.stringify(json ?? {})}${Buffer.from(bytes ?? []).toString('latin1')}`).join('\n');
    const secrets = [SECRET_NAME, SECRET_TEXT, CODE, Buffer.from(dek!).toString('base64url'), Buffer.from(dek!).toString('latin1')];
    const stored = [...browser.storage.values].flat().join('\n');
    for (const secret of secrets) {
      expect(wire).not.toContain(secret);
      expect(stored).not.toContain(secret);
    }
    expect(stored).not.toContain('sealedPrivateKey');
  });

  test('une clé servie qui a changé est refusée avant tout envoi', async () => {
    const { bench, browser, vault } = await created();
    await vault.leave();
    const { pair } = await generateDepositPair(await depositBox(), 'DOCUMENT', { vaultId: bench.gateway.deposits.served.vaultId, epoch: 1 }, randomKey());
    bench.gateway.deposits.pairs.set('DOCUMENT', pair);
    expect(await browser.depositor.decide(['DOCUMENT'])).toEqual({ kind: 'code', reason: 'not-the-pinned-one' });
    expect(lots(bench, 'POST /deposits')).toBe(0);
  });

  test('page après page jusqu’à la page vide', async () => {
    const { bench, browser, vault } = await created();
    await vault.leave();
    await deposited(browser);
    const [model] = [...bench.gateway.items.values()];
    for (let copy = 0; copy < 100; copy += 1) bench.gateway.items.set(`item-${1000 + copy}`, { ...model!, id: `item-${1000 + copy}` });
    vault.reads(true);
    await vault.unlock(CODE);
    await until('tout converti', () => [...bench.gateway.items.values()].every(({ json }) => json.depositSeal === undefined));
    await until('la page vide', () => bench.gateway.paths().filter((path) => path.startsWith('GET /deposits/unconverted')).length === 3);
    expect(lots(bench, 'POST /deposits/convert')).toBe(2);
  });

  test('code exigé : une garde ne convertit rien ni n’offre de clé, un écran si', async () => {
    const { bench, browser, vault } = await created();
    await vault.leave();
    await deposited(browser);
    await vault.unlock(CODE);
    await until('converti', () => lots(bench, 'POST /deposits/convert') === 1);
    await vault.leave();
    await deposited(browser);
    await vault.unlock(CODE);
    await vault.setCodeOnAdd(true);
    await vault.leave();
    const [row] = [...bench.gateway.items.values()];
    bench.gateway.items.set('item-900', { ...row!, id: 'item-900', json: { ...row!.json, clientItemId: 'X', depositSeal: 'A'.repeat(108), depositKeyId: bench.gateway.deposits.pairs.get('DOCUMENT')?.keyId, wrappedDek: undefined } });
    const from = bench.gateway.seen.length;
    await vault.unlock(CODE);
    await settled(vault);
    await settle(20);
    expect(bench.gateway.paths().slice(from).filter((path) => path.includes('deposit'))).toEqual([]);
    await vault.leave();
    vault.reads(true);
    await vault.unlock(CODE);
    await until('la passe', () => lots(bench, 'POST /deposits/convert') > 1);
  });

  test('un dossier à code propre : ses clés tombent avec les siennes, et se prouvent à son ouverture', async () => {
    const { bench, browser, vault } = await created();
    await vault.setOwnCode(FOLDER_CODE, 'DOCUMENT');
    await vault.leave();
    await deposited(browser);
    await vault.unlock(CODE);
    await settled(vault);
    expect(vault.deposits?.canJudge('DOCUMENT')).toBe(false);
    await vault.unlock(FOLDER_CODE, 'DOCUMENT');
    await vault.library.loadEntries('DOCUMENT');
    expect(vault.store.getState().library.entries.DOCUMENT?.[0]?.manifest.name).toBe(SECRET_NAME);
    expect(lots(bench, 'POST /deposit-keys')).toBe(4);
    vault.categoryLeft('DOCUMENT');
    bench.advance(61_000);
    vault.tick();
    expect(vault.deposits?.canJudge('DOCUMENT')).toBe(false);
  });

  test('un ajout illisible se compte, et se retire d’un geste', async () => {
    const { bench, browser, vault } = await created();
    await vault.leave();
    await deposited(browser);
    await deposited(browser);
    const [first] = [...bench.gateway.items.values()];
    bench.gateway.items.set(first!.id, { ...first!, json: { ...first!.json, depositSeal: Buffer.from(bytesOf(Array.from({ length: 81 }, () => 7))).toString('base64url') } });
    vault.reads(true);
    await vault.unlock(CODE);
    await vault.library.loadReadable();
    const { library } = vault.store.getState();
    expect([library.entries.DOCUMENT?.length, library.unreadable.DOCUMENT?.length]).toEqual([1, 1]);
    expect(vault.library.removableDeposits('DOCUMENT')).toHaveLength(1);
    expect(await vault.library.removeUnreadable('DOCUMENT')).toBeNull();
    expect(vault.store.getState().library.unreadable.DOCUMENT).toEqual([]);
    expect(bench.gateway.items.size).toBe(1);
  });
});

describe('« Retirer les ajouts illisibles » n’emporte jamais un ajout qu’on saurait ouvrir', () => {
  const ITEMS = '/api/v1/me/kernel/items';

  /** Ce navigateur a ouvert avant d'avoir une clé ; un autre appareil a posé la sienne et rangé un fichier. `prove` : elle arrive ici. */
  async function beforeItsKey() {
    const bench = await kernelDepositBench();
    const { gateway } = bench;
    gateway.answer(KEYS, () => gateway.refuse(503, 'KERNEL_UNAVAILABLE'));
    const browser = bench.browser();
    const vault = browser.open();
    expect(await vault.create(CODE, 'alphanumeric')).toBe('created');
    await settled(vault);
    await vault.leave();
    let release = (): void => undefined;
    const asked = lots(bench, 'POST /deposit-keys');
    gateway.answer(KEYS, () => {
      const request = gateway.seen.findLast(({ path }) => path === KEYS)!;
      return new Promise((done) => { release = () => done(gateway.respond(request)); });
    });
    await vault.unlock(CODE);
    await until('sa clé est demandée', () => lots(bench, 'POST /deposit-keys') > asked);
    gateway.restore();
    const other = bench.browser();
    const theirs = other.open();
    await theirs.unlock(CODE);
    await settled(theirs);
    await theirs.leave();
    await deposited(other);
    expect(gateway.items.size).toBe(1);
    const shown = () => {
      const { entries, unreadable } = vault.store.getState().library;
      return [entries.DOCUMENT?.length ?? 0, unreadable.DOCUMENT?.length ?? 0, vault.library.removableDeposits('DOCUMENT').length];
    };
    return { gateway, vault, shown, prove: async () => { release(); await settled(vault); } };
  }

  test('sa clé se prouve après la lecture : le dossier se relit seul, et l’ajout se montre', async () => {
    const { vault, shown, prove } = await beforeItsKey();
    await vault.library.loadEntries('DOCUMENT');
    expect(shown()).toEqual([0, 1, 0]);
    await prove();
    await until('l’ajout se montre', () => shown()[0] === 1);
    expect(shown()).toEqual([1, 0, 0]);
  });

  test('la relecture échoue : rien ne s’efface, et on dit pourquoi', async () => {
    const { gateway, vault, shown, prove } = await beforeItsKey();
    await vault.library.loadEntries('DOCUMENT');
    gateway.answer(ITEMS, () => { throw new KernelRefused({ kind: 'unreachable' }); });
    await prove();
    await settle(20);
    expect(shown()).toEqual([0, 1, 1]);
    expect(await vault.library.removeUnreadable('DOCUMENT')).toBe('offline');
    expect(gateway.items.size).toBe(1);
    expect(shown()).toEqual([0, 1, 1]);
  });

  test('sa clé se prouve pendant la relecture : l’ajout reste, et se montre', async () => {
    const { gateway, vault, shown, prove } = await beforeItsKey();
    let end = (): void => undefined;
    const pages: string[] = [];
    gateway.answer(ITEMS, () => {
      const request = gateway.seen.findLast(({ path }) => path.startsWith(ITEMS))!;
      pages.push(request.path);
      const reply = gateway.respond(request);
      if (pages.length > 2) return reply;
      const page = JSON.parse(new TextDecoder().decode(reply.body)) as { data: unknown[] };
      const body = { ...page, data: pages.length === 1 ? page.data : [], pagination: { nextCursor: pages.length === 1 ? 'suite' : null, hasMore: pages.length === 1 } };
      const served = { ...reply, body: new TextEncoder().encode(JSON.stringify(body)) };
      return pages.length === 1 ? served : new Promise((done) => { end = () => done(served); });
    });
    const removing = vault.library.removeUnreadable('DOCUMENT');
    await until('la seconde page est demandée', () => pages.length === 2);
    await prove();
    end();
    expect(await removing).toBeNull();
    expect(gateway.items.size).toBe(1);
    await until('l’ajout se montre', () => shown()[0] === 1);
    expect(shown()).toEqual([1, 0, 0]);
  });
});
