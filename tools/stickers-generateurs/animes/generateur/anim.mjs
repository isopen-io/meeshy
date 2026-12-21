// Les stickers animés par morceaux : étreintes, arcs-en-ciel, comptes à rebours, trajets, parler jeune, duos.
import { ell, rect, poly, blob, line, curve, star, heart, drop, arcPts, arc, tsh, G, INK, mix } from './draw.mjs';
import { head, body, SPECIES } from './animals.mjs';
import { add, at, ink, txt, pill, raw, K, A, along, rainbow, RB, arcD, pinShape, f1 } from './akit.mjs';
export { STICKERS } from './akit.mjs';
export const W = '#ffffff', RED = '#ef4444', PINK = '#fb7185', SUN = '#facc15', BLUE = '#38bdf8', NIGHT = '#312e81', GREEN = '#22c55e', VIO = '#8b5cf6', ORANGE = '#f97316';
// ------------------------------------------------------------ briques
export const cloud = (cx, cy, s = 1, col = W) => [[col, ell(cx - 17 * s, cy + 4 * s, 14 * s, 11 * s)], [col, ell(cx + 18 * s, cy + 3 * s, 15 * s, 12 * s)], [col, ell(cx, cy - 5 * s, 19 * s, 16 * s)], [col, rect(cx - 30 * s, cy + 2 * s, 60 * s, 13 * s, 6.5 * s)]];
export const sun = (cx, cy, r) => [...Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return [ORANGE, line([cx + Math.cos(a) * r * 1.3, cy + Math.sin(a) * r * 1.3], [cx + Math.cos(a) * r * 1.72, cy + Math.sin(a) * r * 1.72]), { w: 5 }]; }), [SUN, ell(cx, cy, r)]];
export const spark = (cx, cy, r, col = SUN) => [[col, star(cx, cy, r, r * 0.36, 4)]];
export const animal = (id, mood, pose, x, y, k, o) => at([...body(id, pose), ...head(id, mood)], x, y, k, o);
export const HEARTS = K('hp', '0%{transform:translateY(14px) scale(.3);opacity:0}18%{transform:translateY(8px) scale(1.1);opacity:1}30%{transform:translateY(4px) scale(1)}78%{opacity:1}100%{transform:translateY(-16px) scale(1);opacity:0}');
export const heartsUp = (list) => ({ layers: list.map(([x, y, s, col], i) => ['h' + i, ink([[col || RED, heart(x, y, s)]], { white: 8 })]), css: HEARTS + list.map(([x, y], i) => A('h' + i, `$hp 2.4s ease-out ${f1(i * 0.7)}s infinite both`, [x, y])).join('') });
export const TW = K('tw', '0%,100%{transform:scale(.55) rotate(0deg);opacity:.5}50%{transform:scale(1.1) rotate(20deg);opacity:1}');
export const twinkles = (list) => ({ layers: list.map(([x, y, r, col], i) => ['t' + i, ink(spark(x, y, r, col), { white: 7, sw: 2 })]), css: TW + list.map(([x, y], i) => A('t' + i, `$tw 1.8s ease-in-out ${f1(i * 0.45)}s infinite`, [x, y])).join('') });

