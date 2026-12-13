import fs from 'fs';
import { PAL, defs, sticker, hash } from './kit.mjs';
import { SK } from './skins.mjs';
import { TYPES, FAMS } from './types.mjs';

const TILE = 240, COLS = 6;
export function make(t, i) {
  const skin = t.skins[i]; const o = { ...t.s[i % t.s.length], ...(t.ov[skin] || {}) }; if (!o.icon) o.icon = t.icon;
  const ti = TYPES.indexOf(t); const k = (ti * 2 + i * 3) % PAL.length;
  if (!SK[skin]) throw new Error('habillage inconnu : ' + skin);
  return { svg: sticker(SK[skin](o, PAL[k], k, hash(t.id + i))), skin, o, k };
}
const sheetSvg = (cells, cols) => { const rows = Math.ceil(cells.length / cols); return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols * TILE} ${rows * TILE}" width="${cols * TILE}" height="${rows * TILE}">${defs()}${cells.map((c, j) => (c ? `<g transform="translate(${(j % cols) * TILE} ${Math.floor(j / cols) * TILE})">${c}</g>` : '')).join('')}</svg>`; };

const GROUPS = Object.fromEntries(FAMS.map(([id]) => [id, [id]]));
fs.mkdirSync('out', { recursive: true });
const catalog = { tile: TILE, cols: COLS, fams: FAMS, sheets: {}, types: [] };
let total = 0;
for (const [name, fams] of Object.entries(GROUPS)) {
  const cells = []; let row = 0;
  for (const fam of fams) for (const t of TYPES.filter((x) => x.fam === fam)) {
    const items = t.skins.map((_, i) => make(t, i));
    items.forEach((it) => cells.push(it.svg)); total += items.length;
    catalog.types.push({ id: t.id, fam, title: t.title, src: t.src, mood: t.mood, kw: t.kw, sheet: name, row, skins: t.skins, texts: items.map((it) => [it.o.top, it.o.big, it.o.small].filter(Boolean).join(' ')) });
    row += 1;
  }
  const svg = sheetSvg(cells, COLS); fs.writeFileSync(`out/nets-${name}.svg`, svg); catalog.sheets[name] = { rows: row, bytes: svg.length };
}
// Planche « scène » : douze Instants choisis pour la démonstration.
const PICKS = [['heure', 0], ['meteo', 0], ['arrivee', 0], ['batterie', 0], ['musique', 0], ['anniversaire', 2], ['lieu', 0], ['vol', 0], ['soleil', 0], ['jour', 0], ['langues', 0], ['match', 0]];
const pick = PICKS.map(([id, i]) => { const t = TYPES.find((x) => x.id === id); const it = make(t, i); return { id, title: t.title, kw: t.kw, skin: it.skin, svg: it.svg }; });
fs.writeFileSync('out/nets-scene.svg', sheetSvg(pick.map((x) => x.svg), COLS));
catalog.scene = pick.map(({ svg, ...r }) => r);
catalog.count = total;
fs.writeFileSync('out/catalog.json', JSON.stringify(catalog));
const html = (f, w) => `<div style="margin:0 0 24px"><img src="${f}" style="width:${w}px;display:block"></div>`;
fs.writeFileSync('out/preview.html', `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#ece8fb;padding:20px">${Object.keys(GROUPS).map((n) => html(`nets-${n}.svg`, 1440)).join('')}${html('nets-scene.svg', 1440)}</body>`);
console.log(total, 'Instants,', TYPES.length, 'types', JSON.stringify(catalog.sheets));
