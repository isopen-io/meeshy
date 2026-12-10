/**
 * LE PAQUET `.lottie` D'UN FILM DE STICKER (#22860, #23143) : la passerelle l'ÉCRIT, et elle LIT celui
 * d'un inconnu sans se faire piéger.
 *
 * Le format est dotLottie, celui du catalogue
 * (`apps/web/scripts/sticker-lottie/dotlottie.ts`) : un zip qui porte
 * `manifest.json` et `animations/<id>.json`, que lottie-ios ouvre par
 * `DotLottieFile`.
 *
 * ## Écrire (`packDotLottie`)
 *
 * Un fichier gardé ne porte que ce que la passerelle a jugé : elle écrit
 * ELLE-MÊME le paquet que les clients téléchargent, depuis le film qu'elle
 * vient de réécrire. La date de chaque entrée est fixe et l'ordre aussi : le
 * même film donne les mêmes octets, donc la même empreinte dans le magasin
 * adressé.
 *
 * ## Lire (`readDotLottie`)
 *
 * Un tiers publie un `.lottie` (décision #23141, § 3). La passerelle n'en
 * garde que le FILM, qu'elle juge puis réempaquette ; rien d'autre de
 * l'archive ne lui survit. La lecture est stricte, et bornée avant d'allouer :
 *
 * - le poids de l'archive, puis son nombre d'entrées, se jugent avant tout
 *   parcours ;
 * - une entrée ne se déplie jamais au-delà du poids que son en-tête déclare,
 *   lui-même plafonné : une bombe s'arrête au premier octet de trop ;
 * - un chemin qui sort de l'archive ou s'y cache (`..`, `/`, `\`, `:`, un
 *   contrôle, un segment vide), un lien ou un fichier spécial, une entrée
 *   chiffrée ou d'une autre méthode que « rangée » ou deflate sont refusés ;
 * - l'archive ne porte qu'un film, un manifeste au plus, et les seuls
 *   dossiers du format. Une image embarquée et toute autre entrée sont
 *   refusées, comme deux entrées du même nom, que deux lecteurs ne liraient
 *   pas de la même façon ;
 * - l'en-tête local de chaque entrée redit exactement son en-tête central,
 *   et les entrées pavent l'archive de son premier octet au répertoire, sans
 *   trou ni chevauchement : aucun octet n'y est lu par un lecteur et ignoré
 *   par un autre ;
 * - la somme de contrôle de chaque entrée dépliée est vérifiée.
 *
 * La compression et la décompression partent sur les fils de travail de Node,
 * jamais sur la boucle d'événements. La somme de contrôle est celle de Node,
 * écrite en natif.
 */
import { promisify } from 'node:util';
import { crc32, deflateRaw, inflateRaw } from 'node:zlib';
import { PUBLICATION_STICKER_FILM_BOUNDS } from '@meeshy/shared/utils/sticker-film-format';

const deflate = promisify(deflateRaw);
const inflate = promisify(inflateRaw);

const LOCAL_ENTRY = 0x04034b50;
const DIRECTORY_ENTRY = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const DATA_DESCRIPTOR = 0x08074b50;
const ZIP_VERSION = 20;
const STORED = 0;
const DEFLATE = 8;
/** Le 1er janvier 1980, la plus petite date qu'un zip sache écrire. */
const FIXED_DATE = 0x0021;
const FILM_ID = /^[a-z0-9][a-z0-9.-]{0,95}$/;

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

/**
 * Empaquette un film DÉJÀ JUGÉ, tel que la passerelle vient de le réécrire.
 * `id` nomme le film dans le paquet : la clé de son sticker.
 */
export async function packDotLottie(o: { readonly id: string; readonly json: string }): Promise<Buffer> {
  if (!FILM_ID.test(o.id)) throw new Error(`identifiant de film irrecevable : ${JSON.stringify(o.id.slice(0, 40))}`);
  const manifest = { version: '1', generator: 'meeshy/gateway', animations: [{ id: o.id }] };
  return zip(await Promise.all([entry('manifest.json', JSON.stringify(manifest)), entry(`animations/${o.id}.json`, o.json)]));
}

// ── Lire le `.lottie` d'un inconnu ───────────────────────────────────────

