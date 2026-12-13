import fs from 'fs';
import { STYLES } from './styles.mjs'; import { PERSONAS } from './content.mjs';
import * as I from './instants.mjs';
import { DOODLES, doodleScene, FACES, faceScene, HEARTS, heartScene } from './doodles.mjs';
import { page } from './page.mjs';

const COLS = 10; let seq = 0;
const sections = [];
const sec = (id, title, sheet, note = '') => { const s = { id, title, sheet, note, items: [] }; sections.push(s); return s; };
const slug = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ---- les textes par profil ---- */
for (const p of PERSONAS) {
  const s = sec(p.id, p.title, p.sheet);
  p.lines.split('\n').forEach((l, k) => {
    const [text, mood, kws, forced] = l.split('|'); let style = forced ?? p.styles[k % p.styles.length];
    if (style === 'calli' && text === text.toUpperCase() && text.length <= 5) style = 'neon';
    if (!forced && text.length > 16 && ['comic', 'stamp', 'gothic', 'wet', 'spray', 'neon', 'label', 'western'].includes(style)) style = ['paper', 'postit', 'bubble', 'notebook'][k % 4];
    seq++; s.items.push({ id: `${p.id}-${slug(text)}`, title: text, mood, cat: p.id, kw: kws.split(','), style, dyn: 'texte', scene: STYLES[style](text, k + Math.floor(k / p.styles.length) + sections.length * 2) });
  });
}
/* ---- les cœurs à la plume ---- */
{ const s = sec('coeurs', 'Cœurs à la plume et au pinceau', 'amour');
  HEARTS.forEach((h, i) => [0, 1].forEach((v) => s.items.push({ id: `coeur-${h[0]}-${v}`, title: h[1], mood: h[2], cat: 'coeurs', kw: h[3], style: 'plume', dyn: h[0] === 'initiales' ? 'initiales' : '', scene: heartScene(h, i + v * (HEARTS.length + 1)) }))); }

