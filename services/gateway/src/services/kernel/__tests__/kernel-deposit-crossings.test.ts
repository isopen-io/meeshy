/** Dépôt et code sur le même élément (#25158) : le code gagne toujours, jamais l'inverse, et rien de gardé ne se perd. */
import { EPOCH, SESSION, kernelWorld, sealOf } from './kernel-deposit-world';
import { awaitingHash } from '../kernel-room';
import { KERNEL_DEPOSIT_SWEEP_GRACE_MS, sweepKernel } from '../kernel-sweep';
import { sealedKey } from './kernel-sealed-fixtures';

const MINUTE = 60_000;
type World = Awaited<ReturnType<typeof kernelWorld>>;

describe('le parcours du code rencontre un dépôt', () => {
  it('dépôt coupé : la ligne est remplacée, l’élément finit gardé et se relit', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken, Buffer.from('ancienne clé'));
    const done = (await w.addWithCode('un', Buffer.from('contenu du code'))).data;
    expect(done).toEqual({ id: expect.any(String), state: 'COMMITTED' });
    expect(done.id).not.toBe(data.id);
    const [row, ...others] = await w.items();
    expect(others).toEqual([]);
    expect(row).toMatchObject({ id: done.id, wrappedDek: sealedKey('dek-un'), storageKey: `kernel/${w.vaultId}/${done.id}` });
    expect(row.depositKeyId ?? null).toBeNull();
    expect([...w.store.files.keys()]).toEqual([`kernel/${w.vaultId}/${done.id}/0`]);
    expect(await w.reread(done.id)).toBe('contenu du code');
    expect((await w.part(data.id, data.depositToken)).code).toBe('KERNEL_DEPOSIT_TOKEN_INVALID');
  });

  it('un remplacement devancé par la validation rend « déjà gardé »', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    const erase = w.prisma.kernelItem.deleteMany;
    w.prisma.kernelItem.deleteMany = async (args: any) => {
      Object.assign(w.prisma.kernelItem.rows[0], { state: 'DEPOSITED' });
      return erase(args);
    };
    expect((await w.withCode('POST', '/kernel/items', { clientItemId: 'un', category: 'IMAGE', encryptedManifest: 'AAAA', wrappedDek: sealedKey('d'), cipherSize: 28, partCount: 1 })).data)
      .toEqual({ id: data.id, state: 'DEPOSITED', partCount: 1, wrappedDek: '' });
    expect(w.store.files.size).toBe(1);
  });

  it('déjà déposé : aucune écriture, et chaque client le lit dans ses mots', async () => {
    const w = await kernelWorld();
    const id = await w.deposit('un');
    const before = await w.row(id);
    const body = { clientItemId: 'un', category: 'IMAGE', encryptedManifest: 'AAAA', wrappedDek: sealedKey('d'), cipherSize: 28, partCount: 1 };
    expect((await w.withCode('POST', '/kernel/items', body, true)).data).toEqual({ id, state: 'DEPOSITED', partCount: 1, wrappedDek: '' });
    expect((await w.withCode('POST', '/kernel/items', body, false)).data).toEqual({ id, state: 'COMMITTED', partCount: 1, wrappedDek: '' });
    expect((await w.withCode('POST', '/kernel/items', { ...body, category: 'VIDEO' })).code).toBe('KERNEL_INVALID_INPUT');
    expect(await w.row(id)).toEqual(before);
  });

  it('une session n’écrit ni ne valide jamais une ligne née d’un dépôt', async () => {
    const w = await kernelWorld();
    const pending = (await w.start('en-cours')).data;
    await w.part(pending.id, pending.depositToken);
    const kept = await w.deposit('garde');
    for (const id of [pending.id, kept]) {
      const before = await w.row(id);
      expect(await w.withCode('PUT', `/kernel/items/${id}/parts/0`, Buffer.from('intrus'))).toMatchObject({ status: 400, code: 'KERNEL_INVALID_INPUT' });
      expect(await w.withCode('POST', `/kernel/items/${id}/commit`)).toMatchObject({ status: 400, code: 'KERNEL_INVALID_INPUT' });
      expect(await w.row(id)).toEqual(before);
    }
    expect([...w.store.files.values()].map(String)).toEqual(['chiffre', 'chiffre']);
  });

  it('un élément sans clé scellée ne se valide pas, même sous session', async () => {
    const w = await kernelWorld();
    const { data } = await w.withCode('POST', '/kernel/items', { clientItemId: 'un', category: 'IMAGE', encryptedManifest: 'AAAA', wrappedDek: sealedKey('d'), cipherSize: 28, partCount: 1 });
    await w.withCode('PUT', `/kernel/items/${data.id}/parts/0`, Buffer.from('x'));
    w.prisma.kernelItem.rows[0].wrappedDek = '';
    expect((await w.withCode('POST', `/kernel/items/${data.id}/commit`)).code).toBe('KERNEL_INVALID_INPUT');
  });

  it('un élément gardé avec le code se revalide sans changer', async () => {
    const w = await kernelWorld();
    const { data } = await w.addWithCode('un');
    expect((await w.withCode('POST', `/kernel/items/${data.id}/commit`)).data).toEqual({ id: data.id, state: 'COMMITTED' });
  });

  it('retirer un élément déposé demande la session, et le retire', async () => {
    const w = await kernelWorld();
    const id = await w.deposit('un');
    expect((await w.call('DELETE', `/kernel/items/${id}`)).code).toBe('KERNEL_SESSION_REQUIRED');
    expect((await w.withCode('DELETE', `/kernel/items/${id}`)).data).toEqual({ deleted: true });
    expect(w.store.files.size).toBe(0);
  });
});

