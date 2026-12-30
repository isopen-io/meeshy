import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';

import { GIF_PALETTE, GIF_TRANSPARENT_INDEX, encodeGif, lzwEncode, quantize } from './gif-encoder';

/** L’API adaptative, chargée à part : tant qu’elle n’existe pas, seuls ses cas sont rouges, le chemin fixe reste vert. */
type AdaptiveGif = {
  readonly buildFramePalette: (rgba: Uint8ClampedArray | Uint8Array, width: number, height: number) => Uint8Array;
  readonly quantizeTo: (palette: Uint8Array, rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, options?: { readonly transparent?: boolean }) => Uint8Array;
};

async function loadAdaptive(): Promise<AdaptiveGif> {
  const loaded = (await import('./gif-encoder')) as unknown as Partial<AdaptiveGif>;
  expect(typeof loaded.buildFramePalette).toBe('function');
  expect(typeof loaded.quantizeTo).toBe('function');
  return loaded as AdaptiveGif;
}

/** Un décodeur LZW de GIF écrit à part, d'après le format — le témoin ne relit pas l'encodeur. */
function lzwDecode(data: Uint8Array, minCodeSize: number): number[] {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  let codeSize = minCodeSize + 1;
  let table: number[][] = [];
  const reset = () => {
    table = Array.from({ length: clear + 2 }, (_, i) => [i]);
    codeSize = minCodeSize + 1;
  };
  reset();
  const out: number[] = [];
  let bitPos = 0;
  let previous: number[] | null = null;
  const read = (): number => {
    let code = 0;
    for (let i = 0; i < codeSize; i += 1) {
      const byte = data[(bitPos + i) >> 3] ?? 0;
      code |= ((byte >> ((bitPos + i) & 7)) & 1) << i;
    }
    bitPos += codeSize;
    return code;
  };
  for (;;) {
    const code = read();
    if (code === clear) {
      reset();
      previous = null;
      continue;
    }
    if (code === end) break;
    const entry: number[] = table[code] ?? (previous === null ? [] : [...previous, previous[0] ?? 0]);
    out.push(...entry);
    if (previous !== null && table.length < 4096) table.push([...previous, entry[0] ?? 0]);
    if (table.length === 1 << codeSize && codeSize < 12) codeSize += 1;
    previous = entry;
  }
  return out;
}

const pseudoRandom = (length: number, seed: number): number[] => {
  let state = seed;
  return Array.from({ length }, () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state % 7 === 0 ? state % 256 : state % 5;
  });
};

