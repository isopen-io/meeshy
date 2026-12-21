// Stickers illustrés, animés morceau par morceau : visages, objets et petites scènes pour rire, moquer, déranger, dénoncer, rejeter, délaisser, griller ou geler.
import { ell, rect, poly, line, curve, star, drop, heart, arc, dome, INK } from './draw.mjs';
import { ink, K, A, f1, along } from './akit.mjs';
import { head } from './animals.mjs';
import { at } from './akit.mjs';
import { T, paint, brush, drawn, grad, prng } from './mkit.mjs';
import { snowman, flakeLayer, raw2, clamp } from './mskins.mjs';

const W = '#ffffff', RED = '#ef4444', SUN = '#facc15', BLUE = '#38bdf8', PINK = '#fb7185';
export const ILLUS = [];
const g = (cls, inner) => [cls, inner];
const add = (id, cat, mood, mode, titles, kw, layers, css) => ILLUS.push({ id, cat, mood, mode, titles: titles.split('|'), kw: kw.map((k) => k.split('|')), layers, css });
const cap = (str, o = {}) => paint(T(str, o.font || 'marker', o.size || 28, { cy: o.cy || 212, maxW: o.maxW || 190, up: o.up }).d, { fill: o.fill || W, ink: o.ink || INK, inkW: 5, white: 9 });
// cercle tremblé au pinceau (mode main)
const handRing = (cx, cy, r, fill, c = INK, seed = 1) => { const rnd = prng(seed); const pts = Array.from({ length: 13 }, (_, k) => { const a = -2.2 + (k / 12) * Math.PI * 2; const q = r * (1 + (rnd() - 0.5) * 0.06); return [cx + Math.cos(a) * q, cy + Math.sin(a) * q]; }); const d = 'M' + pts.map((p) => f1(p[0]) + ' ' + f1(p[1])).join('L') + 'Z'; return `<path d="${d}" fill="#fff" stroke="#fff" stroke-width="14" stroke-linejoin="round"/><path d="${d}" fill="${fill}"/>` + brush(pts, { w: 6, c, white: 0, a: 0.7, b: 0.5, wob: 0.25 }); };
// un visage : ensemble de couches. hand = trait au pinceau
function face(cx, cy, r, o = {}) {
  const skin = o.skin || SUN, hand = !!o.hand; const s = r / 60; const P = (v) => v * s;
  const base = hand ? handRing(cx, cy, r, skin, INK, o.seed || 3) : ink([[skin, ell(cx, cy, r)]]);
  const parts = [];
  const ey = cy - P(12), ex = [cx - P(22), cx + P(22)];
  const strokeOf = (pts, w = 5) => (hand ? brush(pts, { w: P(w + 1), c: INK, white: 0, a: 0.5, b: 0.5, wob: 0.2 }) : ink([[INK, curve(...pts), { w: P(w) }]], { white: 0 }));
  if (o.eyes === 'rire') parts.push(strokeOf([[ex[0] - P(12), ey + P(4)], [ex[0] - P(2), ey - P(6)], [ex[0] + P(10), ey + P(2)]]) + strokeOf([[ex[1] + P(12), ey + P(4)], [ex[1] + P(2), ey - P(6)], [ex[1] - P(10), ey + P(2)]]));
  else if (o.eyes === 'clin') parts.push(ink([[INK, ell(ex[0], ey, P(6), P(8))]], { white: 0 }) + strokeOf([[ex[1] - P(10), ey + P(2)], [ex[1], ey - P(4)], [ex[1] + P(10), ey + P(2)]]));
  else if (o.eyes === 'plisse') parts.push(strokeOf([[ex[0] - P(10), ey - P(2)], [ex[0], ey + P(4)], [ex[0] + P(10), ey - P(2)]]) + strokeOf([[ex[1] - P(10), ey - P(2)], [ex[1], ey + P(4)], [ex[1] + P(10), ey - P(2)]]));
  else if (o.eyes === 'laser') parts.push(ink([[W, ell(ex[0], ey, P(9))], [W, ell(ex[1], ey, P(9))], ['#ff3b3b', ell(ex[0], ey, P(5))], ['#ff3b3b', ell(ex[1], ey, P(5))]], { white: 0 }));
  else parts.push(ink([[INK, ell(ex[0], ey, P(6), P(8))], [INK, ell(ex[1], ey, P(6), P(8))], [W, ell(ex[0] + P(2), ey - P(3), P(2))], [W, ell(ex[1] + P(2), ey - P(3), P(2))]], { white: 0 }));
  if (o.brows === 'colere') parts.push(strokeOf([[ex[0] - P(12), ey - P(16)], [ex[0] + P(10), ey - P(9)]], 4) + strokeOf([[ex[1] + P(12), ey - P(16)], [ex[1] - P(10), ey - P(9)]], 4));
  const my = cy + P(18);
  if (o.mouth === 'rire') parts.push(ink([['#7f1d1d', dome(cx, my - P(4), P(26), P(22), 0, 180)], [PINK, ell(cx, my + P(10), P(12), P(6))]], { white: 0, sw: hand ? 3 : 2.4 }));
  else if (o.mouth === 'langue') parts.push(ink([['#7f1d1d', dome(cx, my - P(2), P(18), P(12), 0, 180)], [PINK, rect(cx - P(9), my, P(18), P(22), P(9))]], { white: 0 }));
  else if (o.mouth === 'chaud') parts.push(ink([['#7f1d1d', ell(cx, my + P(2), P(16), P(12))], [PINK, rect(cx - P(8), my + P(2), P(16), P(22), P(8))]], { white: 0 }));
  else if (o.mouth === 'claque') parts.push(ink([[W, rect(cx - P(22), my - P(6), P(44), P(14), P(4))]], { white: 0 }) + [-11, 0, 11].map((d) => ink([[INK, line([cx + P(d), my - P(6)], [cx + P(d), my + P(8)]), { w: P(2) }]], { white: 0 })).join(''));
  else if (o.mouth === 'o') parts.push(ink([['#7f1d1d', ell(cx, my + P(2), P(9), P(11))]], { white: 0 }));
  else if (o.mouth === 'moue') parts.push(strokeOf([[cx - P(14), my + P(6)], [cx, my], [cx + P(14), my + P(6)]]));
  else parts.push(strokeOf([[cx - P(18), my - P(2)], [cx, my + P(10)], [cx + P(18), my - P(2)]]));
  if (o.blush) parts.push(ink([[o.blush, ell(cx - P(34), cy + P(8), P(9), P(5)), { op: 0.7 }], [o.blush, ell(cx + P(34), cy + P(8), P(9), P(5)), { op: 0.7 }]], { white: 0, sw: 0 }));
  return base + parts.join('');
}
const SH = (n, amp = 3) => K(n, `0%,100%{transform:translate(0px,0px) rotate(0deg)}25%{transform:translate(${-amp}px,${amp / 2}px) rotate(-3deg)}50%{transform:translate(${amp}px,${-amp / 2}px) rotate(3deg)}75%{transform:translate(${-amp / 2}px,${-amp / 2}px) rotate(-2deg)}`);

