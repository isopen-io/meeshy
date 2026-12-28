/**
 * Une image lue octet par octet dans la passerelle ne coûte jamais plus que sa taille, et une structure qu'aucun
 * appareil n'écrit est refusée : elle ne sort ni avec ses métadonnées, ni tronquée en silence.
 */
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { crc32, deflateSync } from 'zlib';
import { stripExifFromImageBuffer } from '../ExifStrip';
import { stripMediaMetadataBuffer, stripStoredMediaMetadata } from '../media-metadata-strip';
import { ImageStructureLimitError } from '../metadata-strip/structure-limits';

const uint = (value: number, bytes: number): Buffer => {
  const out = Buffer.alloc(bytes);
  out.writeUIntBE(value, 0, bytes);
  return out;
};
const box = (type: string, body: Buffer): Buffer => Buffer.concat([uint(body.length + 8, 4), Buffer.from(type, 'latin1'), body]);

type Item = { readonly type: 'Exif' | 'mime'; readonly extents: readonly { readonly at: number; readonly length: number }[] };

/** Un HEIF dont `iloc` désigne `payload` ; `at` compte depuis le début du fichier. */
function heif(items: readonly Item[], payload: Buffer): { readonly file: Buffer; readonly payloadAt: number } {
  const write = (shift: number): Buffer => {
    const entries = items.map(({ type }, index) => box('infe', Buffer.concat([Buffer.from([2, 0, 0, 0]), uint(index + 1, 2), uint(0, 2), Buffer.from(type), Buffer.from([0])])));
    const located = items.map(({ extents }, index) => Buffer.concat([
      uint(index + 1, 2), uint(0, 2), uint(extents.length, 2),
      ...extents.map(({ at, length }) => Buffer.concat([uint(at + shift, 4), uint(length, 4)])),
    ]));
    return Buffer.concat([
      box('ftyp', Buffer.concat([Buffer.from('heic'), uint(0, 4), Buffer.from('heicmif1')])),
      box('meta', Buffer.concat([
        Buffer.alloc(4),
        box('iinf', Buffer.concat([Buffer.alloc(4), uint(items.length, 2), ...entries])),
        box('iloc', Buffer.concat([Buffer.alloc(4), uint(0x4400, 2), uint(items.length, 2), ...located])),
      ])),
    ]);
  };
  const payloadAt = write(0).length + 8;
  return { file: Buffer.concat([write(payloadAt), box('mdat', payload)]), payloadAt };
}

const SECRET = Buffer.from('GPS 48.8566,2.3522');
const one = (length: number) => ({ at: 0, length });
const times = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index));

/** Large : l'ancien code met plus de dix secondes sur ces mêmes octets. */
const QUICKLY_MS = 2_000;
async function quickly<T>(run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const result = await run();
  expect(Date.now() - started).toBeLessThan(QUICKLY_MS);
  return result;
}

describe('HEIF', () => {
  it('32 000 morceaux d’un même élément s’effacent en un passage', async () => {
    const { file } = heif([{ type: 'Exif', extents: times(32_000, () => one(SECRET.length)) }], SECRET);
    const stripped = await quickly(() => stripExifFromImageBuffer(file, 'image/heic'));
    expect([stripped.length, stripped.includes(SECRET)]).toEqual([file.length, false]);
  });

  it('des éléments qui se recouvrent tous s’effacent en un passage', async () => {
    const payload = Buffer.concat([SECRET, Buffer.alloc(4 * 1024 * 1024, 1)]);
    const { file } = heif(times(4_000, () => ({ type: 'mime' as const, extents: [one(payload.length)] })), payload);
    const stripped = await quickly(() => stripExifFromImageBuffer(file, 'image/heic'));
    expect(stripped.includes(SECRET)).toBe(false);
  });

  it('au-delà de tout fichier réel, l’image est refusée, jamais rendue avec ses métadonnées', async () => {
    const { file } = heif(times(3, () => ({ type: 'Exif' as const, extents: times(30_000, () => one(SECRET.length)) })), SECRET);
    await expect(stripExifFromImageBuffer(file, 'image/heic')).rejects.toBeInstanceOf(ImageStructureLimitError);
  });

  it('une boucle qui n’avance pas dans le fichier est refusée', async () => {
    const empty = Buffer.concat(times(5_000, () => Buffer.concat([uint(1, 2), uint(0, 2), uint(0xffff, 2)])));
    const file = Buffer.concat([
      box('ftyp', Buffer.from('heic')),
      box('meta', Buffer.concat([
        Buffer.alloc(4),
        box('iinf', Buffer.concat([Buffer.alloc(4), uint(1, 2), box('infe', Buffer.concat([Buffer.from([2, 0, 0, 0]), uint(1, 2), uint(0, 2), Buffer.from('Exif\0')]))])),
        box('iloc', Buffer.concat([Buffer.alloc(4), uint(0, 2), uint(5_000, 2), empty])),
      ])),
    ]);
    await expect(quickly(() => stripExifFromImageBuffer(file, 'image/heic').catch((error: unknown) => error))).resolves.toBeInstanceOf(ImageStructureLimitError);
  });

  it('70 000 boîtes avant les métadonnées ne les cachent pas : l’image est refusée', async () => {
    const { file } = heif([{ type: 'Exif', extents: [one(SECRET.length)] }], SECRET);
    const hidden = Buffer.concat([...times(70_000, () => box('free', Buffer.alloc(0))), file]);
    await expect(stripExifFromImageBuffer(hidden, 'image/heic')).rejects.toBeInstanceOf(ImageStructureLimitError);
  });

  it('un élément Exif démesuré est effacé sans être relu', async () => {
    const payload = Buffer.concat([uint(0, 4), Buffer.from('MM\0*'), SECRET, Buffer.alloc(300 * 1024, 1)]);
    const { file } = heif([{ type: 'Exif', extents: [one(payload.length)] }], payload);
    expect((await stripExifFromImageBuffer(file, 'image/heic')).includes(SECRET)).toBe(false);
  });
});

