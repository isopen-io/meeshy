import { INK, R, T, fit, stroke, circ, heartPts, blobD, torn, dots, starPts, line, spline, uid, esc } from './kit.mjs';
const pick = (a, i) => a[((i % a.length) + a.length) % a.length];
const ascii = (t) => /^[\x20-\x7e]*$/.test(t);
const STREET = [['#fff34d', '#ff2e88'], ['#ff7ac2', '#22d3ee'], ['#5dfdcb', '#7b2ff7'], ['#ffffff', '#ff5a1f'], ['#ffb300', '#2563eb'], ['#c6ff4d', '#111111']];
const P = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;

/* ---------- ornements au pinceau, relatifs au bloc de texte ---------- */
const crown = (x, y, s, c) => stroke([[x - 14 * s, y], [x - 16 * s, y - 14 * s], [x - 7 * s, y - 6 * s], [x, y - 18 * s], [x + 7 * s, y - 6 * s], [x + 16 * s, y - 14 * s], [x + 14 * s, y], [x - 14 * s, y]], { raw: true, w: 4.5 * s, c });
const starlet = (x, y, r, c) => stroke(starPts(x, y, r), { raw: true, w: 3.2, c, a: 0.7, b: 0.7 });
const halo = (x, y, s, c, rnd) => stroke(circ(x, y, 15 * s, rnd, { sy: 0.38, turn: 1.15 }), { w: 3.6, c });
const swoosh = (x0, x1, y, c, w = 9, rnd = () => 0.5) => stroke([[x0, y + 4], [x0 + (x1 - x0) * 0.3, y - 3 + rnd() * 4], [x0 + (x1 - x0) * 0.65, y + 5], [x1, y - 4], [x1 - 26, y + 9], [x0 + (x1 - x0) * 0.45, y + 13]], { w, c, a: 0.5, b: 0.15 });
const arrowR = (x0, x1, y, c) => stroke([[x0, y], [(x0 + x1) / 2, y + 7], [x1, y - 2]], { w: 5, c }) + stroke([[x1 - 14, y - 12], [x1 + 2, y - 2], [x1 - 12, y + 10]], { raw: true, w: 5, c, a: 0.6, b: 0.6 });
const sparks = (pts, c) => pts.map(([x, y, r]) => `<g class="twk">${stroke([[x, y - r], [x, y + r]], { raw: true, w: r * 0.55, c, a: 0.1, b: 0.1 })}${stroke([[x - r, y], [x + r, y]], { raw: true, w: r * 0.55, c, a: 0.1, b: 0.1 })}</g>`).join('');
const drips = (t, rnd, c, out, n = 3) => Array.from({ length: n }, (_, k) => { const x = -t.est / 2 + t.est * (0.12 + 0.76 * ((k + rnd() * 0.6) / n)); const len = 16 + rnd() * 30; const y = t.bottom - t.S * 0.22; return `<g class="drip"><path d="M${x} ${y} v${len}" stroke="${out}" stroke-width="13" stroke-linecap="round"/><path d="M${x} ${y} v${len}" stroke="${c}" stroke-width="6.5" stroke-linecap="round"/></g>`; }).join('');

