import { describe, expect, test } from 'bun:test';

import { purgeAccountLocalData } from '../api/accounts';

import { randomKey } from './kernel-crypto';
import { sealDepositSetting } from './kernel-deposit-crypto';
import { createKernelDepositPins, EMPTY_PIN, entering, forgettingFolder, forgettingKeys, hardening, kernelDepositPinKey, nextSettingVersion, owingWithdrawal, pinning, reading, settingAtOpening, withdrew, type KernelDepositMemory, type KernelDepositPin } from './kernel-deposit-pin';
import { decodeStatus } from './kernel-wire';

const VAULT = { vaultId: 'a'.repeat(24), epoch: 1 };
const LATER = { ...VAULT, epoch: 2 };
const MEMORY: KernelDepositMemory = { seal: 's', requiresCode: false, version: 2 };
const PINNED: KernelDepositPin = { ...pinning(EMPTY_PIN, { vault: VAULT, folder: 'IMAGE', publicKey: 'clé' }), setting: MEMORY };

const status = (state: string, served: { readonly vaultId?: string; readonly epoch?: number; readonly deposit?: object } = VAULT) => decodeStatus({ state, ready: true, categories: [], ...served });
const deposit = (requiresCode: boolean) => ({ available: true, requiresCode, settingVersion: 3, unconverted: 0, folders: [] });

describe('l’épingle', () => {
  test('le même coffre relu la garde ; détruit, recréé ou inconnu, ses clés s’effacent et le réglage reste', () => {
    expect(reading(PINNED, status('ACTIVE'))).toEqual(PINNED);
    for (const gone of [status('DESTROYED'), status('ACTIVE', LATER), status('ACTIVE', {}), status('NONE', {})]) {
      expect(reading(PINNED, gone)).toEqual({ vault: null, keys: {}, setting: MEMORY, withdrawals: [] });
    }
  });

  test('une clé d’un autre coffre remplace toutes les anciennes, et une ouverture d’un autre coffre les efface', () => {
    expect(pinning(PINNED, { vault: LATER, folder: 'VIDEO', publicKey: 'neuve' })).toEqual({ vault: LATER, keys: { VIDEO: 'neuve' }, setting: MEMORY, withdrawals: [] });
    expect(entering(PINNED, LATER).keys).toEqual({});
    expect(entering(PINNED, { ...VAULT })).toBe(PINNED);
    expect(forgettingFolder(PINNED, 'IMAGE').keys).toEqual({});
  });

  test('un état qui exige le code durcit tout de suite, et ne relâche jamais', () => {
    const hard = reading(PINNED, status('ACTIVE', { ...VAULT, deposit: deposit(true) }));
    expect(hard.setting).toEqual({ ...MEMORY, requiresCode: true });
    expect(reading(hard, status('ACTIVE', { ...VAULT, deposit: deposit(false) })).setting?.requiresCode).toBe(true);
  });
});

