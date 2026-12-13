import fs from 'fs';
import { STYLES, hash, fit } from './draw.mjs';
import { OBJECTS, WORLDS } from './objects.mjs';
import { SPECIES, MOODS, head, character } from './animals.mjs';
import { SCENES } from './scenes.mjs';
import { text, INK } from './kit.mjs';
const TILE = 240; export const ORDER = ['aplat', 'trait', 'papier', 'bombe', 'craie', 'neon'];
const sheet = (cells, cols) => { const rows = Math.ceil(cells.length / cols); return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols * TILE} ${rows * TILE}" width="${cols * TILE}" height="${rows * TILE}">${cells.map((c, j) => `<g transform="translate(${(j % cols) * TILE} ${Math.floor(j / cols) * TILE})">${c}</g>`).join('')}</svg>`; };
fs.mkdirSync('out', { recursive: true });
const cat = { tile: TILE, cols: 6, styles: ORDER, worlds: WORLDS, sheets: {}, objects: [] };
for (const [w] of WORLDS) {
  const objs = OBJECTS.filter((o) => o.world === w); const cells = [];
  objs.forEach((o, row) => { const parts = fit(o.parts, 172); ORDER.forEach((st, i) => cells.push(STYLES[st](parts, hash(o.id + st), o))); cat.objects.push({ id: o.id, title: o.title, world: w, mood: o.mood, kw: o.kw, sheet: w, row }); });
  const svg = sheet(cells, 6); fs.writeFileSync(`out/obj-${w}.svg`, svg); cat.sheets[w] = { rows: objs.length, bytes: svg.length };
}
cat.count = OBJECTS.length * ORDER.length;
// animaux : une ligne par espèce, une colonne par humeur
const sp = Object.keys(SPECIES); const heads = [];
sp.forEach((id) => MOODS.forEach(([m]) => heads.push(STYLES.cartoon(fit(head(id, m), 176), hash(id + m)))));
fs.writeFileSync('out/obj-animaux.svg', sheet(heads, 6)); cat.animals = { species: sp.map((id) => [id, SPECIES[id].name]), moods: MOODS, count: heads.length };
// situations : dessin + légende tracée
const COLS = ['#be123c', '#1d4ed8', '#6d28d9', '#0f766e', '#c2410c', '#1c1941'];
const caption = (sc, i) => { const t = text(sc.caption, sc.font, sc.font === 'caveat' ? 34 : sc.font === 'pacifico' ? 27 : 24, { x: 120, cy: 213, maxW: 206 }); const rot = ((hash(sc.id) % 7) - 3) * 0.8; return `<g transform="rotate(${rot} 120 213)"><path d="${t.d}" fill="none" stroke="${INK}" stroke-opacity=".16" stroke-width="10" stroke-linejoin="round" transform="translate(0 4)"/><path d="${t.d}" fill="#fff" stroke="#fff" stroke-width="10" stroke-linejoin="round"/><path d="${t.d}" fill="${COLS[i % COLS.length]}"/></g>`; };
const tiles = SCENES.map((sc, i) => `<g transform="translate(0 -8)">${STYLES.cartoon(fit(sc.parts, 166), hash(sc.id), { rot: ((hash(sc.id) % 5) - 2) * 0.9, cy: 106 })}</g>` + caption(sc, i));
fs.writeFileSync('out/obj-scenes1.svg', sheet(tiles.slice(0, 18), 6)); fs.writeFileSync('out/obj-scenes2.svg', sheet(tiles.slice(18), 6)); cat.scenes = SCENES.map((s) => ({ id: s.id, caption: s.caption, sp: s.sp, mood: s.mood, kw: s.kw }));
// preuve : le même personnage et la même situation dans les six manières
const proof = [...ORDER.map((st) => STYLES[st](fit(character('chat', 'joie', 'coucou'), 172), hash('chat' + st), {})), ...ORDER.map((st) => STYLES[st](fit(SCENES[0].parts, 172), hash('sc' + st), {}))];
fs.writeFileSync('out/obj-manieres.svg', sheet(proof, 6));
cat.total = cat.count + heads.length + SCENES.length + proof.length;
fs.writeFileSync('out/objects.json', JSON.stringify(cat));
console.log(OBJECTS.length, 'objets,', cat.count, 'stickers, total', cat.total, JSON.stringify(cat.sheets), ['animaux', 'scenes1', 'scenes2', 'manieres'].map((n) => n + ' ' + fs.statSync(`out/obj-${n}.svg`).size + ' NaN ' + (fs.readFileSync(`out/obj-${n}.svg`, 'utf8').match(/NaN/g) || []).length).join(' | '), 'NaN:', Object.keys(cat.sheets).map((w) => (fs.readFileSync(`out/obj-${w}.svg`, 'utf8').match(/NaN/g) || []).length).join(','));
