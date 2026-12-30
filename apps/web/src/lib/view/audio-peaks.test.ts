import { describe, expect, test } from 'bun:test';

import type { DecodedAudio } from '../media/audio-trim';

/**
 * L'ONDE DU SON RÉEL (#8707) — les pics viennent du fichier décodé, pas de
 * l'identifiant de la pièce. Le cache est la source commune de la bulle et de
 * la carte : clé id + URL servie, un seul décodage par entrée, `null` quand
 * le son n'arrive pas (le repli déterministe vit ailleurs, inchangé).
 *
 * Le module est chargé à part : tant qu'il n'existe pas, chaque cas est rouge
 * sur son absence, sans erreur de typage.
 */

type AudioPeaksCache = {
  readonly load: (id: string, url: string) => Promise<readonly number[] | null>;
  readonly peek: (id: string, url: string) => readonly number[] | undefined;
};

type AudioPeaksModule = {
  readonly peaksOfDecoded: (audio: DecodedAudio) => readonly number[];
  readonly createAudioPeaksCache: (deps: {
    readonly fetchBlob: (url: string, id: string) => Promise<Blob | null>;
    readonly decode: (data: ArrayBuffer) => Promise<DecodedAudio>;
  }) => AudioPeaksCache;
};

async function loadAudioPeaks(): Promise<AudioPeaksModule> {
  const loaded = (await import('./audio-peaks')) as unknown as Partial<AudioPeaksModule>;
  expect(typeof loaded.peaksOfDecoded).toBe('function');
  expect(typeof loaded.createAudioPeaksCache).toBe('function');
  return loaded as AudioPeaksModule;
}

const mono = (samples: readonly number[]): DecodedAudio => ({
  sampleRate: 8000,
  numberOfChannels: 1,
  length: samples.length,
  getChannelData: () => Float32Array.from(samples),
});

const stereo = (left: readonly number[], right: readonly number[]): DecodedAudio => ({
  sampleRate: 8000,
  numberOfChannels: 2,
  length: left.length,
  getChannelData: (channel: number) => Float32Array.from(channel === 1 ? right : left),
});

const blobOf = (...bytes: number[]): Blob => new Blob([Uint8Array.from(bytes)]);

describe('peaksOfDecoded — la réduction par seau', () => {
  test('quarante échantillons, un par seau : la valeur absolue de chaque échantillon', async () => {
    const { peaksOfDecoded } = await loadAudioPeaks();
    const samples = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 1 : -1) * ((i + 1) / 50));
    expect([...peaksOfDecoded(mono(samples))]).toEqual(samples.map((value) => Math.abs(value)));
  });

  test('deux échantillons par seau : le plus fort en valeur absolue gagne, le signe ne compte pas', async () => {
    const { peaksOfDecoded } = await loadAudioPeaks();
    const samples = [-0.2, 0.9, -1, 0.1, ...Array.from({ length: 76 }, () => 0.25)];
    expect([...peaksOfDecoded(mono(samples))]).toEqual([0.9, 1, ...Array.from({ length: 38 }, () => 0.25)]);
  });

  test('stéréo : le seau lit les deux canaux, le plus fort des deux gagne', async () => {
    const { peaksOfDecoded } = await loadAudioPeaks();
    const left = Array.from({ length: 40 }, () => 0.1);
    const right = [0.9, ...Array.from({ length: 39 }, () => 0.2)];
    expect([...peaksOfDecoded(stereo(left, right))]).toEqual([0.9, ...Array.from({ length: 39 }, () => 0.2)]);
  });
});

