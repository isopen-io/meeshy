// LE CADRE D'UN FILM (#23999, demande du porteur du 2026-12-15) : ce qu'une animation Lottie dessine HORS de sa
// toile. La toile est agrandie ×3, le film décalé au centre par un calque nul parent, chaque image rendue par
// lottie-web dans Chromium ; on relève la boîte de tout pixel visible, image par image, en fraction de la toile
// d'origine (0..1 = dedans).
//
//   node tools/stickers-generateurs/cadre/mesure.mjs <liste.json> <sortie.json>
//   liste = [{ "id": "...", "file": "/chemin/absolu/x.lottie" }]
//   sortie = [{ id, file, frames, box: [x0, y0, x1, y1] | null, out: nombre d'images qui débordent }]
//
//   node tools/stickers-generateurs/cadre/mesure.mjs --index
//   tient `cadre.json` à jour : mesure chaque film animé du dépôt (catalogue, films sans donnée, Mee) qui n'y est pas
//   ou dont l'empreinte a changé, retire ceux qui ont quitté le dépôt, et sort 1 si un film déborde. Le témoin
//   `apps/web/scripts/stickers-cadre.test.ts` refuse un film absent de l'index, mesuré sur d'autres octets, ou hors cadre.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { INDEX, TOLERANCE, filmDigest, outside, repoFilms } from './index.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const req = createRequire(join(REPO, 'apps/web/package.json'));
const { unzipSync, strFromU8 } = req('fflate');
const { launchChromium } = await import(join(REPO, 'apps/web/scripts/lib/browser.mjs'));
const lottieSrc = readFileSync(req.resolve('lottie-web/build/player/lottie.min.js'), 'utf8');
const SIDE = 128;
const MAX_FRAMES = 180;
const ALPHA = 24;

export function filmOf(bytes, file) {
  if (!file.endsWith('.lottie')) return JSON.parse(bytes.toString('utf8'));
  const files = unzipSync(new Uint8Array(bytes));
  const name = Object.keys(files).find((entry) => entry.startsWith('animations/') && entry.endsWith('.json'));
  return JSON.parse(strFromU8(files[name]));
}

/** Le film sur une toile trois fois plus grande, décalé au centre : rien de ce qu'il dessine n'est coupé. */
export function enlarged(film) {
  const { w, h } = film;
  const ind = Math.max(0, ...film.layers.map((layer) => layer.ind ?? 0)) + 1000;
  const holder = { ddd: 0, ind, ty: 3, nm: '__cadre', sr: 1, ks: { o: { a: 0, k: 0 }, r: { a: 0, k: 0 }, p: { a: 0, k: [w, h, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, ao: 0, ip: film.ip, op: film.op, st: 0, bm: 0 };
  return { ...film, w: 3 * w, h: 3 * h, layers: [...film.layers.map((layer) => (layer.parent === undefined ? { ...layer, parent: ind } : layer)), holder] };
}

async function measureAll(list) {
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 3 * SIDE, height: 3 * SIDE } });
  await page.setContent(`<html><body style="margin:0;background:transparent"><div id="c" style="width:${3 * SIDE}px;height:${3 * SIDE}px"></div></body></html>`);
  await page.addScriptTag({ content: lottieSrc });
  const results = [];
  for (const { id, file } of list) {
    try {
      const film = enlarged(filmOf(readFileSync(file), file));
      const measured = await page.evaluate(
        async ({ film, maxFrames, alpha }) => {
          const host = document.getElementById('c');
          host.innerHTML = '';
          const anim = lottie.loadAnimation({ container: host, renderer: 'canvas', loop: false, autoplay: false, animationData: film, rendererSettings: { clearCanvas: true } });
          await new Promise((ok) => (anim.isLoaded ? ok() : anim.addEventListener('DOMLoaded', ok)));
          const canvas = host.querySelector('canvas');
          const ctx = canvas.getContext('2d');
          const W = canvas.width;
          const H = canvas.height;
          const total = Math.max(1, Math.round(anim.totalFrames));
          const step = Math.max(1, Math.ceil(total / maxFrames));
          let box = null;
          let out = 0;
          for (let frame = 0; frame < total; frame += step) {
            anim.goToAndStop(frame, true);
            const data = ctx.getImageData(0, 0, W, H).data;
            let x0 = W, y0 = H, x1 = -1, y1 = -1;
            for (let y = 0; y < H; y += 1) {
              for (let x = 0; x < W; x += 1) {
                if (data[(y * W + x) * 4 + 3] < alpha) continue;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
              }
            }
            if (x1 < 0) continue;
            const frameBox = [x0 / (W / 3) - 1, y0 / (H / 3) - 1, (x1 + 1) / (W / 3) - 1, (y1 + 1) / (H / 3) - 1];
            if (frameBox[0] < 0 || frameBox[1] < 0 || frameBox[2] > 1 || frameBox[3] > 1) out += 1;
            box = box === null ? frameBox : [Math.min(box[0], frameBox[0]), Math.min(box[1], frameBox[1]), Math.max(box[2], frameBox[2]), Math.max(box[3], frameBox[3])];
          }
          anim.destroy();
          return { frames: total, box, out };
        },
        { film, maxFrames: MAX_FRAMES, alpha: ALPHA },
      );
      results.push({ id, file, ...measured, box: measured.box?.map((value) => Math.round(value * 1000) / 1000) ?? null });
    } catch (error) {
      results.push({ id, file, error: String(error).slice(0, 200) });
    }
  }
  await browser.close();
  return results;
}

async function index() {
  const known = existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')).films : {};
  const films = repoFilms();
  const digests = new Map(films.map((film) => [film, filmDigest(readFileSync(join(REPO, film)))]));
  const stale = films.filter((film) => known[film]?.sha !== digests.get(film));
  const measured = await measureAll(stale.map((film) => ({ id: film, file: join(REPO, film) })));
  const broken = measured.filter((result) => result.error !== undefined);
  if (broken.length > 0) throw new Error(`films illisibles : ${broken.map((result) => result.id).join(', ')}`);
  const fresh = Object.fromEntries(measured.map((result) => [result.id, { sha: digests.get(result.id), box: result.box }]));
  const films2 = Object.fromEntries(films.map((film) => [film, fresh[film] ?? known[film]]));
  writeFileSync(INDEX, `{\n  "tolerance": ${JSON.stringify(TOLERANCE)},\n  "films": {\n${Object.entries(films2).map(([film, entry]) => `    ${JSON.stringify(film)}: ${JSON.stringify(entry)}`).join(',\n')}\n  }\n}\n`);
  const over = Object.entries(films2).filter(([, entry]) => outside(entry.box));
  process.stdout.write(`cadre : ${films.length} films, ${stale.length} mesurés, ${over.length} hors cadre\n${over.map(([film, entry]) => `  ${film} ${JSON.stringify(entry.box)}`).join('\n')}\n`);
  if (over.length > 0) process.exit(1);
}

async function main() {
  if (process.argv[2] === '--index') return index();
  const [, , listPath, outPath] = process.argv;
  const results = await measureAll(JSON.parse(readFileSync(listPath, 'utf8')));
  writeFileSync(outPath, `${JSON.stringify(results, null, 1)}\n`);
  const outside = results.filter((result) => result.out > 0);
  process.stdout.write(`${results.length} films, ${outside.length} dessinent hors de leur toile, ${results.filter((result) => result.error).length} illisibles\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
