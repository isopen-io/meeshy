/**
 * Les dépôts du Kernel sur un MongoDB RÉEL (#25158, § 12 « Une seule clé ») : le
 * vrai client Prisma, les vrais index, de vrais conflits d'écriture. Un double
 * exécute les écritures l'une après l'autre : il ne prouve rien ici.
 *
 * @jest-environment node
 */
import { KERNEL_DEPOSIT_LIMITS } from '@meeshy/shared/types/kernel-deposit';
import { KERNEL_FOLDERS, type KernelFolder } from '@meeshy/shared/types/kernel-kept';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { KERNEL_CONTACT_SUGGESTION_INDEXES } from '../../../migrations/named/kernel-contact-alias-friend-suggestion-indexes';
import { rollbackKernelDeposits } from '../kernel-deposit-rollback';
import { KERNEL_VAULT_QUOTA } from '../kernel-quota';
import { EPOCH, SESSION, itemBody, kernelWorld, keyIdFor, keyIdOf, pairOf, sealOf } from './kernel-deposit-world';
import { sealedKey } from './kernel-sealed-fixtures';

jest.setTimeout(120_000);

const TOGETHER = 8;
const together = <T>(run: (n: number) => Promise<T>, times = TOGETHER) => Promise.all(Array.from({ length: times }, (_, n) => run(n)));
/** Un élément d'un Gio, tel que les appareils le déclarent. */
const GIB = 1024 ** 3;
const HEAVY = { cipherSize: GIB, partCount: Math.ceil(GIB / (7 * 1024 * 1024 + 196)) };

