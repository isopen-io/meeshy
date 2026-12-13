/**
 * LA SCÈNE OÙ UN SVG DU CATALOGUE SE REND, IMAGE PAR IMAGE (#23144) — une page
 * Chromium HORS RÉSEAU (contexte hors ligne, toute requête avortée) dont le
 * fond est transparent. Le navigateur reste la référence, comme pour les films
 * (`../sticker-lottie/film.ts`) : le SVG est posé tel quel, son `<style>` et ses
 * filtres compris, et chaque image est prise après avoir ARRÊTÉ toutes ses
 * animations au même instant (`currentTime`), puis laissé passer deux images.
 * Aucune horloge, aucune image ratée : le même instant rend les mêmes pixels.
 *
 * Le rythme se lit dans le document (`rhythm`) : les périodes des gestes sans
 * fin (doublées quand ils vont et viennent), l'instant où le dernier a commencé,
 * la fin de la dernière entrée. Contrairement aux films, AUCUNE propriété n'est
 * écartée : un filtre qui bout, une découpe, un masque se rendent en pixels.
 *
 * La pose de repos (`show(svg, { still: true })`) ajoute la règle que le web
 * applique sous « Réduire les animations » : `*{animation:none!important}`.
 *
 * Chromium est celui que le dépôt épingle (Playwright, fichier de
 * verrouillage), jamais le Chrome du poste qui se met à jour seul : sa version
 * se grave dans l'index.
 */
import type { Browser, BrowserContext, CDPSession, Page } from '@playwright/test';

import type { WebpRhythm } from './plan';

/**
 * Ce qui rend le même instant aux mêmes pixels, quel que soit l'écran du poste
 * et l'ordre des rendus (mesuré le 2026-12-10 sur neuf dessins, trois ordres) :
 *
 * - `--run-all-compositor-stages-before-draw` : sans lui, le compositeur
 *   dessinait avant d'avoir fini de peindre, et deux rendus du même instant
 *   différaient de quelques centaines de pixels ;
 * - `--disable-gpu` : la peinture se fait dans le processus de la page, pas
 *   dans celui du GPU que toutes les pages partagent — ses caches faisaient
 *   dépendre un dessin de ceux rendus AVANT lui. Chaque dessin a donc aussi sa
 *   propre page, neuve (`openStage`).
 */
export const STAGE_LAUNCH_ARGS: readonly string[] = [
  '--force-color-profile=srgb',
  '--disable-lcd-text',
  '--font-render-hinting=none',
  '--run-all-compositor-stages-before-draw',
  '--disable-gpu',
];

export type SvgStage = {
  /** Pose un SVG dans la page ; `still` lui retire ses animations, comme « Réduire les animations ». */
  readonly show: (svg: string, o?: { readonly still?: boolean }) => Promise<void>;
  readonly rhythm: () => Promise<WebpRhythm>;
  /** L'image du document à cet instant, en PNG : toutes les animations y sont arrêtées. */
  readonly at: (ms: number) => Promise<Buffer>;
  readonly close: () => Promise<void>;
};

/**
 * Animé, le document naît ARRÊTÉ (`animation-play-state:paused`) : aucune
 * animation n'avance avec l'horloge avant d'être lue puis placée à son instant.
 * Sans cela, la première image dépendait de l'instant où la page avait fini de
 * charger (mesuré le 2026-12-11 : quatre dessins sur 407 au rejeu), et une
 * entrée courte pouvait finir avant d'être lue.
 */
const documentOf = (svg: string, size: number, still: boolean): string =>
  `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${
    still ? '<style>*{animation:none!important}</style>' : '<style>*{animation-play-state:paused!important}</style>'
  }</head><body>${svg}</body></html>`;

/** Le rythme lu dans la page : chaque animation CSS, ses durées et ses départs. */
function readRhythm(): WebpRhythm {
  const periodsMs: number[] = [];
  let settledMs = 0;
  let entranceMs = 0;
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || effect.target === null) continue;
    const timing = effect.getComputedTiming();
    const duration = typeof timing.duration === 'number' ? timing.duration : 0;
    if (duration <= 0) continue;
    if (timing.iterations === Infinity) {
      const there = timing.direction === 'alternate' || timing.direction === 'alternate-reverse';
      periodsMs.push(duration * (there ? 2 : 1));
      settledMs = Math.max(settledMs, timing.delay ?? 0);
    } else {
      entranceMs = Math.max(entranceMs, Number(timing.endTime ?? 0));
    }
  }
  return { periodsMs, settledMs, entranceMs };
}

/** Arrête toutes les animations du document à `ms`, puis attend deux images : la seconde montre l'instant arrêté. */
function seek(ms: number): Promise<void> {
  for (const animation of document.getAnimations()) {
    animation.pause();
    animation.currentTime = ms;
  }
  void document.documentElement.getBoundingClientRect();
  return new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(() => settled())));
}

export async function openStage(browser: Browser, size: number): Promise<SvgStage> {
  const context: BrowserContext = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1, offline: true, serviceWorkers: 'block' });
  await context.route('**/*', (route) => route.abort());
  const page: Page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const cdp: CDPSession = await context.newCDPSession(page);
  await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  return {
    show: async (svg, o) => {
      await page.setContent(documentOf(svg, size, o?.still === true), { waitUntil: 'load' });
    },
    rhythm: () => page.evaluate(readRhythm),
    at: async (ms) => {
      await page.evaluate(seek, ms);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 }, captureBeyondViewport: true });
      return Buffer.from(data, 'base64');
    },
    close: () => context.close(),
  };
}
