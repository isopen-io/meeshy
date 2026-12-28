import { describe, expect, test } from 'bun:test';
import { KERNEL_LIMITS, readKernelKept, type KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';

import type { FakeKernelGateway } from '@/test-support/fake-kernel-gateway';
import { CODE, kernelBench, secretFile, until } from '@/test-support/kernel-bench';
import { kernelDepositBench, settled } from '@/test-support/kernel-deposit-bench';
import { keptMessage } from '@/test-support/kernel-kept-bench';
import { frozenMessage, MESSAGE_TEXT } from '@/test-support/kernel-kept-parcel';

import { utf8, type Bytes } from './bytes';
import { createKernelAdding } from './kernel-adding';
import { openManifestText, sealManifest, sealText } from './kernel-crypto';
import { isHeld, kernelMessage, type KernelIncoming } from './kernel-incoming';
import { messageOf } from './kernel-kept-message';
import { identified } from './kernel-lookup';
import { decodeManifest, encodeManifest, type KernelManifest } from './kernel-manifest';
import { KernelRefused } from './kernel-refusal';
import type { KernelVault } from './kernel-vault';

const ITEMS = '/api/v1/me/kernel/items';
const ALREADY = { kept: true, already: true } as const;
const KEPT = { kept: true } as const;
const SESSION_MS = 15 * 60_000;

/** Le même message, tel qu'il se lit aujourd'hui ; `body` : ce qui a changé depuis. */
const held = (body: Partial<KernelKeptMessageBody> = {}): KernelIncoming => frozenMessage(body).incoming;
const another: Partial<KernelKeptMessageBody> = { ref: { conversationId: 'c-awa', messageId: 'm-2', wasE2EE: false } };
const edited: Partial<KernelKeptMessageBody> = { editedAt: '2026-12-21T09:00:00.000Z', text: { content: 'Rendez-vous à 9 h', language: 'fr', translations: [] } };

const opened = async () => {
  const bench = await kernelBench();
  expect(await bench.vault.create(CODE, 'alphanumeric')).toBe('created');
  return bench;
};
const keyOf = (incoming: KernelIncoming): Bytes => {
  const key = incoming.itemKey();
  if (key === null) throw new Error('attendu');
  return key;
};
const rowOf = (gateway: FakeKernelGateway, { clientItemId }: KernelIncoming) => {
  const row = [...gateway.items.values()].find(({ json }) => json.clientItemId === clientItemId);
  if (row === undefined) throw new Error('attendu');
  return row;
};
const sealedIn = async (gateway: FakeKernelGateway, incoming: KernelIncoming, dek: Bytes): Promise<string> => openManifestText(String(rowOf(gateway, incoming).json.encryptedManifest), dek);
const textsIn = (vault: KernelVault) => (vault.store.getState().library.entries.KEPT ?? []).map((entry) => messageOf(entry)?.text?.content);
const createdBy = (gateway: FakeKernelGateway): number => gateway.seen.filter(({ method, path }) => method === 'POST' && path === ITEMS).length;

describe('un message déjà gardé ne se garde pas une seconde fois (#26055, #26489)', () => {
  test('gardé avec le code : rien de plus n’est créé, et sa clé s’efface', async () => {
    const { vault, gateway } = await opened();
    expect(await vault.library.add(held())).toEqual(KEPT);
    const again = held();
    expect(await vault.library.add(again)).toEqual(ALREADY);
    expect([gateway.items.size, createdBy(gateway), again.itemKey()]).toEqual([1, 1, null]);
  });

  test('gardé par un autre appareil, il se reconnaît', async () => {
    const { vault, another: device, gateway } = await opened();
    await vault.library.add(held());
    const second = device();
    await second.unlock(CODE);
    expect(await second.library.add(held())).toEqual(ALREADY);
    expect(gateway.items.size).toBe(1);
  });

  test('modifié depuis par son auteur, il reste le même message : la copie déjà gardée ne change pas', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(held());
    const parcel = held(edited).message;
    if (parcel === undefined) throw new Error('attendu');
    expect(await vault.library.add(kernelMessage(parcel, new Blob([new Uint8Array(8192).fill(3)])))).toEqual(ALREADY);
    expect([gateway.items.size, textsIn(vault)]).toEqual([1, [MESSAGE_TEXT]]);
  });

  test('un autre message aux mêmes mots, aux mêmes octets, se garde', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(held());
    expect(await vault.library.add(held(another))).toEqual(KEPT);
    expect(gateway.items.size).toBe(2);
  });

  test('sa pièce, gardée seule dans Images, n’est pas le message ; ni l’inverse', async () => {
    const { vault, gateway } = await opened();
    const piece = () => secretFile({ name: 'photo.jpg', mimeType: 'image/jpeg', text: 'octets' });
    expect(await vault.library.add(held())).toEqual(KEPT);
    expect(await vault.library.add(piece())).toEqual(KEPT);
    expect([await vault.library.add(held()), await vault.library.add(piece())]).toEqual([ALREADY, ALREADY]);
    expect(gateway.items.size).toBe(2);
  });

  test('son contenu est parti, sa ligne encore servie : le vrai se range à côté', async () => {
    const { vault, gateway } = await opened();
    const first = held();
    await vault.library.add(first);
    rowOf(gateway, first).parts.clear();
    expect(await vault.library.add(held())).toEqual(KEPT);
    expect(gateway.items.size).toBe(2);
  });

  test('une ligne que tous les appareils ne lisent pas pareil ne dit pas « déjà » : le vrai se range à côté', async () => {
    const { vault, gateway } = await opened();
    const first = held();
    const dek = keyOf(first);
    await vault.library.add(first);
    const row = rowOf(gateway, first);
    const twice = (await sealedIn(gateway, first, dek)).replace('{', '{"name":"kept",');
    expect(readKernelKept(twice, 1)).toMatchObject({ state: 'ok', body: { ref: { messageId: 'm-1' } } });
    gateway.items.set(row.id, { ...row, json: { ...row.json, encryptedManifest: await sealText(utf8(twice), dek, 'manifest:v1') } });
    expect(await vault.library.add(held())).toEqual(KEPT);
    expect(gateway.items.size).toBe(2);
  });

  test('d’un gros message, la dernière part manque : le vrai se range à côté', async () => {
    const { vault, gateway } = await opened();
    const big = (): KernelIncoming => {
      const parcel = held().message;
      if (parcel === undefined) throw new Error('attendu');
      return kernelMessage(parcel, new Blob([new Uint8Array(KERNEL_LIMITS.plainPartBytes + 4096)]));
    };
    const first = big();
    await vault.library.add(first);
    rowOf(gateway, first).parts.delete(1);
    expect(await vault.library.add(big())).toEqual(KEPT);
    expect(gateway.items.size).toBe(2);
    expect(await vault.library.add(big())).toEqual(ALREADY);
  }, 30_000);

  test('sa réponse perdue, le même essai ne se trouve pas lui-même', async () => {
    const { vault, gateway } = await opened();
    const incoming = held();
    gateway.answer(ITEMS, () => {
      const request = gateway.seen.at(-1)!;
      const reply = gateway.respond(request);
      if (request.method === 'POST')
        gateway.answer(`${ITEMS}/${String([...gateway.items.keys()].at(-1))}/commit`, () => {
          gateway.respond(gateway.seen.at(-1)!);
          return Promise.reject(new KernelRefused({ kind: 'unreachable' }));
        });
      return reply;
    });
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    expect(await vault.library.add(incoming)).toEqual(KEPT);
    expect(gateway.items.size).toBe(1);
  });

  test('il ne se garde plus : le portillon le dit d’abord, même s’il est déjà là', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(held());
    const { incoming, refuse } = frozenMessage();
    refuse('gone');
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'kept:gone' });
    expect(gateway.items.size).toBe(1);
  });

  /** Coupé pendant ses parts, puis gardé par un autre appareil : la reprise trouve ce jumeau. */
  async function resumed() {
    const { vault, another: device, gateway, advance } = await opened();
    const { incoming, refuse } = frozenMessage();
    gateway.answer(ITEMS, () => {
      const request = gateway.seen.at(-1)!;
      const reply = gateway.respond(request);
      if (request.method === 'POST') gateway.answer(`${ITEMS}/${String([...gateway.items.keys()].at(-1))}/parts/0`, () => gateway.refuse(500, 'INTERNAL_ERROR'));
      return reply;
    });
    expect(await vault.library.add(incoming)).toMatchObject({ kept: false });
    gateway.restore();
    const second = device();
    await second.unlock(CODE);
    expect(await second.library.add(held())).toEqual(KEPT);
    const states = () => [...gateway.items.values()].map(({ state }) => state);
    expect(states()).toEqual(['PENDING', 'COMMITTED']);
    /** La session du Kernel échoit pendant que la dernière part du jumeau se relit. */
    const expireOnReread = (): void => {
      const [twin] = [...gateway.items.values()].filter(({ state }) => state === 'COMMITTED');
      const path = `${ITEMS}/${String(twin?.id)}/parts/0`;
      gateway.answer(path, () => {
        const reply = gateway.respond(gateway.seen.at(-1)!);
        gateway.restore();
        advance(SESSION_MS);
        return reply;
      });
    };
    return { vault, gateway, incoming, refuse, states, expireOnReread };
  }

  test('repris, il est déjà là : la ligne commencée s’en va', async () => {
    const { vault, incoming, states } = await resumed();
    expect(await vault.library.add(incoming)).toEqual(ALREADY);
    expect(states()).toEqual(['COMMITTED']);
  });

  test('repris alors qu’il ne se garde plus : le portillon le dit, même s’il est déjà là, et la ligne commencée s’en va', async () => {
    const { vault, incoming, refuse, states } = await resumed();
    refuse('gone');
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'kept:gone' });
    expect(states()).toEqual(['COMMITTED']);
  });

  test('la session échoit pendant que le jumeau se relit : le Kernel se dit fermé, et l’élément reste entier', async () => {
    const { vault, incoming, states, expireOnReread } = await resumed();
    expireOnReread();
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'locked' });
    expect([isHeld(incoming), states()]).toEqual([true, ['PENDING', 'COMMITTED']]);
  });

  test('dans la file, il se remet alors à attendre, et repart quand le Kernel se rouvre', async () => {
    const { vault, incoming, states, expireOnReread } = await resumed();
    const queue = createKernelAdding(() => vault, () => 'lea');
    expireOnReread();
    queue.add([incoming], 'lea');
    await until('la session échue ferme le Kernel', () => !vault.mayKeep('KEPT'));
    await until('l’élément attend de nouveau', () => queue.store.getState()[0]?.state.kind === 'waiting');
    expect(await vault.unlock(CODE)).toEqual({ kind: 'opened' });
    await queue.run();
    expect([queue.endOf(incoming), queue.store.getState(), states()]).toEqual(['already', [], ['COMMITTED']]);
  });

  test('la ligne commencée ne part pas : il est déjà là quand même', async () => {
    const { vault, gateway, incoming, states } = await resumed();
    const [begun] = [...gateway.items.keys()];
    gateway.answer(`${ITEMS}/${String(begun)}`, () => gateway.refuse(500, 'INTERNAL_ERROR'));
    expect(await vault.library.add(incoming)).toEqual(ALREADY);
    expect(states()).toEqual(['PENDING', 'COMMITTED']);
  });

  test('sa ligne commencée n’a pas dit son identifiant : le portillon se relit quand même', async () => {
    const { vault, another: device, gateway } = await opened();
    const { incoming, refuse } = frozenMessage();
    gateway.answer(ITEMS, () => {
      const reply = gateway.respond(gateway.seen.at(-1)!);
      return gateway.seen.at(-1)?.method === 'POST' ? Promise.reject(new KernelRefused({ kind: 'unreachable' })) : reply;
    });
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    const second = device();
    await second.unlock(CODE);
    await second.library.add(held());
    refuse('gone');
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'kept:gone' });
  });
});

