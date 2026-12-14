// Les recettes des 390 Instants « nets » : on rejoue leur générateur avec le kit qui enregistre chaque ligne tracée,
// puis on retrouve chaque tracé dans le fichier du catalogue (sinon le moteur ne saurait pas quoi retracer).
// Chaque ligne garde sa recette (police, taille, place) et son LIEN avec les trois champs du sticker (haut, grand, petit) ;
// chaque pièce graduée (anneau, barre, pile, aiguille) garde sa FORME. Sortie : recettes/instants.json (+ les fichiers de la page avec --page).
import fs from 'fs';
import { PAL, sticker, hash, TEXT_LOG } from './kit.mjs';
import { SK } from './skins.mjs';
import { TYPES } from './types.mjs';

const CAT = '/home/user/meeshy/apps/web/public/stickers/catalogue/svg/instants/';
export const make = (t, i) => {
  const skin = t.skins[i]; const o = { ...t.s[i % t.s.length], ...(t.ov[skin] || {}) }; if (!o.icon) o.icon = t.icon;
  const ti = TYPES.indexOf(t); const k = (ti * 2 + i * 3) % PAL.length;
  return { svg: sticker(SK[skin](o, PAL[k], k, hash(t.id + i))), skin, o, k };
};
const sig = (d) => d.replace(/[^A-Za-z]/g, '');
const start = (d) => { const m = /^M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/.exec(d); return m ? [parseFloat(m[1]), parseFloat(m[2])] : [NaN, NaN]; };
const haut = (s) => String(s ?? '').toUpperCase();
const CHAMPS = ['top', 'big', 'small'];

// Le lien d'une ligne avec les champs : un champ tel quel, un champ en capitales, « haut · petit », ou rien (un chiffre du cadran).
function lienDe(str, f) {
  const direct = CHAMPS.find((c) => f[c] !== undefined && f[c] !== '' && String(f[c]) === str);
  if (direct) return { de: [direct] };
  const capitale = CHAMPS.find((c) => f[c] !== undefined && f[c] !== '' && haut(f[c]) === str);
  if (capitale) return { de: [capitale], maj: true };
  const joint = [f.top, f.small].filter(Boolean).join(' · ');
  if (f.top && f.small && joint === str) return { de: ['top', 'small'], sep: ' · ' };
  if (f.top && f.small && haut(joint) === str) return { de: ['top', 'small'], sep: ' · ', maj: true };
  return { fixe: true };
}

