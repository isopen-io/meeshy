// Personnages : huit animaux, une tête par humeur, un corps par pose.
import { ell, rect, poly, blob, line, curve, star, heart, drop, arcPts, tsh } from './draw.mjs';
export const SPECIES = {
  chat: { name: 'Chat', fur: '#f59e0b', dark: '#b45309', light: '#fff7ed', eyes: [[78, 104], [122, 104]], my: 136 },
  chien: { name: 'Chien', fur: '#d6a36b', dark: '#8b5a2b', light: '#fff7ed', eyes: [[78, 102], [122, 102]], my: 140 },
  renard: { name: 'Renard', fur: '#ea580c', dark: '#1e293b', light: '#fff7ed', eyes: [[76, 104], [124, 104]], my: 151 },
  lapin: { name: 'Lapin', fur: '#f3f4f6', dark: '#9ca3af', light: '#fbcfe8', eyes: [[80, 110], [120, 110]], my: 136 },
  ours: { name: 'Ours', fur: '#b9773c', dark: '#7c4a1e', light: '#f3d9b1', eyes: [[78, 102], [122, 102]], my: 140 },
  grenouille: { name: 'Grenouille', fur: '#22c55e', dark: '#15803d', light: '#bbf7d0', eyes: [[72, 76], [128, 76]], my: 128 },
  manchot: { name: 'Manchot', fur: '#1e293b', dark: '#0f172a', light: '#ffffff', eyes: [[80, 104], [120, 104]], my: 146, beak: true, feet: '#f97316' },
  hibou: { name: 'Hibou', fur: '#9a6b4b', dark: '#6b4423', light: '#fef3c7', eyes: [[78, 106], [122, 106]], my: 142, beak: true, feet: '#f59e0b' },
};
export const MOODS = [['joie', 'Joie'], ['amour', 'In love'], ['rage', 'Rage'], ['tristesse', 'Tristesse'], ['fatigue', 'Fatigue'], ['surprise', 'Surprise']];
const K = '#1e293b';
export function head(id, mood = 'joie') {
  const s = SPECIES[id]; const P = []; const m = (sh) => tsh(sh, { flip: true });
  const both = (col, sh, o) => { P.push([col, sh, o]); P.push([col, m(sh), o]); };
  if (id === 'chat') { both(s.fur, poly([52, 86], [47, 36], [92, 62], 5)); both('#fda4af', poly([58, 74], [56, 49], [78, 63], 3)); P.push([s.fur, ell(100, 110, 58, 50)]); [[88, 64], [100, 61], [112, 64]].forEach(([x, y]) => P.push([s.dark, line([x, y], [x, 77]), { w: 4 }])); P.push([s.light, ell(100, 128, 22, 15)]); P.push(['#fb7185', poly([94, 118], [106, 118], [100, 125], 2)]); both(s.dark, line([64, 124], [42, 119]), { w: 2.6 }); both(s.dark, line([64, 131], [42, 135]), { w: 2.6 }); }
  if (id === 'chien') { both(s.dark, ell(46, 106, 17, 36, 12)); P.push([s.fur, ell(100, 108, 54, 50)]); P.push([s.light, ell(100, 130, 27, 20)]); P.push([K, ell(100, 119, 9.5, 7)]); }
  if (id === 'renard') { both(s.fur, poly([48, 88], [40, 28], [90, 60], 5)); both(K, poly([44, 52], [40, 28], [60, 41], 3)); P.push([s.fur, blob([100, 60], [150, 82], [170, 112], [134, 146], [100, 162], [66, 146], [30, 112], [50, 82])]); P.push([s.light, blob([32, 114], [70, 118], [100, 132], [130, 118], [168, 114], [134, 146], [100, 162], [66, 146])]); P.push([K, ell(100, 140, 8.5, 6.5)]); }
  if (id === 'lapin') { both(s.fur, ell(74, 44, 15, 42, -8)); both('#fbcfe8', ell(74, 47, 7, 29, -8)); P.push([s.fur, ell(100, 116, 52, 47)]); P.push(['#fb7185', ell(100, 124, 6, 4.2)]); }
  if (id === 'ours') { both(s.fur, ell(56, 66, 19)); both(s.light, ell(56, 66, 9.5)); P.push([s.fur, ell(100, 110, 58, 52)]); P.push([s.light, ell(100, 130, 25, 19)]); P.push([K, ell(100, 121, 9.5, 7)]); }
  if (id === 'grenouille') { both(s.fur, ell(72, 74, 23)); P.push([s.fur, ell(100, 116, 62, 46)]); P.push([s.light, ell(100, 136, 42, 22)]); both('#ffffff', ell(72, 76, 15)); both(s.dark, ell(92, 106, 2.4)); }
  if (id === 'manchot') { P.push([s.fur, ell(100, 110, 57, 53)]); both(s.light, ell(80, 112, 27, 31)); P.push(['#f97316', poly([89, 122], [111, 122], [100, 139], 3)]); }
  if (id === 'hibou') { both(s.fur, poly([54, 80], [44, 40], [84, 62], 4)); P.push([s.fur, ell(100, 112, 57, 53)]); both(s.light, ell(78, 106, 25)); P.push(['#f59e0b', poly([91, 119], [109, 119], [100, 136], 3)]); }
  const [[x1, y], [x2]] = s.eyes; const mx = 100, my = s.my;
  const dot = (x) => { P.push([K, ell(x, y, 6.5, 7.5)]); P.push(['#ffffff', ell(x + 2.2, y - 2.6, 2.2)]); };
  const smile = () => { if (!s.beak) P.push([K, curve([mx - 10, my - 3], [mx, my + 5], [mx + 10, my - 3]), { w: 4 }]); };
  const open = () => { if (s.beak) { P.push(['#7f1d1d', poly([mx - 7, my - 5], [mx + 7, my - 5], [mx, my + 6], 2)]); return; } P.push(['#7f1d1d', { p: arcPts(mx, my - 4, 13, 15, 0, 180), c: true, r: 3 }]); P.push(['#fb7185', ell(mx, my + 6, 7, 4)]); if (id === 'lapin') P.push(['#ffffff', rect(mx - 6, my - 5, 12, 9, 2)]); };
  const frown = () => { if (!s.beak) P.push([K, curve([mx - 10, my + 4], [mx, my - 3], [mx + 10, my + 4]), { w: 4 }]); };
  const oh = () => P.push(['#7f1d1d', s.beak ? ell(mx, my + 1, 5, 6) : ell(mx, my + 2, 7, 9)]);
  const cheeks = () => { P.push(['#fb7185', ell(x1 - 14, y + 19, 8, 5), { op: 0.5 }]); P.push(['#fb7185', ell(x2 + 14, y + 19, 8, 5), { op: 0.5 }]); };
  if (mood === 'joie') { P.push([K, curve([x1 - 9, y + 3], [x1, y - 6], [x1 + 9, y + 3]), { w: 4.5 }]); P.push([K, curve([x2 - 9, y + 3], [x2, y - 6], [x2 + 9, y + 3]), { w: 4.5 }]); open(); cheeks(); }
  if (mood === 'amour') { P.push(['#ef4444', heart(x1, y, 10)]); P.push(['#ef4444', heart(x2, y, 10)]); smile(); cheeks(); P.push(['#ef4444', heart(156, 50, 9)]); P.push(['#fb7185', heart(170, 74, 6)]); }
  if (mood === 'rage') { dot(x1); dot(x2); P.push([K, line([x1 - 12, y - 16], [x1 + 9, y - 8]), { w: 5 }]); P.push([K, line([x2 + 12, y - 16], [x2 - 9, y - 8]), { w: 5 }]); frown(); P.push(['#ef4444', curve([144, 40], [152, 47], [144, 55]), { w: 4 }]); P.push(['#ef4444', curve([162, 40], [154, 47], [162, 55]), { w: 4 }]); }
  if (mood === 'tristesse') { dot(x1); dot(x2); P.push([K, line([x1 - 11, y - 9], [x1 + 8, y - 16]), { w: 4 }]); P.push([K, line([x2 + 11, y - 9], [x2 - 8, y - 16]), { w: 4 }]); frown(); P.push(['#38bdf8', drop(x1 - 3, y + 21, 6.5)]); }
  if (mood === 'fatigue') { P.push([K, curve([x1 - 9, y - 2], [x1, y + 5], [x1 + 9, y - 2]), { w: 4.5 }]); P.push([K, curve([x2 - 9, y - 2], [x2, y + 5], [x2 + 9, y - 2]), { w: 4.5 }]); oh(); P.push(['#1e3a8a', line([140, 38], [155, 38], [140, 55], [155, 55], 1), { w: 4 }]); P.push(['#1e3a8a', line([162, 16], [172, 16], [162, 28], [172, 28], 1), { w: 3.4 }]); }
  if (mood === 'surprise') { [x1, x2].forEach((x) => { P.push(['#ffffff', ell(x, y, 11)]); P.push([K, ell(x, y, 4.6)]); }); oh(); P.push(['#f59e0b', line([150, 52], [161, 41]), { w: 4.5 }]); P.push(['#f59e0b', line([159, 68], [173, 63]), { w: 4.5 }]); }
  if (mood === 'doux') { P.push([K, curve([x1 - 9, y - 1], [x1, y + 6], [x1 + 9, y - 1]), { w: 4.5 }]); P.push([K, curve([x2 - 9, y - 1], [x2, y + 6], [x2 + 9, y - 1]), { w: 4.5 }]); smile(); cheeks(); }
  if (mood === 'ravi') { P.push([K, curve([x1 - 9, y + 3], [x1, y - 6], [x1 + 9, y + 3]), { w: 4.5 }]); P.push([K, curve([x2 - 9, y + 3], [x2, y - 6], [x2 + 9, y + 3]), { w: 4.5 }]); smile(); cheeks(); }
  if (mood === 'neutre') { dot(x1); dot(x2); smile(); }
  if (mood === 'cool') { P.push([K, rect(x1 - 16, y - 10, 32, 21, 8)]); P.push([K, rect(x2 - 16, y - 10, 32, 21, 8)]); P.push([K, line([x1 + 14, y - 4], [x2 - 14, y - 4]), { w: 4 }]); P.push(['#ffffff', line([x1 - 8, y - 4], [x1 - 1, y - 4]), { w: 2.6, op: 0.8 }]); P.push(['#ffffff', line([x2 - 8, y - 4], [x2 - 1, y - 4]), { w: 2.6, op: 0.8 }]); smile(); }
  return P;
}
const HANDS = { bas: [[54, 194], [146, 194]], haut: [[40, 118], [160, 118]], coucou: [[54, 194], [164, 126]], tient: [[62, 186], [160, 168]], devant: [[78, 188], [122, 188]] };
export function body(id, pose = 'bas') {
  const s = SPECIES[id]; const [l, r] = Array.isArray(pose) ? pose : HANDS[pose]; const feet = s.feet || s.fur;
  return [[feet, ell(82, 209, 14, 7)], [feet, ell(118, 209, 14, 7)], [s.fur, line([70, 166], l), { w: 15 }], [s.fur, line([130, 166], r), { w: 15 }], [s.fur, blob([100, 142], [134, 160], [140, 198], [100, 210], [60, 198], [66, 160])], [s.light, ell(100, 186, 23, 18)]];
}
export const character = (id, mood, pose) => [...body(id, pose), ...head(id, mood)];
