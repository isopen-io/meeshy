/**
 * LE PAQUET `.lottie` D'UN FILM DE STICKER DÉPOSÉ (#22860).
 *
 * Un créateur ne dépose pas un `.lottie` : il dépose le JSON de son film. La
 * passerelle le juge (`judgeStickerFilm`), puis écrit ELLE-MÊME le paquet que
 * les clients téléchargent. Elle n'ouvre donc jamais une archive venue d'un
 * inconnu, et un fichier gardé ne porte que ce qu'elle a jugé — c'est, pour un
 * film, ce que le ré-encodage est pour une image (`stickerImage.ts`).
 *
 * Le format est dotLottie, celui du catalogue
 * (`apps/web/scripts/sticker-lottie/dotlottie.ts`) : un zip qui porte
 * `manifest.json` et `animations/<id>.json`, que lottie-ios ouvre par
 * `DotLottieFile`. La date de chaque entrée est fixe : le même film donne les
 * mêmes octets, donc la même empreinte dans le magasin adressé.
 *
 * La compression part sur les fils de travail de Node (`deflateRaw`), jamais
 * sur la boucle d'événements : une proposition peut porter cent vingt films,
 * et la passerelle sert du temps réel pendant qu'elle les empaquette.
 */
import { promisify } from 'node:util';
import { deflateRaw } from 'node:zlib';

const deflate = promisify(deflateRaw);

const LOCAL_ENTRY = 0x04034b50;
const DIRECTORY_ENTRY = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const ZIP_VERSION = 20;
const DEFLATE = 8;
/** Le 1er janvier 1980, la plus petite date qu'un zip sache écrire. */
const FIXED_DATE = 0x0021;
const FILM_ID = /^[a-z0-9][a-z0-9.-]{0,95}$/;

const CRC_TABLE: readonly number[] = Array.from({ length: 256 }, (_, index) =>
  Array.from({ length: 8 }).reduce<number>((crc) => (crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1), index),
);

export const crc32 = (bytes: Uint8Array): number =>
  (bytes.reduce((crc, byte) => (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

type Entry = { readonly name: Buffer; readonly crc: number; readonly packed: Buffer; readonly size: number };

const u16 = (value: number): Buffer => {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
};

const u32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};

const entry = async (name: string, content: string): Promise<Entry> => {
  const bytes = Buffer.from(content, 'utf8');
  return { name: Buffer.from(name, 'utf8'), crc: crc32(bytes), packed: await deflate(bytes, { level: 9 }), size: bytes.length };
};

/** Ce que l'en-tête local et celui du répertoire disent tous les deux d'une entrée. */
const described = (file: Entry): readonly Buffer[] => [
  u16(0),
  u16(DEFLATE),
  u16(0),
  u16(FIXED_DATE),
  u32(file.crc),
  u32(file.packed.length),
  u32(file.size),
  u16(file.name.length),
  u16(0),
];

const localEntry = (file: Entry): Buffer => Buffer.concat([u32(LOCAL_ENTRY), u16(ZIP_VERSION), ...described(file), file.name, file.packed]);

const directoryEntry = (file: Entry, offset: number): Buffer =>
  Buffer.concat([u32(DIRECTORY_ENTRY), u16(ZIP_VERSION), u16(ZIP_VERSION), ...described(file), u16(0), u16(0), u16(0), u32(0), u32(offset), file.name]);

function zip(files: readonly Entry[]): Buffer {
  const locals = files.map(localEntry);
  const offsets = locals.map((_, index) => locals.slice(0, index).reduce((sum, local) => sum + local.length, 0));
  const directory = Buffer.concat(files.map((file, index) => directoryEntry(file, offsets[index] as number)));
  const body = Buffer.concat(locals);
  const end = Buffer.concat([u32(END_OF_DIRECTORY), u16(0), u16(0), u16(files.length), u16(files.length), u32(directory.length), u32(body.length), u16(0)]);
  return Buffer.concat([body, directory, end]);
}

/** Empaquette un film DÉJÀ JUGÉ. `id` nomme le film dans le paquet : `<pack>.<clé>`. */
export async function packDotLottie(o: { readonly id: string; readonly animation: unknown }): Promise<Buffer> {
  if (!FILM_ID.test(o.id)) throw new Error(`identifiant de film irrecevable : ${JSON.stringify(o.id.slice(0, 40))}`);
  const manifest = { version: '1', generator: 'meeshy/gateway', animations: [{ id: o.id }] };
  return zip(await Promise.all([entry('manifest.json', JSON.stringify(manifest)), entry(`animations/${o.id}.json`, JSON.stringify(o.animation))]));
}
