/**
 * LES LIGNES DE DONNÉE RÉÉCRITES (#23596) — chaque ligne que le relevé ne
 * relisait pas, alors que le titre de son dessin la nomme : son texte, lu sur
 * le dessin, et la police servie qui l'écrit désormais (`rewrite.ts`).
 *
 * La police est celle du dessin quand une fonderie libre la sert (une
 * comparaison d'encre, image contre image, l'a désignée). `standIn` marque les
 * lignes dont la police n'existe chez aucune : elles sont écrites dans la plus
 * semblable des polices déjà servies.
 *
 * L'empreinte (`pathDigest`) désigne le tracé d'origine : une fois réécrit, il
 * n'est plus là, et rejouer la réécriture ne change rien.
 */
import type { Rewrite } from './rewrite';

type Listed = Rewrite & { readonly standIn?: true };

export const CATALOGUE_REWRITES: Readonly<Record<string, readonly Listed[]>> = {
  'fait-main.combo-date-19': [{ digest: '9dea50c4', rows: ['bonne nuit'], font: 'caveat-brush' }],
  'fait-main.combo-etiquette-21': [{ digest: '6478c36e', rows: ['Hiver à'], font: 'special-elite' }, { digest: '0974a810', rows: ['Montréal'], font: 'special-elite' }],
  'fait-main.combo-fiche-5': [{ digest: '540f3862', rows: ['ANNIV DE LÉA'], font: 'permanent-marker', standIn: true }],
  'fait-main.combo-ticket-18': [{ digest: '0f207fd2', rows: ['Lyon →'], font: 'space-mono-700', standIn: true }, { digest: 'c2b700cb', rows: ['Paris 2 h 04'], font: 'space-mono-700', standIn: true }],
  'fait-main.distance-etiquette-10': [{ digest: 'eab81fc3', rows: ['1 258 km'], font: 'special-elite' }],
  'fait-main.distance-ticket-8': [{ digest: 'b7fd884d', rows: ['À 2 arrêts'], font: 'special-elite' }],
  'fait-main.evenement-fanions-1': [{ digest: '97caabf9', rows: ['CRÉMAILLÈRE'], font: 'permanent-marker', standIn: true }],
  'fait-main.evenement-fanions-13': [{ digest: '592bba3a', rows: ['BONNE RETRAITE'], font: 'permanent-marker', standIn: true }],
  'fait-main.evenement-stamp-8': [{ digest: 'edee598f', rows: ['COMPLET'], font: 'special-elite' }],
  'fait-main.evenement-ticket-4': [{ digest: '52222e14', rows: ['Concert'], font: 'special-elite' }],
  'fait-main.heure-ticket-20': [{ digest: 'efdc33a1', rows: ['14:05'], font: 'special-elite' }],
  'fait-main.lieu-craie-15': [{ digest: 'e630aa7f', rows: ['En cours'], font: 'londrina-sketch' }],
  'fait-main.lieu-etiquette-10': [{ digest: '7f323020', rows: ['CDG → DKR'], font: 'space-mono-700', standIn: true }],
  'fait-main.lieu-etiquette-11': [{ digest: 'b6b4b9f7', rows: ['Bruxelles'], font: 'special-elite' }],
  'fait-main.lieu-ticket-12': [{ digest: '70a916a6', rows: ['Gare de'], font: 'special-elite' }],
  'fait-main.lieu-ticket-18': [{ digest: '44c32a68', rows: ['Terminal'], font: 'special-elite' }],
  'fait-main.meteo-nuit-10': [{ digest: '5a5530c8', rows: ['NUIT ÉTOILÉE'], font: 'permanent-marker', standIn: true }],
  'fait-main.meteo-soleil-0': [{ digest: '67fd01b8', rows: ['GRAND SOLEIL'], font: 'permanent-marker', standIn: true }],
  'fait-main.meteo-vent-5': [{ digest: '530d2b00', rows: ['ÇA SOUFFLE'], font: 'permanent-marker', standIn: true }],
  'fait-main.meteo-wash-11': [{ digest: 'bd3d4d97', rows: ['beau'], font: 'caveat-brush' }],
  'fait-main.meteo-wet-13': [{ digest: '57b3bbd2', rows: ['ÇA MOUILLE'], font: 'rubik-wet-paint' }],
  'fait-main.mois-chalk-11': [{ digest: 'd8b10cbf', rows: ['Décembre'], font: 'londrina-sketch' }],
  'fait-main.mois-chalk-16': [{ digest: 'e7352fc2', rows: ['Vendredi'], font: 'cabin-sketch-700' }],
  'fait-main.mois-chalk-5': [{ digest: 'd02b6a49', rows: ['Juin'], font: 'cabin-sketch-700' }],
  'fait-main.mois-neon-18': [{ digest: 'bb2f60ca', rows: ['Dimanche'], font: 'neonderthaw' }],
  'fait-main.mois-tag-10': [{ digest: 'afc0efa7', rows: ['Novembre'], font: 'rock-salt' }],
  'fait-main.monument-eiffel-0': [{ digest: 'b642e871', rows: ['TOUR EIFFEL'], font: 'permanent-marker', standIn: true }],
  'fait-main.saison-crayon-4': [{ digest: '5925e3e4', rows: ['C’est le'], font: 'finger-paint' }, { digest: '27c27379', rows: ['printemps'], font: 'finger-paint' }],
  'fait-main.saison-noel-7': [{ digest: 'd0b94259', rows: ['L’hiver'], font: 'caveat-brush', standIn: true }, { digest: 'f273a0b5', rows: ['arrive'], font: 'caveat-brush', standIn: true }],
  'fait-main.temperature-gros-8': [{ digest: '83526d27', rows: ['19°'], font: 'finger-paint' }],
  'instants.altitude-polaroid': [{ digest: '804594b3', rows: ['col du Galibier'], font: 'caveat-700' }],
  'instants.course-carte': [{ digest: 'e6629ae5', rows: ['terminée'], font: 'quicksand-700' }],
  'instants.course-ecusson': [{ digest: '5223df82', rows: ['terminée'], font: 'quicksand-700' }],
  'instants.focus-badge': [{ digest: '188eaeb1', rows: ['En', 'révision'], font: 'baloo2-800' }],
  'instants.focus-porte': [{ digest: 'de76ae44', rows: ['jusqu’à', '15 h'], font: 'baloo2-800' }],
  'instants.liste-recu': [{ digest: '62242267', rows: ['il manque le pain'], font: 'share-tech-mono' }],
  'instants.maree-polaroid': [{ digest: 'd8798775', rows: ['elle est bonne'], font: 'caveat-700' }],
  'instants.pluie-nametag': [{ digest: 'c87d6ca5', rows: ['Averse dans', '10 min'], font: 'caveat-700' }],
  'instants.pluie-widget': [{ digest: '9568c11b', rows: ['dans', '10 min'], font: 'baloo2-800' }],
  'instants.reponse-widget': [{ digest: '13b80d99', rows: ['dans', '5 min'], font: 'baloo2-800' }],
  'instants.reunion-porte': [{ digest: 'de76ae44', rows: ['jusqu’à', '15 h'], font: 'baloo2-800' }],
  'instants.saison-polaroid': [{ digest: 'fc7bbed2', rows: ['feuilles mortes'], font: 'caveat-700' }],
};
