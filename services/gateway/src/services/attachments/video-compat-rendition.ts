/**
 * Le rendu H.264 de COMPATIBILITÉ d'une vidéo HEVC (#11261, défaut validé de
 * #11247).
 *
 * Un iPhone envoie du HEVC (Main10, HDR HLG ou PQ depuis #11290). iOS le lit ;
 * le web hors Safari et la coque Android ne le lisent pas toujours. Plutôt que
 * de réencoder l'original — une génération perdue, et le HDR d'iOS jeté —
 * la passerelle fabrique un rendu ADDITIONNEL :
 * - H.264 High, 1920 px au plus sur le grand côté (jamais agrandi), CRF 23,
 *   préréglage `medium`, `+faststart` pour la lecture progressive ;
 * - une source HDR (transfert `arib-std-b67` ou `smpte2084`) est MAPPÉE en
 *   SDR BT.709 8 bits (zscale linéaire → tonemap Hable → BT.709) et étiquetée
 *   BT.709 : sans ce mappage, le web l'afficherait délavée ;
 * - l'original n'est jamais touché, et c'est lui qu'iOS et la charge push
 *   continuent de servir.
 *
 * Gardé par `VIDEO_COMPAT_RENDITION=true` (posé en staging ; la production
 * attend que S2 ait chiffré le CPU, #9232) et borné par
 * `VIDEO_TRANSCODE_MAX_SYNC_BYTES` pendant la requête seulement (le worker
 * de médias rend une vidéo de toute taille, #12294). Un drapeau PROPRE, et non
 * `VIDEO_TRANSCODE` : celui-ci allume aussi le REMPLACEMENT d'une vidéo trop
 * lourde (720p CRF 26), une seconde génération que ce lot ne veut pas activer. Si l'image de la passerelle n'a pas le
 * filtre `zscale`, une source HDR n'a PAS de rendu — jamais un rendu délavé —
 * et le manque est journalisé. Un échec ne fait jamais échouer l'upload.
 */
import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import type { MediaRendition } from '@meeshy/shared/types/attachment';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { timeMediaStage } from '../metrics/mediaStageMetrics';
import { FFMPEG_DEFAULT_TIMEOUT_MS } from './ffmpeg-run.js';
import { withFfmpegPlace } from './ffmpeg-places';
import { mediaInput } from './media-input';

const logger = enhancedLogger.child({ module: 'video-compat-rendition' });

export const COMPAT_RENDITION_CRF = 23;
export const COMPAT_RENDITION_MAX_LONG_SIDE = 1920;
const HDR_TRANSFERS = new Set(['arib-std-b67', 'smpte2084']);
const HEVC_CODECS = new Set(['hevc', 'h265']);
const PROBE_TIMEOUT_MS = 15_000;
/**
 * Dans le worker, une seconde de vidéo s'accorde six secondes d'encodage : un
 * 4K HEVC HDR décodé, mappé puis réencodé en `medium` sur le serveur partagé
 * tourne bien au-dessous du temps réel. Les cinq minutes par défaut de
 * `runFfmpeg` tuaient l'encodage d'une longue vidéo, trois essais de suite, et
 * la pièce finissait `failed` après quinze minutes de CPU perdues (#12294).
 */
export const COMPAT_RENDITION_ENCODE_MS_PER_MEDIA_SECOND = 6_000;

export type VideoColourProbe = { readonly codec: string | null; readonly transfer: string | null };
export type CompatRenditionPlan = { readonly maxLongSide: number; readonly crf: number; readonly toneMap: boolean };


export function planCompatibilityRendition(probe: VideoColourProbe): CompatRenditionPlan | null {
  if (probe.codec === null || !HEVC_CODECS.has(probe.codec.toLowerCase())) return null;
  return { maxLongSide: COMPAT_RENDITION_MAX_LONG_SIDE, crf: COMPAT_RENDITION_CRF, toneMap: probe.transfer !== null && HDR_TRANSFERS.has(probe.transfer) };
}

const TONE_MAP_TO_BT709 = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';

/** Étiquette les IMAGES, que l'encodeur recopie quelle que soit la version de ffmpeg : depuis la 9, les seules options de sortie ne marquent plus le flux (#22793). */
const TAG_FRAMES_BT709 = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';

export function buildCompatibilityRenditionArgs(input: string, output: string, plan: CompatRenditionPlan): string[] {
  const L = plan.maxLongSide;
  const fit = `scale='if(gte(iw,ih),min(${L},iw),-2)':'if(gte(iw,ih),-2,min(${L},ih))',scale=trunc(iw/2)*2:trunc(ih/2)*2`;
  const filters = [...(plan.toneMap ? [TONE_MAP_TO_BT709] : []), fit, 'format=yuv420p', TAG_FRAMES_BT709].join(',');
  return [
    '-v', 'error',
    ...mediaInput(input),
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-map_metadata', '-1',
    '-vf', filters,
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-preset', 'medium',
    '-crf', String(plan.crf),
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-colorspace', 'bt709',
    '-color_range', 'tv',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    '-f', 'mp4',
    '-y', output,
  ];
}

export function compatRenditionPathFor(relPath: string): string {
  const ext = path.extname(relPath);
  return `${ext ? relPath.slice(0, relPath.length - ext.length) : relPath}_h264.mp4`;
}

