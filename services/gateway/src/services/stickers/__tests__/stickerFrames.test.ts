/**
 * Le compte d'images de la porte (#23144) MAJORE ce que le décodeur lira, quelle que soit la disposition des
 * octets : c'est ce qui permet de refuser une animation trop longue AVANT de la confier au décodeur, dont la
 * seule lecture de l'en-tête coûte le carré du nombre d'images d'un WebP. Le juge est le décodeur lui-même
 * (`metadata().pages` de sharp), jamais une relecture de la spécification des formats.
 *
 * @jest-environment node
 */
import sharp from 'sharp';
import { stickerFrameCount } from '../stickerFrames';
import { normalizeStickerImage, type StickerImageOutcome } from '../stickerImage';
import { gifOfFrames, gifOfFramesBehindAnEmptySubBlock, webpOfFrames, webpOfNestedFrames } from './animated-sources.fixtures';

/** Le verdict de la porte, sans les octets d'une image gardée. */
const verdict = (outcome: StickerImageOutcome) => (outcome.ok ? { ok: true, animated: outcome.image.animated } : outcome);

/** Les images que le décodeur lit dans ces octets ; `null` quand il les refuse. */
async function decodedFrames(bytes: Buffer): Promise<number | null> {
  try {
    return (await sharp(bytes, { animated: true }).metadata()).pages ?? 1;
  } catch {
    return null;
  }
}

describe('stickerFrameCount', () => {
  it.each([
    ['a flat WebP', 'image/webp', () => webpOfFrames(200)],
    ['a WebP whose frames hide in the payload of its first ANMF chunk, after its image', 'image/webp', () => webpOfNestedFrames(200)],
    ['a flat GIF', 'image/gif', async () => gifOfFrames(200)],
    ['a GIF whose frames follow an extension opening on an empty sub-block', 'image/gif', async () => gifOfFramesBehindAnEmptySubBlock(200)],
  ] as const)('counts at least the frames the decoder reads in %s', async (_label, mime, source) => {
    const bytes = await source();

    expect({ decoded: await decodedFrames(bytes), countedAtLeastAsMany: stickerFrameCount(bytes, mime) >= 200 }).toEqual({
      decoded: 200,
      countedAtLeastAsMany: true,
    });
  });

  it.each([
    ['WebP', () => webpOfNestedFrames(40_000)],
    ['GIF', async () => gifOfFramesBehindAnEmptySubBlock(40_000)],
  ])('refuses forty thousand %s frames hidden from a walk of the specification, in the time it takes to count them', async (_format, source) => {
    const bytes = await source();

    // Le meilleur de trois passages : une machine chargée en ralentit un, un compte trop lent les ralentit tous.
    const passages: { outcome: ReturnType<typeof verdict>; elapsed: number }[] = [];
    for (let passage = 0; passage < 3; passage += 1) {
      const started = performance.now();
      const outcome = verdict(await normalizeStickerImage(bytes));
      passages.push({ outcome, elapsed: performance.now() - started });
    }
    const fastest = passages.reduce((best, each) => (each.elapsed < best.elapsed ? each : best));

    expect({ outcome: fastest.outcome, underHalfASecond: fastest.elapsed < 500 }).toEqual({ outcome: { ok: false, reason: 'too-large' }, underHalfASecond: true });
  }, 60_000);
});

/** Un tirage au sort reproductible (mulberry32) : le même germe rend les mêmes fichiers sur tous les postes. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    const t = Math.imul(state ^ (state >>> 15), 1 | state);
    const u = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((u ^ (u >>> 14)) >>> 0) / 4294967296;
  };
}

type Draw = { readonly int: (min: number, max: number) => number; readonly byte: () => number };

/** Les octets qui ouvrent, ferment ou mesurent un bloc : une mutation qui les pose change ce que lit un parcours. */
const STRUCTURAL_BYTES = [0x00, 0x01, 0x02, 0x03, 0x21, 0x2c, 0x3b, 0xf9, 0xfe, 0xff] as const;

const drawFrom = (random: () => number): Draw => {
  const int = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1));
  return { int, byte: () => (random() < 0.5 ? (STRUCTURAL_BYTES[int(0, STRUCTURAL_BYTES.length - 1)] as number) : int(0, 255)) };
};

const bytesOf = (draw: Draw, length: number): Buffer => Buffer.from(Array.from({ length }, draw.byte));

/** Les positions où ce texte de quatre lettres apparaît dans les octets. */
const positionsOf = (bytes: Buffer, fourcc: string, from = 0): readonly number[] => {
  const at = bytes.indexOf(fourcc, from);
  return at === -1 ? [] : [at, ...positionsOf(bytes, fourcc, at + 1)];
};

type Mutation = (bytes: Buffer, draw: Draw) => Buffer;

