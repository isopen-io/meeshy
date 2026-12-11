/**
 * Des PNG animés écrits bloc par bloc (#23143) : sharp n'en écrit pas, et la porte des images les compose
 * elle-même. Chaque image est un aplat d'une couleur, posé là où son `fcTL` le dit ; la première porte les
 * `IDAT` et couvre la toile entière, les suivantes leurs `fdAT`.
 */
import { crc32 } from 'node:zlib';
import sharp from 'sharp';

export type Rgba = readonly [number, number, number, number];

export type ApngFrameSpec = {
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
  /** Un aplat de cette couleur, ou les pixels RVBA de l'image, ligne après ligne. */
  readonly rgba?: Rgba;
  readonly pixels?: Buffer;
  /** La durée, en fraction de seconde : numérateur, dénominateur. */
  readonly delay?: readonly [number, number];
  /** 0 : rien ; 1 : effacer sous l'image ; 2 : rendre la toile d'avant. */
  readonly dispose?: number;
  /** 0 : remplacer ce que l'image couvre ; 1 : la poser par-dessus. */
  readonly blend?: number;
};

export type ApngSpec = {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly ApngFrameSpec[];
  readonly plays?: number;
  /** Le nombre d'images que `acTL` annonce, à la place du vrai. */
  readonly declaredFrames?: number;
  /** Saute un numéro de séquence avant la dernière image. */
  readonly sequenceGap?: boolean;
};

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RGBA_8_BITS = 6;

const u32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};

const u16 = (value: number): Buffer => {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16BE(value);
  return bytes;
};

const chunk = (type: string, data: Buffer): Buffer => {
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  return Buffer.concat([u32(data.length), typed, u32(crc32(typed))]);
};

type Chunk = { readonly type: string; readonly data: Buffer };

const chunksOf = (png: Buffer, at = SIGNATURE.length): readonly Chunk[] => {
  if (at + 12 > png.length) return [];
  const length = png.readUInt32BE(at);
  return [{ type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + length) }, ...chunksOf(png, at + 12 + length)];
};

const pictureOf = (frame: ApngFrameSpec) => {
  if (frame.pixels !== undefined) return sharp(frame.pixels, { raw: { width: frame.width, height: frame.height, channels: 4 } });
  const [r, g, b, a] = frame.rgba ?? [0, 0, 0, 0];
  return sharp({ create: { width: frame.width, height: frame.height, channels: 4, background: { r, g, b, alpha: a / 255 } } });
};

/** Les données compressées d'une image, telles que sharp les range dans les `IDAT` d'un PNG RVBA de 8 bits. */
async function idatOf(frame: ApngFrameSpec): Promise<Buffer> {
  const png = await pictureOf(frame).png().toBuffer();
  const chunks = chunksOf(png);
  const header = chunks[0];
  if (header?.type !== 'IHDR' || header.data[8] !== 8 || header.data[9] !== RGBA_8_BITS) throw new Error('sharp n’a pas écrit un PNG RVBA de 8 bits');
  return Buffer.concat(chunks.filter((entry) => entry.type === 'IDAT').map((entry) => entry.data));
}

const frameControl = (frame: ApngFrameSpec, sequence: number): Buffer =>
  Buffer.concat([
    u32(sequence),
    u32(frame.width),
    u32(frame.height),
    u32(frame.x ?? 0),
    u32(frame.y ?? 0),
    u16(frame.delay?.[0] ?? 1),
    u16(frame.delay?.[1] ?? 10),
    Buffer.from([frame.dispose ?? 0, frame.blend ?? 0]),
  ]);

export async function apngOf(spec: ApngSpec): Promise<Buffer> {
  const data = await Promise.all(spec.frames.map(idatOf));
  const header = Buffer.concat([u32(spec.width), u32(spec.height), Buffer.from([8, RGBA_8_BITS, 0, 0, 0])]);
  const control = Buffer.concat([u32(spec.declaredFrames ?? spec.frames.length), u32(spec.plays ?? 0)]);
  const gap = (k: number): number => (spec.sequenceGap === true && k === spec.frames.length - 1 ? 1 : 0);
  const body = spec.frames.flatMap((frame, k) =>
    k === 0
      ? [chunk('fcTL', frameControl(frame, 0)), chunk('IDAT', data[0] as Buffer)]
      : [chunk('fcTL', frameControl(frame, 2 * k - 1 + gap(k))), chunk('fdAT', Buffer.concat([u32(2 * k + gap(k)), data[k] as Buffer]))]
  );
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('acTL', control), ...body, chunk('IEND', Buffer.alloc(0))]);
}
