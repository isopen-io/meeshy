/**
 * Des archives zip écrites octet par octet, saines ou piégées, pour la porte des actifs de sticker (#23143).
 *
 * Le témoin ne demande pas à la porte d'écrire ses propres pièges : chaque en-tête se compose ici, et chaque
 * champ qu'un attaquant contrôle se force par une option (nom local, taille déclarée, attributs, drapeaux).
 */
import { crc32, deflateRawSync } from 'node:zlib';

export type ZipEntrySpec = {
  readonly name: string;
  readonly data?: Buffer | string;
  /** 0 : rangé tel quel ; 8 : deflate (par défaut). */
  readonly method?: number;
  readonly flags?: number;
  readonly localFlags?: number;
  readonly localName?: string;
  /** L'octet haut dit le système qui a écrit l'entrée : 3 pour Unix. */
  readonly madeBy?: number;
  readonly externalAttributes?: number;
  readonly declaredSize?: number;
  readonly declaredCrc?: number;
  /** Les octets rangés, à la place de ceux que la méthode produirait. */
  readonly packed?: Buffer;
  /** Écrit un descripteur de données après les octets (drapeau 3), et des zéros dans l'en-tête local. */
  readonly descriptor?: boolean;
};

export type ZipSpec = {
  readonly prefix?: Buffer;
  readonly trailing?: Buffer;
  readonly comment?: string;
  readonly declaredEntries?: number;
  readonly zip64?: boolean;
};

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const DESCRIPTOR = 0x08074b50;
const REGULAR_FILE = 0o100644 * 0x10000;
const UNIX_ZIP_20 = 0x0314;

const u16 = (value: number): Buffer => {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
};

const u32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value >>> 0);
  return bytes;
};

type Written = { readonly local: Buffer; readonly central: (offset: number) => Buffer };

function written(entry: ZipEntrySpec): Written {
  const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '', 'utf8');
  const method = entry.method ?? 8;
  const packed = entry.packed ?? (method === 0 ? data : deflateRawSync(data, { level: 9 }));
  const crc = entry.declaredCrc ?? crc32(data);
  const size = entry.declaredSize ?? data.length;
  const flags = (entry.flags ?? 0) | (entry.descriptor ? 0x08 : 0);
  const name = Buffer.from(entry.name, 'utf8');
  const localName = Buffer.from(entry.localName ?? entry.name, 'utf8');
  const sizes = (zeroed: boolean): readonly Buffer[] => (zeroed ? [u32(0), u32(0), u32(0)] : [u32(crc), u32(packed.length), u32(size)]);
  const descriptor = entry.descriptor ? Buffer.concat([u32(DESCRIPTOR), u32(crc), u32(packed.length), u32(size)]) : Buffer.alloc(0);
  const local = Buffer.concat([
    u32(LOCAL),
    u16(20),
    u16(entry.localFlags ?? flags),
    u16(method),
    u16(0),
    u16(0x0021),
    ...sizes(entry.descriptor === true),
    u16(localName.length),
    u16(0),
    localName,
    packed,
    descriptor,
  ]);
  const central = (offset: number): Buffer =>
    Buffer.concat([
      u32(CENTRAL),
      u16(entry.madeBy ?? UNIX_ZIP_20),
      u16(20),
      u16(flags),
      u16(method),
      u16(0),
      u16(0x0021),
      ...sizes(false),
      u16(name.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(entry.externalAttributes ?? REGULAR_FILE),
      u32(offset),
      name,
    ]);
  return { local, central };
}

/** Une archive : ses entrées dans l'ordre, puis le répertoire central et sa fin. */
export function zipOf(entries: readonly ZipEntrySpec[], spec: ZipSpec = {}): Buffer {
  const prefix = spec.prefix ?? Buffer.alloc(0);
  const parts = entries.map(written);
  const offsets = parts.map((_, index) => prefix.length + parts.slice(0, index).reduce((sum, part) => sum + part.local.length, 0));
  const body = Buffer.concat([prefix, ...parts.map((part) => part.local)]);
  const directory = Buffer.concat(parts.map((part, index) => part.central(offsets[index] as number)));
  const comment = Buffer.from(spec.comment ?? '', 'utf8');
  const count = spec.declaredEntries ?? entries.length;
  const end = Buffer.concat([
    u32(END),
    u16(0),
    u16(0),
    u16(spec.zip64 ? 0xffff : count),
    u16(spec.zip64 ? 0xffff : count),
    u32(directory.length),
    u32(spec.zip64 ? 0xffffffff : body.length),
    u16(comment.length),
    comment,
  ]);
  return Buffer.concat([body, directory, end, spec.trailing ?? Buffer.alloc(0)]);
}

/** Le film d'un sticker publié, minimal et admis : un disque, sur la toile de 512. */
const fixed = (k: number | readonly number[]) => ({ a: 0, k });
const still = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
const disc = { ty: 'gr', it: [{ ty: 'el', p: fixed([256, 256]), s: fixed([160, 160]) }, { ty: 'fl', c: fixed([1, 0.4, 0.2, 1]), o: fixed(100), r: 1 }, still] };

export const publishedLayer = (shapes: readonly unknown[] = [disc]) => ({
  ddd: 0,
  ind: 1,
  ty: 4,
  nm: 'art',
  sr: 1,
  ip: 0,
  op: 90,
  st: 0,
  bm: 0,
  ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
  shapes,
});

export const publishedFilm = (over: Record<string, unknown> = {}) => ({
  v: '5.12.0',
  fr: 30,
  ip: 0,
  op: 90,
  w: 512,
  h: 512,
  nm: 'essai',
  ddd: 0,
  assets: [],
  layers: [publishedLayer()],
  ...over,
});

/** Un `.lottie` comme les outils l'écrivent : un manifeste qui nomme le film, puis le film. */
export const dotLottieOf = (film: unknown, o: { readonly id?: string; readonly folder?: string; readonly method?: number } = {}): Buffer => {
  const id = o.id ?? 'essai';
  return zipOf([
    { name: 'manifest.json', data: JSON.stringify({ version: '1', animations: [{ id }] }), method: o.method },
    { name: `${o.folder ?? 'animations'}/${id}.json`, data: JSON.stringify(film), method: o.method },
  ]);
};