// ================= MORT DE RIRE =================
for (const hand of [false, true]) { // le visage qui se roule de rire, larmes qui giclent
  const tears = [[50, 96, -1], [190, 96, 1], [44, 128, -1], [196, 128, 1]];
  const layers = [g('fc', face(120, 110, 62, { eyes: 'rire', mouth: 'rire', hand, seed: 4 })), ...tears.map(([x, y], i) => g('t' + i, ink([[BLUE, drop(x, y, 8)]], { white: 6, sw: 2 }))), cap(hand ? 'mort de rire' : 'MDR', { font: hand ? 'cbrush' : 'bangers', size: hand ? 32 : 36, cy: 206, up: !hand })];
  const css = K('fc', '0%,100%{transform:rotate(-12deg)}50%{transform:rotate(12deg)}') + A('fc', '$fc .7s ease-in-out infinite', [120, 110]) + tears.map(([x, y, s], i) => K('t' + i, `0%{transform:translate(${-8 * s}px,4px) scale(.3);opacity:0}25%{opacity:1;transform:translate(0px,0px) scale(1)}100%{transform:translate(${8 * s}px,18px) scale(.8);opacity:0}`) + A('t' + i, `$t${i} .9s ease-out ${f1((i % 2) * 0.45 + (i > 1 ? 0.2 : 0))}s infinite both`, [x, y])).join('');
  add(hand ? 'visage-mdr-main' : 'visage-mdr', 'mort-de-rire', 'rire', hand ? 'main' : 'net', 'Rolling with laughter|Revolcándose de risa|Rolando de rir|Kugeln vor Lachen|Rotolarsi dalle risate|يتدحرج من الضحك', ['mdr|lol|jajaja|kkkk|lol|ahah|هههه', 'mort de rire|dying of laughter|muerto de risa|morrendo de rir|totlachen|morto dal ridere|ميت من الضحك', 'je pleure de rire|crying laughing|lloro de risa|chorando de rir|ich heul vor lachen|piango dal ridere|أبكي من الضحك'], layers, css);
}
{ // HAHAHA en vague : chaque lettre rebondit
  const L = 'HAHAHA'.split(''); const cols = [RED, '#f97316', SUN, '#22c55e', BLUE, '#a855f7'];
  const layers = L.map((c, i) => g('l' + i, paint(T(c, 'bangers', 64, { x: 38 + i * 33, cy: 120 }).d, { fill: cols[i], ink: INK, inkW: 6, white: 9, sh: [2, 3] })));
  const css = K('hb', '0%,100%{transform:translateY(8px)}50%{transform:translateY(-14px)}') + L.map((_, i) => A('l' + i, `$hb .8s ease-in-out ${f1(-i * 0.12)}s infinite`, null)).join('');
  add('hahaha-vague', 'mort-de-rire', 'rire', 'net', 'HAHAHA wave|Ola de JAJAJA|Onda de HAHAHA|HAHAHA-Welle|Onda di AHAHAH|موجة ههههه', ['hahaha|hahaha|jajaja|hahaha|hahaha|ahahah|هههههه', 'fou rire|giggle fit|ataque de risa|crise de riso|lachanfall|ridarella|نوبة ضحك'], layers, css);
}
for (const [sp, k] of [['chat', 0], ['grenouille', 1], ['ours', 2]]) { // des animaux qui pleurent de rire
  const tears = [[56, 100], [184, 100]];
  const layers = [g('an', at(head(sp, 'joie'), 120, 112, 0.82).length ? ink(at(head(sp, 'joie'), 120, 108, 0.82)) : ''), ...tears.map(([x, y], i) => g('t' + i, ink([[BLUE, drop(x, y, 8)]], { white: 6, sw: 2 }))), cap(['PTDR', 'JPP', 'MDR'][k], { font: 'bangers', size: 38, cy: 210, up: true, fill: [SUN, '#a3e635', '#fdba74'][k] })];
  const css = SH('an', 3) + A('an', '$an .45s linear infinite', [120, 112]) + tears.map(([x], i) => K('t' + i, `0%{transform:translate(0px,0px) scale(.3);opacity:0}25%{opacity:1;transform:scale(1)}100%{transform:translate(${i ? 12 : -12}px,22px);opacity:0}`) + A('t' + i, `$t${i} .8s ease-out ${f1(i * 0.4)}s infinite both`, [x, 100])).join('');
  const n = { chat: ['Cat', 'Gato', 'Gato', 'Katze', 'Gatto', 'قط'], grenouille: ['Frog', 'Rana', 'Sapo', 'Frosch', 'Rana', 'ضفدع'], ours: ['Bear', 'Oso', 'Urso', 'Bär', 'Orso', 'دب'] }[sp];
  add(`${sp}-mort-de-rire`, 'mort-de-rire', 'rire', 'net', `${n[0]} dying of laughter|${n[1]} muerto de risa|${n[2]} morrendo de rir|${n[3]} lacht sich tot|${n[4]} morto dal ridere|${n[5]} يموت من الضحك`, ['ptdr|rofl|me meo de risa|rachei de rir|rofl|schiatto|أموت ضحكا', 'animal|animal|animal|animal|tier|animale|حيوان'], layers, css);
}
{ // le bonhomme de neige qui fond de rire
  const layers = [g('sm', ink(snowman(120, 196, 1.2, 'rire'))), cap('mort de rire', { font: 'cbrush', size: 30, cy: 214 })];
  const css = K('sm', '0%,100%{transform:rotate(-6deg)}50%{transform:rotate(6deg)}') + A('sm', '$sm .5s ease-in-out infinite', [120, 196]);
  add('bonhomme-mort-de-rire', 'bonhomme', 'rire', 'net', 'Snowman cracking up|Muñeco de nieve muerto de risa|Boneco de neve morrendo de rir|Schneemann lacht sich schlapp|Pupazzo di neve che ride|رجل الثلج يضحك', ['bonhomme de neige|snowman|muñeco de nieve|boneco de neve|schneemann|pupazzo di neve|رجل الثلج', 'mort de rire|dying of laughter|muerto de risa|morrendo de rir|totlachen|morto dal ridere|ميت من الضحك'], layers.map((l, i) => (i === 0 ? ['sm', ink(snowman(120, 186, 1.15, 'rire'))] : l)), css);
}

