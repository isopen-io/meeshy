// Stickers à deux : une moitié appelle l'autre, et les deux fusionnent en une seule animation.
import { ell, rect, poly, blob, line, curve, star, heart, drop, INK, fit } from './draw.mjs';
import { head, body, SPECIES } from './animals.mjs';
import { OBJECTS } from './objects.mjs';
import { add, at, ink, txt, raw, K, A, rainbow, f1 } from './akit.mjs';
import { W, RED, PINK, SUN, BLUE, GREEN, VIO, ORANGE, cloud, sun, animal, heartsUp, twinkles, join, hug, DRAW } from './anim.mjs';
const obj = (id) => OBJECTS.find((o) => o.id === id).parts;
const g = (cls, inner) => `<g class="$${cls}">${inner}</g>`;
const ghost = (d) => ['ph', raw(d, '#ffffff', 8, 'stroke-dasharray="0.1 11"') + raw(d, '#8b5cf6', 4.5, 'stroke-dasharray="0.1 11"')];
const PH = K('ph', '0%,100%{opacity:.35}50%{opacity:1}') + '.$ph{animation:$ph 1.6s ease-in-out infinite}';
const HOP = K('hop', '0%,100%{transform:translateY(0) scale(1,1)}15%{transform:translateY(2px) scale(1.04,.95)}45%{transform:translateY(-10px) scale(.98,1.03)}75%{transform:translateY(0) scale(1.03,.97)}');
const ell2 = (cx, cy, rx, ry) => `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
const CAPS = { calin: { fr: 'Câlin !', en: 'Hug!', es: '¡Abrazo!', pt: 'Abraço!' }, tope: { fr: 'Tope là !', en: 'High five!', es: '¡Choca esos cinco!', pt: 'Toca aqui!' }, arc: { fr: 'Arc-en-ciel !', en: 'Rainbow!', es: '¡Arcoíris!', pt: 'Arco-íris!' }, coeur: { fr: 'Cœur complet', en: 'Whole heart', es: 'Corazón completo', pt: 'Coração completo' }, lune: { fr: 'On a aluni !', en: 'We landed!', es: '¡Alunizamos!', pt: 'Alunamos!' } };
const CAPK = K('cp', '0%,55%{transform:scale(0) rotate(-8deg);opacity:0}75%{transform:scale(1.15) rotate(2deg);opacity:1}100%{transform:scale(1) rotate(0deg);opacity:1}');
// la fusion : mêmes couches dans le fichier (légende française) et dans le prototype (légende par langue)
function fusion(key, title, mood, kw, base, css, o = {}) {
  const fill = o.fill || '#fef08a', cy = o.cy || 209; const caps = Object.fromEntries(Object.entries(CAPS[key]).map(([l, s]) => [l, txt(s, 'baloo', 27, { cy, fill, maxW: 192, white: 0, ink: 7 })])); const capFr = txt(CAPS[key].fr, 'baloo', 27, { cy, fill, maxW: 192 });
  const capCss = CAPK + A('cp', '$cp 1.5s ease-out both', [120, cy]);
  add('duo-' + key, title, 'duo', mood, kw, [...base, ['cp', capFr]], css + capCss, { duo: { key, role: 'fusion' }, base, caps, capText: CAPS[key], baseCss: css + capCss });
}
const half = (key, role, title, mood, kw, layers, css) => add(`duo-${key}-${role}`, title, 'duo', mood, kw, layers, css, { duo: { key, role } });

// ------------------------------------------------------------ câlin
{
  const A1 = animal('chat', 'ravi', 'haut', 88, 134, 0.76), B1 = animal('chien', 'ravi', 'haut', 152, 134, 0.76);
  half('calin', 'a', 'Câlin ?', 'tendresse', ['câlin', 'un câlin', 'j’ai besoin d’un câlin', 'viens', 'réconfort', 'dans mes bras'], [ghost(ell2(196, 150, 26, 44)), ['m', ink(A1)]], PH + HOP + A('m', '$hop 1.3s ease-in-out infinite', [88, 210]));
  half('calin', 'b', 'Viens là !', 'tendresse', ['viens là', 'câlin', 'je suis là', 'viens', 'dans mes bras', 'gros câlin'], [ghost(ell2(44, 150, 26, 44)), ['m', ink(B1)]], PH + HOP + A('m', '$hop 1.3s ease-in-out .3s infinite', [152, 210]));
  const h = hug({ id: 'chat', mood: 'doux' }, { id: 'chien', mood: 'joie' }, { k: 0.66, ty: 118, ax: 90, bx: 150 }); const hs = heartsUp([[120, 46, 12], [88, 40, 8, PINK], [154, 38, 9]]);
  const wrap = h.layers.map(([c, s]) => [c === 'a' ? 'ia' : 'ib', g(c, s)]);
  const css = h.css + K('ia', '0%{transform:translateX(-20px) scale(.86);opacity:0}60%{transform:translateX(4px) scale(1.02);opacity:1}100%{transform:translateX(0) scale(1);opacity:1}') + K('ib', '0%{transform:translateX(20px) scale(.86);opacity:0}60%{transform:translateX(-4px) scale(1.02);opacity:1}100%{transform:translateX(0) scale(1);opacity:1}') + A('ia', '$ia .9s ease-out both', [90, 184]) + A('ib', '$ib .9s ease-out both', [150, 184]) + hs.css;
  fusion('calin', 'Câlin à deux', 'tendresse', ['câlin', 'gros câlin', 'on se serre', 'à deux', 'ensemble', 'je te serre fort'], [...wrap, ...hs.layers], css, { fill: '#fecdd3' });
}
// ------------------------------------------------------------ tope-là
{
  const k = 0.72; const A1 = animal('ours', 'ravi', [[54, 194], [168, 96]], 84, 136, k), B1 = animal('lapin', 'ravi', [[54, 194], [168, 96]], 156, 136, k, { flip: true });
  const WAVE = K('wv', '0%,100%{transform:rotate(-3deg)}50%{transform:rotate(4deg)}');
  half('tope', 'a', 'Tope là ?', 'defi', ['tope là', 'tape m’en cinq', 'on a réussi', 'bien joué', 'check', 'high five'], [ghost(ell2(168, 86, 15, 15)), ['m', ink(A1)]], PH + WAVE + A('m', '$wv 1s ease-in-out infinite', [84, 208]));
  half('tope', 'b', 'Tope !', 'defi', ['tope', 'check', 'tape là', 'bien joué', 'on est forts', 'high five'], [ghost(ell2(72, 86, 15, 15)), ['m', ink(B1)]], PH + WAVE + A('m', '$wv 1s ease-in-out .5s infinite', [156, 208]));
  const k2 = 0.62; const a = animal('ours', 'joie', [[54, 194], [172, 92]], 76, 124, k2), b = animal('lapin', 'joie', [[54, 194], [172, 92]], 164, 124, k2, { flip: true });
  const burst = ink([[SUN, star(120, 112, 30, 15, 8, -90)]], { white: 8 }) + txt('CLAP', 'bungee', 15, { cy: 112, fill: RED, white: 0, ink: 3.5, maxW: 40 });
  const css = K('ta', '0%,100%{transform:rotate(-7deg) translateX(-5px)}22%,46%{transform:rotate(3deg) translateX(2px)}') + K('tb', '0%,100%{transform:rotate(7deg) translateX(5px)}22%,46%{transform:rotate(-3deg) translateX(-2px)}') + A('a', '$ta 1.5s ease-in-out infinite', [76, 186]) + A('b', '$tb 1.5s ease-in-out infinite', [164, 186]) + K('bu', '0%,18%{transform:scale(0) rotate(-20deg);opacity:0}26%{transform:scale(1.25) rotate(6deg);opacity:1}36%{transform:scale(1) rotate(0deg)}52%{opacity:1}64%,100%{transform:scale(1.1);opacity:0}') + A('bu', '$bu 1.5s ease-out infinite', [120, 112], 'opacity:0');
  fusion('tope', 'Tope-là à deux', 'fierte', ['tope là', 'high five', 'on a réussi', 'bien joué', 'équipe', 'check'], [['a', ink(a)], ['b', ink(b)], ['bu', burst]], css, { fill: '#fde68a' });
}
// ------------------------------------------------------------ pluie + soleil = arc-en-ciel
{
  const drops = [[76, 150], [104, 160], [132, 150]];
  const RAIN = K('rn', '0%{transform:translateY(-8px);opacity:0}15%{opacity:1}75%{transform:translateY(30px);opacity:1}100%{transform:translateY(36px);opacity:0}');
  half('arc', 'a', 'Il pleut chez moi', 'morose', ['il pleut', 'journée pourrie', 'ça va pas', 'moral à zéro', 'temps de chien', 'triste'], [ghost(ell2(188, 62, 24, 24)), ...drops.map(([x, y], i) => ['d' + i, ink([[BLUE, drop(x, y, 8)]], { white: 6, sw: 2 })]), ['c', ink(cloud(104, 104, 1.5, '#cbd5e1'))]], PH + RAIN + drops.map(([x, y], i) => A('d' + i, `$rn 1.2s linear ${f1(i * 0.38)}s infinite both`, null)).join('') + K('cb', '0%,100%{transform:translateX(-4px)}50%{transform:translateX(4px)}') + A('c', '$cb 3s ease-in-out infinite', [104, 104]));
  half('arc', 'b', 'Je t’envoie du soleil', 'soutien', ['je t’envoie du soleil', 'courage', 'ça va aller', 'du soleil', 'pense à toi', 'haut les cœurs'], [ghost('M26 150A32 26 0 1 1 96 150Z'), ['s', ink(sun(140, 112, 40))]], PH + K('sp', '0%{transform:rotate(0deg)}100%{transform:rotate(45deg)}') + A('s', '$sp 3s linear infinite', [140, 112]));
  const css = DRAW + A('d', '$dr 4.4s ease-in-out .7s infinite both', null) + K('ic', '0%{transform:translateX(-18px);opacity:0}100%{transform:translateX(0);opacity:1}') + K('is', '0%{transform:scale(.3) rotate(-60deg);opacity:0}100%{transform:scale(1) rotate(0deg);opacity:1}') + A('c', '$ic .7s ease-out both', [52, 150]) + A('s', '$is .7s ease-out both', [186, 148]) + K('sp', '0%{transform:rotate(0deg)}100%{transform:rotate(45deg)}') + A('s2', '$sp 4s linear infinite', [186, 148]);
  fusion('arc', 'Arc-en-ciel à deux', 'joie', ['arc-en-ciel', 'après la pluie', 'ça va mieux', 'merci', 'tu me remontes le moral', 'ensemble'], [rainbow(122, 156, 82, 9.5, 'd', 0.08), ['s', g('s2', ink(sun(186, 148, 17)))], ['c', ink(cloud(52, 150, 0.84, '#e2e8f0'))]], css, { fill: '#fef08a' });
}
// ------------------------------------------------------------ deux moitiés de cœur
{
  const s = 4.2, cx = 120, cy = 104; const HP = (t) => [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))];
  const outer = Array.from({ length: 25 }, (_, i) => { const [x, y] = HP((i / 24) * Math.PI); return [x * s, y * s]; }); const zig = [[7, 46], [-7, 22], [6, -2]];
  const R0 = [...outer, ...zig].map(([x, y]) => [cx + x, cy + y]), L0 = [...outer.map(([x, y]) => [-x, y]), ...zig].map(([x, y]) => [cx + x, cy + y]);
  const sh = (p, dx) => ({ p: p.map(([x, y]) => [x + dx, y]), c: true, r: 2 }); const full = { p: [...outer, ...outer.slice(1, -1).reverse().map(([x, y]) => [-x, y])].map(([x, y]) => [cx + x, cy + y]), c: true, r: 2 };
  const shine = (dx) => ['#fecaca', curve([cx - 44 + dx, cy - 22], [cx - 38 + dx, cy - 38], [cx - 24 + dx, cy - 44]), { w: 6 }];
  const WOB = K('wb', '0%,100%{transform:rotate(-5deg)}50%{transform:rotate(5deg)}');
  const dR = 'M' + R0.map(([x, y]) => `${f1(x + 10)} ${f1(y)}`).join('L') + 'Z', dL = 'M' + L0.map(([x, y]) => `${f1(x - 10)} ${f1(y)}`).join('L') + 'Z';
  half('coeur', 'a', 'Il me manque une moitié', 'coeur-brise', ['il me manque une moitié', 'tu me manques', 'sans toi', 'ma moitié', 'incomplet', 'je pense à toi'], [ghost(dR), ['m', ink([[RED, sh(L0, -10)], shine(-10)])]], PH + WOB + A('m', '$wb 1.6s ease-in-out infinite', [84, 180]));
  half('coeur', 'b', 'La voilà', 'amour', ['la voilà', 'ta moitié', 'je suis là', 'moi aussi', 'on se complète', 'ma moitié'], [ghost(dL), ['m', ink([['#f43f5e', sh(R0, 10)]])]], PH + WOB + A('m', '$wb 1.6s ease-in-out .4s infinite', [156, 180]));
  const tw = twinkles([[40, 50, 10], [200, 46, 9, W], [206, 150, 8, '#fda4af'], [36, 150, 8, W]]);
  const css = K('jl', '0%{transform:translateX(-17px) rotate(-8deg);opacity:0}25%{opacity:1}70%,100%{transform:translateX(0) rotate(0deg);opacity:1}') + K('jr', '0%{transform:translateX(17px) rotate(8deg);opacity:0}25%{opacity:1}70%,100%{transform:translateX(0) rotate(0deg);opacity:1}') + A('jl', '$jl 1s ease-in both', [120, 180]) + A('jr', '$jr 1s ease-in both', [120, 180]) + K('fu', '0%,68%{opacity:0}74%,100%{opacity:1}') + '.$fu{animation:$fu 1s linear both}' + K('bt', '0%,100%{transform:scale(1)}14%{transform:scale(1.09)}28%{transform:scale(.98)}42%{transform:scale(1.05)}60%{transform:scale(1)}') + A('bt', '$bt 1.2s ease-in-out .9s infinite', [120, 116]) + tw.css;
  fusion('coeur', 'Cœur complet', 'amour', ['cœur complet', 'on se complète', 'ma moitié', 'ensemble', 'toi et moi', 'je t’aime'], [['bt', g('jl', ink([[RED, sh(L0, 0)]])) + g('jr', ink([['#f43f5e', sh(R0, 0)]])) + g('fu', ink([[RED, full], shine(0)]))], ...tw.layers], css, { fill: '#fecdd3' });
}
// ------------------------------------------------------------ fusée + lune = alunissage
{
  const moon = (cx, cy, r, face) => [['#fde68a', ell(cx, cy, r)], ['#fcd34d', ell(cx - r * 0.42, cy - r * 0.3, r * 0.2, r * 0.17)], ['#fcd34d', ell(cx + r * 0.46, cy + r * 0.34, r * 0.24, r * 0.2)], ['#fcd34d', ell(cx - r * 0.2, cy + r * 0.52, r * 0.13)], ...(face ? [[INK, curve([cx - 20, cy - 4], [cx - 13, cy + 2], [cx - 6, cy - 4]), { w: 4 }], [INK, curve([cx + 10, cy - 4], [cx + 17, cy + 2], [cx + 24, cy - 4]), { w: 4 }], [INK, curve([cx - 5, cy + 14], [cx + 2, cy + 20], [cx + 9, cy + 14]), { w: 4 }], [PINK, ell(cx - 24, cy + 10, 7, 4), { op: 0.6 }], [PINK, ell(cx + 28, cy + 10, 7, 4), { op: 0.6 }]] : [])];
  const rocket = (x, y, sz) => at(fit(obj('fusee'), sz), x, y, 1);
  half('lune', 'a', 'Je décolle', 'joie', ['je décolle', 'j’arrive', 'c’est parti', 'en route', 'je viens te voir', 'attends-moi'], [ghost(ell2(184, 56, 30, 30)), ['m', ink(rocket(104, 132, 136))]], PH + K('rk', '0%,100%{transform:translate(0px,0px)}25%{transform:translate(1.5px,-3px)}50%{transform:translate(-1px,-5px)}75%{transform:translate(1px,-2px)}') + A('m', '$rk .6s linear infinite', [104, 132]));
  half('lune', 'b', 'Je t’attends', 'tendresse', ['je t’attends', 'viens', 'tu arrives quand', 'dépêche', 'j’ai hâte', 'à tout de suite'], [ghost(ell2(46, 56, 15, 26)), ['m', ink(moon(136, 128, 70, true))]], PH + K('mb', '0%,100%{transform:translateY(0) rotate(-3deg)}50%{transform:translateY(-6px) rotate(3deg)}') + A('m', '$mb 3s ease-in-out infinite', [136, 128]));
  const tw = twinkles([[36, 150, 9], [206, 44, 10, W], [44, 196, 7, W]]);
  const flag = ink([['#94a3b8', line([170, 96], [170, 62]), { w: 4 }], [RED, poly([172, 62], [196, 68], [172, 78], 2)]], { white: 6 });
  const css = K('ld', '0%{transform:translate(-78px,-34px) rotate(-24deg) scale(.8);opacity:0}15%{opacity:1}70%{transform:translate(-8px,-10px) rotate(-6deg) scale(1)}82%{transform:translate(0px,2px) rotate(0deg) scale(1.04,.94)}100%{transform:translate(0px,0px) rotate(0deg) scale(1);opacity:1}') + A('rk', '$ld 1.3s ease-out both', [118, 108]) + K('fg', '0%,80%{transform:scale(0);opacity:0}92%{transform:scale(1.2);opacity:1}100%{transform:scale(1);opacity:1}') + A('fg', '$fg 1.6s ease-out both', [170, 96]) + K('mb', '0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}') + A('mn', '$mb 3s ease-in-out 1.4s infinite', [136, 150]) + tw.css;
  fusion('lune', 'Alunissage à deux', 'fete', ['on a réussi', 'alunissage', 'mission accomplie', 'on y est', 'ensemble', 'bien arrivé'], [['mn', ink(moon(138, 150, 56, true)) + g('fg', flag) + g('rk', ink(rocket(112, 84, 74)))], ...tw.layers], css, { fill: '#fde68a' });
}