// ------------------------------------------------------------ étreintes
// deux animaux qui se serrent : chacun penche vers l'autre, le bras de celui de derrière passe devant
export function hug(a, b, o = {}) {
  const k = o.k || 0.74, ty = o.ty || 136, ax = o.ax || 85, bx = o.bx || 155; const foot = ty + 100 * k;
  const pa = animal(a.id, a.mood, [[54, 194], [178, 158]], ax, ty, k), pb = animal(b.id, b.mood, [[24, 158], [146, 194]], bx, ty, k);
  const arm = at([[SPECIES[b.id].fur, line([70, 166], [24, 158]), { w: 15 }]], bx, ty, k);
  const layers = [['a', ink(pa, { art: false })], ['b', ink(pb, { art: false })], ['b', ink(pb, { white: 0 })], ['a', ink(pa, { white: 0 })], ['b', ink(arm, { white: 0 })]];
  const amp = o.amp || 1; const css = K('la', `0%,100%{transform:translateX(${-2 * amp}px) rotate(${-2 * amp}deg)}50%{transform:translateX(${3 * amp}px) rotate(${4 * amp}deg)}`) + K('lb', `0%,100%{transform:translateX(${2 * amp}px) rotate(${2 * amp}deg)}50%{transform:translateX(${-3 * amp}px) rotate(${-4 * amp}deg)}`) + A('a', `$la ${o.dur || 2.2}s ease-in-out infinite`, [ax, foot]) + A('b', `$lb ${o.dur || 2.2}s ease-in-out infinite`, [bx, foot]);
  return { layers, css, top: ty - 72 * k };
}
export const join = (...xs) => ({ layers: xs.flatMap((x) => x.layers), css: xs.map((x) => x.css).join('') });
export const cap = (str, o = {}) => ({ layers: [txt(str, o.font || 'baloo', o.size || 27, { cy: o.cy || 213, fill: o.fill || W, maxW: o.maxW || 190 })], css: '' });
{
  const h = hug({ id: 'chat', mood: 'doux' }, { id: 'chien', mood: 'joie' }); const s = join(h, heartsUp([[120, 54, 13], [92, 46, 9, PINK], [150, 42, 10]]));
  add('calin', 'Câlin', 'etreinte', 'tendresse', ['câlin', 'calin', 'gros câlin', 'viens là', 'dans mes bras', 'hug', 'je te serre fort'], s.layers, s.css);
}
{
  const h = hug({ id: 'ours', mood: 'ravi' }, { id: 'lapin', mood: 'doux' }, { k: 0.64, ty: 116, ax: 90, bx: 150 }); const s = join(h, heartsUp([[120, 44, 10], [150, 40, 8, PINK]]), cap('Tu m’as manqué', { fill: '#fde68a' }));
  add('tu-mas-manque', 'Tu m’as manqué', 'etreinte', 'tendresse', ['tu m’as manqué', 'tu me manques', 'ça fait longtemps', 'enfin', 'retrouvailles', 'trop content de te voir'], s.layers, s.css);
}
{
  const h = hug({ id: 'renard', mood: 'ravi' }, { id: 'grenouille', mood: 'ravi' }, { k: 0.64, ty: 116, ax: 90, bx: 150, dur: 2.8 }); const s = join(h, twinkles([[120, 30, 10], [60, 44, 7, W], [182, 40, 8, '#fda4af']]), cap('On fait la paix ?', { fill: '#bbf7d0' }));
  add('on-fait-la-paix', 'On fait la paix ?', 'etreinte', 'soutien', ['on fait la paix', 'pardon', 'désolé', 'excuse-moi', 'sans rancune', 'réconciliation', 'je m’excuse'], s.layers, s.css);
}
{
  const h = hug({ id: 'hibou', mood: 'doux' }, { id: 'manchot', mood: 'tristesse' }, { k: 0.64, ty: 116, ax: 90, bx: 150, dur: 3.2, amp: 0.7 }); const s = join(h, cap('Je suis là', { fill: '#bae6fd', font: 'pacifico', size: 30, cy: 207 }));
  add('je-suis-la-pour-toi', 'Je suis là', 'etreinte', 'soutien', ['je suis là', 'courage', 'ça va aller', 'je pense à toi', 'je te soutiens', 'force à toi', 'pleure pas'], s.layers, s.css);
}
{ // câlin collectif : trois têtes serrées, celle du milieu devant
  const k = 0.6, ty = 128; const L = animal('lapin', 'ravi', [[54, 194], [170, 150]], 62, ty, k), R = animal('chien', 'joie', [[30, 150], [146, 194]], 178, ty, k), M = animal('manchot', 'doux', [[26, 150], [174, 150]], 120, ty + 10, k * 1.08);
  const s = join({ layers: [['l', ink(L, { art: false })], ['r', ink(R, { art: false })], ['m', ink(M, { art: false })], ['l', ink(L, { white: 0 })], ['r', ink(R, { white: 0 })], ['m', ink(M, { white: 0 })]], css: K('sl', '0%,100%{transform:translateX(-3px) rotate(-3deg)}50%{transform:translateX(7px) rotate(5deg)}') + K('sr', '0%,100%{transform:translateX(3px) rotate(3deg)}50%{transform:translateX(-7px) rotate(-5deg)}') + K('sm', '0%,100%{transform:scale(1,1)}50%{transform:scale(.95,1.04)}') + A('l', '$sl 2s ease-in-out infinite', [62, 190]) + A('r', '$sr 2s ease-in-out infinite', [178, 190]) + A('m', '$sm 2s ease-in-out infinite', [120, 203]) }, heartsUp([[120, 48, 12], [84, 42, 8, PINK], [158, 40, 9]]), cap('Câlin collectif', { cy: 217, size: 24, fill: '#fecdd3' }));
  add('calin-collectif', 'Câlin collectif', 'etreinte', 'tendresse', ['câlin collectif', 'la team', 'les copains', 'je vous aime', 'groupe', 'famille', 'on est ensemble'], s.layers, s.css);
}
{ // bisou : l'un se penche, un cœur naît sur la joue de l'autre
  const k = 0.7, ty = 136; const a = animal('chat', 'doux', [[54, 194], [150, 178]], 84, ty, k), b = animal('lapin', 'surprise', 'bas', 158, ty, k);
  const s = join({ layers: [['b', ink(b)], ['a', ink(a)], ['k', ink([[RED, heart(124, 108, 12)]], { white: 8 })]], css: K('ka', '0%,18%,100%{transform:translateX(-4px) rotate(-3deg)}40%,70%{transform:translateX(9px) rotate(9deg)}') + K('kb', '0%,38%,100%{transform:rotate(0deg)}48%{transform:rotate(4deg) translateY(-3px)}70%{transform:rotate(3deg)}') + K('kk', '0%,40%{transform:scale(0);opacity:0}50%{transform:scale(1.3);opacity:1}62%{transform:scale(1)}82%{transform:translateY(-22px) scale(1);opacity:1}100%{transform:translateY(-30px) scale(.9);opacity:0}') + A('a', '$ka 2.6s ease-in-out infinite', [84, 206]) + A('b', '$kb 2.6s ease-in-out infinite', [158, 206]) + A('k', '$kk 2.6s ease-in-out infinite both', [124, 108]) }, cap('Bisou', { font: 'pacifico', size: 30, cy: 30, fill: '#fecdd3' }));
  add('bisou', 'Bisou', 'etreinte', 'amour', ['bisou', 'bisous', 'smack', 'je t’embrasse', 'gros bisous', 'kiss', 'mwah'], s.layers, s.css);
}
{ // câlin à distance : un cœur fait la navette entre deux amis loin l'un de l'autre
  const k = 0.44; const a = animal('renard', 'ravi', 'haut', 44, 166, k), b = animal('ours', 'ravi', 'haut', 196, 166, k); const pts = arcPts(120, 150, 76, 88, 180, 360, 14);
  const back = pts.slice().reverse();
  const trip = K('trip', pts.map((p, i) => `${f1(4 + (i * 42) / 14)}%{transform:translate(${f1(p[0] - 44)}px,${f1(p[1] - 150)}px) scale(${f1(0.7 + 0.5 * Math.sin((i / 14) * Math.PI))})}`).join('') + back.map((p, i) => `${f1(54 + (i * 42) / 14)}%{transform:translate(${f1(p[0] - 44)}px,${f1(p[1] - 150)}px) scale(${f1(0.7 + 0.5 * Math.sin((i / 14) * Math.PI))})}`).join(''));
  const s = join({ layers: [raw(arcD(120, 150, 76).replace(/A76 76/, 'A76 88'), '#fff', 9, 'stroke-dasharray="1 13"'), raw(arcD(120, 150, 76).replace(/A76 76/, 'A76 88'), PINK, 4.5, 'stroke-dasharray="1 13"'), ['a', ink(a)], ['b', ink(b)], ['c', ink([[RED, heart(44, 150, 13)]], { white: 8 })]], css: trip + K('jb', '0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}') + A('c', '$trip 4s ease-in-out infinite', [44, 150]) + A('a', '$jb 1s ease-in-out infinite', [44, 200]) + A('b', '$jb 1s ease-in-out .5s infinite', [196, 200]) }, cap('Câlin à distance', { size: 24, cy: 217, fill: '#fecdd3' }));
  add('calin-a-distance', 'Câlin à distance', 'etreinte', 'tendresse', ['câlin à distance', 'loin', 'tu me manques', 'je pense à toi', 'bisous de loin', 'vivement qu’on se voie'], s.layers, s.css);
}