// ================= SE MOQUER =================
for (const hand of [false, true]) { // la langue tirée, clin d'œil
  const layers = [g('fc', face(120, 112, 64, { eyes: 'clin', mouth: 'langue', blush: PINK, hand, seed: 7 })), cap(hand ? 'nananère' : 'NANANÈRE', { font: hand ? 'cbrush' : 'bangers', size: 32, cy: 210, up: !hand, fill: '#fbcfe8' })];
  const css = K('fc', '0%,100%{transform:translateX(-6px) rotate(-6deg)}50%{transform:translateX(6px) rotate(6deg)}') + A('fc', '$fc .5s ease-in-out infinite', [120, 112]);
  add(hand ? 'langue-tiree-main' : 'langue-tiree', 'moquerie', 'defi', hand ? 'main' : 'net', 'Sticking out tongue|Sacando la lengua|Mostrando a língua|Zunge rausstrecken|Linguaccia|إخراج اللسان', ['nananère|nyah nyah|chincha rabiña|bem feito|ätsch|marameo|نيا نيا', 'langue|tongue|lengua|língua|zunge|linguaccia|لسان', 'moquer|tease|burlarse|zoar|necken|prendere in giro|سخرية'], layers, css);
}
{ // le plus petit violon du monde
  const vio = ink([['#b45309', ell(120, 132, 22, 28)], ['#b45309', ell(120, 98, 16, 18)], ['#78350f', rect(116, 52, 8, 52, 3)], [INK, ell(112, 124, 2.5, 7)], [INK, ell(128, 124, 2.5, 7)], ['#78350f', rect(110, 150, 20, 8, 3)]]);
  const bow = ink([['#fef3c7', line([62, 96], [176, 150]), { w: 4 }], ['#78350f', rect(54, 88, 14, 12, 3)]], { white: 6 });
  const notes = [[60, 60], [180, 64], [196, 112]].map(([x, y], i) => g('n' + i, ink([[INK, ell(x, y, 7, 5.5, -20)], [INK, line([x + 6, y - 2], [x + 6, y - 24]), { w: 3 }]], { white: 6 })));
  const layers = [...notes, vio, g('bw', bow), cap('le plus petit violon du monde', { font: 'cbrush', size: 26, cy: 208 })];
  const css = K('bw', '0%,100%{transform:translate(-8px,-4px)}50%{transform:translate(8px,4px)}') + A('bw', '$bw .6s ease-in-out infinite', null) + K('nt', '0%{transform:translateY(8px);opacity:0}30%{opacity:1}100%{transform:translateY(-12px);opacity:0}') + notes.map((_, i) => A('n' + i, `$nt 1.8s ease-out ${f1(i * 0.6 - 1.8)}s infinite`, null)).join('');
  add('petit-violon', 'moquerie', 'defi', 'net', 'The world\'s smallest violin|El violín más pequeño del mundo|O menor violino do mundo|Die kleinste Geige der Welt|Il violino più piccolo del mondo|أصغر كمان في العالم', ['petit violon|tiny violin|violín diminuto|violino pequeno|kleinste geige|violino piccolo|كمان صغير', 'pleure pas|don\'t cry|no llores|não chora|wein nicht|non piangere|لا تبك', 'ouin ouin|boo hoo|buaaa|buá buá|heul doch|uè uè|واااع'], layers, css);
}
{ // pop-corn : je regarde le drame
  const bucket = ink([[W, poly([76, 112], [164, 112], [154, 196], [86, 196], 4)], [RED, poly([88, 112], [100, 112], [98, 196], [90, 196], 1)], [RED, poly([114, 112], [126, 112], [125, 196], [115, 196], 1)], [RED, poly([140, 112], [152, 112], [150, 196], [140, 196], 1)]]);
  const fill = ink([[W, ell(92, 106, 16, 13)], [W, ell(118, 98, 18, 15)], [W, ell(146, 106, 16, 13)], ['#fde68a', ell(104, 92, 9, 8)], ['#fde68a', ell(134, 92, 9, 8)]]);
  const pops = [[96, 76], [140, 70], [118, 58]].map(([x, y], i) => g('p' + i, ink([[W, ell(x, y, 8, 7)], ['#fde68a', ell(x + 2, y - 2, 4, 3)]], { white: 6 })));
  const layers = [...pops, fill, bucket, cap('j’attends la suite', { font: 'cbrush', size: 28, cy: 222, maxW: 170 })];
  const css = K('pp', '0%{transform:translateY(30px) scale(.4);opacity:0}25%{opacity:1;transform:translateY(-6px) scale(1)}55%{transform:translateY(0px)}80%{opacity:1}100%{opacity:0;transform:translateY(10px)}') + pops.map(([x, y], i) => A('p' + i, `$pp 1.4s ease-out ${f1(i * 0.46)}s infinite both`, [x, y])).join('');
  add('popcorn', 'moquerie', 'coquin', 'net', 'Grabbing popcorn|Con palomitas|Pegando pipoca|Popcorn holen|Pop-corn in mano|أحضر الفشار', ['popcorn|popcorn|palomitas|pipoca|popcorn|pop-corn|فشار', 'drama|drama|drama|treta|drama|dramma|دراما', 'j\'attends la suite|waiting for more|esperando más|esperando o resto|warte auf mehr|aspetto il seguito|أنتظر البقية'], layers, css);
}
{ // le nez rouge qui fait POUET
  const nose = ink([[RED, ell(120, 104, 52)], ['#fecaca', ell(102, 86, 14, 10, -30)]]);
  const word = g('pw', paint(T('POUET', 'bangers', 48, { cy: 196 }).d, { fill: SUN, ink: INK, inkW: 6, white: 9, sh: [3, 3] }));
  const layers = [g('ns', nose), word];
  const css = K('ns', '0%,60%,100%{transform:scale(1,1)}68%{transform:scale(1.18,.78)}76%{transform:scale(.92,1.1)}84%{transform:scale(1.04,.97)}') + A('ns', '$ns 1.6s ease-out infinite', [120, 150]) + K('pw', '0%,62%{transform:scale(.4);opacity:0}70%{transform:scale(1.1);opacity:1}80%,95%{transform:scale(1);opacity:1}100%{opacity:0}') + A('pw', '$pw 1.6s ease-out infinite', [120, 196]);
  add('nez-de-clown', 'moquerie', 'defi', 'net', 'Clown nose|Nariz de payaso|Nariz de palhaço|Clownsnase|Naso da clown|أنف المهرج', ['clown|clown|payaso|palhaço|clown|pagliaccio|مهرج', 'pouet|honk|pu pu|fom fom|tröt|pe pe|بوق'], layers, css);
}
{ // boule de neige : le bonhomme te la lance
  const ball = ink([[W, ell(0, 0, 12)]], { white: 6 }).replace(/M(-?\d)/, 'M$1');
  const sm = ink(snowman(70, 214, 0.95, 'moque'));
  const pts = [[100, 118], [140, 84], [176, 86], [204, 112]];
  const layers = [g('sm', sm), g('bl', ink([[W, ell(100, 118, 12)]], { white: 6 })), g('sp', ink([[W, star(204, 112, 22, 10, 7)]], { white: 6 })), cap('prends ça', { font: 'marker', size: 30, cy: 40, maxW: 140 })];
  const css = along('bl', pts, { from: 10, to: 45 }).replace('{', '{0%{transform:translate(0px,0px);opacity:1}') + `.$bl{animation:$bl 2s ease-in infinite}` + K('sp', '0%,44%{transform:scale(.2);opacity:0}50%{transform:scale(1.1);opacity:1}70%{transform:scale(1);opacity:1}85%,100%{opacity:0}') + A('sp', '$sp 2s ease-out infinite', [204, 112]) + K('sm', '0%,8%{transform:rotate(0deg)}14%{transform:rotate(-6deg)}22%,100%{transform:rotate(0deg)}') + A('sm', '$sm 2s ease-out infinite', [70, 214]);
  add('boule-de-neige', 'bonhomme', 'defi', 'net', 'Take that snowball|Toma bola de nieve|Toma bola de neve|Schneeball für dich|Beccati la palla di neve|خذ كرة الثلج', ['boule de neige|snowball|bola de nieve|bola de neve|schneeball|palla di neve|كرة ثلج', 'prends ça|take that|toma|toma|nimm das|beccati questa|خذ هذه', 'bonhomme de neige|snowman|muñeco de nieve|boneco de neve|schneemann|pupazzo di neve|رجل الثلج'], layers, css);
}

