/**
 * LE JUGE DE PARITÉ D'UN FILM DE STICKER (#10639, #22855) — commun au témoin
 * des Mee (`../sticker-lottie-parity.ts`) et au tournage du catalogue
 * (`../catalogue-films.ts`). Deux images du même instant — le SVG du web et
 * le film joué par lottie-web — sont posées sur DEUX fonds opaques, un clair
 * et un sombre, puis on compte les pixels dont l'écart moyen des trois canaux
 * dépasse 40 (sur 255) sur l'un ou l'autre. Un seul fond a toujours une
 * couleur aveugle : sur le fond clair, un liseré BLANC perdu ne s'écartait
 * que de 35, et 725 films sans leur découpe passaient pour justes.
 *
 * Deux mesures en sortent. `ratio` compte tous ces pixels : l'antialiasing
 * d'un dessin au trait dense en laisse quelques pour cent sans que rien ne
 * manque. `solid` ne compte que ceux dont les quatre voisins s'écartent
 * aussi — un liseré d'un ou deux pixels en sort, une pièce perdue, décalée ou
 * mal peinte y reste. C'est `solid` qui dit qu'un film est FAUX.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import type { Browser, Page } from '@playwright/test';

const CHROMES = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/pw-browsers/chromium'];

/** Le Chrome désigné par `MEESHY_CHROME`, sinon celui du poste, sinon le Chromium du conteneur, sinon celui de Playwright. */
export const browserLaunch = (): { readonly executablePath?: string } => {
  const found = [process.env['MEESHY_CHROME'] ?? '', ...CHROMES].find((path) => path !== '' && existsSync(path));
  return found === undefined ? {} : { executablePath: found };
};

export type Verdict = { readonly ratio: number; readonly solid: number; readonly diff: string };

export type Judge = { readonly compare: (a: string, b: string) => Promise<Verdict> };

export async function openJudge(browser: Browser, size: number): Promise<Judge> {
  const judge = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  return {
    compare: (a, b) =>
      judge.evaluate(
        async ([a, b, size]) => {
          const load = (data: string) =>
            new Promise<HTMLImageElement>((resolve) => {
              const image = new Image();
              image.onload = () => resolve(image);
              image.src = `data:image/png;base64,${data}`;
            });
          const pixels = (image: HTMLImageElement, ground: string) => {
            const canvas = new OffscreenCanvas(size, size);
            const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
            context.fillStyle = ground;
            context.fillRect(0, 0, size, size);
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, size, size).data;
          };
          const [ia, ib] = await Promise.all([load(a), load(b)]);
          const grounds = ['#c8dcf0', '#1c2a44'].map((ground) => [pixels(ia, ground), pixels(ib, ground)] as const);
          const count = size * size * 4;
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = size;
          const context = canvas.getContext('2d') as CanvasRenderingContext2D;
          const diff = context.createImageData(size, size);
          const apart = new Uint8Array(size * size);
          let off = 0;
          for (let i = 0; i < count; i += 4) {
            const gap = Math.max(...grounds.map(([pa, pb]) => [0, 1, 2].reduce((sum, k) => sum + Math.abs((pa[i + k] as number) - (pb[i + k] as number)), 0) / 3));
            if (gap > 40) {
              off += 1;
              apart[i / 4] = 1;
            }
            diff.data.set([gap * 4, gap * 4, gap * 4, 255], i);
          }
          let solid = 0;
          for (let y = 1; y < size - 1; y += 1) {
            for (let x = 1; x < size - 1; x += 1) {
              const at = y * size + x;
              if (apart[at] === 1 && apart[at - 1] === 1 && apart[at + 1] === 1 && apart[at - size] === 1 && apart[at + size] === 1) solid += 1;
            }
          }
          context.putImageData(diff, 0, 0);
          return { ratio: off / (size * size), solid: solid / (size * size), diff: canvas.toDataURL('image/png').split(',')[1] as string };
        },
        [a, b, size] as const,
      ),
  };
}

/** Une page à fond TRANSPARENT et sa prise de vue : le fond du juge est posé après, le même pour les deux images. */
export async function openStage(browser: Browser, size: number): Promise<{ readonly page: Page; readonly capture: () => Promise<string> }> {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(180_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  const capture = async (): Promise<string> => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 }, captureBeyondViewport: true });
    return data;
  };
  return { page, capture };
}

export const lottieWebSource = (): string => readFileSync(createRequire(import.meta.url).resolve('lottie-web/build/player/lottie.min.js'), 'utf8');

/**
 * Le film joué par lottie-web dans une page : `show` le charge, `frame`
 * l'arrête sur une image. `filterSize` élargit la région de l'ombre : par
 * défaut lottie-web la borne à la boîte des TRACÉS, qui ignore les traits, et
 * il coupait droit le liseré d'une découpe que lottie-ios dessine entier.
 */
export async function playFilm(page: Page, animation: unknown, size: number, lottieWeb: string): Promise<(frame: number) => Promise<void>> {
  await page.setContent(`<html><body style="margin:0;background:transparent"><div id="l" style="width:${size}px;height:${size}px"></div></body></html>`);
  await page.addScriptTag({ content: lottieWeb });
  await page.evaluate((data) => {
    const player = (globalThis as unknown as { lottie: { loadAnimation(o: Record<string, unknown>): unknown } }).lottie.loadAnimation({
      container: document.getElementById('l'),
      renderer: 'svg',
      loop: false,
      autoplay: false,
      animationData: data,
      rendererSettings: { filterSize: { width: '300%', height: '300%', x: '-100%', y: '-100%' } },
    });
    Object.assign(globalThis, { player });
  }, animation);
  return (frame) =>
    page.evaluate(async (f) => {
      const player = (globalThis as unknown as { player: { isLoaded: boolean; addEventListener(name: string, done: () => void): void; goToAndStop(f: number, isFrame: boolean): void } }).player;
      if (!player.isLoaded) await new Promise<void>((resolve) => player.addEventListener('DOMLoaded', resolve));
      player.goToAndStop(f, true);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, frame);
}
