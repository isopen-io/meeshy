import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { launchChromium } from './lib/browser.mjs';

/**
 * **UN STICKER S'OUVRE SUR SON DESSIN COMPLET** (#26368).
 *
 * Le porteur l'a demandé le 2026-12-24 : un sticker s'affiche tout de suite.
 * Un sticker du catalogue en bulle est une `<img>` de son SVG animé, et une
 * `<img>` démarre ses animations au temps zéro. Un geste qui part de
 * l'invisible (le tampon qui claque, le tag qui surgit, le trait qui se
 * trace) donnait donc une case VIDE à chaque affichage, puis le dessin.
 *
 * La garde dessine chaque SVG du catalogue deux fois, comme le fait le web :
 * tel qu'il s'ouvre, puis animations coupées (sa pose de repos, celle de
 * « Réduire les animations » et de l'image envoyée). Elle refuse :
 *
 * - une première image qui couvre moins de 70 % de la pose de repos ;
 * - une pose de repos vide ;
 * - un trait caché au repos (`stroke-dasharray="1"` avec
 *   `stroke-dashoffset="1"`) : il n'existe alors que pendant l'animation.
 *
 * Un dessin qui porte un geste FINI (la rencontre des deux moitiés d'une
 * fusion) entre par dessein : il n'est pas jugé sur sa première image. Les
 * rares dessins qu'aucun départ ne rapproche de leur repos sont nommés à part,
 * chacun avec sa raison.
 *
 * `--write` corrige au lieu de refuser : le trait caché est posé au repos,
 * puis chaque animation est avancée du même temps (un `animation-delay`
 * négatif par règle) jusqu'à l'instant de la boucle le plus proche de la pose
 * de repos. Le geste ne change pas, seul son départ change. Les films des
 * dessins touchés se retournent ensuite (`catalogue-films.ts`).
 *
 * EN ATTENTE (`sticker-first-image-pending.json`) : un dessin SANS film voyage
 * en WebP 512, rendu sur la chaîne gravée dans `sticker-webp/catalogue-webp.json`
 * (un Mac, un Chromium épinglé). Le changer ailleurs laisserait un WebP qui ne
 * sort plus de son dessin. Ces dessins sont nommés, tolérés, et la liste ne
 * peut que raccourcir : une entrée qui passe doit en sortir. Sur la chaîne
 * gravée, `--write --all` les corrige aussi et vide la liste ; `--defer` l'écrit.
 *
 * `--self-test` prouve qu'elle rougit : un dessin qui entre par un fondu doit
 * être refusé, le même dessin avancé accepté.
 */

const ROOT = new URL('../public/stickers/catalogue/svg/', import.meta.url).pathname;
const PENDING_FILE = new URL('./sticker-first-image-pending.json', import.meta.url).pathname;
const SIDE = 96;
const FLOOR = 0.7;
const STEP = 1 / 24;
const MAX_LOOP = 12;
const NEAR = 0.004;
const WORKERS = 6;

const svgFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? svgFiles(join(dir, entry.name)) : entry.name.endsWith('.svg') ? [join(dir, entry.name)] : [],
  );

const HIDDEN_STROKE = /stroke-dasharray="1"\s+stroke-dashoffset="1"/g;
const hasHiddenStroke = (svg) => svg.search(HIDDEN_STROKE) !== -1;
const drawnAtRest = (svg) => svg.replace(HIDDEN_STROKE, 'stroke-dasharray="1" stroke-dashoffset="0"');

/**
 * Les dessins qu'aucun départ ne rapproche de leur repos, chacun avec sa
 * raison. Les deux premiers superposent au repos deux temps du geste (la
 * tartine en l'air ET tombée) : c'est leur pose de repos qui reste à dessiner.
 */
