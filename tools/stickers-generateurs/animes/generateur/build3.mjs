// Stickers animés par morceaux : un SVG autonome par sticker (viewBox 0 0 240 240, style embarqué) + le catalogue.
import fs from 'fs';
import { STICKERS } from './akit.mjs';
import './anim.mjs';
import './anim2.mjs';
import { file, bodyOf } from './akit.mjs';
for (const m of ['./anim3.mjs', './anim4.mjs']) if (fs.existsSync(new URL(m, import.meta.url))) await import(m);
fs.mkdirSync('out/anim', { recursive: true });
const only = process.argv[2]; const list = STICKERS.filter((s) => !only || s.cat === only || s.id === only);
const seen = new Set(); list.forEach((s) => { if (seen.has(s.id)) throw new Error('id en double ' + s.id); seen.add(s.id); });
const items = list.map((s, i) => { const svg = file(s, 'k' + i.toString(36) + '-'); if (!only) fs.writeFileSync(`out/anim/${s.id}.svg`, svg); return { id: s.id, title: s.title, cat: s.cat, mood: s.mood, kw: s.kw, slots: s.slots, duo: s.duo, svg, bytes: svg.length }; });
fs.writeFileSync(only ? 'out/anim-part.json' : 'out/anim.json', JSON.stringify(items));
console.log(items.length, 'stickers', Math.round(items.reduce((a, b) => a + b.bytes, 0) / 1024) + ' Ko', '· max', Math.max(...items.map((i) => i.bytes)), '\n' + items.map((i) => i.id + ':' + Math.round(i.bytes / 1024)).join(' '));
// pour les planches du canvas : corps et style bruts ($ = préfixe à poser), sans identifiant ni référence
if (!only) {
  const raw = list.map((s) => ({ id: s.id, title: s.title, cat: s.cat, mood: s.mood, kw: s.kw, slots: s.slots, duo: s.duo, capText: s.capText, body: bodyOf(s.layers), css: s.css, proto: s.caps ? { body: bodyOf(s.base) + '<g class="$cp">' + Object.entries(s.caps).map(([l, t]) => `<g class="cap-${l}">${t}</g>`).join('') + '</g>', css: s.baseCss } : undefined }));
  fs.writeFileSync('out/anim-raw.json', JSON.stringify(raw));
  console.log('brut', Math.round(JSON.stringify(raw).length / 1024) + ' Ko');
}