function runProbe(args: readonly string[]): Promise<string | null> {
  return withFfmpegPlace(() => new Promise((resolve) => {
    const child = spawn('ffprobe', [...args], { timeout: PROBE_TIMEOUT_MS, killSignal: 'SIGKILL' });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 ? Buffer.concat(chunks).toString() : null));
  }));
}

export type VideoStream = { readonly codec_name?: string; readonly color_transfer?: string; readonly width?: number; readonly height?: number; readonly duration?: string };

async function probeVideo(file: string): Promise<VideoStream | null> {
  const out = await runProbe(['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,color_transfer,width,height,duration', '-of', 'json', ...mediaInput(file)]);
  if (out === null) return null;
  try {
    return (JSON.parse(out) as { streams?: VideoStream[] }).streams?.[0] ?? null;
  } catch {
    return null;
  }
}

const filterCache = new Map<string, Promise<boolean>>();

/** Le filtre ffmpeg est-il compilé dans CETTE image ? Lu une fois par processus. */
export function ffmpegHasFilter(name: string): Promise<boolean> {
  const cached = filterCache.get(name);
  if (cached) return cached;
  const probe = withFfmpegPlace(() => new Promise<boolean>((resolve) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-filters'], { timeout: PROBE_TIMEOUT_MS, killSignal: 'SIGKILL' });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString(); });
    child.on('error', () => resolve(false));
    child.on('close', () => resolve(new RegExp(`\\s${name}\\s`).test(out)));
  }));
  filterCache.set(name, probe);
  return probe;
}

export type CompatRenditionDeps = {
  readonly uploadBasePath: string;
  readonly runFfmpeg: (args: string[], timeoutMs?: number) => Promise<void>;
  readonly hasFilter?: (name: string) => Promise<boolean>;
  readonly probeVideo?: (file: string) => Promise<VideoStream | null>;
};

/**
 * `deferred` (le worker de médias, #12294) : le rendu se fait APRÈS la réponse
 * de l'upload, dans une file à un encodage à la fois — la borne
 * `VIDEO_TRANSCODE_MAX_SYNC_BYTES`, qui protège le temps de réponse d'une
 * requête, ne prive plus une vidéo lourde de son rendu.
 */
export type CompatRenditionOptions = { readonly strict?: boolean; readonly deferred?: boolean };

function deferredEncodeTimeout(stream: VideoStream | null): number {
  const seconds = Number(stream?.duration);
  if (!Number.isFinite(seconds) || seconds <= 0) return FFMPEG_DEFAULT_TIMEOUT_MS;
  return Math.max(FFMPEG_DEFAULT_TIMEOUT_MS, Math.ceil(seconds * COMPAT_RENDITION_ENCODE_MS_PER_MEDIA_SECOND));
}

function exceedsSyncBound(fileSize: number): boolean {
  const maxSync = Number(process.env.VIDEO_TRANSCODE_MAX_SYNC_BYTES || 200 * 1024 * 1024);
  return fileSize > maxSync;
}

export async function produceCompatibilityRendition(
  deps: CompatRenditionDeps,
  source: { readonly relPath: string; readonly fileSize: number },
  options: CompatRenditionOptions = {},
): Promise<MediaRendition | null> {
  if (process.env.VIDEO_COMPAT_RENDITION !== 'true') return null;
  if (options.deferred !== true && exceedsSyncBound(source.fileSize)) return null;

  const probe = deps.probeVideo ?? probeVideo;
  const inputAbs = path.join(deps.uploadBasePath, source.relPath);
  const stream = await probe(inputAbs);
  const plan = planCompatibilityRendition({ codec: stream?.codec_name ?? null, transfer: stream?.color_transfer ?? null });
  if (plan === null) return null;
  if (plan.toneMap && !(await (deps.hasFilter ?? ffmpegHasFilter)('zscale'))) {
    logger.warn('ffmpeg sans zscale : aucun rendu H.264 pour une vidéo HDR (il serait délavé)', { relPath: source.relPath });
    return null;
  }

  const outputRel = compatRenditionPathFor(source.relPath);
  const outputAbs = path.join(deps.uploadBasePath, outputRel);
  try {
    // #11257 — le rendu H.264 d'une vidéo HEVC est l'encodage qui reste au
    // serveur depuis #11261 : il est mesuré à l'étape `transcode`.
    await timeMediaStage('transcode', 'video', () => options.deferred === true
      ? deps.runFfmpeg(buildCompatibilityRenditionArgs(inputAbs, outputAbs, plan), deferredEncodeTimeout(stream))
      : deps.runFfmpeg(buildCompatibilityRenditionArgs(inputAbs, outputAbs, plan)));
    const [rendered, stat] = await Promise.all([probe(outputAbs), fs.stat(outputAbs)]);
    if (!rendered?.width || !rendered.height || stat.size === 0) throw new Error('rendu vide');
    return { codec: 'h264', mimeType: 'video/mp4', url: outputRel, width: rendered.width, height: rendered.height, size: stat.size };
  } catch (error) {
    logger.error('Rendu H.264 de compatibilité échoué, original servi seul', error as Error);
    await fs.unlink(outputAbs).catch(() => undefined);
    if (options.strict) throw error;
    return null;
  }
}