export type DotLottieReadLimits = {
  /** Le poids de l'archive entière, jugé avant tout parcours. */
  readonly maxArchiveBytes: number;
  readonly maxEntries: number;
  /** Le poids DÉPLIÉ du manifeste. */
  readonly maxManifestBytes: number;
  /** Le poids DÉPLIÉ du film : celui du profil de publication. */
  readonly maxFilmBytes: number;
};

const MAX_FILM_BYTES = PUBLICATION_STICKER_FILM_BOUNDS.maxJsonBytes;
const MAX_MANIFEST_BYTES = 64 * 1024;

/** Un film et son manifeste rangés tels quels, leurs en-têtes et un commentaire d'archive tiennent dans le plafond de l'archive. */
export const DOT_LOTTIE_READ_LIMITS: DotLottieReadLimits = {
  maxArchiveBytes: MAX_FILM_BYTES + MAX_MANIFEST_BYTES + 128 * 1024,
  maxEntries: 8,
  maxManifestBytes: MAX_MANIFEST_BYTES,
  maxFilmBytes: MAX_FILM_BYTES,
};

export const DOT_LOTTIE_REFUSAL_REASONS = [
  'too-heavy',
  'archive-malformed',
  'archive-too-many-entries',
  'archive-unsafe-path',
  'archive-link',
  'archive-encrypted',
  'archive-too-large',
  'archive-duplicate-entry',
  'archive-embedded-image',
  'archive-unknown-entry',
  'archive-film-count',
  'archive-manifest',
] as const;

export type DotLottieRefusalReason = (typeof DOT_LOTTIE_REFUSAL_REASONS)[number];

export type DotLottieRefusal = {
  readonly reason: DotLottieRefusalReason;
  /** L'entrée en cause, par ses seuls caractères imprimables ; vide pour l'archive entière. */
  readonly path: string;
  readonly found?: number | string;
  readonly limit?: number;
};

export type DotLottieReading = { readonly ok: true; readonly film: Buffer } | { readonly ok: false; readonly refusal: DotLottieRefusal };

type EntryKind = 'manifest' | 'film' | 'folder' | 'image' | 'unknown';

type Central = {
  readonly name: Buffer;
  readonly text: string;
  readonly label: string;
  readonly kind: EntryKind;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly packedSize: number;
  readonly size: number;
  readonly external: number;
  readonly localOffset: number;
};

type Located = Central & { readonly dataStart: number; readonly dataEnd: number; readonly spanEnd: number };

type End = { readonly at: number; readonly entries: number; readonly directoryOffset: number; readonly directorySize: number };

class Refused {
  constructor(readonly refusal: DotLottieRefusal) {}
}

const END_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;
const MAX_LABEL = 80;
const ZIP64_COUNT = 0xffff;
const ZIP64_SIZE = 0xffffffff;
/** Chiffrement classique, chiffrement fort, répertoire chiffré. */
const ENCRYPTION_FLAGS = 0x0001 | 0x0040 | 0x2000;
const DESCRIPTOR_FLAG = 0x0008;
const FILE_TYPE = 0o170000;
const REGULAR_FILE = 0o100000;
const DIRECTORY = 0o040000;

const FILM_ENTRY = /^(?:animations|a)\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,95})\.json$/;
const FOLDERS: ReadonlySet<string> = new Set(['animations/', 'a/']);
const IMAGE_ENTRY = /^(?:images|i)\//;
const BYTE_ORDER_MARK = Buffer.from([0xef, 0xbb, 0xbf]);

const ARCHIVE = '';

const refusal = (reason: DotLottieRefusalReason, path: string, more: { readonly found?: number | string; readonly limit?: number } = {}): Refused =>
  new Refused({ reason, path, ...more });

const malformed = (path: string, found: string): Refused => refusal('archive-malformed', path, { found });

/** Une entrée se nomme par ses seuls octets ASCII imprimables, « ? » pour les autres, et jamais plus de quatre-vingts. */
const labelOf = (name: Buffer): string =>
  Array.from(name.subarray(0, MAX_LABEL), (byte) => (byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '?')).join('');

const kindOf = (text: string): EntryKind => {
  if (text === 'manifest.json') return 'manifest';
  if (FOLDERS.has(text)) return 'folder';
  if (FILM_ENTRY.test(text)) return 'film';
  return IMAGE_ENTRY.test(text) ? 'image' : 'unknown';
};

