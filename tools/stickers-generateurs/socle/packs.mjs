// LE SOCLE DE CHAQUE PACK OFFICIEL (#24016) : pour chaque pack, la famille qui le dessine et ce qui le rend SIEN —
// sa palette, son mouvement, son pictogramme, ses mots — et le direct qu'il reçoit (compte à rebours ou trajet) quand
// il n'en a pas déjà un. Les textes d'exemple sont la valeur par défaut des zones : l'expéditeur les remplace.
//
// `dir` est le dossier des dessins (`svg/<dir>/socle-<pack>-<sorte>.svg`) : celui du pack, pour que le socle vive
// à côté des dessins dont il partage le style.

const inst = (pack, o) => ({ pack, family: 'instants', dir: 'instants', ...o });
const main = (pack, seed, o) => ({ pack, seed, family: 'fait-main', dir: 'fait-main', ...o });
/** Les animés par morceaux : le pack a déjà ses onze directs, il ne reçoit que texte, heure et position. */
const anime = (pack, o) => ({ pack, family: 'animes', dir: 'animes', live: null, ...o });
/**
 * Le monde réel (#24036) : six packs d'objets, un par MANIÈRE de `nets/draw.mjs` (`style`), et deux packs de
 * personnages en dessin animé. Chaque pack nomme l'objet qui l'incarne, sa police, et les couleurs de ses contenants.
 */
const monde = (pack, style, o) => ({ pack, style, family: 'monde-reel', dir: 'monde-reel', ...o });
/**
 * Les moqueurs (#24037) : la mascotte du pack (`mascot`) et, pour chaque sorte, l'une des manières du pack
 * (`skins`) — celles de ses stickers existants. Les dix packs écrits vivent dans `moqueurs`, les dessinés dans
 * `moqueurs-dessins`.
 */
const moq = (pack, o) => ({ pack, family: 'moqueurs', dir: 'moqueurs', ...o });
/** Mee et Meo au nouveau trait : le personnage du pack (`who`) et sa couleur de crête (`accent`). */
const trait = (pack, o) => ({ pack, family: 'trait', dir: 'nouveau-trait', ...o });
/**
 * L'atelier V6 (#24038) : neuf packs dessinés hors du dépôt (#23804), dont le socle repose les personnages
 * (`familles/atelier-scenes.mjs`). `calendrier` est un pack écrit : son socle ne porte aucun mot figé.
 */
const atelier = (pack, o) => ({ pack, family: 'atelier', dir: pack, ...o });
/**
 * Mee et Meo (#24039, #24024) : le colibri même des packs (`apps/web/src/lib/mee/`). `cast` dit qui joue (`mee`, `meo`,
 * ou les deux, `duo`), `manner` la manière du pack — le personnage en grand des émotions, la composition à bandeau
 * des Instants (`moments`), ou le face-à-face du duo. Les dessins vivent dans le dossier du personnage (`mee`, `meo`,
 * `mee-et-meo`), à côté de ses stickers. `name` nomme le pack quand le catalogue ne le nomme pas (« Mee & Meo »).
 */
const mee = (pack, dir, cast, manner, o) => ({ pack, family: 'mee', dir, cast, manner, ...o });

