import json, html
C = json.load(open('/tmp/hm/out/catalog.json'))
URL = {'tags':'cebeb86f05ed3b02b6883ff7f8e48766','amour':'384dd954af4fbde6328860bece953dcf','proches':'f02b2586ae393e4d429cb1711ca6251c','boulot':'1d4a8305651826e6a9387308e9d2bdb1','metiers':'9ae96c7d699a53ac6286b1c2bc41ae2a','ecole':'4b52374c1f92a991fb9ee75ee50827c8','instants1':'280927d93ec10eee2e8190dcd51a6610','instants2':'83188704c278b966e44a5332afa756e3','instants3':'8f1f76793f69ae5c3390b9b18acc9edf','pinceau':'5f820f85d62c9b8a884251aaf29d3811','live':'4ff60036e9982db34749784921202ced'}
OUT = '/home/user/stk-canvas/project/'
FONTS = '<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&amp;family=Nunito:wght@400;600;700;800&amp;display=swap" rel="stylesheet">'
def sheet_css(names): return ''.join('.sh-%s{background-image:url(/_blob/%s);background-repeat:no-repeat}' % (n, URL[n]) for n in names)
def doc(title, helmet, body, script, w, h):
    return f'''<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>{html.escape(title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
{helmet}
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
{script}
</script>
</body>
</html>
'''
BASE = 'body{margin:0}\na{color:#0f766e}a:hover{color:#115e59}\n'
PLAIN = 'class Component extends DCLogic {\nrenderVals() {\nreturn {};\n}\n}'
T = 128

def catalogue(fname, title, h1, lead, chips, sheets):
    parts = []; H = 48
    head = f'<div style="display: flex; flex-direction: column; gap: 14px; height: {240 if chips else 184}px"><h1 style="margin: 0; font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 52px; line-height: 56px; height: 56px; white-space: nowrap">{h1}</h1><p style="margin: 0; font-size: 19px; line-height: 28px; height: 84px; max-width: 1180px; color: #3d3a66">{lead}</p>'
    if chips: head += '<div style="display: flex; gap: 10px; height: 40px">' + ''.join(f'<span style="display: flex; align-items: center; height: 40px; padding: 0 16px; border-radius: 20px; background: #ffffff; border: 1px solid #e4e0f5; font-weight: 800; font-size: 15px; white-space: nowrap">{c}</span>' for c in chips) + '</div>'
    head += '</div>'
    parts.append(head); H += (240 if chips else 184)
    for sh in sheets:
        for s in C['sheets'][sh]['sections']:
            hh = T * s['rows']; note = s.get('note') or ''
            sec = f'<div style="display: flex; flex-direction: column; gap: 8px"><div style="display: flex; align-items: baseline; gap: 14px; height: 40px"><h2 style="margin: 0; font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 30px; line-height: 40px; white-space: nowrap">{html.escape(s["title"])}</h2><span style="font-size: 15px; font-weight: 800; color: #0f766e; white-space: nowrap">{s["count"]} stickers</span>'
            if note: sec += f'<span style="font-size: 15px; color: #4b4870; white-space: nowrap">{html.escape(note)}</span>'
            sec += f'</div><div class="sh-{sh}" role="img" aria-label="{html.escape(s["title"])} : {s["count"]} stickers animés" style="width: 1280px; height: {hh}px; background-size: 1280px auto; background-position: 0 -{T * s["row0"]}px"></div></div>'
            parts.append(sec); H += 28 + 40 + 8 + hh
    H += 56
    body = f'<div style="width: 1360px; height: {H}px; box-sizing: border-box; padding: 48px 40px 56px; background: #f7f5ff; font-family: Nunito, sans-serif; color: #1c1941; display: flex; flex-direction: column; gap: 28px; overflow: hidden">' + '\n'.join(parts) + '</div>'
    open(OUT + fname, 'w').write(doc(title, FONTS + '\n<style>\n' + BASE + sheet_css(sheets) + '\n</style>', body, PLAIN, 1360, H))
    return H

n = C['count']
H = {}
H['Mots.dc.html'] = catalogue('Mots.dc.html', 'Fait main : tags, calligraphie et messages', 'Fait main : tags, calligraphie, messages', 'Fini les formes géométriques. Chaque sticker est tracé comme à la main, à la plume, au pinceau, à la bombe, à la craie ou au tampon, et son trait tremble comme un dessin animé image par image. Chaque style est un contenant : il accepte n’importe quel texte.', [f'{n} stickers animés', '21 styles de texte', '19 profils', '12 familles d’Instants', '12 humeurs'], ['tags', 'amour', 'proches'])
H['Metiers.dc.html'] = catalogue('Metiers.dc.html', 'Au travail, en cours, sur la route', 'Au travail, en cours, sur la route', 'Le même moteur, d’autres vies : le post-it du bureau, le tampon du patron, le carnet de l’ingénieur, l’ordonnance du médecin, le tampon de l’avocat, la carte d’embarquement du pilote, l’ardoise de l’élève.', None, ['boulot', 'metiers', 'ecole'])
H['Instants.dc.html'] = catalogue('Instants.dc.html', 'Instants : la donnée vient du téléphone', 'Instants : le téléphone donne, le style dessine', 'L’heure, le lieu, la durée, la distance, le temps, la température, la saison, le mois, la batterie, l’événement et le monument se remplissent tout seuls à l’envoi. Chaque donnée existe en plusieurs styles, et se combine avec les autres.', None, ['instants1', 'instants2', 'instants3', 'pinceau'])
json.dump(H, open('/home/user/stk-canvas/gen/heights.json', 'w'))
print(H)

