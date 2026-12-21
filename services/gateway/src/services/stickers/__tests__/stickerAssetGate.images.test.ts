/**
 * LE PORTAIL DES ACTIFS, CÔTÉ IMAGES (#23143) : PNG, PNG animé, GIF, JPEG, WebP et HEIC entrent, et seul un
 * WebP de 512 au plus en sort, animé si la source l'est, sans aucune métadonnée, sous 100 Ko en fixe et
 * 500 Ko en animé — ou un refus motivé, jugé autant que possible avant de rien décoder.
 *
 * @jest-environment node
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { STICKER_WEBP_BOUNDS, judgeStickerWebp, type StickerWebpImage } from '@meeshy/shared/utils/sticker-webp-format';
import { admitStickerAsset, stickerAssetGate, type StickerAssetOutcome } from '../stickerAssetGate';
import { STICKER_MAX_FRAMES, STICKER_MAX_INPUT_PIXELS, convertToStickerWebp } from '../stickerImage';
import { gifOfFrames, webpOfFrames } from './animated-sources.fixtures';
import { apngOf, type ApngFrameSpec, type Rgba } from './apng.fixtures';

const RED: Rgba = [255, 0, 0, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const SECRETS = ['Meeshy', 'secret', 'cuisine'] as const;

const webpOf = (outcome: StickerAssetOutcome): Buffer => {
  if (outcome.ok === false) throw new Error(`refusé : ${JSON.stringify(outcome.refusals)}`);
  expect(outcome.asset.format).toBe('webp');
  return outcome.asset.bytes;
};

const imageOf = (webp: Buffer): StickerWebpImage => {
  const verdict = judgeStickerWebp(webp);
  if (verdict.ok === false) throw new Error(`le juge WebP refuse la sortie : ${JSON.stringify(verdict.refusals)}`);
  return verdict.image;
};

const solid = (width: number, height: number, [r, g, b, a]: Rgba) =>
  sharp({ create: { width, height, channels: 4, background: { r, g, b, alpha: a / 255 } } });

/** Le pixel (x, y) de l'image `page` d'un WebP, en RVBA. */
async function pixelAt(webp: Buffer, page: number, x: number, y: number): Promise<readonly number[]> {
  const { data, info } = await sharp(webp, { page }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * 4;
  return [...data.subarray(at, at + 4)];
}

const expectNear = (actual: readonly number[], expected: readonly number[], tolerance = 6): void =>
  expected.forEach((value, index) => expect(Math.abs((actual[index] ?? -1000) - value)).toBeLessThanOrEqual(tolerance));

/** Du bruit que rien ne compresse, toujours le même : chaque octet est le mélange de son rang. */
const mixed = (index: number): number => {
  const a = Math.imul(index ^ (index >>> 16), 0x7feb352d);
  const b = Math.imul(a ^ (a >>> 15), 0x846ca68b);
  return (b ^ (b >>> 16)) >>> 24;
};

const noisePixels = (width: number, height: number): Buffer => Buffer.from(Array.from({ length: width * height * 3 }, (_, index) => mixed(index + 23_143)));

const full = (rgba: Rgba, over: Partial<ApngFrameSpec> = {}): ApngFrameSpec => ({ width: 16, height: 16, rgba, ...over });

describe('admitStickerAsset — une image devient un WebP de sticker', () => {
  it('ramène une image de 513 px à 512, ratio gardé', async () => {
    const image = imageOf(webpOf(await admitStickerAsset(await solid(513, 300, [10, 120, 200, 255]).png().toBuffer())));
    expect(image).toEqual({ width: 512, height: 299, frames: 1, animated: false });
  });

  it('n’agrandit pas une image plus petite que la toile', async () => {
    const image = imageOf(webpOf(await admitStickerAsset(await solid(100, 60, [10, 120, 200, 128]).png().toBuffer())));
    expect(image).toEqual({ width: 100, height: 60, frames: 1, animated: false });
  });

  it('garde un GIF animé animé : ses images, leurs durées et sa boucle', async () => {
    const webp = webpOf(await admitStickerAsset(gifOfFrames(4)));
    expect(imageOf(webp)).toEqual({ width: 1, height: 1, frames: 4, animated: true });
    const meta = await sharp(webp, { animated: true }).metadata();
    expect({ delay: meta.delay, loop: meta.loop }).toEqual({ delay: [20, 20, 20, 20], loop: 0 });
  });

  it('garde un WebP animé animé', async () => {
    expect(imageOf(webpOf(await admitStickerAsset(await webpOfFrames(6))))).toMatchObject({ frames: 6, animated: true });
  });

  it('compose un PNG animé image par image, avec ses durées', async () => {
    const apng = await apngOf({
      width: 16,
      height: 16,
      frames: [full(RED, { delay: [1, 10] }), full(GREEN, { delay: [2, 10] }), full(BLUE, { delay: [3, 10] })],
    });
    const webp = webpOf(await admitStickerAsset(apng));
    expect(imageOf(webp)).toEqual({ width: 16, height: 16, frames: 3, animated: true });
    expect((await sharp(webp, { animated: true }).metadata()).delay).toEqual([100, 200, 300]);
    const centres = await Promise.all([0, 1, 2].map((page) => pixelAt(webp, page, 8, 8)));
    [RED, GREEN, BLUE].forEach((colour, page) => expectNear(centres[page] ?? [], colour));
  });

  it('compose un PNG animé comme sa spécification : décalage, fusion, et la toile que chaque image laisse', async () => {
    const apng = await apngOf({
      width: 16,
      height: 16,
      frames: [
        full(RED),
        { width: 8, height: 8, x: 8, y: 8, rgba: [0, 0, 255, 128], blend: 1, dispose: 2 },
        { width: 8, height: 8, x: 0, y: 0, rgba: [0, 255, 0, 128], blend: 0, dispose: 1 },
        { width: 8, height: 8, x: 8, y: 0, rgba: [255, 255, 255, 255], blend: 1 },
      ],
    });
    const webp = webpOf(await admitStickerAsset(apng));
    expect(imageOf(webp)).toMatchObject({ width: 16, height: 16, frames: 4, animated: true });
    expectNear(await pixelAt(webp, 1, 12, 12), [127, 0, 128, 255]);
    expectNear(await pixelAt(webp, 1, 4, 4), RED);
    expectNear(await pixelAt(webp, 2, 4, 4), [0, 255, 0, 128]);
    expectNear(await pixelAt(webp, 2, 12, 12), RED);
    expect((await pixelAt(webp, 3, 4, 4))[3]).toBe(0);
    expectNear(await pixelAt(webp, 3, 12, 4), [255, 255, 255, 255]);
    expectNear(await pixelAt(webp, 3, 12, 12), RED);
  });

  it('rend un HEIC en WebP sans son EXIF ni son XMP, sa transparence gardée', async () => {
    const heic = readFileSync(join(__dirname, 'fixtures', 'disc-exif-xmp.heic'));
    expect(SECRETS.map((secret) => heic.includes(secret))).toEqual([true, true, true]);
    const webp = webpOf(await admitStickerAsset(heic));
    expect(imageOf(webp)).toEqual({ width: 40, height: 40, frames: 1, animated: false });
    expect(SECRETS.map((secret) => webp.includes(secret))).toEqual([false, false, false]);
    expect((await pixelAt(webp, 0, 0, 0))[3]).toBe(0);
    expectNear(await pixelAt(webp, 0, 20, 20), [230, 60, 40, 255], 16);
  });

  it('ne garde rien des métadonnées d’un JPEG, d’un PNG ou d’un WebP, ni leur profil de couleur', async () => {
    const exif = { IFD0: { Copyright: 'Meeshy secret GPS', ImageDescription: 'cache de cuisine' } };
    const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">secret</rdf:RDF></x:xmpmeta>';
    const picture = () => solid(64, 64, [200, 40, 90, 255]);
    const sources = await Promise.all([
      picture().jpeg().withExif(exif).withXmp(xmp).toBuffer(),
      picture().png().withExif(exif).withXmp(xmp).toBuffer(),
      picture().webp().withExif(exif).withXmp(xmp).toBuffer(),
    ]);
    expect(sources.map((source) => source.includes('Meeshy secret GPS'))).toEqual([true, true, true]);
    const webps = await Promise.all(sources.map(async (source) => webpOf(await admitStickerAsset(source))));
    expect(webps.map((webp) => SECRETS.some((secret) => webp.includes(secret)))).toEqual([false, false, false]);
    const profiled = await picture().png().withIccProfile('p3').toBuffer();
    expect((await sharp(profiled).metadata()).icc).toBeDefined();
    expect(imageOf(webpOf(await admitStickerAsset(profiled)))).toMatchObject({ width: 64, frames: 1 });
  });

  it('pèse une animation dont les images se confondent comme l’image fixe qu’elle devient', async () => {
    const frame = Buffer.from(Array.from({ length: 400 * 400 * 4 }, (_, index) => (index % 4 === 3 ? 255 : mixed(index))));
    const same = { width: 400, height: 400, pixels: frame };
    const webp = webpOf(await admitStickerAsset(await apngOf({ width: 400, height: 400, frames: [same, same, same] })));
    expect(imageOf(webp)).toEqual({ width: 400, height: 400, frames: 1, animated: false });
    expect(webp.length).toBeLessThanOrEqual(STICKER_WEBP_BOUNDS.maxStillBytes);
  });

  it('ne publie rien de ce qu’une transparence totale cache', async () => {
    const side = 64;
    const hiding = (secret: number) =>
      sharp(
        Buffer.alloc(side * side * 4).map((_, index) => {
          const pixel = index >> 2;
          if (pixel % side < side / 2) return index % 4 === 3 ? 255 : mixed(index);
          return index % 4 === 3 ? 0 : (pixel * secret + index) % 256;
        }),
        { raw: { width: side, height: side, channels: 4 } }
      )
        .png()
        .toBuffer();
    const [first, second] = [webpOf(await admitStickerAsset(await hiding(7))), webpOf(await admitStickerAsset(await hiding(13)))];
    expect(first.toString('latin1', 12, 16)).toBe('VP8X');
    expect(first.equals(second)).toBe(true);
  });

  it('rend les mêmes octets pour la même image, admise deux fois', async () => {
    const gradient = await sharp(noisePixels(48, 48), { raw: { width: 48, height: 48, channels: 3 } }).png().toBuffer();
    const [first, second] = await Promise.all([admitStickerAsset(gradient), admitStickerAsset(gradient)]);
    expect(webpOf(first).equals(webpOf(second))).toBe(true);
  });
});

describe('admitStickerAsset — une image que la porte refuse', () => {
  it('une image que même la qualité 40 ne fait pas tenir sous 100 Ko', async () => {
    const noise = await sharp(noisePixels(512, 512), { raw: { width: 512, height: 512, channels: 3 } }).png().toBuffer();
    const outcome = await admitStickerAsset(noise);
    expect(outcome).toMatchObject({ ok: false, format: 'webp', refusals: [{ reason: 'too-heavy', path: '', limit: STICKER_WEBP_BOUNDS.maxStillBytes }] });
    const [refusal] = outcome.ok === true ? [] : outcome.refusals;
    expect(Number(refusal?.found)).toBeGreaterThan(STICKER_WEBP_BOUNDS.maxStillBytes);
  });

  it('une animation de plus de dix secondes, avant d’être décodée', async () => {
    expect(await admitStickerAsset(gifOfFrames(501))).toEqual({
      ok: false,
      format: 'webp',
      refusals: [{ reason: 'too-long', path: '', found: 10_020, limit: STICKER_WEBP_BOUNDS.maxDurationMs }],
    });
  });

  it('plus d’images qu’un sticker n’en joue, sans les décoder', async () => {
    expect(await admitStickerAsset(gifOfFrames(STICKER_MAX_FRAMES + 1))).toEqual({
      ok: false,
      format: 'webp',
      refusals: [{ reason: 'too-complex', path: '', found: STICKER_MAX_FRAMES + 1, limit: STICKER_MAX_FRAMES }],
    });
  });

  it('un PNG animé dont le compte d’images ou la séquence se trompe', async () => {
    const frames = [full(RED), full(GREEN), full(BLUE)];
    const notAnImage = { ok: false, format: 'webp', refusals: [{ reason: 'not-an-image', path: '' }] };
    expect(await admitStickerAsset(await apngOf({ width: 16, height: 16, frames, declaredFrames: 4 }))).toEqual(notAnImage);
    expect(await admitStickerAsset(await apngOf({ width: 16, height: 16, frames, sequenceGap: true }))).toEqual(notAnImage);
    expect(await admitStickerAsset(await apngOf({ width: 16, height: 16, frames: [full(RED), { ...full(GREEN), x: 4 }] }))).toEqual(notAnImage);
  });

  it('des octets qui ont la signature d’une image et ne se décodent pas', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pas une image')]);
    expect(await admitStickerAsset(png)).toEqual({ ok: false, format: 'webp', refusals: [{ reason: 'not-an-image', path: '' }] });
  });
});

