// LE SOCLE « FAIT MAIN » (#24016) : le texte, l'heure, la position et le direct des vingt et un packs dessinés à la
// main, dans leur vocabulaire — le pinceau et la plume de `fait-main/kit.mjs`, les gribouillis de
// `fait-main/doodles.mjs`, le tremblé image par image (`boil`), la découpe blanche (`cut`), le lavis de couleur, les
// papiers déchirés, post-it, tampons et bulles — et l'emblème du pack, dessiné au pinceau.
import { INK, R, blobD, circ, dots, heartPts, starPts, torn } from '../../fait-main/kit.mjs';
import { DOODLES, P, RAW, S, wash } from '../../fait-main/doodles.mjs';
import { line, svgDoc } from '../kit.mjs';

const FILTERS =
  [1, 2, 3].map((k) => `<filter id="b${k}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".04" numOctaves="2" seed="${k * 7}"></feTurbulence><feDisplacementMap in="SourceGraphic" scale="3.6" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap></filter>`).join('') +
  [1, 2, 3].map((k) => `<filter id="s${k}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="${k * 5 + 40}"></feTurbulence><feDisplacementMap in="SourceGraphic" scale="6.5" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap></filter>`).join('') +
  '<filter id="cut" filterUnits="userSpaceOnUse" x="-12" y="-12" width="264" height="264"><feMorphology in="SourceAlpha" operator="dilate" radius="4.2" result="g"></feMorphology><feGaussianBlur in="g" stdDeviation="1.3" result="s"></feGaussianBlur><feComponentTransfer in="s" result="c"><feFuncA type="linear" slope="6" intercept="-1"/></feComponentTransfer><feFlood flood-color="#fff"></feFlood><feComposite in2="c" operator="in" result="p"></feComposite><feGaussianBlur in="c" stdDeviation="2.6" result="h"></feGaussianBlur><feOffset in="h" dy="2.6" result="d"></feOffset><feFlood flood-color="#1c1941" flood-opacity=".28"></feFlood><feComposite in2="d" operator="in" result="sh"></feComposite><feMerge><feMergeNode in="sh"></feMergeNode><feMergeNode in="p"></feMergeNode><feMergeNode in="SourceGraphic"></feMergeNode></feMerge></filter>';

/** Le mouvement du fait main : boucle de 2,25 s, tremblé de trois images (`fait-main/kit.mjs`). */
const CSS =
  '@keyframes boil{0%{filter:url(#b1)}33.34%{filter:url(#b2)}66.67%{filter:url(#b3)}}@keyframes boil2{0%{filter:url(#s1)}33.34%{filter:url(#s2)}66.67%{filter:url(#s3)}}' +
  '@keyframes flt{0%,100%{transform:translateY(3px)}50%{transform:translateY(-4px)}}@keyframes wob{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}' +
  '@keyframes twk{0%,100%{opacity:.25;transform:scale(.6)}50%{opacity:1;transform:scale(1.1)}}@keyframes beat{0%,50%,100%{transform:scale(1)}12%{transform:scale(1.14)}24%{transform:scale(1)}36%{transform:scale(1.08)}}' +
  '@keyframes spin{to{transform:rotate(360deg)}}@keyframes shk{0%,100%{transform:translate(0,0) rotate(0)}20%{transform:translate(-3px,1px) rotate(-1.5deg)}40%{transform:translate(3px,-1px) rotate(1.5deg)}60%{transform:translate(-2px,-1px)}80%{transform:translate(2px,1px)}}' +
  '@keyframes fall{0%{transform:translateY(-10px);opacity:0}20%{opacity:1}100%{transform:translateY(22px);opacity:0}}@keyframes dash{to{stroke-dashoffset:-28}}' +
  '.boil{animation:boil .375s steps(1) infinite}.boil2{animation:boil2 .375s steps(1) infinite}.flt{animation:flt 2.25s ease-in-out infinite}' +
  '.wob{animation:wob 1.125s ease-in-out infinite;transform-origin:120px 120px}.twk{animation:twk 1.125s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 50%}' +
  '.beat{animation:beat 1.125s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 60%}.spin{animation:spin 2.25s linear infinite;transform-origin:120px 120px}' +
  '.shk{animation:shk .75s linear infinite;transform-origin:120px 120px}.fall{animation:fall 1.125s ease-in infinite}.dash{animation:dash 1.125s linear infinite}';