// ================= DÉRANGER =================
{ // toc toc à la porte
  const door = ink([['#b45309', rect(56, 40, 92, 168, 6)], ['#92400e', rect(68, 56, 68, 56, 4)], ['#92400e', rect(68, 124, 68, 68, 4)], [SUN, ell(134, 128, 5)]]);
  const fist = ink([['#fcd34d', rect(150, 92, 40, 36, 14)], ['#fcd34d', rect(146, 100, 14, 22, 6)]]);
  const tt = [[184, 60, 'TOC'], [196, 166, 'TOC']].map(([x, y, w], i) => g('w' + i, paint(T(w, 'bangers', 30, { x, cy: y, maxW: 70 }).d, { fill: '#fde68a', ink: INK, inkW: 5, white: 8 })));
  const layers = [door, ...tt, g('fs', fist)];
  const css = K('fs', '0%,100%{transform:translateX(0px)}10%{transform:translateX(-8px)}20%{transform:translateX(0px)}35%{transform:translateX(-8px)}45%{transform:translateX(0px)}') + A('fs', '$fs 1.4s ease-out infinite', null) + K('ww', '0%,8%{transform:scale(.4);opacity:0}14%{transform:scale(1.1);opacity:1}30%{opacity:1;transform:scale(1)}50%,100%{opacity:0}') + tt.map(([x, y], i) => A('w' + i, `$ww 1.4s ease-out ${f1(i * 0.35)}s infinite`, [x, y])).join('');
  add('toc-toc-porte', 'deranger', 'agacement', 'net', 'Knocking at the door|Llamando a la puerta|Batendo na porta|Klopfen an der Tür|Bussare alla porta|طرق الباب', ['toc toc|knock knock|toc toc|toc toc|klopf klopf|toc toc|طق طق', 't\'es là|you there|estás ahí|tá aí|bist du da|ci sei|هل أنت هنا'], layers, css);
}
{ // la pile de messages et le badge 99+
  const bub = (y, w, i) => g('b' + i, ink([[['#bfdbfe', '#c7d2fe', '#a7f3d0', '#fde68a'][i], rect(120 - w / 2 - 10, y - 14, w + 20, 28, 14)]], { white: 7 }) + paint(T(['coucou', 'tu fais quoi', 'allô ?', 'réponds !!'][i], 'gochi', 18, { cy: y, maxW: w }).d, { fill: INK, inkW: 0, white: 0 }));
  const layers = [bub(176, 66, 0), bub(138, 96, 1), bub(100, 56, 2), bub(62, 84, 3), g('bd', ink([[RED, ell(186, 40, 22, 17)]], { white: 7 }) + paint(T('99+', 'bangers', 22, { x: 186, cy: 40 }).d, { fill: W, inkW: 0, white: 0 }))];
  const css = K('bb', '0%{transform:scale(.3);opacity:0}8%{transform:scale(1.08);opacity:1}12%,88%{transform:scale(1);opacity:1}100%{opacity:0}') + [0, 1, 2, 3].map((i) => A('b' + i, `$bb 3.2s ease-out ${f1(i * 0.35)}s infinite both`, [120, [176, 138, 100, 62][i]])).join('') + K('bd', '0%,45%{transform:scale(0)}52%{transform:scale(1.2)}58%,90%{transform:scale(1)}100%{transform:scale(0)}') + A('bd', '$bd 3.2s ease-out infinite', [186, 40]);
  add('pile-de-messages', 'deranger', 'agacement', 'net', 'Message spam|Mensajes en cadena|Enxurrada de mensagens|Nachrichtenflut|Raffica di messaggi|سيل رسائل', ['spam|spam|spam|spam|spam|spam|سبام', 'réponds|answer|contesta|responde|antworte|rispondi|رد', 'notifications|notifications|notificaciones|notificações|benachrichtigungen|notifiche|إشعارات'], layers, css);
}
{ // le moustique qui zigzague
  const bug = ink([['#cbd5e1', ell(104, 104, 16, 9, -30), { op: 0.85 }], ['#cbd5e1', ell(132, 104, 16, 9, 30), { op: 0.85 }], ['#64748b', ell(120, 122, 22, 12)], ['#475569', ell(146, 116, 10)], [W, ell(149, 113, 4)], [INK, ell(150, 113, 2)], [INK, line([154, 120], [174, 132]), { w: 2.4 }], [INK, line([108, 132], [98, 150]), { w: 2.4 }], [INK, line([124, 134], [122, 154]), { w: 2.4 }]], { white: 6 });
  const path = [[0, 0], [30, -24], [50, 14], [14, 30], [-36, 22], [-50, -24], [-16, -40], [0, 0]];
  const layers = [g('bz', bug), cap('bzzz', { font: 'cbrush', size: 40, cy: 204 })];
  const css = K('bz', path.map((p, i) => `${f1((i / (path.length - 1)) * 100)}%{transform:translate(${p[0]}px,${p[1] * 0.8}px)}`).join('')) + A('bz', '$bz 2.4s ease-in-out infinite', null);
  add('moustique', 'deranger', 'agacement', 'net', 'Pesky mosquito|Mosquito pesado|Mosquito chato|Lästige Mücke|Zanzara fastidiosa|بعوضة مزعجة', ['moustique|mosquito|mosquito|mosquito|mücke|zanzara|بعوضة', 'bzzz|bzzz|bzzz|bzzz|summ|bzzz|بززز', 'saoulant|annoying|pesado|chato|nervig|fastidioso|مزعج'], layers, css);
}
{ // le réveil qui sonne
  const clock = ink([[RED, ell(120, 112, 54)], [W, ell(120, 112, 42)], [INK, line([120, 112], [120, 82]), { w: 5 }], [INK, line([120, 112], [142, 120]), { w: 5 }], [RED, ell(78, 62, 16)], [RED, ell(162, 62, 16)], [INK, line([86, 160], [76, 176]), { w: 6 }], [INK, line([154, 160], [164, 176]), { w: 6 }]]);
  const layers = [g('ck', clock), cap('DEBOUT !', { font: 'bangers', size: 40, cy: 208, up: true, fill: SUN })];
  const css = SH('ck', 4) + A('ck', '$ck .2s linear infinite', [120, 112]);
  add('reveil', 'deranger', 'agacement', 'net', 'Ringing alarm|Despertador sonando|Despertador tocando|Klingelnder Wecker|Sveglia che suona|منبه يرن', ['debout|get up|arriba|levanta|aufstehen|in piedi|انهض', 'réveil|alarm|despertador|despertador|wecker|sveglia|منبه'], layers, css);
}

// ================= DÉNONCER =================
{ // viseur laser : le point rouge trouve sa cible
  const cross = ink([[INK, ell(120, 104, 62), { w: 5, fill: false }]], { white: 7 });
  const ring = `<circle cx="120" cy="104" r="62" fill="none" stroke="#fff" stroke-width="12"/><circle cx="120" cy="104" r="62" fill="none" stroke="${INK}" stroke-width="5"/><circle cx="120" cy="104" r="36" fill="none" stroke="${INK}" stroke-width="3"/>` + [[120, 30, 120, 60], [120, 148, 120, 178], [46, 104, 76, 104], [164, 104, 194, 104]].map(([a, b, c, d]) => `<path d="M${a} ${b}L${c} ${d}" stroke="#fff" stroke-width="10" stroke-linecap="round"/><path d="M${a} ${b}L${c} ${d}" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`).join('');
  const dot = `<circle cx="120" cy="104" r="16" fill="#ff3b3b" opacity=".3"/><circle cx="120" cy="104" r="8" fill="#ff3b3b" stroke="#fff" stroke-width="3"/>`;
  const layers = [ring, g('dt', dot), cap('c’est lui !', { font: 'marker', size: 32, cy: 210 })];
  const css = K('dt', '0%{transform:translate(-40px,30px)}25%{transform:translate(30px,-26px)}45%{transform:translate(-14px,10px)}60%,90%{transform:translate(0px,0px)}100%{transform:translate(-40px,30px)}') + A('dt', '$dt 2.6s ease-in-out infinite', null);
  void cross;
  add('viseur-laser', 'denoncer', 'surprise', 'net', 'Laser sight|Mira láser|Mira laser|Laservisier|Mirino laser|منظار ليزر', ['c\'est lui|it\'s him|fue él|foi ele|er war\'s|è stato lui|إنه هو', 'cible|target|objetivo|alvo|ziel|bersaglio|هدف', 'laser|laser|láser|laser|laser|laser|ليزر'], layers, css);
}
{ // le projecteur balaie, trouve le coupable
  const beam = `<path d="M120 30L60 176H180Z" fill="#fef9c3" opacity=".75"/><path d="M120 30L60 176H180Z" fill="none" stroke="#fde047" stroke-width="3"/>`;
  const lamp = ink([['#475569', rect(104, 22, 32, 20, 5)]], { white: 7 });
  const who = ink([[INK, ell(120, 140, 16)], [INK, dome(120, 190, 30, 26)]], { white: 7 }) + ink([[W, ell(114, 138, 3)], [W, ell(126, 138, 3)]], { white: 0, sw: 0 });
  const layers = [g('bm', beam), lamp, who, cap('coupable', { font: 'bebas', size: 38, cy: 214, up: true, fill: '#fde68a' })];
  const css = K('bm', '0%,100%{transform:rotate(-18deg)}35%{transform:rotate(16deg)}55%,85%{transform:rotate(0deg)}') + A('bm', '$bm 3s ease-in-out infinite', [120, 30]);
  add('projecteur', 'denoncer', 'defi', 'net', 'In the spotlight|Bajo el foco|Sob os holofotes|Im Scheinwerferlicht|Sotto i riflettori|تحت الضوء', ['coupable|guilty|culpable|culpado|schuldig|colpevole|مذنب', 'démasqué|exposed|descubierto|desmascarado|entlarvt|smascherato|مفضوح'], layers, css);
}
{ // le nez qui s'allonge : menteur
  const fc = face(96, 108, 56, { eyes: 'clin', mouth: 'moue', skin: '#fde68a' });
  const nose = ink([['#fbbf24', rect(132, 106, 64, 14, 7)]], { white: 7 });
  const layers = [g('ns', nose), fc, cap('menteur !', { font: 'marker', size: 32, cy: 210 })];
  const css = K('ns', '0%,15%{transform:scaleX(.25)}60%,90%{transform:scaleX(1)}100%{transform:scaleX(.25)}') + A('ns', '$ns 2.4s ease-in-out infinite', [132, 113]);
  add('nez-qui-pousse', 'denoncer', 'agacement', 'net', 'Growing nose|Nariz que crece|Nariz crescendo|Wachsende Nase|Naso che cresce|أنف يطول', ['menteur|liar|mentiroso|mentiroso|lügner|bugiardo|كذاب', 'mytho|fibber|trolero|mentiroso|flunkerer|contaballe|كذّاب'], layers, css);
}
{ // le gyrophare : alerte
  const base = ink([['#475569', rect(78, 140, 84, 22, 6)]]);
  const bulb = ink([[RED, dome(120, 140, 36, 48)], ['#fecaca', ell(108, 116, 7, 12, -20)]]);
  const rays = [[-1, 0], [1, 0]].map(([s], i) => g('r' + i, `<path d="M${120 + s * 44} 104L${120 + s * 92} 76L${120 + s * 92} 132Z" fill="#fecaca" opacity=".9" stroke="#ef4444" stroke-width="3" stroke-linejoin="round"/>`));
  const layers = [...rays, bulb, base, cap('ALERTE', { font: 'bangers', size: 40, cy: 204, up: true, fill: '#fecaca' })];
  const css = K('ry', '0%,49%{opacity:1}50%,100%{opacity:0}') + rays.map((_, i) => A('r' + i, `$ry .7s steps(1) ${f1(i * 0.35)}s infinite`, null)).join('');
  add('gyrophare', 'denoncer', 'surprise', 'net', 'Siren light|Sirena|Sirene|Blaulicht|Lampeggiante|ضوء الإنذار', ['alerte|alert|alerta|alerta|alarm|allerta|إنذار', 'grillé|busted|pillado|pego|erwischt|beccato|انكشفت'], layers, css);
}
{ // la loupe qui inspecte
  const lens = ink([['#e0f2fe', ell(0 + 104, 100, 40)], ['#475569', line([132, 128], [172, 168]), { w: 14 }]]);
  const eye = ink([[W, ell(104, 100, 18, 12)], [INK, ell(104, 100, 7)]], { white: 0 });
  const layers = [g('lp', lens + eye), cap('je te vois', { font: 'cbrush', size: 32, cy: 212 })];
  const css = K('lp', '0%,100%{transform:translate(-10px,0px)}25%{transform:translate(14px,-8px)}50%{transform:translate(24px,6px)}75%{transform:translate(0px,10px)}') + A('lp', '$lp 3s ease-in-out infinite', null);
  add('loupe', 'denoncer', 'surprise', 'net', 'Magnifying glass|Lupa|Lupa|Lupe|Lente d\'ingrandimento|عدسة مكبرة', ['je te vois|i see you|te veo|tô te vendo|ich seh dich|ti vedo|أراك', 'enquête|investigation|investigación|investigação|ermittlung|indagine|تحقيق'], layers, css);
}

