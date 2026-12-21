// LE SOCLE DES INSTANTS NETS (#24016) : le texte, l'heure, la position et le direct des treize packs d'Instants, dans
// leur vocabulaire — la découpe d'autocollant (ombre nette, liseré blanc), les habillages bulle, widget, pilule,
// calendrier et panneau, la palette dégradée, les pictogrammes, les polices Baloo et Quicksand, le mouvement « mm ».
import { INK, dieCut, icon, linear, svgDoc, textPath } from '../kit.mjs';

const GREY = '#5b5880';
/** La palette des Instants nets (`nets/kit.mjs`). */
export const PAL = [
  { a: '#7c3aed', b: '#ec4899', deep: '#4c1d95', soft: '#f3e8ff' },
  { a: '#2563eb', b: '#22d3ee', deep: '#1e3a8a', soft: '#dbeafe' },
  { a: '#f97316', b: '#fbbf24', deep: '#9a3412', soft: '#ffedd5' },
  { a: '#059669', b: '#34d399', deep: '#064e3b', soft: '#d1fae5' },
  { a: '#e11d48', b: '#fb923c', deep: '#881337', soft: '#ffe4e6' },
  { a: '#4338ca', b: '#0ea5e9', deep: '#1e1b4b', soft: '#e0e7ff' },
  { a: '#db2777', b: '#f59e0b', deep: '#831843', soft: '#fce7f3' },
  { a: '#0d9488', b: '#84cc16', deep: '#134e4a', soft: '#ccfbf1' },
];

/** Les mouvements des Instants nets, tels que les dessins du pack les portent. */
const MOTION = {
  mF: '@keyframes mF{0%,100%{transform:translateY(0) rotate(-1deg)}50%{transform:translateY(-6px) rotate(1deg)}}',
  mH: '@keyframes mH{0%,100%{transform:translateY(0)}30%{transform:translateY(-10px)}50%{transform:translateY(0)}65%{transform:translateY(-4px)}80%{transform:translateY(0)}}',
  mW: '@keyframes mW{0%,100%{transform:rotate(-3.5deg)}50%{transform:rotate(3.5deg)}}',
  mB: '@keyframes mB{0%,100%{transform:scale(1)}14%{transform:scale(1.06)}28%{transform:scale(.98)}42%{transform:scale(1.03)}56%{transform:scale(1)}}',
  mD: '@keyframes mD{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(4px) rotate(-2deg)}}',
  mR: '@keyframes mR{0%,100%{transform:scale(1)}50%{transform:scale(1.035)}}',
  mS: '@keyframes mS{0%,100%{transform:translateX(0) rotate(0)}20%{transform:translateX(-3px) rotate(-1.5deg)}40%{transform:translateX(3px) rotate(1.5deg)}60%{transform:translateX(-2px) rotate(-1deg)}80%{transform:translateX(2px) rotate(1deg)}}',
};
const DURATION = { mF: '3.6s', mH: '2.2s', mW: '2.6s', mB: '1.8s', mD: '4.2s', mR: '4s', mS: '.9s' };
const css = (motion, extra = '') =>
  `${MOTION[motion]}.mm{transform-box:view-box;transform-origin:50% 55%;animation:${motion} ${DURATION[motion]} ease-in-out infinite}${extra}`;
const TWINKLE = '@keyframes tw{0%,100%{opacity:.35;transform:scale(.7)}50%{opacity:1;transform:scale(1.1)}}.tw{transform-box:fill-box;transform-origin:50% 50%;animation:tw 1.8s ease-in-out infinite}.tw2{animation-delay:-.9s}';

const sparkle = (cx, cy, r, color, cls = 'tw') => `<path class="${cls}" d="M${cx} ${cy - r}Q${cx + r * 0.28} ${cy - r * 0.28} ${cx + r} ${cy}Q${cx + r * 0.28} ${cy + r * 0.28} ${cx} ${cy + r}Q${cx - r * 0.28} ${cy + r * 0.28} ${cx - r} ${cy}Q${cx - r * 0.28} ${cy - r * 0.28} ${cx} ${cy - r}Z" fill="${color}"/>`;