const doc = (body) => svgDoc({ viewBox: '-12 -12 264 264', css: CSS, defs: FILTERS, body: `<g filter="url(#cut)">${body}</g>` });
const tape = (x, y, rot, c = '#ffe27a') => `<rect x="${x - 22}" y="${y - 8}" width="44" height="16" fill="${c}" opacity=".85" transform="rotate(${rot} ${x} ${y})"/>`;

/** Une ligne écrite à la main, en tracé, posée et penchée : la ligne de donnée que le relevé lit. */
const hand = (t, text, font, size, { cx = 120, cy = 120, maxW = 160, rot = 0, fill = INK } = {}) =>
  `<g transform="rotate(${rot} ${cx} ${cy})"><g class="boil"><path data-t="${t}" d="${line(text, font, size, { x: cx, cy, maxW }).d}" fill="${fill}"/></g></g>`;

/** L'emblème du pack, un gribouillis du fait main, réduit et posé dans un coin. */
function emblem(p, x, y, s, rnd) {
  const key = p.emblem;
  const doodle = DOODLES.find((d) => d[0] === key);
  const art = doodle !== undefined ? doodle[7](rnd) : EMBLEMS[key](rnd, p);
  return `<g transform="translate(${x} ${y}) scale(${s}) translate(-120 -120)"><g class="boil">${art}</g></g>`;
}

/** Les emblèmes que les gribouillis n'ont pas : un cœur, deux cœurs, un visage. */
const EMBLEMS = {
  coeur: () => `<g class="beat">${RAW(heartPts(120, 116, 4.2, { from: 0.02, to: 1.05 }), { w: 13, c: '#e03131' })}</g>`,
  'deux-coeurs': () => `<g class="beat">${RAW(heartPts(98, 112, 3.2, { from: 0.02, to: 1.04 }), { w: 11, c: '#e03131' })}</g>${RAW(heartPts(146, 126, 2.6, { from: 0.02, to: 1.04 }), { w: 10, c: '#d6336c' })}`,
  rire: (r) => `${S(circ(120, 122, 72, r, { wob: 0.04 }), { w: 7 })}${S([[90, 104], [100, 96], [110, 104]], { w: 6 })}${S([[130, 104], [140, 96], [150, 104]], { w: 6 })}${S([[86, 134], [120, 170], [154, 134], [86, 134]], { w: 6 })}`,
  boude: (r) => `${S(circ(120, 122, 72, r, { wob: 0.04 }), { w: 7 })}${RAW([[84, 100], [108, 108]], { w: 6.5 })}${RAW([[156, 100], [132, 108]], { w: 6.5 })}${S([[100, 158], [120, 148], [140, 158]], { w: 6.5 })}`,
  aie: (r) => `${S(circ(120, 122, 72, r, { wob: 0.04 }), { w: 7 })}${RAW([[86, 96], [106, 112], [86, 120]], { w: 6 })}${RAW([[154, 96], [134, 112], [154, 120]], { w: 6 })}${S(circ(120, 156, 12, r, { sy: 1.2 }), { w: 5 })}`,
  amis: (r) => `${S(circ(92, 118, 44, r, { wob: 0.05 }), { w: 6.5 })}${S(circ(156, 126, 40, r, { wob: 0.05 }), { w: 6.5 })}${S([[74, 130], [92, 146], [110, 130]], { w: 5 })}${S([[140, 138], [156, 152], [172, 138]], { w: 5 })}${RAW([[80, 108], [80, 112]], { w: 6 })}${RAW([[104, 108], [104, 112]], { w: 6 })}${RAW([[146, 116], [146, 120]], { w: 6 })}${RAW([[166, 116], [166, 120]], { w: 6 })}`,
  tag: (r) => `${dots(r, 14, 120, 120, 90, 80, '#22d3ee')}${RAW(starPts(120, 120, 58), { w: 9, c: '#7048e8' })}`,
  calendrier: (r) => `${P(torn(64, 60, 112, 122, r, 2, 9), '#fffdf3')}${RAW([[64, 92], [176, 92]], { w: 5 })}${[88, 152].map((x) => RAW([[x, 48], [x, 70]], { w: 6 })).join('')}${RAW([[96, 128], [144, 128]], { w: 5 })}${RAW([[96, 150], [128, 150]], { w: 5 })}`,
};

