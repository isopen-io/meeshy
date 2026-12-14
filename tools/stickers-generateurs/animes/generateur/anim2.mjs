// Comptes à rebours et trajets.
import { ell, rect, poly, blob, line, curve, star, heart, crescent, INK, fit } from './draw.mjs';
import { head } from './animals.mjs';
import { OBJECTS } from './objects.mjs';
import { add, at, ink, txt, pill, raw, K, A, win, along, arcD, pinShape, f1 } from './akit.mjs';
import { W, RED, PINK, SUN, BLUE, NIGHT, GREEN, VIO, ORANGE, cloud, spark, heartsUp, twinkles, join, cap } from './anim.mjs';
const obj = (id) => OBJECTS.find((o) => o.id === id).parts;
const g = (cls, inner) => `<g class="$${cls}">${inner}</g>`;
const disc = (cx, cy, r, fill) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;
const ring = (cx, cy, r, stroke, w, more = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${stroke}" stroke-width="${w}"${more ? ' ' + more : ''}/>`;
const POP = (a, b) => `0%{opacity:0;transform:scale(.3)}${f1(a * 0.14)}%{opacity:1;transform:scale(1.22)}${f1(a * 0.32)}%{transform:scale(1)}${f1(a * 0.9)}%{opacity:1;transform:scale(1)}${f1(a - 0.1)}%{opacity:0;transform:scale(.8)}${a}%,100%{opacity:0;transform:scale(.3)}`;

// ------------------------------------------------------------ comptes à rebours
{ // 3, 2, 1, GO : un chiffre par seconde, l'anneau se vide à chaque seconde
  const C = [RED, ORANGE, SUN, GREEN], T = ['3', '2', '1', 'GO!'];
  const face = disc(120, 120, 94, '#fff') + disc(120, 120, 88.5, INK) + disc(120, 120, 86, NIGHT) + ring(120, 120, 73, '#4f46e5', 11) + ring(120, 120, 73, SUN, 11, 'class="$sw" pathLength="100" transform="rotate(-90 120 120)"');
  const layers = [['bd', face + T.map((t, i) => g('d' + i, txt(t, 'bungee', i < 3 ? 86 : 50, { cy: 121, fill: C[i], white: 0, ink: 7, maxW: 118 }))).join('')]];
  const css = K('sw', '0%{stroke-dasharray:100 100;stroke-dashoffset:0}100%{stroke-dasharray:100 100;stroke-dashoffset:100}') + '.$sw{animation:$sw 1s linear infinite}' + K('dg', POP(25)) + T.map((t, i) => win('d' + i, 'dg', 4, i, [120, 121], i ? 'opacity:0' : '')).join('') + K('bd', '0%,75%,100%{transform:scale(1)}79%{transform:scale(1.06)}84%{transform:scale(1)}') + A('bd', '$bd 4s ease-out infinite', [120, 120]);
  add('rebours-3-2-1', '3, 2, 1, GO !', 'rebours', 'defi', ['3 2 1', 'go', 'c’est parti', 'top départ', 'prêt', 'compte à rebours', 'on y va', 'let’s go'], layers, css);
}
{ // J-3 : la page du calendrier remue, le nombre saute, des confettis tombent derrière
  const conf = [[30, 40, RED], [208, 52, GREEN], [22, 96, SUN], [214, 110, VIO], [36, 150, BLUE], [204, 160, PINK]];
  const card = ink([[RED, rect(50, 36, 140, 142, 18)], [W, rect(50, 76, 140, 102, 18)], [W, rect(50, 76, 140, 30, 0)], [INK, line([86, 28], [86, 50]), { w: 7 }], [INK, line([154, 28], [154, 50]), { w: 7 }]]);
  const layers = [...conf.map(([x, y, c], i) => ['c' + i, ink([[c, rect(x - 5, y - 3, 10, 6, 2)]], { white: 5, sw: 1.8 })]), ['card', card + g('n', txt('J-3', 'anton', 62, { cy: 128, fill: INK, white: 0, ink: 0, maxW: 110 }))], pill('VACANCES', 120, 196, { bg: SUN, font: 'bungee', size: 19 })];
  const css = K('wg', '0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}') + A('card', '$wg 2.4s ease-in-out infinite', [120, 108]) + K('np', '0%,60%,100%{transform:scale(1)}70%{transform:scale(1.2)}80%{transform:scale(.96)}') + A('n', '$np 2.4s ease-in-out infinite', [120, 128]) + K('cf', '0%{transform:translateY(-14px) rotate(0deg);opacity:0}12%{opacity:1}80%{opacity:1}100%{transform:translateY(40px) rotate(220deg);opacity:0}') + conf.map(([x, y], i) => A('c' + i, `$cf 1.9s linear ${f1(i * 0.31)}s infinite both`, [x, y])).join('');
  add('j-moins', 'J-3', 'rebours', 'fete', ['j-3', 'bientôt', 'plus que', 'vacances', 'compte les jours', 'vivement', 'dans 3 jours', 'hâte'], layers, css, { slots: { n: 'J-3', label: 'VACANCES' } });
}
{ // sablier : le sable coule, puis le sablier se retourne et recommence
  const cx = 120, cy = 96; const wood = '#b45309', glass = '#e0f2fe';
  const frame = ink([[glass, poly([86, 44], [154, 44], [124, 96], [116, 96], 5)], [glass, poly([116, 96], [124, 96], [154, 148], [86, 148], 5)], [wood, rect(78, 34, 84, 12, 6)], [wood, rect(78, 146, 84, 12, 6)]]);
  const top = g('s1', ink([[SUN, poly([94, 50], [146, 50], [122, 93], [118, 93], 3)]], { white: 0, sw: 0 })), bot = g('s2', ink([[SUN, poly([118, 99], [122, 99], [146, 142], [94, 142], 3)]], { white: 0, sw: 0 })), stream = g('st', raw('M120 94V140', SUN, 3));
  const layers = [['hg', frame + top + bot + stream], pill('Patience…', 120, 208, { size: 19 })];
  const css = K('hg', '0%,76%{transform:rotate(0deg)}96%,100%{transform:rotate(180deg)}') + A('hg', '$hg 4.2s ease-in-out infinite', [cx, cy]) + K('s1', '0%{transform:scale(1)}70%,100%{transform:scale(0)}') + A('s1', '$s1 4.2s linear infinite', [120, 93]) + K('s2', '0%{transform:scale(0)}70%,100%{transform:scale(1)}') + A('s2', '$s2 4.2s linear infinite', [120, 142]) + K('st', '0%,66%{opacity:1}71%,100%{opacity:0}') + '.$st{animation:$st 4.2s linear infinite}';
  add('sablier', 'Patience…', 'rebours', 'stress', ['patience', 'attends', 'deux minutes', 'j’arrive', 'ça charge', 'bientôt', 'encore un peu', 'le temps passe'], layers, css);
}
{ // plus que 3 dodos : le lapin dort, les Z s'envolent
  const zs = [[164, 98, 13], [183, 72, 10], [198, 50, 8]]; const Z = (x, y, s) => [['#bae6fd', line([x, y], [x + s, y], [x, y + s * 1.15], [x + s, y + s * 1.15], 1), { w: 4 }]];
  const sleeper = ink([[W, ell(104, 152, 66, 24)], ...at(head('lapin', 'doux'), 104, 120, 0.62), [VIO, rect(34, 152, 150, 40, 16)], ['#c4b5fd', rect(34, 152, 150, 13, 6.5)]]);
  const layers = [['mo', ink([[SUN, crescent(48, 48, 22, 12, 19, -30)]])], ['sl', sleeper], ...zs.map(([x, y, s], i) => ['z' + i, ink(Z(x, y, s), { white: 7, sw: 0 })]), txt('Plus que 3 dodos', 'baloo', 24, { cy: 212, fill: '#fef08a' })];
  const css = K('br', '0%,100%{transform:scale(1,1)}50%{transform:scale(1.02,1.045)}') + A('sl', '$br 3s ease-in-out infinite', [104, 192]) + K('zz', '0%{transform:translate(-6px,10px) scale(.4);opacity:0}25%{opacity:1;transform:translate(0px,0px) scale(1)}75%{opacity:1}100%{transform:translate(5px,-12px) scale(1.05);opacity:0}') + zs.map(([x, y], i) => A('z' + i, `$zz 2.4s ease-out ${f1(i * 0.6)}s infinite both`, [x, y])).join('') + K('mo', '0%,100%{transform:rotate(-6deg)}50%{transform:rotate(6deg)}') + A('mo', '$mo 4s ease-in-out infinite', [48, 48]);
  add('dodos', 'Plus que 3 dodos', 'rebours', 'tendresse', ['dodo', 'dodos', 'plus que', 'bientôt', 'dans 3 jours', 'bonne nuit', 'vivement', 'hâte de te voir'], layers, css, { slots: { n: '3' } });
}
{ // décollage : 3, 2, 1 puis la fusée monte, sans jamais quitter le cadre
  const rk = at(fit(obj('fusee'), 116), 92, 112, 1); const C = [RED, ORANGE, SUN];
  const puffs = [[70, 176, 13], [94, 180, 16], [118, 176, 13]];
  const layers = [ink([['#94a3b8', line([40, 184], [150, 184]), { w: 9 }]]), ...puffs.map(([x, y, r], i) => ['p' + i, ink([[W, ell(x, y, r)]], { white: 0 })]), ['rk', ink(rk)], ...['3', '2', '1'].map((t, i) => ['d' + i, txt(t, 'bungee', 64, { x: 188, cy: 100, fill: C[i], maxW: 60 })]), ['go', txt('GO!', 'bungee', 30, { x: 186, cy: 100, fill: GREEN, maxW: 78 })], txt('Décollage', 'baloo', 25, { cy: 211, fill: '#fed7aa' })];
  const css = K('rk', '0%{transform:translate(0px,0px);opacity:1}6%{transform:translate(1px,0px)}12%{transform:translate(-1px,0px)}18%{transform:translate(1px,0px)}24%{transform:translate(-1px,0px)}30%{transform:translate(1.5px,0px)}36%{transform:translate(-1.5px,0px)}42%{transform:translate(1.5px,0px)}48%{transform:translate(-2px,0px)}54%{transform:translate(2px,0px)}60%{transform:translate(0px,0px)}84%{transform:translate(0px,-34px);opacity:1}93%{transform:translate(0px,-34px);opacity:1}100%{transform:translate(0px,-34px);opacity:0}') + A('rk', '$rk 5s ease-in infinite', [92, 112]) + K('dg', POP(20)) + [0, 1, 2].map((i) => win('d' + i, 'dg', 5, i, [188, 100], i ? 'opacity:0' : '')).join('') + K('go', POP(34)) + win('go', 'go', 5, 3, [186, 100], 'opacity:0') + K('pf', '0%,56%{transform:scale(0);opacity:0}64%{transform:scale(1);opacity:1}86%{transform:scale(1.5);opacity:.9}100%{transform:scale(1.7);opacity:0}') + puffs.map(([x, y], i) => A('p' + i, `$pf 5s ease-out ${f1(i * 0.08)}s infinite both`, [x, y], 'opacity:0')).join('');
  add('decollage', 'Décollage', 'rebours', 'fete', ['décollage', 'c’est parti', 'lancement', 'on se lance', 'top départ', 'go', 'à fond', 'on y va'], layers, css);
}
{ // week-end dans… : la barre se remplit
  const tw = twinkles([[34, 44, 9], [206, 50, 8, W], [198, 96, 7, PINK]]); const d = 'M52 128H188';
  const layers = [txt('WEEK-END', 'bungee', 31, { cy: 70, fill: SUN }), raw(d, '#fff', 44) + raw(d, INK, 34) + raw(d, '#312e81', 28) + raw(d, GREEN, 28, 'class="$fl" pathLength="100"'), ...tw.layers, pill('dans 2 h 15', 120, 188, { size: 21 })];
  const css = K('fl', '0%{stroke-dasharray:100 100;stroke-dashoffset:96}78%,92%{stroke-dasharray:100 100;stroke-dashoffset:0;stroke:#22c55e}96%{stroke-dasharray:100 100;stroke-dashoffset:0;stroke:#facc15}100%{stroke-dasharray:100 100;stroke-dashoffset:0;stroke:#22c55e}') + '.$fl{animation:$fl 3.6s ease-in-out infinite}' + tw.css;
  add('week-end-dans', 'Week-end dans…', 'rebours', 'joie', ['week-end', 'vivement vendredi', 'bientôt le week-end', 'plus que', 'encore', 'fin de journée', 'courage', 'vendredi'], layers, css, { slots: { label: 'WEEK-END', n: 'dans 2 h 15' } });
}
{ // minuteur : 5, 4, 3, 2, 1, 0 et ça sonne
  const T = ['00:05', '00:04', '00:03', '00:02', '00:01', '00:00']; const cy = 112;
  const body = ink([['#94a3b8', rect(110, 30, 20, 20, 5)], ['#94a3b8', line([168, 60], [178, 50]), { w: 9 }], [W, ell(120, cy, 66)]]) + ring(120, cy, 51, '#e2e8f0', 10) + ring(120, cy, 51, RED, 10, `class="$un" pathLength="100" transform="rotate(-90 120 ${cy})"`) + T.map((t, i) => g('m' + i, txt(t, 'orbitron', 25, { cy: cy + 1, fill: INK, white: 0, ink: 0, maxW: 80 }))).join('');
  const dr = [[38, 64, 26, 40], [202, 64, 214, 40]].map(([a, b, c, d2], i) => raw(`M${a} ${b}Q${i ? 216 : 24} ${i ? 56 : 56} ${c} ${d2}`, '#fff', 11) + raw(`M${a} ${b}Q${i ? 216 : 24} 56 ${c} ${d2}`, SUN, 5)).join('');
  const layers = [['rg', dr], ['bd', body], pill('Top chrono', 120, 210, { size: 19 })];
  const css = K('un', '0%{stroke-dasharray:100 100;stroke-dashoffset:0}83.3%,100%{stroke-dasharray:100 100;stroke-dashoffset:100}') + '.$un{animation:$un 6s linear infinite}' + K('tm', '0%,16.6%{opacity:1}16.7%,100%{opacity:0}') + T.map((t, i) => win('m' + i, 'tm', 6, i, null, i ? 'opacity:0' : '')).join('') + K('sk', '0%,83%{transform:rotate(0deg)}85%{transform:rotate(-7deg)}88%{transform:rotate(7deg)}91%{transform:rotate(-6deg)}94%{transform:rotate(6deg)}97%{transform:rotate(-3deg)}100%{transform:rotate(0deg)}') + A('bd', '$sk 6s linear infinite', [120, cy]) + K('rg', '0%,83%{opacity:0}86%,96%{opacity:1}100%{opacity:0}') + '.$rg{animation:$rg 6s linear infinite;opacity:0}';
  add('minuteur', 'Top chrono', 'rebours', 'stress', ['chrono', 'minuteur', 'dépêche', 'vite', 'tu as 5 secondes', 'c’est l’heure', 'temps écoulé', 'top'], layers, css);
}

// ------------------------------------------------------------ trajets
const marker = (id, x, y) => ink(at(head(id, 'ravi'), x, y, 0.2), { white: 6, sw: 1.7 });
const pin = (cx, tip, r, col = RED) => [[col, pinShape(cx, tip, r)], [W, ell(cx, tip - 1.95 * r, r * 0.38)]];
{ // carte : le point bleu suit l'itinéraire jusqu'à l'épingle
  const route = [[52, 150], [52, 110], [110, 110], [110, 64], [176, 64]]; const d = 'M' + route.map((p) => p.join(' ')).join('L');
  const map = ink([['#dcfce7', rect(24, 24, 192, 150, 22)]]) + ink([['#86efac', blob([150, 124], [196, 120], [202, 158], [160, 162])], ['#7dd3fc', curve([34, 152], [70, 132], [96, 150], [132, 160]), { w: 15 }], ...[[34, 110, 206, 110], [34, 64, 206, 64], [52, 36, 52, 164], [110, 36, 110, 164], [176, 36, 176, 164]].map(([a, b, c, e]) => [W, line([a, b], [c, e]), { w: 9 }])], { white: 0, sw: 0 });
  const dot = g('ha', disc(52, 150, 15, 'rgba(79,70,229,.28)')) + disc(52, 150, 9.5, '#fff') + disc(52, 150, 6.5, '#4f46e5');
  const layers = [map + raw(d, '#c7d2fe', 7) + raw(d, '#4f46e5', 7, 'class="$rt" pathLength="100"'), ['pn', ink(pin(176, 64, 12), { white: 6 })], ['dot', dot], pill('12 min · 3,4 km', 120, 207, { size: 20 })];
  const css = K('rt', '0%,8%{stroke-dasharray:100 100;stroke-dashoffset:100}78%,100%{stroke-dasharray:100 100;stroke-dashoffset:0}') + '.$rt{animation:$rt 5s linear infinite}' + along('mv', route, { from: 8, to: 78, head: '0%{transform:translate(0px,0px)}', tail: '100%{transform:translate(124px,-86px)}' }) + A('dot', '$mv 5s linear infinite', [52, 150]) + K('ha', '0%,100%{transform:scale(.6);opacity:1}50%{transform:scale(1.25);opacity:.5}') + A('ha', '$ha 1.2s ease-in-out infinite', [52, 150]) + K('pn', '0%,78%,100%{transform:translateY(0)}84%{transform:translateY(-9px)}90%{transform:translateY(0)}94%{transform:translateY(-4px)}') + A('pn', '$pn 5s ease-in-out infinite', [176, 64]);
  add('trajet-carte', 'Trajet en direct', 'trajet', 'quotidien', ['j’arrive', 'en route', 'trajet', 'je suis en chemin', 'dans 12 minutes', 'itinéraire', 'j’y suis presque', 'où es-tu'], layers, css, { slots: { eta: '12 min · 3,4 km' } });
}
{ // ligne de train : le train va de gare en gare
  const xs = [40, 93.3, 146.7, 200]; const d = 'M40 138H200';
  const layers = [pill('Paris › Lyon', 120, 44, { bg: '#fde68a', size: 21 }), raw(d, '#fff', 19) + raw(d, INK, 12.5) + raw(d, '#a5b4fc', 7.5) + xs.map((x) => `<circle cx="${x}" cy="138" r="7.5" fill="#fff" stroke="${INK}" stroke-width="3"/>`).join(''), ['tr', ink(at(fit(obj('train'), 46), 40, 110, 1), { white: 7 })], pill('Arrivée 14:32', 120, 196, { size: 20 })];
  const css = K('tr', '0%,5%{transform:translateX(0px)}25%,33%{transform:translateX(53.3px)}53%,61%{transform:translateX(106.7px)}82%,94%{transform:translateX(160px);opacity:1}100%{transform:translateX(160px);opacity:0}') + A('tr', '$tr 6s ease-in-out infinite', [40, 110]);
  add('trajet-train', 'En train', 'trajet', 'quotidien', ['train', 'dans le train', 'tgv', 'j’arrive à la gare', 'arrivée', 'je suis parti', 'en route', 'prochain arrêt'], layers, css, { slots: { line: 'Paris › Lyon', eta: 'Arrivée 14:32' } });
}
{ // vol : l'avion suit l'arc en pointillé d'une ville à l'autre
  const q = (t, a, b, c) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c; const pts = Array.from({ length: 15 }, (_, i) => [q(i / 14, 44, 120, 196), q(i / 14, 146, 26, 146)]); const d = 'M44 146Q120 26 196 146';
  const layers = [['c1', ink(cloud(70, 44, 0.5))], ['c2', ink(cloud(176, 110, 0.44))], raw(d, '#fff', 9, 'stroke-dasharray="1 12"') + raw(d, '#bae6fd', 4.5, 'stroke-dasharray="1 12"') + disc(44, 146, 9, '#fff') + disc(44, 146, 5.5, INK) + disc(196, 146, 9, '#fff') + disc(196, 146, 5.5, RED), txt('CDG', 'bebas', 27, { x: 46, cy: 174, maxW: 60 }), txt('DSS', 'bebas', 27, { x: 194, cy: 174, maxW: 60 }), ['pl', ink(at(fit(obj('avion'), 50), 44, 146, 1), { white: 7 })], pill('Vol · 5 h 40', 120, 210, { size: 20 })];
  const css = along('fl', pts, { from: 8, to: 82, rot: true, head: `0%{transform:translate(0px,0px) rotate(-58deg);opacity:0}4%{opacity:1}`, tail: '92%{transform:translate(152px,0px) rotate(58deg);opacity:1}100%{transform:translate(152px,0px) rotate(58deg);opacity:0}' }) + A('pl', '$fl 4.6s linear infinite', [44, 146]) + K('cl', '0%,100%{transform:translateX(-5px)}50%{transform:translateX(6px)}') + A('c1', '$cl 5s ease-in-out infinite', [70, 44]) + A('c2', '$cl 6s ease-in-out 1s infinite', [176, 110]);
  add('trajet-avion', 'En vol', 'trajet', 'joie', ['avion', 'vol', 'je décolle', 'j’atterris', 'aéroport', 'bon vol', 'en vol', 'je m’envole'], layers, css, { slots: { from: 'CDG', to: 'DSS', eta: 'Vol · 5 h 40' } });
}
{ // métro : une petite tête descend la ligne, arrêt par arrêt
  const ys = [42, 90, 138, 186]; const d = 'M62 42V186';
  const layers = [raw(d, '#fff', 20) + raw(d, INK, 13) + raw(d, '#a855f7', 8) + ys.map((y) => `<circle cx="62" cy="${y}" r="8" fill="#fff" stroke="${INK}" stroke-width="3"/>`).join(''), txt('Bastille', 'fredoka', 21, { x: 86, cy: 42, anchor: 'start', maxW: 130, white: 8, ink: 5 }), txt('3 arrêts', 'baloo', 31, { x: 86, cy: 114, anchor: 'start', maxW: 136, fill: SUN }), txt('Opéra', 'fredoka', 21, { x: 86, cy: 186, anchor: 'start', maxW: 130, white: 8, ink: 5 }), ['mk', marker('chat', 62, 42)], pill('Ligne 8', 124, 151, { size: 15, padY: 12, bg: '#e9d5ff' })];
  const css = K('mk', '0%,8%{transform:translateY(0px)}26%,36%{transform:translateY(48px)}54%,64%{transform:translateY(96px)}82%,94%{transform:translateY(144px);opacity:1}100%{transform:translateY(144px);opacity:0}') + A('mk', '$mk 6s ease-in-out infinite', [62, 42]);
  add('trajet-metro', 'Dans le métro', 'trajet', 'quotidien', ['métro', 'dans le métro', 'encore 3 arrêts', 'j’arrive', 'rer', 'tram', 'prochain arrêt', 'je suis dans les transports'], layers, css, { slots: { from: 'Bastille', to: 'Opéra', n: '3 arrêts', line: 'Ligne 8' } });
}
{ // à pied : les pas apparaissent un à un jusqu'à l'épingle
  const N = 6; const steps = Array.from({ length: N }, (_, i) => { const t = i / (N - 1); const x = 46 + t * 112, y = 172 - t * 66 - Math.sin(t * Math.PI) * 14; const a = -32 - Math.cos(t * Math.PI) * 10; const side = i % 2 ? 7 : -7; const nx = Math.cos(((a + 90) * Math.PI) / 180) * side, ny = Math.sin(((a + 90) * Math.PI) / 180) * side; return [x + nx, y + ny, a]; });
  const foot = (x, y, a) => { const r = ((a + 90) * Math.PI) / 180; return [[W, ell(x, y, 6.5, 10, a + 90)], [W, ell(x - Math.cos(r - Math.PI / 2) * -13 * 0 + Math.cos((a * Math.PI) / 180) * 13, y + Math.sin((a * Math.PI) / 180) * 13, 4.2)]]; };
  const layers = [...steps.map(([x, y, a], i) => ['f' + i, ink(foot(x, y, a), { white: 6, sw: 2 })]), ['pn', ink(pin(186, 92, 16))], pill('5 min à pied', 120, 208, { size: 21 })];
  const css = K('fp', '0%{opacity:0;transform:scale(.3)}5%{opacity:1;transform:scale(1.2)}9%{transform:scale(1)}74%{opacity:1}86%,100%{opacity:0}') + steps.map(([x, y], i) => A('f' + i, `$fp 4s ease-out ${f1(i * 0.38)}s infinite both`, [x, y])).join('') + K('pn', '0%,100%{transform:translateY(0) scale(1,1)}50%{transform:translateY(-7px) scale(1.03,1.03)}') + A('pn', '$pn 1.4s ease-in-out infinite', [186, 92]);
  add('trajet-a-pied', 'À pied', 'trajet', 'quotidien', ['à pied', 'je marche', '5 minutes', 'j’arrive à pied', 'tout près', 'au coin de la rue', 'je suis à côté'], layers, css, { slots: { eta: '5 min à pied' } });
}
{ // j'arrive : la voiture roule, la route défile
  const d = 'M34 164H206';
  const layers = [raw(d, '#fff', 25) + raw(d, INK, 18) + raw(d, '#475569', 13) + raw('M40 164H200', '#fff', 3, 'class="$rd" stroke-dasharray="14 12" style="stroke-linecap:butt"'), ...[[26, 96], [20, 114], [28, 132]].map(([x, y], i) => ['s' + i, raw(`M${x} ${y}h18`, '#fff', 9) + raw(`M${x} ${y}h18`, BLUE, 4.5)]), ['car', ink(at(fit(obj('voiture'), 126), 124, 116, 1))], pill('J’arrive · 8 min', 120, 206, { size: 21, bg: '#fde68a' })];
  const css = K('rd', '0%{stroke-dashoffset:0}100%{stroke-dashoffset:26}') + '.$rd{animation:$rd .45s linear infinite}' + K('car', '0%,100%{transform:translateY(0) rotate(0deg)}25%{transform:translateY(-2.5px) rotate(-1deg)}75%{transform:translateY(1px) rotate(.8deg)}') + A('car', '$car .5s ease-in-out infinite', [124, 150]) + K('sp', '0%{transform:translateX(10px);opacity:0}30%{opacity:1}100%{transform:translateX(-8px);opacity:0}') + [0, 1, 2].map((i) => A('s' + i, `$sp .7s linear ${f1(i * 0.22)}s infinite both`, null)).join('');
  add('jarrive', 'J’arrive', 'trajet', 'quotidien', ['j’arrive', 'en route', 'je pars', 'je suis en voiture', '8 minutes', 'bouge pas', 'je suis là dans', 'attends-moi'], layers, css, { slots: { eta: 'J’arrive · 8 min' } });
}
{ // je suis là : l'épingle tombe, rebondit DANS le cadre, une onde part du sol
  const tip = 138, r = 23;
  const waves = [0, 1].map((i) => g('w' + i, `<ellipse cx="120" cy="${tip + 2}" rx="30" ry="10" fill="none" stroke="#fff" stroke-width="8"/><ellipse cx="120" cy="${tip + 2}" rx="30" ry="10" fill="none" stroke="${PINK}" stroke-width="4"/>`)).join('');
  const layers = [waves, ['sh', `<ellipse cx="120" cy="${tip + 2}" rx="20" ry="6.5" fill="${INK}" opacity=".3"/>`], ['pn', ink(pin(120, tip, r))], txt('Je suis là', 'pacifico', 27, { cy: 177, fill: '#fecdd3' }), pill('Café du coin', 120, 212, { size: 18, padY: 14 })];
  const css = K('dp', '0%{transform:translateY(-44px);opacity:0}6%{opacity:1}22%{transform:translateY(0) scale(1,1)}28%{transform:translateY(0) scale(1.16,.84)}38%{transform:translateY(-14px) scale(.96,1.05)}48%{transform:translateY(0) scale(1.06,.95)}56%,100%{transform:translateY(0) scale(1,1);opacity:1}') + A('pn', '$dp 2.8s ease-in infinite', [120, tip]) + K('wv', '0%,22%{transform:scale(.2);opacity:0}26%{opacity:1}70%,100%{transform:scale(1.7);opacity:0}') + A('w0', '$wv 2.8s ease-out infinite', [120, tip + 2]) + A('w1', '$wv 2.8s ease-out .35s infinite both', [120, tip + 2]) + K('sh', '0%{transform:scale(.3);opacity:0}22%,100%{transform:scale(1);opacity:1}') + A('sh', '$sh 2.8s ease-in infinite', [120, tip + 2]);
  add('je-suis-la', 'Je suis là', 'trajet', 'quotidien', ['je suis là', 'je suis ici', 'ici', 'rejoins-moi', 'je t’attends', 'au café', 'devant', 'on se retrouve'], layers, css, { slots: { place: 'Café du coin' } });
}
{ // on se retrouve là : deux amis convergent vers la même épingle
  const q = (t, a, b, c) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c; const L = Array.from({ length: 11 }, (_, i) => [q(i / 10, 34, 60, 106), q(i / 10, 150, 96, 120)]), R = Array.from({ length: 11 }, (_, i) => [q(i / 10, 206, 180, 134), q(i / 10, 150, 96, 120)]);
  const dl = 'M34 150Q60 96 106 120', dr = 'M206 150Q180 96 134 120'; const hs = heartsUp([[120, 44, 11], [140, 52, 8, PINK]]);
  const layers = [raw(dl, '#fff', 9, 'stroke-dasharray="1 11"') + raw(dl, '#fda4af', 4.5, 'stroke-dasharray="1 11"') + raw(dr, '#fff', 9, 'stroke-dasharray="1 11"') + raw(dr, '#93c5fd', 4.5, 'stroke-dasharray="1 11"'), ['pn', ink(pin(120, 124, 17))], ['a', marker('chat', 34, 150)], ['b', marker('chien', 206, 150)], ...hs.layers, pill('On se retrouve là', 120, 198, { size: 20 })];
  const css = along('ma', L, { from: 6, to: 60, head: '0%{transform:translate(0px,0px)}', tail: '92%{transform:translate(72px,-30px);opacity:1}100%{transform:translate(72px,-30px);opacity:0}' }) + along('mb', R, { from: 6, to: 60, head: '0%{transform:translate(0px,0px)}', tail: '92%{transform:translate(-72px,-30px);opacity:1}100%{transform:translate(-72px,-30px);opacity:0}' }) + A('a', '$ma 4.8s ease-in-out infinite', [34, 150]) + A('b', '$mb 4.8s ease-in-out infinite', [206, 150]) + K('pn', '0%,60%,100%{transform:scale(1)}66%{transform:scale(1.18)}74%{transform:scale(1)}') + A('pn', '$pn 4.8s ease-in-out infinite', [120, 124]) + hs.css;
  add('on-se-retrouve', 'On se retrouve là', 'trajet', 'quotidien', ['on se retrouve', 'rendez-vous', 'rejoins-moi', 'point de rencontre', 'on se rejoint', 'retrouve-moi', 'à tout de suite'], layers, css, { slots: { place: 'On se retrouve là' } });
}
