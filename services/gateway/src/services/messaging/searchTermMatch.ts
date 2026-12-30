import type { Prisma } from '@meeshy/shared/prisma/client';

/**
 * #25192, #25209 — CE QU'UNE RECHERCHE DANS UNE CONVERSATION APPARIE.
 *
 * Le texte du message, ET le nom d'origine d'une de ses pièces jointes :
 * « pdf » ou « recette » trouvent le message qui porte `recette.pdf`, comme le
 * panneau d'ajout et l'index des médias (`predicatDeMedia`, #8098) le trouvent
 * déjà.
 *
 * Le nom d'une pièce ne s'apparie que sur un message que le serveur LIT : un
 * message chiffré de bout en bout n'a rien à faire chercher au serveur
 * (#9224). La clause est POSITIVE — absent, nul, `server` ou `hybrid` — parce
 * qu'une négation sur un champ optionnel écarterait en silence chaque message
 * antérieur au champ, et qu'une valeur inconnue reste ainsi fermée.
 *
 * Le masquage d'une pièce à vue unique ou éphémère ne se joue pas ici : la loi
 * de sortie (`appearsInSearch`) écarte le message entier après lecture, sur le
 * message ET ses pièces, comme pour le texte.
 */
const MODES_LUS_PAR_LE_SERVEUR = ['server', 'hybrid'];

export const MESSAGE_LU_PAR_LE_SERVEUR: Prisma.MessageWhereInput = {
  OR: [
    { encryptionMode: { isSet: false } },
    { encryptionMode: null },
    { encryptionMode: { in: MODES_LUS_PAR_LE_SERVEUR } },
  ],
};

export function searchTermMatch(term: string): Prisma.MessageWhereInput {
  return {
    OR: [
      { content: { contains: term, mode: 'insensitive' } },
      {
        AND: [
          MESSAGE_LU_PAR_LE_SERVEUR,
          { attachments: { some: { originalName: { contains: term, mode: 'insensitive' } } } },
        ],
      },
    ],
  };
}

/**
 * Ajoute la clause de recherche à un `where` déjà construit, SANS écraser un
 * `AND` qu'il porterait (la fenêtre keyset de la collection en pose un).
 */
export function withSearchTerm<W extends Prisma.MessageWhereInput>(where: W, term: string): W & { AND: Prisma.MessageWhereInput[] } {
  const prior = where.AND;
  const conjuncts = prior === undefined ? [] : Array.isArray(prior) ? prior : [prior];
  return { ...where, AND: [...conjuncts, searchTermMatch(term)] };
}