describe('l’encodeur GIF de « Imager »', () => {
  test('la compression LZW se relit à l’identique — y compris au-delà d’une table pleine', () => {
    for (const input of [[1], [3, 3, 3, 3, 3, 3], pseudoRandom(20_000, 7), Array.from({ length: 9000 }, (_, i) => i % 256)]) {
      expect(lzwDecode(lzwEncode(input, 8), 8)).toEqual(input);
    }
  });

  test('la palette est un cube de 252 couleurs, noir et blanc aux extrémités', () => {
    expect(GIF_PALETTE.length).toBe(768);
    expect([...GIF_PALETTE.subarray(0, 3)]).toEqual([0, 0, 0]);
    expect([...GIF_PALETTE.subarray(251 * 3, 252 * 3)]).toEqual([255, 255, 255]);
  });

  test('un pixel blanc tombe sur le blanc, un pixel noir sur le noir', () => {
    const rgba = Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255]);
    expect([...quantize(rgba, 2, 1)]).toEqual([251, 0]);
  });

  test('un GIF89a animé, en boucle, fermé par son terminateur', async () => {
    const frame = { indices: new Uint8Array(4 * 3).fill(5), delayMs: 100 };
    const gif = await encodeGif(4, 3, [frame, frame]);
    expect(String.fromCharCode(...gif.subarray(0, 6))).toBe('GIF89a');
    expect(gif[6]).toBe(4);
    expect(gif[8]).toBe(3);
    expect(String.fromCharCode(...gif.subarray(13 + 768 + 3, 13 + 768 + 14))).toBe('NETSCAPE2.0');
    expect(gif[gif.length - 1]).toBe(0x3b);
    const controls = [...gif].filter((byte, i) => byte === 0x21 && gif[i + 1] === 0xf9).length;
    expect(controls).toBe(2);
  });

  test('un sticker détouré garde sa transparence : le pixel transparent prend l’index transparent, que le GIF déclare (#22983)', async () => {
    const rgba = Uint8Array.from([255, 255, 255, 255, 255, 255, 255, 10]);
    expect([...quantize(rgba, 2, 1, { transparent: true })]).toEqual([251, GIF_TRANSPARENT_INDEX]);
    expect([...quantize(rgba, 2, 1)]).toEqual([251, 251]);

    const gif = await encodeGif(2, 1, [{ indices: Uint8Array.from([251, GIF_TRANSPARENT_INDEX]), delayMs: 100 }], { transparent: true });
    const control = [...gif].findIndex((byte, i) => byte === 0x21 && gif[i + 1] === 0xf9);
    expect(gif[control + 3]).toBe(0x09);
    expect(gif[control + 6]).toBe(GIF_TRANSPARENT_INDEX);
  });

  test('rendre la main ne change aucun octet : l’empreinte est celle de l’encodeur d’avant', async () => {
    const gif = await encodeGif(40, 30, fingerprintFrames(), { now: steppingClock(60), pause: () => Promise.resolve() });
    expect(gif.length).toBe(4783);
    expect(createHash('sha256').update(gif).digest('hex')).toBe('3a92df75f8fea9a52a0bb44dfb97fa7d8d8da612aeb6b3bbdb437d5218a95323');
  });

  test('passé le budget de 50 ms, l’encodeur rend la main après l’image', async () => {
    let pauses = 0;
    await encodeGif(40, 30, fingerprintFrames(), { now: steppingClock(60), pause: () => { pauses += 1; return Promise.resolve(); } });
    expect(pauses).toBe(5);
  });

  test('tant que le budget tient, il encode d’une traite', async () => {
    let pauses = 0;
    await encodeGif(40, 30, fingerprintFrames(), { now: () => 0, pause: () => { pauses += 1; return Promise.resolve(); } });
    expect(pauses).toBe(0);
  });
});

/**
 * PALETTE ADAPTATIVE (#8707) — chaque image est quantifiée sur une palette
 * construite pour elle (255 couleurs, index 255 réservé à la transparence),
 * écrite en table LOCALE : les dégradés sombres gardent leurs teintes au
 * lieu de la trame du cube fixe. Le chemin fixe, lui, reste octet-identique.
 */

type ParsedGifFrame = { readonly palette: Uint8Array | null; readonly indices: number[]; readonly minCodeSize: number; readonly transparentIndex: number | null };

/** Relecture indépendante d'un GIF89a : GCT, tables locales, LZW — le témoin ne relit pas l'encodeur. */
function parseGif(gif: Uint8Array): { readonly globalPalette: Uint8Array | null; readonly frames: ParsedGifFrame[] } {
  expect(String.fromCharCode(...gif.subarray(0, 6))).toBe('GIF89a');
  let offset = 6;
  const word = (): number => {
    const value = gif[offset]! | (gif[offset + 1]! << 8);
    offset += 2;
    return value;
  };
  word();
  word();
  const packed = gif[offset]!;
  offset += 4;
  let globalPalette: Uint8Array | null = null;
  if ((packed & 0x80) !== 0) {
    const size = 3 * 2 ** ((packed & 0x07) + 1);
    globalPalette = gif.subarray(offset, offset + size);
    offset += size;
  }
  const frames: ParsedGifFrame[] = [];
  let transparentIndex: number | null = null;
  const subBlocks = (): Uint8Array => {
    const chunks: number[] = [];
    for (;;) {
      const size = gif[offset]!;
      offset += 1;
      if (size === 0) break;
      chunks.push(...gif.subarray(offset, offset + size));
      offset += size;
    }
    return Uint8Array.from(chunks);
  };
  while (offset < gif.length) {
    const marker = gif[offset]!;
    offset += 1;
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = gif[offset]!;
      offset += 1;
      if (label === 0xf9) {
        const size = gif[offset]!;
        offset += 1;
        const control = gif.subarray(offset, offset + size);
        offset += size + 1;
        transparentIndex = (control[0]! & 0x01) !== 0 ? (control[3] ?? null) : null;
      } else {
        subBlocks();
      }
      continue;
    }
    expect(marker).toBe(0x2c);
    word();
    word();
    word();
    word();
    const descriptorPacked = gif[offset]!;
    offset += 1;
    let palette: Uint8Array | null = null;
    if ((descriptorPacked & 0x80) !== 0) {
      const size = 3 * 2 ** ((descriptorPacked & 0x07) + 1);
      palette = gif.subarray(offset, offset + size);
      offset += size;
    }
    const minCodeSize = gif[offset]!;
    offset += 1;
    frames.push({ palette, indices: lzwDecode(subBlocks(), minCodeSize), minCodeSize, transparentIndex });
    transparentIndex = null;
  }
  return { globalPalette, frames };
}

