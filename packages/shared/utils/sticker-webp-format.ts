/**
 * LE FORMAT WEBP D'UN STICKER (#23143) — l'IMAGE d'un sticker, fixe ou animée,
 * avec sa transparence : bibliothèque de l'utilisateur, stickers du clavier,
 * packs matriciels de tiers, et les stickers du catalogue encore sans film.
 * Le même juge sert à Meeshy et aux tiers (décision #23141, § 3).
 *
 * ## Ce qu'il exige
 *
 * - **512 px de côté au plus**, sur la toile entière ;
 * - **100 Ko en fixe, 500 Ko en animé** (les plafonds de WhatsApp,
 *   1 Ko = 1 024 octets). Un fichier plus lourd que le plafond animé est
 *   refusé sans être parcouru ; une « animation » d'une seule image est une
 *   image fixe, et pèse comme elle ;
 * - **aucune métadonnée** : ni EXIF, ni XMP, ni profil ICC, ni bloc que le
 *   format ne nomme pas. Un fichier converti à l'ingestion n'en porte pas ;
 *   un fichier qui en porte n'a pas été converti.
 *
 * ## Ce qu'il lit, et rien d'autre
 *
 * Le conteneur RIFF (sa taille exacte, des blocs qui le remplissent sans
 * déborder, des octets de bourrage nuls) et les en-têtes de ses blocs :
 * `VP8 ` (image clé, signature, dimensions), `VP8L` (signature, version,
 * dimensions), `VP8X` (drapeaux, toile), `ALPH` (méthode de compression),
 * `ANIM` et `ANMF` (chaque image dans la toile, de la taille que son flux
 * déclare). Il ne décode aucun pixel : un flux abîmé derrière un en-tête sain
 * est l'affaire du décodeur qui l'ouvre, et des octets glissés dans un flux ne
 * se voient pas. C'est la conversion à l'ingestion qui rend un fichier propre ;
 * ce juge garde la porte de ce qui en sort.
 *
 * Une animation a les plafonds de WhatsApp, comme son poids : chaque image
 * dure 8 ms au moins, et le tout 10 s au plus. Le nombre d'images en découle.
 *
 * Plus strict que libwebp là où libwebp tolère : un octet après la fin du
 * RIFF, un bourrage non nul, un second flux dans la forme simple, une
 * transparence `ALPH` devant un flux sans perte, un en-tête `VP8X` qui n'a pas
 * dix octets. Chacun est `malformed`.
 *
 * Le travail est borné : chaque bloc est visité une fois, et un fichier n'en
 * porte pas plus que son poids ne le permet.
 */

export type StickerWebpBounds = {
  readonly maxSide: number;
  readonly maxStillBytes: number;
  readonly maxAnimatedBytes: number;
  /** La durée d'une image d'animation au moins, en millisecondes. */
  readonly minFrameDurationMs: number;
  /** La durée d'une animation au plus : la somme des durées de ses images. */
  readonly maxDurationMs: number;
};

export const STICKER_WEBP_BOUNDS: StickerWebpBounds = {
  maxSide: 512,
  maxStillBytes: 100 * 1024,
  maxAnimatedBytes: 500 * 1024,
  minFrameDurationMs: 8,
  maxDurationMs: 10_000,
};

export const STICKER_WEBP_REFUSAL_REASONS = ['malformed', 'too-large', 'too-heavy', 'too-long', 'frame-too-short', 'metadata', 'unknown-chunk'] as const;

export type StickerWebpRefusalReason = (typeof STICKER_WEBP_REFUSAL_REASONS)[number];

export type StickerWebpRefusal = {
  readonly reason: StickerWebpRefusalReason;
  readonly found?: number | string;
  readonly limit?: number;
};

export type StickerWebpImage = {
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  /** Plus d'une image : seule une animation qui en a plusieurs pèse au plafond animé. */
  readonly animated: boolean;
};

export type StickerWebpVerdict =
  | { readonly ok: true; readonly image: StickerWebpImage }
  | { readonly ok: false; readonly refusals: readonly StickerWebpRefusal[] };

type Chunk = { readonly fourcc: string; readonly start: number; readonly size: number };
type Size = { readonly width: number; readonly height: number };