// ================= REJETER =================
{ // la main qui dit stop
  const hand = ink([['#fcd34d', rect(84, 82, 72, 82, 26)], ['#fcd34d', rect(84, 40, 16, 60, 8)], ['#fcd34d', rect(102, 30, 16, 66, 8)], ['#fcd34d', rect(120, 34, 16, 62, 8)], ['#fcd34d', rect(138, 46, 16, 56, 8)], ['#fcd34d', rect(56, 104, 40, 18, 9, -30)]]);
  const layers = [g('hd', hand), cap('STOP', { font: 'bangers', size: 48, cy: 202, up: true, fill: '#fecaca' })];
  const css = K('hd', '0%,100%{transform:translateY(0px) scale(1)}20%{transform:translateY(-4px) scale(1.06)}40%{transform:translateY(0px) scale(1)}') + A('hd', '$hd 1s ease-out infinite', [120, 120]);
  add('main-stop', 'rejeter', 'refus', 'net', 'Talk to the hand|Habla con la mano|Fala com a mão|Sprich mit der Hand|Parla con la mano|كلم يدي', ['stop|stop|alto|pare|stopp|stop|قف', 'non|no|no|não|nein|no|لا', 'arrête|stop it|para|para|hör auf|smettila|توقف'], layers, css);
}
{ // la boule de papier à la poubelle
  const bin = ink([['#64748b', poly([140, 124], [204, 124], [196, 204], [148, 204], 4)], ['#475569', rect(134, 114, 76, 12, 5)]]);
  const pts = [[44, 160], [80, 70], [128, 56], [172, 110]];
  const ball = g('bl', ink([[W, ell(44, 160, 13)], ['#cbd5e1', line([36, 154], [50, 164]), { w: 2 }]], { white: 6 }));
  const layers = [ball, bin, cap('à la poubelle', { font: 'marker', size: 26, cy: 40, maxW: 170 })];
  const css = along('bl', pts, { from: 0, to: 55 }) + `.$bl{animation:$bl 2.2s ease-in infinite}` + K('bv', '0%,54%{opacity:1}56%,100%{opacity:0}') + `.$bl>*{animation:$bv 2.2s linear infinite}`;
  add('poubelle', 'rejeter', 'refus', 'net', 'Into the trash|A la basura|Pro lixo|Ab in den Müll|Nel cestino|إلى القمامة', ['poubelle|trash|basura|lixo|müll|spazzatura|قمامة', 'oublie|forget it|olvídalo|esquece|vergiss es|scordatelo|انسَ الأمر', 'refusé|rejected|rechazado|recusado|abgelehnt|rifiutato|مرفوض'], layers, css);
}
{ // sens interdit : bloqué
  const sign = ink([[RED, ell(120, 104, 66)], [W, rect(72, 92, 96, 24, 6)]]);
  const layers = [g('sg', sign), cap('BLOQUÉ', { font: 'bebas', size: 44, cy: 206, up: true, fill: '#fecaca' })];
  const css = K('sg', '0%,100%{transform:rotate(-8deg)}50%{transform:rotate(8deg)}') + A('sg', '$sg 1s ease-in-out infinite', [120, 104]);
  add('sens-interdit', 'rejeter', 'refus', 'net', 'No entry|Prohibido el paso|Entrada proibida|Kein Zutritt|Divieto di accesso|ممنوع الدخول', ['bloqué|blocked|bloqueado|bloqueado|blockiert|bloccato|محظور', 'interdit|forbidden|prohibido|proibido|verboten|vietato|ممنوع'], layers, css);
}
{ // la porte qui claque au nez
  const frame = ink([['#e2e8f0', rect(60, 34, 120, 172, 6)]]);
  const door = ink([['#7c3aed', rect(64, 38, 112, 164, 4)], [SUN, ell(160, 124, 6)]], { white: 0 });
  const bang = g('bg', paint(T('BAM', 'bangers', 40, { x: 196, cy: 54, maxW: 74 }).d, { fill: SUN, ink: INK, inkW: 5, white: 8 }));
  const layers = [frame, g('dr', door), bang, cap('dehors', { font: 'marker', size: 30, cy: 222, maxW: 130 })];
  const css = K('dr', '0%,10%{transform:scaleX(.08)}30%{transform:scaleX(1.03)}36%,90%{transform:scaleX(1)}100%{transform:scaleX(.08)}') + A('dr', '$dr 2.2s ease-in infinite', [64, 120]) + K('bg', '0%,28%{transform:scale(.3);opacity:0}34%{transform:scale(1.1);opacity:1}50%,80%{transform:scale(1);opacity:1}100%{opacity:0}') + A('bg', '$bg 2.2s ease-out infinite', [196, 54]);
  add('porte-claquee', 'rejeter', 'rage', 'net', 'Door slammed|Portazo|Porta na cara|Tür zugeknallt|Porta sbattuta|إغلاق الباب بقوة', ['dehors|get out|fuera|fora|raus|fuori|اخرج', 'claquer la porte|slam the door|dar un portazo|bater a porta|tür zuknallen|sbattere la porta|صفق الباب'], layers, css);
}