const BY_DESIGN = new Map([
  ['droles/drole-quotidien-tartine.svg', 'le repos superpose deux temps du geste'],
  ['geek/geek-code-annuler.svg', 'le repos superpose deux temps du geste'],
  ['v1/glyph-etincelles.svg', 'quatre étincelles scintillent à contretemps, jamais toutes pleines ensemble'],
]);

const seconds = (value) => {
  const rounded = Math.round(value * 1000) / 1000;
  return `${Object.is(rounded, -0) ? 0 : rounded}s`;
};

const escapeAttribute = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** Le même dessin, chaque animation avancée de `by` secondes. */
const advanced = (svg, rhythm, by) => {
  const sooner = (delay) => (typeof delay === 'number' ? seconds(delay - by) : `calc(${delay} - ${seconds(by)})`);
  const rules = rhythm.rules
    .map((rule) => rule.media.reduceRight((inner, condition) => `@media ${condition}{${inner}}`, `${rule.selector}{animation-delay:${rule.delays.map(sooner).join(',')}}`))
    .join('');
  const closing = svg.indexOf('</style>');
  const withRules = rules === '' || closing === -1 ? svg : `${svg.slice(0, closing)}${rules}${svg.slice(closing)}`;
  return rhythm.inline.reduce((text, item) => {
    const delays = item.delays.map(sooner).join(',');
    const bare = item.style.replace(/;?\s*animation-delay\s*:[^;]*/g, '').replace(/;\s*$/, '');
    return text.split(`style="${escapeAttribute(item.style)}"`).join(`style="${escapeAttribute(`${bare};animation-delay:${delays}`)}"`);
  }, withRules);
};

