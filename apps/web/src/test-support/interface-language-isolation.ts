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
 *
 * POURQUOI LE DOM EST LU PAR `globalThis`, ET POURQUOI L'ABSENCE EST UN SUCCÈS
 *
 * Un fichier peut DÉSENREGISTRER la fenêtre happy-dom dans son propre
 * `afterAll` (`releaseHappyDomIfRegistered`) : il n'y a alors plus de `document`
 * du tout quand celui-ci s'exécute, et un `document.documentElement` nu y lève
 * `ReferenceError`. Mesuré de première main sur `attachment-blocks.test.tsx`,
 * dont le rouge a été le seul de la suite entière après ce lot.
 *
 * Et une fenêtre absente est précisément le cas où il n'y a RIEN à rendre : la
 * valeur à laquelle le fichier suivant sera exposé vient de la fenêtre qu'il
 * enregistrera, pas de celle-ci. L'absence est donc un succès, pas une erreur
 * avalée — c'est le même raisonnement que le `try` de `presence-isolation.ts`,
 * et la même cause.
 */
export const isolateInterfaceLanguage = (): void => {
  afterAll(() => {
    const racine = globalThis.document?.documentElement;
    if (!racine) return;
    racine.lang = DEFAULT_INTERFACE_LANGUAGE;
    racine.dir = 'ltr';
  });
};
