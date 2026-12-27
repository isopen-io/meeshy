import { describe, expect, test } from 'bun:test';
import { KERNEL_LIMITS, type KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';

import type { FakeKernelGateway } from '@/test-support/fake-kernel-gateway';
import { CODE, kernelBench, secretFile } from '@/test-support/kernel-bench';
import { kernelDepositBench, settled } from '@/test-support/kernel-deposit-bench';
import { keptMessage } from '@/test-support/kernel-kept-bench';
import { frozenMessage, MESSAGE_TEXT } from '@/test-support/kernel-kept-parcel';

import { utf8, type Bytes } from './bytes';
import { openManifestText, sealManifest } from './kernel-crypto';
import { kernelMessage, type KernelIncoming } from './kernel-incoming';
import { messageOf } from './kernel-kept-message';
import { identified } from './kernel-lookup';
import { decodeManifest, encodeManifest, type KernelManifest } from './kernel-manifest';
import { KernelRefused } from './kernel-refusal';
import type { KernelVault } from './kernel-vault';

const ITEMS = '/api/v1/me/kernel/items';
const ALREADY = { kept: true, already: true } as const;
const KEPT = { kept: true } as const;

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