/** Un nom qui resterait dans l'archive une fois écrit : ni racine, ni remontée, ni séparateur ou lecteur d'un autre système, ni contrôle. */
function isSafePath(name: Buffer): boolean {
  if (name.length === 0 || name.some((byte) => byte < 0x20 || byte === 0x7f || byte === 0x5c || byte === 0x3a)) return false;
  const text = name.toString('latin1');
  if (text.startsWith('/')) return false;
  const segments = (text.endsWith('/') ? text.slice(0, -1) : text).split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** Le type de fichier Unix des attributs externes : un fichier ou un dossier, ou rien de dit. Un lien, un tube ou un périphérique est refusé. */
const isSpecialFile = (external: number): boolean => {
  const type = Math.floor(external / 0x10000) & FILE_TYPE;
  return type !== 0 && type !== REGULAR_FILE && type !== DIRECTORY;
};

/** La fin du répertoire : la dernière signature dont le commentaire finit exactement l'archive. */
function endOf(bytes: Buffer): End {
  const lowest = Math.max(0, bytes.length - END_SIZE - MAX_COMMENT);
  for (let at = bytes.length - END_SIZE; at >= lowest; at -= 1) {
    if (bytes.readUInt32LE(at) === END_OF_DIRECTORY && at + END_SIZE + bytes.readUInt16LE(at + 20) === bytes.length) {
      return { at, entries: bytes.readUInt16LE(at + 10), directoryOffset: bytes.readUInt32LE(at + 16), directorySize: bytes.readUInt32LE(at + 12) };
    }
  }
  throw malformed(ARCHIVE, 'end-of-directory');
}

/** Une archive d'un seul disque, sans ZIP64, dont le répertoire finit là où commence sa fin. */
function checkedEnd(bytes: Buffer, limits: DotLottieReadLimits): End {
  const end = endOf(bytes);
  const onDisk = bytes.readUInt16LE(end.at + 8);
  if (end.entries === ZIP64_COUNT || end.directoryOffset === ZIP64_SIZE || end.directorySize === ZIP64_SIZE) throw malformed(ARCHIVE, 'zip64');
  if (bytes.readUInt16LE(end.at + 4) !== 0 || bytes.readUInt16LE(end.at + 6) !== 0 || onDisk !== end.entries) throw malformed(ARCHIVE, 'disks');
  if (end.entries > limits.maxEntries) throw refusal('archive-too-many-entries', ARCHIVE, { found: end.entries, limit: limits.maxEntries });
  if (end.directoryOffset + end.directorySize !== end.at) throw malformed(ARCHIVE, 'directory');
  return end;
}

function centralAt(bytes: Buffer, at: number, stop: number): { readonly entry: Central; readonly next: number } {
  if (at + CENTRAL_SIZE > stop || bytes.readUInt32LE(at) !== DIRECTORY_ENTRY) throw malformed(ARCHIVE, 'directory');
  const nameLength = bytes.readUInt16LE(at + 28);
  const next = at + CENTRAL_SIZE + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  if (next > stop) throw malformed(ARCHIVE, 'directory');
  const name = Buffer.from(bytes.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength));
  const text = name.toString('latin1');
  const entry: Central = {
    name,
    text,
    label: labelOf(name),
    kind: kindOf(text),
    flags: bytes.readUInt16LE(at + 8),
    method: bytes.readUInt16LE(at + 10),
    crc: bytes.readUInt32LE(at + 16),
    packedSize: bytes.readUInt32LE(at + 20),
    size: bytes.readUInt32LE(at + 24),
    external: bytes.readUInt32LE(at + 38),
    localOffset: bytes.readUInt32LE(at + 42),
  };
  const zip64 = entry.packedSize === ZIP64_SIZE || entry.size === ZIP64_SIZE || entry.localOffset === ZIP64_SIZE;
  if (zip64 || bytes.readUInt16LE(at + 34) !== 0) throw malformed(entry.label, 'zip64');
  return { entry, next };
}

/** Le répertoire central entier : le compte annoncé d'entrées, qui le remplissent exactement. */
function directoryOf(bytes: Buffer, end: End): readonly Central[] {
  const stop = end.directoryOffset + end.directorySize;
  const read = Array.from({ length: end.entries }).reduce<{ readonly entries: readonly Central[]; readonly at: number }>(
    (walked) => {
      const { entry, next } = centralAt(bytes, walked.at, stop);
      return { entries: [...walked.entries, entry], at: next };
    },
    { entries: [], at: end.directoryOffset }
  );
  if (read.at !== stop) throw malformed(ARCHIVE, 'directory');
  return read.entries;
}

