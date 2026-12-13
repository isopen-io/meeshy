import { describe, expect, test } from 'bun:test';
import { strFromU8, unzipSync } from 'fflate';

import { packDotLottie } from './dotlottie';

const animation = { v: '5.12.0', fr: 30, ip: 0, op: 60, w: 216, h: 216, layers: [] };

describe('packDotLottie — un fichier .lottie que lottie-ios ouvre', () => {
  test('le paquet porte le manifeste et l’animation sous animations/<id>.json', () => {
    const files = unzipSync(packDotLottie({ id: 'mee-coucou', animation }));
    const manifest = JSON.parse(strFromU8(files['manifest.json'] as Uint8Array));
    expect(manifest.animations).toEqual([{ id: 'mee-coucou' }]);
    expect(JSON.parse(strFromU8(files['animations/mee-coucou.json'] as Uint8Array))).toEqual(animation);
  });

  test('le paquet ne dépend pas du fuseau du poste : à l’ouest comme à l’est de Greenwich, mêmes octets, datés du 1er janvier 1980 à minuit', () => {
    const zone = process.env['TZ'];
    const packedIn = (tz: string): Uint8Array => {
      process.env['TZ'] = tz;
      return packDotLottie({ id: 'a', animation });
    };
    try {
      const [utc, west, east] = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'].map(packedIn);
      expect(Buffer.from(west as Uint8Array).equals(Buffer.from(utc as Uint8Array))).toBe(true);
      expect(Buffer.from(east as Uint8Array).equals(Buffer.from(utc as Uint8Array))).toBe(true);
      const header = new DataView((utc as Uint8Array).buffer, (utc as Uint8Array).byteOffset);
      expect([header.getUint16(10, true), header.getUint16(12, true)]).toEqual([0x0000, 0x0021]);
    } finally {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    }
  });

  test('deux paquets du même contenu sont identiques octet pour octet : regénérer ne change aucun fichier', () => {
    const first = packDotLottie({ id: 'a', animation });
    const second = packDotLottie({ id: 'a', animation });
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  });
});