export const SOCLE_PACKS = [
  inst('instants-heure', { emoji: '⏰', skins: { heure: 'widget', position: 'pilule', texte: 'bulle' }, pal: 0, motion: 'mF', tilt: -3, icon: 'alarm', label: 'À L’HEURE', texte: 'J’arrive !', heureLabel: 'RENDEZ-VOUS', heureSub: 'je serai là', positionSub: 'on se retrouve ici', live: 'rebours', reboursLabel: 'BIENTÔT', reboursSub: 'avant le grand jour' }),
  inst('instants-jours', { emoji: '📅', skins: { texte: 'badge', position: 'polaroid' }, pal: 3, motion: 'mH', tilt: 3, icon: 'calendar-blank', label: 'AUJOURD’HUI', texte: 'Bonne journée !', heureLabel: 'CE MATIN', heureSub: 'la journée commence', positionSub: 'aujourd’hui je suis ici', live: 'rebours', reboursLabel: 'PLUS QUE', reboursSub: 'avant le week-end' }),
  inst('instants-route', { emoji: '🛣️', skins: { position: 'plaque' }, pal: 6, motion: 'mF', tilt: -2, icon: 'car-profile', label: 'EN ROUTE', texte: 'Bonne route !', heureLabel: 'DÉPART', heureSub: 'on part à cette heure', positionSub: 'je passe par ici', live: null }),
  inst('instants-voyage', { emoji: '✈️', skins: { heure: 'led', position: 'plaque', texte: 'badge' }, pal: 4, motion: 'mH', tilt: 3, icon: 'airplane-tilt', label: 'VOYAGE', texte: 'Bon voyage !', heureLabel: 'EMBARQUEMENT', heureSub: 'porte ouverte', positionSub: 'escale ici', live: null }),
  inst('instants-sport', { emoji: '👟', skins: { heure: 'led', texte: 'badge' }, pal: 7, motion: 'mH', tilt: -3, icon: 'sneaker-move', label: 'SPORT', texte: 'On lâche rien !', heureLabel: 'SÉANCE', heureSub: 'échauffement compris', positionSub: 'rendez-vous au stade', live: null }),
  inst('instants-meteo', { emoji: '🌤️', skins: { position: 'polaroid' }, pal: 1, motion: 'mD', tilt: 2, icon: 'cloud-sun', label: 'MÉTÉO', texte: 'Quel temps !', heureLabel: 'ÉCLAIRCIE', heureSub: 'le soleil revient', positionSub: 'il fait beau ici', live: 'rebours', reboursLabel: 'VACANCES', reboursSub: 'avant le soleil' }),
  inst('instants-mobile', { emoji: '📱', skins: { heure: 'led', texte: 'bulle' }, pal: 0, motion: 'mS', tilt: -2, icon: 'device-mobile', label: 'MOBILE', texte: 'Rappelle-moi !', heureLabel: 'APPEL', heureSub: 'je te rappelle', positionSub: 'pas de réseau ici', live: 'trajet', trajetLabel: 'J’ARRIVE', trajetSub: 'suis-moi en direct' }),
  inst('instants-routines', { emoji: '☕', skins: { heure: 'anneau', texte: 'badge' }, pal: 2, motion: 'mR', tilt: 3, icon: 'coffee', label: 'ROUTINE', texte: 'Bonne nuit !', heureLabel: 'RÉVEIL', heureSub: 'café d’abord', positionSub: 'à la maison', live: 'rebours', reboursLabel: 'OBJECTIF', reboursSub: 'jours avant la fin' }),
  inst('instants-ecrans', { emoji: '📺', skins: { texte: 'neon', heure: 'led' }, pal: 7, motion: 'mH', tilt: -3, icon: 'television-simple', label: 'À L’ÉCRAN', texte: 'Tu regardes quoi ?', heureLabel: 'ÇA COMMENCE', heureSub: 'épisode suivant', positionSub: 'au cinéma', live: 'rebours', reboursLabel: 'SORTIE', reboursSub: 'avant la saison' }),
  inst('instants-lien', { emoji: '🫶', skins: { heure: 'anneau', position: 'polaroid' }, pal: 6, motion: 'mF', tilt: 2, icon: 'chat-circle-dots', label: 'ENTRE NOUS', texte: 'Je pense à toi', heureLabel: 'ON S’APPELLE', heureSub: 'à tout à l’heure', positionSub: 'viens me voir', live: 'trajet', trajetLabel: 'JE VIENS', trajetSub: 'presque là' }),
  inst('instants-pratique', { emoji: '🛒', skins: { position: 'plaque' }, pal: 4, motion: 'mF', tilt: -3, icon: 'shopping-cart', label: 'PRATIQUE', texte: 'C’est noté !', heureLabel: 'LIVRAISON', heureSub: 'créneau confirmé', positionSub: 'retrait ici', live: 'trajet', trajetLabel: 'LIVREUR', trajetSub: 'ton colis arrive' }),
  inst('instants-fetes', { emoji: '🎉', skins: { texte: 'holo', heure: 'anneau', position: 'polaroid' }, pal: 4, motion: 'mW', tilt: 3, icon: 'confetti', label: 'FÊTE', texte: 'Bonne fête !', heureLabel: 'LA FÊTE', heureSub: 'commence à', positionSub: 'la fête est ici', live: 'rebours', reboursLabel: 'LA FÊTE', reboursSub: 'avant la fête' }),
  inst('instants-jeux', { emoji: '🎮', skins: { texte: 'holo', rebours: 'led' }, pal: 7, motion: 'mH', tilt: -2, icon: 'game-controller', label: 'ON JOUE', texte: 'À toi de jouer !', heureLabel: 'COUP D’ENVOI', heureSub: 'match en direct', positionSub: 'on joue ici', live: 'rebours', reboursLabel: 'LE MATCH', reboursSub: 'avant le coup d’envoi' }),

  main('langage-jeune', 11, { clock: 'reveil', place: 'panneau', emoji: '😎', paper: 'tag', font: 'knewave', ink: '#7048e8', tints: ['#c6ff4d', '#22d3ee'], emblem: 'tag', texte: 'TKT !', live: 'trajet' }),
  main('amis', 12, { clock: 'cadran', place: 'panneau', emoji: '🤝', paper: 'postit', font: 'gochi-hand', ink: '#1c1941', tints: ['#ffe27a', '#ffc78a'], emblem: 'amis', texte: 'Ça marche !', live: 'trajet' }),
  main('amour', 13, { clock: 'montre', place: 'epingle', countdown: 'calendrier', emoji: '❤️', paper: 'dechire', font: 'covered-by-your-grace', ink: '#c2255c', tints: ['#ffd6e7', '#ffc2dd'], emblem: 'coeur', texte: 'Je t’aime', live: 'rebours' }),
  main('couple', 14, { clock: 'cadran', place: 'carte', countdown: 'sablier', emoji: '💑', paper: 'postit', font: 'caveat-brush', ink: '#a61e4d', tints: ['#ffd6e7', '#e7d9ff'], emblem: 'deux-coeurs', texte: 'Tu me manques', live: 'rebours' }),
  main('famille', 15, { clock: 'reveil', place: 'panneau', countdown: 'calendrier', emoji: '🏡', paper: 'postit', font: 'patrick-hand', ink: '#1c1941', tints: ['#d7ffd9', '#ffe9c9'], emblem: 'maison', texte: 'Bisous à tous', live: 'rebours' }),
  main('travail', 16, { clock: 'montre', place: 'carte', countdown: 'sablier', emoji: '💼', paper: 'postit', font: 'permanent-marker', ink: '#1c1941', tints: ['#c9f0ff', '#e2dcff'], emblem: 'mallette', texte: 'C’est noté', live: 'rebours' }),
  main('metiers', 17, { clock: 'montre', place: 'epingle', countdown: 'sablier', emoji: '🩺', paper: 'tampon', font: 'special-elite', ink: '#c92a2a', tints: ['#ffe2c2', '#c9f0ff'], emblem: 'stethoscope', texte: 'Au boulot !', live: 'rebours' }),
  main('metiers-route', 18, { clock: 'montre', place: 'carte', emoji: '🚚', paper: 'dechire', font: 'permanent-marker', ink: '#1c1941', tints: ['#c9f0ff', '#fff0a8'], emblem: 'volant', texte: 'En chemin', live: 'trajet' }),
  main('actu', 19, { clock: 'cadran', place: 'panneau', countdown: 'calendrier', emoji: '📣', paper: 'tampon', font: 'special-elite', ink: '#2b8a3e', tints: ['#f1dcc4', '#ffe9c9'], emblem: 'megaphone', texte: 'Incroyable !', live: 'rebours' }),
  main('ecole', 20, { clock: 'reveil', place: 'carte', countdown: 'calendrier', emoji: '✏️', paper: 'postit', font: 'gloria-hallelujah', ink: '#1c1941', tints: ['#fff0a8', '#c9f0ff'], emblem: 'crayon', texte: 'Bon courage !', live: 'rebours' }),
  main('main-calendrier', 21, { clock: 'cadran', place: 'epingle', countdown: 'calendrier', emoji: '📆', paper: 'dechire', font: 'caveat-brush', ink: '#5f3dc4', tints: ['#e7d9ff', '#c9f0ff'], emblem: 'calendrier', texte: 'Bonne journée', live: 'rebours' }),
  main('main-fetes', 22, { clock: 'reveil', place: 'panneau', countdown: 'calendrier', emoji: '🎂', paper: 'bulle', font: 'finger-paint', ink: '#e8590c', tints: ['#fff0a8', '#ffd6e7'], emblem: 'gateau', texte: 'Joyeux anniv !', live: 'rebours' }),
  main('main-heure', 23, { clock: 'reveil', place: 'epingle', countdown: 'sablier', emoji: '⏰', paper: 'postit', font: 'permanent-marker', ink: '#1c1941', tints: ['#e7d9ff', '#c9f0ff'], emblem: 'horloge', texte: 'J’arrive !', live: 'rebours' }),
  main('main-lieux', 24, { clock: 'montre', place: 'carte', emoji: '📌', paper: 'dechire', font: 'permanent-marker', ink: '#1c1941', tints: ['#ffd0d0', '#ffe9c9'], emblem: 'epingle', texte: 'Je suis là', live: 'trajet' }),
  main('main-meteo', 25, { clock: 'cadran', place: 'epingle', countdown: 'calendrier', emoji: '☂️', paper: 'bulle', font: 'gochi-hand', ink: '#1864ab', tints: ['#c9e2ff', '#d6e4f5'], emblem: 'parapluie', texte: 'Quel temps !', live: 'rebours' }),
  main('humour', 26, { clock: 'reveil', place: 'panneau', emoji: '😂', paper: 'explosion', font: 'luckiest-guy', ink: '#1c1941', tints: ['#ffe27a', '#ffc78a'], emblem: 'rire', texte: 'MDR !', live: 'trajet' }),
  main('mots-doux', 27, { clock: 'montre', place: 'epingle', countdown: 'sablier', emoji: '🌸', paper: 'bulle', font: 'covered-by-your-grace', ink: '#c2255c', tints: ['#ffd6e7', '#d7ffd9'], emblem: 'fleur', texte: 'Pense à toi', live: 'rebours' }),
  main('ras-le-bol', 28, { clock: 'reveil', place: 'panneau', countdown: 'sablier', emoji: '😤', paper: 'explosion', font: 'bangers', ink: '#c92a2a', tints: ['#ffd0a8', '#ffe27a'], emblem: 'eclair', texte: 'ÇA SUFFIT !', live: 'rebours' }),
  main('aie', 29, { clock: 'cadran', place: 'epingle', countdown: 'sablier', emoji: '🤕', paper: 'postit', font: 'gochi-hand', ink: '#1c1941', tints: ['#ffd9a8', '#ffd0d0'], emblem: 'aie', texte: 'Aïe aïe aïe', live: 'rebours' }),
  main('bouderie', 30, { clock: 'montre', place: 'carte', countdown: 'calendrier', emoji: '😒', paper: 'dechire', font: 'rock-salt', ink: '#e8590c', tints: ['#d6dbe6', '#e7d9ff'], emblem: 'boude', texte: 'Je boude', live: 'rebours' }),
  main('defis', 31, { clock: 'cadran', place: 'carte', countdown: 'sablier', emoji: '🏆', paper: 'tampon', font: 'permanent-marker', ink: '#2b8a3e', tints: ['#fff0a8', '#d7ffd9'], emblem: 'trophee', texte: 'Même pas peur', live: 'rebours' }),

  anime('animes', { emoji: '🐱', texte: 'Coucou !' }),
  trait('trait-mee', { who: 'mee', accent: '#f43f5e', emoji: '🐦', texte: 'Coucou !', live: 'trajet' }),
  trait('trait-meo', { who: 'meo', accent: '#7c3aed', emoji: '🐦', texte: 'Salut toi !', live: 'rebours' }),

  monde('monde-aplat', 'aplat', { emoji: '🚗', font: 'baloo2-800', texte: 'Coucou !', object: 'telephone', landmark: 'arbre', vehicle: 'voiture', companion: 'fusee', bubble: 'gold', plate: 'white', plateEdge: 'azure', clockCol: 'red', pinCol: 'red', spark: 'amber', ground: 'lime', lineCol: 'navy', live: 'trajet' }),
  monde('monde-trait', 'trait', { emoji: '✒️', font: 'caveat-700', textSize: 40, timeSize: 42, placeSize: 42, liveSize: 60, texte: 'Un café ?', object: 'cafe', landmark: 'arbre', companion: 'livre', bubble: 'sky', plate: 'cream', plateEdge: 'violet', clockCol: 'violet', pinCol: 'red', spark: 'amber', ground: 'lime', live: 'rebours' }),
  monde('monde-papier', 'papier', { emoji: '✂️', font: 'fredoka-700', texte: 'Bon voyage !', object: 'avion', landmark: 'arbre', vehicle: 'bateau', bubble: 'cream', plate: 'cream', plateEdge: 'teal', clockCol: 'orange', pinCol: 'red', spark: 'gold', ground: 'green', lineCol: 'crimson', live: 'trajet' }),
  monde('monde-bombe', 'bombe', { emoji: '🎨', font: 'knewave', texte: 'Trop stylé !', object: 'bombe-peinture', landmark: 'arbre', companion: 'bombe-peinture', bubble: 'yellow', plate: 'lime', plateEdge: 'violet', clockCol: 'pink', pinCol: 'red', spark: 'teal', ground: 'violet', lineCol: 'pink', live: 'rebours' }),
  monde('monde-craie', 'craie', { emoji: '🏫', font: 'cabin-sketch-700', textSize: 36, timeSize: 38, placeSize: 38, liveSize: 58, texte: 'Bien joué !', object: 'craie', landmark: 'arbre', companion: 'crayon', bubble: 'white', plate: 'white', plateEdge: 'sky', clockCol: 'rose', pinCol: 'yellow', spark: 'gold', ground: 'lime', lineCol: 'white', live: 'rebours' }),
  monde('animaux', 'cartoon', { cast: 'animaux', emoji: '🐾', font: 'fredoka-700', textSize: 32, texte: 'Coucou !', bubble: 'white', plate: 'cream', plateEdge: 'amber', clockCol: 'azure', pinCol: 'red', spark: 'gold', ground: 'lime', lineCol: 'violet', tilts: { texte: -3, heure: 3, position: -2, rebours: 3 }, live: 'rebours' }),
  monde('situations', 'cartoon', { cast: 'situations', emoji: '🎬', font: 'baloo2-800', fonts: { texte: 'caveat-700', heure: 'bungee' }, textSize: 40, timeSize: 30, liveSize: 28, texte: 'On se voit ?', fold: 'rose', clockCol: 'red', pinCol: 'red', spark: 'amber', lineCols: { texte: '#be123c', heure: '#1d4ed8', position: '#6d28d9', trajet: '#0f766e' }, tilts: { texte: -2, heure: 2, position: -2, trajet: 2 }, live: 'trajet' }),
  monde('monde-neon', 'neon', { emoji: '💡', font: 'tilt-neon', texte: 'Ce soir ?', object: 'micro', landmark: 'arbre', vehicle: 'avion', bubble: 'pink', plate: 'violet', plateEdge: 'azure', clockCol: 'azure', pinCol: 'pink', spark: 'gold', ground: 'teal', accent: 'pink', lineCol: 'pink', live: 'trajet' }),

  moq('mdr', { mascot: 'rire', emoji: '😂', kw: ['mdr', 'mort de rire'], texte: 'HAHA !', snow: 'rire', skins: { texte: 'bd', heure: 'bonhomme', position: 'tag', rebours: 'laser' }, live: 'rebours' }),
  moq('ptdr', { mascot: 'chat', emoji: '🤣', kw: ['ptdr', 'haha'], texte: 'Hahaha', paint: '#4ade80', skins: { texte: 'peinture', heure: 'sel', position: 'papier', trajet: 'calli' }, live: 'trajet' }),
  moq('moqueries', { mascot: 'langue', emoji: '😜', kw: ['cheh', 'bien fait'], texte: 'Hihi !', skins: { texte: 'bd', heure: 'laserCut', position: 'papier', rebours: 'givre' }, live: 'rebours' }),
  moq('cheh', { mascot: 'violon', emoji: '🎻', kw: ['bien fait'], texte: 'Cheh !', paint: '#f472b6', skins: { texte: 'tag', heure: 'glitch', position: 'peinture', rebours: 'sel' }, live: 'rebours' }),
  moq('tu-deranges', { mascot: 'moustique', emoji: '🦟', kw: ['toc toc'], texte: 'Toc toc !', skins: { texte: 'griffon', heure: 'bd', position: 'sel', trajet: 'papier' }, live: 'trajet' }),
  moq('je-denonce', { mascot: 'loupe', emoji: '🔎', kw: ['c\'est lui', 'coupable'], texte: 'C’est lui !', police: true, car: '#1e3a8a', skins: { texte: 'tampon', heure: 'laser', position: 'bd', trajet: 'griffon' }, live: 'trajet' }),
  moq('non-merci', { mascot: 'stop', emoji: '✋', kw: ['non', 'c\'est non'], texte: 'Non merci', paint: '#f87171', skins: { texte: 'laserCut', heure: 'glace', position: 'peinture', rebours: 'tag' }, live: 'rebours' }),
  moq('ghoste', { mascot: 'fantome', emoji: '👻', kw: ['vu'], texte: 'Allô ?', skins: { texte: 'glitch', heure: 'calli', position: 'papier', rebours: 'givre' }, live: 'rebours' }),
  moq('ca-chauffe', { mascot: 'chaud', emoji: '🥵', kw: ['trop chaud', 'chaleur'], texte: 'Trop chaud !', clock: '#f97316', skins: { texte: 'flammes', heure: 'chaleur', position: 'laser', rebours: 'tag' }, live: 'rebours' }),
  moq('il-fait-froid', { mascot: 'froid', emoji: '🥶', kw: ['brrr', 'froid'], texte: 'Brrr !', snow: 'froid', clock: '#38bdf8', sand: '#e0f2fe', skins: { texte: 'glace', heure: 'bonhomme', position: 'givre', rebours: 'papier' }, live: 'rebours' }),
  moq('moqueurs-dessines', { dir: 'moqueurs-dessins', mascot: 'grenouille', emoji: '😆', kw: ['mdr', 'je pleure de rire'], texte: 'Mdr !', skins: { texte: 'illus', heure: 'illus', position: 'illus', trajet: 'illus' }, live: 'trajet' }),

  atelier('calendrier', { emoji: '📆', texte: 'À demain !', live: 'rebours' }),
  atelier('meteo-fetes', { emoji: '🌤️', texte: 'Quel beau temps !', live: 'rebours' }),
  atelier('lieux', { emoji: '📌', texte: 'On se retrouve ?', live: 'trajet' }),
  atelier('monuments', { emoji: '🗼', texte: 'Quelle vue !', live: 'rebours' }),
  atelier('duos', { emoji: '🎈', texte: 'Tu me manques', live: 'trajet' }),
  atelier('kawaii', { emoji: '🧋', texte: 'Trop mignon !', live: 'rebours' }),
  atelier('droles', { emoji: '🐦', texte: 'C’est quoi ça ?!', live: 'trajet' }),
  atelier('culture', { emoji: '🎭', texte: 'Bravo !', live: 'rebours' }),
  atelier('geek', { emoji: '🦆', texte: 'Ça compile !', live: 'rebours' }),

  mee('mee-emotions', 'mee', 'mee', 'emotions', { emoji: '🐦', texte: 'Coucou !', live: 'trajet' }),
  mee('meo-emotions', 'meo', 'meo', 'emotions', { emoji: '🐦', texte: 'Salut toi !', live: 'rebours' }),
  mee('mee-et-meo', 'mee-et-meo', 'duo', 'duo', { emoji: '💞', name: 'Mee & Meo', texte: 'On s’aime !', live: 'rebours' }),
  mee('mee-moments', 'mee', 'mee', 'moments', { emoji: '🌤️', texte: 'Bonne journée !', live: 'rebours' }),
  mee('meo-moments', 'meo', 'meo', 'moments', { emoji: '🗺️', texte: 'J’arrive !', live: 'trajet' }),
];
