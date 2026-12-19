/**
 * `bun run compose:sticker-pack-covers` (#23144, lot C2b) — la couverture de chaque pack de stickers de
 * l'éditeur Meeshy : un WebP FIXE de 256 px, l'image de repos (l'image 0) de l'actif que le premier item
 * du pack sert à toutes les langues (`coverSourceOf`).
 *
 *   un film (`.lottie`)  → lottie-web le pose à l'image 0 dans Chromium, sur fond transparent ;
 *   un WebP animé        → sa première image, lue par sharp.
 *
 * La couverture va au magasin sous l'adresse de son empreinte, et `design/sticker-packs/covers.json` dit
 * de quel item et de quel actif (son empreinte) elle vient. Une couverture dont l'actif n'a pas changé ne
 * se recompose pas : un rendu dépend du navigateur et de l'encodeur du poste, et une couverture refaite
 * changerait d'octets, donc le registre, sans que rien du pack n'ait changé. `generate:sticker-packs` lit
 * ce fichier et refuse une couverture périmée.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import type { PackAssetRef } from '../types/content-pack.js';
import { judgeStickerWebp } from '../utils/sticker-webp-format.js';
import { COVERS_FILE, MEESHY_STICKER_PACKS, PACK_ASSETS_DIR, REPO_ROOT, coverSourceOf, jsonText, readStickerPackSources, type StickerAssetRecord, type StickerPackCover } from './generate-sticker-packs.js';

/** Le côté d'une couverture : celui d'une vignette de la boutique, deux fois sa taille d'affichage. */
export const COVER_SIZE = 256;
/** Le film se pose sur sa toile entière avant de descendre à la taille d'une couverture. */
const STAGE_SIZE = 512;
/** Le lancement de Chromium du dépôt, écrit une fois : `CHROMIUM=…` le désigne, sinon Playwright, sinon le conteneur. */
const BROWSER_LAUNCHER = join(REPO_ROOT, 'apps/web/scripts/lib/browser.mjs');

type Sharp = (input: Uint8Array, options?: { readonly page?: number; readonly pages?: number }) => {
  resize(width: number, height: number, options: { readonly fit: 'contain'; readonly background: { readonly r: 0; readonly g: 0; readonly b: 0; readonly alpha: 0 } }): {
    webp(options: Readonly<Record<string, number | boolean>>): { toBuffer(): Promise<Buffer> };
  };
  ensureAlpha(): { raw(): { toBuffer(options: { readonly resolveWithObject: true }): Promise<{ readonly data: Buffer; readonly info: { readonly width: number; readonly height: number; readonly channels: number } }> } };
};

/** sharp vient de la passerelle, qui le porte déjà pour ses envois ; une seule tâche à la fois, comme les atlas des cadres. */
const loadSharp = (): Sharp => {
  const sharp = createRequire(join(REPO_ROOT, 'services/gateway/package.json'))('sharp') as Sharp & { concurrency(threads: number): void };
  sharp.concurrency(1);
  return sharp;
};

const lottieWebSource = (): string => readFileSync(createRequire(join(REPO_ROOT, 'apps/web/package.json')).resolve('lottie-web/build/player/lottie.min.js'), 'utf8');

/** Le module partagé est du JavaScript : son contrat se nomme ici, à la frontière, une fois. */
type BrowserLauncher = { readonly launchChromium: () => Promise<Browser> };

const launchChromium = async (): Promise<Browser> => ((await import(BROWSER_LAUNCHER)) as BrowserLauncher).launchChromium();

export type LottieRenderer = 'svg' | 'canvas';

/** L'image 0 d'un film par l'un des moteurs de lottie-web, sur fond transparent, à la taille de sa toile. */
async function filmFrameZero(browser: Browser, film: unknown, lottieWeb: string, renderer: LottieRenderer): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: STAGE_SIZE, height: STAGE_SIZE }, deviceScaleFactor: 1 });
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await page.setContent(`<html><body style="margin:0;background:transparent"><div id="l" style="width:${STAGE_SIZE}px;height:${STAGE_SIZE}px"></div></body></html>`);
    await page.addScriptTag({ content: lottieWeb });
    await page.evaluate(
      async ({ data, engine }) => {
        type Player = { isLoaded: boolean; addEventListener(name: string, done: () => void): void; goToAndStop(frame: number, isFrame: boolean): void };
        const lottie = (globalThis as unknown as { lottie: { loadAnimation(options: Record<string, unknown>): Player } }).lottie;
        const player = lottie.loadAnimation({
          container: document.getElementById('l'),
          renderer: engine,
          loop: false,
          autoplay: false,
          animationData: data,
          rendererSettings: engine === 'svg' ? { filterSize: { width: '300%', height: '300%', x: '-100%', y: '-100%' } } : { clearCanvas: true },
        });
        if (!player.isLoaded) await new Promise<void>((done) => player.addEventListener('DOMLoaded', done));
        player.goToAndStop(0, true);
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      },
      { data: film, engine: renderer },
    );
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: STAGE_SIZE, height: STAGE_SIZE, scale: 1 }, captureBeyondViewport: true });
    return Buffer.from(data, 'base64');
  } finally {
    await page.close();
  }
}

