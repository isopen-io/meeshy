/** Ajouter au Kernel sans code (#25158) : la paire d'un dossier, puis la vie d'un dépôt. */
import { KERNEL_DEPOSIT_LIMITS } from '@meeshy/shared/types/kernel-deposit';
import { EPOCH, OTHER, SESSION, depositBody, kernelWorld, keyIdFor, pairOf, publicKeyOf, sealOf } from './kernel-deposit-world';
import { sealedKey } from './kernel-sealed-fixtures';

const MINUTE = 60_000;

describe('A — la paire de dépôt d’un dossier', () => {
  const provision = (w: Awaited<ReturnType<typeof kernelWorld>>, folder: string, pair = pairOf(folder), session: string | null = SESSION) =>
    w.call('POST', '/kernel/deposit-keys', { session, body: { folder, ...pair } });

  it('la première écriture gagne, la seconde reçoit la paire en place', async () => {
    const w = await kernelWorld({ provisioned: [] });
    const first = await provision(w, 'IMAGE');
    expect(first.data).toEqual({ folder: 'IMAGE', keyId: keyIdFor('IMAGE'), ...pairOf('IMAGE'), created: true });
    const second = await provision(w, 'IMAGE', pairOf('autre'));
    expect(second.data).toEqual({ ...first.data, created: false });
    expect((await provision(w, 'IMAGE')).data.created).toBe(true);
  });

  it('demande la session du coffre, et l’ouverture d’un dossier à code propre', async () => {
    const w = await kernelWorld({ provisioned: [] });
    expect((await provision(w, 'IMAGE', undefined, null)).code).toBe('KERNEL_SESSION_REQUIRED');
    await w.setKey('IMAGE', { mode: 'OWN_CODE' });
    expect((await provision(w, 'IMAGE')).code).toBe('KERNEL_SESSION_REQUIRED');
    await w.prisma.kernelSession.updateMany({ where: {}, data: { openedCategories: ['IMAGE'] } });
    expect((await provision(w, 'IMAGE')).data.created).toBe(true);
  });

  it('refuse une clé publique qui n’est pas une clé X25519 sérialisée', async () => {
    const w = await kernelWorld({ provisioned: [] });
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.alloc(32, 1)]).toString('base64url');
    expect((await provision(w, 'IMAGE', { ...pairOf('IMAGE'), publicKey })).code).toBe('KERNEL_INVALID_INPUT');
  });

  it('un dossier sans ligne, ou à lignes en double, n’a pas de paire', async () => {
    const w = await kernelWorld({ provisioned: [] });
    await w.prisma.kernelCategoryKey.deleteMany({ where: { category: 'KEPT' } });
    expect((await provision(w, 'KEPT'))).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_NOT_READY' });
    w.prisma.kernelCategoryKey.rows.push({ ...w.prisma.kernelCategoryKey.rows.find((row) => row.category === 'IMAGE'), id: 'double' });
    expect((await provision(w, 'IMAGE')).code).toBe('KERNEL_DEPOSIT_NOT_READY');
  });

  it('n’approvisionne rien quand le code est exigé', async () => {
    const w = await kernelWorld({ provisioned: [] });
    await w.setVault({ depositRequiresCodeAt: new Date() });
    expect(await provision(w, 'IMAGE')).toMatchObject({ status: 403, code: 'KERNEL_DEPOSIT_CODE_REQUIRED' });
  });

  it('30 écritures par heure et par compte', async () => {
    const w = await kernelWorld();
    for (let n = 0; n < KERNEL_DEPOSIT_LIMITS.keyWritesPerHour; n += 1) expect((await provision(w, 'IMAGE')).status).toBe(200);
    const refused = await provision(w, 'IMAGE');
    expect(refused).toMatchObject({ status: 429, code: 'KERNEL_DEPOSIT_BUDGET_EXCEEDED' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('C à F — un dépôt, sans session du Kernel', () => {
  it('dépose un élément entier, et la réponse ne rend aucun sceau', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un', { cipherSize: 8 * 1024 * 1024, partCount: 2 });
    expect(data).toEqual({ id: expect.stringMatching(/^[a-f0-9]{24}$/), state: 'PENDING', partCount: 2, depositToken: expect.stringMatching(/^[\w-]{43}$/), depositExpiresAt: expect.any(String) });
    expect(await w.row(data.id)).toMatchObject({ storageKey: `kernel/${w.vaultId}/${data.id}`, wrappedDek: '', depositPartSizes: [0, 0], depositKeyId: keyIdFor('IMAGE') });
    expect((await w.part(data.id, data.depositToken, Buffer.from('a'), 0)).data).toEqual({ part: 0 });
    expect(await w.commit(data.id, data.depositToken)).toMatchObject({ status: 400, code: 'KERNEL_INVALID_INPUT' });
    await w.part(data.id, data.depositToken, Buffer.from('b'), 1);
    expect((await w.commit(data.id, data.depositToken)).data).toEqual({ id: data.id, state: 'DEPOSITED' });
    expect(await w.row(data.id)).toMatchObject({ state: 'DEPOSITED', depositTokenHash: null, committedAt: w.now() });
    expect(w.states).toEqual([]);
  });

  it('le jeton ne sort jamais en clair de la base', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    expect(JSON.stringify(await w.items())).not.toContain(data.depositToken);
  });

  it('les mêmes identifiants ne lisent, ne listent ni ne retirent rien', async () => {
    const w = await kernelWorld();
    const id = await w.deposit('un');
    const { data } = await w.start('deux');
    const token = data.depositToken;
    for (const [method, url] of [
      ['GET', '/kernel/items?category=IMAGE'], ['GET', `/kernel/items/${id}`], ['GET', `/kernel/items/${id}/parts/0`],
      ['GET', `/kernel/items/${data.id}/parts/0`], ['DELETE', `/kernel/items/${id}`], ['GET', '/kernel/deposits/unconverted'],
    ] as const) {
      expect((await w.call(method, url, { token, deposits: true })).code).toBe('KERNEL_SESSION_REQUIRED');
      expect((await w.call(method, url, { session: token, deposits: true })).code).toBe('KERNEL_SESSION_REQUIRED');
    }
  });

  it('le jeton n’ouvre que SON élément, et sous son compte seulement', async () => {
    const w = await kernelWorld();
    await w.prisma.kernelVault.create({ data: { userId: OTHER, state: 'ACTIVE', epoch: EPOCH, opaqueRecord: 'r' } });
    const one = (await w.start('un')).data;
    const two = (await w.start('deux')).data;
    const refused = { status: 403, code: 'KERNEL_DEPOSIT_TOKEN_INVALID' };
    expect(await w.part(two.id, one.depositToken)).toMatchObject(refused);
    expect(await w.commit(two.id, one.depositToken)).toMatchObject(refused);
    expect(await w.abandon(two.id, one.depositToken)).toMatchObject(refused);
    expect(await w.part(one.id, one.depositToken, undefined, 0, OTHER)).toMatchObject(refused);
    expect(await w.commit(one.id, one.depositToken, OTHER)).toMatchObject(refused);
    expect(await w.abandon(one.id, one.depositToken, OTHER)).toMatchObject(refused);
    expect(await w.call('PUT', `/kernel/deposits/${one.id}/parts/0`, { body: Buffer.from('x') })).toMatchObject(refused);
    expect(w.store.files.size).toBe(0);
    expect(await w.items()).toHaveLength(2);
  });

  it('un jeton vaut 15 minutes, repoussées à chaque part', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    w.advance(14 * MINUTE);
    expect((await w.part(data.id, data.depositToken)).status).toBe(200);
    w.advance(14 * MINUTE);
    expect((await w.part(data.id, data.depositToken)).status).toBe(200);
    w.advance(15 * MINUTE);
    expect((await w.commit(data.id, data.depositToken)).code).toBe('KERNEL_DEPOSIT_TOKEN_INVALID');
  });

  it('abandonner retire la ligne et ses parts ; un élément gardé ne s’abandonne plus', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    expect((await w.abandon(data.id, data.depositToken)).data).toEqual({ deleted: true });
    expect(await w.items()).toEqual([]);
    expect(w.store.files.size).toBe(0);
    const kept = (await w.start('deux')).data;
    await w.part(kept.id, kept.depositToken);
    await w.commit(kept.id, kept.depositToken);
    expect((await w.abandon(kept.id, kept.depositToken)).code).toBe('KERNEL_DEPOSIT_TOKEN_INVALID');
    expect(await w.row(kept.id)).toMatchObject({ state: 'DEPOSITED' });
  });

  it('un abandon sous un jeton renouvelé entre-temps n’efface rien', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    const read = w.prisma.kernelItem.findFirst;
    w.prisma.kernelItem.findFirst = async (args: any) => {
      const found = await read(args);
      w.prisma.kernelItem.rows[0].depositTokenHash = 'renouvelé';
      return found;
    };
    expect((await w.abandon(data.id, data.depositToken)).code).toBe('KERNEL_DEPOSIT_TOKEN_INVALID');
    expect(await w.items()).toHaveLength(1);
    expect(w.store.files.size).toBe(1);
  });

  it('on n’envoie pas plus d’octets que le palier déclaré, toutes parts comprises', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('petit');
    expect((await w.part(data.id, data.depositToken, Buffer.alloc(64 * 1024 + 1)))).toMatchObject({ status: 400, code: 'KERNEL_INVALID_INPUT' });
    expect((await w.part(data.id, data.depositToken, Buffer.alloc(64 * 1024))).status).toBe(200);
    expect((await w.part(data.id, data.depositToken, Buffer.alloc(64 * 1024))).status).toBe(200);
    const two = (await w.start('deux', { cipherSize: 7 * 1024 * 1024 + 7 * 28 + 1, partCount: 2 })).data;
    expect((await w.part(two.id, two.depositToken, Buffer.alloc(8 * 1024 * 1024), 0)).status).toBe(200);
    expect((await w.part(two.id, two.depositToken, Buffer.alloc(1), 1)).code).toBe('KERNEL_INVALID_INPUT');
    expect((await w.part(two.id, two.depositToken, Buffer.alloc(1), 2)).code).toBe('KERNEL_INVALID_INPUT');
  });
});

