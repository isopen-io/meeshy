/**
 * LE PORTAIL DES ACTIFS DE STICKER (#23143, #22860) : tout actif d'un pack, de Meeshy comme d'un tiers,
 * entre par `admitStickerAsset`, qui rend un `.lottie` réempaqueté ou un WebP réencodé, et son empreinte,
 * ou un refus motivé. Ici : le film, le reniflage des octets, la restriction de l'appelant, et le juge
 * qui garde la sortie de la porte des images.
 *
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import sharp from 'sharp';
import { STICKER_LIMITS } from '@meeshy/shared/types/sticker-definition';
import { STICKER_ASSET_FILM_ID, admitStickerAsset, stickerAssetGate, type StickerAssetOutcome } from '../stickerAssetGate';
import type { StickerWebpConversion } from '../stickerImage';
import { DOT_LOTTIE_READ_LIMITS } from '../dotLottie';
import { dotLottieOf, publishedFilm, publishedLayer, zipOf } from './zip-archive.fixtures';

const bytesOf = (value: unknown): Buffer => Buffer.from(JSON.stringify(value), 'utf8');
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** Les entrées d'un paquet, dépliées depuis son répertoire central. */
function entriesOf(zip: Buffer): readonly { readonly name: string; readonly content: string }[] {
  const end = zip.length - 22;
  const walk = (offset: number, left: number): readonly { readonly name: string; readonly content: string }[] => {
    if (left === 0) return [];
    const nameLength = zip.readUInt16LE(offset + 28);
    const local = zip.readUInt32LE(offset + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const content = inflateRawSync(zip.subarray(start, start + zip.readUInt32LE(offset + 20))).toString('utf8');
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    return [{ name, content }, ...walk(offset + 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32), left - 1)];
  };
  return walk(zip.readUInt32LE(end + 16), zip.readUInt16LE(end + 10));
}

const admittedBytes = (outcome: StickerAssetOutcome): Buffer => {
  if (outcome.ok === false) throw new Error(`refusé : ${JSON.stringify(outcome.refusals)}`);
  return outcome.asset.bytes;
};

const reasonsOf = (outcome: StickerAssetOutcome): readonly string[] => (outcome.ok === true ? [] : outcome.refusals.map((refusal) => refusal.reason));

