// Les familles qui dessinent le socle : chacune rend `texte`, `heure`, `position`, et son direct (`rebours`, `trajet`).
import { FAIT_MAIN } from './fait-main.mjs';
import { INSTANTS } from './instants.mjs';

export const FAMILIES = { instants: INSTANTS, 'fait-main': FAIT_MAIN };
