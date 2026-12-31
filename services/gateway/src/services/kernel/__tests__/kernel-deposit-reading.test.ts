/** Lire, convertir et retirer ce qui a été déposé (#25158), et ce qu'un ancien client en voit. */
import { EPOCH, ME, SESSION, kernelWorld, keyIdFor, sealOf } from './kernel-deposit-world';
import { sealedKey } from './kernel-sealed-fixtures';

const list = '/kernel/items?category=IMAGE';
type World = Awaited<ReturnType<typeof kernelWorld>>;
const convert = (w: World, items: Array<{ id: string; wrappedDek: string }>, unreadable: string[] = []) =>
  w.withCode('POST', '/kernel/deposits/convert', { items, unreadable });

describe('les listes', () => {
  it('servent un dépôt par son sceau, puis converti par son enveloppe', async () => {
    const w = await kernelWorld();
    const id = await w.deposit('un');
    const common = { id, clientItemId: 'un', category: 'IMAGE', cipherSize: 64 * 1024, partCount: 1, encryptedManifest: 'bWFuaWZlc3Rl', createdAt: expect.any(String), origin: 'deposit' };
    const sealed = { ...common, depositSeal: sealOf('dek-un'), depositKeyId: keyIdFor('IMAGE'), unreadable: false };
    expect((await w.withCode('GET', list)).data).toEqual([sealed]);
    expect((await w.withCode('GET', `/kernel/items/${id}`)).data).toEqual(sealed);
    await convert(w, [{ id, wrappedDek: sealedKey('converti') }]);
    expect((await w.withCode('GET', list)).data).toEqual([{ ...common, wrappedDek: sealedKey('converti') }]);
  });

  it('un ancien client ne reçoit jamais une ligne déposée, et son compte le dit', async () => {
    const w = await kernelWorld();
    const id = await w.deposit('un');
    const kept = (await w.addWithCode('deux')).data.id;
    for (const deposits of [true, false]) {
      const rows = (await w.withCode('GET', list, undefined, deposits)).data as Array<{ id: string }>;
      expect(rows.map((row) => row.id).sort()).toEqual((deposits ? [id, kept] : [kept]).sort());
      const { data } = await w.withCode('GET', '/kernel', undefined, deposits);
      expect(data.categories.find((c: { category: string }) => c.category === 'IMAGE').itemCount).toBe(rows.length);
    }
    expect((await w.withCode('GET', `/kernel/items/${id}`, undefined, false)).status).toBe(400);
    expect((await w.withCode('GET', `/kernel/items/${id}/parts/0`, undefined, false)).status).toBe(400);
    expect(await w.reread(id)).toBe('chiffre');
  });

  it('la ligne d’un ajout avec code garde EXACTEMENT sa forme, avec et sans l’en-tête', async () => {
    const w = await kernelWorld();
    await w.addWithCode('un');
    for (const deposits of [true, false]) {
      const [row] = (await w.withCode('GET', list, undefined, deposits)).data;
      expect(Object.keys(row).sort()).toEqual(['category', 'cipherSize', 'clientItemId', 'createdAt', 'encryptedManifest', 'id', 'partCount', 'wrappedDek']);
    }
  });

  it('une ligne devenue déposée entre les deux lectures ne sort pas chez un ancien client', async () => {
    const w = await kernelWorld();
    await w.addWithCode('un');
    const read = w.prisma.kernelItem.findMany;
    w.prisma.kernelItem.findMany = async (args: any) => {
      const rows = await read(args);
      if (args?.where?.id?.in) return rows.map((row: object) => ({ ...row, state: 'DEPOSITED' }));
      return rows;
    };
    expect((await w.withCode('GET', list, undefined, false)).data).toEqual([]);
  });

  it('un dépôt en cours ne se liste ni ne se lit', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    expect((await w.withCode('GET', list)).data).toEqual([]);
    expect((await w.withCode('GET', `/kernel/items/${data.id}/parts/0`)).status).toBe(400);
  });
});