const HOLO = '<linearGradient id="gH" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a5f3fc"/><stop offset=".28" stop-color="#c4b5fd"/><stop offset=".55" stop-color="#f9a8d4"/><stop offset=".8" stop-color="#fde68a"/><stop offset="1" stop-color="#a7f3d0"/></linearGradient>';
const NIGHT = '<linearGradient id="gN" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#241457"/><stop offset="1" stop-color="#0b0a24"/></linearGradient>';
const NEON = ['#f0abfc', '#67e8f9', '#fde047', '#86efac', '#fda4af', '#93c5fd', '#fdba74', '#bef264'];
const GLOW = '@keyframes gl{0%,100%{opacity:1}46%{opacity:1}50%{opacity:.55}54%{opacity:1}}.gl{animation:gl 2.4s linear infinite}';

/** Le texte en badge : une pastille souple au dégradé du pack, la phrase en blanc. */
function texteBadge(p) {
  const c = PAL[p.pal];
  const blob = 'M120 46C168 40 214 62 216 110C218 160 178 196 120 194C62 196 22 162 24 112C26 64 72 40 120 46Z';
  const art = `<path d="${blob}" fill="url(#gA)"/><path d="M60 70C88 54 150 52 182 70" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".35"/>${icon(p.icon, 120, 84, 24, '#fff')}${textPath(0, p.texte, 'baloo2-800', 38, { cy: 128, maxW: 164, fill: '#fff' })}${textPath(1, p.label, 'quicksand-700', 13, { cy: 166, maxW: 130, fill: '#fff' }, 'opacity=".9"')}`;
  return svgDoc({ css: css(p.motion, TWINKLE), defs: linear('gA', c.a, c.b), body: `<g class="mm">${dieCut(`<path d="${blob}"/>`, art, p.tilt)}${sparkle(206, 50, 9, c.b)}${sparkle(34, 196, 6, c.a, 'tw tw2')}</g>` });
}

/** Le texte au néon : un écran de nuit, la phrase en tube lumineux qui grésille. */
function texteNeon(p) {
  const n = NEON[p.pal];
  const tile = '<rect x="22" y="58" width="196" height="124" rx="30"/>';
  const glow = (t, extra) => `${textPath(t, p.texte, 'tilt-neon', 36, { cy: 122, maxW: 164, fill: n }, extra)}`;
  const art = `<rect x="22" y="58" width="196" height="124" rx="30" fill="url(#gN)"/><rect x="32" y="68" width="176" height="104" rx="22" fill="none" stroke="${n}" stroke-width="2" opacity=".45"/><g class="gl">${glow(0, '')}</g>${textPath(1, p.label, 'quicksand-700', 12, { cy: 158, maxW: 140, fill: '#fff' }, 'opacity=".7"')}`;
  return svgDoc({ css: css(p.motion, GLOW), defs: NIGHT, body: `<g class="mm">${dieCut(tile, art, p.tilt)}</g>` });
}

/** Le texte holographique : un écusson nacré, la phrase en encre du pack. */
function texteHolo(p) {
  const c = PAL[p.pal];
  const shield = 'M120 40L196 62Q206 66 204 78Q198 150 120 200Q42 150 36 78Q34 66 44 62Z';
  const art = `<path d="${shield}" fill="url(#gH)"/><path d="M120 54L184 72Q190 74 190 82Q184 140 120 182Q56 140 50 82Q50 74 56 72Z" fill="#fff" opacity=".35"/>${icon(p.icon, 120, 80, 22, c.deep)}${textPath(0, p.texte, 'baloo2-800', 30, { cy: 120, maxW: 136, fill: c.deep })}${textPath(1, p.label, 'quicksand-700', 12, { cy: 152, maxW: 100, fill: c.deep }, 'opacity=".8"')}`;
  return svgDoc({ css: css(p.motion, TWINKLE), defs: HOLO, body: `<g class="mm">${dieCut(`<path d="${shield}"/>`, art, p.tilt)}${sparkle(206, 58, 9, c.b)}${sparkle(36, 182, 7, c.a, 'tw tw2')}</g>` });
}