// ================= DÉLAISSER =================
{ // le fantôme qui s'en va
  const gh = ink([[W, { p: [[86, 150], [82, 100], [98, 64], [120, 54], [142, 64], [158, 100], [154, 150], [142, 140], [131, 152], [120, 140], [109, 152], [98, 140]], c: true, r: 1e9 }], [INK, ell(107, 96, 5.5, 8)], [INK, ell(133, 96, 5.5, 8)], [INK, ell(120, 118, 4, 5)]]);
  const layers = [g('gh', gh), cap('pouf, disparu', { font: 'cbrush', size: 30, cy: 206 })];
  const css = K('gh', '0%{transform:translate(0px,0px);opacity:1}50%{transform:translate(18px,-16px);opacity:.5}80%{transform:translate(26px,-22px);opacity:0}100%{transform:translate(0px,0px);opacity:0}') + A('gh', '$gh 3s ease-in infinite', null);
  add('fantome-parti', 'delaisser', 'coeur-brise', 'net', 'Ghosting away|Fantasma que se va|Fantasma sumindo|Geist verschwindet|Fantasma che sparisce|شبح يختفي', ['ghosté|ghosted|ghosteado|ghostado|geghostet|ghostato|تجاهلني', 'disparu|vanished|desaparecido|sumiu|verschwunden|sparito|اختفى'], layers, css);
}
{ // le virevoltant dans le désert
  const ground = ink([['#fcd34d', rect(20, 172, 200, 10, 5)]], { white: 6 });
  const weed = `<g>${[0, 1, 2, 3].map((k) => `<circle cx="120" cy="150" r="${22 - k * 4}" fill="none" stroke="#fff" stroke-width="7"/>`).join('')}${[0, 1, 2, 3].map((k) => `<circle cx="120" cy="150" r="${22 - k * 4}" fill="none" stroke="#a16207" stroke-width="3" stroke-dasharray="${8 + k * 3} 6"/>`).join('')}</g>`;
  const layers = [ground, g('tw', weed), cap('personne ?', { font: 'cbrush', size: 34, cy: 60 })];
  const css = K('tw', '0%{transform:translate(-80px,0px) rotate(0deg)}25%{transform:translate(-40px,-12px) rotate(180deg)}50%{transform:translate(0px,0px) rotate(360deg)}75%{transform:translate(40px,-12px) rotate(540deg)}100%{transform:translate(80px,0px) rotate(720deg)}') + A('tw', '$tw 3.2s linear infinite', [120, 150]);
  add('virevoltant', 'delaisser', 'morose', 'net', 'Tumbleweed|Planta rodadora|Bola de feno|Steppenläufer|Cespuglio rotolante|نبات متدحرج', ['personne|nobody|nadie|ninguém|niemand|nessuno|لا أحد', 'silence|silence|silencio|silêncio|stille|silenzio|صمت', 'vide|empty|vacío|vazio|leer|vuoto|فارغ'], layers, css);
}
{ // le grillon qui chante dans le silence
  const cr = ink([['#65a30d', ell(116, 132, 40, 16)], ['#84cc16', ell(150, 124, 14)], [INK, ell(155, 120, 3)], ['#4d7c0f', line([96, 140], [76, 166]), { w: 4 }], ['#4d7c0f', line([120, 144], [112, 168]), { w: 4 }], ['#4d7c0f', line([156, 112], [182, 78]), { w: 2.4 }], ['#4d7c0f', line([150, 112], [160, 74]), { w: 2.4 }]]);
  const notes = [[70, 84], [96, 62]].map(([x, y], i) => g('n' + i, ink([[INK, ell(x, y, 6, 5, -20)], [INK, line([x + 5, y - 2], [x + 5, y - 20]), { w: 3 }]], { white: 6 })));
  const layers = [...notes, g('cr', cr), cap('cri-cri…', { font: 'cbrush', size: 34, cy: 206 })];
  const css = K('cr', '0%,100%{transform:translateY(0px)}50%{transform:translateY(-3px)}') + A('cr', '$cr .4s ease-in-out infinite', null) + K('nt', '0%{transform:translateY(6px);opacity:0}30%{opacity:1}100%{transform:translateY(-10px);opacity:0}') + notes.map((_, i) => A('n' + i, `$nt 1.6s ease-out ${f1(i * 0.8 - 1.6)}s infinite`, null)).join('');
  add('grillon', 'delaisser', 'morose', 'net', 'Crickets|Grillos|Grilos|Grillen|Grilli|صراصير الليل', ['cri-cri|crickets|grillos|grilos|grillen|grilli|صراصير', 'silence|silence|silencio|silêncio|stille|silenzio|صمت'], layers, css);
}
{ // l'horloge et la toile d'araignée : toujours en attente
  const clock = ink([[W, ell(110, 110, 56)], [INK, line([110, 110], [110, 74]), { w: 4 }], [INK, line([110, 110], [136, 118]), { w: 4 }]]);
  const web = `<path d="M166 40L222 40M166 40L222 96M166 40L166 96M178 40Q190 52 178 64M200 40Q206 64 190 72M166 62Q180 66 184 54" fill="none" stroke="#fff" stroke-width="6"/><path d="M166 40L222 40M166 40L222 96M166 40L166 96M178 40Q190 52 178 64M200 40Q206 64 190 72M166 62Q180 66 184 54" fill="none" stroke="#94a3b8" stroke-width="2"/>`;
  const spider = g('sp', `<path d="M196 40V112" stroke="#94a3b8" stroke-width="1.6"/>` + ink([[INK, ell(196, 116, 9)], [INK, line([186, 112], [176, 106]), { w: 2 }], [INK, line([206, 112], [216, 106]), { w: 2 }], [INK, line([186, 120], [176, 126]), { w: 2 }], [INK, line([206, 120], [216, 126]), { w: 2 }]], { white: 5 }));
  const layers = [web, g('ck', clock), spider, cap('toujours en attente', { font: 'cbrush', size: 28, cy: 204 })];
  const css = K('sp', '0%,100%{transform:translateY(-22px)}50%{transform:translateY(0px)}') + A('sp', '$sp 2.6s ease-in-out infinite', null);
  add('toile-attente', 'delaisser', 'boude', 'net', 'Still waiting|Sigo esperando|Ainda esperando|Warte immer noch|Ancora in attesa|ما زلت أنتظر', ['en attente|waiting|esperando|esperando|wartend|in attesa|في الانتظار', 'tu réponds pas|you\'re not answering|no contestas|não responde|du antwortest nicht|non rispondi|لا ترد'], layers, css);
}