/** Aucun pixel dessiné : le moteur n'a rien rendu. */
const isBlank = async (png: Buffer, sharp: Sharp): Promise<boolean> => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return Array.from({ length: info.width * info.height }, (_, pixel) => data[pixel * info.channels + 3] ?? 0).every((alpha) => alpha === 0);
};

/**
 * L'image de repos d'un film : par le moteur SVG de lottie-web, celui des ombres de la découpe ; par son
 * moteur canvas quand le SVG ne dessine rien — il ne rend aucun tracé d'un film dont un trait porte des
 * tirets (les moitiés des duos), où le canvas les rend. Quand aucun des deux ne dessine, il n'y a pas de
 * couverture : une image vide passerait le juge des WebP et la boutique montrerait un pack invisible.
 */
export async function restPoseOf(film: {
  readonly frame: (engine: LottieRenderer) => Promise<Buffer>;
  readonly blank: (png: Buffer) => Promise<boolean>;
  readonly label: string;
}): Promise<Buffer> {
  const svg = await film.frame('svg');
  if (!(await film.blank(svg))) return svg;
  const canvas = await film.frame('canvas');
  if (!(await film.blank(canvas))) return canvas;
  throw new Error(`${film.label} : ni le moteur SVG ni le canvas de lottie-web ne dessinent son image 0, sa couverture serait vide`);
}

/** Le film d'un dotLottie publié : son unique animation. */
const filmOf = (bytes: Uint8Array): unknown => {
  const animation = Object.entries(unzipSync(bytes)).find(([name]) => name.startsWith('animations/') && name.endsWith('.json'))?.[1];
  if (animation === undefined) throw new Error('dotLottie sans animation');
  return JSON.parse(strFromU8(animation)) as unknown;
};

const addressed = (bytes: Uint8Array): PackAssetRef => {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { src: `${sha256.slice(0, 16)}.webp`, bytes: bytes.length, sha256 };
};

type Renderer = { readonly restPose: (asset: StickerAssetRecord, bytes: Uint8Array) => Promise<Uint8Array>; readonly close: () => Promise<void> };

async function openRenderer(sharp: Sharp): Promise<Renderer> {
  const browser = await launchChromium();
  const lottieWeb = lottieWebSource();
  const restPoseOfFilm = (asset: StickerAssetRecord, film: unknown) =>
    restPoseOf({ frame: (engine) => filmFrameZero(browser, film, lottieWeb, engine), blank: (png) => isBlank(png, sharp), label: asset.src });
  return {
    restPose: async (asset, bytes) => (asset.format === 'webp' ? bytes : restPoseOfFilm(asset, filmOf(bytes))),
    close: () => browser.close(),
  };
}

async function composeCover(asset: StickerAssetRecord, renderer: Renderer, sharp: Sharp): Promise<Uint8Array> {
  const source = readFileSync(join(PACK_ASSETS_DIR, asset.src));
  const still = await renderer.restPose(asset, source);
  const webp = await sharp(still, { page: 0, pages: 1 })
    .resize(COVER_SIZE, COVER_SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 82, alphaQuality: 90, effort: 6, smartSubsample: true })
    .toBuffer();
  const verdict = judgeStickerWebp(webp);
  if (!verdict.ok || verdict.image.animated) throw new Error(`la couverture de ${asset.src} n'est pas une image fixe admise : ${JSON.stringify(verdict)}`);
  return webp;
}

const isFresh = (cover: StickerPackCover | undefined, key: string, asset: StickerAssetRecord): cover is StickerPackCover =>
  cover !== undefined && cover.key === key && cover.source === asset.sha256 && existsSync(join(PACK_ASSETS_DIR, cover.cover.src));

async function main(): Promise<void> {
  const sources = readStickerPackSources();
  const sharp = loadSharp();
  const renderer = await openRenderer(sharp);
  try {
    const covers: Record<string, StickerPackCover> = {};
    for (const pack of MEESHY_STICKER_PACKS) {
      const { key, asset } = coverSourceOf(pack, sources);
      const kept = sources.covers[pack.slug];
      if (isFresh(kept, key, asset)) {
        covers[pack.slug] = kept;
        continue;
      }
      const webp = await composeCover(asset, renderer, sharp);
      const cover = addressed(webp);
      writeFileSync(join(PACK_ASSETS_DIR, cover.src), webp);
      covers[pack.slug] = { key, source: asset.sha256, cover };
      process.stdout.write(`${pack.slug} : ${key} → ${cover.src} (${cover.bytes} o)\n`);
    }
    const notice = 'GÉNÉRÉ par `bun run compose:sticker-pack-covers` (#23144) — ne pas éditer. La couverture de chaque pack : l’image de repos de l’actif « * » de son premier item.';
    writeFileSync(COVERS_FILE, jsonText({ generated: notice, size: COVER_SIZE, covers }));
  } finally {
    await renderer.close();
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
