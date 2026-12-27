/**
 * La variante AVIF d'une photo HDR reste HDR (#12290, verdict #11247 : « HDR
 * conservé »).
 *
 * sharp 0.35 (libvips 8.18) sait APPLIQUER une carte de gain (`withGainMap`)
 * mais n'écrit qu'un AVIF sans boîte `colr` : ni étiquette BT.2100, ni carte
 * de gain AVIF. Un AVIF tiré d'une photo HDR par sharp serait donc SDR.
 *
 * Ici : sharp rend l'image HDR en flottants LINÉAIRES (1,0 = blanc SDR,
 * primaires BT.709), redimensionnée ; elle est convertie en BT.2020, posée à
 * 203 cd/m² pour le blanc SDR (ITU-R BT.2408) et encodée en PQ (SMPTE ST
 * 2084) sur 16 bits ; `avifenc` (libavif) l'écrit en AVIF 10 bits étiqueté
 * CICP 9/16/9 (BT.2020, PQ, BT.2020 NCL). Chrome, Safari et iOS l'affichent en
 * HDR ; un écran SDR le mappe.
 *
 * `null` quand l'encodeur manque ou échoue : l'appelant ne sert alors AUCUN
 * AVIF pour cette source — jamais un AVIF SDR à la place d'un HDR.
 */
import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import sharp, { type Sharp } from 'sharp';

export const SDR_WHITE_NITS = 203;
const PQ_PEAK_NITS = 10_000;
const AVIFENC_TIMEOUT_MS = 60_000;
export const HDR_AVIF_QUANTIZER = 20;

const BT709_TO_BT2020 = [
  [0.6274, 0.3293, 0.0433],
  [0.0691, 0.9195, 0.0114],
  [0.0164, 0.0880, 0.8956],
] as const;

const M1 = 2610 / 16384;
const M2 = (2523 / 4096) * 128;
const C1 = 3424 / 4096;
const C2 = (2413 / 4096) * 32;
const C3 = (2392 / 4096) * 32;

/** OETF inverse PQ : luminance absolue (cd/m²) → signal [0, 1]. */
export function pqEncode(nits: number): number {
  const y = Math.min(Math.max(nits / PQ_PEAK_NITS, 0), 1);
  const p = Math.pow(y, M1);
  return Math.pow((C1 + C2 * p) / (1 + C3 * p), M2);
}

const PQ_TABLE_STEPS = 65_535;
/** Pixels convertis avant de rendre la main : quelques millisecondes. */
const PIXELS_PER_TURN = 65_536;

const pqTable = { signals: null as Uint16Array | null };

/**
 * Le signal PQ 16 bits, tabulé sur la racine quatrième de la luminance : PQ y
 * est presque droite, l'écart reste sous un demi-pas de l'AVIF 10 bits.
 */
function pqSignals(): Uint16Array {
  pqTable.signals ??= Uint16Array.from(
    { length: PQ_TABLE_STEPS + 1 },
    (_, step) => Math.round(pqEncode((step / PQ_TABLE_STEPS) ** 4 * PQ_PEAK_NITS) * 65_535),
  );
  return pqTable.signals;
}

/**
 * Lumière linéaire BT.709 (1,0 = blanc SDR) → signal PQ BT.2020 sur 16 bits,
 * trois canaux. Le calcul tient le fil qui sert les messages de tout le monde :
 * il se fait par tranches et rend la main entre deux (#26545). Boucle à la main
 * et table : la formule rejouée à chaque pixel figeait la passerelle 1,9 s pour
 * une image de 1920 px.
 */
export async function linearToPq16(linear: Float32Array, channels: number): Promise<Uint16Array> {
  const signals = pqSignals();
  const pixels = Math.floor(linear.length / channels);
  const out = new Uint16Array(pixels * 3);
  const [[rr, rg, rb], [gr, gg, gb], [br, bg, bb]] = BT709_TO_BT2020;
  const scale = SDR_WHITE_NITS / PQ_PEAK_NITS;
  const { min, max, round, sqrt } = Math;
  const signal = (light: number): number =>
    signals[round(sqrt(sqrt(min(max(light * scale, 0), 1))) * PQ_TABLE_STEPS)];

  for (let start = 0; start < pixels; start += PIXELS_PER_TURN) {
    const end = Math.min(start + PIXELS_PER_TURN, pixels);
    for (let pixel = start; pixel < end; pixel += 1) {
      const r = linear[pixel * channels];
      const g = linear[pixel * channels + 1];
      const b = linear[pixel * channels + 2];
      out[pixel * 3] = signal(rr * r + rg * g + rb * b);
      out[pixel * 3 + 1] = signal(gr * r + gg * g + gb * b);
      out[pixel * 3 + 2] = signal(br * r + bg * g + bb * b);
    }
    if (end < pixels) await new Promise<void>((resolve) => { setImmediate(resolve); });
  }
  return out;
}

type GainMapAware = Sharp & { readonly withGainMap: () => Sharp };

/** La source porte-t-elle une carte de gain que sharp sait appliquer ? */
export async function hasGainMap(source: Buffer): Promise<boolean> {
  const metadata = await sharp(source).metadata().catch(() => null);
  return metadata?.gainMap !== undefined;
}

async function pqPng(source: Buffer, width: number): Promise<Buffer> {
  const { data, info } = await (sharp(source) as GainMapAware)
    .withGainMap()
    .resize(width, null, { fit: 'inside', withoutEnlargement: true })
    .raw({ depth: 'float' })
    .toBuffer({ resolveWithObject: true });
  const out = await linearToPq16(new Float32Array(data.buffer, data.byteOffset, data.length / 4), info.channels);
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).toColourspace('rgb16').png().toBuffer();
}

function avifenc(input: string, output: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('avifenc', [
      '-d', '10', '--cicp', '9/16/9', '-r', 'full', '-s', '6',
      '--min', String(HDR_AVIF_QUANTIZER), '--max', String(HDR_AVIF_QUANTIZER),
      input, output,
    ], { stdio: ['ignore', 'ignore', 'pipe'], timeout: AVIFENC_TIMEOUT_MS });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`avifenc exit ${code}: ${stderr.slice(-300)}`))));
  });
}

export type HdrAvifEncoder = (source: Buffer, width: number) => Promise<Buffer | null>;

/** Une variante AVIF HDR (PQ 10 bits) de `source` à `width` px, ou `null`. */
export const encodeHdrAvif: HdrAvifEncoder = async (source, width) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hdr-avif-'));
  try {
    const png = path.join(dir, 'pq.png');
    const avif = path.join(dir, 'out.avif');
    await fs.writeFile(png, await pqPng(source, width));
    await avifenc(png, avif);
    return await fs.readFile(avif);
  } catch {
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
};