const read = (page, svg) =>
  page.evaluate(
    async ({ svg, side }) => {
      const host = document.getElementById('host');
      host.innerHTML = svg;
      const parts = (text) => {
        const found = [];
        let depth = 0;
        let current = '';
        for (const character of text) {
          if (character === '(') depth += 1;
          if (character === ')') depth -= 1;
          if (character === ',' && depth === 0) {
            found.push(current.trim());
            current = '';
          } else current += character;
        }
        return [...found, current.trim()];
      };
      const toSeconds = (text) =>
        parts(text).map((part) => (/^-?[\d.]+m?s$/.test(part) ? (part.endsWith('ms') ? Number.parseFloat(part) / 1000 : Number.parseFloat(part)) : part));
      const flat = (list, media) =>
        [...list].flatMap((rule) =>
          rule instanceof CSSStyleRule ? [{ rule, media }] : rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule ? flat(rule.cssRules, [...media, rule.conditionText]) : [],
        );
      const spread = (delays, count) => Array.from({ length: count }, (_, index) => delays[index % delays.length]);
      const animated = (style) => style.animationName !== '' && style.animationName !== 'none';
      const rules = [...document.styleSheets]
        .filter((sheet) => host.contains(sheet.ownerNode))
        .flatMap((sheet) => flat(sheet.cssRules, []))
        .filter(({ rule }) => animated(rule.style))
        .map(({ rule, media }) => ({ selector: rule.selectorText, media, delays: spread(toSeconds(rule.style.animationDelay || '0s'), rule.style.animationName.split(',').length) }));
      const inline = [...new Map(
        [...host.querySelectorAll('[style]')]
          .filter((element) => element.style.animationDelay !== '')
          .map((element) => [element.getAttribute('style'), { style: element.getAttribute('style'), delays: spread(toSeconds(element.style.animationDelay), getComputedStyle(element).animationName.split(',').length) }]),
      ).values()];
      const timings = document.getAnimations().map((animation) => animation.effect.getComputedTiming());
      const periods = timings
        .filter((timing) => timing.iterations === Infinity && typeof timing.duration === 'number' && timing.duration > 0)
        .map((timing) => (timing.duration * (timing.direction === 'alternate' || timing.direction === 'alternate-reverse' ? 2 : 1)) / 1000);
      const enters = timings.some((timing) => timing.iterations !== Infinity);
      host.innerHTML = '';
      const canvas = document.getElementById('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const shoot = (text) =>
        new Promise((resolve) => {
          const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
          const image = new Image();
          const done = (pixels) => {
            URL.revokeObjectURL(url);
            resolve(pixels);
          };
          image.onload = () => {
            context.clearRect(0, 0, side, side);
            context.drawImage(image, 0, 0, side, side);
            done(context.getImageData(0, 0, side, side).data);
          };
          image.onerror = () => done(new Uint8ClampedArray(side * side * 4));
          image.src = url;
        });
      const still = (text) => text.replace(/<svg\b([^>]*)>/, (_whole, attributes) => `<svg${attributes}><style>*{animation:none!important}</style>`);
      const cover = (pixels) => {
        let opaque = 0;
        for (let index = 3; index < pixels.length; index += 4) if (pixels[index] >= 128) opaque += 1;
        return opaque / (side * side);
      };
      window.stickerFirstImage = { shoot, still, cover };
      const first = await shoot(svg);
      const rest = await shoot(still(svg));
      return { rules, inline, periods, enters, first: cover(first), rest: cover(rest) };
    },
    { svg, side: SIDE },
  );

const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
const loopOf = (periods) => {
  if (periods.length === 0) return 0;
  const tenths = periods.map((period) => Math.max(1, Math.round(period * 10))).reduce((common, value) => (common * value) / gcd(common, value), 1);
  return tenths / 10 <= MAX_LOOP ? tenths / 10 : Math.max(...periods);
};

const nearestToRest = (page, variants, svg) =>
  page.evaluate(
    async ({ variants, svg, near }) => {
      const { shoot, still } = window.stickerFirstImage;
      const rest = await shoot(still(svg));
      const distances = [];
      for (const variant of variants) {
        const pixels = await shoot(variant);
        let sum = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          const a = pixels[index + 3] / 255;
          const b = rest[index + 3] / 255;
          sum += Math.abs(a - b) + (Math.abs(pixels[index] * a - rest[index] * b) + Math.abs(pixels[index + 1] * a - rest[index + 1] * b) + Math.abs(pixels[index + 2] * a - rest[index + 2] * b)) / 765;
        }
        distances.push(sum / (pixels.length / 4));
      }
      const best = Math.min(...distances);
      return distances.findIndex((distance) => distance <= best + near);
    },
    { variants, svg, near: NEAR },
  );

const verdictOf = (svg, facts, file) => {
  if (BY_DESIGN.has(file)) return null;
  if (hasHiddenStroke(svg)) return 'un trait est caché au repos';
  if (facts.rest < 0.005) return 'la pose de repos est vide';
  if (facts.enters) return null;
  return facts.first < facts.rest * FLOOR ? `la première image couvre ${Math.round((facts.first / facts.rest) * 100)} % de la pose de repos` : null;
};

const repaired = async (page, svg) => {
  const drawn = drawnAtRest(svg);
  const facts = await read(page, drawn);
  if (verdictOf(drawn, facts) === null) return drawn;
  const loop = loopOf(facts.periods);
  const steps = Math.round(loop / STEP);
  if (steps < 2) return drawn;
  const offsets = Array.from({ length: steps }, (_, index) => index * STEP);
  const best = await nearestToRest(page, offsets.map((by) => advanced(drawn, facts, by)), drawn);
  return best <= 0 ? drawn : advanced(drawn, facts, offsets[best]);
};

