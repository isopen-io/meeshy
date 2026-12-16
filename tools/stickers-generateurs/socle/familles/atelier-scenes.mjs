// LES SCÈNES DU SOCLE DE L'ATELIER V6 (#24038), pack par pack : pour chaque sorte, les PERSONNAGES du pack (`cast` :
// un sticker du pack et les éléments qu'on en retire — le contenant de SA donnée et sa ligne), où ils se posent, et
// le contenant de la ligne dans la manière du pack. Chaque contenant se dimensionne sur sa ligne (`box`) ; une pièce
// qui dépend de sa largeur (l'oiseau posé sur le panneau, la queue de la bulle) se calcule depuis la boîte `b`.
//
// Les éléments retirés se nomment par leur RANG dans le fichier source (titre, style et définitions compris) : ce
// sont ceux que le relevé `node tools/stickers-generateurs/socle/familles/atelier.mjs --inspecte <dossier/nom>`
// énumère, avec leur boîte.
import { outlined, solid } from './atelier-contenants.mjs';
import { pin, sparkle, heart, dotted } from './atelier-kit.mjs';

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const INK = '#1c1941';

/** La manière de chaque pack : sa police, son encre, la taille de ses lignes. */
export const MANNERS = {
  calendrier: { font: 'bungee', size: 22, ink: solid('#ffffff') },
  'meteo-fetes': { font: 'fredoka-700', size: 26, ink: solid(INK) },
  lieux: { font: 'anton', size: 26, ink: solid(INK) },
  monuments: { font: 'courier-prime-700', size: 26, ink: solid(INK) },
  duos: { font: 'baloo2-800', size: 26, ink: solid(INK) },
  kawaii: { font: 'quicksand-700', size: 26, ink: solid('#be185d') },
  droles: { font: 'luckiest-guy', size: 28, ink: outlined('#facc15') },
  culture: { font: 'rye', size: 22, ink: solid('#7f1d1d') },
  geek: { font: 'space-mono-700', size: 22, ink: solid('#4ade80') },
};

/** L'épingle qui saute (classe `hop`), et les étincelles qui scintillent (classe `tw`). */
const hopPin = (x, tip, r, fill) => ({ cls: 'hop', svg: pin(x, tip, r, fill) });
const twinkle = (...pts) => pts.map(([x, y, r, fill], i) => ({ cls: i % 2 ? 'tw2' : 'tw', svg: sparkle(x, y, r, fill) }));