/* ---------- le texte ---------- */
const TEXTE = {
  postit(p, rnd) {
    const [a] = p.tints;
    return `<g class="wob"><g class="boil2">${P(torn(22, 44, 196, 152, rnd, 1.4, 12), a)}</g>${tape(120, 46, -4)}${hand(0, p.texte, p.font, 44, { cy: 118, maxW: 178, rot: -3 })}</g>${emblem(p, 200, 196, 0.3, rnd)}`;
  },
  dechire(p, rnd) {
    const [a, b] = p.tints;
    return `${wash(rnd, a, b, { cx: 120, cy: 118, rx: 92, ry: 72 })}<g class="flt"><g class="boil">${P(torn(22, 72, 196, 96, rnd, 2.6, 8), '#fffdf3', `stroke="${INK}" stroke-opacity=".12" stroke-width="1.2"`)}</g>${hand(0, p.texte, p.font, 42, { cy: 120, maxW: 172, rot: 2 })}</g>${emblem(p, 44, 52, 0.3, rnd)}`;
  },
  tampon(p, rnd) {
    const c = p.ink;
    return `<g class="wob"><g class="boil"><rect x="30" y="66" width="180" height="108" rx="8" fill="#fffdf3" stroke="${c}" stroke-width="7" transform="rotate(-6 120 120)"/><rect x="42" y="78" width="156" height="84" rx="4" fill="none" stroke="${c}" stroke-width="3" transform="rotate(-6 120 120)"/></g>${hand(0, p.texte, p.font, 36, { cy: 122, maxW: 150, rot: -6, fill: c })}</g>${emblem(p, 202, 48, 0.28, rnd)}`;
  },
  tag(p, rnd) {
    const [a, b] = p.tints;
    return `${dots(rnd, 16, 120, 120, 100, 86, b)}<g class="boil2">${P(blobD(120, 120, 98, 66, rnd, 0.16, 11), a)}</g><g class="flt">${hand(0, p.texte, p.font, 52, { cy: 120, maxW: 178, rot: -8, fill: p.ink })}</g>${emblem(p, 198, 198, 0.28, rnd)}`;
  },
  explosion(p, rnd) {
    const [a] = p.tints;
    const burst = Array.from({ length: 24 }, (_, k) => { const ang = (k / 24) * Math.PI * 2; const rr = k % 2 ? 66 : 100; return [120 + Math.cos(ang) * rr, 120 + Math.sin(ang) * rr * 0.86]; });
    return `<g class="shk"><g class="boil">${P(`M${burst.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`, a, `stroke="${INK}" stroke-width="6" stroke-linejoin="round"`)}</g>${hand(0, p.texte, p.font, 40, { cy: 122, maxW: 128, rot: -6, fill: p.ink })}</g>`;
  },
  bulle(p, rnd) {
    const [a] = p.tints;
    return `<g class="flt"><g class="boil">${P(blobD(120, 108, 96, 64, rnd, 0.06, 12), '#fffdf3', `stroke="${INK}" stroke-width="6"`)}${RAW([[74, 160], [62, 196], [100, 166]], { w: 6 })}</g>${hand(0, p.texte, p.font, 40, { cy: 110, maxW: 160, rot: -2 })}</g><g class="boil2">${P(blobD(198, 190, 26, 20, rnd, 0.2), a, 'opacity=".8"')}</g>${emblem(p, 198, 190, 0.26, rnd)}`;
  },
};

/* ---------- l'heure ---------- */
const ticks = (cx, cy, r) => Array.from({ length: 12 }, (_, k) => { const ang = (k / 12) * Math.PI * 2; const r0 = r * (k % 3 ? 0.86 : 0.76); return RAW([[cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0], [cx + Math.cos(ang) * r * 0.94, cy + Math.sin(ang) * r * 0.94]], { w: k % 3 ? 2.6 : 4.5, a: 0.8, b: 0.8 }); }).join('');
const handAt = (turn, len, w, cx, cy, c = INK) => { const a = turn * Math.PI * 2 - Math.PI / 2; return RAW([[cx - Math.cos(a) * 7, cy - Math.sin(a) * 7], [cx + Math.cos(a) * len, cy + Math.sin(a) * len]], { w, c, a: 0.95, b: 0.3 }); };
const timeTag = (p, rnd) => `<g class="boil2">${P(torn(70, 160, 142, 54, rnd, 1.8, 9), '#fffdf3', `stroke="${INK}" stroke-opacity=".14" stroke-width="1.2"`)}</g>${hand(0, '18:30', p.font, 38, { cx: 141, cy: 187, maxW: 118, rot: -4 })}`;
const dial = (cx, cy, r, rnd) => `${S(circ(cx, cy, r, rnd, { wob: 0.035 }), { w: 7.5 })}${ticks(cx, cy, r)}${handAt(6.5 / 12, r * 0.52, 8, cx, cy)}${handAt(0.5, r * 0.8, 5.5, cx, cy)}`;
const HEURE = {
  cadran(p, rnd) {
    const [a, b] = p.tints;
    return `${wash(rnd, a, b, { cx: 108, cy: 100, rx: 84, ry: 74 })}<g class="flt"><g class="boil">${dial(104, 92, 62, rnd)}</g><g class="spin" style="transform-origin:104px 92px">${handAt(0, 52, 2.4, 104, 92, '#e03131')}</g><circle cx="104" cy="92" r="5.5" fill="${INK}"/></g>${timeTag(p, rnd)}${emblem(p, 196, 50, 0.3, rnd)}`;
  },
  reveil(p, rnd) {
    const [a] = p.tints;
    const cx = 100;
    const cy = 98;
    return `<g class="shk"><g class="boil">${P(blobD(cx, cy, 58, 56, rnd, 0.05, 12), a, 'opacity=".95"')}${S(circ(cx, cy, 56, rnd, { wob: 0.03 }), { w: 8 })}${P(blobD(cx, cy, 42, 41, rnd, 0.03, 12), '#fffdf3')}${ticks(cx, cy, 42)}${handAt(6.5 / 12, 22, 7, cx, cy)}${handAt(0.5, 34, 5, cx, cy)}${S([[cx - 56, cy - 34], [cx - 48, cy - 58], [cx - 22, cy - 62], [cx - 12, cy - 48]], { w: 7 })}${S([[cx + 56, cy - 34], [cx + 48, cy - 58], [cx + 22, cy - 62], [cx + 12, cy - 48]], { w: 7 })}${RAW([[cx - 34, cy + 50], [cx - 46, cy + 68]], { w: 7 })}${RAW([[cx + 34, cy + 50], [cx + 46, cy + 68]], { w: 7 })}</g></g><g class="twk">${S([[26, 50], [16, 66], [22, 84]], { w: 4 })}${S([[174, 50], [184, 66], [178, 84]], { w: 4 })}</g>${timeTag(p, rnd)}${emblem(p, 204, 120, 0.26, rnd)}`;
  },
  montre(p, rnd) {
    const [a, b] = p.tints;
    const cx = 92;
    const cy = 104;
    return `${wash(rnd, a, b, { cx: 108, cy: 104, rx: 86, ry: 76 })}<g class="flt"><g class="boil">${P('M70 22L114 22L120 62L64 62Z', p.ink)}${P('M64 146L120 146L114 186L70 186Z', p.ink)}${P(blobD(cx, cy, 48, 48, rnd, 0.03, 12), '#fffdf3')}${S(circ(cx, cy, 48, rnd, { wob: 0.03 }), { w: 8 })}${ticks(cx, cy, 46)}${handAt(6.5 / 12, 24, 7, cx, cy)}${handAt(0.5, 36, 5, cx, cy)}${RAW([[142, 96], [150, 96], [150, 112], [142, 112]], { w: 5 })}</g><circle cx="${cx}" cy="${cy}" r="4.5" fill="${INK}"/></g>${timeTag(p, rnd)}${emblem(p, 196, 52, 0.3, rnd)}`;
  },
};

/* ---------- la position ---------- */
const placeTag = (p, rnd, x = 58, y = 150) => `<g class="boil2">${P(torn(x, y, 164, 58, rnd, 2, 9), '#fffdf3', `stroke="${INK}" stroke-opacity=".14" stroke-width="1.2"`)}</g>${tape(x + 138, y, 18, p.tints[1])}${hand(0, 'Paris', p.font, 40, { cx: x + 82, cy: y + 29, maxW: 140, rot: -3 })}`;
const POSITION = {
  epingle(p, rnd) {
    const [a, b] = p.tints;
    const pin = [[78, 162], [52, 118], [44, 88], [56, 60], [78, 50], [100, 60], [112, 88], [104, 118], [78, 162]];
    return `${wash(rnd, a, b, { cx: 120, cy: 128, rx: 96, ry: 70 })}<g class="flt"><g class="boil">${P(blobD(78, 86, 30, 32, rnd, 0.05, 10), '#ff6b6b')}${S(pin, { w: 7, c: '#c92a2a' })}${P(blobD(78, 86, 11, 11, rnd, 0.05, 8), '#fffdf3')}</g></g>${placeTag(p, rnd)}${emblem(p, 176, 76, 0.4, rnd)}`;
  },
  carte(p, rnd) {
    const [a, b] = p.tints;
    const folds = [[34, 40], [86, 54], [138, 40], [190, 54]];
    return `<g class="flt"><g class="boil2">${P('M34 40L86 54L138 40L190 54L190 150L138 136L86 150L34 136Z', a)}</g><g class="boil">${S([...folds, [190, 150], [138, 136], [86, 150], [34, 136], [34, 40]], { w: 5 })}${RAW([[86, 54], [86, 150]], { w: 3 })}${RAW([[138, 40], [138, 136]], { w: 3 })}${RAW([[60, 120], [84, 100], [110, 112], [132, 86]], { w: 3.4, c: b === '#fffdf3' ? INK : '#e8590c' })}${RAW([[140, 74], [160, 94]], { w: 7, c: '#e03131' })}${RAW([[160, 74], [140, 94]], { w: 7, c: '#e03131' })}</g></g>${placeTag(p, rnd, 46, 156)}${emblem(p, 212, 112, 0.26, rnd)}`;
  },
  panneau(p, rnd) {
    const [a, b] = p.tints;
    return `${wash(rnd, a, b, { cx: 120, cy: 116, rx: 92, ry: 80 })}<g class="flt"><g class="boil">${RAW([[64, 30], [64, 150]], { w: 8 })}${P('M70 38L170 38L190 56L170 74L70 74Z', '#fffdf3', `stroke="${INK}" stroke-width="5" stroke-linejoin="round"`)}${P('M58 84L30 84L14 100L30 116L58 116Z', p.tints[1], `stroke="${INK}" stroke-width="5" stroke-linejoin="round"`)}</g></g>${placeTag(p, rnd)}${emblem(p, 126, 56, 0.24, rnd)}`;
  },
};

/* ---------- le compte à rebours ---------- */
const REBOURS = {
  calendrier(p, rnd) {
    const [a] = p.tints;
    return `<g class="wob"><g class="boil2">${P(torn(52, 52, 136, 150, rnd, 1.6, 10), '#fffdf3', `stroke="${INK}" stroke-opacity=".14" stroke-width="1.2"`)}</g><g class="boil">${P(torn(52, 52, 136, 40, rnd, 1.2, 10), a)}${[86, 154].map((x) => RAW([[x, 38], [x, 62]], { w: 7 })).join('')}</g>${hand(0, 'J-3', p.font, 62, { cy: 138, maxW: 112, rot: -4, fill: p.ink })}</g>${emblem(p, 200, 192, 0.3, rnd)}<g class="twk">${RAW(starPts(34, 60, 12), { w: 3.6, c: p.ink })}</g>`;
  },
  sablier(p, rnd) {
    const [a, b] = p.tints;
    return `${wash(rnd, a, b, { cx: 120, cy: 120, rx: 94, ry: 84 })}<g class="wob"><g class="boil">${RAW([[30, 40], [98, 40]], { w: 8 })}${RAW([[30, 196], [98, 196]], { w: 8 })}${S([[38, 44], [46, 88], [64, 116], [46, 146], [38, 192]], { w: 6 })}${S([[90, 44], [82, 88], [64, 116], [82, 146], [90, 192]], { w: 6 })}${P('M50 90L78 90L64 112Z', p.ink)}${P('M48 188L80 188L64 162Z', p.ink)}</g></g><g class="fall">${RAW([[64, 118], [64, 130]], { w: 3, c: p.ink })}</g><g class="boil2">${P(torn(106, 72, 118, 96, rnd, 1.6, 9), '#fffdf3', `stroke="${INK}" stroke-opacity=".14" stroke-width="1.2"`)}</g>${hand(0, 'J-3', p.font, 56, { cx: 165, cy: 120, maxW: 96, rot: -4, fill: p.ink })}${emblem(p, 196, 196, 0.28, rnd)}`;
  },
};

/* ---------- le trajet ---------- */
function trajet(p, rnd) {
  const [a, b] = p.tints;
  const road = [[36, 186], [70, 150], [120, 164], [168, 120], [200, 70]];
  return `${wash(rnd, a, b, { cx: 120, cy: 120, rx: 96, ry: 84 })}<g class="boil">${S(road, { w: 5, c: INK })}</g><path class="dash" d="M36 186C60 160 92 152 120 164S170 130 200 70" fill="none" stroke="#fffdf3" stroke-width="3" stroke-dasharray="9 5"/><g class="boil">${P(blobD(36, 186, 9, 9, rnd, 0.05, 8), '#ff6b6b')}</g>${emblem(p, 196, 70, 0.42, rnd)}<g class="boil2">${P(torn(30, 62, 120, 56, rnd, 1.8, 9), '#fffdf3', `stroke="${INK}" stroke-opacity=".14" stroke-width="1.2"`)}</g>${hand(0, '2,4 km', p.font, 34, { cx: 90, cy: 91, maxW: 104, rot: -5 })}`;
}

const drawn = (kind) => (p) => {
  const rnd = R(p.seed);
  const art =
    kind === 'texte' ? TEXTE[p.paper](p, rnd) : kind === 'heure' ? HEURE[p.clock ?? 'cadran'](p, rnd) : kind === 'position' ? POSITION[p.place ?? 'epingle'](p, rnd) : kind === 'rebours' ? REBOURS[p.countdown ?? 'calendrier'](p, rnd) : trajet(p, rnd);
  return doc(art);
};

export const FAIT_MAIN = { texte: drawn('texte'), heure: drawn('heure'), position: drawn('position'), rebours: drawn('rebours'), trajet: drawn('trajet') };