describe('un message ajouté sans code ne prouve rien par ce qu’il dit être (#26489)', () => {
  /** Déposé, puis changé dans la passerelle par `forge` ; ce que répond le Kernel ouvert à qui garde le vrai. */
  async function keepingAfterDeposit(deposited: KernelIncoming, forge: (manifest: KernelManifest) => KernelManifest = (manifest) => manifest) {
    const { gateway, browser, now } = await kernelDepositBench();
    const here = browser();
    const vault = here.open();
    await vault.refresh();
    await vault.create(CODE, 'alphanumeric');
    await vault.library.add(held({ ref: { conversationId: 'c-awa', messageId: 'm-0', wasE2EE: false } }));
    await settled(vault);
    await vault.lock();
    const dek = keyOf(deposited);
    const { manifest } = await identified(deposited, now(), () => undefined);
    const decision = await here.depositor.decide(['KEPT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    await here.depositor.deposit(deposited, decision.pin, new AbortController().signal);
    const row = rowOf(gateway, deposited);
    gateway.items.set(row.id, { ...row, json: { ...row.json, encryptedManifest: await sealManifest(forge(manifest), dek) } });
    const open = here.open();
    expect(await open.unlock(CODE)).toEqual({ kind: 'opened' });
    await settled(open);
    expect(gateway.items.size).toBe(2);
    return { outcome: await open.library.add(held()), gateway };
  }

  test('le même, relu en entier : il est déjà là', async () => {
    const { outcome, gateway } = await keepingAfterDeposit(held());
    expect([outcome, gateway.items.size]).toEqual([ALREADY, 2]);
  });

  test('gardé un autre jour, il reste le même', async () => {
    const { outcome } = await keepingAfterDeposit(held({ keptAt: '2026-12-22T07:00:00.000Z' }));
    expect(outcome).toEqual(ALREADY);
  });

  test('un faux, sous l’identifiant du vrai : le vrai se range à côté', async () => {
    const lie = { text: { content: 'Rendez-vous annulé', language: 'fr', translations: [] } };
    const { outcome, gateway } = await keepingAfterDeposit(held(lie));
    expect([outcome, gateway.items.size]).toEqual([KEPT, 3]);
  });

  test('les mots du vrai sur d’autres octets : le vrai se range à côté', async () => {
    const real = held();
    const parcel = real.message;
    if (parcel === undefined) throw new Error('attendu');
    const { outcome, gateway } = await keepingAfterDeposit(kernelMessage(parcel, new Blob([new Uint8Array(real.source.size).fill(7)])));
    expect([outcome, gateway.items.size]).toEqual([KEPT, 3]);
  });

  test('une marque seule ne désigne pas un message : c’est son corps qui le dit', async () => {
    const { outcome, gateway } = await keepingAfterDeposit(held(another), (manifest) => ({ ...manifest, object: 'message:m-1' }));
    expect([outcome, gateway.items.size]).toEqual([KEPT, 3]);
  });
});

describe('la marque d’un message (#26055, #26489)', () => {
  test('elle est dans le manifeste scellé, comme sur iPhone, et nulle part sur le fil', async () => {
    const { vault, gateway } = await opened();
    const incoming = held();
    const dek = keyOf(incoming);
    await vault.library.add(incoming);
    expect(decodeManifest(await sealedIn(gateway, incoming, dek))?.object).toBe('message:m-1');
    expect(gateway.seen.map(({ path, json }) => `${path} ${JSON.stringify(json ?? {})}`).join('\n')).not.toContain('message:');
  });

  test('elle seule ferait passer le manifeste au-delà de sa borne : il part sans elle, et se garde', async () => {
    /** Un corps dont le manifeste, sans marque, remplit sa borne à `spare` octets près. */
    const filled = (spare: number): KernelIncoming => {
      const bodyOf = (length: number) => keptMessage({ text: { content: 'a'.repeat(length), language: 'fr', translations: [] } });
      const incomingOf = (length: number): KernelIncoming => kernelMessage({ body: bodyOf(length), keptAtMs: Date.parse('2026-12-23T10:00:00.000Z'), recheck: () => null }, new Blob([new Uint8Array(4096)]));
      const bare = utf8(JSON.stringify({ ...JSON.parse(encodeManifest(manifestFor(bodyOf(0)))), pad: '' })).length;
      return incomingOf(KERNEL_LIMITS.maxManifestJsonBytes - bare - spare);
    };
    const manifestFor = (body: KernelKeptMessageBody): KernelManifest => ({ name: 'kept', mimeType: 'application/vnd.meeshy.kept', plainSize: 4096, addedAtMs: Date.parse('2026-12-23T10:00:00.000Z'), kept: { kind: 'message', body } });
    const { manifest: tight } = await identified(filled(5), 0, () => undefined);
    const { manifest: roomy } = await identified(filled(200), 0, () => undefined);
    expect([tight.object, roomy.object]).toEqual([undefined, 'message:m-1']);
    const { vault, gateway } = await opened();
    expect(await vault.library.add(filled(5))).toEqual(KEPT);
    expect(await vault.library.add(filled(5))).toEqual(ALREADY);
    expect(gateway.items.size).toBe(1);
  });
});
