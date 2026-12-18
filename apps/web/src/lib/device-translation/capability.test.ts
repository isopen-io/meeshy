import { describe, expect, test } from 'bun:test';

import { E2EE_VAULT_DB_PREFIX, E2EE_VAULT_HELD_KEY } from '@/lib/e2ee/vault/vault-guard';

import { deviceTranslationCapability, type DeviceTranslationHost } from './capability';

/** Un hôte SANS coffre : stockage lisible et vide, aucune base du coffre. */
const noVault = { localStorage: { getItem: () => null }, indexedDB: { databases: async () => [] } };
const engineHost = { Worker: class {}, WebAssembly: {} };

describe('deviceTranslationCapability — ce que CET appareil sait traduire', () => {
  test('la Translator API seule ne suffit pas : avec un coffre, la porte ne lance aucune file, rien ne traduirait', async () => {
    const host: DeviceTranslationHost & { readonly Translator: unknown } = { ...engineHost, Translator: {}, localStorage: { getItem: () => '1' } };
    expect(await deviceTranslationCapability(host)).toBe('unavailable');
  });

  test('Worker + WebAssembly sans coffre : disponible', async () => {
    expect(await deviceTranslationCapability({ ...engineHost, ...noVault })).toBe('available');
  });

  test('un coffre (marque posée) refuse le moteur tiers : indisponible sans Translator', async () => {
    const host = { ...engineHost, localStorage: { getItem: (key: string) => (key === E2EE_VAULT_HELD_KEY ? '1' : null) }, indexedDB: { databases: async () => [] } };
    expect(await deviceTranslationCapability(host)).toBe('unavailable');
  });

  test('un coffre (base présente) refuse le moteur tiers', async () => {
    const host = { ...engineHost, ...noVault, indexedDB: { databases: async () => [{ name: `${E2EE_VAULT_DB_PREFIX}u-1` }] } };
    expect(await deviceTranslationCapability(host)).toBe('unavailable');
  });

  test('sans Worker ou sans WebAssembly : indisponible', async () => {
    expect(await deviceTranslationCapability({ WebAssembly: {}, ...noVault })).toBe('unavailable');
    expect(await deviceTranslationCapability({ Worker: class {}, ...noVault })).toBe('unavailable');
    expect(await deviceTranslationCapability({})).toBe('unavailable');
  });

  test('une sonde qui lève : fermé, jamais une exception', async () => {
    const host = {
      ...engineHost,
      get localStorage(): never {
        throw new Error('stockage refusé');
      },
    };
    expect(await deviceTranslationCapability(host)).toBe('unavailable');
  });
});
