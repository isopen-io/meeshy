// Construit les stickers moqueurs : chaque texte dans plusieurs habillages (net et fait main), plus les illustrés.
// Sortie : out/mq/<id>.svg, out/mq-catalog.json (sens en 7 langues), out/mq.json (pour les tests et les planches).
import fs from 'fs';
import { file } from './akit.mjs';
import { SKINS, MODE, SKIN_NAMES } from './mskins.mjs';
import { PHRASES, POOLS, CATS } from './phrases.mjs';
import { ILLUS } from './illus.mjs';

const LANGS = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];
const PER = +(process.env.PER || 4);
const list = [];
PHRASES.forEach((p, n) => {
  const pool = POOLS[p.cat]; const picks = [];
  for (let k = 0; picks.length < PER && k < pool.length; k++) picks.push(pool[(n + k * 2) % pool.length]);
  const seen = new Set();
  picks.forEach(([skin, opt], j) => {
    if (seen.has(skin)) return; seen.add(skin);
    if (skin === 'bonhomme' && p.text.length > 22) return;
    const r = SKINS[skin](p.text, n * 3 + j, opt || {});
    list.push({ id: `${p.id}-${skin.toLowerCase()}`, text: p.text, cat: p.cat, mood: p.mood, mode: MODE[skin], skin, titles: [p.text, ...p.titles], kw: p.kw, layers: r.layers, css: r.css });
  });
});
const SHRINK = new Set(['bonhomme-qui-fond', 'glace-fondue', 'popcorn', 'porte-claquee', 'thermometre-explose', 'toc-toc-porte', 'visage-chaud-main', 'visage-chaud', 'visage-gele-main', 'visage-gele', 'yeux-laser-main', 'yeux-laser']);
const shrink = (layers) => ['<g transform="translate(14.4 14.4) scale(.88)">', ...layers, '</g>'];
ILLUS.forEach((s) => list.push({ id: s.id, text: s.titles[0], cat: s.cat, mood: s.mood, mode: s.mode, skin: 'illustre', titles: null, rawTitles: s.titles, kw: s.kw, layers: SHRINK.has(s.id) ? shrink(s.layers) : s.layers, css: s.css }));

const FR_ILLUS = JSON.parse(fs.readFileSync(new URL('./illus-fr.json', import.meta.url)));
fs.mkdirSync('out/mq', { recursive: true });
const seen = new Set(); const items = [];
list.forEach((s, i) => {
  if (seen.has(s.id)) throw new Error('id en double ' + s.id); seen.add(s.id);
  const titles = s.titles || [FR_ILLUS[s.id] || s.id, ...s.rawTitles];
  const svg = file({ title: titles[0], layers: s.layers, css: s.css }, 'z' + i.toString(36) + '-');
  fs.writeFileSync(`out/mq/${s.id}.svg`, svg);
  items.push({ id: s.id, svg, bytes: svg.length, cat: s.cat, mood: s.mood, mode: s.mode, skin: s.skin, titles: Object.fromEntries(LANGS.map((l, k) => [l, titles[k]])), kw: Object.fromEntries(LANGS.map((l, k) => [l, s.kw.map((row) => row[k])])) });
});
fs.writeFileSync('out/mq.json', JSON.stringify(items.map(({ id, svg }) => ({ id, svg }))));
const catalog = {
  version: 1, count: items.length, viewBox: '0 0 240 240', languages: LANGS,
  cats: Object.fromEntries(Object.entries(CATS).map(([k, v]) => [k, Object.fromEntries(LANGS.map((l, i) => [l, v[i]]))])),
  skins: SKIN_NAMES,
  stickers: items.map(({ svg, ...rest }) => ({ ...rest, file: `svg/${rest.id}.svg` })),
};
fs.writeFileSync('out/mq-catalog.json', JSON.stringify(catalog, null, 1));
const by = (k) => items.reduce((a, s) => ((a[s[k]] = (a[s[k]] || 0) + 1), a), {});
console.log(items.length, 'stickers ·', Math.round(items.reduce((a, b) => a + b.bytes, 0) / 1024), 'Ko · max', Math.max(...items.map((i) => i.bytes)));
console.log(by('cat'), by('mode'), by('skin'));