// ================= FORTE CHALEUR =================
for (const hand of [false, true]) { // le visage qui a trop chaud 🥵
  const sweat = [[56, 70], [186, 64], [184, 140]].map(([x, y], i) => g('s' + i, ink([['#7dd3fc', drop(x, y, 8)]], { white: 6, sw: 2 })));
  const waves = [0, 1, 2].map((k) => g('w' + k, raw2(`M${82 + k * 38} 38c-6 -6 6 -10 0 -16s6 -10 0 -16`, '#fb923c', 3.2)));
  const layers = [...waves, g('fc', face(120, 118, 60, { eyes: 'plisse', mouth: 'chaud', skin: '#f87171', blush: '#b91c1c', hand, seed: 11 })), ...sweat, cap(hand ? 'je cuis' : 'TROP CHAUD', { font: hand ? 'cbrush' : 'bangers', size: 32, cy: 210, up: !hand, fill: '#fed7aa' })];
  const css = K('wv', '0%{transform:translateY(10px);opacity:0}30%{opacity:1}100%{transform:translateY(-6px);opacity:0}') + waves.map((_, k) => A('w' + k, `$wv 1.6s ease-out ${f1(k * 0.5 - 1.6)}s infinite`, null)).join('')
    + K('sw', '0%{transform:translateY(-4px);opacity:0}20%{opacity:1}100%{transform:translateY(18px);opacity:0}') + sweat.map((_, i) => A('s' + i, `$sw 1.4s ease-in ${f1(i * 0.45 - 1.4)}s infinite`, null)).join('') + K('fc', '0%,100%{transform:scale(1,1)}50%{transform:scale(1.03,.97)}') + A('fc', '$fc 1s ease-in-out infinite', [120, 178]);
  add(hand ? 'visage-chaud-main' : 'visage-chaud', 'chaleur', 'fatigue', hand ? 'main' : 'net', 'Overheated face|Cara acalorada|Rosto com calor|Hitzegesicht|Faccia accaldata|وجه محمر من الحر', ['trop chaud|too hot|demasiado calor|calor demais|zu heiß|troppo caldo|حر جدا', 'canicule|heatwave|ola de calor|onda de calor|hitzewelle|ondata di caldo|موجة حر', 'transpire|sweating|sudando|suando|schwitzen|sudare|أتعرق'], layers, css);
}
{ // la glace qui fond
  const cone = ink([['#d97706', poly([92, 120], [148, 120], [120, 200], 3)]]);
  const scoop = ink([[PINK, ell(120, 104, 34, 28)], ['#fda4af', ell(108, 94, 8, 6)]]);
  const dr = [[98, 124, 16], [122, 128, 24], [142, 122, 12]].map(([x, y, h], i) => g('d' + i, `<path d="M${x - 5} ${y - 6}h10v${h}a5 5 0 0 1 -10 0z" fill="#fff" stroke="#fff" stroke-width="7"/><path d="M${x - 5} ${y - 6}h10v${h}a5 5 0 0 1 -10 0z" fill="${PINK}" stroke="${INK}" stroke-width="2.4"/>`));
  const layers = [cone, ...dr, g('sc', scoop), cap('je fonds', { font: 'cbrush', size: 32, cy: 220, maxW: 140 })];
  const css = K('dp', '0%,100%{transform:scaleY(.3)}60%{transform:scaleY(1)}') + dr.map(([x, y], i) => A('d' + i, `$dp ${f1(2 + i * 0.4)}s ease-in-out infinite`, [x, y - 6])).join('') + K('sc', '0%,100%{transform:scale(1,1)}50%{transform:scale(1.04,.94)}') + A('sc', '$sc 2s ease-in-out infinite', [120, 130]);
  add('glace-fondue', 'chaleur', 'fatigue', 'net', 'Melting ice cream|Helado derritiéndose|Sorvete derretendo|Schmelzendes Eis|Gelato che si scioglie|آيس كريم يذوب', ['je fonds|i\'m melting|me derrito|tô derretendo|ich schmelze|mi sciolgo|أذوب', 'glace|ice cream|helado|sorvete|eis|gelato|آيس كريم'], layers, css);
}
{ // le bonhomme de neige qui fond
  const sm = ink(snowman(120, 190, 1.1, 'chaud'));
  const puddle = ink([['#bae6fd', ell(120, 196, 70, 12)]], { white: 6 });
  const layers = [g('pd', puddle), g('sm', sm), cap('je fonds', { font: 'marker', size: 30, cy: 222, maxW: 140, fill: '#fed7aa' })];
  const css = K('sm', '0%,15%{transform:scaleY(1)}75%,90%{transform:scaleY(.62)}100%{transform:scaleY(1)}') + A('sm', '$sm 3.2s ease-in-out infinite', [120, 190]) + K('pd', '0%,15%{transform:scaleX(.5)}75%,90%{transform:scaleX(1)}100%{transform:scaleX(.5)}') + A('pd', '$pd 3.2s ease-in-out infinite', [120, 196]);
  add('bonhomme-qui-fond', 'bonhomme', 'fatigue', 'net', 'Melting snowman|Muñeco de nieve derritiéndose|Boneco de neve derretendo|Schmelzender Schneemann|Pupazzo di neve che si scioglie|رجل ثلج يذوب', ['je fonds|i\'m melting|me derrito|tô derretendo|ich schmelze|mi sciolgo|أذوب', 'bonhomme de neige|snowman|muñeco de nieve|boneco de neve|schneemann|pupazzo di neve|رجل الثلج', 'canicule|heatwave|ola de calor|onda de calor|hitzewelle|ondata di caldo|موجة حر'], layers, css);
}
{ // le thermomètre qui explose
  const tube = ink([[W, rect(104, 36, 32, 132, 16)], [RED, ell(120, 170, 26)]]);
  const merc = g('mc', `<rect x="113" y="56" width="14" height="110" rx="7" fill="${RED}"/>`);
  const pop = g('pp', ink([[SUN, star(120, 40, 30, 13, 8)]], { white: 7 }));
  const layers = [tube, merc, pop, cap('45°', { font: 'bangers', size: 40, x: 0, cy: 206, fill: '#fecaca' })];
  const css = K('mc', '0%{transform:scaleY(.15)}60%,100%{transform:scaleY(1)}') + A('mc', '$mc 2.4s ease-in infinite', [120, 166]) + K('pp', '0%,58%{transform:scale(.2);opacity:0}66%{transform:scale(1.1);opacity:1}86%{transform:scale(1);opacity:1}100%{opacity:0}') + A('pp', '$pp 2.4s ease-out infinite', [120, 40]);
  add('thermometre-explose', 'chaleur', 'fatigue', 'net', 'Thermometer bursting|Termómetro a reventar|Termômetro explodindo|Platzendes Thermometer|Termometro che scoppia|ميزان حرارة ينفجر', ['température|temperature|temperatura|temperatura|temperatur|temperatura|درجة الحرارة', 'canicule|heatwave|ola de calor|onda de calor|hitzewelle|afa|موجة حر'], layers, css);
}
{ // le soleil à lunettes
  const rays = Array.from({ length: 10 }, (_, i) => { const a = (i * Math.PI) / 5; return ['#f97316', line([120 + Math.cos(a) * 58, 110 + Math.sin(a) * 58], [120 + Math.cos(a) * 80, 110 + Math.sin(a) * 80]), { w: 7 }]; });
  const sun = ink([[SUN, ell(120, 110, 50)], [INK, rect(86, 94, 30, 18, 8)], [INK, rect(124, 94, 30, 18, 8)], [INK, line([116, 100], [124, 100]), { w: 3 }], [INK, curve([100, 128], [120, 138], [140, 128]), { w: 4 }]]);
  const layers = [g('ry', ink(rays, { white: 6 })), sun, cap('canicule', { font: 'marker', size: 30, cy: 214, fill: '#fed7aa' })];
  const css = K('ry', '0%,100%{transform:scale(.92)}50%{transform:scale(1.04)}') + A('ry', '$ry 1.2s ease-in-out infinite', [120, 110]);
  add('soleil-lunettes', 'chaleur', 'cool', 'net', 'Sun in shades|Sol con gafas|Sol de óculos|Sonne mit Brille|Sole con gli occhiali|شمس بنظارات', ['soleil|sun|sol|sol|sonne|sole|شمس', 'canicule|heatwave|ola de calor|onda de calor|hitzewelle|afa|موجة حر', 'été|summer|verano|verão|sommer|estate|صيف'], layers, css);
}