describe('une part qui finit en retard', () => {
  const late = async (w: World, id: string, token: string) => {
    const { release, started } = w.store.holdNextWrite();
    const slow = w.part(id, token, Buffer.from('tranche'));
    await started;
    return async () => { release(); return slow; };
  };

  it('après son rejeu et la validation : 200, et l’élément se relit en entier', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    const finish = await late(w, data.id, data.depositToken);
    await w.part(data.id, data.depositToken, Buffer.from('tranche'));
    expect((await w.commit(data.id, data.depositToken)).data.state).toBe('DEPOSITED');
    expect(await finish()).toMatchObject({ status: 200, data: { part: 0 } });
    expect(await w.reread(data.id)).toBe('tranche');
  });

  it('sous un jeton renouvelé : toutes les parts sont là', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    const finish = await late(w, data.id, data.depositToken);
    const renewed = (await w.start('un')).data;
    expect((await finish()).status).toBe(200);
    expect((await w.commit(data.id, renewed.depositToken)).data.state).toBe('DEPOSITED');
    expect(await w.reread(data.id)).toBe('tranche');
  });

  it.each<[string, (w: World, item: { id: string; depositToken: string }) => Promise<unknown>]>([
    ['abandonné', (w, item) => w.abandon(item.id, item.depositToken)],
    ['remplacé par le code', (w) => w.withCode('POST', '/kernel/items', { clientItemId: 'un', category: 'IMAGE', encryptedManifest: 'AAAA', wrappedDek: sealedKey('d'), cipherSize: 28, partCount: 1 })],
    ['remplacé par un dépôt', async (w) => { w.advance(15 * MINUTE); await w.start('un', { depositSeal: sealOf('autre') }); }],
    ['balayé', (w) => sweepKernel(w.prisma as never, {
      now: new Date(w.now().getTime() + 15 * MINUTE + KERNEL_DEPOSIT_SWEEP_GRACE_MS + 1),
      removeFiles: async (keys) => { for (const key of keys) await w.store.remove(key); },
    })],
  ])('élément %s entre-temps : 403, aucun fichier ne reste', async (_what, change) => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    const finish = await late(w, data.id, data.depositToken);
    await change(w, data);
    expect(await finish()).toMatchObject({ status: 403, code: 'KERNEL_DEPOSIT_TOKEN_INVALID' });
    expect([...w.store.files.keys()]).toEqual([]);
  });

  it('le fichier de la part refusée ne s’efface pas : le refus d’origine est rendu quand même (#26665)', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    const finish = await late(w, data.id, data.depositToken);
    await w.abandon(data.id, data.depositToken);
    w.store.remove = async () => { throw new Error('connection refused'); };
    expect(await finish()).toMatchObject({ status: 403, code: 'KERNEL_DEPOSIT_TOKEN_INVALID' });
  });
});

describe('aucun refus n’est sans sortie', () => {
  it('trois coupures, puis l’élément est gardé et relu', async () => {
    const w = await kernelWorld();
    for (let cut = 0; cut < 3; cut += 1) {
      const { data } = await w.start('un');
      expect((await w.part(data.id, data.depositToken, Buffer.from('enfin'))).status).toBe(200);
    }
    const id = await w.deposit('un', Buffer.from('enfin'));
    expect(await w.reread(id)).toBe('enfin');
  });

  /** Ce qui fait refuser un dépôt commencé, et ce que l'on défait pour lire ensuite. */
  const REFUSALS: ReadonlyArray<[string, (w: World) => Promise<unknown>, string]> = [
    ['réglage activé', (w) => w.setVault({ depositRequiresCodeAt: new Date() }), 'KERNEL_DEPOSIT_CODE_REQUIRED'],
    ['paire changée', (w) => w.setKey('IMAGE', { depositKeyId: 'x'.repeat(43) }), 'KERNEL_DEPOSIT_KEY_MISMATCH'],
    ['paire disparue', (w) => w.setKey('IMAGE', { depositPublicKey: null, depositKeyId: null, depositSealedPrivateKey: null }), 'KERNEL_DEPOSIT_NOT_READY'],
    ['pause', (w) => w.prisma.kernelAttemptLedger.create({ data: { vaultId: w.vaultId, lockedUntil: new Date(w.now().getTime() + MINUTE) } }), 'KERNEL_LOCKED'],
  ];
  it.each(REFUSALS)('%s : la route C refuse, le code garde l’élément', async (_why, refuse, code) => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken, Buffer.from('mauvaise clé'));
    await refuse(w);
    expect((await w.start('un')).code).toBe(code);
    // La pause ferme aussi les sessions : on ajoute avec le code quand elle est finie.
    w.advance(MINUTE);
    const done = (await w.addWithCode('un', Buffer.from('bonne clé'))).data;
    expect(done.state).toBe('COMMITTED');
    expect(await w.reread(done.id)).toBe('bonne clé');
  });

  it('fonction coupée, budget atteint, jeton vivant d’un autre appareil : pareil', async () => {
    let open = true;
    const w = await kernelWorld({ depositsEnabled: () => open });
    await w.start('un');
    expect((await w.start('un', { depositSeal: sealOf('autre') })).code).toBe('KERNEL_DEPOSIT_IN_PROGRESS');
    open = false;
    expect(await w.start('un')).toMatchObject({ status: 503, code: 'KERNEL_UNAVAILABLE' });
    const done = (await w.addWithCode('un')).data;
    expect(await w.reread(done.id)).toBe('par le code');
  });
});