/** L'heure en afficheur : un boîtier sombre, les chiffres lumineux à la couleur du pack. */
function heureLed(p) {
  const n = NEON[p.pal];
  const c = PAL[p.pal];
  const box = '<rect x="20" y="66" width="200" height="112" rx="24"/>';
  const art = `<rect x="20" y="66" width="200" height="112" rx="24" fill="#16122e"/><rect x="32" y="78" width="176" height="74" rx="12" fill="#0b0a24"/>${textPath(0, '88:88', 'orbitron-800', 44, { cy: 115, maxW: 150, fill: n }, 'opacity=".08"')}<g class="gl">${textPath(1, '18:30', 'orbitron-800', 44, { cy: 115, maxW: 150, fill: n })}</g><circle cx="46" cy="164" r="4" fill="${c.b}"/>${textPath(2, p.heureLabel, 'quicksand-700', 11, { x: 56, cy: 164, anchor: 'start', maxW: 140, fill: '#fff' }, 'opacity=".8"')}`;
  return svgDoc({ css: css(p.motion, GLOW), body: `<g class="mm">${dieCut(box, art, p.tilt)}</g>` });
}

/** L'heure en anneau : la journée qui se remplit autour de l'heure. */
function heureAnneau(p) {
  const c = PAL[p.pal];
  const art = `<circle cx="120" cy="120" r="86" fill="#fff"/><circle cx="120" cy="120" r="70" fill="none" stroke="${c.soft}" stroke-width="16"/><path d="M120 50A70 70 0 1 1 52.4 138.1" fill="none" stroke="url(#gA)" stroke-width="16" stroke-linecap="round"/>${icon('clock', 120, 84, 20, c.deep)}${textPath(0, '18:30', 'baloo2-800', 40, { cy: 122, maxW: 110, fill: INK })}${textPath(1, p.heureLabel, 'quicksand-700', 11, { cy: 152, maxW: 96, fill: c.deep })}`;
  return svgDoc({ css: css(p.motion), defs: linear('gA', c.a, c.b), body: `<g class="mm">${dieCut('<circle cx="120" cy="120" r="86"/>', art, 0)}</g>` });
}

/** La position en plaque de rue : l'émail du pack, le liseré blanc, le nom en capitales. */
function positionPlaque(p) {
  const c = PAL[p.pal];
  const plate = '<rect x="18" y="78" width="204" height="86" rx="16"/>';
  const art = `<rect x="18" y="78" width="204" height="86" rx="16" fill="${c.deep}"/><rect x="27" y="87" width="186" height="68" rx="10" fill="none" stroke="#fff" stroke-width="3"/>${textPath(0, p.positionSub, 'quicksand-700', 11, { cy: 103, maxW: 160, fill: '#fff' }, 'opacity=".85"')}${textPath(1, 'Paris', 'bebas-neue', 40, { cy: 130, maxW: 168, fill: '#fff' })}<circle cx="36" cy="121" r="3" fill="#fff" opacity=".6"/><circle cx="204" cy="121" r="3" fill="#fff" opacity=".6"/>`;
  return svgDoc({ css: css(p.motion, TWINKLE), body: `<g class="mm">${dieCut(plate, art, p.tilt)}<g class="tw">${icon('map-pin', 204, 60, 24, c.a)}</g></g>` });
}

/** La position en polaroïd : un paysage au dégradé du pack, le lieu écrit à la main dessous. */
function positionPolaroid(p) {
  const c = PAL[p.pal];
  const frame = '<rect x="50" y="34" width="140" height="172" rx="6"/>';
  const art = `<rect x="50" y="34" width="140" height="172" rx="6" fill="#fff"/><rect x="60" y="44" width="120" height="112" rx="3" fill="url(#gA)"/><circle cx="148" cy="76" r="14" fill="#fff" opacity=".85"/><path d="M60 156L96 112L120 136L140 118L180 156Z" fill="${c.deep}" opacity=".55"/>${icon('map-pin', 92, 92, 30, '#fff')}${textPath(0, 'Paris', 'caveat-700', 30, { cy: 180, maxW: 116, fill: INK })}`;
  return svgDoc({ css: css(p.motion, TWINKLE), defs: linear('gA', c.a, c.b, true), body: `<g class="mm">${dieCut(frame, art, p.tilt + 4)}</g>` });
}

