// Les familles qui dessinent le socle : chacune rend `texte`, `heure`, `position`, et son direct (`rebours`, `trajet`).
import { ANIMES, ANIMES_CADRES } from './animes.mjs';
import { ATELIER, ATELIER_CADRES } from './atelier.mjs';
import { FAIT_MAIN } from './fait-main.mjs';
import { INSTANTS } from './instants.mjs';
import { MEE, MEE_CADRES } from './mee.mjs';
import { MONDE_REEL, MONDE_REEL_CADRES } from './monde-reel.mjs';
import { MOQUEURS, MOQUEURS_CADRES } from './moqueurs.mjs';
import { TRAIT, TRAIT_CADRES } from './trait.mjs';

export const FAMILIES = { instants: INSTANTS, 'fait-main': FAIT_MAIN, animes: ANIMES, trait: TRAIT, 'monde-reel': MONDE_REEL, moqueurs: MOQUEURS, atelier: ATELIER, mee: MEE };

/**
 * Le CADRE de la ligne de donnée de chaque sorte, chez les familles qui le déclarent (#24040) : la boîte du contenant
 * (bulle, pastille, carte, page) que la ligne réécrite par le client ne quitte jamais, avant son inclinaison `rot`
 * autour de (`cx`, `cy`).
 */
export const CADRES = { animes: ANIMES_CADRES, trait: TRAIT_CADRES, 'monde-reel': MONDE_REEL_CADRES, moqueurs: MOQUEURS_CADRES, atelier: ATELIER_CADRES, mee: MEE_CADRES };