describe('admitStickerAsset — un film publié', () => {
  it('rend un .lottie canonique, nommé par la porte, et l’empreinte de ses octets', async () => {
    const outcome = await admitStickerAsset(bytesOf(publishedFilm()));
    expect(outcome.ok && outcome.asset.format).toBe('lottie');
    const bytes = admittedBytes(outcome);
    expect(outcome.ok && outcome.asset.sha256).toBe(sha256(bytes));
    const entries = entriesOf(bytes);
    expect(entries.map((entry) => entry.name)).toEqual(['manifest.json', `animations/${STICKER_ASSET_FILM_ID}.json`]);
    expect(JSON.parse(entries[1]?.content ?? '')).toEqual({ ...publishedFilm(), nm: STICKER_ASSET_FILM_ID, layers: [{ ...publishedLayer(), nm: '' }] });
  });

  it('rend les mêmes octets pour le même film, quel que soit son emballage', async () => {
    const film = publishedFilm();
    const expected = admittedBytes(await admitStickerAsset(bytesOf(film)));
    const packagings = [
      Buffer.from(JSON.stringify(film, null, 2), 'utf8'),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytesOf(film)]),
      dotLottieOf(film, { id: 'chat.dodo' }),
      dotLottieOf(film, { folder: 'a' }),
      dotLottieOf(film, { method: 0 }),
      zipOf([{ name: 'animations/', data: '' }, { name: 'animations/x.json', data: JSON.stringify({ ...film, nm: 'autre nom' }) }]),
    ];
    const admitted = await Promise.all(packagings.map(async (packaging) => admittedBytes(await admitStickerAsset(packaging)).equals(expected)));
    expect(admitted).toEqual(packagings.map(() => true));
  });

  it('rend les mêmes octets pour la même entrée, admise deux fois', async () => {
    const archive = dotLottieOf(publishedFilm({ op: 60 }));
    const [first, second] = await Promise.all([admitStickerAsset(archive), admitStickerAsset(archive)]);
    expect(admittedBytes(first).equals(admittedBytes(second))).toBe(true);
  });

  describe('l’ombre de la découpe, que lottie-ios et lottie-android lisent par le nom de ses réglages (#23238)', () => {
    const CANONICAL = ['Shadow Color', 'Opacity', 'Direction', 'Distance', 'Softness', 'Shadow Only'];
    /** Les réglages relevés sur un film ombré du magasin officiel (`7c7486e7546c48b6.lottie`), nommés à la demande. */
    const shadowed = (names: readonly string[]) => {
      const control = (rank: number, ty: number, k: number | readonly number[]) => ({ ty, nm: names[rank] ?? '', ix: rank + 1, v: { a: 0, k } });
      const shadow = { ty: 25, nm: 'Drop Shadow', np: 8, ix: 1, en: 1, ef: [control(0, 2, [0.11, 0.098, 0.255, 1]), control(1, 0, 71.4), control(2, 0, 180), control(3, 0, 5.04), control(4, 0, 20.17), control(5, 7, 0)] };
      return publishedFilm({ nm: '', layers: [publishedLayer(), { ...publishedLayer(), ind: 2, nm: 'cut', ef: [shadow] }] });
    };
    /** Les noms du film gardé, dans l'ordre où il les écrit : le film, ses deux calques, l'effet, puis les six réglages. */
    const namesOf = (bytes: Buffer): readonly string[] => [...(entriesOf(bytes)[1]?.content ?? '').matchAll(/"nm":"([^"]*)"/g)].map((match) => match[1] ?? '');

    it('un film ombré de Meeshy ressort avec les six noms canoniques de ses réglages, et aucun autre nom', async () => {
      const bytes = admittedBytes(await admitStickerAsset(dotLottieOf(shadowed(CANONICAL), { id: STICKER_ASSET_FILM_ID })));
      expect(namesOf(bytes)).toEqual([STICKER_ASSET_FILM_ID, '', '', '', ...CANONICAL]);
    });

    it('un tiers qui les nomme autrement reçoit, rang pour rang, les mêmes noms, donc le même actif : les trois lecteurs dessinent la même ombre', async () => {
      const official = admittedBytes(await admitStickerAsset(dotLottieOf(shadowed(CANONICAL))));
      const renamed = admittedBytes(await admitStickerAsset(dotLottieOf(shadowed(['Couleur de l’ombre', 'Opacité', '', 'Softness', 'Distance', 'x'.repeat(80)]))));
      expect(namesOf(renamed)).toEqual([STICKER_ASSET_FILM_ID, '', '', '', ...CANONICAL]);
      expect(renamed.equals(official)).toBe(true);
    });
  });

  describe('les pièges d’un film hostile sont refusés', () => {
    it('une bombe de compression', async () => {
      const limit = DOT_LOTTIE_READ_LIMITS.maxFilmBytes;
      const outcome = await admitStickerAsset(zipOf([{ name: 'animations/essai.json', data: JSON.stringify(publishedFilm()), declaredSize: limit + 1 }]));
      expect(outcome).toEqual({
        ok: false,
        format: 'lottie',
        refusals: [{ reason: 'archive-too-large', path: 'animations/essai.json', found: limit + 1, limit }],
      });
    });

    it('une traversée de chemin', async () => {
      const outcome = await admitStickerAsset(zipOf([{ name: '../../animations/essai.json', data: JSON.stringify(publishedFilm()) }]));
      expect(outcome).toEqual({ ok: false, format: 'lottie', refusals: [{ reason: 'archive-unsafe-path', path: '../../animations/essai.json' }] });
    });

    it('une expression Lottie, qui est un script', async () => {
      const wiggly = { ...publishedLayer(), ks: { ...publishedLayer().ks, r: { a: 0, k: 0, x: 'wiggle(2, 30)' } } };
      const outcome = await admitStickerAsset(dotLottieOf(publishedFilm({ layers: [wiggly] })));
      expect(outcome).toMatchObject({ ok: false, format: 'lottie', refusals: [{ reason: 'expression', path: 'layers[0].ks.r' }] });
    });

    it('une image embarquée, dans le film ou dans l’archive', async () => {
      const embedded = [{ id: 'image_0', w: 8, h: 8, u: '', p: 'data:image/png;base64,iVBORw0KGgo=', e: 1 }];
      expect(reasonsOf(await admitStickerAsset(dotLottieOf(publishedFilm({ assets: embedded }))))).toEqual(['external-asset']);
      const archive = zipOf([
        { name: 'animations/essai.json', data: JSON.stringify(publishedFilm()) },
        { name: 'images/image_0.png', data: 'PNG' },
      ]);
      expect(reasonsOf(await admitStickerAsset(archive))).toEqual(['archive-embedded-image']);
    });

    it('une ressource externe', async () => {
      const remote = [{ id: 'image_0', w: 8, h: 8, u: 'https://example.invalid/', p: 'pixel.png', e: 0 }];
      expect(await admitStickerAsset(bytesOf(publishedFilm({ assets: remote })))).toMatchObject({
        ok: false,
        format: 'lottie',
        refusals: [{ reason: 'external-asset', path: 'assets', found: 1 }],
      });
    });

    it('un film à la toile du créateur, ou au repère de boucle du créateur : seul le profil de publication passe', async () => {
      expect(reasonsOf(await admitStickerAsset(bytesOf(publishedFilm({ w: 240, h: 240 }))))).toEqual(['frame']);
      const marked = publishedFilm({ op: 120, markers: [{ cm: 'boucle', tm: 30, dr: 90 }] });
      expect(reasonsOf(await admitStickerAsset(bytesOf(marked)))).toEqual(['marker']);
      expect(admittedBytes(await admitStickerAsset(bytesOf({ ...marked, markers: [{ cm: 'loop', tm: 30, dr: 90 }] }))).length).toBeGreaterThan(0);
    });
  });
});