describe('createAudioPeaksCache — un décodage par id et URL servie', () => {
  test('charge le blob par (url, id), décode ses octets, rend 40 pics et les sert ensuite du cache', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    const fetchArgs: (readonly [string, string])[] = [];
    let fetchCalls = 0;
    let decodeCalls = 0;
    let decodedBytes: number[] = [];
    const cache = createAudioPeaksCache({
      fetchBlob: async (url, id) => {
        fetchCalls += 1;
        fetchArgs.push([url, id] as const);
        return blobOf(7, 8, 9);
      },
      decode: async (data) => {
        decodeCalls += 1;
        decodedBytes = [...new Uint8Array(data)];
        return mono(Array.from({ length: 40 }, (_, i) => (i + 1) / 100));
      },
    });

    const peaks = await cache.load('a-1', '/voice.m4a');
    expect(peaks).toEqual(Array.from({ length: 40 }, (_, i) => (i + 1) / 100));
    expect(fetchArgs).toEqual([['/voice.m4a', 'a-1']]);
    expect(decodedBytes).toEqual([7, 8, 9]);

    expect(cache.peek('a-1', '/voice.m4a')).toEqual(peaks);
    expect(await cache.load('a-1', '/voice.m4a')).toEqual(peaks);
    expect([fetchCalls, decodeCalls]).toEqual([1, 1]);
  });

  test('rien en cache avant le premier chargement : peek ne déclenche aucun fetch', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    let fetchCalls = 0;
    const cache = createAudioPeaksCache({
      fetchBlob: async () => {
        fetchCalls += 1;
        return blobOf(1);
      },
      decode: async () => mono([0.5]),
    });
    expect(cache.peek('a-1', '/voice.m4a')).toBeUndefined();
    expect(fetchCalls).toBe(0);
  });

  test('deux appels concurrents partagent la promesse en vol : un seul fetch, un seul décodage', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    let fetchCalls = 0;
    let decodeCalls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cache = createAudioPeaksCache({
      fetchBlob: async () => {
        fetchCalls += 1;
        return blobOf(1);
      },
      decode: async () => {
        decodeCalls += 1;
        await gate;
        return mono(Array.from({ length: 40 }, () => 0.42));
      },
    });

    const first = cache.load('a-1', '/voice.m4a');
    const second = cache.load('a-1', '/voice.m4a');
    expect(fetchCalls).toBe(1);
    release();
    const [one, two] = await Promise.all([first, second]);
    expect(one).toEqual(Array.from({ length: 40 }, () => 0.42));
    expect(two).toEqual(one);
    expect([fetchCalls, decodeCalls]).toEqual([1, 1]);
  });

  test('même id, URL servie différente : deux entrées, deux décodages, deux ondes', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    const decodeCalls: number[] = [];
    const cache = createAudioPeaksCache({
      fetchBlob: async (url) => blobOf(url.includes('en') ? 2 : 1),
      decode: async (data) => {
        const [byte = 0] = new Uint8Array(data);
        decodeCalls.push(byte);
        return mono(Array.from({ length: 40 }, () => byte / 10));
      },
    });

    expect(await cache.load('a-1', '/voice-fr.m4a')).toEqual(Array.from({ length: 40 }, () => 0.1));
    expect(await cache.load('a-1', '/voice-en.m4a')).toEqual(Array.from({ length: 40 }, () => 0.2));
    expect(decodeCalls).toEqual([1, 2]);
    expect(cache.peek('a-1', '/voice-fr.m4a')).toEqual(Array.from({ length: 40 }, () => 0.1));
    expect(cache.peek('a-1', '/voice-en.m4a')).toEqual(Array.from({ length: 40 }, () => 0.2));
  });

  test('même URL, id différent : deux entrées distinctes', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    let decodeCalls = 0;
    const cache = createAudioPeaksCache({
      fetchBlob: async () => blobOf(1),
      decode: async () => {
        decodeCalls += 1;
        return mono([0.5]);
      },
    });
    await cache.load('a-1', '/voice.m4a');
    await cache.load('a-2', '/voice.m4a');
    expect(decodeCalls).toBe(2);
  });

  test('décodage rejeté : null, sans exception, et rien de servi du cache', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    const cache = createAudioPeaksCache({
      fetchBlob: async () => blobOf(1),
      decode: async () => {
        throw new Error('fichier illisible');
      },
    });
    expect(await cache.load('a-1', '/voice.m4a')).toBeNull();
    expect(cache.peek('a-1', '/voice.m4a')).toBeUndefined();
  });

  test('blob absent (hors ligne, refusé) : null, sans décodage', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    let decodeCalls = 0;
    const cache = createAudioPeaksCache({
      fetchBlob: async () => null,
      decode: async () => {
        decodeCalls += 1;
        return mono([0.5]);
      },
    });
    expect(await cache.load('a-1', '/voice.m4a')).toBeNull();
    expect(decodeCalls).toBe(0);
  });

  test('fetch rejeté : null, sans exception', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    const cache = createAudioPeaksCache({
      fetchBlob: async () => {
        throw new Error('hors ligne');
      },
      decode: async () => mono([0.5]),
    });
    expect(await cache.load('a-1', '/voice.m4a')).toBeNull();
  });

  test('fichier décodé vide : null, jamais quarante zéros inventés', async () => {
    const { createAudioPeaksCache } = await loadAudioPeaks();
    const cache = createAudioPeaksCache({
      fetchBlob: async () => blobOf(1),
      decode: async () => mono([]),
    });
    expect(await cache.load('a-1', '/voice.m4a')).toBeNull();
  });
});