const stamp = (entry) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><style>@keyframes slam{0%{opacity:0}20%,100%{opacity:1}}.s{animation:slam 2s ${entry}infinite}</style><rect class="s" x="10" y="10" width="80" height="80" fill="#1c1941"/></svg>`;

const openPage = async (browser) => {
  const page = await browser.newPage({ viewport: { width: 200, height: 200 } });
  await page.setContent(`<html><body style="margin:0"><div id="host" style="width:${SIDE}px;height:${SIDE}px"></div><canvas id="canvas" width="${SIDE}" height="${SIDE}"></canvas></body></html>`);
  return page;
};

const browser = await launchChromium();
try {
  if (process.argv.includes('--self-test')) {
    const page = await openPage(browser);
    const entering = stamp('');
    const refused = verdictOf(entering, await read(page, entering));
    const mended = await repaired(page, entering);
    const accepted = verdictOf(mended, await read(page, mended));
    const hidden = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M10 50h80" pathLength="1" stroke="#000" stroke-width="20" stroke-dasharray="1" stroke-dashoffset="1"/></svg>';
    const ok = refused !== null && mended !== entering && accepted === null && verdictOf(hidden, await read(page, hidden)) !== null;
    console.log(`check-sticker-first-image --self-test : fondu d’entrée « ${refused} », avancé « ${accepted ?? 'accepté'} » — ${ok ? 'tenu' : 'NON TENU'}`);
    process.exit(ok ? 0 : 1);
  }
  const write = process.argv.includes('--write');
  const all = process.argv.includes('--all');
  const defer = process.argv.includes('--defer');
  const pending = new Set(JSON.parse(readFileSync(PENDING_FILE, 'utf8')));
  const stale = [];
  const files = svgFiles(ROOT).map((file) => relative(ROOT, file).split('\\').join('/')).sort();
  const queue = [...files];
  const failures = [];
  const written = [];
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      const page = await openPage(browser);
      for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
        const path = join(ROOT, file);
        const svg = readFileSync(path, 'utf8');
        const verdict = verdictOf(svg, await read(page, svg), file);
        if (verdict === null) {
          if (pending.has(file)) stale.push(file);
          continue;
        }
        if (!write || (pending.has(file) && !all)) {
          if (defer || !pending.has(file)) failures.push(`  ${file} — ${verdict}`);
          continue;
        }
        const mended = await repaired(page, svg);
        const left = verdictOf(mended, await read(page, mended));
        if (mended !== svg) {
          writeFileSync(path, mended);
          written.push(file);
        }
        if (left !== null) failures.push(`  ${file} — ${left}`);
      }
      await page.close();
    }),
  );
  const listed = (names) => `${JSON.stringify([...names].sort(), null, 1)}\n`;
  if (defer) {
    const deferred = failures.map((line) => line.trim().split(' — ')[0]);
    writeFileSync(PENDING_FILE, listed(deferred));
    console.log(`check-sticker-first-image --defer : ${deferred.length} dessin(s) en attente de leur rendu sur la chaîne gravée.`);
    process.exit(0);
  }
  if (write && all) writeFileSync(PENDING_FILE, listed(failures.map((line) => line.trim().split(' — ')[0]).filter((file) => pending.has(file))));
  if (!write && stale.length > 0) {
    console.error(`${stale.length} dessin(s) en attente s’ouvrent désormais sur leur dessin complet : les retirer de sticker-first-image-pending.json.\n${stale.sort().map((file) => `  ${file}`).join('\n')}`);
    process.exit(1);
  }
  if (write) console.log(`check-sticker-first-image --write : ${written.length} dessin(s) avancé(s) ou posé(s) au repos.\n${written.sort().join('\n')}`);
  if (failures.length > 0) {
    console.error(`${failures.length} sticker(s) sur ${files.length} ne s’ouvrent pas sur leur dessin complet :\n${failures.sort().join('\n')}\n\nAvancer le départ de l’animation (\`node scripts/check-sticker-first-image.mjs --write\`), puis retourner les films des dessins changés.`);
    process.exit(1);
  }
  console.log(`check-sticker-first-image : ${files.length} stickers, chacun s’ouvre sur son dessin complet (${BY_DESIGN.size} nommés à part, ${pending.size} en attente de leur rendu WebP).`);
} finally {
  await browser.close();
}