describeWithMongod('les dépôts du Kernel, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  const clients: Array<{ $disconnect(): Promise<void> }> = [];
  let databases = 0;

  beforeAll(async () => {
    mongo = await startReplicaSet();
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
    await mongo?.stop();
  });

  /** Une base neuve par témoin, avec les index que déclare la migration nommée. */
  const world = async ({ provisioned, uniqueKeys = true }: { provisioned?: readonly KernelFolder[]; uniqueKeys?: boolean } = {}) => {
    const prisma = realPrisma(mongo.url(`kernel_${(databases += 1)}`));
    clients.push(prisma);
    for (const { collection, key, unique } of KERNEL_CONTACT_SUGGESTION_INDEXES) {
      if (!collection.startsWith('Kernel') || (collection === 'KernelCategoryKey' && !uniqueKeys)) continue;
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: [{ key, name: Object.keys(key).join('_'), unique }] });
    }
    return kernelWorld({ prisma, ...(provisioned ? { provisioned } : {}) });
  };
  type World = Awaited<ReturnType<typeof world>>;
  const provision = (w: World, label: string, folder: KernelFolder = 'IMAGE') => w.call('POST', '/kernel/deposit-keys', { session: SESSION, body: { folder, ...pairOf(label) } });
  /** Ce qu'un refus rejouable permet : recommencer. */
  const insist = async (run: () => ReturnType<typeof provision>, tries = 20): Promise<Awaited<ReturnType<typeof provision>>> => {
    const reply = await run();
    return reply.status === 503 && tries > 1 ? insist(run, tries - 1) : reply;
  };

  it('un dépôt entier, sa relecture, sa conversion et son retrait', async () => {
    const w = await world();
    const id = await w.deposit('un');
    expect(await w.reread(id)).toBe('chiffre');
    expect((await w.withCode('GET', '/kernel/items?category=IMAGE')).data).toEqual([expect.objectContaining({ id, origin: 'deposit', depositSeal: sealOf('dek-un'), unreadable: false })]);
    expect((await w.call('GET', '/kernel')).data.deposit).toMatchObject({ unconverted: 1, folders: KERNEL_FOLDERS.map((folder) => ({ folder, keyId: keyIdFor(folder) })) });
    const other = await w.deposit('deux');
    const convert = (items: string[], unreadable: string[] = []) => w.withCode('POST', '/kernel/deposits/convert', { items: items.map((item) => ({ id: item, wrappedDek: sealedKey('c') })), unreadable });
    expect((await convert([id], [other])).data).toEqual({ converted: [id], already: [] });
    expect((await convert([id])).data).toEqual({ converted: [], already: [id] });
    expect((await w.withCode('GET', '/kernel/deposits/unconverted')).data).toEqual([expect.objectContaining({ id: other, unreadable: true })]);
    expect((await w.withCode('POST', '/kernel/deposits/discard', { ids: [id, other] })).data).toEqual({ discarded: [other] });
    expect(await w.reread(id)).toBe('chiffre');
  });

  it('N approvisionnements ensemble : une seule paire, la même dans chaque réponse', async () => {
    const w = await world({ provisioned: [] });
    const replies = await together((n) => insist(() => provision(w, `appareil-${n}`)));
    const [row] = await w.prisma.kernelCategoryKey.findMany({ where: { vaultId: w.vaultId, category: 'IMAGE' } });
    expect(new Set(replies.map(({ data }) => data.publicKey))).toEqual(new Set([row.depositPublicKey]));
    expect(replies.filter(({ data }) => data.created)).toHaveLength(1);
    expect(row.depositKeyId).toBe(keyIdOf(row.depositPublicKey));

    const id = (await w.start('un', { keyId: row.depositKeyId })).data.id;
    const late = await provision(w, 'tardif');
    expect(late.data).toMatchObject({ created: false, publicKey: row.depositPublicKey, sealedPrivateKey: row.depositSealedPrivateKey });
    const { depositToken } = (await w.start('un', { keyId: row.depositKeyId })).data;
    await w.part(id, depositToken);
    expect((await w.commit(id, depositToken)).data).toEqual({ id, state: 'DEPOSITED' });
    expect((await w.withCode('GET', `/kernel/items/${id}`)).data.depositKeyId).toBe(late.data.keyId);
  });

  it('pendant un changement de code : la paire de la base, ou une erreur rejouable', async () => {
    const w = await world({ provisioned: [] });
    let turning = true;
    const turn = (async () => {
      for (let n = 0; turning; n += 1) await w.prisma.kernelCategoryKey.updateMany({ where: { vaultId: w.vaultId, category: 'IMAGE' }, data: { wrappedKey: sealedKey(`tour-${n}`) } });
    })();
    const replies = await together((n) => provision(w, `appareil-${n}`));
    turning = false;
    await turn;
    const settled = await insist(() => provision(w, 'ensuite'));
    const [row] = await w.prisma.kernelCategoryKey.findMany({ where: { vaultId: w.vaultId, category: 'IMAGE' } });
    expect(settled.data.publicKey).toBe(row.depositPublicKey);
    for (const { status, code, data } of replies) {
      if (status === 200) expect(data.publicKey).toBe(row.depositPublicKey);
      else expect({ status, code }).toEqual({ status: 503, code: 'KERNEL_UNAVAILABLE' });
    }
  });

  it('une base à lignes de clé en double n’a pas de dépôt dans ce dossier', async () => {
    const w = await world({ uniqueKeys: false });
    await w.prisma.kernelCategoryKey.create({ data: { vaultId: w.vaultId, category: 'IMAGE', mode: 'INHERITED', wrappedKey: sealedKey('double'), epoch: 3 } });
    expect(await provision(w, 'IMAGE')).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_NOT_READY' });
    expect(await w.start('un')).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_NOT_READY' });
    expect((await w.call('GET', '/kernel')).data.deposit.folders.map(({ folder }: { folder: string }) => folder)).not.toContain('IMAGE');
    expect((await w.addWithCode('un')).data.state).toBe('COMMITTED');
  });

  it('30 déclarations d’un Gio ensemble, sans un octet : la boîte en garde 4, et le code ajoute encore', async () => {
    const w = await world();
    const replies = await together((n) => w.start(`e${n}`, HEAVY), 30);
    const accepted = replies.filter(({ status }) => status === 200);
    expect(accepted.length).toBeGreaterThan(0);
    expect(accepted.length).toBeLessThanOrEqual(KERNEL_DEPOSIT_LIMITS.inboxBytes / GIB);
    expect(await w.items()).toHaveLength(accepted.length);
    for (const { status, code } of replies.filter(({ status }) => status !== 200)) {
      expect([{ status: 409, code: 'KERNEL_DEPOSIT_INBOX_FULL' }, { status: 503, code: 'KERNEL_UNAVAILABLE' }]).toContainEqual({ status, code });
    }
    expect((await w.addWithCode('par-le-code')).data.state).toBe('COMMITTED');
  });

  it('30 petites déclarations ensemble : 20 en cours au plus', async () => {
    const w = await world();
    const replies = await together((n) => w.start(`e${n}`), 30);
    const accepted = replies.filter(({ status }) => status === 200).length;
    expect(accepted).toBeLessThanOrEqual(KERNEL_DEPOSIT_LIMITS.pendingPerVault);
    expect(await w.items()).toHaveLength(accepted);
  });

  it('un lot de dépôts envoyés ensemble commence en entier', async () => {
    const w = await world();
    expect((await together((n) => w.start(`e${n}`))).map(({ status }) => status)).toEqual(Array(TOGETHER).fill(200));
  });

  it('des ajouts avec code ensemble ne passent pas le quota', async () => {
    const w = await world();
    await w.prisma.kernelItem.createMany({
      data: Array.from({ length: KERNEL_VAULT_QUOTA.bytes / GIB - 1 }, (_, n) => ({
        vaultId: w.vaultId, clientItemId: `x${n}`, category: 'VIDEO', storageKey: `x${n}`, encryptedManifest: 'AAAA', wrappedDek: sealedKey('d'), cipherSize: GIB, partCount: 147, epoch: EPOCH, state: 'COMMITTED',
      })),
    });
    const replies = await together((n) => w.withCode('POST', '/kernel/items', itemBody(`e${n}`, HEAVY)));
    expect(replies.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(await w.items()).toHaveLength(KERNEL_VAULT_QUOTA.bytes / GIB);
  });

  it('« code exigé » pendant la validation : une fois le réglage rendu, plus rien ne se garde sans code', async () => {
    const w = await world();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    w.store.duringNextHead(async () => {
      expect((await w.withCode('PUT', '/kernel/deposit-setting', { requiresCode: true, settingSeal: 'cc', version: 1 })).data).toMatchObject({ requiresCode: true });
    });
    expect(await w.commit(data.id, data.depositToken)).toMatchObject({ status: 403, code: 'KERNEL_DEPOSIT_CODE_REQUIRED' });
    expect(await w.row(data.id)).toMatchObject({ state: 'PENDING' });
  });

  it('N créations du même élément : une seule ligne, un seul jeton vivant', async () => {
    const w = await world();
    const replies = (await together(() => w.start('un'))).filter(({ status }) => status === 200);
    const rows = await w.items();
    expect(rows).toHaveLength(1);
    expect(new Set(replies.map(({ data }) => data.id))).toEqual(new Set([rows[0]!.id]));
    const parts = await Promise.all(replies.map(({ data }) => w.part(data.id, data.depositToken)));
    expect(parts.filter(({ status }) => status === 200)).toHaveLength(1);
  });

  it('les parts d’un élément, envoyées ensemble, sont toutes comptées', async () => {
    const w = await world();
    const { data } = await w.start('un', { cipherSize: (TOGETHER - 1) * (7 * 1024 * 1024 + 196) + 28, partCount: TOGETHER });
    const send = async (n: number): Promise<number> => {
      const { status } = await w.part(data.id, data.depositToken, Buffer.alloc(100 + n), n);
      return status === 503 ? send(n) : status;
    };
    expect(await together(send)).toEqual(Array(TOGETHER).fill(200));
    expect((await w.row(data.id))!.depositPartSizes).toEqual(Array.from({ length: TOGETHER }, (_, n) => 100 + n));
    expect((await w.commit(data.id, data.depositToken)).data.state).toBe('DEPOSITED');
  });

  it('un dépôt coupé : validation et reprise par le code en même temps, l’élément finit gardé et entier', async () => {
    for (let round = 0; round < 5; round += 1) {
      const w = await world();
      const { data } = await w.start('un');
      await w.part(data.id, data.depositToken, Buffer.from('dépôt'));
      const [, byCode] = await Promise.all([w.commit(data.id, data.depositToken), w.addWithCode('un', Buffer.from('code'))]);
      expect(['COMMITTED', 'DEPOSITED']).toContain(byCode.data.state);
      const rows = await w.items();
      expect(rows).toEqual([expect.objectContaining({ id: byCode.data.id, state: byCode.data.state })]);
      expect(await w.reread(rows[0]!.id)).toBe(byCode.data.state === 'COMMITTED' ? 'code' : 'dépôt');
      expect([...w.store.files.keys()]).toEqual([`kernel/${w.vaultId}/${rows[0]!.id}/0`]);
    }
  });

  it('conversion et retrait groupé ensemble : jamais un élément converti sans contenu', async () => {
    const w = await world();
    const ids = await Promise.all(Array.from({ length: 5 }, (_, n) => w.deposit(`e${n}`)));
    await w.withCode('POST', '/kernel/deposits/convert', { items: [], unreadable: ids });
    const [converted, discarded] = await Promise.all([
      w.withCode('POST', '/kernel/deposits/convert', { items: ids.map((id) => ({ id, wrappedDek: sealedKey('c') })), unreadable: [] }),
      w.withCode('POST', '/kernel/deposits/discard', { ids }),
    ]);
    expect([...converted.data.converted, ...discarded.data.discarded].sort()).toEqual([...ids].sort());
    for (const id of converted.data.converted) expect(await w.reread(id)).toBe('chiffre');
  });

  it('deux appareils changent le réglage ensemble : un seul gagne', async () => {
    const w = await world();
    const replies = await together((n) => w.withCode('PUT', '/kernel/deposit-setting', { requiresCode: n % 2 === 0, settingSeal: `cc${n}`, version: 1 }));
    const [winner, ...others] = replies.filter(({ status }) => status === 200);
    expect(others).toEqual([]);
    expect((await w.vaultRow()).depositSettingSeal).toBe(winner!.data.settingSeal);
    for (const { status, json } of replies.filter((reply) => reply !== winner)) {
      expect([409, 503]).toContain(status);
      if (status === 409) expect(json).toMatchObject(winner!.data);
    }
  });

  it('le retour arrière trouve les dépôts en cours et compte les autres', async () => {
    const w = await world();
    await w.start('en-cours');
    const run = () => rollbackKernelDeposits(w.prisma as never, { enabled: false, removeFiles: async (keys) => { for (const key of keys) await w.store.remove(key); } });
    const kept = (await w.addWithCode('code')).data.id;
    expect(await run()).toEqual({ erased: 1, remaining: 0 });
    expect((await w.items()).map(({ id }) => id)).toEqual([kept]);
    await w.deposit('garde');
    expect(await run()).toEqual({ erased: 0, remaining: 1 });
  });
});
