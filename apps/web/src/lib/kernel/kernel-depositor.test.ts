import { describe, expect, test } from 'bun:test';

import { CODE, failureOf, secretFile, settle } from '@/test-support/kernel-bench';
import { depositBox, kernelDepositBench, LEA, settled } from '@/test-support/kernel-deposit-bench';

import type { Bytes } from './bytes';
import { openManifestText, SEGMENT_SIZE, SEGMENTS_PER_PART } from './kernel-crypto';
import { depositObstacleOf, KernelDepositStopped, sendDeposit } from './kernel-deposit-sender';
import { createKernelDepositService, type KernelDepositSending } from './kernel-deposit-service';
import { createKernelDepositor } from './kernel-depositor';
import { contentDigestOf, isHeld, kernelIncoming } from './kernel-incoming';
import { KernelMessageRefused, problemOf } from './kernel-laws';
import { decodeManifest } from './kernel-manifest';
import { createKernelTransport } from './kernel-transport';
import { KernelRefused, type KernelRefusal } from './kernel-refusal';

const START = '/api/v1/me/kernel/deposits';
const live = (): AbortSignal => new AbortController().signal;
const refused = (kind: Exclude<KernelRefusal['kind'], 'locked' | 'wrong-code' | 'deposit-setting-conflict'>) => new KernelRefused({ kind } as KernelRefusal);
const job = (partCount = 2) => ({ body: { partCount } as never, sealPart: async () => new Uint8Array([1]), validates: () => undefined });

/** Une passerelle dont chaque geste s'écrit ; ses réponses se choisissent. */
function wire(changed: Partial<KernelDepositSending> = {}) {
  const calls: string[] = [];
  let tokens = 0;
  const base: KernelDepositSending = {
    status: async () => Promise.reject(new Error('hors sujet')),
    start: async () => ({ id: 'i', isKept: false, token: `t${(tokens += 1)}` }),
    uploadPart: async () => undefined,
    commit: async () => undefined,
    abandon: async () => undefined,
  };
  const acts = { ...base, ...changed };
  const service: KernelDepositSending = {
    status: acts.status,
    start: async (body) => (calls.push('start'), acts.start(body)),
    uploadPart: async (id, index, bytes, token, signal) => (calls.push(`part ${index} ${token}`), acts.uploadPart(id, index, bytes, token, signal)),
    commit: async (id, token) => (calls.push(`commit ${token}`), acts.commit(id, token)),
    abandon: async (id, token) => (calls.push(`abandon ${token}`), acts.abandon(id, token)),
  };
  return { calls, service };
}

describe('l’ajout d’un élément', () => {
  test('commencer, chaque part, valider ; déjà gardé, il s’arrête là', async () => {
    const { calls, service } = wire();
    await sendDeposit(service, job(), live());
    expect(calls).toEqual(['start', 'part 0 t1', 'part 1 t1', 'commit t1']);
    const kept = wire({ start: async () => ({ id: 'i', isKept: true, token: null }) });
    await sendDeposit(kept.service, job(), live());
    expect(kept.calls).toEqual(['start']);
  });

  test('un jeton perdu se redemande une fois, pas deux', async () => {
    let refusals = 1;
    const once = wire({ commit: async () => (refusals-- > 0 ? Promise.reject(refused('deposit-token-invalid')) : undefined) });
    await sendDeposit(once.service, job(1), live());
    expect(once.calls).toEqual(['start', 'part 0 t1', 'commit t1', 'start', 'part 0 t2', 'commit t2']);
    const always = wire({ commit: async () => Promise.reject(refused('deposit-token-invalid')) });
    expect(depositObstacleOf(await failureOf(sendDeposit(always.service, job(1), live())))).toBe('needs-code');
    expect(always.calls.filter((call) => call === 'start')).toHaveLength(2);
  });

  test('arrêté en route : la ligne est abandonnée, rien n’est validé', async () => {
    const stop = new AbortController();
    const { calls, service } = wire({ uploadPart: async () => stop.abort() });
    expect(await failureOf(sendDeposit(service, job(), stop.signal))).toBeInstanceOf(KernelDepositStopped);
    expect(calls).toEqual(['start', 'part 0 t1', 'abandon t1']);
  });

  test('un message qui ne se garde plus au moment de valider : la ligne est abandonnée, jamais validée (#26055)', async () => {
    const { calls, service } = wire();
    const gone = new KernelMessageRefused('gone');
    const refusing = { ...job(1), validates: () => { throw gone; } };
    expect(await failureOf(sendDeposit(service, refusing, live()))).toBe(gone);
    expect(calls).toEqual(['start', 'part 0 t1', 'abandon t1']);
  });

  test('chaque refus a une suite ; l’inconnu mène au code', () => {
    expect(depositObstacleOf(refused('deposit-code-required'))).toBe('code-required');
    expect(depositObstacleOf(refused('full'))).toBe('full');
    expect(depositObstacleOf(refused('unreachable'))).toBe('unanswered');
    expect(depositObstacleOf(refused('account-expired'))).toBe('account-expired');
    for (const kind of ['invalid', 'unavailable', 'destroyed', 'deposit-token-invalid'] as const) expect(depositObstacleOf(refused(kind))).toBe('needs-code');
    expect(depositObstacleOf(new Error('x'))).toBe('needs-code');
  });
});