describe('la règle du réglage à une ouverture', () => {
  const key = randomKey();
  const seal = (version: number, mode: 'ALLOWED' | 'CODE_REQUIRED', vault = VAULT, under = key) => sealDepositSetting({ ...vault, version, mode }, under);
  const served = (settingSeal: string | null, requiresCode = false) => ({ requiresCode, settingSeal, settingVersion: 1 });
  const outcome = async (offer: ReturnType<typeof served>, memory: KernelDepositMemory | null) => {
    const { memory: kept, trustsTheVault } = await settingAtOpening(offer, VAULT, memory, key);
    return { requiresCode: kept?.requiresCode ?? false, version: kept?.version ?? 0, trustsTheVault };
  };

  test('jamais réglé : l’ajout sans code est permis, sauf si le serveur exige le code sur parole', async () => {
    expect(await outcome(served(null), null)).toEqual({ requiresCode: false, version: 0, trustsTheVault: true });
    expect((await outcome(served(null, true), null)).requiresCode).toBe(true);
  });

  test('un sceau vérifié décide, et relâche un durcissement passager', async () => {
    expect(await outcome(served(await seal(2, 'CODE_REQUIRED')), null)).toEqual({ requiresCode: true, version: 2, trustsTheVault: true });
    const known = { seal: await seal(3, 'ALLOWED'), requiresCode: true, version: 3 };
    expect((await outcome(served(await seal(3, 'ALLOWED')), known)).requiresCode).toBe(false);
  });

  test('un sceau plus ancien, disparu, illisible ou d’un autre coffre durcit au lieu de relâcher', async () => {
    const known = { seal: await seal(3, 'ALLOWED'), requiresCode: false, version: 3 };
    for (const offer of [served(await seal(2, 'ALLOWED')), served(null), served('illisible'), served(await seal(4, 'ALLOWED', LATER)), served(await seal(4, 'ALLOWED', VAULT, randomKey()))]) {
      expect(await outcome(offer, known)).toEqual({ requiresCode: true, version: 3, trustsTheVault: true });
    }
  });

  test('à version égale, le plus strict gagne', async () => {
    const known = { seal: await seal(3, 'CODE_REQUIRED'), requiresCode: true, version: 3 };
    expect(await settingAtOpening(served(await seal(3, 'ALLOWED')), VAULT, known, key)).toEqual({ memory: known, trustsTheVault: true });
  });

  test('le coffre dont on se souvient servi sous un autre nom : rien ne s’y épingle, et le code est demandé', async () => {
    const known = { seal: await seal(3, 'ALLOWED', LATER), requiresCode: false, version: 3 };
    expect(await outcome(served(await seal(3, 'ALLOWED')), known)).toEqual({ requiresCode: true, version: 3, trustsTheVault: false });
  });

  test('une mémoire d’un autre coffre, dont le sceau ne s’ouvre plus, est oubliée', async () => {
    const old = { seal: await seal(9, 'CODE_REQUIRED', VAULT, randomKey()), requiresCode: true, version: 9 };
    expect(await outcome(served(null), old)).toEqual({ requiresCode: false, version: 0, trustsTheVault: true });
  });

  test('un retrait dû se retient une fois, sans les clés, jusqu’à ce qu’il soit fait (#26565)', () => {
    const owing = ['a', 'a', 'b'].reduce(owingWithdrawal, PINNED);
    expect(owing.withdrawals).toEqual(['a', 'b']);
    const other = { vaultId: 'z'.repeat(24), epoch: 1 };
    expect([forgettingKeys(owing), forgettingFolder(owing, 'IMAGE'), hardening(owing), pinning(owing, { vault: other, folder: 'IMAGE', publicKey: 'x' })].map(({ withdrawals }) => withdrawals)).toEqual([['a', 'b'], ['a', 'b'], ['a', 'b'], ['a', 'b']]);
    expect(withdrew(owing, ['a']).withdrawals).toEqual(['b']);
    const values = new Map([[kernelDepositPinKey('u:lea'), '{"keys":{}}']]);
    const pins = createKernelDepositPins(() => ({ getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value), removeItem: (key) => void values.delete(key) }));
    expect(pins.pin('u:lea')?.withdrawals).toEqual([]);
    pins.edit('u:lea', () => owing);
    expect(pins.pin('u:lea')?.withdrawals).toEqual(['a', 'b']);
  });

  test('la version d’un nouveau réglage dépasse tout ce qu’on connaît, sans sortir de 32 bits', () => {
    expect(nextSettingVersion(null, null)).toBe(1);
    expect(nextSettingVersion({ seal: null, requiresCode: true, version: 4 }, { ...deposit(false), settingVersion: 7 })).toBe(8);
    expect(nextSettingVersion({ seal: null, requiresCode: true, version: 2 ** 31 + 5 }, null)).toBe(2 ** 31 - 1);
  });
});

describe('le stockage du navigateur', () => {
  const storageOf = (values = new Map<string, string>()) => ({ values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) });

  test('une épingle par compte, qui survit à un rechargement et disparaît avec le stockage', () => {
    const storage = storageOf();
    createKernelDepositPins(() => storage).edit('u:lea', () => PINNED);
    const reloaded = createKernelDepositPins(() => storage);
    expect(reloaded.pin('u:lea')).toEqual(PINNED);
    expect(reloaded.pin('u:tom')).toBeNull();
    storage.values.clear();
    expect(reloaded.pin('u:lea')).toBeNull();
  });

  test('la déconnexion efface celle du compte, et d’aucun autre', () => {
    const storage = storageOf();
    const pins = createKernelDepositPins(() => storage);
    pins.edit('u:lea', () => PINNED);
    pins.edit('u:lea2', () => PINNED);
    purgeAccountLocalData({ storage, userId: 'lea', keys: [...storage.values.keys()] });
    expect(pins.pin('u:lea')).toBeNull();
    expect(pins.pin('u:lea2')).toEqual(PINNED);
  });

  test('une valeur altérée ou une écriture refusée laisse sans épingle : le code sera demandé', () => {
    const storage = storageOf();
    const pins = createKernelDepositPins(() => storage);
    for (const broken of ['', 'null', '[]', '{"keys":3}', '{']) {
      storage.values.set(kernelDepositPinKey('u:lea'), broken);
      expect(pins.pin('u:lea')).toBeNull();
    }
    storage.values.set(kernelDepositPinKey('u:lea'), JSON.stringify(PINNED));
    const full = createKernelDepositPins(() => ({ ...storage, setItem: () => { throw new Error('quota'); } }));
    full.edit('u:lea', (pin) => forgettingFolder(pin, 'IMAGE'));
    expect(pins.pin('u:lea')).toBeNull();
  });
});
