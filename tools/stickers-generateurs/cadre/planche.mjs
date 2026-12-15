// LA PLANCHE AVANT / APRÈS DU CADRE (#24022) : pour chaque film, l'image de son animation qui sort le plus de sa
// toile (à défaut, celle qui dessine le plus), AVANT (le film d'une révision git) et APRÈS (le film du dépôt), sur une toile agrandie où le cadre est tracé.
//
//   node tools/stickers-generateurs/cadre/planche.mjs <révision> <sortie.png> <film relatif> [<film relatif>…]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { REPO } from './index.mjs';
import { enlarged, filmOf } from './mesure.mjs';

const req = createRequire(join(REPO, 'apps/web/package.json'));
const { launchChromium } = await import(join(REPO, 'apps/web/scripts/lib/browser.mjs'));
const lottieSrc = readFileSync(req.resolve('lottie-web/build/player/lottie.min.js'), 'utf8');
const CELL = 150;

async function main() {
  const [, , rev, out, ...films] = process.argv;
  const pairs = films.map((film) => ({
    film,
    before: enlarged(filmOf(execFileSync('git', ['-C', REPO, 'show', `${rev}:${film}`], { maxBuffer: 1 << 26 }), film)),
    after: enlarged(filmOf(readFileSync(join(REPO, film)), film)),
  }));
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 2 * CELL + 40, height: 200 }, deviceScaleFactor: 1 });
  await page.setContent('<html><body style="margin:0;background:#f4f1ea;font:11px sans-serif"><div id="g"></div></body></html>');
  await page.addScriptTag({ content: lottieSrc });
  await page.evaluate(
    async ({ pairs, cell }) => {
      const grid = document.getElementById('g');
      const worstFrame = async (film) => {
        const host = document.createElement('div');
        host.style.cssText = `width:${cell}px;height:${cell}px;position:absolute;left:-9999px`;
        document.body.append(host);
        const anim = lottie.loadAnimation({ container: host, renderer: 'canvas', loop: false, autoplay: false, animationData: film });
        await new Promise((ok) => (anim.isLoaded ? ok() : anim.addEventListener('DOMLoaded', ok)));
        const canvas = host.querySelector('canvas');
        const ctx = canvas.getContext('2d');
        const W = canvas.width;
        const third = W / 3;
        let best = { frame: 0, score: -1, drawn: -1 };
        for (let frame = 0; frame < anim.totalFrames; frame += 1) {
          anim.goToAndStop(frame, true);
          const data = ctx.getImageData(0, 0, W, W).data;
          let score = 0;
          let drawn = 0;
          for (let i = 3; i < data.length; i += 4) {
            if (data[i] < 24) continue;
            drawn += 1;
            const p = (i - 3) / 4;
            const x = p % W;
            const y = Math.floor(p / W);
            if (x < third || x >= 2 * third || y < third || y >= 2 * third) score += 1;
          }
          if (score > best.score || (score === best.score && drawn > best.drawn)) best = { frame, score, drawn };
        }
        anim.goToAndStop(best.frame, true);
        const shot = document.createElement('canvas');
        shot.width = W;
        shot.height = W;
        const out = shot.getContext('2d');
        out.drawImage(canvas, 0, 0);
        out.strokeStyle = '#e11d48';
        out.lineWidth = 2;
        out.setLineDash([5, 4]);
        out.strokeRect(third, third, third, third);
        anim.destroy();
        host.remove();
        return { url: shot.toDataURL(), frame: best.frame, outside: best.score };
      };
      for (const pair of pairs) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:8px;align-items:center;padding:4px 8px;border-bottom:1px solid #ddd';
        const [a, b] = [await worstFrame(pair.before), await worstFrame(pair.after)];
        row.innerHTML = `<div><img src="${a.url}" width="${cell}"><div>avant · ${a.outside} px hors cadre</div></div><div><img src="${b.url}" width="${cell}"><div>après · ${b.outside} px hors cadre</div></div><div style="width:0"></div>`;
        const name = document.createElement('div');
        name.textContent = pair.film.split('/').slice(-2).join('/');
        name.style.cssText = 'position:absolute;margin-top:-140px;font-weight:600';
        row.prepend(name);
        grid.append(row);
      }
    },
    { pairs, cell: CELL },
  );
  const height = await page.evaluate(() => document.body.scrollHeight);
  await page.setViewportSize({ width: 2 * CELL + 40, height });
  writeFileSync(out, await page.screenshot({ fullPage: true }));
  await browser.close();
  process.stdout.write(`${pairs.length} films → ${out}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