/* ---- les Instants ---- */
const inst = (s, kind, style, title, mood, kw, scene) => s.items.push({ id: `${kind}-${style}-${s.items.length}`, title, mood, cat: kind, kw, style, dyn: kind, scene });
{ const s = sec('heure', 'L’heure, de 25 façons', 'instants1', 'L’appareil donne l’heure, chaque style la dessine à sa manière.');
  const K = ['heure', 'quelle heure', 'il est', 'tard', 'tôt', 'horaire'];
  [['cadran', '18:42', 'cool'], ['cadran', '07:15', 'fatigue'], ['reveil', '07:00', 'fatigue'], ['reveil', '06:30', 'rage'], ['segments', '23:59', 'peur'], ['segments', '12:00', 'faim'], ['flip', '12:00', 'faim'], ['flip', '08:30', 'cool'], ['montre', '16:20', 'cool'], ['montre', '09:05', 'peur'],
   ['arc', '07:15', 'joie'], ['arc', '13:30', 'joie'], ['arc', '22:40', 'fatigue'], ['mots', '18:45', 'cool'], ['mots', '07:15', 'fatigue'], ['mots', '00:00', 'fatigue'], ['romain', '12:30', 'cool'], ['tag', '18:42', 'cool'], ['neon', '23:59', 'fete'], ['craie', '08:00', 'morose'],
   ['ticket', '14:05', 'cool'], ['postit', '16:30', 'peur'], ['bulle', '02:13', 'surprise'], ['tampon', '09:00', 'cool'], ['bd', '17:00', 'fete']]
    .forEach(([st, v, mood], k) => inst(s, 'heure', st, `Heure · ${st} · ${v}`, mood, K.concat(st === 'reveil' ? ['réveil', 'matin', 'debout'] : st === 'arc' ? ['jour', 'soleil', 'nuit'] : []), I.HEURE[st](v, k))); }
{ const s = sec('lieu', 'Le lieu', 'instants1', 'Le nom vient de la position ou se tape à la main.');
  const K = ['où', 'ici', 'lieu', 'adresse', 'je suis', 'position'];
  [['epingle', 'Paris'], ['epingle', 'Je suis ici'], ['panneau', 'Lyon'], ['panneau', 'Dakar'], ['carte', 'Chez moi'], ['carte', 'Montréal'], ['boussole', 'Perdu·e…'], ['boussole', 'Marseille'], ['tampon', 'Paris · 7 déc.'], ['tampon', 'Abidjan'],
   ['etiquette', 'CDG → DKR'], ['etiquette', 'Bruxelles'], ['ticket', 'Gare de Lyon'], ['tag', 'Marseille'], ['neon', 'Au bar'], ['craie', 'En cours'], ['epingle', 'Au bureau'], ['panneau', 'La plage'], ['ticket', 'Terminal 2E'], ['tag', 'Douala']]
    .forEach(([st, v], k) => inst(s, 'lieu', st, `Lieu · ${v}`, v.includes('Perdu') ? 'peur' : 'cool', K.concat([v.toLowerCase()]), I.LIEU[st](v, k))); }
{ const s = sec('duree', 'La durée', 'instants1');
  const K = ['combien de temps', 'minutes', 'durée', 'attends', 'bientôt', 'dans'];
  [['sablier', '25 min'], ['sablier', '2 h'], ['chrono', '1 h 12'], ['chrono', '42 s'], ['barre', 'encore 10 min', 0.7], ['barre', 'à moitié', 0.5], ['compte', 'J-3|Noël'], ['compte', 'J-1|Vacances'], ['compte', 'J-7|Anniv'], ['postit', 'Depuis 2 h…'], ['tag', '5 MIN'], ['bulle', 'J’arrive dans 10 min'], ['carnet', '3 jours sans toi']]
    .forEach(([st, v, x], k) => inst(s, 'duree', st, `Durée · ${v.split('|')[0]}`, st === 'compte' ? 'fete' : v.includes('sans toi') ? 'tristesse' : 'cool', K.concat(st === 'compte' ? ['compte à rebours', 'jour j'] : []), I.DUREE[st](v, k, x))); }
{ const s = sec('distance', 'La distance', 'instants1');
  const K = ['loin', 'km', 'distance', 'près', 'à pied', 'trajet'];
  [['route', '3,2 km'], ['route', '120 km'], ['pas', '850 m'], ['pas', '10 000 pas'], ['poteau', 'Lyon 465 km|Maison 2 km'], ['poteau', 'Plage 300 m'], ['vol', '5 430 km'], ['vol', 'Loin de toi'], ['ticket', 'À 2 arrêts'], ['tag', 'Tout près'], ['etiquette', '1 258 km'], ['bulle', 'À 5 min à pied']]
    .forEach(([st, v], k) => inst(s, 'distance', st, `Distance · ${v.replace('|', ' / ')}`, st === 'vol' ? 'tristesse' : 'cool', K.concat(st === 'vol' ? ['manque', 'loin de toi'] : []), I.DISTANCE[st](v, k))); }
{ const s = sec('meteo', 'Le temps qu’il fait', 'instants2');
  const L = { soleil: ['Grand soleil', 'joie', ['soleil', 'beau', 'chaud']], nuage: ['Couvert', 'morose', ['nuage', 'gris', 'couvert']], pluie: ['Il pleut des cordes', 'morose', ['pluie', 'pleut', 'averse']], orage: ['Orage', 'peur', ['orage', 'éclair', 'tonnerre']], neige: ['Il neige !', 'joie', ['neige', 'flocon']], vent: ['Ça souffle', 'surprise', ['vent', 'tempête']], brouillard: ['Brouillard', 'morose', ['brouillard', 'brume']], eclaircie: ['Éclaircie', 'joie', ['éclaircie', 'mieux']], 'arc-en-ciel': ['Après la pluie', 'joie', ['arc-en-ciel', 'après la pluie']], canicule: ['Canicule', 'fatigue', ['canicule', 'chaleur', 'trop chaud']], nuit: ['Nuit étoilée', 'cool', ['nuit', 'étoiles']] };
  I.METEO_KINDS.forEach((kd, k) => inst(s, 'meteo', kd, `Météo · ${L[kd][0]}`, L[kd][1], L[kd][2].concat(['météo', 'temps']), I.meteo(kd, L[kd][0], k)));
  [['wash', 'Il fait beau', 'joie'], ['chalk', 'Temps de chien', 'morose'], ['wet', 'Ça mouille', 'morose'], ['crayon', 'Soleil !', 'joie']].forEach(([st, v, m], k) => inst(s, 'meteo', st, `Météo · ${v}`, m, ['météo', 'temps', v.toLowerCase()], STYLES[st](v, k + 3))); }
{ const s = sec('temperature', 'La température', 'instants2', 'La couleur suit la valeur : bleu quand il gèle, rouge quand ça cogne.');
  const K = ['degrés', 'température', 'chaud', 'froid', 'combien il fait'];
  [-5, 3, 12, 23, 31, 38].forEach((v, k) => inst(s, 'temperature', 'thermo', `Température · thermomètre · ${v}°`, v <= 3 ? 'peur' : v >= 31 ? 'fatigue' : 'cool', K.concat(v <= 3 ? ['gèle', 'caille'] : v >= 31 ? ['canicule'] : []), I.TEMP.thermo(v, k)));
  [-2, 8, 19, 27, 35, 41].forEach((v, k) => inst(s, 'temperature', 'gros', `Température · au pinceau · ${v}°`, v <= 3 ? 'peur' : v >= 31 ? 'fatigue' : 'joie', K.concat(v <= 3 ? ['gèle', 'caille'] : v >= 31 ? ['canicule'] : []), I.TEMP.gros(v, k)));
  [['neon', 23], ['craie', 12], ['tag', 38]].forEach(([st, v], k) => inst(s, 'temperature', st, `Température · ${st} · ${v}°`, 'cool', K, I.TEMP[st](v, k))); }
{ const s = sec('saison', 'La saison', 'instants2');
  const M = { Printemps: 'joie', 'Été': 'fete', Automne: 'morose', Hiver: 'cool' };
  I.SEASONS.forEach((n, k) => inst(s, 'saison', 'pinceau', `Saison · ${n}`, M[n], ['saison', n.toLowerCase()], I.saison(n, k)));
  [['crayon', 'C’est le printemps', 'joie'], ['wash', 'Vive l’été', 'fete'], ['paper', 'Automne, plaid, thé', 'cool'], ['noel', 'L’hiver arrive', 'cool']].forEach(([st, v, m], k) => inst(s, 'saison', st, `Saison · ${v}`, m, ['saison', v.toLowerCase()], STYLES[st](v, k))); }
{ const s = sec('mois', 'Le mois, le jour, la date', 'instants2');
  const MO = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']; const AB = ['JANV.', 'FÉVR.', 'MARS', 'AVR.', 'MAI', 'JUIN', 'JUIL.', 'AOÛT', 'SEPT.', 'OCT.', 'NOV.', 'DÉC.']; const JR = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  MO.forEach((m, k) => { const st = ['feuillet', 'wash', 'stamp', 'calli', 'tag', 'chalk'][k % 6]; const scene = st === 'feuillet' ? I.feuillet(m, String(1 + ((k * 7) % 28)), JR[k % 7], k) : st === 'stamp' ? STYLES.stamp(AB[k] + ' 2027', k) : STYLES[st](m, k); inst(s, 'mois', st, `Mois · ${m}`, 'cool', ['mois', 'date', m.toLowerCase()], scene); });
  JR.forEach((j, k) => { const st = ['postit', 'tag', 'wash', 'comic', 'chalk', 'stamp', 'neon'][k]; const t = j[0].toUpperCase() + j.slice(1); inst(s, 'mois', st, `Jour · ${t}`, k === 0 ? 'morose' : k >= 4 ? 'fete' : 'cool', ['jour', 'aujourd’hui', j], STYLES[st](t, k + 1)); }); }
{ const s = sec('batterie', 'La batterie', 'instants2', 'Le niveau vient du téléphone : il se vide, tremble sous 15 %, se recharge.');
  const K = ['batterie', 'plus de batterie', 'charge', 'chargeur', 'coupe'];
  [1, 5, 12, 35, 64, 87, 100].forEach((p, k) => inst(s, 'batterie', 'pile', `Batterie · ${p} %`, p <= 15 ? 'peur' : p >= 87 ? 'joie' : 'cool', K, I.pile(p, k)));
  inst(s, 'batterie', 'pile', 'Batterie · en charge', 'cool', K.concat(['en charge']), I.pile(50, 7, { charge: true, label: 'en charge' }));
  [['tag', '1 % !!!', 'peur'], ['postit', 'Plus de batterie, je te rappelle', 'peur'], ['comic', '100 % !', 'joie']].forEach(([st, v, m], k) => inst(s, 'batterie', st, `Batterie · ${v}`, m, K, STYLES[st](v, k))); }
{ const s = sec('evenement', 'L’événement', 'instants3');
  const E = [['fanions', 'Joyeux anniversaire', 'fete', ['anniversaire', 'anniv']], ['fanions', 'Crémaillère', 'fete', ['crémaillère', 'emménagement']], ['fanions', 'Vive les mariés', 'amour', ['mariage', 'mariés']], ['fanions', 'Bébé est là', 'amour', ['naissance', 'bébé']], ['ticket', 'Concert · 20 h', 'fete', ['concert', 'billet']], ['ticket', 'Match ce soir', 'fete', ['match', 'foot']], ['calli', 'Save the date', 'amour', ['date', 'invitation']], ['calli', 'Faire-part', 'amour', ['faire-part', 'annonce']], ['stamp', 'Complet', 'surprise', ['complet', 'plein']], ['comic', 'C’est ce soir !', 'fete', ['ce soir', 'soirée']],
    ['neon', 'Soirée', 'fete', ['soirée', 'fête']], ['date', 'Sam.|12|Mariage', 'amour', ['mariage', 'samedi']], ['date', 'Ven.|20 h|Apéro', 'fete', ['apéro', 'vendredi']], ['fanions', 'Bonne retraite', 'fete', ['retraite']], ['fanions', 'Félicitations', 'fete', ['félicitations', 'bravo']], ['calli', 'Sincères condoléances', 'tristesse', ['condoléances', 'deuil']], ['wash', 'Bon rétablissement', 'amour', ['rétablissement', 'malade']], ['ticket', 'Entretien · 9 h', 'peur', ['entretien']], ['fanions', 'Nouveau job', 'fete', ['job', 'embauche']], ['notebook', 'Exam lundi', 'peur', ['exam', 'examen']]];
  E.forEach(([st, v, m, kw], k) => inst(s, 'evenement', st, `Événement · ${v.replace(/\|/g, ' ')}`, m, kw.concat(['événement']), st === 'fanions' ? I.fanions(v, k) : st === 'date' ? I.COMBO.date(v, k) : STYLES[st](v, k))); }
{ const s = sec('monument', 'Les monuments, croqués au pinceau', 'instants3', 'Le monument le plus proche se pose avec le nom du lieu.');
  const L = { eiffel: ['Tour Eiffel', 'paris'], arc: ['Arc de Triomphe', 'paris'], pyramides: ['Gizeh', 'égypte'], bigben: ['Londres', 'londres'], liberte: ['New York', 'new york'], colisee: ['Rome', 'rome'], taj: ['Taj Mahal', 'inde'], burj: ['Dubaï', 'dubaï'], goldengate: ['San Francisco', 'san francisco'], pise: ['Pise', 'italie'], fuji: ['Mont Fuji', 'japon'], sydney: ['Sydney', 'australie'], rio: ['Rio', 'brésil'], mosquee: ['Casablanca', 'maroc'], 'notre-dame': ['Notre-Dame', 'paris'] };
  I.MONUMENTS.forEach((m, k) => inst(s, 'monument', m, `Monument · ${L[m][0]}`, 'joie', ['voyage', 'visite', 'monument', L[m][0].toLowerCase(), L[m][1]], I.monument(m, L[m][0], k))); }
{ const s = sec('combo', 'Les combinaisons', 'instants3', 'Plusieurs Instants sur un même sticker : lieu, heure, température, date, trajet.');
  const C = [['fiche', 'lieu=Lyon|heure=18:42|temp=7°', 'cool', ['où', 'heure', 'météo']], ['fiche', 'date=Lun. 7 déc.|heure=23:27', 'fatigue', ['date', 'heure']], ['fiche', 'meteo=Pluie|temp=12°|lieu=Brest', 'morose', ['pluie', 'météo']], ['fiche', 'distance=3,2 km|duree=12 min', 'cool', ['j’arrive', 'trajet']], ['fiche', 'batterie=3 %|heure=23:59', 'peur', ['batterie', 'tard']], ['fiche', 'event=Anniv de Léa|heure=20 h|lieu=Chez Sam', 'fete', ['anniversaire', 'soirée']],
    ['polaroid', 'eiffel|Paris, 18 h 42', 'joie', ['paris', 'voyage']], ['polaroid', 'pluie|Lyon, 12°', 'morose', ['pluie', 'lyon']], ['polaroid', 'fuji|Japon, enfin', 'fete', ['japon', 'voyage']], ['polaroid', 'soleil|Dakar, 31°', 'joie', ['soleil', 'dakar']], ['postale', 'colisee|Rome|18:42|24°', 'joie', ['rome', 'vacances']], ['postale', 'liberte|New York|9 h 15|−2°', 'joie', ['new york', 'voyage']],
    ['trajet', 'Maison|Bureau|12 min · 3,2 km', 'cool', ['j’arrive', 'trajet', 'en route']], ['trajet', 'Moi|Toi|5 430 km', 'tristesse', ['loin', 'manque']], ['ciel', 'pluie|7°|Lyon', 'morose', ['pluie', 'froid']], ['ciel', 'soleil|31°|Dakar', 'joie', ['soleil', 'chaud']], ['ciel', 'neige|−4°|Montréal', 'cool', ['neige', 'froid']], ['ciel', 'nuit|18°|Marseille', 'cool', ['nuit', 'doux']],
    ['ticket', 'Lyon → Paris 2 h 04', 'cool', ['train', 'trajet']], ['date', 'Lun. 7 déc.|23:27|bonne nuit', 'fatigue', ['bonne nuit', 'date']], ['pile', '3|23:59 · 3 %|je vais couper…', 'peur', ['batterie', 'coupe']], ['etiquette', 'Hiver à Montréal · −12°', 'cool', ['hiver', 'froid']]];
  C.forEach(([st, v, m, kw], k) => inst(s, 'combo', st, `Combinaison · ${v.replace(/\w+=/g, '').replace(/\|/g, ' · ')}`, m, kw.concat(['instant']), I.COMBO[st](v, k))); }

