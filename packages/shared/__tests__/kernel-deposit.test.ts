import { describe, expect, it } from 'vitest';

import {
  KERNEL_DEPOSIT_LIMITS,
  kernelConvertedWrapAad,
  kernelDepositConvertBody,
  kernelDepositCreateBody,
  kernelDepositDiscardBody,
  kernelDepositKeyBody,
  kernelDepositSealAad,
  kernelDepositSecretKeyAad,
  kernelDepositSettingBody,
  kernelDepositSettingText,
} from '../types/kernel-deposit';
import { KERNEL_LIMITS } from '../types/kernel-kept';

const id = (n: number) => n.toString(16).padStart(24, '0');
const scope = { vaultId: 'a'.repeat(24), epoch: 3, folder: 'IMAGE', keyId: 'K'.repeat(43) } as const;

const deposit = {
  clientItemId: '9f0c0c0e-item',
  folder: 'IMAGE',
  epoch: 3,
  keyId: 'K'.repeat(43),
  depositSeal: 'S'.repeat(108),
  encryptedManifest: 'M'.repeat(40),
  cipherSize: 28,
  partCount: 1,
};

describe('les données associées du dépôt', () => {
  it('suivent l’ordre et les séparateurs du contrat', () => {
    expect(kernelDepositSecretKeyAad(scope)).toBe(`deposit-sk:v1|${scope.vaultId}|3|IMAGE|${scope.keyId}`);
    expect(kernelDepositSealAad({ ...scope, clientItemId: 'item-1' })).toBe(`deposit-dek:v1|${scope.vaultId}|3|IMAGE|item-1|${scope.keyId}`);
    expect(kernelConvertedWrapAad('item-1')).toBe('dek-deposited:item-1:v1');
    expect(kernelDepositSettingText({ vaultId: scope.vaultId, epoch: 3, version: 2, mode: 'CODE_REQUIRED' }))
      .toBe(`deposit-setting:v1|${scope.vaultId}|3|2|CODE_REQUIRED`);
  });

  it.each([
    ['coffre vide', { vaultId: '' }],
    ['coffre en majuscules', { vaultId: 'A'.repeat(24) }],
    ['coffre à séparateur', { vaultId: `${'a'.repeat(23)}|` }],
    ['époque nulle', { epoch: 0 }],
    ['époque non entière', { epoch: 1.5 }],
    ['dossier inconnu', { folder: 'image' as 'IMAGE' }],
    ['empreinte tronquée', { keyId: 'K'.repeat(42) }],
    ['identifiant à séparateur', { clientItemId: 'a|b' }],
    ['identifiant vide', { clientItemId: '' }],
  ])('%s : une erreur, jamais une chaîne', (_why, change) => {
    expect(() => kernelDepositSealAad({ ...scope, clientItemId: 'item-1', ...change })).toThrow(TypeError);
  });

  it('les autres constructeurs refusent aussi un coffre absent', () => {
    expect(() => kernelDepositSecretKeyAad({ ...scope, vaultId: '' })).toThrow(TypeError);
    expect(() => kernelDepositSettingText({ vaultId: '', epoch: 3, version: 1, mode: 'ALLOWED' })).toThrow(TypeError);
    expect(() => kernelDepositSettingText({ vaultId: scope.vaultId, epoch: 3, version: 0, mode: 'ALLOWED' })).toThrow(TypeError);
    expect(() => kernelConvertedWrapAad('a|b')).toThrow(TypeError);
  });
});

describe('les corps des routes de dépôt', () => {
  it('A — la paire d’un dossier, aux longueurs exactes', () => {
    const body = { folder: 'KEPT', publicKey: 'P'.repeat(44), sealedPrivateKey: 'S'.repeat(80) };
    expect(kernelDepositKeyBody.safeParse(body).success).toBe(true);
    for (const wrong of [{ folder: 'AUTRE' }, { publicKey: 'P'.repeat(43) }, { sealedPrivateKey: 'S'.repeat(108) }]) {
      expect(kernelDepositKeyBody.safeParse({ ...body, ...wrong }).success).toBe(false);
    }
  });

  it('B — le réglage, version de 1 au plus grand entier de la base', () => {
    const body = { requiresCode: true, settingSeal: 'S'.repeat(143), version: 1 };
    expect(kernelDepositSettingBody.safeParse({ ...body, version: 2_147_483_647, origin: 'jeton' }).success).toBe(true);
    for (const wrong of [{ version: 0 }, { version: 2_147_483_648 }, { requiresCode: 'oui' }, { settingSeal: '' }, { settingSeal: 'S'.repeat(257) }]) {
      expect(kernelDepositSettingBody.safeParse({ ...body, ...wrong }).success).toBe(false);
    }
  });

  it('C — un dépôt', () => {
    expect(kernelDepositCreateBody.parse({ ...deposit, wrappedDek: 'W'.repeat(80) })).toEqual(deposit);
    for (const wrong of [
      { depositSeal: 'S'.repeat(80) }, { keyId: 'K'.repeat(42) }, { epoch: 0 }, { folder: 'VAULT' }, { clientItemId: 'a|b' },
      { clientItemId: 'x'.repeat(129) }, { cipherSize: 27 }, { partCount: 0 }, { partCount: 513 }, { encryptedManifest: 'a+b' },
      { encryptedManifest: 'M'.repeat(KERNEL_LIMITS.maxSealedManifestBytes + 1) },
    ]) {
      expect(kernelDepositCreateBody.safeParse({ ...deposit, ...wrong }).success, JSON.stringify(wrong).slice(0, 60)).toBe(false);
    }
  });

  it('G — la conversion, 100 éléments au plus de chaque', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: id(i), wrappedDek: 'W'.repeat(80) }));
    const ids = (n: number) => Array.from({ length: n }, (_, i) => id(i));
    expect(kernelDepositConvertBody.safeParse({ items: items(100), unreadable: ids(100) }).success).toBe(true);
    expect(kernelDepositConvertBody.safeParse({ items: items(101), unreadable: [] }).success).toBe(false);
    expect(kernelDepositConvertBody.safeParse({ items: [], unreadable: ids(101) }).success).toBe(false);
    expect(kernelDepositConvertBody.safeParse({ items: [{ id: id(1), wrappedDek: 'W'.repeat(108) }], unreadable: [] }).success).toBe(false);
  });

  it('I — le retrait groupé, 100 au plus', () => {
    expect(kernelDepositDiscardBody.safeParse({ ids: [id(1)] }).success).toBe(true);
    expect(kernelDepositDiscardBody.safeParse({ ids: ['x'] }).success).toBe(false);
    expect(kernelDepositDiscardBody.safeParse({ ids: Array.from({ length: 101 }, (_, i) => id(i)) }).success).toBe(false);
  });
});

it('le budget horaire laisse passer un partage entier de 100 fichiers, reprises comprises', () => {
  expect(KERNEL_DEPOSIT_LIMITS.tokensPerHour).toBeGreaterThanOrEqual(2 * 100);
  expect(KERNEL_DEPOSIT_LIMITS.tokensPerDay).toBeGreaterThan(KERNEL_DEPOSIT_LIMITS.tokensPerHour);
});