# ------------------------------------------------------------------ Écris ton Instant
LIVE_KEYS = json.load(open('/tmp/hm/out/extra.json'))['live']['keys']
ix = {k: i for i, k in enumerate(LIVE_KEYS)}
S = 150
LEX_LIVE = {
 'joie':['mdr','ptdr','lol','haha','content','contente','heureux','heureuse','super','genial','top','trop bien','yes','parfait','chanme','style','bien joue','bravo'],
 'amour':['je t aime','jtm','amour','love','bisous','bisou','coeur','cheri','cherie','crush','adore','manques','calin','aime'],
 'rage':['grr','enerve','enervee','colere','rage','marre','saoule','seum','vener','chiant','stop','jamais','insupportable','degoute'],
 'tristesse':['triste','pleure','snif','larme','deprime','peine','dur','desole','desolee','pardon'],
 'coeur-brise':['rupture','quitte','quittee','fini','ghost','ghoste','ghostee','plaque','trompe'],
 'morose':['bof','pff','mouais','lundi','gris','ennui','nul','moyen','osef','balec'],
 'fatigue':['fatigue','fatiguee','creve','crevee','epuise','epuisee','dodo','dormir','sommeil','sieste','ko','flemme','jpp','repos'],
 'faim':['faim','manger','miam','pizza','burger','resto','dejeuner','diner','apero','gouter','table','brunch'],
 'surprise':['quoi','hein','wow','omg','serieux','incroyable','dingue','oups','choque','askip'],
 'peur':['peur','panique','stress','stresse','angoisse','secours','help','retard','examen','partiels','deadline'],
 'fete':['fete','anniversaire','anniv','felicitations','enfin','vendredi','week end','soiree','champagne','victoire','valide','joyeux'],
 'cool':['chill','tranquille','zen','oklm','relax','tkt','inquiete','courage','arrive','route','reunion'],
}
MOODS_LIVE = {'joie':'Joie','amour':'In love','rage':'Rage','tristesse':'Tristesse','coeur-brise':'Cœur brisé','morose':'Morose','fatigue':'Fatigue','faim':'Faim','surprise':'Surprise','peur':'Stress','fete':'Fête','cool':'Cool'}
live_script = r'''
const IX = __IX__;
const S = 150, K = S / 264;
const INK = '#1c1941';
const ADV = { 'Permanent Marker': 0.56, 'Caveat Brush': 0.37, 'Gochi Hand': 0.45, 'Tilt Neon': 0.47, 'Bangers': 0.4, 'Fredericka the Great': 0.5, 'Caveat': 0.36, 'Special Elite': 0.6, 'Rye': 0.58, 'Rubik Wet Paint': 0.64, 'Kaushan Script': 0.44, 'Zeyada': 0.34, 'Rubik Spray Paint': 0.64, 'Great Vibes': 0.37, 'UnifrakturCook': 0.46, 'Sedgwick Ave Display': 0.47, 'Knewave': 0.5 };
function split(t) {
  const w = t.split(' ');
  if (t.length <= 10 || w.length === 1) return [t];
  const target = t.length <= 22 ? 2 : t.length <= 40 ? 3 : 4; const per = t.length / target; const out = []; let cur = '';
  w.forEach((x) => { if (cur && (cur + ' ' + x).length > per * 1.18 && out.length < target - 1) { out.push(cur); cur = x; } else cur = cur ? cur + ' ' + x : x; });
  out.push(cur); return out;
}
const HIDE = 'display:none';
function zone(text, box, o) {
  if (!text) return { s: HIDE, t: '' };
  const src = o.upper ? text.toUpperCase() : text; const lines = o.one ? [src] : split(src); const n = lines.length;
  const longest = Math.max(1, Math.max.apply(null, lines.map((l) => l.length)));
  const w = box[2] * K, h = box[3] * K; const size = Math.max(6, Math.floor(Math.min(w / (longest * (ADV[o.font] || 0.55)), h / (n * 1.1))));
  let s = 'position:absolute;left:' + ((box[0] + 12) * K).toFixed(1) + 'px;top:' + ((box[1] + 12) * K).toFixed(1) + 'px;width:' + w.toFixed(1) + 'px;height:' + h.toFixed(1) + 'px;display:flex;align-items:center;justify-content:center;text-align:center;white-space:pre;line-height:1.05;pointer-events:none;font-family:\'' + o.font + '\',cursive;font-size:' + size + 'px;font-weight:' + (o.weight || 400) + ';color:' + (o.color || INK) + ';transform:rotate(' + (o.rot || 0) + 'deg)';
  if (o.stroke) s += ';-webkit-text-stroke:' + Math.max(2, Math.round(size * 0.16)) + 'px ' + o.stroke + ';paint-order:stroke fill';
  if (o.shadow) s += ';text-shadow:' + o.shadow;
  return { s: s, t: lines.join('\n') };
}
const sprite = (key) => { const i = IX[key]; return 'position:absolute;left:0;top:0;width:' + S + 'px;height:' + S + 'px;background-size:' + (10 * S) + 'px auto;background-position:-' + ((i % 10) * S) + 'px -' + (Math.floor(i / 10) * S) + 'px'; };
const handStyle = (cx, cy, len, w, deg, color) => 'position:absolute;left:' + ((cx + 12) * K - (w * K) / 2).toFixed(1) + 'px;top:' + ((cy + 12 - len) * K).toFixed(1) + 'px;width:' + (w * K).toFixed(1) + 'px;height:' + (len * K).toFixed(1) + 'px;background:' + (color || INK) + ';clip-path:polygon(28% 0,72% 0,100% 100%,0 100%);border-radius:40% 40% 2px 2px;transform-origin:50% 100%;transform:rotate(' + deg.toFixed(1) + 'deg)';
const U = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const DZ = { 2: 'vingt', 3: 'trente', 4: 'quarante', 5: 'cinquante' };
const num = (n, fem) => (n === 1 && fem ? 'une' : n < 20 ? U[n] : n % 10 === 0 ? DZ[Math.floor(n / 10)] : n % 10 === 1 ? DZ[Math.floor(n / 10)] + (fem ? ' et une' : ' et un') : DZ[Math.floor(n / 10)] + '-' + U[n % 10]);
function enMots(h, m) {
  const hh = (x) => (x === 0 ? 'minuit' : x === 12 ? 'midi' : num(x, true) + (x === 1 ? ' heure' : ' heures'));
  let s;
  if (m === 0) s = hh(h) + ' pile'; else if (m === 15) s = hh(h) + ' et quart'; else if (m === 30) s = hh(h) + (h === 0 || h === 12 ? ' et demi' : ' et demie'); else if (m === 45) s = hh((h + 1) % 24) + ' moins le quart'; else s = hh(h) + ' ' + num(m);
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function roman(n) { if (!n) return 'N'; const t = [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]; let o = ''; t.forEach((p) => { while (n >= p[0]) { o += p[1]; n -= p[0]; } }); return o; }
const warm = (v) => (v <= 0 ? '#1d4ed8' : v <= 12 ? '#0e7490' : v <= 22 ? '#b45309' : v <= 30 ? '#c2410c' : '#b91c1c');
const MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const two = (n) => (n < 10 ? '0' : '') + n;
const nowTime = () => { const d = new Date(); return two(d.getHours()) + ':' + two(d.getMinutes()); };
const LEXC = __LEX__;
const MOODS = __MOODS__;
const norm = (s) => ' ' + s.toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’'·\-]/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/ +/g, ' ').trim() + ' ';
const STOP = ' le la les de des du un une et a au aux en dans je tu il elle on nous vous ils elles est es suis c j t l d m s n qu que qui pas ne ce se me te mon ma mes ton ta tes son sa ses pour par sur avec mais ou donc y ai as trop tres plus moins tout tous toute cette ces cet comme quand alors aussi encore vraiment quoi oui non fait vais vas ca cela etre avoir bien ';
function semantics(raw) {
  const text = norm(raw);
  let mood = null, best = 0;
  Object.keys(LEXC).forEach((m) => { let n = 0; LEXC[m].forEach((k) => { if (text.indexOf(' ' + k + ' ') >= 0) n += 1; }); if (n > best) { best = n; mood = m; } });
  const seen = {}; const kws = [];
  raw.toLowerCase().split(/[^a-z0-9àâäçéèêëîïôöùûüÿœæ]+/).forEach((w) => { const n = norm(w).trim(); if (n.length >= 3 && STOP.indexOf(' ' + n + ' ') < 0 && !seen[n] && kws.length < 5) { seen[n] = 1; kws.push(w); } });
  const whole = raw.trim().toLowerCase();
  if (!kws.length && norm(whole).trim()) kws.push(whole);
  return { mood: mood, moodLabel: mood ? MOODS[mood] : 'Neutre', kws: kws };
}
class Component extends DCLogic {
  constructor(p) { super(p); this.state = { text: 'TKT', time: nowTime(), place: 'Paris', temp: 7, batt: 12, sel: 1, saved: [], probe: '' }; }
  renderVals() {
    const st = this.state; const text = st.text || ' '; const place = st.place || ' ';
    const parts = (st.time || '00:00').split(':'); const h = Math.min(23, parseInt(parts[0], 10) || 0), m = Math.min(59, parseInt(parts[1], 10) || 0);
    const hhmm = two(h) + ':' + two(m); const hm2 = h + '\u00a0h\u00a0' + two(m); const temp = Number(st.temp), batt = Number(st.batt);
    const deg = (temp < 0 ? '−' + -temp : '' + temp) + '°';
    const now = new Date();
    const tile = (label, key, zs, extra) => {
      const z = zs.concat([null, null, null]).slice(0, 3).map((x) => x || { s: HIDE, t: '' });
      const e = extra || {};
      return { label: label, bg: key ? sprite(key) : HIDE, z1s: z[0].s, z1t: z[0].t, z2s: z[1].s, z2t: z[1].t, z3s: z[2].s, z3t: z[2].t, h1: e.h1 || HIDE, h2: e.h2 || HIDE, dot: e.dot || HIDE, bar: e.bar || HIDE };
    };
    const hands = (cx, cy, r) => ({ h1: handStyle(cx, cy, r * 0.52, r * 0.15, ((h % 12) + m / 60) * 30), h2: handStyle(cx, cy, r * 0.8, r * 0.1, m * 6), dot: 'position:absolute;left:' + ((cx + 12) * K - 4).toFixed(1) + 'px;top:' + ((cy + 12) * K - 4).toFixed(1) + 'px;width:8px;height:8px;border-radius:50%;background:' + INK });
    const battColor = batt <= 15 ? '#e03131' : batt <= 45 ? '#f59f00' : '#2f9e44';
    const libre = [
      tile('Papier déchiré', 'paper', [zone(text, [42, 62, 156, 124], { font: 'Permanent Marker', color: '#1d3fa8' })]),
      tile('Post-it', 'postit', [zone(text, [46, 56, 148, 136], { font: 'Caveat Brush' })]),
      tile('Bulle', 'bubble', [zone(text, [42, 58, 156, 100], { font: 'Gochi Hand' })]),
      tile('Néon', 'neon', [zone(text, [40, 68, 160, 104], { font: 'Tilt Neon', color: '#ffffff', shadow: '0 0 5px #ff3df2,0 0 12px #ff3df2' })]),
      tile('BD', 'comic', [zone(text, [50, 70, 140, 100], { font: 'Bangers', color: '#ffffff', stroke: INK, upper: true, rot: -6 })]),
      tile('Craie', 'chalk', [zone(text, [40, 58, 160, 124], { font: 'Fredericka the Great', color: '#ffffff' })]),
      tile('Carnet', 'notebook', [zone(text, [62, 58, 138, 128], { font: 'Caveat', weight: 700, color: '#1d3fa8' })]),
      tile('Étiquette', 'label', [zone(text, [80, 74, 124, 94], { font: 'Special Elite', color: '#3b2a1a' })]),
      tile('Billet', 'ticket', [zone(text, [42, 90, 120, 82], { font: 'Rye', color: '#7a3b12' })]),
      tile('Affiche', 'western', [zone(text, [48, 74, 144, 100], { font: 'Rye', color: '#4a2c12', upper: true })]),
      tile('Tampon', 'stamp', [zone(text, [40, 78, 160, 84], { font: 'Special Elite', weight: 700, color: '#c1121f', upper: true })]),
      tile('Peinture fraîche', 'wet', [zone(text, [40, 66, 160, 112], { font: 'Rubik Wet Paint', color: '#c6ff4d', upper: true })]),
      tile('Aquarelle', 'wash', [zone(text, [34, 56, 172, 128], { font: 'Kaushan Script', rot: -4 })]),
      tile('Ordonnance', 'scribble', [zone(text, [42, 88, 156, 92], { font: 'Zeyada', color: '#1d3fa8' })]),
      tile('Bombe', 'spray', [zone(text, [26, 52, 188, 136], { font: 'Rubik Spray Paint', stroke: '#ffffff', upper: true, rot: -5 })]),
      tile('Tag', 'tag', [zone(text, [14, 30, 212, 180], { font: 'Sedgwick Ave Display', color: '#ff7ac2', stroke: INK, shadow: '4px 5px 0 #22d3ee', upper: true, rot: -7 })]),
    ];
    const heure = [
      tile('Cadran au pinceau', 'cadran', [], hands(120, 120, 80)),
      tile('Montre', 'montre', [], hands(120, 120, 56)),
      tile('Réveil', 'reveil', [zone(hhmm, [82, 108, 76, 48], { font: 'Permanent Marker', one: true })]),
      tile('Volets', 'flip', [zone(two(h), [30, 72, 74, 96], { font: 'Bangers', color: '#fffdf3', one: true }), zone(two(m), [136, 72, 74, 96], { font: 'Bangers', color: '#fffdf3', one: true })]),
      tile('Néon', 'neon2', [zone(hhmm, [40, 68, 160, 104], { font: 'Tilt Neon', color: '#ffffff', shadow: '0 0 5px #3df5ff,0 0 12px #3df5ff', one: true })]),
      tile('En toutes lettres', null, [zone(enMots(h, m), [10, 30, 220, 180], { font: 'Great Vibes', color: '#8a1538', rot: -5 })]),
      tile('Chiffres romains', null, [zone(roman(h) + ' · ' + roman(m), [14, 36, 212, 168], { font: 'UnifrakturCook', weight: 700, color: INK, one: true })]),
      tile('BD', 'comic2', [zone(hhmm, [50, 70, 140, 100], { font: 'Bangers', color: '#1c1941', one: true, rot: -6 })]),
    ];
    const mercTop = 150 - ((Math.max(-10, Math.min(42, temp)) + 10) / 52) * 96;
    const donnees = [
      tile('Épingle', 'epingle', [zone(place, [20, 158, 200, 66], { font: 'Permanent Marker', rot: -3 })]),
      tile('Panneau', 'panneau', [zone(place, [38, 70, 164, 68], { font: 'Bangers', upper: true })]),
      tile('Carte', 'carte', [zone(place, [42, 172, 156, 42], { font: 'Caveat Brush', one: true })]),
      tile('Cachet', 'stamp', [zone(place, [40, 78, 160, 84], { font: 'Special Elite', weight: 700, color: '#c1121f', upper: true })]),
      tile('Thermomètre', 'thermo', [zone(deg, [112, 62, 116, 112], { font: 'Permanent Marker', color: warm(temp), one: true, rot: -4 })], { bar: 'position:absolute;left:' + ((64.5 + 12) * K).toFixed(1) + 'px;top:' + ((mercTop + 12) * K).toFixed(1) + 'px;width:' + (11 * K).toFixed(1) + 'px;height:' + ((184 - mercTop) * K).toFixed(1) + 'px;background:' + warm(temp) + ';border-radius:4px', dot: 'position:absolute;left:' + ((51 + 12) * K).toFixed(1) + 'px;top:' + ((165 + 12) * K).toFixed(1) + 'px;width:' + (38 * K).toFixed(1) + 'px;height:' + (38 * K).toFixed(1) + 'px;border-radius:50%;background:' + warm(temp) }),
      tile('Batterie', 'pile', [zone(batt + ' %', [20, 8, 200, 84], { font: 'Permanent Marker', color: battColor, one: true, rot: -3 })], { bar: 'position:absolute;left:' + ((44 + 12) * K).toFixed(1) + 'px;top:' + ((124 + 12) * K).toFixed(1) + 'px;width:' + (134 * (batt / 100) * K).toFixed(1) + 'px;height:' + (58 * K).toFixed(1) + 'px;background:repeating-linear-gradient(102deg,' + battColor + ' 0 4px,transparent 4px 6px)' }),
      tile('Feuillet du jour', 'feuillet', [zone(MOIS[now.getMonth()], [54, 46, 132, 30], { font: 'Bangers', color: '#ffffff', upper: true, one: true }), zone('' + now.getDate(), [56, 90, 128, 74], { font: 'Permanent Marker', one: true }), zone(JOURS[now.getDay()], [56, 168, 128, 32], { font: 'Caveat Brush', color: '#5b5880', one: true })]),
      tile('Aquarelle', 'wash2', [zone(place, [34, 56, 172, 128], { font: 'Kaushan Script', rot: -4 })]),
    ];
    const combos = [
      tile('Fiche', 'fiche', [zone(place, [94, 44, 108, 46], { font: 'Permanent Marker', one: true }), zone(hhmm, [94, 100, 108, 46], { font: 'Permanent Marker', one: true }), zone(deg, [94, 156, 108, 46], { font: 'Permanent Marker', one: true })]),
      tile('Polaroïd', 'polaroid', [zone(place + ', ' + hm2, [44, 162, 152, 56], { font: 'Gochi Hand' })]),
      tile('Fanions', 'fanions', [zone(text, [22, 108, 196, 108], { font: 'Knewave', color: '#c2255c', stroke: '#ffffff', rot: -4 })]),
      tile('Post-it', 'postit2', [zone('Il est ' + hm2 + ' à ' + place, [46, 56, 148, 136], { font: 'Caveat Brush' })]),
      tile('Craie', 'chalk2', [zone(place + ' · ' + deg, [40, 58, 160, 124], { font: 'Fredericka the Great', color: '#ffffff' })]),
      tile('Papier', 'paper2', [zone('Batterie ' + batt + ' %', [42, 62, 156, 124], { font: 'Permanent Marker', color: '#c81e1e' })]),
      tile('Billet', 'ticket', [zone(place + ' ' + hhmm, [42, 90, 120, 82], { font: 'Rye', color: '#7a3b12' })]),
      tile('Bulle', 'bubble', [zone('Déjà ' + hm2 + ' ?!', [42, 58, 156, 100], { font: 'Gochi Hand' })]),
    ];
    const semT = semantics(text);
    const lieuKws = ['t’es où', 'où es-tu', 'je suis à'].concat(semantics(place).kws.slice(0, 1));
    const heureKws = ['quelle heure', 'heure', 'il est tard'];
    const semOf = (g, i) => {
      if (g === 0 || (g === 3 && i === 2)) return { what: st.text || '', mood: semT.moodLabel, kws: semT.kws };
      if (g === 1) return { what: hhmm, mood: 'Neutre', kws: heureKws };
      if (g === 2 && i === 4) return { what: deg, mood: temp <= 3 ? 'Stress' : temp >= 30 ? 'Fatigue' : 'Cool', kws: ['température', 'degrés', 'il fait', temp <= 8 ? 'froid' : temp >= 26 ? 'chaud' : 'doux'] };
      if (g === 2 && i === 5) return { what: batt + ' %', mood: batt <= 15 ? 'Stress' : 'Cool', kws: ['batterie', 'charge', batt <= 15 ? 'plus de batterie' : 'chargé'] };
      if (g === 2 && i === 6) return { what: now.getDate() + ' ' + MOIS[now.getMonth()].toLowerCase(), mood: 'Neutre', kws: ['quel jour', 'date', 'aujourd’hui', JOURS[now.getDay()].toLowerCase()] };
      if (g === 2) return { what: st.place || '', mood: 'Neutre', kws: lieuKws };
      if (i === 0) return { what: 'lieu, heure, température', mood: 'Neutre', kws: ['t’es où', 'quelle heure', 'il fait', 'météo'] };
      if (i === 4) return { what: 'lieu, température', mood: 'Neutre', kws: ['t’es où', 'il fait', 'météo', 'degrés'] };
      if (i === 5) return { what: 'batterie', mood: batt <= 15 ? 'Stress' : 'Cool', kws: ['batterie', 'charge', 'plus de batterie'] };
      if (i === 7) return { what: 'heure', mood: 'Surprise', kws: ['quelle heure', 'déjà', 'il est tard', 'retard'] };
      return { what: 'lieu, heure', mood: 'Neutre', kws: ['t’es où', 'quelle heure', 'je suis à', 'j’arrive'] };
    };
    const all = [];
    [libre, heure, donnees, combos].forEach((lst, g) => lst.forEach((t, i) => { const id = all.length; const sm = semOf(g, i); t.what = sm.what; t.mood = sm.mood; t.kws = sm.kws; t.box = 'position:relative;display:block;width:150px;height:150px;border:0;padding:0;border-radius:22px;cursor:pointer;background:' + (st.sel === id ? '#d5f5ef;box-shadow:0 0 0 3px #0f766e' : 'transparent'); t.pick = () => this.setState({ sel: id }); all.push(t); }));
    const sel = all[st.sel] || all[1];
    const probe = norm(st.probe || ''); const probing = probe.trim().length > 0; const probeMood = semantics(st.probe || '').moodLabel;
    const saved = st.saved.map((sv) => {
      let why = '';
      sv.nk.forEach((k, j) => { if (!why && probe.indexOf(k) >= 0) why = sv.kws[j]; });
      if (!why && probing && sv.mood !== 'Neutre' && sv.mood === probeMood) why = sv.mood;
      return Object.assign({}, sv, { tag: why || sv.kw, tagStyle: 'font-size:11px;font-weight:800;line-height:14px;height:14px;max-width:88px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:' + (why ? '#0f766e' : '#5b21b6'), wrap: 'width:75px;height:75px;border-radius:14px;' + (why ? 'background:#ccfbf1;box-shadow:0 0 0 2px #0f766e' : probing ? 'opacity:.3' : '') });
    });
    const presets = ['TKT', 'Je t’aime', 'J’ai le seum', 'En réunion', 'Joyeux anniversaire'].map((s) => ({ text: s, pick: () => this.setState({ text: s }) }));
    return {
      text: st.text, time: hhmm, place: st.place, temp: temp, batt: batt, tempLabel: deg, battLabel: batt + ' %',
      libre: libre, heure: heure, donnees: donnees, combos: combos, presets: presets,
      sel: sel, selLabel: sel.label, selWhat: sel.what, selMood: sel.mood, selKws: sel.kws.map((k) => ({ k: k })),
      saved: saved, noSaved: st.saved.length === 0, probe: st.probe, onProbe: (e) => this.setState({ probe: e.target.value }),
      save: () => this.setState({ saved: [{ bg: sel.bg, bar: sel.bar, z1s: sel.z1s, z1t: sel.z1t, z2s: sel.z2s, z2t: sel.z2t, z3s: sel.z3s, z3t: sel.z3t, h1: sel.h1, h2: sel.h2, dot: sel.dot, kw: sel.kws[0] || sel.label, kws: sel.kws.slice(), nk: sel.kws.map((k) => norm(k)), mood: sel.mood }].concat(st.saved).slice(0, 5) }),
      onText: (e) => this.setState({ text: e.target.value }),
      onTime: (e) => this.setState({ time: e.target.value }),
      onPlace: (e) => this.setState({ place: e.target.value }),
      onTemp: (e) => this.setState({ temp: e.target.value }),
      onBatt: (e) => this.setState({ batt: e.target.value }),
      setNow: () => this.setState({ time: nowTime() }),
    };
  }
}
'''.replace('__IX__', json.dumps(ix)).replace('__LEX__', json.dumps({k: [w for w in v if w.isascii()] for k, v in LEX_LIVE.items()}, ensure_ascii=False)).replace('__MOODS__', json.dumps(MOODS_LIVE, ensure_ascii=False))