async function closed() {
  const bench = await kernelDepositBench();
  const browser = bench.browser();
  const vault = browser.open();
  await vault.create(CODE, 'alphanumeric');
  await settled(vault);
  await vault.leave();
  const from = bench.gateway.seen.length;
  return { bench, browser, vault, since: () => bench.gateway.paths().slice(from) };
}

describe('le parcours sans code, Kernel fermé', () => {
  test('sans clé d’ici, la passerelle n’est pas interrogée', async () => {
    const { bench, since } = await closed();
    expect(await bench.browser().depositor.decide(['IMAGE'])).toEqual({ kind: 'code', reason: 'never-opened-here' });
    expect(since()).toEqual([]);
  });

  test('un état qui ne vient pas laisse place au code', async () => {
    const { bench, browser } = await closed();
    bench.gateway.answer('/api/v1/me/kernel', () => new Promise(() => undefined));
    const service = createKernelDepositService(bench.gateway.transport);
    const hurried = createKernelDepositor({ service, box: depositBox, pins: browser.pins, account: LEA, now: bench.now, patienceMs: 10 });
    expect(await hurried.decide(['IMAGE'])).toEqual({ kind: 'code', reason: 'status-unknown' });
  });

  test('un fichier de plusieurs parts part chiffré, et l’élément se relâche une fois gardé', async () => {
    const { bench, browser } = await closed();
    const file = secretFile({ text: 'x'.repeat(SEGMENTS_PER_PART * SEGMENT_SIZE + 10) });
    const decision = await browser.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    await browser.depositor.deposit(file, decision.pin, live());
    const [item] = [...bench.gateway.items.values()];
    expect([item?.state, item?.parts.size]).toEqual(['DEPOSITED', 2]);
    expect(file.itemKey()).toBeNull();
  });

  test('un essai sans réponse se reprend sous le MÊME sceau, sans doubler', async () => {
    const { bench, browser } = await closed();
    const file = secretFile();
    const decision = await browser.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    let lost = true;
    const flaky = createKernelDepositor({
      service: createKernelDepositService(async (request) => {
        const reply = await bench.gateway.transport(request);
        if (lost && request.path.endsWith('/commit')) throw refused('unreachable');
        return reply;
      }),
      box: depositBox,
      pins: browser.pins,
      account: LEA,
      now: bench.now,
    });
    expect(depositObstacleOf(await failureOf(flaky.deposit(file, decision.pin, live())))).toBe('unanswered');
    expect(file.provenance.isUnconfirmed()).toBe(true);
    lost = false;
    expect((await flaky.decide(['DOCUMENT'], [file.provenance.current()])).kind).toBe('deposit');
    await flaky.deposit(file, decision.pin, live());
    expect(bench.gateway.items.size).toBe(1);
    const seals = bench.gateway.seen.filter(({ path }) => path === START).map(({ json }) => json?.depositSeal);
    expect(new Set(seals).size).toBe(1);
  });

  for (const [what, read] of [['plus courte', 'po'], ['vide', ''], ['plus longue', 'porte']] as const) test(`une part ${what} que sa taille ne se scelle pas : rien n’est gardé, la clé reste (#26489)`, async () => {
    const { bench, browser } = await closed();
    let readings = 0;
    const source = Object.assign(new Blob(['port']), { slice: (from?: number, to?: number): Blob => new Blob([(readings += 1) === 1 ? 'port' : read]).slice(from, to) });
    const incoming = kernelIncoming({ source, name: 'passeport.pdf', mimeType: 'application/pdf' });
    const decision = await browser.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    expect(await failureOf(browser.depositor.deposit(incoming, decision.pin, live()))).not.toBeNull();
    expect(incoming.itemKey()).not.toBeNull();
    expect([...bench.gateway.items.values()].filter(({ state }) => state === 'DEPOSITED')).toEqual([]);
  });

  /** `textAt` : ce que le fichier contient à chaque lecture, comptée depuis 1. */
  async function changing(textAt: (reading: number) => string, abandon?: () => never) {
    const { bench, browser } = await closed();
    let readings = 0;
    const source = Object.assign(new Blob(['port']), { slice: (from?: number, to?: number): Blob => new Blob([textAt((readings += 1))]).slice(from, to) });
    const incoming = kernelIncoming({ source, name: 'passeport.pdf', mimeType: 'application/pdf' });
    const dek = incoming.itemKey()?.slice() as Bytes;
    const decision = await browser.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    const service = createKernelDepositService(async (request) => (request.method === 'DELETE' && abandon !== undefined ? abandon() : bench.gateway.transport(request)));
    const depositor = createKernelDepositor({ service, box: depositBox, pins: browser.pins, account: LEA, now: bench.now });
    const failed = await failureOf(depositor.deposit(incoming, decision.pin, live()));
    return { failed, incoming, dek, rows: [...bench.gateway.items.values()], starts: bench.gateway.seen.filter(({ path }) => path === START).length };
  }

  test('ce qui est scellé n’est pas ce qui était promis : la ligne se retire, et l’ajout repart à neuf sous la bonne marque (#26489)', async () => {
    const { failed, dek, rows, starts } = await changing((reading) => (reading === 1 ? 'port' : 'dune'));
    expect([failed, starts, rows.map(({ state }) => state)]).toEqual([null, 2, ['DEPOSITED']]);
    const manifest = decodeManifest(await openManifestText(String(rows[0]?.json.encryptedManifest), dek));
    expect(manifest?.object).toBe(`media:${await contentDigestOf(new Blob(['dune']))}`);
  });

  test('un fichier qui change sans cesse, ou une ligne qui ne se retire pas : rien ne se valide, la clé reste (#26489)', async () => {
    const restless = await changing((reading) => `${String(reading)}ort`);
    expect([restless.failed === null, restless.starts, restless.rows, isHeld(restless.incoming)]).toEqual([false, 2, [], true]);
    const stuck = await changing((reading) => (reading === 1 ? 'port' : 'dune'), () => { throw refused('unreachable'); });
    expect([stuck.failed === null, stuck.starts, stuck.rows.some(({ state }) => state === 'DEPOSITED'), isHeld(stuck.incoming)]).toEqual([false, 1, false, true]);
  });

  test('un essai sans réponse, puis un fichier changé : la reprise ne dit pas gardé ce qui ne l’est pas (#26489)', async () => {
    const { bench, browser } = await closed();
    let text = 'port';
    const source = Object.assign(new Blob([text]), { slice: (from?: number, to?: number): Blob => new Blob([text]).slice(from, to) });
    const incoming = kernelIncoming({ source, name: 'passeport.pdf', mimeType: 'application/pdf' });
    const decision = await browser.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    let lost = true;
    const service = createKernelDepositService(async (request) => {
      const reply = await bench.gateway.transport(request);
      if (lost && request.path.endsWith('/commit')) throw refused('unreachable');
      return reply;
    });
    const flaky = createKernelDepositor({ service, box: depositBox, pins: browser.pins, account: LEA, now: bench.now });
    expect(depositObstacleOf(await failureOf(flaky.deposit(incoming, decision.pin, live())))).toBe('unanswered');
    lost = false;
    text = 'dune';
    expect(problemOf(await failureOf(flaky.deposit(incoming, decision.pin, live())))).toBe('file-changed');
    expect(incoming.itemKey()).not.toBeNull();
    text = 'port';
    await flaky.deposit(incoming, decision.pin, live());
    expect([bench.gateway.items.size, incoming.itemKey()]).toEqual([1, null]);
  });

  test('commencé avec le code, un élément ne se dépose jamais ; refusé par le réglage, le code se retient', async () => {
    const { bench, browser } = await closed();
    const begun = secretFile();
    begun.provenance.startsWithCode();
    const decision = await browser.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    expect(await browser.depositor.decide(['DOCUMENT'], [begun.provenance.current()])).toEqual({ kind: 'code', reason: 'started-with-code' });
    expect(await failureOf(browser.depositor.deposit(begun, decision.pin, live()))).not.toBeNull();
    expect(bench.gateway.items.size).toBe(0);

    bench.gateway.deposits.setting.requiresCode = true;
    expect(depositObstacleOf(await failureOf(browser.depositor.deposit(secretFile(), decision.pin, live())))).toBe('code-required');
    expect(browser.pins.pin(LEA)?.setting?.requiresCode).toBe(true);
  });

  test('un dépôt commencé puis repris avec le code remplace sa ligne, et se lit', async () => {
    const { bench, browser, vault } = await closed();
    const file = secretFile();
    const decision = await browser.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    bench.gateway.deposits.served.available = true;
    const cut = createKernelDepositor({ service: createKernelDepositService(async (request) => (request.path.includes('/parts/') ? bench.gateway.refuse(400, 'KERNEL_INVALID_INPUT') : bench.gateway.transport(request))), box: depositBox, pins: browser.pins, account: LEA, now: bench.now });
    expect(depositObstacleOf(await failureOf(cut.deposit(file, decision.pin, live())))).toBe('needs-code');
    expect(file.provenance.isUnconfirmed()).toBe(false);
    await vault.unlock(CODE);
    expect(await vault.library.add(file)).toEqual({ kept: true });
    const [item] = [...bench.gateway.items.values()];
    expect([bench.gateway.items.size, item?.state]).toEqual([1, 'COMMITTED']);
    await settled(vault);
  });

  test('le compte change en route : plus rien ne part, pas même un abandon', async () => {
    const { bench, browser } = await closed();
    let who = LEA;
    const sent: string[] = [];
    const transport = createKernelTransport({
      base: 'https://kernel.test',
      credential: () => ({ kind: 'registered', token: 'jwt' }),
      identity: () => who,
      owner: LEA,
      fetchImpl: (async (url: unknown, init?: RequestInit) => {
        const path = new URL(String(url)).pathname;
        sent.push(`${init?.method} ${path}`);
        const reply = await bench.gateway.transport({ method: init?.method as 'GET', path, ...(typeof init?.body === 'string' ? { json: JSON.parse(init.body) } : {}) });
        if (path === START) who = 'u:tom';
        return new Response(new Uint8Array(reply.body), { status: reply.status });
      }) as typeof fetch,
    });
    const depositor = createKernelDepositor({ service: createKernelDepositService(transport), box: depositBox, pins: browser.pins, account: LEA, now: bench.now });
    const decision = await browser.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    expect(depositObstacleOf(await failureOf(depositor.deposit(secretFile(), decision.pin, live())))).toBe('account-expired');
    await settle();
    expect(sent).toEqual([`POST ${START}`]);
  });
});