// ================= GRAND FROID =================
for (const hand of [false, true]) { // le visage gelé 🥶
  const ics = [96, 120, 144].map((x, i) => g('i' + i, `<path d="M${x - 6} 168L${x + 6} 168L${x} ${186 + i * 3}Z" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/><path d="M${x - 6} 168L${x + 6} 168L${x} ${186 + i * 3}Z" fill="#e0f2fe" stroke="#0c4a6e" stroke-width="2.6" stroke-linejoin="round"/>`));
  const fl = [[42, 50], [200, 56], [204, 160]].map(([x, y], i) => g('f' + i, flakeLayer(x, y, 7, '#e0f2fe')));
  const layers = [...ics, g('fc', face(120, 108, 60, { eyes: 'rond', mouth: 'claque', skin: '#7dd3fc', blush: '#e0f2fe', hand, seed: 13 })), ...fl, cap(hand ? 'je caille' : 'BRRR', { font: hand ? 'cbrush' : 'bangers', size: 34, cy: 214, up: !hand, fill: '#e0f2fe' })];
  const css = K('fc', '0%,100%{transform:translateX(0px)}25%{transform:translateX(-3px)}75%{transform:translateX(3px)}') + A('fc', '$fc .16s linear infinite', null) + K('ic', '0%,100%{transform:scaleY(.5)}50%{transform:scaleY(1)}') + ics.map((_, i) => A('i' + i, `$ic ${f1(2 + i * 0.4)}s ease-in-out infinite`, [[96, 120, 144][i], 168])).join('') + K('fl', '0%{transform:translateY(-6px);opacity:0}25%{opacity:1}100%{transform:translateY(12px);opacity:0}') + fl.map((_, i) => A('f' + i, `$fl 2s linear ${f1(i * 0.66 - 2)}s infinite`, null)).join('');
  add(hand ? 'visage-gele-main' : 'visage-gele', 'froid', 'morose', hand ? 'main' : 'net', 'Freezing face|Cara congelada|Rosto congelado|Frierendes Gesicht|Faccia congelata|وجه متجمد', ['je caille|i\'m freezing|me congelo|tô congelando|ich friere|gelo|أتجمد', 'brrr|brrr|brrr|brrr|brrr|brrr|بررر', 'froid|cold|frío|frio|kalt|freddo|برد'], layers, css);
}
{ // le glaçon qui grelotte
  const cube = ink([['#bae6fd', rect(70, 56, 100, 100, 18)], ['#e0f2fe', rect(80, 64, 34, 16, 8)], [INK, ell(102, 104, 5, 7)], [INK, ell(138, 104, 5, 7)], [INK, curve([108, 130], [120, 124], [132, 130]), { w: 3.4 }]]);
  const layers = [g('cb', cube), cap('glaçon', { font: 'marker', size: 32, cy: 204, fill: '#e0f2fe' })];
  const css = K('cb', '0%,100%{transform:translate(0px,0px) rotate(0deg)}25%{transform:translate(-2px,0px) rotate(-2deg)}75%{transform:translate(2px,0px) rotate(2deg)}') + A('cb', '$cb .2s linear infinite', [120, 106]);
  add('glacon', 'froid', 'refus', 'net', 'Shivering ice cube|Cubito tiritando|Cubo de gelo tremendo|Zitternder Eiswürfel|Cubetto che trema|مكعب ثلج يرتجف', ['glaçon|ice cube|cubito|cubo de gelo|eiswürfel|cubetto|مكعب ثلج', 'froid|cold|frío|frio|kalt|freddo|برد'], layers, css);
}
{ // le grand flocon qui tourne
  const arms = Array.from({ length: 6 }, (_, k) => { const a = (k * Math.PI) / 3; const c = Math.cos(a), s = Math.sin(a); const p = (r, d = 0) => [120 + c * r - s * d, 110 + s * r + c * d]; return `M${f1(p(0)[0])} ${f1(p(0)[1])}L${f1(p(58)[0])} ${f1(p(58)[1])}M${f1(p(30)[0])} ${f1(p(30)[1])}L${f1(p(44, 14)[0])} ${f1(p(44, 14)[1])}M${f1(p(30)[0])} ${f1(p(30)[1])}L${f1(p(44, -14)[0])} ${f1(p(44, -14)[1])}`; }).join('');
  const flk = raw2(arms, '#e0f2fe', 6);
  const layers = [g('fk', flk), cap('il neige !', { font: 'cbrush', size: 32, cy: 212, fill: '#e0f2fe' })];
  const css = K('fk', '0%{transform:rotate(0deg) scale(.95)}50%{transform:rotate(30deg) scale(1.02)}100%{transform:rotate(60deg) scale(.95)}') + A('fk', '$fk 2.4s linear infinite', [120, 110]);
  add('grand-flocon', 'froid', 'joie', 'net', 'Spinning snowflake|Copo girando|Floco girando|Drehende Schneeflocke|Fiocco che gira|ندفة ثلج تدور', ['neige|snow|nieve|neve|schnee|neve|ثلج', 'flocon|snowflake|copo|floco|schneeflocke|fiocco|ندفة', 'hiver|winter|invierno|inverno|winter|inverno|شتاء'], layers, css);
}
{ // le cœur de glace qui se fissure
  const hrt = ink([['#7dd3fc', heart(120, 106, 66)], ['#e0f2fe', ell(96, 86, 10, 7, -30)]]);
  const crack = `<path d="M120 62L112 88L128 102L114 124L124 146" fill="none" stroke="#0c4a6e" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" pathLength="100" stroke-dasharray="100 100" class="$ck"/>`;
  const layers = [hrt, crack, cap('cœur de glace', { font: 'marker', size: 28, cy: 208, fill: '#e0f2fe' })];
  const css = K('ck', '0%,20%{stroke-dashoffset:100}55%,90%{stroke-dashoffset:0;opacity:1}100%{opacity:0;stroke-dashoffset:0}') + `.$ck{animation:$ck 2.6s ease-out infinite}`;
  add('coeur-glace', 'froid', 'refus', 'net', 'Ice-cold heart|Corazón helado|Coração gelado|Eisiges Herz|Cuore gelido|قلب جليدي', ['cœur de glace|heart of ice|corazón de hielo|coração de gelo|herz aus eis|cuore di ghiaccio|قلب من جليد', 'sans cœur|heartless|sin corazón|sem coração|herzlos|senza cuore|بلا قلب'], layers, css);
}
{ // le bonhomme qui dit coucou
  const sm = ink(snowman(110, 200, 1.15, 'joie', { scarf: '#2563eb' }));
  const arm = ink([['#78350f', line([140, 130], [172, 102], [178, 82]), { w: 5 }], ['#78350f', line([172, 102], [186, 98]), { w: 4 }]], { white: 7 });
  const layers = [g('sm', sm), g('ar', arm), cap('coucou', { font: 'cbrush', size: 36, cy: 40, maxW: 120, fill: '#e0f2fe' })];
  const css = K('ar', '0%,100%{transform:rotate(0deg)}50%{transform:rotate(-18deg)}') + A('ar', '$ar .6s ease-in-out infinite', [140, 130]);
  add('bonhomme-coucou', 'bonhomme', 'salut', 'net', 'Snowman saying hi|Muñeco de nieve saludando|Boneco de neve dando oi|Schneemann sagt hallo|Pupazzo di neve che saluta|رجل الثلج يلوّح', ['coucou|hi|hola|oi|hallo|ciao|مرحبا', 'bonhomme de neige|snowman|muñeco de nieve|boneco de neve|schneemann|pupazzo di neve|رجل الثلج', 'hiver|winter|invierno|inverno|winter|inverno|شتاء'], layers, css);
}

// ================= LASER =================
for (const hand of [false, true]) { // les yeux laser
  const beams = [[98, -1], [142, 1]].map(([x, s], i) => g('b' + i, `<path d="M${x} 96L${s < 0 ? 22 : 218} ${s < 0 ? 132 : 132}" stroke="#ff3b3b" stroke-width="12" opacity=".3" stroke-linecap="round"/><path d="M${x} 96L${s < 0 ? 22 : 218} 132" stroke="#ff3b3b" stroke-width="5" stroke-linecap="round"/><path d="M${x} 96L${s < 0 ? 22 : 218} 132" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`));
  const layers = [...beams, face(120, 112, 58, { eyes: 'laser', mouth: 'moue', brows: 'colere', skin: hand ? '#fde68a' : SUN, hand, seed: 17 }), cap(hand ? 'pew pew' : 'PEW PEW', { font: hand ? 'cbrush' : 'bebas', size: 36, cy: 210, up: !hand, fill: '#fecaca' })];
  const css = K('bm', '0%,100%{opacity:1}45%{opacity:1}50%{opacity:.2}55%{opacity:1}') + beams.map((_, i) => A('b' + i, '$bm .9s steps(2) infinite', null)).join('');
  add(hand ? 'yeux-laser-main' : 'yeux-laser', 'laser', 'defi', hand ? 'main' : 'net', 'Laser eyes|Ojos láser|Olhos de laser|Laseraugen|Occhi laser|عيون ليزر', ['yeux laser|laser eyes|ojos láser|olhos de laser|laseraugen|occhi laser|عيون ليزر', 'pew pew|pew pew|piu piu|piu piu|pew pew|piu piu|بيو بيو', 'énervé|angry|enfadado|bravo|wütend|arrabbiato|غاضب'], layers, css);
}
{ // le chat aux yeux laser
  const cat = ink(at(head('chat', 'rage'), 120, 108, 0.82));
  const [e1, e2] = [[96, 102], [143, 102]];
  const beams = [e1, e2].map(([x, y], i) => g('b' + i, `<path d="M${x} ${y}L${i ? 220 : 20} ${y + 70}" stroke="#22d3ee" stroke-width="12" opacity=".3" stroke-linecap="round"/><path d="M${x} ${y}L${i ? 220 : 20} ${y + 70}" stroke="#22d3ee" stroke-width="5" stroke-linecap="round"/><path d="M${x} ${y}L${i ? 220 : 20} ${y + 70}" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`));
  const layers = [cat, ...beams, cap('ZAP', { font: 'bangers', size: 40, cy: 210, up: true, fill: '#a5f3fc' })];
  const css = K('bm', '0%,40%{opacity:0}45%,85%{opacity:1}90%,100%{opacity:0}') + beams.map((_, i) => A('b' + i, '$bm 1.6s linear infinite', null)).join('');
  add('chat-laser', 'laser', 'rage', 'net', 'Laser cat|Gato láser|Gato laser|Laserkatze|Gatto laser|قط الليزر', ['zap|zap|zas|zap|zap|zap|زاب', 'chat|cat|gato|gato|katze|gatto|قط', 'laser|laser|láser|laser|laser|laser|ليزر'], layers, css);
}