/* ---- au pinceau ---- */
{ const s = sec('croquis', 'Croquis au pinceau', 'pinceau'); DOODLES.forEach((d, i) => s.items.push({ id: `croquis-${d[0]}`, title: d[1], mood: d[3], cat: d[2], kw: d[4], style: 'pinceau', dyn: '', scene: doodleScene(d, i) })); }
{ const s = sec('visages', 'Visages au pinceau, un par humeur', 'pinceau'); FACES.forEach((m, i) => s.items.push({ id: `visage-${m}`, title: `Visage · ${m}`, mood: m, cat: 'visages', kw: [m], style: 'pinceau', dyn: '', scene: faceScene(m, i) })); }

/* ---- planches ---- */
const sheets = {};
for (const s of sections) { const sh = (sheets[s.sheet] ??= { cells: [], sections: [] }); while (sh.cells.length % COLS) sh.cells.push({ scene: '' }); const row0 = sh.cells.length / COLS; s.items.forEach((it, k) => { it.sheet = s.sheet; it.index = sh.cells.length; sh.cells.push(it); }); sh.sections.push({ id: s.id, title: s.title, note: s.note, row0, rows: Math.ceil(s.items.length / COLS), count: s.items.length }); }
fs.mkdirSync('/tmp/hm/out', { recursive: true });
const meta = {};
for (const [name, sh] of Object.entries(sheets)) { while (sh.cells.length % COLS) sh.cells.push({ scene: '' }); fs.writeFileSync(`/tmp/hm/out/${name}.html`, page(sh.cells, { size: 160, cols: COLS })); meta[name] = { rows: sh.cells.length / COLS, cols: COLS, sections: sh.sections }; }
const items = sections.flatMap((s) => s.items.map(({ scene, ...r }) => ({ ...r, section: s.id })));
fs.writeFileSync('/tmp/hm/out/catalog.json', JSON.stringify({ count: items.length, sheets: meta, items }, null, 1));
console.log(items.length, Object.entries(meta).map(([k, v]) => `${k}:${v.rows}`).join(' '));
const by = {}; items.forEach((i) => { by[i.section] = (by[i.section] || 0) + 1; }); console.log(JSON.stringify(by));
