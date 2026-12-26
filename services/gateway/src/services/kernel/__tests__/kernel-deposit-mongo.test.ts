/**
 * Les dépôts du Kernel sur un MongoDB RÉEL (#25158, § 12 « Une seule clé ») : le
 * vrai client Prisma, les vrais index, de vrais conflits d'écriture. Un double
 * exécute les écritures l'une après l'autre : il ne prouve rien ici.
 *
 * @jest-environment node
 */
import { KERNEL_DEPOSIT_LIMITS } from '@meeshy/shared/types/kernel-deposit';
import { KERNEL_FOLDERS, type KernelFolder } from '@meeshy/shared/types/kernel-kept';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { KERNEL_CONTACT_SUGGESTION_INDEXES } from '../../../migrations/named/kernel-contact-alias-friend-suggestion-indexes';
import type { KernelOpaqueServer } from '../KernelOpaqueServer';
import { kernelDepositGate } from '../kernel-deposit-gate';
import { rollbackKernelDeposits } from '../kernel-deposit-rollback';
import { KERNEL_VAULT_QUOTA } from '../kernel-quota';
import { awaitingHash, isAwaitingRoom } from '../kernel-room';
import { KERNEL_PENDING_ITEM_TTL_MS, sweepKernel } from '../kernel-sweep';
import { EPOCH, SESSION, itemBody, kernelWorld, keyIdFor, keyIdOf, pairOf, sealOf } from './kernel-deposit-world';
import { sealedKey } from './kernel-sealed-fixtures';

jest.setTimeout(120_000);