// ------------------------------------------------------------ arcs-en-ciel
export const DRAW = K('dr', '0%{stroke-dasharray:100 100;stroke-dashoffset:100}45%,88%{stroke-dasharray:100 100;stroke-dashoffset:0;opacity:1}100%{stroke-dasharray:100 100;stroke-dashoffset:0;opacity:0}');
{
  const tw = twinkles([[120, 150, 10], [72, 42, 8, W], [176, 46, 9, '#fda4af']]);
  const layers = [rainbow(120, 172, 88, 10, 'd', 0.08), ['c1', ink(cloud(40, 174, 0.74))], ['c2', ink(cloud(200, 174, 0.74))], ...tw.layers];
  const css = DRAW + A('d', '$dr 3.6s ease-in-out infinite both', null) + K('cl', '0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}') + A('c1', '$cl 2.4s ease-in-out infinite', [40, 174]) + A('c2', '$cl 2.4s ease-in-out 1.2s infinite', [200, 174]) + tw.css;
  add('arc-en-ciel', 'Arc-en-ciel', 'arc-en-ciel', 'joie', ['arc-en-ciel', 'arc en ciel', 'magique', 'trop beau', 'bonne nouvelle', 'tout va bien'], layers, css);
}
{ // après la pluie : la pluie s'arrête, le soleil sort, l'arc se trace
  const drops = [[52, 118], [70, 126], [36, 128]].map(([x, y], i) => ['g' + i, ink([[BLUE, drop(x, y, 6)]], { white: 6, sw: 2 })]);
  const layers = [rainbow(124, 166, 80, 9, 'd', 0.08), ['s', ink(sun(190, 160, 19))], ...drops, ['c', ink(cloud(56, 96, 0.86, '#e2e8f0'))], txt('Après la pluie', 'pacifico', 26, { cy: 203, fill: '#fef08a' })];
  const css = DRAW + A('d', '$dr 4s ease-in-out infinite both', null) + K('rain', '0%{transform:translateY(-8px);opacity:0}15%{opacity:1}70%{transform:translateY(34px);opacity:1}85%,100%{transform:translateY(40px);opacity:0}') + [0, 1, 2].map((i) => A('g' + i, `$rain 1.3s linear ${f1(i * 0.4)}s infinite both`, null)).join('') + K('spin', '0%{transform:rotate(0deg)}100%{transform:rotate(45deg)}') + A('s', '$spin 4s linear infinite', [190, 160]) + K('cl', '0%,100%{transform:translateX(0)}50%{transform:translateX(6px)}') + A('c', '$cl 3s ease-in-out infinite', [56, 96]);
  add('apres-la-pluie', 'Après la pluie', 'arc-en-ciel', 'soutien', ['après la pluie', 'le beau temps', 'ça va aller', 'courage', 'ça ira mieux', 'garde espoir', 'demain'], layers, css);
}
{ // cœur arc-en-ciel : six cœurs emboîtés qui battent en vague
  const sizes = [86, 73, 60, 47, 34, 21]; const layers = sizes.map((s, i) => ['w' + i, ink([[RB[i], heart(120, 122 + i * 1.5, s)]], { white: i ? 0 : 10, sw: i ? 0 : 2.6 })]);
  const css = K('bt', '0%,100%{transform:scale(1)}12%{transform:scale(1.07)}26%{transform:scale(.98)}40%{transform:scale(1)}') + sizes.map((s, i) => A('w' + i, `$bt 1.8s ease-in-out ${f1(i * 0.09)}s infinite`, [120, 126])).join('');
  add('coeur-arc-en-ciel', 'Cœur arc-en-ciel', 'arc-en-ciel', 'amour', ['love is love', 'fierté', 'pride', 'amour', 'toutes les couleurs', 'je t’aime comme tu es'], layers, css);
}
{ // grenouille sous l'arc : elle saute, l'arc ondule
  const fr = at(head('grenouille', 'joie'), 120, 150, 0.62); const bands = RB.map((c, i) => `<path class="$b${i}" d="${arcD(120, 164, 88 - i * 9.5)}" fill="none" stroke="${c}" stroke-width="10.1"/>`).join('');
  const layers = [`<path d="${arcD(120, 164, 64.2)}" fill="none" stroke="#fff" stroke-width="72"/><path d="${arcD(120, 164, 64.2)}" fill="none" stroke="${INK}" stroke-width="62"/>` + bands, ink(cloud(40, 166, 0.7)), ink(cloud(200, 166, 0.7)), ['f', ink(fr)], txt('Trop bien !', 'baloo', 26, { cy: 213, fill: '#bbf7d0' })];
  const css = K('ond', '0%,100%{stroke-width:10.1;opacity:1}50%{stroke-width:6.5;opacity:.85}') + RB.map((c, i) => `.$b${i}{animation:$ond 1.5s ease-in-out ${f1(i * 0.12)}s infinite}`).join('') + K('hop', '0%,100%{transform:translateY(0) scale(1,1)}12%{transform:translateY(3px) scale(1.06,.93)}42%{transform:translateY(-22px) scale(.97,1.04)}70%{transform:translateY(0) scale(1.04,.96)}') + A('f', '$hop 1.5s ease-in-out infinite', [120, 182]);
  add('grenouille-arc', 'Trop bien !', 'arc-en-ciel', 'joie', ['trop bien', 'youpi', 'génial', 'je suis trop content', 'bonne nouvelle', 'yes', 'incroyable'], layers, css);
}
{ // étoile filante : une traîne arc-en-ciel se trace, l'étoile file en tournant
  const q = (t, a, b, c) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c; const trails = RB.map((c, i) => `<path class="$d" pathLength="100" d="M${34 - i * 0.6} ${150.5 + i * 5}Q96 ${52.5 + i * 5} 190 ${58.5 + i * 5}" fill="none" stroke="${c}" stroke-width="5.6"/>`).join('');
  const fr = Array.from({ length: 13 }, (_, i) => { const t = i / 12; return `${f1(4 + t * 42)}%{transform:translate(${f1(q(t, 34, 96, 190) - 34)}px,${f1(q(t, 163, 65, 71) - 163)}px) rotate(${Math.round(t * 216)}deg)}`; }).join('');
  const layers = [`<path class="$d" pathLength="100" d="M34 163Q96 65 190 71" fill="none" stroke="#fff" stroke-width="45"/><path class="$d" pathLength="100" d="M34 163Q96 65 190 71" fill="none" stroke="${INK}" stroke-width="35.5"/>` + trails, ['e', ink([[SUN, star(34, 163, 25, 11.5, 5)]], { white: 9 })], txt('Fais un vœu', 'pacifico', 28, { cy: 208, fill: '#fef08a' })];
  const css = K('dt', '0%,4%{stroke-dasharray:100 100;stroke-dashoffset:100;opacity:1}46%,84%{stroke-dasharray:100 100;stroke-dashoffset:0;opacity:1}100%{stroke-dasharray:100 100;stroke-dashoffset:0;opacity:0}') + `.$d{animation:$dt 3.4s linear infinite both}` + K('fly', '0%{transform:translate(0px,0px) rotate(0deg)}' + fr + '62%{transform:translate(156px,-92px) rotate(288deg) scale(1.15)}84%{transform:translate(156px,-92px) rotate(360deg) scale(1);opacity:1}100%{transform:translate(156px,-92px) rotate(360deg) scale(.4);opacity:0}') + A('e', '$fly 3.4s linear infinite both', [34, 163]);
  add('etoile-filante', 'Fais un vœu', 'arc-en-ciel', 'joie', ['fais un vœu', 'étoile filante', 'je croise les doigts', 'bonne chance', 'rêve', 'magique', 'pourvu que'], layers, css);
}