def slots(v):
    return f'''<span class="sh-live" style="{{{{ {v}.bg }}}}"></span>
<span style="{{{{ {v}.bar }}}}"></span>
<span style="{{{{ {v}.z1s }}}}">{{{{ {v}.z1t }}}}</span>
<span style="{{{{ {v}.z2s }}}}">{{{{ {v}.z2t }}}}</span>
<span style="{{{{ {v}.z3s }}}}">{{{{ {v}.z3t }}}}</span>
<span style="{{{{ {v}.h1 }}}}"></span>
<span style="{{{{ {v}.h2 }}}}"></span>
<span style="{{{{ {v}.dot }}}}"></span>'''
def tile_markup(lst):
    return f'''<div style="display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 10px">
<sc-for list="{{{{ {lst} }}}}" as="t" hint-placeholder-count="8">
<div style="display: flex; flex-direction: column; align-items: center; gap: 6px">
<button onClick="{{{{ t.pick }}}}" aria-label="Choisir le style {{{{ t.label }}}}" style="{{{{ t.box }}}}">
{slots('t')}
</button>
<span style="font-size: 12px; font-weight: 700; color: #4b4870; height: 16px; line-height: 16px; white-space: nowrap">{{{{ t.label }}}}</span>
</div>
</sc-for>
</div>'''
def h2(t, sub): return f'<div style="display: flex; align-items: baseline; gap: 14px; height: 40px"><h2 style="margin: 0; font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 28px; line-height: 40px; white-space: nowrap">{t}</h2><span style="font-size: 15px; color: #4b4870; white-space: nowrap">{sub}</span></div>'
FIELD = 'display: flex; flex-direction: column; gap: 6px; padding: 14px 16px; background: #ffffff; border: 1px solid #e4e0f5; border-radius: 18px'
LAB = 'font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #5b5880'
INP = 'height: 44px; border: 1px solid #d9d4f0; border-radius: 12px; padding: 0 12px; font: inherit; font-size: 17px; font-weight: 700; color: #1c1941; background: #faf9ff; width: 100%; box-sizing: border-box'
EH = 48 + 148 + 28 + 170 + 28 + 300 + 28 + (40 + 8 + 2 * 172 + 10) + 28 * 3 + 3 * (40 + 8 + 172) + 56
live_body = f'''<div style="width: 1360px; height: {EH}px; box-sizing: border-box; padding: 48px 40px 56px; background: #f7f5ff; font-family: Nunito, sans-serif; color: #1c1941; display: flex; flex-direction: column; gap: 28px; overflow: hidden">
<div style="display: flex; flex-direction: column; gap: 12px; height: 148px">
<h1 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 52px; line-height: 56px; height: 56px; white-space: nowrap">Écris ton Instant</h1>
<p style="margin: 0; font-size: 19px; line-height: 28px; max-width: 1180px; color: #3d3a66">Tape un texte, change l’heure, le lieu, la température ou la batterie : chaque sticker se met à jour. Touche celui que tu veux garder : l’outil lui attache une humeur et des mots-clés, puis l’enregistre. En production, l’heure, la date, la position, la météo et la batterie viennent du téléphone.</p>
</div>
<div style="display: grid; grid-template-columns: 2fr 1.3fr 1.3fr 1.2fr 1.2fr; gap: 14px; height: 170px">
<div style="{FIELD}">
<label for="f-text" style="{LAB}">Ton texte</label>
<input id="f-text" type="text" value="{{{{ text }}}}" onInput="{{{{ onText }}}}" style="{INP}">
<div style="display: flex; gap: 6px; flex-wrap: wrap; height: 62px; overflow: hidden">
<sc-for list="{{{{ presets }}}}" as="p" hint-placeholder-count="5">
<button onClick="{{{{ p.pick }}}}" style="height: 28px; padding: 0 10px; border-radius: 14px; border: 1px solid #d9d4f0; background: #f3f0ff; font: inherit; font-size: 12px; font-weight: 700; color: #1c1941; white-space: nowrap">{{{{ p.text }}}}</button>
</sc-for>
</div>
</div>
<div style="{FIELD}">
<label for="f-time" style="{LAB}">Heure</label>
<input id="f-time" type="time" value="{{{{ time }}}}" onInput="{{{{ onTime }}}}" style="{INP}">
<button onClick="{{{{ setNow }}}}" style="height: 44px; border-radius: 12px; border: 0; background: #0f766e; color: #ffffff; font: inherit; font-size: 15px; font-weight: 800">Maintenant</button>
</div>
<div style="{FIELD}">
<label for="f-place" style="{LAB}">Lieu</label>
<input id="f-place" type="text" value="{{{{ place }}}}" onInput="{{{{ onPlace }}}}" style="{INP}">
<span style="font-size: 13px; line-height: 18px; color: #4b4870">La ville, un lieu enregistré, ou ce que tu tapes.</span>
</div>
<div style="{FIELD}">
<label for="f-temp" style="{LAB}">Température</label>
<span style="font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 30px; line-height: 44px; height: 44px">{{{{ tempLabel }}}}</span>
<input id="f-temp" type="range" min="-10" max="42" step="1" value="{{{{ temp }}}}" onInput="{{{{ onTemp }}}}" style="width: 100%; height: 44px; accent-color: #0f766e">
</div>
<div style="{FIELD}">
<label for="f-batt" style="{LAB}">Batterie</label>
<span style="font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 30px; line-height: 44px; height: 44px">{{{{ battLabel }}}}</span>
<input id="f-batt" type="range" min="0" max="100" step="1" value="{{{{ batt }}}}" onInput="{{{{ onBatt }}}}" style="width: 100%; height: 44px; accent-color: #0f766e">
</div>
</div>
<div style="display: grid; grid-template-columns: 260px 1fr 1fr; gap: 24px; height: 300px; box-sizing: border-box; padding: 20px; background: #ffffff; border: 1px solid #e4e0f5; border-radius: 24px">
<div style="width: 260px; height: 260px; border-radius: 20px; background: #f3f0ff; display: flex; align-items: center; justify-content: center">
<div style="width: 240px; height: 240px">
<div style="position: relative; width: 150px; height: 150px; transform: scale(1.6); transform-origin: 0 0">
{slots('sel')}
</div>
</div>
</div>
<div style="display: flex; flex-direction: column; gap: 10px; min-width: 0">
<h2 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 28px; line-height: 36px; height: 36px; white-space: nowrap">Crée ton sticker</h2>
<p style="margin: 0; font-size: 15px; line-height: 22px; height: 44px; color: #3d3a66">Touche un style plus bas. Le moteur le dessine, puis déduit sa sémantique de ce que tu as écrit.</p>
<div style="display: flex; gap: 8px; height: 28px; overflow: hidden">
<span style="display: flex; align-items: center; height: 28px; padding: 0 12px; border-radius: 14px; font-size: 13px; font-weight: 800; white-space: nowrap; background: #f3f0ff; color: #1c1941">Style : {{{{ selLabel }}}}</span>
<span style="display: flex; align-items: center; height: 28px; padding: 0 12px; border-radius: 14px; font-size: 13px; font-weight: 800; white-space: nowrap; background: #ccfbf1; color: #0f766e">Humeur : {{{{ selMood }}}}</span>
</div>
<div style="display: flex; gap: 8px; flex-wrap: wrap; height: 64px; overflow: hidden">
<sc-for list="{{{{ selKws }}}}" as="k" hint-placeholder-count="3">
<span style="display: flex; align-items: center; height: 28px; padding: 0 12px; border-radius: 14px; font-size: 13px; font-weight: 800; white-space: nowrap; background: #ede9fe; color: #5b21b6">{{{{ k.k }}}}</span>
</sc-for>
</div>
<button onClick="{{{{ save }}}}" style="height: 44px; border-radius: 12px; border: 0; background: #0f766e; color: #ffffff; font: inherit; font-size: 15px; font-weight: 800">Enregistrer dans Mes stickers</button>
</div>
<div style="display: flex; flex-direction: column; gap: 10px; min-width: 0">
<h2 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 28px; line-height: 36px; height: 36px; white-space: nowrap">Mes stickers</h2>
<p style="margin: 0; font-size: 15px; line-height: 22px; height: 44px; color: #3d3a66">Chaque sticker garde son humeur et ses mots-clés. Écris un message : ceux qui correspondent s’allument.</p>
<input type="text" value="{{{{ probe }}}}" onInput="{{{{ onProbe }}}}" placeholder="Écris un message pour tester" aria-label="Message de test" style="{INP}; height: 40px; font-size: 15px">
<div style="display: flex; gap: 6px; height: 93px">
<sc-if value="{{{{ noSaved }}}}" hint-placeholder-val="{{{{ true }}}}"><span style="font-size: 14px; font-weight: 700; color: #5b5880">Rien d’enregistré pour l’instant.</span></sc-if>
<sc-for list="{{{{ saved }}}}" as="m" hint-placeholder-count="0">
<div style="display: flex; flex-direction: column; align-items: center; gap: 4px; width: 88px">
<div style="{{{{ m.wrap }}}}">
<div style="position: relative; width: 150px; height: 150px; transform: scale(.5); transform-origin: 0 0">
{slots('m')}
</div>
</div>
<span style="{{{{ m.tagStyle }}}}">{{{{ m.tag }}}}</span>
</div>
</sc-for>
</div>
</div>
</div>
<div style="display: flex; flex-direction: column; gap: 8px">
{h2('Ton texte, dans 16 contenants', 'Le même mot change de voix : tag, craie, néon, tampon, ordonnance.')}
{tile_markup('libre')}
</div>
<div style="display: flex; flex-direction: column; gap: 8px">
{h2('L’heure', 'Aiguilles, réveil, volets, néon, en toutes lettres, en chiffres romains.')}
{tile_markup('heure')}
</div>
<div style="display: flex; flex-direction: column; gap: 8px">
{h2('Lieu, température, batterie, date', 'La couleur suit la valeur, le niveau se remplit.')}
{tile_markup('donnees')}
</div>
<div style="display: flex; flex-direction: column; gap: 8px">
{h2('Combinaisons', 'Plusieurs données sur un même sticker.')}
{tile_markup('combos')}
</div>
</div>'''
LIVE_FONTS = '<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&amp;family=Nunito:wght@400;600;700;800&amp;family=Permanent+Marker&amp;family=Caveat+Brush&amp;family=Gochi+Hand&amp;family=Tilt+Neon&amp;family=Bangers&amp;family=Fredericka+the+Great&amp;family=Caveat:wght@700&amp;family=Special+Elite&amp;family=Rye&amp;family=Rubik+Wet+Paint&amp;family=Kaushan+Script&amp;family=Zeyada&amp;family=Rubik+Spray+Paint&amp;family=Great+Vibes&amp;family=UnifrakturCook:wght@700&amp;family=Sedgwick+Ave+Display&amp;family=Knewave&amp;display=swap" rel="stylesheet">'
open(OUT + 'Ecris.dc.html', 'w').write(doc('Écris ton Instant : un style accepte n’importe quel texte', LIVE_FONTS + '\n<style>\n' + BASE + sheet_css(['live']) + '\n</style>', live_body, live_script.strip(), 1360, EH))
H['Ecris.dc.html'] = EH
json.dump(H, open('/home/user/stk-canvas/gen/heights.json', 'w'))
print(H)