/** Les mutations de tout fichier : un octet changé, des octets ajoutés, retirés ou recopiés ailleurs. */
const ANY_FILE: readonly Mutation[] = [
  (bytes, draw) => {
    const copy = Buffer.from(bytes);
    copy[draw.int(0, copy.length - 1)] = draw.byte();
    return copy;
  },
  (bytes, draw) => {
    const at = draw.int(0, bytes.length);
    return Buffer.concat([bytes.subarray(0, at), bytesOf(draw, draw.int(1, 8)), bytes.subarray(at)]);
  },
  (bytes, draw) => {
    const at = draw.int(0, bytes.length - 1);
    return Buffer.concat([bytes.subarray(0, at), bytes.subarray(Math.min(bytes.length, at + draw.int(1, 16)))]);
  },
  (bytes, draw) => {
    const from = draw.int(0, bytes.length - 1);
    const slice = bytes.subarray(from, Math.min(bytes.length, from + draw.int(1, 64)));
    const at = draw.int(0, bytes.length);
    return Buffer.concat([bytes.subarray(0, at), slice, bytes.subarray(at)]);
  },
];

/** Un bloc `ANMF` qui déclare une charge plus longue que la sienne, et avale ainsi ce qui le suit. */
const swallowingAnmf: Mutation = (bytes, draw) => {
  const anmf = positionsOf(bytes, 'ANMF').filter((at) => at + 8 <= bytes.length);
  if (anmf.length === 0) return bytes;
  const at = anmf[draw.int(0, anmf.length - 1)] as number;
  const copy = Buffer.from(bytes);
  copy.writeUInt32LE(Math.min(0xfffffff0, copy.readUInt32LE(at + 4) + draw.int(1, copy.length - at)), at + 4);
  return copy;
};

/** Une extension ouverte devant un bloc, dont le premier sous-bloc a la taille que tire le sort, zéro compris. */
const extensionBeforeABlock: Mutation = (bytes, draw) => {
  const blocks = [...bytes.keys()].filter((at) => at >= 13 && (bytes[at] === 0x21 || bytes[at] === 0x2c));
  if (blocks.length === 0) return bytes;
  const at = blocks[draw.int(0, blocks.length - 1)] as number;
  const first = draw.int(0, 3);
  const extension = Buffer.concat([Buffer.from([0x21, draw.byte(), first]), bytesOf(draw, first), Buffer.from([2]), bytesOf(draw, 2), Buffer.from([0])]);
  return Buffer.concat([bytes.subarray(0, at), extension, bytes.subarray(at)]);
};

const MUTATIONS: Readonly<Record<'image/gif' | 'image/webp', readonly Mutation[]>> = {
  'image/gif': [...ANY_FILE, extensionBeforeABlock],
  'image/webp': [...ANY_FILE, swallowingAnmf],
};

const mutated = (source: Buffer, mutations: readonly Mutation[], draw: Draw): Buffer =>
  Array.from({ length: draw.int(1, 3) }).reduce<Buffer>((bytes) => {
    const mutation = mutations[draw.int(0, mutations.length - 1)] as Mutation;
    return bytes.length === 0 ? bytes : mutation(bytes, draw);
  }, source);

/**
 * Le compte majore le décodeur sur TOUT fichier, pas sur les seules dispositions qu'un témoin sait écrire : mille
 * fichiers par format, tirés au sort et mutés depuis ses deux dispositions, ne trouvent aucun cas où le
 * décodeur lit plus d'images que la porte n'en compte. La plupart, abîmés, sont refusés par le décodeur : seuls
 * ceux qu'il lit jugent le compte.
 */
describe('stickerFrameCount, on mutated files', () => {
  it.each([
    ['GIF', 'image/gif', 23144, async () => [gifOfFrames(12), gifOfFramesBehindAnEmptySubBlock(12)]],
    ['WebP', 'image/webp', 23145, async () => [await webpOfFrames(12), await webpOfNestedFrames(12)]],
  ] as const)('never counts fewer frames than the decoder reads in a mutated %s', async (_format, mime, seed, sources) => {
    const draw = drawFrom(randomFrom(seed));
    const seeds = await sources();
    const files = Array.from({ length: 1000 }, (_, i) => mutated(seeds[i % seeds.length] as Buffer, MUTATIONS[mime], draw));

    const measured = await Promise.all(files.map(async (file) => ({ file, decoded: await decodedFrames(file), counted: stickerFrameCount(file, mime) })));
    const undercounted = measured
      .filter(({ decoded, counted }) => decoded !== null && counted < decoded)
      .map(({ file, decoded, counted }) => ({ hex: file.toString('hex').slice(0, 160), counted, decoded }));

    expect(undercounted).toEqual([]);
  }, 60_000);
});