/** Ce que la lecture a trouvé : la toile, ses images, et ce qui n'a rien à faire là. */
type Reading = {
  readonly canvas: Size;
  readonly frames: number;
  /** La durée de chaque image d'une animation, en millisecondes ; vide pour une image fixe. */
  readonly durations: readonly number[];
  readonly metadata: ReadonlySet<MetadataKind>;
  readonly stranger: string | null;
};

const METADATA = { ICCP: 'ICCP', EXIF: 'EXIF', 'XMP ': 'XMP' } as const;
type MetadataKind = (typeof METADATA)[keyof typeof METADATA];
/** L'ordre dans lequel les métadonnées se disent : celui de leurs drapeaux dans l'en-tête. */
const METADATA_ORDER: readonly MetadataKind[] = ['ICCP', 'EXIF', 'XMP'];
const METADATA_FLAGS: readonly (readonly [number, MetadataKind])[] = [
  [0x20, 'ICCP'],
  [0x08, 'EXIF'],
  [0x04, 'XMP'],
];
const ANIMATION_FLAG = 0x02;
const STRUCTURE: ReadonlySet<string> = new Set(['VP8X', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L']);

const malformed = (): StickerWebpVerdict => ({ ok: false, refusals: [{ reason: 'malformed' }] });

const u16 = (bytes: Uint8Array, at: number): number => bytes[at]! + bytes[at + 1]! * 0x100;
const u24 = (bytes: Uint8Array, at: number): number => u16(bytes, at) + bytes[at + 2]! * 0x10000;
const u32 = (bytes: Uint8Array, at: number): number => u24(bytes, at) + bytes[at + 3]! * 0x1000000;
const fourccAt = (bytes: Uint8Array, at: number): string => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);

/** Un bloc inconnu se nomme par ses octets ASCII imprimables, « ? » pour les autres, sans ses espaces de fin. */
const printable = (fourcc: string): string => fourcc.replace(/[^\x20-\x7e]/g, '?').replace(/ +$/, '');

/** Les blocs de `from` à `to`, qui les remplissent exactement ; `null` s'ils débordent ou si un bourrage n'est pas nul. */
function chunksOf(bytes: Uint8Array, from: number, to: number): readonly Chunk[] | null {
  const chunks: Chunk[] = [];
  for (let at = from; at < to; ) {
    if (to - at < 8) return null;
    const size = u32(bytes, at + 4);
    const end = at + 8 + size;
    const padded = end + (size % 2);
    if (padded > to || (padded > end && bytes[end] !== 0)) return null;
    chunks.push({ fourcc: fourccAt(bytes, at), start: at + 8, size });
    at = padded;
  }
  return chunks;
}

function vp8Size(bytes: Uint8Array, chunk: Chunk): Size | null {
  if (chunk.size < 10) return null;
  const at = chunk.start;
  const tag = u24(bytes, at);
  const keyFrame = tag % 2 === 0;
  const version = Math.floor(tag / 2) % 8;
  const shown = Math.floor(tag / 16) % 2 === 1;
  const partition = Math.floor(tag / 32);
  if (!keyFrame || version > 3 || !shown || partition >= chunk.size) return null;
  if (bytes[at + 3] !== 0x9d || bytes[at + 4] !== 0x01 || bytes[at + 5] !== 0x2a) return null;
  const width = u16(bytes, at + 6) % 0x4000;
  const height = u16(bytes, at + 8) % 0x4000;
  return width === 0 || height === 0 ? null : { width, height };
}

function vp8lSize(bytes: Uint8Array, chunk: Chunk): Size | null {
  if (chunk.size < 5 || bytes[chunk.start] !== 0x2f) return null;
  const bits = u32(bytes, chunk.start + 1);
  if (Math.floor(bits / 0x20000000) !== 0) return null;
  return { width: (bits % 0x4000) + 1, height: (Math.floor(bits / 0x4000) % 0x4000) + 1 };
}

/** L'en-tête d'une transparence : réservé nul, prétraitement 0 ou 1, compression 0 (aucune) ou 1 (sans perte). */
function alphaReadable(bytes: Uint8Array, chunk: Chunk): boolean {
  if (chunk.size < 1) return false;
  const header = bytes[chunk.start]!;
  return Math.floor(header / 64) === 0 && Math.floor(header / 16) % 4 <= 1 && header % 4 <= 1;
}

/** Une image : un flux sans perte, un flux avec perte, ou une transparence puis un flux avec perte. */
function imageOf(bytes: Uint8Array, chunks: readonly Chunk[]): Size | null {
  const [first, second] = chunks;
  if (first === undefined || chunks.length > 2) return null;
  if (second !== undefined) return first.fourcc === 'ALPH' && second.fourcc === 'VP8 ' && alphaReadable(bytes, first) ? vp8Size(bytes, second) : null;
  if (first.fourcc === 'VP8L') return vp8lSize(bytes, first);
  return first.fourcc === 'VP8 ' ? vp8Size(bytes, first) : null;
}

const sameSize = (a: Size, b: Size): boolean => a.width === b.width && a.height === b.height;

/** Ce qui n'est pas la structure de l'image : une métadonnée, ou un bloc que le format ne nomme pas. */
type Sorted = { readonly structure: readonly Chunk[]; readonly metadata: readonly MetadataKind[]; readonly strangers: readonly string[] };

const isMetadataTag = (fourcc: string): fourcc is keyof typeof METADATA => Object.prototype.hasOwnProperty.call(METADATA, fourcc);
const metadataOf = (fourcc: string): MetadataKind | undefined => (isMetadataTag(fourcc) ? METADATA[fourcc] : undefined);

function sortChunks(chunks: readonly Chunk[]): Sorted {
  return {
    structure: chunks.filter((chunk) => STRUCTURE.has(chunk.fourcc)),
    metadata: chunks.flatMap((chunk) => metadataOf(chunk.fourcc) ?? []),
    strangers: chunks.filter((chunk) => !STRUCTURE.has(chunk.fourcc) && metadataOf(chunk.fourcc) === undefined).map((chunk) => printable(chunk.fourcc)),
  };
}

type FrameReading = { readonly duration: number; readonly metadata: readonly MetadataKind[]; readonly strangers: readonly string[] };

/** Une image d'animation : sa place dans la toile, sa durée, puis son flux, de la taille que son en-tête déclare. */
function frameOf(bytes: Uint8Array, frame: Chunk, canvas: Size): FrameReading | null {
  if (frame.fourcc !== 'ANMF' || frame.size < 16) return null;
  const at = frame.start;
  const x = u24(bytes, at) * 2;
  const y = u24(bytes, at + 3) * 2;
  const size = { width: u24(bytes, at + 6) + 1, height: u24(bytes, at + 9) + 1 };
  if (x + size.width > canvas.width || y + size.height > canvas.height) return null;
  const inner = chunksOf(bytes, at + 16, at + frame.size);
  if (inner === null) return null;
  const sorted = sortChunks(inner);
  const image = imageOf(bytes, sorted.structure);
  return image !== null && sameSize(image, size) ? { duration: u24(bytes, at + 12), metadata: sorted.metadata, strangers: sorted.strangers } : null;
}

/** La forme étendue : l'en-tête `VP8X`, puis une image fixe, ou `ANIM` suivi de ses images. */
function extendedOf(bytes: Uint8Array, chunks: readonly Chunk[]): Reading | null {
  const [header, ...rest] = chunks;
  if (header === undefined || header.size !== 10) return null;
  const flags = bytes[header.start]!;
  const canvas = { width: u24(bytes, header.start + 4) + 1, height: u24(bytes, header.start + 7) + 1 };
  const sorted = sortChunks(rest);
  const flagged = METADATA_FLAGS.filter(([bit]) => Math.floor(flags / bit) % 2 === 1).map(([, kind]) => kind);
  const declared = [...flagged, ...sorted.metadata];
  if (Math.floor(flags / ANIMATION_FLAG) % 2 === 0) {
    const image = imageOf(bytes, sorted.structure);
    if (image === null || !sameSize(image, canvas)) return null;
    return { canvas, frames: 1, durations: [], metadata: new Set(declared), stranger: sorted.strangers[0] ?? null };
  }
  const [anim, ...frames] = sorted.structure;
  if (anim?.fourcc !== 'ANIM' || anim.size !== 6 || frames.length === 0) return null;
  const read = frames.map((frame) => frameOf(bytes, frame, canvas));
  if (read.some((frame) => frame === null)) return null;
  const inner = read.filter((frame): frame is FrameReading => frame !== null);
  return {
    canvas,
    frames: frames.length,
    durations: inner.map((frame) => frame.duration),
    metadata: new Set([...declared, ...inner.flatMap((frame) => frame.metadata)]),
    stranger: firstStranger(rest, inner),
  };
}

/** Le premier bloc inconnu dans l'ordre du fichier : ceux d'une image d'animation comptent à la place de cette image. */
function firstStranger(chunks: readonly Chunk[], frames: readonly FrameReading[]): string | null {
  const queue = [...frames];
  const inOrder = chunks.flatMap((chunk) => {
    if (chunk.fourcc === 'ANMF') return queue.shift()?.strangers ?? [];
    return STRUCTURE.has(chunk.fourcc) || metadataOf(chunk.fourcc) !== undefined ? [] : [printable(chunk.fourcc)];
  });
  return inOrder[0] ?? null;
}

/** Le fichier entier : `RIFF`, sa taille exacte, `WEBP`, puis la forme simple (un seul flux) ou la forme étendue. */
function readWebp(bytes: Uint8Array): Reading | null {
  if (bytes.length < 20 || fourccAt(bytes, 0) !== 'RIFF' || fourccAt(bytes, 8) !== 'WEBP') return null;
  if (u32(bytes, 4) + 8 !== bytes.length) return null;
  const chunks = chunksOf(bytes, 12, bytes.length);
  const first = chunks?.[0];
  if (chunks === null || first === undefined) return null;
  if (first.fourcc === 'VP8X') return extendedOf(bytes, chunks);
  const image = imageOf(bytes, chunks);
  return image === null || first.fourcc === 'ALPH' ? null : { canvas: image, frames: 1, durations: [], metadata: new Set(), stranger: null };
}

/** La durée d'une animation de plus d'une image, et sa plus brève image : une image fixe n'a ni l'une ni l'autre. */
function timingRefusals(reading: Reading, bounds: StickerWebpBounds): readonly StickerWebpRefusal[] {
  if (reading.frames < 2) return [];
  const total = reading.durations.reduce((sum, duration) => sum + duration, 0);
  const shortest = reading.durations.reduce((least, duration) => Math.min(least, duration), Number.POSITIVE_INFINITY);
  return [
    ...(total > bounds.maxDurationMs ? [{ reason: 'too-long' as const, found: total, limit: bounds.maxDurationMs }] : []),
    ...(shortest < bounds.minFrameDurationMs ? [{ reason: 'frame-too-short' as const, found: shortest, limit: bounds.minFrameDurationMs }] : []),
  ];
}

/**
 * Cette image a-t-elle le droit d'être un sticker ? Rend sa toile et son
 * nombre d'images, ou ses refus : `malformed` seul quand le fichier ne se lit
 * pas ; sinon, dans cet ordre, `too-large`, `too-heavy`, `too-long`,
 * `frame-too-short`, `metadata` (ICCP, EXIF, XMP) et le premier
 * `unknown-chunk`.
 */
export function judgeStickerWebp(bytes: Uint8Array, bounds: StickerWebpBounds = STICKER_WEBP_BOUNDS): StickerWebpVerdict {
  const ceiling = Math.max(bounds.maxStillBytes, bounds.maxAnimatedBytes);
  if (bytes.length > ceiling) return { ok: false, refusals: [{ reason: 'too-heavy', found: bytes.length, limit: ceiling }] };
  const reading = readWebp(bytes);
  if (reading === null) return malformed();
  const animated = reading.frames > 1;
  const side = Math.max(reading.canvas.width, reading.canvas.height);
  const weightLimit = animated ? bounds.maxAnimatedBytes : bounds.maxStillBytes;
  const refusals: readonly StickerWebpRefusal[] = [
    ...(side > bounds.maxSide ? [{ reason: 'too-large' as const, found: side, limit: bounds.maxSide }] : []),
    ...(bytes.length > weightLimit ? [{ reason: 'too-heavy' as const, found: bytes.length, limit: weightLimit }] : []),
    ...timingRefusals(reading, bounds),
    ...METADATA_ORDER.filter((kind) => reading.metadata.has(kind)).map((kind) => ({ reason: 'metadata' as const, found: kind })),
    ...(reading.stranger === null ? [] : [{ reason: 'unknown-chunk' as const, found: reading.stranger }]),
  ];
  if (refusals.length > 0) return { ok: false, refusals };
  return { ok: true, image: { width: reading.canvas.width, height: reading.canvas.height, frames: reading.frames, animated } };
}