/** Le plafond déplié d'une entrée, selon ce qu'elle est : un dossier n'a pas de contenu. */
const ceilingOf = (kind: EntryKind, limits: DotLottieReadLimits): number => {
  if (kind === 'film') return limits.maxFilmBytes;
  return kind === 'manifest' ? limits.maxManifestBytes : 0;
};

/** Ce qu'une entrée est, jugé sur son seul en-tête central, avant d'en lire un octet. */
function checkEntry(entry: Central, limits: DotLottieReadLimits): void {
  if (!isSafePath(entry.name)) throw refusal('archive-unsafe-path', entry.label);
  if (isSpecialFile(entry.external)) throw refusal('archive-link', entry.label);
  if ((entry.flags & ENCRYPTION_FLAGS) !== 0) throw refusal('archive-encrypted', entry.label);
  if (entry.method !== STORED && entry.method !== DEFLATE) throw malformed(entry.label, `method ${entry.method}`);
  if (entry.kind === 'image') throw refusal('archive-embedded-image', entry.label);
  if (entry.kind === 'unknown') throw refusal('archive-unknown-entry', entry.label);
  if (entry.kind === 'folder' && entry.size !== 0) throw malformed(entry.label, 'folder');
  const ceiling = ceilingOf(entry.kind, limits);
  if (entry.size > ceiling) throw refusal('archive-too-large', entry.label, { found: entry.size, limit: ceiling });
}

/** Un seul film, et aucun nom deux fois. */
function checkSet(entries: readonly Central[]): void {
  const duplicate = entries.find((entry, index) => entries.findIndex((other) => other.text === entry.text) !== index);
  if (duplicate !== undefined) throw refusal('archive-duplicate-entry', duplicate.label);
  const films = entries.filter((entry) => entry.kind === 'film').length;
  if (films !== 1) throw refusal('archive-film-count', ARCHIVE, { found: films, limit: 1 });
}

/** Les champs que l'en-tête local répète : exactement ceux du répertoire, ou des zéros quand un descripteur les porte. */
const repeats = (local: number, central: number, described: boolean): boolean => local === central || (described && local === 0);

/** Le descripteur qui suit les octets d'une entrée qui le déclare : il redit la somme et les poids du répertoire. */
function descriptorEnd(bytes: Buffer, entry: Central, dataEnd: number, stop: number): number {
  const signed = dataEnd + 4 <= stop && bytes.readUInt32LE(dataEnd) === DATA_DESCRIPTOR;
  const fields = signed ? dataEnd + 4 : dataEnd;
  if (fields + 12 > stop) throw malformed(entry.label, 'descriptor');
  const told = [bytes.readUInt32LE(fields), bytes.readUInt32LE(fields + 4), bytes.readUInt32LE(fields + 8)];
  if (told[0] !== entry.crc || told[1] !== entry.packedSize || told[2] !== entry.size) throw malformed(entry.label, 'descriptor');
  return fields + 12;
}

/** L'en-tête local d'une entrée redit son en-tête central ; ses octets, et son descripteur, s'arrêtent avant le répertoire. */
function located(bytes: Buffer, entry: Central, stop: number): Located {
  const at = entry.localOffset;
  if (at + LOCAL_SIZE > stop || bytes.readUInt32LE(at) !== LOCAL_ENTRY) throw malformed(entry.label, 'local');
  const flags = bytes.readUInt16LE(at + 6);
  const nameLength = bytes.readUInt16LE(at + 26);
  const dataStart = at + LOCAL_SIZE + nameLength + bytes.readUInt16LE(at + 28);
  const described = (entry.flags & DESCRIPTOR_FLAG) !== 0;
  const sameHeader = flags === entry.flags && bytes.readUInt16LE(at + 8) === entry.method && dataStart <= stop;
  if (!sameHeader || !bytes.subarray(at + LOCAL_SIZE, at + LOCAL_SIZE + nameLength).equals(entry.name)) throw malformed(entry.label, 'local');
  const sizes = repeats(bytes.readUInt32LE(at + 14), entry.crc, described) && repeats(bytes.readUInt32LE(at + 18), entry.packedSize, described);
  if (!sizes || !repeats(bytes.readUInt32LE(at + 22), entry.size, described)) throw malformed(entry.label, 'local');
  const dataEnd = dataStart + entry.packedSize;
  if (dataEnd > stop) throw malformed(entry.label, 'local');
  return { ...entry, dataStart, dataEnd, spanEnd: described ? descriptorEnd(bytes, entry, dataEnd, stop) : dataEnd };
}