describe('C — chaque situation de la table', () => {
  it('sans coffre, détruit, en pause : 404, 410, 423', async () => {
    const w = await kernelWorld();
    expect(await w.call('POST', '/kernel/deposits', { user: OTHER, body: depositBody('un') })).toMatchObject({ status: 404, code: 'KERNEL_NO_VAULT' });
    await w.prisma.kernelAttemptLedger.create({ data: { vaultId: w.vaultId, lockedUntil: new Date(w.now().getTime() + MINUTE) } });
    expect(await w.start('un')).toMatchObject({ status: 423, code: 'KERNEL_LOCKED' });
    await w.setVault({ state: 'DESTROYED' });
    expect(await w.start('un')).toMatchObject({ status: 410, code: 'KERNEL_VAULT_DESTROYED' });
  });

  it('une autre époque ou une autre paire : 409 KEY_MISMATCH, et rien n’entre', async () => {
    const w = await kernelWorld();
    const mismatch = { status: 409, code: 'KERNEL_DEPOSIT_KEY_MISMATCH' };
    expect(await w.start('un', { epoch: EPOCH - 1 })).toMatchObject(mismatch);
    expect(await w.start('un', { keyId: keyIdFor('VIDEO') })).toMatchObject(mismatch);
    expect(await w.items()).toEqual([]);
  });

  it('un dossier sans paire : 409 NOT_READY', async () => {
    const w = await kernelWorld({ provisioned: ['VIDEO'] });
    expect(await w.start('un')).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_NOT_READY' });
    await w.prisma.kernelCategoryKey.deleteMany({ where: { category: 'KEPT' } });
    expect(await w.start('deux', { folder: 'KEPT' })).toMatchObject({ code: 'KERNEL_DEPOSIT_NOT_READY' });
  });

  it('un corps mal formé : 400', async () => {
    const w = await kernelWorld();
    for (const change of [{ depositSeal: sealedKey('trop court') }, { clientItemId: 'a|b' }, { partCount: 2 }, { cipherSize: 27 }, { encryptedManifest: '***' }, { folder: 'AUTRE' }]) {
      expect(await w.start('un', change)).toMatchObject({ status: 400, code: 'KERNEL_INVALID_INPUT' });
    }
  });

  it('même sceau : même élément, jeton neuf, l’ancien meurt, les parts restent, le stockage se répare', async () => {
    const w = await kernelWorld();
    const one = (await w.start('un')).data;
    await w.part(one.id, one.depositToken);
    w.prisma.kernelItem.rows[0].storageKey = '';
    const two = (await w.start('un')).data;
    expect(two).toMatchObject({ id: one.id, state: 'PENDING', partCount: 1 });
    expect(two.depositToken).not.toBe(one.depositToken);
    expect(await w.row(one.id)).toMatchObject({ storageKey: `kernel/${w.vaultId}/${one.id}` });
    expect((await w.commit(one.id, one.depositToken)).code).toBe('KERNEL_DEPOSIT_TOKEN_INVALID');
    expect((await w.commit(one.id, two.depositToken)).data.state).toBe('DEPOSITED');
  });

  it('autre sceau, jeton vivant : 409 ; jeton expiré : une ligne neuve, sans une part de l’ancienne', async () => {
    const w = await kernelWorld();
    const one = (await w.start('un')).data;
    await w.part(one.id, one.depositToken);
    expect(await w.start('un', { depositSeal: sealOf('autre') })).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_IN_PROGRESS' });
    w.advance(15 * MINUTE);
    const two = (await w.start('un', { depositSeal: sealOf('autre') })).data;
    expect(two.id).not.toBe(one.id);
    expect(await w.items()).toEqual([expect.objectContaining({ id: two.id, depositSeal: sealOf('autre'), storageKey: `kernel/${w.vaultId}/${two.id}` })]);
    expect(w.store.files.size).toBe(0);
    expect((await w.part(one.id, one.depositToken)).code).toBe('KERNEL_DEPOSIT_TOKEN_INVALID');
  });

  it('un dépôt renouvelé pendant son remplacement n’est pas remplacé', async () => {
    const w = await kernelWorld();
    const one = (await w.start('un')).data;
    w.advance(15 * MINUTE);
    const read = w.prisma.kernelItem.findFirst;
    let raced = false;
    w.prisma.kernelItem.findFirst = async (args: any) => {
      const found = await read(args);
      if (!raced) { raced = true; Object.assign(w.prisma.kernelItem.rows[0], { depositTokenHash: 'repris', depositExpiresAt: new Date(w.now().getTime() + MINUTE) }); }
      return found;
    };
    expect((await w.start('un', { depositSeal: sealOf('autre') })).code).toBe('KERNEL_DEPOSIT_IN_PROGRESS');
    expect((await w.items()).map(({ id }) => id)).toEqual([one.id]);
  });

  it('déjà gardé, par le dépôt ou par le code : 200 sans jeton', async () => {
    const w = await kernelWorld();
    const deposited = await w.deposit('un');
    expect((await w.start('un')).data).toEqual({ id: deposited, state: 'DEPOSITED', partCount: 1 });
    const committed = (await w.addWithCode('deux')).data;
    expect((await w.start('deux')).data).toEqual({ id: committed.id, state: 'COMMITTED', partCount: 1 });
  });

  it('un ajout avec code en cours : 409, la ligne n’est pas touchée, et le code la finit', async () => {
    const w = await kernelWorld();
    const { data } = await w.withCode('POST', '/kernel/items', { ...depositBody('un'), category: 'IMAGE', wrappedDek: sealedKey('dek-un') });
    const before = await w.row(data.id);
    expect(await w.start('un')).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_IN_PROGRESS' });
    expect(await w.row(data.id)).toEqual(before);
    expect((await w.addWithCode('un', Buffer.from('repris'))).data).toEqual({ id: data.id, state: 'COMMITTED' });
    expect(await w.reread(data.id)).toBe('repris');
  });

  it('un autre dossier : 400', async () => {
    const w = await kernelWorld();
    await w.start('un');
    expect(await w.start('un', { folder: 'VIDEO' })).toMatchObject({ status: 400, code: 'KERNEL_INVALID_INPUT' });
  });

  it('deux créations simultanées : une seule ligne', async () => {
    const w = await kernelWorld();
    const replies = await Promise.all([w.start('un'), w.start('un')]);
    expect(await w.items()).toHaveLength(1);
    expect(new Set(replies.map(({ data }) => data.id)).size).toBe(1);
  });

  it('une paire inconnue du serveur n’entre ni ne se valide', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    await w.setKey('IMAGE', { depositPublicKey: publicKeyOf('autre'), depositKeyId: 'x'.repeat(43) });
    expect((await w.commit(data.id, data.depositToken)).code).toBe('KERNEL_DEPOSIT_KEY_MISMATCH');
    expect(await w.row(data.id)).toMatchObject({ state: 'PENDING' });
  });
});