export const SCENES = {
  calendrier: {
    texte: { cast: [{ src: 'calendrier/mois-mai', drop: [3, 4, 5] }], box: { cx: 120, cy: 206, maxW: 176 }, skin: 'pill', fill: '#db2777', tail: () => [98, 170] },
    heure: { cast: [{ src: 'calendrier/heure-1', drop: [3, 4, 5] }], box: { cx: 120, cy: 208, minW: 100 }, skin: 'pill', fill: '#6366f1' },
    position: {
      cast: [{ src: 'calendrier/mois-aout', drop: [5, 6, 7] }],
      box: { cx: 120, cy: 210, minW: 110 }, skin: 'pill', fill: '#0d9488',
      over: [hopPin(36, 96, 14, '#ef4444')],
    },
    rebours: {
      cast: [{ src: 'calendrier/mois-avril', drop: range(3, 13), k: 0.56, dx: 118, dy: 104 }],
      under: twinkle([40, 40, 9], [200, 30, 7, '#f472b6']),
      box: { cx: 104, cy: 128, minW: 120, size: 44, padY: 26 }, skin: 'page', fill: '#f97316', ink: solid(INK),
    },
  },
  'meteo-fetes': {
    texte: { cast: [{ src: 'meteo-fetes/meteo-eclaircies', k: 0.8, dx: 22, dy: 56 }], box: { cx: 120, cy: 40, maxW: 180 }, skin: 'bubble', fill: '#ffffff', tail: () => [104, 92] },
    heure: { cast: [{ src: 'meteo-fetes/evenement-nouvel-an', k: 0.9, dx: 4, dy: -14 }], box: { cx: 120, cy: 206, minW: 96 }, skin: 'badge', fill: '#ffffff', tilt: -3 },
    position: {
      cast: [{ src: 'meteo-fetes/meteo-soleil', drop: [7], k: 0.86, dx: 12, dy: -6 }],
      over: [hopPin(206, 112, 13, '#3b82f6')],
      box: { cx: 120, cy: 206, minW: 96 }, skin: 'badge', fill: '#ffffff', tilt: 2,
    },
    rebours: {
      cast: [{ src: 'meteo-fetes/evenement-anniversaire', k: 0.72, dx: -4, dy: 70 }],
      under: twinkle([24, 30, 8, '#f472b6'], [110, 22, 6]),
      box: { cx: 166, cy: 88, minW: 92, size: 40, padY: 20 }, skin: 'page', fill: '#f472b6',
    },
  },
  lieux: {
    texte: { cast: [{ src: 'lieux/lieu-epingle', drop: range(3, 8) }], box: { cx: 120, cy: 46, maxW: 184 }, skin: 'bubble', fill: '#ffffff', tail: () => [120, 104] },
    heure: { cast: [{ src: 'lieux/heure-gare', drop: [6] }], box: { cx: 120, cy: 186, minW: 110, size: 32 }, skin: 'badge', fill: '#312e81', ink: solid('#ffffff'), tilt: -2 },
    position: {
      cast: [{ src: 'lieux/lieu-panneau', drop: [4, 5] }, { src: 'lieux/lieu-panneau', drop: [2, 3, 4], dx: (b) => b.x1 - 46 - 154, dy: (b) => b.y0 - 87 }],
      box: { cx: 120, cy: 122, minW: 120, size: 30, padY: 10 }, skin: 'panneau', fill: '#ffffff', frame: '#ef4444',
    },
    trajet: {
      cast: [{ src: 'lieux/distance-velo', drop: range(2, 6), cls: 'drive' }],
      drive: [-10, 26],
      box: { cx: 120, cy: 196, minW: 150, size: 30, padY: 8 }, skin: 'road', fill: '#475569', ink: solid('#ffffff'),
    },
  },
  monuments: {
    texte: { cast: [{ src: 'monuments/monument-tour-eiffel', drop: [7], dy: 6 }], box: { cx: 132, cy: 40, maxW: 170 }, skin: 'bubble', fill: '#ffffff', tail: () => [124, 76] },
    heure: { cast: [{ src: 'monuments/monument-big-ben', k: 0.8, dx: 24, dy: -6 }], box: { cx: 120, cy: 200, minW: 104 }, skin: 'plaque', fill: '#e9b949', line: '#fde68a', rivet: '#92400e' },
    position: {
      cast: [{ src: 'monuments/monument-statue-liberte', k: 0.78, dx: 22, dy: -26 }],
      over: [hopPin(204, 86, 13, '#ef4444')],
      box: { cx: 120, cy: 200, minW: 104 }, skin: 'plaque', fill: '#e9b949', line: '#fde68a', rivet: '#92400e',
    },
    rebours: {
      cast: [{ src: 'monuments/personnalite-napoleon', drop: [17], dx: -14 }],
      under: twinkle([210, 40, 8]),
      box: { cx: 178, cy: 176, minW: 70, size: 40, padY: 12 }, skin: 'plaque', fill: '#fdebbf', line: '#e9b949', rivet: '#b45309', tilt: -6,
    },
  },
  duos: {
    texte: { cast: [{ src: 'duos/duo-humeur-b', drop: [3, 7, 8, 9], k: 0.84, dx: 12, dy: 42 }], box: { cx: 112, cy: 40, maxW: 180 }, skin: 'organic', fill: '#fef9c3', tail: () => [128, 82] },
    heure: { cast: [{ src: 'duos/duo-ciel-a', drop: [3, 5, 6, 7], dx: 20 }], box: { cx: 120, cy: 200, minW: 100 }, skin: 'organic', fill: '#86efac' },
    position: { cast: [{ src: 'duos/duo-distance-a', drop: [3, 4, 5, 6], dx: 30 }], box: { cx: 120, cy: 198, minW: 104 }, skin: 'organic', fill: '#fde68a' },
    trajet: { cast: [{ src: 'duos/duo-distance', drop: [13] }], box: { cx: 120, cy: 136, minW: 100 }, skin: 'organic', fill: '#ffffff' },
  },
  kawaii: {
    texte: { cast: [{ src: 'kawaii/kawaii-miam-bubble-tea', k: 0.8, dx: 24, dy: 50 }], box: { cx: 120, cy: 40, maxW: 180 }, skin: 'bubble', fill: '#fce7f3', r: 20, tail: () => [116, 80] },
    heure: { cast: [{ src: 'kawaii/kawaii-objets-reveil-assomme', k: 0.82, dx: 22, dy: -10 }], box: { cx: 120, cy: 200, minW: 100 }, skin: 'pill', fill: '#fce7f3', over: [{ cls: 'tw', svg: heart(186, 190, 8, '#f472b6') }] },
    position: {
      cast: [{ src: 'kawaii/kawaii-betes-escargot-presse', k: 0.86, dx: 16, dy: -30 }],
      over: [hopPin(34, 84, 13, '#f472b6')],
      box: { cx: 120, cy: 196, minW: 100 }, skin: 'pill', fill: '#fce7f3',
    },
    rebours: {
      cast: [{ src: 'kawaii/kawaii-miam-cupcake-fete', k: 0.78, dx: -8, dy: 34 }],
      box: { cx: 166, cy: 112, minW: 86, size: 40, padY: 20 }, skin: 'page', fill: '#f472b6',
    },
  },
  droles: {
    texte: { cast: [{ src: 'droles/drole-betes-pigeon', k: 0.82, dx: 22, dy: 46 }], box: { cx: 120, cy: 40, maxW: 190 }, skin: 'bubble', fill: '#ffffff', tail: () => [150, 98] },
    heure: { cast: [{ src: 'droles/drole-quotidien-reveil', k: 0.84, dx: 19, dy: -10 }], box: { cx: 120, cy: 194, minW: 104 }, skin: 'sign', fill: '#ffffff', line: '#e2e8f0', tilt: -3 },
    position: {
      cast: [{ src: 'droles/drole-betes-raton', k: 0.8, dx: 24, dy: -10 }],
      over: [hopPin(198, 110, 13, '#ef4444')],
      box: { cx: 120, cy: 190, minW: 104 }, skin: 'sign', fill: '#ffffff', line: '#e2e8f0', tilt: 2,
    },
    trajet: {
      cast: [{ src: 'droles/drole-quotidien-caddie', k: 0.78, dx: 24, dy: -8, cls: 'drive' }],
      drive: [-22, 22],
      under: [{ svg: dotted('M18 160L222 160', '#f97316') }],
      box: { cx: 120, cy: 200, minW: 120 }, skin: 'sign', fill: '#ffffff', line: '#e2e8f0', tilt: -2,
    },
  },
  culture: {
    texte: { cast: [{ src: 'culture/culture-scene-masques', k: 0.84, dx: 22, dy: 42 }], box: { cx: 120, cy: 40, maxW: 180 }, skin: 'bubble', fill: '#fef3c7', tail: () => [104, 86] },
    heure: { cast: [{ src: 'culture/culture-expressions-lapin', k: 0.8, dx: 28, dy: -8 }], box: { cx: 120, cy: 196, minW: 120 }, skin: 'ticket', fill: '#fef3c7', line: '#b45309', tilt: -3 },
    position: { cast: [{ src: 'culture/culture-art-joconde', k: 0.78, dx: 26, dy: -4 }], box: { cx: 120, cy: 200, minW: 110, size: 20 }, skin: 'cartel', fill: '#ffffff', line: '#e0a81c', ink: solid(INK) },
    rebours: {
      cast: [{ src: 'culture/culture-scene-clap', k: 0.8, dx: 22, dy: -14 }],
      box: { cx: 120, cy: 184, minW: 110, size: 36, padY: 12 }, skin: 'ticket', fill: '#fef3c7', line: '#b45309', tilt: 3,
    },
  },
  geek: {
    texte: { cast: [{ src: 'geek/geek-code-canard', drop: [3], dx: 6, dy: 10 }], box: { cx: 100, cy: 50, maxW: 180 }, skin: 'bubble', fill: '#ffffff', ink: solid(INK), r: 10, tail: () => [128, 102] },
    heure: { cast: [{ src: 'geek/geek-machines-robot-hausse', k: 0.78, dx: 26, dy: -12 }], box: { cx: 120, cy: 192, minW: 110 }, skin: 'screen', fill: '#1e1b4b', case: '#a78bfa', glint: '#818cf8' },
    position: {
      cast: [{ src: 'geek/geek-code-404', drop: [3], k: 0.78, dx: 26, dy: -24 }],
      over: [hopPin(198, 96, 13, '#f472b6')],
      box: { cx: 120, cy: 190, minW: 110 }, skin: 'screen', fill: '#1e1b4b', case: '#38bdf8', glint: '#7dd3fc',
    },
    rebours: {
      cast: [{ src: 'geek/geek-code-chargement', k: 0.78, dx: 26, dy: -18 }],
      box: { cx: 120, cy: 182, minW: 110, size: 36, padY: 10 }, skin: 'screen', fill: '#1e1b4b', case: '#f472b6', glint: '#f9a8d4',
    },
  },
};