describe('le statut', () => {
  it('dit ce qui est ouvert, les empreintes, et ce qui reste à convertir ; jamais une clé', async () => {
    const w = await kernelWorld({ provisioned: ['IMAGE', 'KEPT'] });
    await w.deposit('un');
    const seen = await w.deposit('deux');
    await convert(w, [], [seen]);
    const { data, json } = await w.call('GET', '/kernel');
    expect(data.deposit).toEqual({
      available: true, requiresCode: false, settingVersion: 0, unconverted: 1,
      folders: [{ folder: 'IMAGE', keyId: keyIdFor('IMAGE') }, { folder: 'KEPT', keyId: keyIdFor('KEPT') }],
    });
    expect(JSON.stringify(json)).not.toMatch(/publicKey|sealedPrivateKey|settingSeal/);
  });

  it('un dossier à lignes en double ne sert pas d’empreinte ; un coffre pas prêt n’a pas de bloc', async () => {
    const w = await kernelWorld();
    w.prisma.kernelCategoryKey.rows.push({ ...w.prisma.kernelCategoryKey.rows.find((row) => row.category === 'IMAGE'), id: 'double' });
    expect((await w.call('GET', '/kernel')).data.deposit.folders.map((f: { folder: string }) => f.folder)).toEqual(['VIDEO', 'DOCUMENT', 'AUDIO', 'KEPT', 'KEPT_MESSAGE', 'KEPT_POST', 'KEPT_COMMUNITY']);
    await w.setVault({ opaqueRecord: null });
    expect((await w.call('GET', '/kernel')).data).not.toHaveProperty('deposit');
  });
});

describe('G — convertir', () => {
  it('pose l’enveloppe une fois ; un second appareil lit « déjà »', async () => {
    const w = await kernelWorld();
    const id = await w.deposit('un');
    expect((await convert(w, [{ id, wrappedDek: sealedKey('A') }])).data).toEqual({ converted: [id], already: [] });
    expect((await convert(w, [{ id, wrappedDek: sealedKey('B') }], [id])).data).toEqual({ converted: [], already: [id] });
    const row = await w.row(id);
    expect(row).toMatchObject({ state: 'DEPOSITED', wrappedDek: sealedKey('A'), depositSeal: null, depositKeyId: null });
    expect(row!.depositUnreadableAt ?? null).toBeNull();
  });

  it('ne touche ni un ajout avec code, ni un dépôt en cours, ni un dossier fermé', async () => {
    const w = await kernelWorld();
    const kept = (await w.addWithCode('code')).data.id;
    const pending = (await w.start('en-cours')).data.id;
    const before = await Promise.all([w.row(kept), w.row(pending)]);
    expect((await convert(w, [kept, pending].map((id) => ({ id, wrappedDek: sealedKey('A') })), [kept, pending])).data).toEqual({ converted: [], already: [] });
    expect(await Promise.all([w.row(kept), w.row(pending)])).toEqual(before);
    const id = await w.deposit('un');
    await w.setKey('IMAGE', { mode: 'OWN_CODE' });
    expect((await convert(w, [{ id, wrappedDek: sealedKey('A') }])).code).toBe('KERNEL_SESSION_REQUIRED');
    expect(await w.row(id)).toMatchObject({ wrappedDek: '' });
  });
});

describe('H — ce qui reste à convertir', () => {
  const page = async (w: World, query = '') => (await w.withCode('GET', `/kernel/deposits/unconverted${query}`)).data as Array<Record<string, unknown>>;

  it('avance par identifiant jusqu’à une page vide', async () => {
    const w = await kernelWorld();
    const ids = [await w.deposit('a'), await w.deposit('b'), await w.deposit('c')].sort();
    await convert(w, [], [ids[1]]);
    expect(await page(w, '?limit=2')).toEqual([
      expect.objectContaining({ id: ids[0], unreadable: false }),
      expect.objectContaining({ id: ids[1], unreadable: true }),
    ]);
    const last = await page(w, `?limit=2&after=${ids[1]}`);
    expect(last).toHaveLength(1);
    expect(Object.keys(last[0]).sort()).toEqual(['clientItemId', 'depositKeyId', 'depositSeal', 'folder', 'id', 'unreadable']);
    expect(await page(w, `?after=${ids[2]}`)).toEqual([]);
    expect((await w.withCode('GET', '/kernel/deposits/unconverted?after=zzz')).code).toBe('KERNEL_INVALID_INPUT');
  });

  it('ne montre pas un dossier à code propre que la session n’a pas ouvert', async () => {
    const w = await kernelWorld();
    await w.deposit('image');
    await w.deposit('video', undefined, { folder: 'VIDEO' });
    await w.setKey('IMAGE', { mode: 'OWN_CODE' });
    expect((await page(w)).map(({ folder }) => folder)).toEqual(['VIDEO']);
    await w.prisma.kernelSession.updateMany({ where: {}, data: { openedCategories: ['IMAGE'] } });
    expect((await page(w)).map(({ folder }) => folder)).toEqual(['IMAGE', 'VIDEO']);
  });
});