describe('le réglage et l’époque se relisent à chaque appel', () => {
  it('réglage activé pendant un envoi : 403 à la part et à la validation', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    await w.setVault({ depositRequiresCodeAt: new Date() });
    const refused = { status: 403, code: 'KERNEL_DEPOSIT_CODE_REQUIRED' };
    expect(await w.start('deux')).toMatchObject(refused);
    expect(await w.part(data.id, data.depositToken)).toMatchObject(refused);
    expect(await w.commit(data.id, data.depositToken)).toMatchObject(refused);
    expect((await w.abandon(data.id, data.depositToken)).status).toBe(200);
  });

  /** Ce qui change entre la lecture du coffre et l'écriture de la ligne. */
  const beforeRowIsWritten = (w: World, change: () => unknown) => {
    const { create } = w.prisma.kernelItem;
    w.prisma.kernelItem.create = async (args: unknown) => {
      w.prisma.kernelItem.create = create;
      await change();
      return create(args);
    };
  };

  const CLOSED: Array<[string, Record<string, unknown>, { status: number; code: string }]> = [
    ['réglage activé', { depositRequiresCodeAt: new Date() }, { status: 403, code: 'KERNEL_DEPOSIT_CODE_REQUIRED' }],
    ['effacement commencé', { state: 'DESTROYING' }, { status: 410, code: 'KERNEL_VAULT_DESTROYED' }],
    ['coffre recréé', { epoch: EPOCH + 1 }, { status: 409, code: 'KERNEL_DEPOSIT_KEY_MISMATCH' }],
  ];

  it.each(CLOSED)('%s pendant le contrôle des parts : la validation est refusée', async (_what, change, refused) => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    w.store.duringNextHead(() => w.setVault(change));
    expect(await w.commit(data.id, data.depositToken)).toMatchObject(refused);
    expect(await w.row(data.id)).toMatchObject({ state: 'PENDING' });
  });

  it.each(CLOSED)('%s pendant une création : aucun dépôt ne naît', async (_what, change, refused) => {
    const w = await kernelWorld();
    beforeRowIsWritten(w, () => w.setVault(change));
    expect(await w.start('un')).toMatchObject(refused);
    expect(await w.items()).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['effacement commencé', { state: 'DESTROYING' }],
    ['coffre recréé', { epoch: EPOCH + 1 }],
  ])('%s pendant un ajout avec code : aucun élément ne naît', async (_what, change) => {
    const w = await kernelWorld();
    beforeRowIsWritten(w, () => w.setVault(change));
    expect(await w.addWithCode('un')).toMatchObject({ status: 410, code: 'KERNEL_VAULT_DESTROYED' });
    expect(await w.items()).toEqual([]);
  });

  it('un dépôt de trop se retire même si son jeton a été renouvelé entre-temps', async () => {
    const w = await kernelWorld();
    const { create } = w.prisma.kernelItem;
    w.prisma.kernelItem.create = async (args: unknown) => {
      const row = await create(args);
      w.prisma.kernelItem.rows.find(({ id }) => id === row.id)!.depositTokenHash = awaitingHash('renouvelé');
      await w.setVault({ state: 'DESTROYING' });
      return row;
    };
    expect((await w.start('un')).status).toBe(410);
    expect(await w.items()).toEqual([]);
  });

  it('coffre détruit puis recréé pendant un envoi : la validation est refusée', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    await w.setVault({ state: 'DESTROYING' });
    expect(await w.commit(data.id, data.depositToken)).toMatchObject({ status: 410, code: 'KERNEL_VAULT_DESTROYED' });
    await w.setVault({ state: 'ACTIVE', epoch: EPOCH + 1 });
    expect(await w.commit(data.id, data.depositToken)).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_KEY_MISMATCH' });
    expect(await w.row(data.id)).toMatchObject({ state: 'PENDING' });
  });

  it('la session du coffre ne sert pas de jeton de dépôt', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    expect((await w.part(data.id, SESSION)).code).toBe('KERNEL_DEPOSIT_TOKEN_INVALID');
  });
});
