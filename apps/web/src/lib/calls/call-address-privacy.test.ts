import { describe, expect, test } from 'bun:test';

import { browserIceTransport, HIDE_IP_STORAGE_KEY, iceTransportOf, readHideIpAddress, writeHideIpAddress } from './call-address-privacy';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) };
};

describe('masquer son adresse IP : réglage de l’appareil', () => {
  test('coupé par défaut', () => {
    expect(readHideIpAddress(memory())).toBe(false);
  });

  test('la clé est celle d’iOS, et la préférence est relue au rechargement', () => {
    const storage = memory();
    writeHideIpAddress(true, storage);
    expect(storage.getItem('me.meeshy.calls.hideIPAddress')).not.toBeNull();
    expect(HIDE_IP_STORAGE_KEY).toBe('me.meeshy.calls.hideIPAddress');
    expect(readHideIpAddress(storage)).toBe(true);
    writeHideIpAddress(false, storage);
    expect(readHideIpAddress(storage)).toBe(false);
  });

  test('une valeur inconnue ou un stockage qui lève rend « toutes les routes »', () => {
    const storage = memory();
    storage.setItem(HIDE_IP_STORAGE_KEY, 'peut-être');
    expect(readHideIpAddress(storage)).toBe(false);
    expect(readHideIpAddress({ getItem: () => { throw new Error('refusé'); } })).toBe(false);
  });

  test('actif ⇒ relay, sinon all ; le navigateur relit à chaque lien', () => {
    expect(iceTransportOf(true)).toBe('relay');
    expect(iceTransportOf(false)).toBe('all');
    writeHideIpAddress(true);
    expect(browserIceTransport()).toBe('relay');
    writeHideIpAddress(false);
    expect(browserIceTransport()).toBe('all');
  });
});
