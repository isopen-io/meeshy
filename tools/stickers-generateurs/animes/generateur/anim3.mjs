// Parler jeune : des mots qu'on s'envoie, chacun avec son geste.
import { ell, rect, poly, blob, line, curve, star, heart, drop, dome, INK } from './draw.mjs';
import { head, body } from './animals.mjs';
import { add, at, ink, txt, pill, raw, K, A, win, f1 } from './akit.mjs';
import { W, RED, PINK, SUN, BLUE, NIGHT, GREEN, VIO, ORANGE, cloud, spark, heartsUp, twinkles, join } from './anim.mjs';
const g = (cls, inner) => `<g class="$${cls}">${inner}</g>`;
const ring = (cx, cy, r, stroke, w, more = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${stroke}" stroke-width="${w}"${more ? ' ' + more : ''}/>`;
const crown = (cx, cy, s = 1) => [[SUN, poly([cx - 24 * s, cy + 13 * s], [cx - 28 * s, cy - 11 * s], [cx - 13 * s, cy + 1 * s], [cx, cy - 17 * s], [cx + 13 * s, cy + 1 * s], [cx + 28 * s, cy - 11 * s], [cx + 24 * s, cy + 13 * s], 2.5)], [RED, ell(cx, cy + 4 * s, 4 * s)], [BLUE, ell(cx - 13 * s, cy + 6 * s, 3 * s)], [BLUE, ell(cx + 13 * s, cy + 6 * s, 3 * s)]];
const BOB = (name, a = 4) => K(name, `0%,100%{transform:translateY(0)}50%{transform:translateY(${-a}px)}`);

{ // AURA +1000 : des halos partent du mot, le +1000 monte
  const tw = twinkles([[40, 60, 9], [202, 70, 8, W], [196, 156, 7, '#f0abfc']]);
  const layers = [...[0, 1, 2].map((i) => ['r' + i, ring(120, 98, 62, '#c084fc', 9)]), txt('AURA', 'bungee', 58, { cy: 98, fill: '#e9d5ff', sh: [3, 4], shCol: '#7e22ce' }), ['pl', txt('+1000', 'anton', 40, { cy: 184, fill: SUN })], ...tw.layers];
  const css = K('au', '0%{transform:scale(.55);opacity:0}25%{opacity:.9}100%{transform:scale(1.42);opacity:0}') + [0, 1, 2].map((i) => A('r' + i, `$au 2.4s ease-out ${f1(i * 0.8)}s infinite both`, [120, 98])).join('') + K('pl', '0%{transform:translateY(16px) scale(.6);opacity:0}18%{transform:translateY(0) scale(1.12);opacity:1}28%{transform:scale(1)}80%{transform:translateY(-6px);opacity:1}100%{transform:translateY(-14px);opacity:0}') + A('pl', '$pl 2.4s ease-out infinite', [120, 184]) + tw.css;
  add('aura', 'Aura +1000', 'jeune', 'fierte', ['aura', '+1000 aura', 'stylé', 'trop fort', 'la classe', 'charisme', 'respect', 'quelle aura'], layers, css);
}
const flagSticker = (id, title, col, dark, word, sign, mood, kw) => {
  const flag = ink([[col, { p: [[84, 46], [118, 40], [150, 52], [184, 46], [180, 78], [184, 110], [150, 116], [118, 104], [84, 110]], c: true, r: 1e9 }], ...sign]);
  const layers = [ink([['#94a3b8', line([80, 40], [80, 186]), { w: 9 }], ['#64748b', ell(80, 36, 8)]]), ['fl', flag], txt(word, 'bungee', 31, { cy: 208, fill: dark })];
  const css = K('wv', '0%,100%{transform:skewY(-5deg) scaleX(1)}50%{transform:skewY(5deg) scaleX(.93)}') + A('fl', '$wv 1.3s ease-in-out infinite', [84, 78]);
  add(id, title, 'jeune', mood, kw, layers, css);
};
flagSticker('red-flag', 'Red flag', RED, '#fecaca', 'RED FLAG', [[W, rect(129, 58, 10, 28, 5)], [W, ell(134, 97, 6)]], 'refus', ['red flag', 'méfie-toi', 'fuis', 'toxique', 'mauvais signe', 'alerte', 'drapeau rouge', 'cours']);
flagSticker('green-flag', 'Green flag', GREEN, '#bbf7d0', 'GREEN FLAG', [[W, line([112, 78], [128, 94], [156, 62]), { w: 9 }]], 'cool', ['green flag', 'bon signe', 'je valide', 'il est bien', 'elle est bien', 'validé', 'drapeau vert', 'fonce']);
{ // GG : le mot rebondit, les confettis tombent
  const conf = [[40, 40, RED], [78, 26, GREEN], [120, 34, BLUE], [164, 24, PINK], [202, 42, VIO], [30, 96, SUN], [210, 100, GREEN]];
  const layers = [...conf.map(([x, y, c], i) => ['c' + i, ink([[c, rect(x - 5, y - 3, 10, 6, 2)]], { white: 5, sw: 1.8 })]), ['gg', txt('GG', 'bungee', 104, { cy: 118, fill: SUN, sh: [4, 5], shCol: ORANGE, maxW: 180 })], txt('bien joué', 'pacifico', 27, { cy: 204, fill: W })];
  const css = K('cf', '0%{transform:translateY(-12px) rotate(0deg);opacity:0}12%{opacity:1}78%{opacity:1}100%{transform:translateY(46px) rotate(240deg);opacity:0}') + conf.map(([x, y], i) => A('c' + i, `$cf 1.7s linear ${f1(i * 0.24)}s infinite both`, [x, y])).join('') + K('gg', '0%,100%{transform:scale(1) rotate(-3deg)}30%{transform:scale(1.08) rotate(3deg)}55%{transform:scale(.97) rotate(-1deg)}') + A('gg', '$gg 1.2s ease-in-out infinite', [120, 118]);
  add('gg', 'GG', 'jeune', 'fierte', ['gg', 'bien joué', 'bravo', 'bien ouej', 'victoire', 'on a gagné', 'champion', 'good game'], layers, css);
}
{ // JPP : le mot tremble de rire, les larmes giclent
  const tears = [[58, 92, -1], [182, 92, 1], [46, 120, -1], [194, 120, 1]];
  const layers = [...tears.map(([x, y], i) => ['t' + i, ink([[BLUE, drop(x, y, 8)]], { white: 6, sw: 2 })]), ['w', txt('JPP', 'anton', 92, { cy: 112, fill: '#fde047', sh: [4, 5], maxW: 150 })], txt('j’en peux plus', 'caveat', 31, { cy: 200, fill: W })];
  const css = K('sh', '0%,100%{transform:translate(0px,0px) rotate(-2deg)}20%{transform:translate(-3px,2px) rotate(2deg)}40%{transform:translate(3px,-2px) rotate(-3deg)}60%{transform:translate(-2px,-1px) rotate(3deg)}80%{transform:translate(2px,2px) rotate(-1deg)}') + A('w', '$sh .5s linear infinite', [120, 112]) + tears.map(([x, y, s], i) => K('t' + i, `0%{transform:translate(${12 * s * -1}px,6px) scale(.3);opacity:0}25%{opacity:1;transform:translate(0px,0px) scale(1)}100%{transform:translate(${10 * s}px,26px) scale(.8);opacity:0}`) + A('t' + i, `$t${i} 1s ease-out ${f1((i % 2) * 0.5 + (i > 1 ? 0.25 : 0))}s infinite both`, [x, y])).join('');
  add('jpp', 'JPP', 'jeune', 'rire', ['jpp', 'j’en peux plus', 'mdr', 'ptdr', 'je suis mort', 'trop drôle', 'je pleure', 'xptdr'], layers, css);
}
{ // LA FLEMME : le mot s'affaisse lentement, les Z montent
  const zs = [[176, 62, 13], [194, 40, 9]]; const Z = (x, y, s) => [['#bae6fd', line([x, y], [x + s, y], [x, y + s * 1.15], [x + s, y + s * 1.15], 1), { w: 4 }]];
  const layers = [['w', txt('LA', 'bungee', 30, { cy: 84, fill: '#a7f3d0' }) + txt('FLEMME', 'bungee', 44, { cy: 132, fill: '#a7f3d0', sh: [3, 4], shCol: '#047857' })], ...zs.map(([x, y, s], i) => ['z' + i, ink(Z(x, y, s), { white: 7, sw: 0 })]), txt('pas aujourd’hui', 'caveat', 28, { cy: 198, fill: W })];
  const css = K('ml', '0%,15%,100%{transform:scale(1,1) skewX(0deg)}55%,80%{transform:scale(1.05,.72) skewX(-6deg)}') + A('w', '$ml 3.4s ease-in-out infinite', [120, 160]) + K('zz', '0%{transform:translate(-5px,9px) scale(.4);opacity:0}25%{opacity:1;transform:translate(0px,0px) scale(1)}75%{opacity:1}100%{transform:translate(4px,-10px);opacity:0}') + zs.map(([x, y], i) => A('z' + i, `$zz 2.2s ease-out ${f1(i * 0.7)}s infinite both`, [x, y])).join('');
  add('la-flemme', 'La flemme', 'jeune', 'fatigue', ['la flemme', 'flemme', 'pas envie', 'j’ai la flemme', 'trop fatigué', 'plus tard', 'demain', 'pas motivé'], layers, css);
}
{ // LE SEUM : le nuage d'orage pleut sur le mot, l'éclair claque
  const drops = [[86, 96], [120, 102], [154, 96]];
  const layers = [...drops.map(([x, y], i) => ['d' + i, ink([[BLUE, drop(x, y, 6)]], { white: 6, sw: 2 })]), ['bolt', ink([[SUN, poly([126, 76], [112, 102], [123, 102], [114, 126], [140, 94], [128, 94], [136, 76], 1.5)]], { white: 7 })], ['cl', ink(cloud(120, 58, 1.2, '#94a3b8'))], ['w', txt('LE SEUM', 'anton', 54, { cy: 170, fill: '#cbd5e1', sh: [3, 4] })]];
  const css = K('rn', '0%{transform:translateY(-6px);opacity:0}15%{opacity:1}75%{transform:translateY(30px);opacity:1}100%{transform:translateY(36px);opacity:0}') + drops.map(([x, y], i) => A('d' + i, `$rn 1.1s linear ${f1(i * 0.36)}s infinite both`, null)).join('') + K('bo', '0%,58%{opacity:0;transform:scale(.6)}62%{opacity:1;transform:scale(1.15)}66%{opacity:.2}70%{opacity:1;transform:scale(1)}82%,100%{opacity:0}') + A('bolt', '$bo 2.6s linear infinite', [126, 78], 'opacity:0') + K('ws', '0%,60%,74%,100%{transform:translate(0px,0px)}63%{transform:translate(-3px,1px)}66%{transform:translate(3px,-1px)}70%{transform:translate(-2px,0px)}') + A('w', '$ws 2.6s linear infinite', [120, 170]) + K('cb', '0%,100%{transform:translateX(-4px)}50%{transform:translateX(4px)}') + A('cl', '$cb 3s ease-in-out infinite', [120, 58]);
  add('le-seum', 'Le seum', 'jeune', 'boude', ['le seum', 'j’ai le seum', 'dégoûté', 'deg', 'ça me saoule', 'la haine', 'trop déçu', 'ça m’énerve'], layers, css);
}
{ // CRUSH : le cœur bat sous le mot, des petits cœurs s'échappent
  const hs = heartsUp([[60, 52, 10, PINK], [184, 50, 12], [120, 42, 8, PINK]]);
  const layers = [['hb', ink([[RED, heart(120, 122, 78)]])], txt('Crush', 'pacifico', 52, { cy: 114, fill: W, white: 0, maxW: 128 }), ...hs.layers];
  const css = K('hb', '0%,100%{transform:scale(1)}14%{transform:scale(1.08)}28%{transform:scale(.97)}42%{transform:scale(1.05)}60%{transform:scale(1)}') + A('hb', '$hb 1.2s ease-in-out infinite', [120, 126]) + hs.css;
  add('crush', 'Crush', 'jeune', 'amour', ['crush', 'mon crush', 'il me plaît', 'elle me plaît', 'je craque', 'coup de cœur', 'j’ai un crush', 'trop mignon'], layers, css);
}
{ // GHOSTÉ : le fantôme flotte et s'efface, le « Vu » reste
  const ghost = ink([[W, { p: [[86, 150], [82, 100], [98, 64], [120, 54], [142, 64], [158, 100], [154, 150], [142, 140], [131, 152], [120, 140], [109, 152], [98, 140]], c: true, r: 1e9 }], [INK, ell(107, 96, 5.5, 8)], [INK, ell(133, 96, 5.5, 8)], [INK, ell(120, 118, 5, 6.5)], [PINK, ell(94, 110, 7, 4), { op: 0.6 }], [PINK, ell(146, 110, 7, 4), { op: 0.6 }]]);
  const vu = ink([['#dbeafe', rect(140, 30, 80, 28, 14)]], { white: 8 }) + txt('Vu', 'fredoka', 17, { x: 163, cy: 44, fill: INK, white: 0, ink: 0, maxW: 30 }) + raw('M181 44l4 4l8-9', BLUE, 3) + raw('M190 44l4 4l8-9', BLUE, 3);
  const layers = [['gh', ghost], vu, txt('GHOSTÉ', 'bungee', 36, { cy: 200, fill: '#e9d5ff', sh: [3, 4], shCol: '#6b21a8' })];
  const css = K('gh', '0%,100%{transform:translateY(0);opacity:1}45%{transform:translateY(-12px);opacity:.3}70%{transform:translateY(-6px);opacity:.9}') + A('gh', '$gh 3s ease-in-out infinite', [120, 104]);
  add('ghoste', 'Ghosté', 'jeune', 'coeur-brise', ['ghosté', 'vu', 'il répond pas', 'elle répond plus', 'ignoré', 'laissé en vu', 'tu me ghostes', 'aucune réponse'], layers, css);
}
{ // MASTERCLASS : la couronne rebondit, ça brille
  const tw = twinkles([[34, 86, 9], [206, 80, 10, W], [44, 170, 7, W], [200, 168, 8]]);
  const layers = [['w', txt('MASTER', 'anton', 54, { cy: 108, fill: SUN, sh: [3, 4], shCol: '#b45309' }) + txt('CLASS', 'anton', 54, { cy: 162, fill: SUN, sh: [3, 4], shCol: '#b45309', maxW: 150 })], ['cr', ink(crown(120, 50, 1.1))], ...tw.layers];
  const css = K('cr', '0%,100%{transform:translateY(0) rotate(-6deg)}50%{transform:translateY(-9px) rotate(6deg)}') + A('cr', '$cr 1.4s ease-in-out infinite', [120, 62]) + K('pu', '0%,100%{transform:scale(1)}50%{transform:scale(1.04)}') + A('w', '$pu 1.4s ease-in-out infinite', [120, 135]) + tw.css;
  add('masterclass', 'Masterclass', 'jeune', 'fierte', ['masterclass', 'incroyable', 'chef-d’œuvre', 'trop fort', 'du génie', 'banger', 'quelle masterclass', 'respect'], layers, css);
}
{ // RATIO : le mot tombe comme un tampon, le compteur de cœurs grimpe
  const T = ['12', '148', '2,4 k']; const impact = [[40, 76, 24, 64], [200, 76, 216, 64], [36, 150, 20, 160], [204, 150, 220, 160]].map(([a, b, c, d]) => raw(`M${a} ${b}L${c} ${d}`, '#fff', 10) + raw(`M${a} ${b}L${c} ${d}`, SUN, 5)).join('');
  const counter = ink([[W, rect(72, 172, 96, 36, 18)], [RED, heart(94, 190, 9)]]) + T.map((t, i) => g('n' + i, txt(t, 'fredoka', 20, { x: 132, cy: 190, fill: INK, white: 0, ink: 0, maxW: 54 }))).join('');
  const layers = [['im', impact], ['w', txt('RATIO', 'bungee', 50, { cy: 112, fill: RED, sh: [4, 5], shCol: '#7f1d1d', rot: -6, maxW: 150 })], counter];
  const css = K('st', '0%{transform:scale(1.22) rotate(6deg);opacity:0}12%{transform:scale(.92) rotate(0deg);opacity:1}18%{transform:scale(1.04)}24%,100%{transform:scale(1);opacity:1}') + A('w', '$st 3s ease-in infinite', [120, 112]) + K('im', '0%,10%{opacity:0;transform:scale(.7)}14%{opacity:1;transform:scale(1)}30%,100%{opacity:0;transform:scale(1.08)}') + A('im', '$im 3s ease-out infinite', [120, 112], 'opacity:0') + K('nb', '0%,33.2%{opacity:1}33.3%,100%{opacity:0}') + T.map((t, i) => win('n' + i, 'nb', 3, i, null, i ? 'opacity:0' : '')).join('');
  add('ratio', 'Ratio', 'jeune', 'defi', ['ratio', 't’as tort', 'personne t’a demandé', 'ratio mérité', 'même pas vrai', 'tu forces', 'flop'], layers, css);
}
{ // WESH : la bulle arrive et se dandine
  const bubble = ink([[W, rect(40, 50, 152, 100, 34)], [W, poly([72, 142], [56, 182], [106, 146], 4)]]);
  const layers = [['b', bubble + txt('WESH', 'bungee', 46, { x: 116, cy: 100, fill: VIO, white: 0, maxW: 124 })], ...[[204, 56, 216, 48], [208, 76, 222, 76]].map(([a, b, c, d], i) => ['l' + i, raw(`M${a} ${b}L${c} ${d}`, '#fff', 10) + raw(`M${a} ${b}L${c} ${d}`, SUN, 5)]), txt('bien ou quoi ?', 'caveat', 30, { cy: 206, fill: W, x: 140, maxW: 150 })];
  const css = K('bb', '0%,100%{transform:rotate(-4deg) scale(1)}25%{transform:rotate(3deg) scale(1.04)}50%{transform:rotate(-2deg) scale(1)}75%{transform:rotate(4deg) scale(1.03)}') + A('b', '$bb 1.6s ease-in-out infinite', [100, 150]) + K('ll', '0%,100%{opacity:0;transform:translateX(-4px)}50%{opacity:1;transform:translateX(0px)}') + [0, 1].map((i) => A('l' + i, `$ll .8s ease-in-out ${f1(i * 0.2)}s infinite`, null)).join('');
  add('wesh', 'Wesh', 'jeune', 'salut', ['wesh', 'salut', 'yo', 'bien ou quoi', 'ça va', 'hey', 'wsh', 'coucou'], layers, css);
}
{ // C'EST CARRÉ : le carré se trace autour du mot, la coche valide
  const sq = 'M56 44H184V172H56Z';
  const layers = [raw(sq, '#fff', 20, 'class="$sq" pathLength="100"') + raw(sq, INK, 13, 'class="$sq" pathLength="100"') + raw(sq, '#67e8f9', 8, 'class="$sq" pathLength="100"'), txt('C’EST', 'bungee', 24, { cy: 84, fill: W, white: 0 }) + txt('CARRÉ', 'bungee', 33, { cy: 122, fill: '#67e8f9', white: 0, maxW: 108 }), ['ck', ink([[GREEN, ell(184, 172, 21)], [W, line([174, 172], [181, 180], [195, 164]), { w: 6 }]])], txt('nickel', 'caveat', 30, { cy: 214, fill: W, x: 100 })];
  const css = K('sq', '0%{stroke-dasharray:100 100;stroke-dashoffset:100}45%,100%{stroke-dasharray:100 100;stroke-dashoffset:0}') + '.$sq{animation:$sq 2.8s ease-in-out infinite}' + K('ck', '0%,44%{transform:scale(0);opacity:0}52%{transform:scale(1.25);opacity:1}60%,100%{transform:scale(1);opacity:1}') + A('ck', '$ck 2.8s ease-out infinite', [184, 172]);
  add('cest-carre', 'C’est carré', 'jeune', 'cool', ['c’est carré', 'carré', 'ça marche', 'ok', 'nickel', 'parfait', 'validé', 'ça roule'], layers, css);
}
{ // POV : le cadre de caméra respire, le point REC clignote
  const c = [[40, 70, 40, 44, 66, 44], [174, 44, 200, 44, 200, 70], [200, 150, 200, 176, 174, 176], [66, 176, 40, 176, 40, 150]].map(([a, b, d, e, f, h]) => raw(`M${a} ${b}L${d} ${e}L${f} ${h}`, '#fff', 14) + raw(`M${a} ${b}L${d} ${e}L${f} ${h}`, INK, 9) + raw(`M${a} ${b}L${d} ${e}L${f} ${h}`, '#fff', 5)).join('');
  const layers = [['fr', c], ['rec', `<circle cx="64" cy="66" r="11" fill="#fff"/><circle cx="64" cy="66" r="7" fill="${RED}"/>`], txt('REC', 'orbitron', 15, { x: 96, cy: 66, fill: W, white: 0, ink: 4, maxW: 40 }), txt('POV', 'anton', 72, { cy: 122, fill: SUN, sh: [4, 5], maxW: 130 }), txt('le moment où…', 'caveat', 30, { cy: 208, fill: W })];
  const css = K('fr', '0%,100%{transform:scale(1)}50%{transform:scale(.94)}') + A('fr', '$fr 1.8s ease-in-out infinite', [120, 110]) + K('bl', '0%,49%{opacity:1}50%,100%{opacity:0}') + '.$rec{animation:$bl 1s linear infinite}';
  add('pov', 'POV', 'jeune', 'cool', ['pov', 'imagine', 'point de vue', 'le moment où', 'quand tu', 'mise en situation', 'tu vois le truc'], layers, css);
}
{ // NO CAP : le panneau d'interdit tombe sur la casquette
  const capd = ink([[BLUE, dome(108, 122, 52, 50)], ['#1d4ed8', ell(160, 121, 38, 9, 4)], [W, ell(108, 73, 6)], ['#93c5fd', curve([82, 112], [90, 92], [104, 82]), { w: 5 }]]);
  const ban = ring(120, 104, 68, '#fff', 22) + ring(120, 104, 68, INK, 15) + ring(120, 104, 68, RED, 10) + raw('M72 56L168 152', INK, 15) + raw('M72 56L168 152', RED, 10);
  const layers = [['cp', capd], ['bn', ban], txt('NO CAP', 'bungee', 36, { cy: 206, fill: W, sh: [3, 4] })];
  const css = K('bn', '0%{transform:scale(1.18);opacity:0}16%{transform:scale(.94);opacity:1}24%,84%{transform:scale(1);opacity:1}100%{transform:scale(1);opacity:0}') + A('bn', '$bn 2.8s ease-in infinite', [120, 104]) + K('cp', '0%,14%,100%{transform:rotate(0deg)}18%{transform:rotate(-5deg)}24%{transform:rotate(4deg)}30%{transform:rotate(0deg)}') + A('cp', '$cp 2.8s ease-out infinite', [120, 122]);
  add('no-cap', 'No cap', 'jeune', 'cool', ['no cap', 'sans mentir', 'je te jure', 'wallah', 'sérieux', 'pour de vrai', 'je mens pas', 'la vérité'], layers, css);
}
{ // CHEH : le renard à lunettes se moque, le mot se balance
  const fox = ink(at(head('renard', 'cool'), 120, 70, 0.5));
  const layers = [['w', txt('CHEH', 'anton', 78, { cy: 154, fill: '#fde047', sh: [4, 5], maxW: 170 })], ['fx', fox], txt('bien fait', 'caveat', 30, { cy: 214, fill: W })];
  const css = K('sw', '0%,100%{transform:rotate(-6deg)}50%{transform:rotate(6deg)}') + A('w', '$sw 1s ease-in-out infinite', [120, 154]) + K('fx', '0%,100%{transform:translateY(0) rotate(5deg)}50%{transform:translateY(-5px) rotate(-5deg)}') + A('fx', '$fx 1s ease-in-out infinite', [120, 96]);
  add('cheh', 'Cheh', 'jeune', 'defi', ['cheh', 'bien fait', 'tant pis pour toi', 'tu l’as cherché', 'karma', 'dans tes dents', 'ça t’apprendra'], layers, css);
}
{ // SLAY : le mot scintille sous sa couronne
  const tw = twinkles([[36, 70, 11, W], [204, 62, 9], [28, 150, 8], [210, 148, 11, W], [120, 196, 8, '#f0abfc']]);
  const layers = [['w', txt('Slay', 'pacifico', 76, { cy: 124, fill: '#f9a8d4', sh: [3, 4], shCol: '#9d174d', maxW: 170 })], ['cr', ink(crown(120, 48, 1))], ...tw.layers];
  const css = K('sl', '0%,100%{transform:rotate(-4deg) scale(1)}50%{transform:rotate(3deg) scale(1.06)}') + A('w', '$sl 1.6s ease-in-out infinite', [120, 124]) + K('cr', '0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}') + A('cr', '$cr 1.6s ease-in-out infinite', [120, 48]) + tw.css;
  add('slay', 'Slay', 'jeune', 'fierte', ['slay', 'reine', 'queen', 'trop belle', 'tu gères', 'iconique', 'la star', 'quelle allure'], layers, css);
}
{ // DINGUERIE : les flammes dansent sous le mot
  const fl = [[52, 0], [86, 1], [120, 0], [154, 1], [188, 0]]; const flame = (x, big) => { const h = big ? 62 : 48, w = 15; return [[ORANGE, blob([x, 196 - h], [x + w, 196 - h * 0.45], [x + w * 0.8, 196], [x - w * 0.8, 196], [x - w, 196 - h * 0.45])], [SUN, blob([x, 196 - h * 0.55], [x + w * 0.5, 196 - h * 0.25], [x + w * 0.4, 194], [x - w * 0.4, 194], [x - w * 0.5, 196 - h * 0.25])]]; };
  const layers = [...fl.map(([x, b], i) => ['f' + i, ink(flame(x, !b))]), ['w', txt('DINGUERIE', 'anton', 46, { cy: 96, fill: W, sh: [3, 4], shCol: RED })], txt('c’est une', 'caveat', 28, { cy: 46, fill: '#fed7aa' })];
  const css = K('fa', '0%,100%{transform:scale(1,1) skewX(0deg)}30%{transform:scale(.92,1.18) skewX(-5deg)}65%{transform:scale(1.06,.86) skewX(5deg)}') + fl.map(([x], i) => A('f' + i, `$fa ${f1(0.7 + (i % 3) * 0.12)}s ease-in-out ${f1(i * 0.13)}s infinite`, [x, 196])).join('') + K('wd', '0%,100%{transform:scale(1) rotate(-2deg)}50%{transform:scale(1.05) rotate(2deg)}') + A('w', '$wd .9s ease-in-out infinite', [120, 96]);
  add('dinguerie', 'Dinguerie', 'jeune', 'surprise', ['dinguerie', 'c’est une dinguerie', 'incroyable', 'de fou', 'truc de malade', 'wtf', 'c’est chaud', 'pas possible'], layers, css);
}
{ // EN PLS : le chien est allongé, les étoiles tournent
  const dog = ink(at([...body('chien', 'bas'), ...head('chien', 'fatigue').slice(0, -2)], 112, 128, 0.62, { rot: -90 }));
  const stars = [0, 1, 2].map((i) => g('o' + i, ink([[SUN, star(60, 66, 9, 4, 5)]], { white: 6, sw: 2 }))).join('');
  const layers = [ink([['#64748b', line([30, 158], [210, 158]), { w: 7 }]]), ['dg', dog], stars, txt('EN PLS', 'bungee', 40, { cy: 202, fill: '#fca5a5', sh: [3, 4], shCol: '#7f1d1d' })];
  const css = K('or', '0%{transform:translate(0px,0px)}25%{transform:translate(18px,-12px)}50%{transform:translate(36px,0px)}75%{transform:translate(18px,10px)}100%{transform:translate(0px,0px)}') + [0, 1, 2].map((i) => `.$o${i}{animation:$or 1.5s linear ${f1(-i * 0.5)}s infinite}`).join('') + K('pl', '0%,100%{transform:scale(1,1)}50%{transform:scale(1.02,.95)}') + A('dg', '$pl 2.2s ease-in-out infinite', [120, 158]);
  add('en-pls', 'En PLS', 'jeune', 'fatigue', ['en pls', 'je suis en pls', 'au bout de ma vie', 'épuisé', 'k.o.', 'je suis mort', 'plus de batterie', 'achevé'], layers, css);
}
{ // ÇA DIT QUOI : la bulle tape ses trois points
  const bubble = ink([[W, rect(40, 40, 160, 92, 34)], [W, poly([160, 124], [184, 164], [128, 128], 4)]]);
  const dots = [86, 120, 154].map((x, i) => g('d' + i, `<circle cx="${x}" cy="86" r="11" fill="${[PINK, VIO, BLUE][i]}"/>`)).join('');
  const layers = [['b', bubble + dots], txt('ÇA DIT QUOI ?', 'bungee', 27, { cy: 194, fill: SUN, sh: [3, 4], shCol: ORANGE })];
  const css = K('dt', '0%,60%,100%{transform:translateY(0);opacity:.55}30%{transform:translateY(-10px);opacity:1}') + [86, 120, 154].map((x, i) => A('d' + i, `$dt 1.2s ease-in-out ${f1(i * 0.18)}s infinite`, [x, 86])).join('') + BOB('bb', 4) + A('b', '$bb 2.4s ease-in-out infinite', [120, 90]);
  add('ca-dit-quoi', 'Ça dit quoi ?', 'jeune', 'salut', ['ça dit quoi', 'quoi de neuf', 'tu fais quoi', 'des nouvelles', 'ça raconte quoi', 'bien ou bien', 'alors'], layers, css);
}