describe('admitStickerAsset — les octets disent ce qu’ils sont', () => {
  const unused = {
    film: async () => {
      throw new Error('la porte des films ne devait pas être ouverte');
    },
    image: async (): Promise<StickerWebpConversion> => {
      throw new Error('la porte des images ne devait pas être ouverte');
    },
  };
  const blind = stickerAssetGate(unused);

  it('refuse des octets qui ne sont ni un film ni une image, sans ouvrir aucune porte', async () => {
    expect(await blind(Buffer.from('%PDF-1.7 pas un sticker'))).toEqual({ ok: false, format: null, refusals: [{ reason: 'unknown-format', path: '' }] });
    expect(await blind(Buffer.alloc(0))).toEqual({ ok: false, format: null, refusals: [{ reason: 'unknown-format', path: '' }] });
  });

  it('refuse une source plus lourde que la plus lourde admise, avant de la renifler', async () => {
    const heavy = Buffer.alloc(STICKER_LIMITS.maxSourceBytes + 1);
    expect(await blind(heavy)).toEqual({
      ok: false,
      format: null,
      refusals: [{ reason: 'too-heavy', path: '', found: STICKER_LIMITS.maxSourceBytes + 1, limit: STICKER_LIMITS.maxSourceBytes }],
    });
  });

  it('refuse, sans l’ouvrir, un actif d’un autre format que celui que l’appelant attend', async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } }).png().toBuffer();
    expect(await blind(dotLottieOf(publishedFilm()), { format: 'webp' })).toEqual({
      ok: false,
      format: 'lottie',
      refusals: [{ reason: 'unexpected-format', path: '', found: 'lottie' }],
    });
    expect(await blind(bytesOf(publishedFilm()), { format: 'webp' })).toMatchObject({ ok: false, refusals: [{ reason: 'unexpected-format' }] });
    expect(await blind(png, { format: 'lottie' })).toEqual({ ok: false, format: 'webp', refusals: [{ reason: 'unexpected-format', path: '', found: 'webp' }] });
  });
});

describe('admitStickerAsset — la sortie de la porte des images repasse au juge WebP', () => {
  const doorRendering = (bytes: Buffer) => stickerAssetGate({ image: async () => ({ ok: true, bytes }) });
  const source = () => sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 200, g: 40, b: 90, alpha: 0.5 } } });

  it('refuse une sortie qui garde son EXIF ou son XMP', async () => {
    const leaky = await source().webp().withExif({ IFD0: { Copyright: 'secret' } }).withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>').toBuffer();
    const outcome = await doorRendering(leaky)(await source().png().toBuffer());
    expect(outcome).toEqual({
      ok: false,
      format: 'webp',
      refusals: [
        { reason: 'metadata', path: '', found: 'EXIF' },
        { reason: 'metadata', path: '', found: 'XMP' },
      ],
    });
  });

  it('refuse une sortie plus grande que la toile', async () => {
    const wide = await sharp({ create: { width: 600, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).webp().toBuffer();
    expect(await doorRendering(wide)(await source().png().toBuffer())).toEqual({
      ok: false,
      format: 'webp',
      refusals: [{ reason: 'too-large', path: '', found: 600, limit: 512 }],
    });
  });

  it('relaie le refus motivé de la porte des images', async () => {
    const gate = stickerAssetGate({ image: async () => ({ ok: false, refusals: [{ reason: 'too-long', found: 12_000, limit: 10_000 }] }) });
    expect(await gate(await source().png().toBuffer())).toEqual({
      ok: false,
      format: 'webp',
      refusals: [{ reason: 'too-long', path: '', found: 12_000, limit: 10_000 }],
    });
  });

  it('rend l’empreinte des octets que le juge admet', async () => {
    const clean = await source().webp({ lossless: true }).toBuffer();
    const outcome = await doorRendering(clean)(await source().png().toBuffer());
    expect(outcome).toEqual({ ok: true, asset: { format: 'webp', bytes: clean, sha256: sha256(clean) } });
  });
});