const TOGETHER = 8;
const together = <T>(run: (n: number) => Promise<T>, times = TOGETHER) => Promise.all(Array.from({ length: times }, (_, n) => run(n)));
/** Un élément d'un Gio, tel que les appareils le déclarent. */
const GIB = 1024 ** 3;
const HEAVY = { cipherSize: GIB, partCount: Math.ceil(GIB / (7 * 1024 * 1024 + 196)) };
/** Ce qui se passe autour de l'écriture d'une ligne d'élément : `line` écrit, ou retient, ou laisse le monde changer juste après. */
type Writing = { line: <T>(write: () => Promise<T>) => Promise<T> };
const writeAsUsual: Writing['line'] = (write) => write();
/** Une fois la prochaine ligne écrite, et avant que sa place soit décidée. */
const onceWritten = (writing: Writing, meanwhile: () => Promise<unknown>) => {
  writing.line = async (write) => {
    writing.line = writeAsUsual;
    const row = await write();
    await meanwhile();
    return row;
  };
};
/** L'échange OPAQUE a ses propres témoins : ici, le code est toujours juste. */
const RIGHT_CODE = { startLogin: async () => ({ loginResponse: 'r', serverLoginState: 'etat' }), finishLogin: async () => true } as unknown as KernelOpaqueServer;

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
  const world = async ({ uniqueKeys = true, writing, ...options }: { provisioned?: readonly KernelFolder[]; uniqueKeys?: boolean; opaque?: KernelOpaqueServer; depositsEnabled?: undefined; writing?: Writing } = {}) => {
    const client = realPrisma(mongo.url(`kernel_${(databases += 1)}`));
    const prisma = writing ? client.$extends({ query: { kernelItem: { create: ({ args, query }) => writing.line(() => query(args)) } } }) as unknown as typeof client : client;
    clients.push(prisma);
    for (const { collection, key, unique } of KERNEL_CONTACT_SUGGESTION_INDEXES) {
      if (!collection.startsWith('Kernel') || (collection === 'KernelCategoryKey' && !uniqueKeys)) continue;
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: [{ key, name: Object.keys(key).join('_'), unique }] });
    }
    return kernelWorld({ prisma, ...options });
  };
  type World = Awaited<ReturnType<typeof world>>;
  const provision = (w: World, label: string, folder: KernelFolder = 'IMAGE') => w.call('POST', '/kernel/deposit-keys', { session: SESSION, body: { folder, ...pairOf(label) } });
  /** Ce qu'un refus rejouable permet : recommencer. */
  const insist = async (run: () => ReturnType<typeof provision>, tries = 20): Promise<Awaited<ReturnType<typeof provision>>> => {
    const reply = await run();
    return reply.status === 503 && tries > 1 ? insist(run, tries - 1) : reply;
  };

  it('interrupteur ouvert : les dépôts attendent leurs index uniques, que rien ne pose à leur place', async () => {
    const before = process.env.KERNEL_DEPOSIT_ENABLED;
    process.env.KERNEL_DEPOSIT_ENABLED = 'true';
    try {
      const w = await world({ uniqueKeys: false, depositsEnabled: undefined });
      const available = async () => (await w.call('GET', '/kernel')).data.deposit.available;
      const indexes = async () => JSON.stringify(await w.prisma.$runCommandRaw({ listIndexes: 'KernelCategoryKey' }));
      const found = await indexes();
      await kernelDepositGate(w.prisma).check();
      expect(await available()).toBe(false);
      expect(await w.start('un')).toMatchObject({ status: 503, code: 'KERNEL_UNAVAILABLE' });
      expect(await indexes()).toBe(found);
      await w.prisma.$runCommandRaw({ createIndexes: 'KernelCategoryKey', indexes: [{ key: { vaultId: 1, category: 1 }, name: 'posé', unique: true }] });
      await kernelDepositGate(w.prisma).check();
      expect(await available()).toBe(true);
      expect((await w.start('un')).status).toBe(200);
    } finally {
      if (before === undefined) delete process.env.KERNEL_DEPOSIT_ENABLED;
      else process.env.KERNEL_DEPOSIT_ENABLED = before;
    }
  });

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

  /** Des lignes déjà admises ; `first` décide si leurs identifiants passent avant ou après ceux que tire l'horloge d'ici. */
  const settled = (w: World, count: number, { first = '0', ...change }: Record<string, unknown> = {}) => w.prisma.kernelItem.createMany({
    data: Array.from({ length: count }, (_, n) => ({
      id: `${first}${n.toString(16).padStart(23, '0')}`, vaultId: w.vaultId, clientItemId: `x${n}`, category: 'VIDEO', storageKey: `x${n}`, encryptedManifest: 'AAAA',
      wrappedDek: sealedKey('d'), cipherSize: 65_536, partCount: 1, epoch: EPOCH, state: 'COMMITTED', ...change,
    })),
  });
  const PENDING_DEPOSIT = { state: 'PENDING', wrappedDek: '', depositKeyId: 'k', depositTokenHash: 'h', depositExpiresAt: new Date('2030-01-01T00:00:00Z') };
  const accepted = <R extends { status: number }>(replies: readonly R[]) => replies.filter(({ status }) => status === 200);

  it('30 déclarations d’un Gio ensemble, sans un octet : la boîte en garde 4, et le code ajoute encore', async () => {
    const w = await world();
    const replies = await together((n) => w.start(`e${n}`, HEAVY), 30);
    expect(accepted(replies)).toHaveLength(KERNEL_DEPOSIT_LIMITS.inboxBytes / GIB);
    expect((await w.items()).map(({ id }) => id).sort()).toEqual(accepted(replies).map(({ data }) => data.id).sort());
    // Trente dépassent aussi les vingt dépôts en cours : l'un ou l'autre plafond se dit.
    const refusals = [{ status: 409, code: 'KERNEL_DEPOSIT_INBOX_FULL' }, { status: 429, code: 'KERNEL_DEPOSIT_BUDGET_EXCEEDED' }];
    for (const { status, code } of replies.filter((reply) => reply.status !== 200)) expect(refusals).toContainEqual({ status, code });
    expect((await w.addWithCode('par-le-code')).data.state).toBe('COMMITTED');
  });

  it.each([60, 250])('%s petites déclarations ensemble : 20 en cours, les autres refusées, aucune ligne en attente', async (times) => {
    const w = await world();
    const replies = await together((n) => w.start(`e${n}`), times);
    expect(accepted(replies)).toHaveLength(KERNEL_DEPOSIT_LIMITS.pendingPerVault);
    const rows = await w.items();
    expect(rows).toHaveLength(KERNEL_DEPOSIT_LIMITS.pendingPerVault);
    expect(rows.filter((row) => isAwaitingRoom(row as never))).toEqual([]);
    for (const { status, code } of replies.filter((reply) => reply.status !== 200)) expect({ status, code }).toEqual({ status: 429, code: 'KERNEL_DEPOSIT_BUDGET_EXCEEDED' });
  });

  it('250 ajouts d’un Gio ensemble avec le code : le quota exactement, aucune ligne en attente', async () => {
    const w = await world();
    const replies = await together((n) => w.withCode('POST', '/kernel/items', itemBody(`e${n}`, HEAVY)), 250);
    expect(accepted(replies)).toHaveLength(KERNEL_VAULT_QUOTA.bytes / GIB);
    const rows = await w.items();
    expect(rows).toHaveLength(KERNEL_VAULT_QUOTA.bytes / GIB);
    expect(rows.filter((row) => isAwaitingRoom(row as never))).toEqual([]);
    for (const { status, code } of replies.filter((reply) => reply.status !== 200)) expect({ status, code }).toEqual({ status: 409, code: 'KERNEL_QUOTA_EXCEEDED' });
  });

  it('un lot de dépôts envoyés ensemble commence en entier', async () => {
    const w = await world();
    expect((await together((n) => w.start(`e${n}`))).map(({ status }) => status)).toEqual(Array(TOGETHER).fill(200));
  });

  it.each([['avant', '0'], ['après', 'e']])('une place, huit dépôts ensemble : un seul la prend, les identifiants en place passant %s', async (_what, first) => {
    const w = await world();
    await settled(w, KERNEL_DEPOSIT_LIMITS.pendingPerVault - 1, { first, ...PENDING_DEPOSIT });
    expect(accepted(await together((n) => w.start(`e${n}`)))).toHaveLength(1);
    expect(await w.items()).toHaveLength(KERNEL_DEPOSIT_LIMITS.pendingPerVault);
  });

  it('vingt lignes dont l’attente dure : aucune ne ferme sa place, et la vingtième place reste la dernière', async () => {
    const w = await world();
    const { pendingPerVault } = KERNEL_DEPOSIT_LIMITS;
    await settled(w, pendingPerVault, { ...PENDING_DEPOSIT, depositTokenHash: awaitingHash('sans-suite', Date.now() - 20_000) });
    const replies = await together((n) => w.start(`e${n}`), pendingPerVault + 1);
    expect(accepted(replies)).toHaveLength(pendingPerVault);
    expect((await w.items()).filter((row) => !isAwaitingRoom(row as never))).toHaveLength(pendingPerVault);
    expect((await w.addWithCode('par-le-code')).data.state).toBe('COMMITTED');
  });

  it('une place, deux dépôts expirés et deux neufs ensemble : un seul la prend', async () => {
    const w = await world();
    const lasting = { ...PENDING_DEPOSIT, depositExpiresAt: new Date('2031-01-01T00:00:00Z') };
    await Promise.all([w.start('vieux-0'), w.start('vieux-1')]);
    w.advance(KERNEL_DEPOSIT_LIMITS.tokenTtlMs);
    await settled(w, KERNEL_DEPOSIT_LIMITS.pendingPerVault - 1, { first: 'e', ...lasting });
    const replies = await Promise.all(['vieux-0', 'vieux-1', 'neuf-0', 'neuf-1'].map((name) => w.start(name)));
    expect(accepted(replies)).toHaveLength(1);
    expect((await w.items()).filter(({ depositExpiresAt }) => depositExpiresAt! > w.now())).toHaveLength(KERNEL_DEPOSIT_LIMITS.pendingPerVault);
  });

  it.each([['avant', '0'], ['après', 'e']])('un Gio sous le quota, huit ajouts d’un Gio avec le code : un seul passe, les identifiants en place passant %s', async (_what, first) => {
    const w = await world();
    await settled(w, KERNEL_VAULT_QUOTA.bytes / GIB - 1, { first, category: 'VIDEO', cipherSize: GIB });
    const replies = await together((n) => w.withCode('POST', '/kernel/items', itemBody(`e${n}`, HEAVY)));
    expect(accepted(replies)).toHaveLength(1);
    for (const { status, code } of replies.filter((reply) => reply.status !== 200)) expect({ status, code }).toEqual({ status: 409, code: 'KERNEL_QUOTA_EXCEEDED' });
    expect(await w.items()).toHaveLength(KERNEL_VAULT_QUOTA.bytes / GIB);
  });

  it('un Gio sous le quota, douze ajouts d’un Gio par quatre passerelles : un seul passe, les autres lisent « plein »', async () => {
    const w = await world();
    await settled(w, KERNEL_VAULT_QUOTA.bytes / GIB - 1, { category: 'VIDEO', cipherSize: GIB });
    const gateways = [w, ...(await together(() => w.otherGateway(), 3))];
    const replies = await together((n) => gateways[n % 4]!.withCode('POST', '/kernel/items', itemBody(`e${n}`, HEAVY)), 12);
    expect(accepted(replies)).toHaveLength(1);
    for (const { status, code } of replies.filter((reply) => reply.status !== 200)) expect({ status, code }).toEqual({ status: 409, code: 'KERNEL_QUOTA_EXCEEDED' });
    expect(await w.items()).toHaveLength(KERNEL_VAULT_QUOTA.bytes / GIB);
  });

  it('des éléments gardés qui portent encore une attente remplissent le quota, et se rendent quand on les redemande', async () => {
    const w = await world();
    const full = KERNEL_VAULT_QUOTA.bytes / GIB;
    await settled(w, full - 1, { cipherSize: GIB, depositTokenHash: awaitingHash('sans-suite', Date.now() - 60_000) });
    await w.prisma.kernelItem.create({ data: { vaultId: w.vaultId, clientItemId: 'un', category: 'IMAGE', storageKey: 'un', encryptedManifest: 'AAAA', wrappedDek: sealedKey('d'), cipherSize: GIB, partCount: 1, epoch: EPOCH, state: 'COMMITTED', depositTokenHash: awaitingHash('sans-suite') } });
    expect(await w.withCode('POST', '/kernel/items', itemBody('de-plus'))).toMatchObject({ status: 409, code: 'KERNEL_QUOTA_EXCEEDED' });
    expect(await w.withCode('POST', '/kernel/items', itemBody('un'))).toMatchObject({ status: 200, data: { state: 'COMMITTED' } });
    expect(await w.items()).toHaveLength(full);
  });

  it('des tailles mêlées : ce qui tient encore après les refus est gardé', async () => {
    const w = await world();
    await settled(w, KERNEL_VAULT_QUOTA.bytes / GIB - 1, { cipherSize: GIB });
    const half = { cipherSize: GIB / 2, partCount: Math.ceil(GIB / 2 / (7 * 1024 * 1024 + 196)) };
    const replies = await together((n) => w.withCode('POST', '/kernel/items', itemBody(`e${n}`, n % 2 ? HEAVY : half)));
    const kept = accepted(replies).length;
    expect([1, 2]).toContain(kept);
    const bytes = (await w.items()).reduce((total, { cipherSize }) => total + cipherSize, 0);
    expect(bytes).toBe(KERNEL_VAULT_QUOTA.bytes);
  });

  it('le quota se tient au palier près : la dernière place de 64 Kio se prend, et une seule fois', async () => {
    const w = await world();
    await settled(w, KERNEL_VAULT_QUOTA.bytes / GIB - 1, { cipherSize: GIB });
    const halves = Array.from({ length: 14 }, (_, n) => GIB / 2 ** (n + 1));
    await Promise.all(halves.map((cipherSize, n) => settled(w, 1, { first: (n + 1).toString(16), clientItemId: `m${n}`, cipherSize })));
    expect(accepted([await w.withCode('POST', '/kernel/items', itemBody('dernier'))])).toHaveLength(1);
    expect((await w.items()).reduce((total, { cipherSize }) => total + cipherSize, 0)).toBe(KERNEL_VAULT_QUOTA.bytes);
    expect(await w.withCode('POST', '/kernel/items', itemBody('de-trop'))).toMatchObject({ status: 409, code: 'KERNEL_QUOTA_EXCEEDED' });
  });

  it('loin du plafond, un ajout avec code ne parcourt le coffre qu’une fois (#26563)', async () => {
    const w = await world();
    const size = 400;
    await settled(w, size, { cipherSize: 65_536 });
    const { KernelItem } = await examinedBy(w.prisma as never, async () => {
      expect(accepted([await w.withCode('POST', '/kernel/items', itemBody('un'))])).toHaveLength(1);
    });
    expect(KernelItem).toBeGreaterThanOrEqual(size);
    expect(KernelItem).toBeLessThan(size * 1.5);
  });

  it('120 créations à la fois, sans relâche, n’empêchent jamais le propriétaire d’ouvrir', async () => {
    const w = await world({ opaque: RIGHT_CODE });
    let bursting = true;
    let created = 0;
    const burst = Array.from({ length: 120 }, async (_, lane) => {
      for (let n = 0; bursting; n += 1) {
        const { status, data } = await (lane % 2 ? w.start(`d${lane}-${n}`) : w.withCode('POST', '/kernel/items', itemBody(`c${lane}-${n}`)));
        if (status !== 200) continue;
        created += 1;
        if (data.depositToken) await w.abandon(data.id, data.depositToken);
      }
    });
    const openings: Array<{ start: number; finish: number }> = [];
    try {
      for (let n = 0; n < 15; n += 1) {
        const started = await w.call('POST', '/kernel/unlock/start', { body: { startLoginRequest: 'A'.repeat(128) } });
        const finished = await w.call('POST', '/kernel/unlock/finish', { body: { loginId: started.data?.loginId, finishLoginRequest: 'A'.repeat(86) } });
        openings.push({ start: started.status, finish: finished.status });
      }
    } finally {
      bursting = false;
      await Promise.all(burst);
    }
    expect(openings).toEqual(Array(15).fill({ start: 200, finish: 200 }));
    expect(created).toBeGreaterThan(openings.length);
  });

  it('« code à chaque ajout » activé pendant une validation : le dépôt n’est pas gardé', async () => {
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

  describe('remplacer un ajout en cours : l’ancien ne s’efface qu’avec l’acceptation du nouveau (#26565)', () => {
    const FULL = KERNEL_VAULT_QUOTA.bytes / GIB;
    /** Un dépôt dont la part est arrivée, un coffre dont les lignes s'écrivent sous surveillance. */
    const started = async () => {
      const writing: Writing = { line: writeAsUsual };
      const w = await world({ writing });
      const { data } = await w.start('un');
      await w.part(data.id, data.depositToken, Buffer.from('déjà envoyé'));
      return { w, writing, id: data.id as string, token: data.depositToken as string, before: await w.row(data.id) };
    };
    const names = async (w: World) => (await w.items()).filter(({ clientItemId }) => !clientItemId.startsWith('x')).map(({ id }) => id);
    const byCode = (w: World, change: Record<string, unknown> = {}) => w.withCode('POST', '/kernel/items', itemBody('un', change));

    it('par le code, refusé au moment d’accepter : le dépôt garde ses parts et son jeton, et se finit sans rien renvoyer', async () => {
      const { w, writing, id, token, before } = await started();
      onceWritten(writing, () => settled(w, FULL, { cipherSize: GIB }));
      expect(await byCode(w)).toMatchObject({ status: 409, code: 'KERNEL_QUOTA_EXCEEDED' });
      expect(await names(w)).toEqual([id]);
      expect(await w.row(id)).toEqual(before);
      expect(await w.commit(id, token)).toMatchObject({ status: 200, data: { id, state: 'DEPOSITED' } });
      expect(await w.reread(id)).toBe('déjà envoyé');
    });

    it('par un autre dépôt, refusé au moment d’accepter : l’ancien reprend au même sceau, ses parts en place', async () => {
      const { w, writing, id, before } = await started();
      w.advance(KERNEL_DEPOSIT_LIMITS.tokenTtlMs);
      onceWritten(writing, () => w.setVault({ depositRequiresCodeAt: w.now() }));
      expect(await w.start('un', { depositSeal: sealOf('autre') })).toMatchObject({ status: 403, code: 'KERNEL_DEPOSIT_CODE_REQUIRED' });
      expect(await names(w)).toEqual([id]);
      expect(await w.row(id)).toEqual(before);
      await w.setVault({ depositRequiresCodeAt: null });
      const again = await w.start('un');
      expect(again).toMatchObject({ status: 200, data: { id } });
      expect(await w.commit(id, again.data.depositToken)).toMatchObject({ status: 200, data: { id, state: 'DEPOSITED' } });
      expect(await w.reread(id)).toBe('déjà envoyé');
    });

    it('la demande s’arrête en chemin : l’ancien reste entier, et le balayage efface la ligne qui n’a jamais compté', async () => {
      const { w, writing, id, token, before } = await started();
      onceWritten(writing, () => Promise.reject(new Error('passerelle arrêtée')));
      expect((await byCode(w)).status).toBe(500);
      expect(await w.row(id)).toEqual(before);
      expect(await w.commit(id, token)).toMatchObject({ status: 200, data: { id, state: 'DEPOSITED' } });
      expect(await byCode(w)).toMatchObject({ status: 200, data: { id, state: 'DEPOSITED' } });
      expect(await names(w)).toHaveLength(2);
      await sweepKernel(w.prisma as never, { now: new Date(Date.now() + 2 * KERNEL_PENDING_ITEM_TTL_MS), removeFiles: async (keys) => { for (const key of keys) await w.store.remove(key); } });
      expect(await names(w)).toEqual([id]);
      expect([...w.store.files.entries()]).toEqual([[`kernel/${w.vaultId}/${id}/0`, Buffer.from('déjà envoyé')]]);
    });

    it('l’ancien se valide pendant que le nouveau attend : il est gardé, entier, et le nouveau s’efface', async () => {
      const { w, writing, id, token } = await started();
      onceWritten(writing, () => w.commit(id, token));
      expect(await byCode(w)).toMatchObject({ status: 200, data: { id, state: 'DEPOSITED' } });
      expect(await names(w)).toEqual([id]);
      expect(await w.reread(id)).toBe('déjà envoyé');
    });

    it('accepté : une seule ligne porte l’élément, et les parts de l’ancien partent', async () => {
      const { w, writing, id } = await started();
      let during: string[] = [];
      onceWritten(writing, async () => { during = await names(w); });
      const reply = await byCode(w);
      expect(reply).toMatchObject({ status: 200, data: { state: 'PENDING' } });
      expect(during).toContain(id);
      expect(await w.items()).toEqual([expect.objectContaining({ id: reply.data.id, clientItemId: 'un', depositTokenHash: null, depositSeal: null })]);
      expect([...w.store.files.keys()]).toEqual([]);
    });

    it('huit remplacements ensemble, par deux passerelles : un seul est accepté, les autres le rejoignent', async () => {
      const { w } = await started();
      const other = await w.otherGateway();
      const replies = await together((n) => (n % 2 ? w : other).withCode('POST', '/kernel/items', itemBody('un')));
      const rows = await w.items();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ clientItemId: 'un', state: 'PENDING', depositTokenHash: null });
      for (const { status, code, data } of replies) {
        if (status === 200) expect(data.id).toBe(rows[0]!.id);
        else expect({ status, code }).toEqual({ status: 503, code: 'KERNEL_UNAVAILABLE' });
      }
      expect(accepted(replies).length).toBeGreaterThan(0);
    });

    it('la dernière place du coffre : le nouveau prend celle de l’ancien', async () => {
      const { w, id } = await started();
      await w.prisma.kernelItem.update({ where: { id }, data: { depositExpiresAt: new Date(0) } });
      await settled(w, KERNEL_DEPOSIT_LIMITS.inboxItems - 1, { ...PENDING_DEPOSIT, state: 'DEPOSITED', depositTokenHash: null });
      expect(await w.start('un', { depositSeal: sealOf('autre') })).toMatchObject({ status: 200 });
      expect(await w.start('deux')).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_INBOX_FULL' });
    });
  });

  describe('la pause du coffre se relit au moment d’accepter (#26565)', () => {
    const paused = { status: 423, code: 'KERNEL_LOCKED' };
    const pause = (w: World) => w.prisma.kernelAttemptLedger.create({ data: { vaultId: w.vaultId, consecutiveFailures: 5, lockedUntil: new Date(w.now().getTime() + 60_000) } });

    it('posée pendant qu’un dépôt neuf attend : il est refusé, et rien ne reste', async () => {
      const writing: Writing = { line: writeAsUsual };
      const w = await world({ writing });
      onceWritten(writing, () => pause(w));
      expect(await w.start('un')).toMatchObject(paused);
      expect(await w.items()).toEqual([]);
    });

    it('posée pendant que des dépôts font la queue : aucun de ceux qui suivent n’est accepté', async () => {
      const writing: Writing = { line: writeAsUsual };
      const w = await world({ writing });
      const { data } = await w.start('repris');
      const queued: Array<ReturnType<World['start']>> = [];
      onceWritten(writing, async () => {
        queued.push(w.start('deux'), w.start('repris'));
        // Le temps qu'ils entrent dans la file, derrière celui qui attend.
        await new Promise((resolve) => setTimeout(resolve, 500));
        await pause(w);
      });
      const first = await w.start('un');
      expect([first, ...(await Promise.all(queued))]).toEqual(Array(3).fill(expect.objectContaining(paused)));
      expect((await w.items()).map(({ id }) => id)).toEqual([data.id]);
      expect((await w.part(data.id, data.depositToken)).status).toBe(200);
    });
  });

  it('une file de 300 demandes par coffre : la suivante lit « réessaie », et la file se vide ensuite (#26565)', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const writing: Writing = { line: async (write) => { await held; return write(); } };
    const w = await world({ writing });
    const LINE = 300;
    const beyond = 5;
    let refused = 0;
    let turnedAway!: () => void;
    const bounded = new Promise<void>((resolve) => { turnedAway = resolve; });
    const giveUp = setTimeout(turnedAway, 30_000);
    const all = Promise.all(Array.from({ length: LINE + beyond }, async (_, n) => {
      const reply = await w.withCode('POST', '/kernel/items', itemBody(`e${n}`));
      if (reply.status !== 200 && (refused += 1) === beyond) turnedAway();
      return reply;
    }));
    await bounded;
    clearTimeout(giveUp);
    expect(refused).toBe(beyond);
    release();
    const replies = await all;
    const turned = replies.filter(({ status }) => status !== 200);
    expect(turned.map(({ status, code, headers }) => ({ status, code, retryAfter: headers['retry-after'] }))).toEqual(Array(beyond).fill({ status: 503, code: 'KERNEL_UNAVAILABLE', retryAfter: '2' }));
    expect(await w.items()).toHaveLength(LINE);
    expect((await w.withCode('POST', '/kernel/items', itemBody('ensuite'))).status).toBe(200);
  });
});
