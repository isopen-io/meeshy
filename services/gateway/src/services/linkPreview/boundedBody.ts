import { addAbortSignal, pipeline, type Readable } from 'node:stream';
import { constants, createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

export type BodyLimits = {
  readonly maxBytes: number;
  readonly overflow: 'truncate' | 'refuse';
  /** Marqueur ASCII en minuscules après lequel la lecture s'arrête. */
  readonly stopAfter?: string;
  readonly signal: AbortSignal;
};

const DECODERS: Readonly<Record<string, () => NodeJS.ReadWriteStream & Readable>> = {
  gzip: () => createGunzip({ finishFlush: constants.Z_SYNC_FLUSH }),
  'x-gzip': () => createGunzip({ finishFlush: constants.Z_SYNC_FLUSH }),
  deflate: () => createInflate({ finishFlush: constants.Z_SYNC_FLUSH }),
  br: () => createBrotliDecompress({ finishFlush: constants.BROTLI_OPERATION_FLUSH }),
};

const ignore = () => undefined;

async function* cappedAt(source: Readable, maxBytes: number): AsyncGenerator<Buffer> {
  let received = 0;
  for await (const chunk of source) {
    const bytes = Buffer.from(chunk as Uint8Array);
    received += bytes.length;
    if (received > maxBytes) throw new Error('compressed body over budget');
    yield bytes;
  }
}

function decodedStream(source: Readable, encoding: string | null, maxBytes: number): Readable | null {
  const name = (encoding ?? '').trim().toLowerCase();
  if (name === '' || name === 'identity') return source;
  const decoder = DECODERS[name]?.();
  if (decoder === undefined) return null;
  pipeline(cappedAt(source, maxBytes), decoder, ignore);
  return decoder;
}

/**
 * Lit un corps en comptant les octets DÉCOMPRESSÉS, et s'arrête dès la borne :
 * une bombe de décompression n'est jamais dépliée au-delà d'un bloc de plus. Les
 * octets compressés sont bornés aussi, pour un flux qui ne se déplierait en rien.
 * Un encodage inconnu ou empilé (`gzip, gzip`) est refusé.
 */
export async function readBounded(source: Readable, encoding: string | null, limits: BodyLimits): Promise<Buffer | null> {
  source.on('error', ignore);
  addAbortSignal(limits.signal, source);
  const stream = decodedStream(source, encoding, limits.maxBytes);
  if (stream === null) return null;
  if (stream !== source) {
    stream.on('error', ignore);
    addAbortSignal(limits.signal, stream);
  }

  const chunks: Buffer[] = [];
  let length = 0;
  let tail = '';
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk as Uint8Array);
    if (length + bytes.length > limits.maxBytes) {
      if (limits.overflow === 'refuse') return null;
      chunks.push(bytes.subarray(0, limits.maxBytes - length));
      break;
    }
    chunks.push(bytes);
    length += bytes.length;
    if (limits.stopAfter !== undefined) {
      const seen = tail + bytes.toString('latin1').toLowerCase();
      if (seen.includes(limits.stopAfter)) break;
      tail = seen.slice(-limits.stopAfter.length);
    }
  }
  return Buffer.concat(chunks);
}