describe('admitStickerAsset — une conversion a son temps', () => {
  const timeout = { ok: false, format: 'webp', refusals: [{ reason: 'too-complex', path: '', found: 'timeout' }] };
  const within = (budgetMs: number) => stickerAssetGate({ image: (bytes) => convertToStickerWebp(bytes, { budgetMs }) });

  it('refuse une image dont le temps est passé avant le premier encodage', async () => {
    const png = await solid(64, 64, RED).png().toBuffer();
    expect(await within(0)(png)).toEqual(timeout);
  });

  it('arrête l’encodeur au bout de son temps, au lieu d’attendre qu’il finisse', async () => {
    const side = 512;
    const frames = 32;
    const noise = Buffer.alloc(side * side * 3 * frames).map((_, index) => mixed(index));
    const raw = { width: side, height: side * frames, channels: 3 as const, pageHeight: side };
    const source = await sharp(noise, { raw }).webp({ quality: 90, effort: 0, delay: Array.from({ length: frames }, () => 100), loop: 0 }).toBuffer();
    const started = Date.now();
    expect(await within(1_000)(source)).toEqual(timeout);
    expect(Date.now() - started).toBeLessThan(6_000);
  }, 30_000);
});

describe('admitStickerAsset — un HEIC est borné avant d’être décodé', () => {
  const box = (type: string, ...content: readonly Buffer[]): Buffer => {
    const body = Buffer.concat(content);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + body.length, 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, body]);
  };
  const fullBox = (type: string, ...content: readonly Buffer[]): Buffer => box(type, Buffer.alloc(4), ...content);
  const u32 = (value: number): Buffer => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value, 0);
    return bytes;
  };
  const ftyp = box('ftyp', Buffer.from('heic'), Buffer.alloc(4), Buffer.from('mif1heic'));
  /** `count` images, numérotées dès 1, chacune de la taille que dit leur seule propriété. */
  const declaring = (width: number, height: number, count: number): Buffer => {
    const associations = Buffer.from(Array.from({ length: count }, (_, index) => [0, index + 1, 1, 0x81]).flat());
    const ipma = fullBox('ipma', u32(count), associations);
    return Buffer.concat([ftyp, fullBox('meta', box('iprp', box('ipco', fullBox('ispe', u32(width), u32(height))), ipma))]);
  };

  it('refuse un HEIC dont une image annonce plus de pixels que la porte n’en décode', async () => {
    expect(await admitStickerAsset(declaring(7_000, 7_000, 1))).toEqual({
      ok: false,
      format: 'webp',
      refusals: [{ reason: 'too-complex', path: '', found: 49_000_000, limit: STICKER_MAX_INPUT_PIXELS }],
    });
  });

  it('refuse un HEIC dont les images annoncent ensemble plus du double', async () => {
    expect(await admitStickerAsset(declaring(6_000, 6_000, 3))).toEqual({
      ok: false,
      format: 'webp',
      refusals: [{ reason: 'too-complex', path: '', found: 108_000_000, limit: 2 * STICKER_MAX_INPUT_PIXELS }],
    });
  });

  it('refuse une séquence HEIC, que la porte n’anime pas', async () => {
    expect(await admitStickerAsset(Buffer.concat([ftyp, box('moov')]))).toEqual({
      ok: false,
      format: 'webp',
      refusals: [{ reason: 'unsupported', path: '', found: 'heic-sequence' }],
    });
  });

  it('refuse un HEIC qui porte plusieurs images, plutôt que de publier une autre image que celle qu’on voit', async () => {
    const heic = readFileSync(join(__dirname, 'fixtures', 'two-images.heic'));
    expect(await admitStickerAsset(heic)).toEqual({
      ok: false,
      format: 'webp',
      refusals: [{ reason: 'unsupported', path: '', found: 'heic-collection' }],
    });
  });

  it('refuse un HEIC dont les boîtes débordent', async () => {
    const overflowing = Buffer.concat([ftyp, u32(4096), Buffer.from('meta')]);
    expect(await admitStickerAsset(overflowing)).toEqual({ ok: false, format: 'webp', refusals: [{ reason: 'not-an-image', path: '' }] });
  });
});
