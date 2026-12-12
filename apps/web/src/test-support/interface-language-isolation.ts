import { afterAll } from 'bun:test';

import { DEFAULT_INTERFACE_LANGUAGE } from '@/lib/inline-interface-language-bootstrap.js';

/**
 * LA LANGUE D'INTERFACE D'UN FICHIER DE TÉMOINS NE SURVIT PAS AU FICHIER
 * (#23488, suite d'#23475).
 *
 * `document.documentElement.lang` et `.dir` sont des singletons de PROCESSUS
 * sous happy-dom, et le cliquet des globals ne peut pas les voir : leur racine
 * est `document.documentElement`, pas un identifiant. Mesuré au moment du rouge
 * de #23475 : **≥ 203 témoins dans 70 fichiers** lisent cette valeur, donc un
 * fichier qui la laisse posée fait mentir des témoins qu'il ne connaît pas.
 *
 * Comme pour la session (`session-isolation.ts`), c'est un appel EXPLICITE et
 * non un `afterEach` préchargé : sept fichiers posent leur langue dans un hook
 * d'installation et la relisent dans leurs corps, donc un restaurateur partagé
 * la leur retirerait en pleine suite.
 *
 * La valeur rendue est celle du préchargement (`interface-catalog-preload.ts`
 * charge les catalogues pour `DEFAULT_INTERFACE_LANGUAGE`) : rendre une autre
 * langue ferait lire au fichier suivant un catalogue qui n'est pas chargé.
 */
export const isolateInterfaceLanguage = (): void => {
  afterAll(() => {
    document.documentElement.lang = DEFAULT_INTERFACE_LANGUAGE;
    document.documentElement.dir = 'ltr';
  });
};