export const STYLES = {
  /* 1 — TAG : feutre large, contour, coulures, éclaboussures de bombe */
  tag(text, i) {
    const rnd = R(i + 11); const [c1, c2] = pick(STREET, i); const font = ascii(text) ? pick(['Sedgwick Ave Display', 'Permanent Marker', 'Rock Salt', 'Sedgwick Ave Display'], i) : pick(['Sedgwick Ave Display', 'Permanent Marker'], i);
    const t = T(text, { font, size: font === 'Rock Salt' ? 46 : 62, fill: c1, adv: font === 'Rock Salt' ? 0.7 : 0.5 });
    const orn = [crown(-t.est / 2 + 8, t.top + 6, 1, c2), starlet(t.est / 2 + 6, t.top + 4, 13, c2), halo(-t.est / 2 + 14, t.top + 2, 1, c2, rnd), arrowR(-t.est / 2, t.est / 2 + 6, t.bottom + 12, c2), sparks([[t.est / 2 + 10, t.top + 6, 10], [-t.est / 2 - 8, t.bottom, 7]], c2)][i % 5];
    const inner = `${t.svg({ fill: c2, stroke: c2, sw: 12, dx: 4, dy: 5 })}${drips(t, rnd, c1, INK)}${t.svg({ stroke: INK, sw: 9 })}${i % 5 === 3 ? '' : swoosh(-t.est / 2 - 4, t.est / 2 + 8, t.bottom + 8, c2, 8, rnd)}${orn}`;
    return `${dots(rnd, 16, 120, 120, 92, 78, c2)}${fit(inner, [14, 30, 212, 180], -8 + rnd() * 5, 'pop')}`;
  },
  /* 2 — PEINTURE FRAÎCHE : lettres qui coulent sur une tache */
  wet(text, i) {
    const rnd = R(i + 23); const [c1, c2] = pick(STREET, i + 2); const t = T(text, { font: 'Rubik Wet Paint', size: 58, fill: c1, upper: true, adv: 0.62 });
    return `<g class="boil">${P(blobD(120, 122, 94, 70, rnd, 0.2, 10), c2)}${dots(rnd, 12, 120, 120, 100, 86, c2, { inner: 0.9 })}</g>${fit(t.svg({ stroke: INK, sw: 7 }), [40, 66, 160, 112], -4 + rnd() * 8, 'wob')}`;
  },
  /* 3 — BOMBE : pochoir vaporisé, halo et brume */
  spray(text, i) {
    const rnd = R(i + 37); const [c0, c2] = pick(STREET, i + 1); const c1 = c0 === '#ffffff' ? '#ffd21a' : c0; const t = T(text, { font: 'Rubik Spray Paint', size: 60, fill: INK, upper: true, adv: 0.62 });
    return `<g filter="url(#blur)" opacity=".85">${P(blobD(120, 120, 86, 62, rnd, 0.2), c1)}</g>${dots(rnd, 26, 120, 120, 96, 80, c2, { inner: 0.7, max: 3.5 })}${fit(t.svg({ stroke: '#fff', sw: 5 }), [26, 52, 188, 136], -6 + rnd() * 6, 'flick')}`;
  },
  /* 4 — GOTHIQUE : lettre de tatoueur, paraphes à la plume */
  gothic(text, i) {
    const rnd = R(i + 41); const [c1, c2] = pick([[INK, '#d4a017'], ['#7a0c1e', '#111'], ['#111', '#e11d48'], ['#14532d', '#d4a017']], i);
    const t = T(text, { font: pick(['UnifrakturCook', 'Pirata One', 'New Rocker'], i), size: 58, fill: c1, weight: 700, adv: 0.46 });
    const fl = stroke([[-t.est / 2 - 10, t.bottom + 6], [-t.est / 4, t.bottom + 14], [0, t.bottom + 4], [t.est / 4, t.bottom + 14], [t.est / 2 + 12, t.bottom + 2], [t.est / 2 + 22, t.bottom - 10], [t.est / 2 + 10, t.bottom - 12]], { nib: true, w: 9, c: c2, draw: 1 });
    const top = stroke([[t.est / 2 + 4, t.top + 10], [t.est / 4, t.top - 2], [0, t.top + 6], [-t.est / 4, t.top - 4], [-t.est / 2 - 8, t.top + 8]], { nib: true, w: 6, c: c2, draw: 2 });
    return fit(`${t.svg({ fill: c2, dx: 2.5, dy: 3 })}${t.svg()}${fl}${top}`, [14, 36, 212, 168], -3 + rnd() * 4, 'flt');
  },
  /* 5 — CALLIGRAPHIE : anglaise à la plume, qui s'écrit, avec son paraphe et son cœur */
  calli(text, i) {
    const rnd = R(i + 53); const [c1, c2] = pick([['#8a1538', '#e2364f'], ['#1d2d7a', '#e2364f'], ['#7a5200', '#c1121f'], ['#141414', '#e2364f'], ['#0f5c4d', '#d4a017']], i);
    const t = T(text, { font: pick(['Great Vibes', 'Allura', 'Parisienne', 'Pinyon Script'], i), size: 66, fill: c1, adv: 0.36, lh: 0.9, stroke: c1, sw: 1.3 });
    const id = uid(); const w = t.est + 70;
    const fl = stroke([[-t.est / 2 - 12, t.bottom + 10], [-t.est / 5, t.bottom + 2], [t.est / 5, t.bottom + 12], [t.est / 2 + 6, t.bottom + 4], [t.est / 2 + 20, t.bottom - 8], [t.est / 2 + 8, t.bottom - 14], [t.est / 2 - 4, t.bottom - 2], [t.est / 2 + 18, t.bottom + 14]], { nib: true, w: 7, c: c1 });
    const h = `<g class="beat">${stroke(heartPts(t.est / 2 + 16, t.top + 14, 0.72, { from: 0.02, to: 1.05 }), { nib: true, w: 5.5, c: c2, raw: true })}</g>`;
    return fit(`<clipPath id="${id}"><rect class="wr" x="${-w / 2}" y="${t.top - 30}" width="${w}" height="${t.bottom - t.top + 70}"/></clipPath><g clip-path="url(#${id})">${t.svg()}${fl}</g>${h}`, [10, 30, 220, 180], -5 + rnd() * 4, 'flt');
  },
  /* 6 — PINCEAU SUR AQUARELLE */
  wash(text, i) {
    const rnd = R(i + 61); const pal = pick([['#ffd6e7', '#ffb3d1', '#ffe9a8'], ['#c9f0ff', '#a8e0ff', '#d9c9ff'], ['#d7ffd9', '#b3f0c0', '#fff3a8'], ['#ffe2c2', '#ffc9a3', '#ffd6e7'], ['#e7d9ff', '#cdb8ff', '#c9f0ff']], i);
    const t = T(text, { font: pick(['Kaushan Script', 'Knewave', 'Yellowtail', 'Caveat Brush'], i), size: 58, fill: INK, adv: 0.44 });
    const blobs = pal.map((c, k) => P(blobD(120 + (k - 1) * 26 + rnd() * 10, 120 + (k % 2 ? 12 : -10), 70 - k * 6, 56 - k * 4, rnd, 0.24), c, 'opacity=".82"')).join('');
    return `<g class="boil2">${blobs}${dots(rnd, 9, 120, 120, 104, 84, pal[1], { inner: 0.92, max: 4 })}</g><g class="boil">${fit(`${t.svg({ stroke: '#fff', sw: 7 })}${swoosh(-t.est / 2, t.est / 2, t.bottom + 6, INK, 5, rnd)}`, [34, 56, 172, 128], -4 + rnd() * 6, 'flt')}</g>`;
  },
  /* 7 — FEUTRE SUR PAPIER DÉCHIRÉ, scotché */
  paper(text, i) {
    const rnd = R(i + 71); const c = pick(['#161616', '#c81e1e', '#1d3fa8', '#0d7a3f'], i);
    const font = ascii(text) ? pick(['Permanent Marker', 'Rock Salt', 'Covered By Your Grace'], i) : pick(['Permanent Marker', 'Covered By Your Grace'], i);
    const t = T(text, { font, size: font === 'Rock Salt' ? 40 : 54, fill: c, adv: font === 'Rock Salt' ? 0.7 : 0.48 });
    const rot = -5 + rnd() * 9;
    return `<g class="sway"><g transform="rotate(${rot} 120 120)">${P(torn(30, 46, 180, 150, rnd, 3.2), '#fffdf4', `stroke="#e7dfc8" stroke-width="1.5"`)}${P(torn(92, 34, 56, 22, rnd, 1.4, 6), pick(['#ffe27a', '#b8f3ff', '#ffc2dd'], i), 'opacity=".8" transform="rotate(-4 120 44)"')}</g>${fit(`<g class="boil">${t.svg()}</g>`, [42, 62, 156, 124], rot)}</g>`;
  },
  /* 8 — POST-IT manuscrit */
  postit(text, i) {
    const rnd = R(i + 83); const [c1, c2] = pick([['#fff27a', '#e6d44a'], ['#ffc2dd', '#f08db8'], ['#c4f5a8', '#8fd96a'], ['#b8ecff', '#7fcdf0'], ['#ffd3a1', '#f0a860']], i);
    const t = T(text, { font: pick(['Caveat Brush', 'Gloria Hallelujah', 'Kalam', 'Caveat'], i), size: 50, fill: INK, weight: 700, adv: 0.46 });
    const rot = -6 + rnd() * 10; const q = () => (rnd() - 0.5) * 5;
    const note = `M${34 + q()} ${40 + q()} Q120 ${34 + q()} ${206 + q()} ${42 + q()} L${210 + q()} ${178 + q()} Q196 190 178 ${208 + q()} L${36 + q()} ${206 + q()} Q30 120 ${34 + q()} ${40 + q()}Z`;
    const pin = i % 2 ? P(blobD(120, 40, 9, 9, rnd, 0.12, 7), '#e11d48', `stroke="${INK}" stroke-width="2"`) + `<circle cx="117" cy="37" r="2.6" fill="#fff" opacity=".8"/>` : P(torn(94, 30, 52, 20, rnd, 1.2, 6), '#ffffff', 'opacity=".7"');
    return `<g class="sway"><g transform="rotate(${rot} 120 120)">${P(note, c1)}${P('M210 178 Q196 190 178 208 Q184 186 210 178Z', c2)}${pin}</g>${fit(`<g class="boil">${t.svg()}</g>`, [46, 56, 148, 136], rot)}</g>`;
  },
  /* 9 — CRAIE sur ardoise */
  chalk(text, i) {
    const rnd = R(i + 97); const slate = pick(['#23433a', '#2b2b33', '#1f3a4d'], i); const c = pick(['#ffffff', '#ffe27a', '#ffb3c7', '#b8f3ff'], i);
    const t = T(text, { font: pick(['Fredericka the Great', 'Cabin Sketch', 'Schoolbell', 'Londrina Sketch'], i), size: 52, fill: c, weight: 700, adv: 0.5 });
    const und = stroke([[-t.est / 2, t.bottom + 8], [-t.est / 6, t.bottom + 4], [t.est / 6, t.bottom + 10], [t.est / 2, t.bottom + 5]], { w: 4, c });
    return `${P(blobD(120, 120, 100, 80, rnd, 0.07, 12), slate, `stroke="#b07a3c" stroke-width="7" stroke-linejoin="round"`)}<g opacity=".18">${P(blobD(86, 150, 36, 16, rnd, 0.3), '#fff')}${P(blobD(160, 92, 30, 12, rnd, 0.3), '#fff')}</g><g filter="url(#chalk)"><g class="boil">${fit(`${t.svg({ stroke: c, sw: 1.4 })}${und}${starlet(t.est / 2 + 12, t.top + 4, 9, c)}`, [40, 58, 160, 124], -3 + rnd() * 6)}</g></g>`;
  },
  /* 10 — TAMPON encreur */
  stamp(text, i) {
    const rnd = R(i + 101); const c = pick(['#c1121f', '#1b4fd8', '#0b7a3b', '#6b21a8'], i);
    const t = T(text, { font: pick(['Special Elite', 'Black Ops One', 'Rye', 'Stardos Stencil'], i), size: 50, fill: c, upper: true, weight: 700, adv: 0.62, ls: 1 });
    const frame = i % 3 === 2 ? `<ellipse cx="120" cy="120" rx="100" ry="66" fill="none" stroke="${c}" stroke-width="7"/><ellipse cx="120" cy="120" rx="89" ry="55" fill="none" stroke="${c}" stroke-width="2.5"/>` : `${P(torn(24, 62, 192, 116, rnd, 1.6, 12), 'none', `stroke="${c}" stroke-width="7" stroke-linejoin="round"`)}${P(torn(35, 73, 170, 94, rnd, 1.2, 12), 'none', `stroke="${c}" stroke-width="2.5"`)}`;
    return `<g class="slam"><g transform="rotate(${-13 + rnd() * 6} 120 120)" filter="url(#grunge)">${frame}${fit(t.svg({ stroke: c, sw: 1.8 }), i % 3 === 2 ? [44, 82, 152, 76] : [40, 78, 160, 84])}</g></g>`;
  },
  /* 11 — NÉON */
  neon(text, i) {
    const rnd = R(i + 113); const c = pick(['#ff3df2', '#3df5ff', '#b6ff3d', '#ff9d3d', '#ff4d6d'], i);
    const t = T(text, { font: pick(['Tilt Neon', 'Neonderthaw', 'Tilt Neon'], i), size: 56, fill: '#ffffff', adv: 0.46 });
    return `${P(blobD(120, 120, 104, 78, rnd, 0.05, 12), '#15122e')}<g class="flick" filter="url(#neon)">${P(blobD(120, 120, 92, 66, rnd, 0.04, 12), 'none', `stroke="${c}" stroke-width="3.5"`)}${fit(t.svg({ stroke: c, sw: 3.2 }), [40, 68, 160, 104], -4 + rnd() * 5)}</g>`;
  },
  /* 12 — BD : éclat dessiné à la main */
  comic(text, i) {
    const rnd = R(i + 127); const [bg, c] = pick([['#ffe94d', '#e11d48'], ['#ffffff', '#ff7a00'], ['#ff8fab', '#111111'], ['#8be9ff', '#2563eb'], ['#c6ff4d', '#7b2ff7']], i);
    const n = 13 + (i % 4); const pts = Array.from({ length: n * 2 }, (_, k) => { const a = (k / (n * 2)) * Math.PI * 2 + rnd() * 0.08; const r = k % 2 ? 70 + rnd() * 10 : 98 + rnd() * 14; return [120 + Math.cos(a) * r, 120 + Math.sin(a) * r * 0.86]; });
    const t = T(text, { font: pick(['Bangers', 'Luckiest Guy'], i), size: 56, fill: c, adv: 0.5, ls: 1 });
    const half = Array.from({ length: 14 }, (_, k) => `<circle cx="${150 + (k % 5) * 9 + (Math.floor(k / 5) % 2) * 4}" cy="${150 + Math.floor(k / 5) * 9}" r="${3.4 - Math.floor(k / 5) * 0.8}" fill="${INK}" opacity=".25"/>`).join('');
    return `<g class="shk">${P(line(pts) + 'Z', INK, 'transform="translate(5 6)"')}${P(line(pts) + 'Z', bg, `stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"`)}${half}${fit(`${t.svg({ fill: INK, stroke: INK, sw: 9, dx: 3, dy: 4 })}${t.svg({ stroke: INK, sw: 8 })}`, [50, 70, 140, 100], -7 + rnd() * 6)}</g>`;
  },
  /* 13 — CAHIER : stylo bille et surligneur */
  notebook(text, i) {
    const rnd = R(i + 131); const hl = pick(['#fff34d', '#ff9ad5', '#9dff9a', '#8be9ff'], i);
    const t = T(text, { font: pick(['Patrick Hand', 'Schoolbell', 'Caveat', 'Gloria Hallelujah'], i), size: 50, fill: '#1d3fa8', weight: 700, adv: 0.45 });
    const rot = -4 + rnd() * 7; const linesBg = Array.from({ length: 7 }, (_, k) => `<path d="M34 ${72 + k * 19} H206" stroke="#9ec5ff" stroke-width="1.4"/>`).join('');
    const holes = [78, 120, 162].map((y) => `<circle cx="44" cy="${y}" r="4.5" fill="#d9d4ea"/>`).join('');
    const sw = `<g class="hl">${stroke([[-t.est / 2 - 6, 4], [-t.est / 6, -2], [t.est / 6, 5], [t.est / 2 + 6, 0]], { w: Math.min(46, (t.bottom - t.top) * 0.62), c: hl, a: 0.85, b: 0.8, wob: 0.06 })}</g>`;
    return `<g transform="rotate(${rot} 120 120)">${P(torn(30, 44, 180, 156, rnd, 2.6), '#ffffff', 'stroke="#dcd8ee" stroke-width="1.5"')}${linesBg}<path d="M58 46 V198" stroke="#ff8fab" stroke-width="1.6"/>${holes}</g>${fit(`<g opacity=".8">${sw}</g><g class="boil">${t.svg()}</g>`, [62, 58, 138, 128], rot)}`;
  },
  /* 14 — ÉTIQUETTE kraft tapée à la machine */
  label(text, i) {
    const rnd = R(i + 137); const q = () => (rnd() - 0.5) * 4; const kraft = pick(['#d9b38c', '#e6c9a1', '#cfa77a'], i);
    const t = T(text, { font: 'Special Elite', size: 46, fill: '#3b2a1a', adv: 0.58 });
    const tag = `M${76 + q()} ${62 + q()} L${212 + q()} ${56 + q()} L${216 + q()} ${178 + q()} L${78 + q()} ${184 + q()} L${34 + q()} ${123 + q()}Z`;
    const string = stroke([[60, 122], [40, 96], [34, 60], [52, 30], [70, 22]], { w: 3, c: '#7a5a3a', a: 0.8, b: 0.8 });
    return `<g class="sway" style="transform-origin:58px 122px">${string}${P(tag, kraft, 'stroke="#a8825a" stroke-width="2" stroke-linejoin="round"')}<circle cx="60" cy="122" r="8" fill="#fff" stroke="#a8825a" stroke-width="3"/>${fit(`<g class="boil">${t.svg()}</g>`, [80, 74, 124, 94], -2)}<path d="M84 170 L206 166" stroke="#a8825a" stroke-width="1.4" stroke-dasharray="5 4"/></g>`;
  },
  /* 15 — ORDONNANCE : écriture de médecin, signature */
  scribble(text, i) {
    const rnd = R(i + 149); const t = T(text, { font: pick(['Zeyada', 'Homemade Apple', 'Nothing You Could Do', 'Reenie Beanie'], i), size: 48, fill: '#1d2d7a', adv: 0.42 });
    const sig = stroke(Array.from({ length: 9 }, (_, k) => [136 + k * 7, 186 + (k % 2 ? -9 : 6) * (1 - k / 12) + rnd() * 3]), { w: 2.6, c: '#1d2d7a' });
    const cross = stroke([[52, 58], [52, 82]], { raw: true, w: 7, c: '#0b9a5a', a: 0.8, b: 0.8 }) + stroke([[40, 70], [64, 70]], { raw: true, w: 7, c: '#0b9a5a', a: 0.8, b: 0.8 });
    const rot = -3 + rnd() * 6;
    return `<g transform="rotate(${rot} 120 120)">${P(torn(30, 40, 180, 166, rnd, 2.4), '#f7fbff', 'stroke="#cfe0f5" stroke-width="1.5"')}<path d="M74 62 H196 M74 74 H160" stroke="#b8cbe6" stroke-width="2.4" stroke-linecap="round"/>${cross}${sig}</g>${fit(`<g class="boil">${t.svg()}</g>`, [42, 88, 156, 92], rot - 3)}`;
  },
  /* 16 — CRAYONS DE CIRE d'enfant */
  crayon(text, i) {
    const rnd = R(i + 151); const cols = [['#ef4444', '#2563eb', '#16a34a'], ['#f97316', '#9333ea', '#0ea5e9'], ['#ec4899', '#16a34a', '#f59e0b'], ['#2563eb', '#ef4444', '#f59e0b']][i % 4];
    const t = T(text, { font: pick(['Finger Paint', 'Chewy', 'Gochi Hand'], i), size: 54, fill: cols, adv: 0.52 });
    const sun = stroke(circ(196, 44, 15, rnd), { w: 6, c: '#f59e0b' }) + [0, 1, 2, 3, 4, 5, 6].map((k) => { const a = k * 0.9; return stroke([[196 + Math.cos(a) * 22, 44 + Math.sin(a) * 22], [196 + Math.cos(a) * 31, 44 + Math.sin(a) * 31]], { raw: true, w: 4.5, c: '#f59e0b', a: 0.6, b: 0.6 }); }).join('');
    const grass = stroke(Array.from({ length: 15 }, (_, k) => [26 + k * 13.5, 204 + (k % 2 ? -12 : 2) + rnd() * 3]), { raw: true, w: 5, c: '#16a34a', a: 0.7, b: 0.7 });
    const deco = [sun + grass, starlet(40, 46, 16, '#f59e0b') + starlet(200, 196, 12, '#ec4899'), `<g class="beat">${stroke(heartPts(196, 46, 1.1), { raw: true, w: 6, c: '#ef4444' })}</g>` + grass][i % 3];
    return `<g filter="url(#crayon)"><g class="boil2">${deco}${fit(t.svg({ stroke: '#fff', sw: 4 }), [24, 58, 192, 132], -5 + rnd() * 8)}</g></g>`;
  },
  /* 17 — BULLE dessinée */
  bubble(text, i) {
    const rnd = R(i + 163); const t = T(text, { font: pick(['Patrick Hand', 'Kalam', 'Gochi Hand', 'Caveat Brush'], i), size: 50, fill: INK, weight: 700, adv: 0.46 });
    const left = i % 2 === 0; const pts = Array.from({ length: 12 }, (_, k) => { const a = (k / 12) * Math.PI * 2; const j = 1 + (rnd() - 0.5) * 0.1; return [120 + Math.cos(a) * 98 * j, 108 + Math.sin(a) * 68 * j]; });
    const tail = left ? 'M70 160 Q56 192 38 206 Q80 196 100 170Z' : 'M170 160 Q184 192 202 206 Q160 196 140 170Z';
    const fillc = pick(['#ffffff', '#fff7d6', '#e8fbff', '#ffeef5'], i);
    return `<g class="flt"><g class="boil">${P(tail, fillc, `stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"`)}${P(line(spline(pts, 6, true)) + 'Z', fillc, `stroke="${INK}" stroke-width="4.5"`)}${P(left ? 'M72 158 L98 168' : 'M168 158 L142 168', 'none', `stroke="${fillc}" stroke-width="9" stroke-linecap="round"`)}</g>${fit(`<g class="boil">${t.svg()}</g>`, [42, 58, 156, 100], -2 + rnd() * 4)}</g>`;
  },
  /* 18 — BILLET : carte d'embarquement, entrée, ticket */
  ticket(text, i) {
    const rnd = R(i + 173); const [bg, c] = pick([['#fff7e0', '#b45309'], ['#e9f5ff', '#1d4ed8'], ['#ffeef5', '#be185d'], ['#eefbe9', '#15803d']], i);
    const t = T(text, { font: pick(['Special Elite', 'Black Ops One'], i), size: 44, fill: INK, adv: 0.6, upper: i % 2 === 1 });
    const rot = -7 + rnd() * 6; const bars = Array.from({ length: 11 }, (_, k) => `<path d="M${176 + (rnd() - 0.5) * 2} ${78 + k * 8} h${14 + rnd() * 16}" stroke="${INK}" stroke-width="${1.5 + rnd() * 3}"/>`).join('');
    const body = `M30 66 Q34 60 40 62 L204 58 Q212 60 210 68 L212 104 A12 12 0 0 0 212 130 L214 172 Q212 180 204 180 L40 184 Q32 182 30 176 L30 134 A12 12 0 0 0 30 108Z`;
    return `<g class="wob"><g transform="rotate(${rot} 120 120)"><g filter="url(#rough)">${P(body, bg, `stroke="${c}" stroke-width="3"`)}</g><path d="M168 62 V180" stroke="${c}" stroke-width="2" stroke-dasharray="5 5"/><path d="M42 76 H160" stroke="${c}" stroke-width="6" stroke-linecap="round" opacity=".85"/>${bars}</g>${fit(`<g class="boil">${t.svg()}</g>`, [42, 90, 120, 82], rot)}</g>`;
  },
  /* 19 — FÊTES : Noël, Halloween, affiche western */
  noel(text, i) {
    const rnd = R(i + 181); const t = T(text, { font: 'Mountains of Christmas', size: 58, fill: ['#c1121f', '#15803d'], weight: 700, adv: 0.44 });
    const leaf = (x, y, r) => `<g transform="rotate(${r} ${x} ${y})">${P(`M${x} ${y} q10 -16 26 -8 q-2 14 -26 8Z`, '#15803d', `stroke="${INK}" stroke-width="1.6"`)}</g>`;
    const holly = `${leaf(40, 60, -20)}${leaf(40, 60, 60)}<circle cx="38" cy="58" r="6" fill="#c1121f" stroke="${INK}" stroke-width="1.6"/><circle cx="48" cy="62" r="5" fill="#e11d48" stroke="${INK}" stroke-width="1.6"/>`;
    const snow = Array.from({ length: 9 }, (_, k) => `<g class="fall" style="animation-delay:${-k * 0.125}s"><circle cx="${30 + rnd() * 180}" cy="${40 + rnd() * 150}" r="${2.5 + rnd() * 3}" fill="#bfe8ff" stroke="${INK}" stroke-width="1"/></g>`).join('');
    return `${snow}<g class="boil">${holly}${fit(`${t.svg({ stroke: '#fff', sw: 6 })}${swoosh(-t.est / 2, t.est / 2, t.bottom + 6, '#d4a017', 6, rnd)}`, [26, 62, 188, 120], -4 + rnd() * 6, 'flt')}</g>`;
  },
  spooky(text, i) {
    const rnd = R(i + 191); const t = T(text, { font: 'Creepster', size: 60, fill: '#ff7a00', adv: 0.46, ls: 1 });
    return `${P(blobD(120, 124, 92, 66, rnd, 0.22), '#2a0845')}${dots(rnd, 10, 120, 120, 100, 84, '#7b2ff7', { inner: 0.92 })}${fit(`${drips(t, rnd, '#b6ff3d', '#2a0845', 4)}${t.svg({ stroke: '#2a0845', sw: 8 })}`, [30, 60, 180, 110], -5 + rnd() * 6, 'shk')}`;
  },
  western(text, i) {
    const rnd = R(i + 193); const t = T(text, { font: 'Rye', size: 48, fill: '#4a2c12', upper: true, adv: 0.62 });
    const rot = -4 + rnd() * 6;
    return `<g class="sway"><g transform="rotate(${rot} 120 120)">${P(torn(34, 34, 172, 176, rnd, 3.4), '#f1d9a7', 'stroke="#c9a66b" stroke-width="2"')}<path d="M52 62 H188 M52 68 H188 M52 180 H188" stroke="#4a2c12" stroke-width="2.4"/>${starlet(120, 196, 8, '#4a2c12')}<circle cx="120" cy="44" r="4" fill="#6b6b6b"/></g>${fit(`<g filter="url(#grunge)">${t.svg()}</g>`, [48, 74, 144, 100], rot)}</g>`;
  },
};
