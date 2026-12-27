/**
 * CE QUE ffprobe DIT D'UN FICHIER REÇU (#26415) : ses pistes, sa durée, son débit.
 *
 * La réponse se demande en JSON, se borne en taille et en temps, et chaque champ se
 * vérifie avant de servir. Un fichier que l'outil ne lit pas est un REJET, que
 * l'appelant traite ; un outil qui ne répond pas est arrêté.
 */
import { spawn } from 'child_process';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedTimeout } from '../../utils/guarded-timer';
import { withFfmpegPlace } from './ffmpeg-places';
import { mediaInput } from './media-input';

const logger = enhancedLogger.child({ module: 'media-probe' });

/** Un vrai fichier décrit ses pistes et ses étiquettes en quelques dizaines de Kio. */
const ANSWER_MAX_BYTES = 4 * 1024 * 1024;
const REASON_KEPT = 400;

export type ProbedStream = {
  readonly codec_type?: string;
  readonly codec_name?: string;
  readonly width?: number;
  readonly height?: number;
  readonly r_frame_rate?: string;
  readonly sample_rate?: number;
  readonly channels?: number;
  readonly bit_rate?: number;
  readonly tags: { readonly rotate?: number };
  readonly side_data_list: ReadonlyArray<{ readonly rotation?: number }>;
};

export type ProbedMedia = {
  readonly streams: readonly ProbedStream[];
  /** `duration` en SECONDES, `bit_rate` en bits par seconde. */
  readonly format: { readonly duration?: number; readonly bit_rate?: number };
};

type Row = Readonly<Record<string, unknown>>;

const rowOf = (value: unknown): Row => (typeof value === 'object' && value !== null ? (value as Row) : {});
const rowsOf = (value: unknown): readonly Row[] => (Array.isArray(value) ? value.map(rowOf) : []);
const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const numberOf = (value: unknown): number | undefined => {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const streamOf = (row: Row): ProbedStream => ({
  codec_type: textOf(row.codec_type),
  codec_name: textOf(row.codec_name),
  width: numberOf(row.width),
  height: numberOf(row.height),
  r_frame_rate: textOf(row.r_frame_rate),
  sample_rate: numberOf(row.sample_rate),
  channels: numberOf(row.channels),
  bit_rate: numberOf(row.bit_rate),
  tags: { rotate: numberOf(rowOf(row.tags).rotate) },
  side_data_list: rowsOf(row.side_data_list).map((side) => ({ rotation: numberOf(side.rotation) })),
});

export function probedMediaOf(answer: unknown): ProbedMedia {
  const { streams, format } = rowOf(answer);
  const { duration, bit_rate } = rowOf(format);
  return { streams: rowsOf(streams).map(streamOf), format: { duration: numberOf(duration), bit_rate: numberOf(bit_rate) } };
}

export function probeMedia(filePath: string, { timeoutMs, maxBytes = ANSWER_MAX_BYTES }: { readonly timeoutMs: number; readonly maxBytes?: number }): Promise<ProbedMedia> {
  return withFfmpegPlace(() => new Promise((resolve, reject) => {
    const child = spawn('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', ...mediaInput(filePath)], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let received = 0;
    let reason = '';
    const stop = (message: string): void => {
      child.kill('SIGKILL');
      reject(new Error(message));
    };
    const timer = guardedTimeout({ name: 'ffprobe-timeout', afterMs: timeoutMs, logger, run: () => stop(`ffprobe timeout after ${timeoutMs / 1000} seconds`) });

    child.stdout.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes) return stop('ffprobe answer too long');
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => { reason = (reason + chunk.toString()).slice(-REASON_KEPT); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`ffprobe exit ${code}: ${reason}`));
      try {
        resolve(probedMediaOf(JSON.parse(Buffer.concat(chunks).toString())));
      } catch (error) {
        reject(error);
      }
    });
  }));
}