# ------------------------------------------------------------------ Suggestion v2
src = open(OUT + 'Suggest.dc.html').read()
LEX = {
 'joie':['mdr','ptdr','lol','haha','hihi','content','contente','heureux','heureuse','super','genial','top','trop bien','yes','parfait','chanme','style','bien joue','😂','😄','😁'],
 'amour':['je t aime','jtm','amour','love','bisous','bisou','coeur','cheri','cherie','crush','adore','manque','calin','❤','😍','🥰','😘'],
 'rage':['grr','enerve','enervee','colere','rage','marre','saoule','saoulee','seum','vener','chiant','stop','jamais','insupportable','degoute','😡','🤬','😤'],
 'tristesse':['triste','pleure','snif','larme','deprime','peine','dur','desole','desolee','pardon','😢','😭','🥺'],
 'coeur-brise':['rupture','quitte','quittee','mon ex','c est fini','ghost','ghoste','ghostee','plaque','plaquee','trompe','💔'],
 'morose':['bof','pff','mouais','lundi','gris','ennui','nul','moyen','pas envie','osef','balec','😑','😒','🙄'],
 'fatigue':['fatigue','fatiguee','creve','crevee','epuise','epuisee','dodo','dormir','sommeil','sieste','ko','flemme','jpp','claque','😴','🥱'],
 'faim':['faim','manger','miam','pizza','burger','resto','dejeuner','diner','apero','gouter','a table','brunch','🍕','🍔','☕'],
 'surprise':['quoi','hein','wow','omg','serieux','incroyable','dingue','oups','choque','askip','😮','😱','🤯'],
 'peur':['peur','panique','stress','stresse','stressee','angoisse','secours','help','retard','examen','partiels','deadline','😰','😨'],
 'fete':['fete','anniversaire','anniv','bravo','felicitations','enfin','vendredi','week end','soiree','champagne','victoire','valide','🎉','🥳'],
 'cool':['chill','tranquille','zen','oklm','relax','tkt','t inquiete','courage','j arrive','en route','😎'],
}
TOPICS = {
 'heure':['quelle heure','il est','tard','minuit','midi','reveil'], 'lieu':['t es ou','tu es ou','ou es tu','je suis','adresse','chez','gare','aeroport'], 'duree':['combien de temps','minutes','attends','dans','bientot','longtemps'],
 'distance':['loin','km','pres','a pied','trajet'], 'meteo':['pluie','pleut','soleil','neige','orage','vent','brouillard','meteo','il fait'], 'temperature':['chaud','froid','degres','caille','gele','canicule'],
 'batterie':['batterie','chargeur','je coupe','eteint'], 'evenement':['anniversaire','mariage','soiree','concert','match','invitation'], 'monument':['voyage','vacances','visite'],
 'mois':['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche','aujourd hui','demain','date'], 'saison':['printemps','ete','automne','hiver'],
 'travail':['reunion','boulot','bureau','collegue','mail','deadline'], 'etudiant':['partiels','exam','revisions','fac'], 'eleve':['devoirs','controle','prof','ecole'], 'conducteur':['voiture','route','bouchons','je conduis'], 'ingenieur':['bug','code','prod'], 'medecin':['malade','docteur','medecin','garde'],
}
MOODS = {'joie':'Joie','amour':'In love','rage':'Rage','tristesse':'Tristesse','coeur-brise':'Cœur brisé','morose':'Morose','fatigue':'Fatigue','faim':'Faim','surprise':'Surprise','peur':'Stress','fete':'Fête','cool':'Cool'}
items = [[i['id'], i['title'], i['mood'], i['cat'], i['kw'] + ([i['title'].lower()] if i.get('dyn') == 'texte' else []), i['sheet'], i['index'], i['style']] for i in C['items']]
D = {'items': items, 'lex': LEX, 'topics': TOPICS, 'moods': MOODS}
a = src.index('const D = '); b = src.index('\nconst norm = ')
src = src[:a] + 'const D = ' + json.dumps(D, ensure_ascii=False, separators=(',', ':')) + ';' + src[b:]
names = ['tags','amour','proches','boulot','metiers','ecole','instants1','instants2','instants3','pinceau']
a = src.index('.sh-objets1{'); b = src.index('@keyframes meeDrop')
src = src[:a] + sheet_css(names) + '\n' + src[b:]
rep = [
 ("background-size:' + (12 * size) + 'px auto;background-position:-' + ((it.i % 12) * size) + 'px -' + (Math.floor(it.i / 12) * size) + 'px'", "background-size:' + (10 * size) + 'px auto;background-position:-' + ((it.i % 10) * size) + 'px -' + (Math.floor(it.i / 10) * size) + 'px'"),
 ("const sprite = (it, size) => 'width:'", "const sprite = (it, size) => 'display:block;width:'"),
 ("const norm = (s) => ' ' + s.toLowerCase().normalize('NFD')", "const norm = (s) => ' ' + s.toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD')"),
 ("const DEFAULTS = ['mot-0', 'coeur-joie', 'mochi-rond-joie', 'glyphe-4', 'chat-joie', 'mot-42', 'glyphe-2', 'instant-4'];", "const DEFAULTS = ['jeune-tkt', 'coeur-plume-0', 'heure-cadran-0', 'amour-je-t-aime', 'visage-joie', 'jeune-mdr', 'meteo-soleil-0', 'batterie-pile-2'];"),
 ("if (topics.indexOf(it.cat) >= 0) s += 1;", "if (topics.indexOf(it.cat) >= 0) s += 2;"),
 ("const key = x.it.family + x.it.mood + (x.it.family === 'mochi' ? '' : x.it.id);", "const key = x.it.id;"),
 ("['J’ai trop faim, on se fait une pizza', 'il m’a ghostée', 'enfin vendredi !!', 'je suis crevé', 'tu me manques', 'j’arrive dans 5 min', 'il pleut encore, bof', 'grrr j’en ai marre', 'quoi ?! sérieux']", "['j’ai le seum', 'tu me manques', 't’es où ?', 'il est quelle heure', 'plus de batterie…', 'il fait trop froid', 'joyeux anniversaire !', 'en réunion, je te rappelle', 'partiels demain', 'tkt je gère']"),
 ("<title>La suggestion selon l’humeur et le dernier mot</title>", "<title>Suggestion fait main : humeur, dernier mot, contexte</title>"),
 ("Écris un message : les stickers suivent", "Écris : tags, cœurs et Instants suivent"),
 ('hint-placeholder-count="6">\n<button onClick="{{ s.pick }}"', 'hint-placeholder-count="10">\n<button onClick="{{ s.pick }}"'),
 ("const ITEMS = D.items.map((a) => ({ id: a[0], title: a[1], mood: a[2], cat: a[3], kw: a[4].map((k) => norm(k)), sheet: a[5], i: a[6], family: a[7] }));", "const ITEMS = D.items.map((a) => ({ id: a[0], title: a[1], mood: a[2], cat: a[3], kw: a[4].map((k) => norm(k)), kwRaw: a[4], sheet: a[5], i: a[6], family: a[7] }));\nconst CATS = { heure: 'l’heure', lieu: 'le lieu', duree: 'la durée', distance: 'la distance', meteo: 'la météo', temperature: 'la température', batterie: 'la batterie', evenement: 'l’événement', monument: 'le voyage', mois: 'la date', saison: 'la saison', travail: 'le travail', etudiant: 'les études', eleve: 'l’école', conducteur: 'la route', ingenieur: 'le code', medecin: 'la santé' };"),
 ("const scored = ITEMS.map((it) => { let s = 0; if (mood && it.mood === mood) s += 3; it.kw.forEach((k) => { if (has(text, k)) s += 4; if (last && k.indexOf(last) >= 0 && last.length > 3) s += 4; }); if (topics.indexOf(it.cat) >= 0) s += 2; return { it, s }; }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);", "const scored = ITEMS.map((it) => { let s = 0; let why = null; let best = 0; if (mood && it.mood === mood) { s += 3; why = ['humeur', D.moods[mood].toLowerCase()]; } if (topics.indexOf(it.cat) >= 0) { s += 2; why = ['contexte', CATS[it.cat] || it.cat]; } it.kw.forEach((k, q) => { if (has(text, k)) { s += 4; if (k.length > best) { best = k.length; why = ['mot', it.kwRaw[q].toLowerCase().replace(/[ ?!….]+$/, '')]; } } if (last && k.indexOf(last) >= 0 && last.length > 3) { s += 4; if (!best) why = ['dernier mot', lastRaw]; } }); return { it, s, why }; }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);"),
 ("seen[key] = 1; out.push(x.it); perFamily[x.it.family] = n + 1; } });", "seen[key] = 1; out.push(Object.assign({}, x.it, { why: x.why })); perFamily[x.it.family] = n + 1; } });"),
 ("const view = (it) => ({ title: it.title, cls: 'sh-' + it.sheet, small: sprite(it, 72), big: sprite(it, 128), send: () => this.setState({ sent: [{ title: it.title, cls: 'sh-' + it.sheet, big: sprite(it, 128), k: Date.now() }], text: '' }) });", "const VIA = { 'mot': 'Sorti par le mot « ', 'dernier mot': 'Sorti par le dernier mot « ', 'humeur': 'Sorti par l’humeur « ', 'contexte': 'Sorti par le contexte « ' };\n    const sem = (it) => (it.why ? VIA[it.why[0]] + it.why[1] + ' ». ' : '') + 'Humeur : ' + D.moods[it.mood].toLowerCase() + '. Mots-clés : ' + it.kwRaw.slice(0, 4).map((k) => k.toLowerCase().replace(/[ ?!….]+$/, '')).join(', ') + '.';\n    const view = (it) => ({ title: it.title, cls: 'sh-' + it.sheet, small: sprite(it, 72), big: sprite(it, 128), whyK: it.why ? it.why[0] : 'habitude', whyV: it.why ? it.why[1] : 'souvent envoyé', send: () => this.setState({ sent: [{ title: it.title, cls: 'sh-' + it.sheet, big: sprite(it, 128), sem: sem(it), k: Date.now() }], text: '' }) });"),
 ('<div class="drop" style="align-self: flex-end; width: 128px; height: 128px"><div class="{{ m.cls }}" role="img" aria-label="{{ m.title }}" style="{{ m.big }}"></div></div>', '<div style="align-self: flex-end; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 86%"><div class="drop" style="width: 128px; height: 128px"><div class="{{ m.cls }}" role="img" aria-label="{{ m.title }}" style="{{ m.big }}"></div></div><div style="padding: 8px 12px; background: #ffffff; border: 1px dashed #b9b2e0; border-radius: 14px; font-size: 12px; line-height: 16px; color: #3d3a66">{{ m.sem }}</div></div>'),
 ('<div class="strip" style="display: flex; gap: 8px; padding: 0 16px; overflow-x: auto; height: 84px">', '<div class="strip" style="display: flex; gap: 8px; padding: 0 16px; overflow-x: auto; height: 110px">'),
 ('<button class="sug" onClick="{{ t.send }}" aria-label="Envoyer {{ t.title }}" style="flex-shrink: 0; width: 84px; height: 84px; border: 0; border-radius: 18px; background: #f3f0ff; padding: 6px"><div class="{{ t.cls }}" style="{{ t.small }}"></div></button>', '<button class="sug" onClick="{{ t.send }}" aria-label="Envoyer {{ t.title }}" style="flex-shrink: 0; width: 96px; height: 110px; border: 0; border-radius: 18px; background: #f3f0ff; padding: 6px 4px 4px; font: inherit; display: flex; flex-direction: column; align-items: center; gap: 2px"><span class="{{ t.cls }}" style="{{ t.small }}"></span><span style="font-size: 9px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; line-height: 11px; height: 11px; color: #0f766e; white-space: nowrap">{{ t.whyK }}</span><span style="font-size: 11px; font-weight: 800; line-height: 13px; height: 13px; width: 88px; color: #1c1941; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: center">{{ t.whyV }}</span></button>'),
 ("const last = words.length ? ' ' + words[words.length - 1] + ' ' : '';", "const last = words.length ? ' ' + words[words.length - 1] + ' ' : ''; const lastRaw = raw.toLowerCase().split(/[^a-z0-9àâäçéèêëîïôöùûüÿœæ]+/).filter(Boolean).pop() || '';"),
]
for x, y in rep:
    assert x in src, x[:60]
    src = src.replace(x, y)