describe('I — retirer les ajouts illisibles', () => {
  const discard = (w: World, ids: string[]) => w.withCode('POST', '/kernel/deposits/discard', { ids });

  it('ne retire que des dépôts non convertis et marqués illisibles', async () => {
    const w = await kernelWorld();
    const unreadable = await w.deposit('illisible');
    const readable = await w.deposit('lisible');
    const kept = (await w.addWithCode('code')).data.id;
    await convert(w, [], [unreadable]);
    expect((await w.call('POST', '/kernel/deposits/discard', { body: { ids: [unreadable] } })).code).toBe('KERNEL_SESSION_REQUIRED');
    expect((await discard(w, [unreadable, readable, kept])).data).toEqual({ discarded: [unreadable] });
    expect((await w.items()).map(({ id }) => id).sort()).toEqual([readable, kept].sort());
    expect([...w.store.files.keys()].some((key) => key.includes(unreadable))).toBe(false);
  });

  it('un élément converti pendant le retrait garde sa ligne et ses parts', async () => {
    const w = await kernelWorld();
    const id = await w.deposit('un');
    await convert(w, [], [id]);
    const erase = w.prisma.kernelItem.deleteMany;
    w.prisma.kernelItem.deleteMany = async (args: any) => {
      await convert(w, [{ id, wrappedDek: sealedKey('A') }]);
      return erase(args);
    };
    const transaction = w.prisma.$transaction;
    w.prisma.$transaction = (async (run: any) => run(w.prisma)) as typeof transaction;
    expect((await discard(w, [id])).data).toEqual({ discarded: [] });
    expect(await w.row(id)).toMatchObject({ wrappedDek: sealedKey('A') });
    expect(await w.reread(id)).toBe('chiffre');
  });
});

describe('l’interrupteur coupe la création, jamais la lecture', () => {
  it('fermé : A, C, D, E refusent ; le reste sert', async () => {
    let open = true;
    const w = await kernelWorld({ depositsEnabled: () => open });
    const id = await w.deposit('un');
    const unreadable = await w.deposit('deux');
    const pending = (await w.start('trois')).data;
    open = false;
    const closed = { status: 503, code: 'KERNEL_UNAVAILABLE' };
    expect(await w.withCode('POST', '/kernel/deposit-keys', { folder: 'IMAGE', publicKey: 'x', sealedPrivateKey: 'y' })).toMatchObject(closed);
    expect(await w.start('quatre')).toMatchObject(closed);
    expect(await w.part(pending.id, pending.depositToken)).toMatchObject(closed);
    expect(await w.commit(pending.id, pending.depositToken)).toMatchObject(closed);
    expect((await w.call('GET', '/kernel')).data.deposit).toMatchObject({ available: false, unconverted: 2 });
    expect((await w.withCode('GET', list)).data).toHaveLength(2);
    expect((await w.withCode('GET', '/kernel/deposits/unconverted')).data).toHaveLength(2);
    expect((await convert(w, [{ id, wrappedDek: sealedKey('A') }], [unreadable])).data.converted).toEqual([id]);
    expect((await w.withCode('POST', '/kernel/deposits/discard', { ids: [unreadable] })).data).toEqual({ discarded: [unreadable] });
    expect((await w.abandon(pending.id, pending.depositToken)).status).toBe(200);
    const setting = { requiresCode: true, settingSeal: 'c2NlYXU', version: 1 };
    expect((await w.withCode('PUT', '/kernel/deposit-setting', setting)).status).toBe(200);
  });

  it('se lit dans KERNEL_DEPOSIT_ENABLED, ouvert par défaut ; toute autre valeur que `true` le ferme', async () => {
    const w = await kernelWorld({ depositsEnabled: undefined });
    const available = async () => (await w.call('GET', '/kernel')).data.deposit.available;
    const before = process.env.KERNEL_DEPOSIT_ENABLED;
    try {
      delete process.env.KERNEL_DEPOSIT_ENABLED;
      expect(await available()).toBe(true);
      for (const [value, open] of [['true', true], ['', true], ['false', false], ['0', false], ['flase', false]] as const) {
        process.env.KERNEL_DEPOSIT_ENABLED = value;
        expect([value, await available()]).toEqual([value, open]);
      }
    } finally {
      if (before === undefined) delete process.env.KERNEL_DEPOSIT_ENABLED;
      else process.env.KERNEL_DEPOSIT_ENABLED = before;
    }
  });
});

