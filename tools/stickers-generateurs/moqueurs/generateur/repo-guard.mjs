import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { createRequire } from 'node:module'; const launchChromium = () => createRequire(import.meta.url)('playwright').chromium.launch();

/**
 * **AUCUNE ANIMATION DE STICKER NE SORT DE SON CADRE** (#22809).
 *
 * Le porteur l'a vu le 2026-12-08 : l'épingle de « Je suis ici · Café du
 * coin » rebondissait hors du cadre et se faisait couper en haut et à droite.
 * Un SVG d'image rogne tout ce qui dépasse sa boîte de vue, et le contour
 * découpé (le filtre « autocollant ») est borné à la même boîte : un dessin
 * juste au repos peut être coupé à mi-mouvement, ce qu'aucun aperçu fixe ne
 * montre.
 *
 * La garde rejoue chaque animation du catalogue (`public/stickers/catalogue/
 * svg/**`) en trente pas sur sa plus longue période, mesure chaque forme
 * visible et refuse tout dépassement de la boîte de vue au-delà de 0,5 unité.
 * Le remède est d'agrandir la boîte (et la région du filtre), jamais de
 * rogner le mouvement.
 *
 * `--self-test` prouve qu'elle rougit : une épingle qui rebondit hors du
 * cadre doit être refusée, la même épingle posée plus bas acceptée.
 */

const ROOT = process.env.ROOT;
const TOLERANCE = 0.5;
const STEPS = 30;
const WORKERS = 6;

/**
 * Les mouvements qui TRAVERSENT le cadre par dessin — un véhicule qui entre
 * d'un côté et sort de l'autre. Les contenir réduirait le sticker de moitié.
 */
const CROSSING = new Set(['v1/mood-en-route.svg']);

const svgFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? svgFiles(join(dir, entry.name)) : entry.name.endsWith('.svg') ? [join(dir, entry.name)] : [],
  );

const measure = async (page, svg) => {
  await page.setContent(`<html><body style="margin:0">${svg.replace('<svg ', '<svg id="s" width="300" height="300" ')}</body></html>`);
  return page.evaluate((steps) => {
    const s = document.getElementById('s');
    const box = s.getBoundingClientRect();
    const k = s.viewBox.baseVal.width / box.width;
    const animations = document.getAnimations();
    const period = Math.min(
      20000,
      Math.max(0, ...animations.map((a) => {
        const t = a.effect.getComputedTiming();
        return (t.delay || 0) + (Number.isFinite(t.duration) ? t.duration : 0);
      })),
    );
    animations.forEach((a) => a.pause());
    const shapes = [...s.querySelectorAll('path,circle,ellipse,rect,polygon,polyline,line,text,use,image')].filter(
      (e) => !e.closest('defs,clipPath,mask,filter,symbol'),
    );
    const opacityOf = (e) => {
      let o = 1;
      for (let n = e; n && n !== s; n = n.parentElement) {
        const v = Number.parseFloat(getComputedStyle(n).opacity);
        if (!Number.isNaN(v)) o *= v;
      }
      return o;
    };
    let worst = 0;
    for (let i = 0; i <= steps; i += 1) {
      animations.forEach((a) => {
        a.currentTime = (period * i) / steps;
      });
      for (const e of shapes) {
        const r = e.getBoundingClientRect();
        if ((r.width === 0 && r.height === 0) || opacityOf(e) < 0.05) continue;
        worst = Math.max(worst, (box.left - r.left) * k, (box.top - r.top) * k, (r.right - box.right) * k, (r.bottom - box.bottom) * k);
      }
    }
    return Math.round(worst * 10) / 10;
  }, STEPS);
};

const pin = (y) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><style>@keyframes b{0%,100%{transform:translateY(0)}50%{transform:translateY(-50px)}}.p{animation:b 1s infinite}</style><g class="p"><circle cx="100" cy="${y}" r="14"/></g></svg>`;

const browser = await launchChromium();
try {
  if (process.argv.includes('--self-test')) {
    const page = await browser.newPage();
    const out = await measure(page, pin(40));
    const inside = await measure(page, pin(120));
    const ok = out > 20 && inside <= TOLERANCE;
    console.log(`check-sticker-envelope --self-test : épingle hors cadre ${out}, épingle dans le cadre ${inside} — ${ok ? 'tenu' : 'NON TENU'}`);
    process.exit(ok ? 0 : 1);
  }
  const files = svgFiles(ROOT).map((file) => relative(ROOT, file).split('\\').join('/')).sort();
  const queue = [...files];
  const failures = [];
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
      for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
        if (CROSSING.has(file)) continue;
        const worst = await measure(page, readFileSync(join(ROOT, file), 'utf8'));
        if (worst > TOLERANCE) failures.push(`  ${file} — dépasse de ${worst} unités`);
      }
      await page.close();
    }),
  );
  if (failures.length > 0) {
    console.error(`${failures.length} sticker(s) sur ${files.length} sortent de leur cadre pendant l’animation :\n${failures.sort().join('\n')}\n\nAgrandir la boîte de vue (et la région du filtre de découpe), jamais rogner le mouvement.`);
    process.exit(1);
  }
  console.log(`check-sticker-envelope : ${files.length} stickers, aucune animation ne sort de son cadre (${CROSSING.size} traversée assumée).`);
} finally {
  await browser.close();
}