open(OUT + 'Suggest2.dc.html', 'w').write(src)
ids = {i[0] for i in items}
for d in ['jeune-tkt', 'coeur-plume-0', 'heure-cadran-0', 'amour-je-t-aime', 'visage-joie', 'jeune-mdr', 'meteo-soleil-0', 'batterie-pile-2']: assert d in ids, d
print('suggest2', len(src))

# ------------------------------------------------------------------ index
cv = json.load(open(OUT + 'canvas.json'))
cv['pages'] = [{'id': 'v2', 'name': 'V2 · fait main'}, {'id': 'v1', 'name': 'V1 · géométrique'}]
cv['launch'] = {'view': 'canvas', 'page': 'v2'}
for k in ['Main.dc.html', 'Carousel.dc.html', 'Motion.dc.html', 'Atlas.dc.html', 'Suggest.dc.html']: cv['boards'][k]['page'] = 'v1'
new = [('Ecris.dc.html', 0, 1360, H['Ecris.dc.html'], 'Écris ton Instant (essaie)', True), ('Suggest2.dc.html', 1440, 390, 844, 'Suggestion selon l’humeur (essaie)', True), ('Instants.dc.html', 1910, 1360, H['Instants.dc.html'], 'Instants : 195 stickers', False), ('Mots.dc.html', 3350, 1360, H['Mots.dc.html'], 'Tags, calligraphie, messages', False), ('Metiers.dc.html', 4790, 1360, H['Metiers.dc.html'], 'Travail, métiers, école', False)]
for f, x, w, h, t, inter in new:
    e = {'x': x, 'y': 0, 'w': w, 'h': h, 'title': t, 'page': 'v2'}
    if inter: e['is_interactive'] = True
    cv['boards'][f] = e
cv['order'] = [k for k in cv['order'] if k not in [n[0] for n in new]] + [n[0] for n in new]
json.dump(cv, open(OUT + 'canvas.json', 'w'), ensure_ascii=False)
print(json.dumps(cv, ensure_ascii=False)[:600])
