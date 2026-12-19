/**
 * #21058 — « cette charge contient-elle le moindre morceau du clair ? », posée
 * de façon qu'un identifiant ALÉATOIRE ne puisse pas y répondre oui.
 *
 * ## Le défaut que ce module remplace
 *
 * Un témoin de non-fuite se lisait :
 *
 * ```ts
 * const SECRET = 'Rendez-vous porte B, code 4471';
 * expect(redis.stored()).not.toContain('4471');
 * ```
 *
 * La charge inspectée est une enveloppe scellée : à côté du chiffré, elle porte
 * un `keyId` **UUID tiré au hasard**. Le 2026-11-29 il valait
 * `0665e282-8d73-4471-9016-a26f7655115f`, et la sonde a trouvé sa chaîne — dans
 * du hasard imprimé, pas dans une fuite. Un UUID v4 offre ~29 fenêtres de
 * quatre caractères hexadécimaux, soit ≈ 4·10⁻⁴ par tirage ; s'y ajoutent les
 * fenêtres du `ciphertext`, de l'`iv` et de l'`authTag` en base64.
 *
 * ## Pourquoi c'était pire qu'un intermittent ordinaire
 *
 * Ce rouge ne dit pas « réessaie ». Il dit **« le texte en clair est dans
 * Redis »** — l'affirmation devant laquelle personne ne doit hausser les
 * épaules. Quiconque le rencontre part chercher une fuite de confidentialité
 * qui n'existe pas, et la cherche d'autant plus longtemps que l'accusation est
 * grave.
 *
 * > **Un témoin de confidentialité se juge sur ses DEUX erreurs : ce qu'il
 * > laisse passer, et ce qu'il INVENTE.** Une sonde de quatre caractères est
 * > excellente sur la première et indéfendable sur la seconde, parce que les
 * > champs qui accompagnent un chiffré sont, par construction, du hasard
 * > imprimé.
 *
 * ## Ce que ce module fait, et pourquoi pas « une sonde plus longue »
 *
 * Allonger la sonde à `'code 4471'` repousserait la collision sans énoncer la
 * règle, et la prochaine sonde courte reviendrait. La question réelle se pose
 * sur TOUTES les fenêtres du clair : aucune sous-chaîne de `plaintext` d'au
 * moins {@link WINDOW} caractères ne doit paraître dans la charge. Cela garde
 * la force de la sonde courte — une fuite PARTIELLE est toujours vue — et
 * supprime la collision, huit caractères de texte précis n'arrivant jamais par
 * hasard.
 *
 * ## Ce que ce module NE prétend PAS
 *
 * Il ne dit pas combien de sondes courtes restent dans le dépôt. Mesuré le
 * 2026-11-29 : **27** sondes de quatre chiffres (`not.toContain('4271')`,
 * `'4471'`, `'4521'`, `'4242'`) dans 27 fichiers de témoins — et **la source
 * d'un témoin ne permet pas de dire lesquelles courent le risque**, parce que
 * le hasard n'est pas dans le texte du témoin : il est produit à l'exécution
 * par le code sous test. Chercher `keyId` ou `ciphertext` dans le fichier du
 * témoin rend un inventaire FAUX — celui qui est tombé n'en contient aucun.
 * D'où l'absence d'inventaire gelé ici : une sonde se corrige quand on constate
 * qu'elle inspecte une charge scellée, pas sur la foi d'un relevé textuel.
 */

/**
 * La largeur de fenêtre. Huit caractères de texte précis ne paraissent pas par
 * hasard dans de l'hexadécimal ou du base64 : 64⁻⁸ ≈ 2·10⁻¹⁵ par position.
 * Assez court pour voir une fuite partielle d'un mot, assez long pour que le
 * hasard ne la déclenche jamais.
 */
export const WINDOW = 8;

/** Les fenêtres de `WINDOW` caractères d'un clair, dans l'ordre. */
export const plaintextWindows = (plaintext: string, width = WINDOW): readonly string[] =>
  plaintext.length <= width
    ? [plaintext]
    : Array.from({ length: plaintext.length - width + 1 }, (_, index) =>
        plaintext.slice(index, index + width));

/**
 * Les fenêtres du clair que `payload` contient — vide si la charge n'en porte
 * aucune.
 *
 * Rendu comme une LISTE et non comme un booléen : un témoin qui échoue doit
 * dire QUEL morceau du clair a fui, sans quoi il renvoie son lecteur au même
 * travail d'enquête que la sonde qu'il remplace.
 */
export const leakedPlaintextWindows = (
  payload: string,
  plaintext: string,
  width = WINDOW,
): readonly string[] =>
  plaintextWindows(plaintext, width).filter((window) => payload.includes(window));