/** Le compte à rebours en tableau d'affichage : les chiffres lumineux du stade. */
function reboursLed(p) {
  const n = NEON[p.pal];
  const c = PAL[p.pal];
  const box = '<rect x="30" y="54" width="180" height="132" rx="24"/>';
  const art = `<rect x="30" y="54" width="180" height="132" rx="24" fill="#16122e"/><path d="M30 78Q30 54 54 54H186Q210 54 210 78V84H30Z" fill="url(#gA)"/>${textPath(0, p.reboursLabel, 'quicksand-700', 12, { cy: 70, maxW: 150, fill: '#fff' })}<g class="gl">${textPath(1, 'J-3', 'orbitron-800', 50, { cy: 130, maxW: 140, fill: n })}</g>${textPath(2, p.reboursSub, 'quicksand-700', 11, { cy: 170, maxW: 150, fill: '#fff' }, 'opacity=".75"')}`;
  return svgDoc({ css: css(p.motion, GLOW), defs: linear('gA', c.a, c.b), body: `<g class="mm">${dieCut(box, art, p.tilt)}</g>` });
}

/** Le texte : une bulle, le pictogramme du pack dans sa pastille, et la phrase en grand. */
function texte(p) {
  const c = PAL[p.pal];
  const bubble = 'M52 60H188Q216 60 216 88V138Q216 166 188 166H96L66 192L72 166H52Q24 166 24 138V88Q24 60 52 60Z';
  const art = `<path d="${bubble}" fill="#fff"/><circle cx="54" cy="90" r="17" fill="url(#gA)"/>${icon(p.icon, 54, 90, 20, '#fff')}${textPath(0, p.label, 'quicksand-700', 13, { x: 80, cy: 90, anchor: 'start', fill: c.deep, maxW: 120 })}${textPath(1, p.texte, 'baloo2-800', 38, { cy: 130, maxW: 170, fill: INK })}`;
  return svgDoc({ css: css(p.motion, TWINKLE), defs: linear('gA', c.a, c.b), body: `<g class="mm">${dieCut(`<path d="${bubble}"/>`, art, p.tilt)}${sparkle(200, 40, 9, c.b)}${sparkle(30, 196, 6, c.a, 'tw tw2')}</g>` });
}

/** L'heure : un widget plein, au dégradé du pack, l'heure en très grand. */
function heure(p) {
  const c = PAL[p.pal];
  const tile = '<rect x="36" y="36" width="168" height="168" rx="38"/>';
  const art = `<rect x="36" y="36" width="168" height="168" rx="38" fill="url(#gA)"/><rect x="36" y="36" width="168" height="84" rx="38" fill="#fff" opacity=".1"/>${icon('clock', 66, 68, 24, '#fff')}${textPath(0, p.heureLabel, 'quicksand-700', 13, { x: 86, cy: 68, anchor: 'start', fill: '#fff', maxW: 104 })}${textPath(1, '18:30', 'baloo2-800', 58, { cy: 124, maxW: 140, fill: '#fff' })}${textPath(2, p.heureSub, 'quicksand-700', 13, { cy: 172, maxW: 140, fill: '#fff' }, 'opacity=".88"')}`;
  return svgDoc({ css: css(p.motion), defs: linear('gA', c.a, c.b), body: `<g class="mm">${dieCut(tile, art, p.tilt)}</g>` });
}

