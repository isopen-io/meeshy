import { inflateRawSync } from 'node:zlib';
import { STICKER_FILM_PACKAGE_GENERATOR, packStickerFilm } from '@meeshy/shared/utils/sticker-film-package';
import { packDotLottie } from '../dotLottie';

type Entry = { readonly name: string; readonly bytes: Buffer; readonly crc: number; readonly method: number; readonly date: number; readonly time: number };

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;

function entriesOf(zip: Buffer): readonly Entry[] {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(END_OF_DIRECTORY);
  const count = zip.readUInt16LE(end + 10);
  const walk = (offset: number, left: number): readonly Entry[] => {
    if (left === 0) return [];
    expect(zip.readUInt32LE(offset)).toBe(DIRECTORY_ENTRY);
    const nameLength = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    const local = zip.readUInt32LE(offset + 42);
    expect(zip.readUInt32LE(local)).toBe(LOCAL_ENTRY);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const packed = zip.subarray(start, start + zip.readUInt32LE(offset + 20));
    const entry: Entry = {
      name,
      bytes: inflateRawSync(packed),
      crc: zip.readUInt32LE(offset + 16),
      method: zip.readUInt16LE(offset + 10),
      time: zip.readUInt16LE(offset + 12),
      date: zip.readUInt16LE(offset + 14),
    };
    expect(entry.bytes.length).toBe(zip.readUInt32LE(offset + 24));
    return [entry, ...walk(offset + 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32), left - 1)];
  };
  return walk(zip.readUInt32LE(end + 16), count);
}

const animation = { v: '5.12.0', fr: 30, ip: 0, op: 90, w: 240, h: 240, nm: 'essai', ddd: 0, assets: [], layers: [] };
const json = JSON.stringify(animation);

/** Un CRC-32 écrit à part de celui du paquet : le témoin ne compare pas le module à lui-même. */
const CRC_TABLE: readonly number[] = Array.from({ length: 256 }, (_, index) =>
  Array.from({ length: 8 }).reduce<number>((crc) => (crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1), index),
);
const crc32 = (bytes: Uint8Array): number =>
  (bytes.reduce((crc, byte) => (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

describe('packDotLottie — le paquet .lottie qu’écrit la passerelle (#22860)', () => {
  it('porte un manifeste et un film, et rien d’autre', async () => {
    const entries = entriesOf(await packDotLottie({ id: 'chats.dodo', json }));
    expect(entries.map((entry) => entry.name)).toEqual(['manifest.json', 'animations/chats.dodo.json']);
    expect(JSON.parse(entries[0]?.bytes.toString('utf8') ?? '')).toEqual({ version: '1', generator: STICKER_FILM_PACKAGE_GENERATOR, animations: [{ id: 'chats.dodo' }] });
    expect(entries[1]?.bytes.toString('utf8')).toBe(json);
  });

  it('annonce pour chaque entrée le CRC de ses octets dépliés, en deflate', async () => {
    const entries = entriesOf(await packDotLottie({ id: 'chats.dodo', json }));
    expect(entries.every((entry) => entry.crc === crc32(entry.bytes) && entry.method === 8)).toBe(true);
  });

  it('écrit les mêmes octets pour le même film : sa date est fixe', async () => {
    const first = await packDotLottie({ id: 'chats.dodo', json });
    expect((await packDotLottie({ id: 'chats.dodo', json })).equals(first)).toBe(true);
    expect(entriesOf(first).map((entry) => [entry.date, entry.time])).toEqual([[0x0021, 0], [0x0021, 0]]);
  });

  it('écrit, octet pour octet, le paquet de l’écrivain partagé : un film de Meeshy rangé par la conversion et le même film admis par la passerelle ont la même adresse (#23144)', async () => {
    const shared = Buffer.from(packStickerFilm({ id: 'chats.dodo', json }));
    expect((await packDotLottie({ id: 'chats.dodo', json })).equals(shared)).toBe(true);
  });

  it('réduit le poids d’un film répétitif', async () => {
    const heavy = { ...animation, layers: Array.from({ length: 400 }, () => ({ ty: 4, nm: 'art', ks: { o: { a: 0, k: 100 } } })) };
    expect((await packDotLottie({ id: 'chats.dodo', json: JSON.stringify(heavy) })).length).toBeLessThan(JSON.stringify(heavy).length / 10);
  });

  it.each(['../evil', 'a/b', 'A', '', '.cache', 'x'.repeat(97)])('refuse l’identifiant « %s », qui ne peut pas nommer un fichier du paquet', async (id) => {
    await expect(packDotLottie({ id, json })).rejects.toThrow(/identifiant/);
  });
});