// Les pièces graduées, habillage par habillage : où les trouver dans le fichier du catalogue, et la forme que le moteur leur redonne.
const FORMES = {
  anneau: () => [{ re: /<path d="M120 44A62 62 [^"]*" fill="none" stroke="url\(#gA\d+\)" stroke-width="16"/, forme: { f: 'arc', cx: 120, cy: 106, r: 62, a0: -90, tour: 360, min: 0.03, max: 0.999 } }],
  jauge: () => [
    { re: /<path d="M48 148A72 72 [^"]*" fill="none" stroke="[^"]*" stroke-width="18"/g, rang: 1, forme: { f: 'arc', cx: 120, cy: 148, r: 72, a0: 180, tour: 180, min: 0.03, max: 1 } },
    { re: /<circle cx="[\d.]+" cy="[\d.]+" r="10" fill="#fff" stroke=/, forme: { f: 'point', cx: 120, cy: 148, r: 72, a0: 180, tour: 180, min: 0.03, max: 1 } },
  ],
  barre: () => [{ re: /<rect x="34" y="120" width="[\d.]+" height="16" rx="8" fill="url/, forme: { f: 'largeur', plein: 172, plancher: 16, min: 0, max: 1 } }],
  pile: () => [{ re: /<rect x="33" y="77" width="[\d.]+" height="74" rx="15"/, forme: { f: 'largeur', plein: 158, plancher: 22, min: 0, max: 1, teintes: [[0.2, ['#ef4444', '#fb7185']], [0.5, ['#f59e0b', '#fde047']], [1, ['#22c55e', '#a3e635']]] } }],
  lecteur: () => [
    { re: /<rect x="30" y="142" width="[\d.]+" height="6" rx="3" fill="url/, forme: { f: 'largeur', plein: 180, plancher: 0, min: 0, max: 1 } },
    { re: /<circle cx="[\d.]+" cy="145" r="6"/, forme: { f: 'glisse', x0: 30, plein: 180, min: 0, max: 1 } },
  ],
  cadran: (o) => ((o.kind || 'heure') === 'heure' ? [
    { re: /<path d="M120 120L[\d. -]+" fill="none" stroke="[^"]*" stroke-width="8"/, forme: { f: 'aiguille', len: 38, lecture: 'heures' } },
    { re: /<path d="M120 120L[\d. -]+" fill="none" stroke="[^"]*" stroke-width="5"/, forme: { f: 'aiguille', len: 58, lecture: 'minutes' } },
  ] : o.kind === 'vitesse' ? [
    { re: /<path d="M120 120L[\d. -]+" fill="none" stroke="#ef4444" stroke-width="5"/, forme: { f: 'aiguille', len: 58, a0: 135, tour: 270, min: 0, max: 1 } },
  ] : o.kind === 'boussole' ? [] : [
    { re: /<path d="M120 120L120 58A62 62 [^"]*"/, forme: { f: 'part', r: 62, min: 0.02, max: 0.98 } },
  ]),
};
// le défaut de `pct` que chaque habillage prend quand le type n'en donne pas
const PCT_DEFAUT = { anneau: 0.6, jauge: 0.6, barre: 0.6, pile: 0.5, lecteur: 0.4, cadran: 0.5 };

const attendus = {};
const rows = []; const stats = { stickers: 0, lignes: 0, absentes: 0, sansFichier: 0, liens: {}, formes: 0, formesAbsentes: 0, icones: 0, iconesRetablies: 0 };
for (const t of TYPES) t.skins.forEach((_, i) => {
  const before = TEXT_LOG.length; const it = make(t, i); const logs = TEXT_LOG.slice(before);
  const id = `${t.id}-${it.skin}`; const file = CAT + id + '.svg';
  if (!fs.existsSync(file)) { stats.sansFichier += 1; return; }
  let svg = fs.readFileSync(file, 'utf8');
  // Le catalogue a tronqué l'échelle des pictogrammes (0,09 est devenu 0 : le pictogramme a disparu ; 0,19 est devenu 0,1). On rend ici celle du générateur.
  const mine = [...it.svg.matchAll(/<g transform="translate\((-?[\d.]+) (-?[\d.]+)\) scale\(([\d.]+)\)"/g)];
  const theirs = [...svg.matchAll(/<g transform="translate\((-?[\d.]+) (-?[\d.]+)\) scale\(([\d.]+)\)"/g)];
  if (mine.length === theirs.length) {
    theirs.map((m, n) => [m, mine[n]]).reverse().forEach(([m, g]) => { stats.icones += 1; if (m[0] !== g[0]) { stats.iconesRetablies += 1; svg = svg.slice(0, m.index) + g[0] + svg.slice(m.index + m[0].length); } });
  } else stats.iconesDiverses = (stats.iconesDiverses || 0) + 1;
  const kept = [];
  for (const rec of logs) {
    const needle = rec.kind === 'arc' ? rec.g : ` d="${rec.d}"`;
    if (rec.kind === 'arc' ? !rec.g : !rec.d) continue;
    if (!it.svg.includes(needle)) continue; // une ligne intermédiaire (essai sur une ligne avant la coupe en deux)
    const twin = kept.findIndex((k) => (k.kind === 'arc' ? k.g === rec.g : k.d === rec.d));
    // `lines()` trace d'abord par `text()` : les deux laissent le même tracé, et c'est la recette « lignes » (avec sa coupe en deux) qu'on garde
    if (twin >= 0) { if (rec.kind === 'lignes' && !kept[twin].kind) kept[twin] = rec; continue; }
    kept.push(rec);
  }
  const fields = { top: it.o.top, big: it.o.big, small: it.o.small };
  const attendu = { lignes: [], formes: [] };
  // les volets : une lettre du grand champ par volet, dans l'ordre (une espace ne laisse pas de volet)
  const lettres = it.skin === 'volets' ? [...haut(fields.big)].map((ch, n) => ({ ch, n })).filter((x) => x.ch !== ' ') : [];
  const textes = kept.map((rec, n) => {
    let lien = lienDe(rec.str, fields);
    if (it.skin === 'volets' && rec.font === 'bebas' && rec.size === 52 && lettres.length && lettres[0].ch === rec.str) { const l = lettres.shift(); lien = { de: ['big'], maj: true, lettre: l.n, sur: [...haut(fields.big)].length }; }
    // Le catalogue a allégé les coordonnées (au dixième, parfois à l'unité) : un tracé se reconnaît à la suite de ses commandes
    // et à son point de départ, à l'arrondi près.
    let present = false;
    if (rec.kind === 'arc') {
      // un texte en cercle : un groupe de glyphes tournés ; le catalogue a mis en commun les glyphes répétés (<use>)
      const angles = [...rec.g.matchAll(/transform="rotate\((-?[\d.]+)/g)].map((m) => parseFloat(m[1]));
      const hit = [...svg.matchAll(/<g fill="[^"]*">((?:<(?:use|path) [^>]*transform="rotate\([^>]*\/>)+)<\/g>/g)].find((m) => {
        const found = [...m[1].matchAll(/transform="rotate\((-?[\d.]+)/g)].map((x) => parseFloat(x[1]));
        return found.length === angles.length && found.every((a, j) => Math.abs(a - angles[j]) <= 0.11);
      });
      if (hit) { present = true; svg = svg.slice(0, hit.index) + `<g data-t="${n}"` + hit[0].slice(2) + svg.slice(hit.index + hit[0].length); }
    } else {
      const want = sig(rec.d); const [x0, y0] = start(rec.d);
      const hits = [...svg.matchAll(/<path((?: [a-z-]+="[^"]*")*?) d="([^"]+)"/g)].filter((m) => { if (m[1].includes('data-t=') || sig(m[2]) !== want) return false; const [x, y] = start(m[2]); return Math.abs(x - x0) <= 1.01 && Math.abs(y - y0) <= 1.01; });
      if (hits.length) { present = true; hits.reverse().forEach((m) => { svg = svg.slice(0, m.index) + `<path data-t="${n}"` + m[0].slice(5) + svg.slice(m.index + m[0].length); }); }
    }
    stats.lignes += 1; if (!present) stats.absentes += 1;
    const nom = lien.fixe ? 'fixe' : lien.lettre !== undefined ? 'volet' : lien.de.join('+') + (lien.maj ? ' en capitales' : ''); stats.liens[nom] = (stats.liens[nom] || 0) + 1;
    const { d, g, ...recipe } = rec; attendu.lignes.push(rec.kind === 'arc' ? g : d); return { ...recipe, ...lien, present };
  });
  const formes = (FORMES[it.skin]?.(it.o) ?? []).map((piece, n) => {
    const all = piece.re.global ? [...svg.matchAll(piece.re)] : [piece.re.exec(svg)].filter(Boolean);
    const m = all[piece.rang ?? 0];
    stats.formes += 1;
    { const src = piece.re.global ? [...it.svg.matchAll(piece.re)] : [piece.re.exec(it.svg)].filter(Boolean); const el = src[piece.rang ?? 0]; const tail = el ? it.svg.slice(el.index, it.svg.indexOf('>', el.index)) : ''; attendu.formes.push(Object.fromEntries([...tail.matchAll(/ (d|width|cx|cy|fill)="([^"]*)"/g)].map((a) => [a[1], a[2]]))); }
    if (!m) { stats.formesAbsentes += 1; return { ...piece.forme, present: false }; }
    const tag = /^<[a-z]+/.exec(m[0])[0];
    svg = svg.slice(0, m.index) + `${tag} data-f="${n}"` + m[0].slice(tag.length) + svg.slice(m.index + m[0].length);
    return { ...piece.forme, present: true };
  });
  const nombres = Object.fromEntries(['h', 'm', 'pct', 'phase', 'v'].filter((k) => it.o[k] !== undefined).map((k) => [k, it.o[k]]));
  if (formes.length && nombres.pct === undefined && formes.some((f) => f.lecture === undefined)) nombres.pct = PCT_DEFAUT[it.skin];
  stats.stickers += 1;
  attendus['instants.' + id] = attendu;
  rows.push({ id: 'instants.' + id, type: t.id, fam: t.fam, skin: it.skin, titre: t.title, src: t.src, humeur: t.mood, champs: Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])), nombres, textes, formes, svg });
});
fs.mkdirSync('recettes', { recursive: true });
fs.writeFileSync('recettes/instants.json', '[\n' + rows.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
fs.writeFileSync('recettes/attendus.json', JSON.stringify(attendus));
console.log(JSON.stringify(stats));
const bad = rows.filter((r) => r.textes.some((x) => !x.present) || r.formes.some((x) => !x.present)); console.log('stickers avec une ligne ou une pièce absente du catalogue :', bad.length, bad.slice(0, 8).map((r) => r.id).join(' '));
const fixes = rows.flatMap((r) => r.textes.filter((x) => x.fixe).map((x) => `${r.skin}: ${x.str}`)); console.log('lignes fixes :', fixes.length, [...new Set(fixes)].join(' | '));
console.log('taille', Math.round(fs.statSync('recettes/instants.json').size / 1024), 'Ko');

if (process.argv.includes('--page')) {
  // Dans la page, plusieurs dessins vivent dans le même document : leurs identifiants, leur classe d'animation et leurs images clés
  // prennent un préfixe propre à chaque sticker, sinon le dégradé ou le mouvement de l'un s'applique à l'autre.
  const scope = (svg, p) => svg
    .replace(/ id="([^"]+)"/g, ` id="${p}$1"`).replace(/href="#([^"]+)"/g, `href="#${p}$1"`).replace(/url\(#([^)]+)\)/g, `url(#${p}$1)`)
    .replace(/class="mm"/g, `class="${p}mm"`).replace(/\.mm\{/g, `.${p}mm{`).replace(/@keyframes (m[A-Z])\{/g, `@keyframes ${p}$1{`).replace(/animation:(m[A-Z]) /g, `animation:${p}$1 `);
  const page = '/home/user/v6/moteurs/page/data/';
  const fams = [...new Set(rows.map((r) => r.fam))];
  for (const fam of fams) {
    const list = rows.map((r, n) => ({ r, n })).filter(({ r }) => r.fam === fam).map(({ r: { humeur, ...r }, n }) => ({ ...r, cle: r.id, textes: r.textes.map(({ present, ...x }) => x), formes: r.formes.map(({ present, ...x }) => x), svg: scope(r.svg, `q${n}_`) }));
    fs.writeFileSync(`${page}anciens-${fam}.json`, '[\n' + list.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
    console.log(`anciens-${fam}.json`, list.length, Math.round(fs.statSync(`${page}anciens-${fam}.json`).size / 1024), 'Ko');
  }
}
