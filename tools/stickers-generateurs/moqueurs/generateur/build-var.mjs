// Variantes par langue des stickers moqueurs à texte : même habillage, même graine, texte de la langue.
// Sortie : out/mqv/<lang>/<id>.svg et out/mqv.json ({ id, lang, text, svg }) pour les tests.
import fs from 'fs';
import { file } from './akit.mjs';
import { SKINS } from './mskins.mjs';
import { PHRASES, POOLS } from './phrases.mjs';
import { DROPS } from './kit.mjs';

const LANGS = ['en', 'es', 'pt', 'de', 'it', 'ar'];
const PER = +(process.env.PER || 4);
const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const list = [];
PHRASES.forEach((p, n) => {
  const pool = POOLS[p.cat]; const picks = [];
  for (let k = 0; picks.length < PER && k < pool.length; k++) picks.push(pool[(n + k * 2) % pool.length]);
  const seen = new Set();
  picks.forEach(([skin, opt], j) => {
    if (seen.has(skin)) return; seen.add(skin);
    if (skin === 'bonhomme' && p.text.length > 22) return;
    list.push({ id: `${p.id}-${skin.toLowerCase()}`, n, j, skin, opt: opt || {}, titles: p.titles });
  });
});
const out = [];
const drops = [];
list.forEach((s, i) => {
  if (only && !only.has(s.id)) return;
  LANGS.forEach((lang, k) => {
    const text = s.titles[k];
    const before = DROPS.length;
    const r = SKINS[s.skin](text, s.n * 3 + s.j, s.opt);
    if (DROPS.length > before) drops.push(`${s.id} ${lang} « ${text} » perd ${[...new Set(DROPS.slice(before))].join('')}`);
    const svg = file({ title: text, layers: r.layers, css: r.css }, 'z' + i.toString(36) + lang + '-');
    fs.mkdirSync(`out/mqv/${lang}`, { recursive: true });
    fs.writeFileSync(`out/mqv/${lang}/${s.id}.svg`, svg);
    out.push({ id: `${lang}/${s.id}`, lang, text, svg });
  });
});
fs.writeFileSync('out/mqv.json', JSON.stringify(out.map(({ id, svg }) => ({ id, svg }))));
fs.writeFileSync('out/mqv-texts.json', JSON.stringify(out.map(({ id, lang, text }) => ({ id, lang, text }))));
console.log(`${out.length} variantes, ${list.length} familles`);
if (drops.length) { console.log(`${drops.length} pertes de caractères :`); console.log(drops.slice(0, 40).join('\n')); }