/** La position : une pilule blanche, l'épingle dans sa pastille dégradée, le lieu et sa légende. */
function position(p) {
  const c = PAL[p.pal];
  const pill = '<rect x="16" y="84" width="208" height="74" rx="37"/>';
  const art = `<rect x="16" y="84" width="208" height="74" rx="37" fill="#fff"/><circle cx="54" cy="121" r="27" fill="url(#gA)"/>${icon('map-pin', 54, 121, 30, '#fff')}${textPath(0, 'Paris', 'baloo2-800', 30, { x: 92, cy: 112, anchor: 'start', maxW: 118, fill: INK })}${textPath(1, p.positionSub, 'quicksand-700', 13, { x: 93, cy: 138, anchor: 'start', maxW: 118, fill: c.deep })}`;
  return svgDoc({ css: css(p.motion, TWINKLE), defs: linear('gA', c.a, c.b), body: `<g class="mm">${dieCut(pill, art, -p.tilt - 3)}<g class="tw">${icon(p.icon, 196, 64, 22, c.a)}</g></g>` });
}

/** Le compte à rebours : un calendrier à feuillets, l'en-tête au dégradé du pack, « J-3 » en grand. */
function rebours(p) {
  const c = PAL[p.pal];
  const page = '<rect x="48" y="40" width="144" height="164" rx="24"/>';
  const rings = [92, 148].map((x) => `<rect x="${x - 5}" y="30" width="10" height="24" rx="5" fill="${c.deep}"/>`).join('');
  const art = `<rect x="48" y="40" width="144" height="164" rx="24" fill="#fff"/><path d="M48 64Q48 40 72 40H168Q192 40 192 64V84H48Z" fill="url(#gA)"/>${rings}${textPath(0, p.reboursLabel, 'quicksand-700', 13, { cy: 66, maxW: 120, fill: '#fff' })}${textPath(1, 'J-3', 'baloo2-800', 62, { cy: 134, maxW: 124, fill: INK })}${textPath(2, p.reboursSub, 'quicksand-700', 13, { cy: 182, maxW: 124, fill: GREY })}`;
  return svgDoc({ css: css(p.motion, TWINKLE), defs: linear('gA', c.a, c.b), body: `<g class="mm">${dieCut(page, art, p.tilt)}${sparkle(208, 72, 9, c.b)}${sparkle(30, 170, 7, c.a, 'tw tw2')}</g>` });
}

/** Le trajet : un panneau de route au dégradé du pack, la flèche, la distance qui reste. */
function trajet(p) {
  const c = PAL[p.pal];
  const sign = '<rect x="24" y="62" width="192" height="116" rx="20"/>';
  const art = `<rect x="24" y="62" width="192" height="116" rx="20" fill="url(#gA)"/><rect x="33" y="71" width="174" height="98" rx="13" fill="none" stroke="#fff" stroke-width="3"/>${textPath(0, p.trajetLabel, 'quicksand-700', 13, { x: 120, cy: 90, maxW: 150, fill: '#fff' })}${icon('arrow-bend-up-right', 66, 128, 38, '#fff', 'bold')}${textPath(1, '2,4 km', 'baloo2-800', 40, { x: 92, cy: 128, anchor: 'start', maxW: 104, fill: '#fff' })}${textPath(2, p.trajetSub, 'quicksand-700', 12, { x: 93, cy: 154, anchor: 'start', maxW: 104, fill: '#fff' }, 'opacity=".9"')}`;
  return svgDoc({ css: css(p.motion), defs: linear('gA', c.a, c.b), body: `<g class="mm">${dieCut(sign, art, p.tilt)}</g>` });
}

const SKINS = {
  texte: { bulle: texte, badge: texteBadge, neon: texteNeon, holo: texteHolo },
  heure: { widget: heure, led: heureLed, anneau: heureAnneau },
  position: { pilule: position, plaque: positionPlaque, polaroid: positionPolaroid },
  rebours: { calendrier: rebours, led: reboursLed },
  trajet: { route: trajet },
};
const skinned = (kind, fallback) => (p) => SKINS[kind][p.skins?.[kind] ?? fallback](p);

export const INSTANTS = { texte: skinned('texte', 'bulle'), heure: skinned('heure', 'widget'), position: skinned('position', 'pilule'), rebours: skinned('rebours', 'calendrier'), trajet: skinned('trajet', 'route') };