const colourAt = (palette: Uint8Array, index: number): readonly [number, number, number] => [palette[index * 3]!, palette[index * 3 + 1]!, palette[index * 3 + 2]!];

const meanError = (rgba: Uint8Array | Uint8ClampedArray, palette: Uint8Array, indices: Uint8Array): number => {
  let total = 0;
  for (let p = 0; p < indices.length; p += 1) {
    const [r, g, b] = colourAt(palette, indices[p]!);
    total += Math.abs(r - (rgba[p * 4] ?? 0)) + Math.abs(g - (rgba[p * 4 + 1] ?? 0)) + Math.abs(b - (rgba[p * 4 + 2] ?? 0));
  }
  return total / (indices.length * 3);
};

const uniform = (width: number, height: number, colour: readonly [number, number, number, number]): Uint8ClampedArray => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) rgba.set(colour, p * 4);
  return rgba;
};

const darkGradient = (width: number, height: number): Uint8ClampedArray => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      rgba[p] = Math.round((x * 60) / Math.max(1, width - 1));
      rgba[p + 1] = Math.round((y * 30) / Math.max(1, height - 1));
      rgba[p + 2] = Math.min(255, x + y);
      rgba[p + 3] = 255;
    }
  }
  return rgba;
};

describe('la palette adaptative par image (#8707)', () => {
  test('une couleur monochrome sombre est gardée exactement, pas ramenée au cube fixe', async () => {
    const { buildFramePalette, quantizeTo } = await loadAdaptive();
    const rgba = uniform(4, 4, [40, 20, 60, 255]);
    const palette = buildFramePalette(rgba, 4, 4);
    expect(palette.length).toBe(768);
    const indices = quantizeTo(palette, rgba, 4, 4);
    expect(indices.length).toBe(16);
    for (const index of indices) expect(colourAt(palette, index)).toEqual([40, 20, 60]);
    expect([...quantize(rgba, 4, 4)].every((index) => colourAt(GIF_PALETTE, index).join() !== '40,20,60')).toBe(true);
  });

  test('un dégradé sombre est fidèle à la source, mieux que le cube fixe, et n’utilise jamais l’index réservé', async () => {
    const { buildFramePalette, quantizeTo } = await loadAdaptive();
    const rgba = darkGradient(32, 16);
    const palette = buildFramePalette(rgba, 32, 16);
    expect(palette.length).toBe(768);
    const indices = quantizeTo(palette, rgba, 32, 16);
    expect(indices.every((index) => index < GIF_TRANSPARENT_INDEX)).toBe(true);
    expect(meanError(rgba, palette, indices)).toBeLessThan(meanError(rgba, GIF_PALETTE, quantize(rgba, 32, 16)));
  });

  test('un sticker détouré : les pixels transparents n’entrent pas dans la palette et prennent l’index 255', async () => {
    const { buildFramePalette, quantizeTo } = await loadAdaptive();
    const rgba = Uint8ClampedArray.from([120, 30, 40, 255, 255, 255, 255, 10]);
    const palette = buildFramePalette(rgba, 2, 1);
    for (let index = 0; index < GIF_TRANSPARENT_INDEX; index += 1) expect(colourAt(palette, index)).not.toEqual([255, 255, 255]);
    const opaqueIndex = Array.from({ length: GIF_TRANSPARENT_INDEX }, (_, index) => index).find((index) => colourAt(palette, index).join() === '120,30,40');
    expect(opaqueIndex).not.toBeUndefined();
    expect([...quantizeTo(palette, rgba, 2, 1, { transparent: true })]).toEqual([opaqueIndex, GIF_TRANSPARENT_INDEX]);
    expect(quantizeTo(palette, rgba, 2, 1)[1]).toBeLessThan(GIF_TRANSPARENT_INDEX);
  });

  test('encodeGif écrit une table locale par image, sans GCT globale, et le LZW se relit à l’identique', async () => {
    const { buildFramePalette, quantizeTo } = await loadAdaptive();
    const rgba = darkGradient(8, 8);
    const palette = buildFramePalette(rgba, 8, 8);
    const indices = quantizeTo(palette, rgba, 8, 8);
    const parsed = parseGif(await encodeGif(8, 8, [{ indices, palette, delayMs: 100 }]));
    expect(parsed.globalPalette).toBeNull();
    expect(parsed.frames).toHaveLength(1);
    expect([...(parsed.frames[0]?.palette ?? [])]).toEqual([...palette]);
    expect(parsed.frames[0]?.indices).toEqual([...indices]);
    expect(parsed.frames[0]?.minCodeSize).toBe(8);
  });

  test('un GIF transparent adaptatif déclare l’index 255 et le sert dans les indices relus', async () => {
    const { buildFramePalette, quantizeTo } = await loadAdaptive();
    const rgba = Uint8ClampedArray.from([120, 30, 40, 255, 255, 255, 255, 10]);
    const palette = buildFramePalette(rgba, 2, 1);
    const indices = quantizeTo(palette, rgba, 2, 1, { transparent: true });
    const parsed = parseGif(await encodeGif(2, 1, [{ indices, palette, delayMs: 100 }], { transparent: true }));
    expect(parsed.globalPalette).toBeNull();
    expect(parsed.frames[0]?.transparentIndex).toBe(GIF_TRANSPARENT_INDEX);
    expect(parsed.frames[0]?.indices).toEqual([...indices]);
    expect(parsed.frames[0]?.indices[1]).toBe(GIF_TRANSPARENT_INDEX);
  });

  test('la porte des 4 s : 40 images à 480 px, dégradé et texture, tiennent sous 2 000 000 octets', async () => {
    const { buildFramePalette, quantizeTo } = await loadAdaptive();
    const width = 480;
    const height = 240;
    const frames = Array.from({ length: 40 }, (_, f) => {
      const rgba = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const p = (y * width + x) * 4;
          rgba[p] = Math.round(Math.min(255, Math.max(0, 30 + (x * 180) / width + 12 * Math.sin(x / 9 + f * 0.4))));
          rgba[p + 1] = Math.round(Math.min(255, Math.max(0, 20 + (y * 120) / height + 10 * Math.cos(y / 7 - f * 0.3))));
          rgba[p + 2] = Math.round(Math.min(255, Math.max(0, 40 + ((x + y) * 140) / (width + height) + 8 * Math.sin((x + y) / 11 + f))));
          rgba[p + 3] = 255;
        }
      }
      const palette = buildFramePalette(rgba, width, height);
      return { indices: quantizeTo(palette, rgba, width, height), palette, delayMs: 100 };
    });
    const gif = await encodeGif(width, height, frames, { pause: () => Promise.resolve(), now: () => 0 });
    expect(gif.length).toBeLessThan(2_000_000);
    const parsed = parseGif(gif);
    expect(parsed.globalPalette).toBeNull();
    expect(parsed.frames).toHaveLength(40);
    expect(parsed.frames.every((frame) => frame.palette !== null)).toBe(true);
  }, 20_000);
});

function fingerprintFrames(): { readonly indices: Uint8Array; readonly delayMs: number }[] {
  return Array.from({ length: 5 }, (_, f) => ({ indices: Uint8Array.from({ length: 40 * 30 }, (_, i) => (i * 7 + f * 13 + ((i * f) % 11)) % 252), delayMs: 100 }));
}

function steppingClock(stepMs: number): () => number {
  let time = -stepMs;
  return () => {
    time += stepMs;
    return time;
  };
}