describe('B — « Demander le code à chaque ajout »', () => {
  const put = (w: World, body: Record<string, unknown>, session: string | null = SESSION) =>
    w.call('PUT', '/kernel/deposit-setting', { session, body: { requiresCode: true, settingSeal: 'c2NlYXU', version: 1, ...body } });

  it('se change sous session, et s’annonce seulement quand le mode change', async () => {
    const w = await kernelWorld();
    const origin = 'origine-de-l-appareil';
    expect((await put(w, {}, null)).code).toBe('KERNEL_SESSION_REQUIRED');
    expect((await put(w, { origin })).data).toEqual({ requiresCode: true, settingSeal: 'c2NlYXU', settingVersion: 1 });
    expect((await put(w, { version: 2, settingSeal: 'YXV0cmU' })).status).toBe(200);
    expect(w.states).toEqual([{ userId: ME, reason: 'deposit-setting-changed', epoch: EPOCH, origin }]);
    expect((await w.call('GET', '/kernel')).data.deposit).toMatchObject({ requiresCode: true, settingVersion: 2 });
    expect((await put(w, { requiresCode: false, version: 40 })).data).toMatchObject({ requiresCode: false, settingVersion: 40 });
    expect((await w.vaultRow()).depositRequiresCodeAt).toBeNull();
    expect((await w.start('un')).status).toBe(200);
  });

  it('s’écrit au journal du Kernel, avec l’appareil, seulement quand le mode change', async () => {
    const w = await kernelWorld();
    await put(w, {});
    await put(w, { version: 2, settingSeal: 'YXV0cmU' });
    await put(w, { version: 1, requiresCode: false });
    await put(w, { version: 3, requiresCode: false });
    const line = (requiresCode: boolean) => expect.objectContaining({
      userId: ME, eventType: 'KERNEL_DEPOSIT_SETTING_CHANGED', status: 'SUCCESS', metadata: { requiresCode },
      context: expect.objectContaining({ ip: '127.0.0.1', userAgent: 'lightMyRequest' }),
    });
    expect(w.events).toEqual([line(true), line(false)]);
  });

  it('une version qui ne monte pas : 409, avec le réglage courant', async () => {
    const w = await kernelWorld();
    await put(w, { version: 5 });
    for (const version of [4, 5]) {
      const refused = await put(w, { version, requiresCode: false, settingSeal: 'YXV0cmU' });
      expect(refused).toMatchObject({ status: 409, code: 'KERNEL_DEPOSIT_SETTING_CONFLICT' });
      expect(refused.json).toMatchObject({ requiresCode: true, settingSeal: 'c2NlYXU', settingVersion: 5 });
    }
  });

  it('deux appareils ensemble : un seul gagne, l’autre lit le gagnant', async () => {
    const w = await kernelWorld();
    const replies = await Promise.all([put(w, { settingSeal: 'QQ' }), put(w, { settingSeal: 'Qg', requiresCode: false })]);
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
    const winner = replies.find(({ status }) => status === 200)!.data;
    expect(replies.find(({ status }) => status === 409)!.json).toMatchObject(winner);
  });
});