describe('PNG, JPEG, GIF, WebP', () => {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    return Buffer.concat([uint(data.length, 4), body, uint(crc32(body), 4)]);
  };
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
  const ihdr = chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]));
  const idat = chunk('IDAT', deflateSync(Buffer.alloc(2)));

  it('un PNG ne garde que son premier profil de couleur', async () => {
    const profile = chunk('iCCP', Buffer.concat([Buffer.from('a\0\0'), deflateSync(Buffer.alloc(4 * 1024 * 1024 - 1))]));
    const file = Buffer.concat([signature, ihdr, ...times(1_000, () => profile), idat, chunk('IEND', Buffer.alloc(0))]);
    const stripped = await quickly(() => stripExifFromImageBuffer(file, 'image/png'));
    expect(stripped.toString('latin1').split('iCCP')).toHaveLength(2);
  });

  it('un JPEG de plusieurs milliers de segments d’en-tête est refusé', async () => {
    const file = Buffer.concat([Buffer.from([0xff, 0xd8]), ...times(20_000, () => Buffer.from([0xff, 0xe1, 0, 2]))]);
    await expect(stripExifFromImageBuffer(file, 'image/jpeg')).rejects.toBeInstanceOf(ImageStructureLimitError);
  });

  it('un JPEG fait de marqueurs isolés est refusé', async () => {
    const file = Buffer.concat([Buffer.from([0xff, 0xd8]), ...times(20_000, () => Buffer.from([0xff, 0xd0]))]);
    await expect(stripExifFromImageBuffer(file, 'image/jpeg')).rejects.toBeInstanceOf(ImageStructureLimitError);
  });

  it('un WebP de centaines de milliers de blocs est refusé', async () => {
    const blocks = Buffer.concat(times(150_000, () => Buffer.concat([Buffer.from('ALPH'), Buffer.alloc(4)])));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(blocks.length + 4);
    await expect(stripExifFromImageBuffer(Buffer.concat([Buffer.from('RIFF'), size, Buffer.from('WEBP'), blocks]), 'image/webp'))
      .rejects.toBeInstanceOf(ImageStructureLimitError);
  });

  it('un GIF garde ses images et perd ses commentaires, quel que soit leur nombre', async () => {
    const head = Buffer.concat([Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0, 0, 0])]);
    const comment = Buffer.concat([Buffer.from([0x21, 0xfe, SECRET.length]), SECRET, Buffer.from([0])]);
    const image = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0]);
    const stripped = await stripExifFromImageBuffer(Buffer.concat([head, ...times(1_000, () => comment), image, Buffer.from([0x3b]), SECRET]), 'image/gif');
    expect(stripped).toEqual(Buffer.concat([head, image, Buffer.from([0x3b])]));
  });
});

describe('les portes d’envoi', () => {
  const forged = () => Buffer.concat([Buffer.from([0xff, 0xd8]), ...times(20_000, () => Buffer.from([0xff, 0xe1, 0, 2]))]);

  it('le tampon n’est pas rendu tel quel : le refus remonte, en 415', async () => {
    await expect(stripMediaMetadataBuffer({ buffer: forged(), mimeType: 'image/jpeg', fileName: 'a.jpg' }))
      .rejects.toMatchObject({ statusCode: 415, code: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('le fichier posé n’est pas gardé tel quel : le refus remonte aussi', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'limites-'));
    const filePath = path.join(dir, 'a.jpg');
    await fs.writeFile(filePath, forged());
    await expect(stripStoredMediaMetadata({ filePath, mimeType: 'image/jpeg' })).rejects.toBeInstanceOf(ImageStructureLimitError);
    await fs.rm(dir, { recursive: true });
  });
});