/** Les entrées pavent l'archive du premier octet au répertoire : ni préfixe, ni trou, ni chevauchement. */
function checkTiling(entries: readonly Located[], stop: number): void {
  const ordered = [...entries].sort((a, b) => a.localOffset - b.localOffset);
  const end = ordered.reduce((at, entry) => {
    if (entry.localOffset !== at) throw malformed(entry.label, 'layout');
    return entry.spanEnd;
  }, 0);
  if (end !== stop) throw malformed(ARCHIVE, 'layout');
}

/** Le contenu d'une entrée, déplié sans jamais dépasser le poids qu'elle déclare, et vérifié par sa somme de contrôle. */
async function contentOf(bytes: Buffer, entry: Located): Promise<Buffer> {
  const packed = bytes.subarray(entry.dataStart, entry.dataEnd);
  const content = entry.method === STORED ? packed : await inflate(packed, { maxOutputLength: Math.max(1, entry.size) }).catch(() => null);
  if (content === null || content.length !== entry.size) throw malformed(entry.label, 'size');
  if (crc32(content) !== entry.crc) throw malformed(entry.label, 'crc');
  return content;
}

const unmarked = (bytes: Buffer): Buffer => (bytes.subarray(0, 3).equals(BYTE_ORDER_MARK) ? bytes.subarray(3) : bytes);

const parsedJson = (bytes: Buffer): unknown => {
  try {
    return JSON.parse(unmarked(bytes).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
};

/** Le manifeste, s'il y en a un, nomme un seul film : celui de l'archive. */
function checkManifest(manifest: Buffer, film: Central): void {
  const read = parsedJson(manifest);
  const animations = typeof read === 'object' && read !== null && !Array.isArray(read) ? (read as Record<string, unknown>).animations : undefined;
  const first: unknown = Array.isArray(animations) && animations.length === 1 ? animations[0] : undefined;
  const id = typeof first === 'object' && first !== null ? (first as Record<string, unknown>).id : undefined;
  if (id !== FILM_ENTRY.exec(film.text)?.[1]) throw refusal('archive-manifest', 'manifest.json');
}

async function readOrRefuse(archive: Buffer, limits: DotLottieReadLimits): Promise<Buffer> {
  if (archive.length > limits.maxArchiveBytes) throw refusal('too-heavy', ARCHIVE, { found: archive.length, limit: limits.maxArchiveBytes });
  if (archive.length < END_SIZE) throw malformed(ARCHIVE, 'end-of-directory');
  const end = checkedEnd(archive, limits);
  const entries = directoryOf(archive, end);
  entries.forEach((entry) => checkEntry(entry, limits));
  checkSet(entries);
  const placed = entries.map((entry) => located(archive, entry, end.directoryOffset));
  checkTiling(placed, end.directoryOffset);
  const contents = await Promise.all(placed.map(async (entry) => ({ entry, content: await contentOf(archive, entry) })));
  const film = contents.find(({ entry }) => entry.kind === 'film');
  const manifest = contents.find(({ entry }) => entry.kind === 'manifest');
  if (film === undefined) throw refusal('archive-film-count', ARCHIVE, { found: 0, limit: 1 });
  if (manifest !== undefined) checkManifest(manifest.content, film.entry);
  return film.content;
}

/**
 * Le film d'un `.lottie` venu d'un inconnu, ou la raison de le refuser. Rend les octets du JSON de
 * l'animation tels que l'archive les range ; les juger reste l'affaire de la loi du format.
 */
export async function readDotLottie(archive: Buffer, limits: DotLottieReadLimits = DOT_LOTTIE_READ_LIMITS): Promise<DotLottieReading> {
  try {
    return { ok: true, film: await readOrRefuse(archive, limits) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, refusal: error.refusal };
    return { ok: false, refusal: { reason: 'archive-malformed', path: ARCHIVE, found: 'unreadable' } };
  }
}
