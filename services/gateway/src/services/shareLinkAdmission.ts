/**
 * UNE loi répond « ce lien ADMET-il encore ? » — et un lien meurt de QUATRE
 * façons, pas d'une (#20896).
 *
 * Deux lecteurs du même fait vivaient côte à côte et ne lisaient pas les mêmes
 * colonnes :
 *
 * | la mort du lien | écrite par | `loadGuestShareLinkGate` | `withoutExpiredShareLinks` |
 * |---|---|---|---|
 * | `expiresAt` dépassé | l'hôte, à la fabrication | la voit | la voit |
 * | `isActive: false` (fermeture) | `shareLinkClosure`, `routes/admin/share-links` | la voit | **ADMET** |
 * | ligne SUPPRIMÉE | `deleteShareLinksRevokingGuests` | la voit (`missing`) | **ADMET** |
 * | révocation DIFFÉRÉE en attente | `closeShareLinkRevokingGuests` (#10470) | la voit | **ADMET** |
 *
 * La divergence n'était pas un oubli de champ : c'étaient deux expressions
 * d'une même règle, et la plus PERMISSIVE gouvernait la remise temps réel. La
 * règle vit donc ici, une fois, et les deux lecteurs en dérivent —
 * `guestAccessEnd` pour la garde commune d'un invité (REST, socket, minuteur),
 * `withoutExpiredShareLinks` pour les audiences de diffusion et la lecture des
 * fichiers.
 *
 * ─── Ce que cette loi ne décide PAS ──────────────────────────────────────────
 *
 * **Elle ne dit pas À QUI l'appliquer.** `routes/conversations/link-admission.ts`
 * pose `shareLinkId` sur une ligne `type: 'user'` : un INSCRIT entre par lien,
 * et le porte pour toujours — aucun chemin du dépôt ne l'effface. Retirer son
 * accès à une conversation dont il est « membre à part entière » (le mot est de
 * ce fichier) parce que l'hôte a fermé le lien d'invitation est une décision
 * PRODUIT, pas un resserrement : c'est #20896 (2), et elle n'est pas tranchée
 * ici. L'appelant choisit sa population, et la DIT.
 */

/**
 * Les quatre colonnes de la loi, en UNE projection — pour qu'un lecteur ne
 * puisse pas en demander trois. `id` sert aux lectures d'ENSEMBLE, qui
 * apparient par identifiant.
 */
export const SHARE_LINK_ADMISSION_SELECT = {
  id: true,
  expiresAt: true,
  isActive: true,
  guestRevocationPendingAt: true,
} as const;

/** Ce qu'il faut d'une ligne `ConversationShareLink` pour trancher. */
export type ShareLinkAdmissionRow = {
  readonly expiresAt?: Date | string | null;
  readonly isActive?: boolean | null;
  readonly guestRevocationPendingAt?: Date | string | null;
};

/**
 * POURQUOI un lien n'admet plus — nommé, parce que les quatre causes ne se
 * journalisent pas pareil, et parce que `guestAccessEnd` les projette sur deux
 * verdicts seulement (`link-expired` / `revoked`) : la cause et le verdict ne
 * sont pas le même fait.
 */
export type ShareLinkDeath = 'expired' | 'missing' | 'closed' | 'revocation-pending';

/**
 * #10492 (R4) — la marque d'une révocation différée est datée par l'instance
 * qui FERME le lien, `Participant.joinedAt` par celle qui ADMET l'invité
 * (`@default(now())` : l'horloge du moteur Prisma, donc de la passerelle,
 * jamais celle de la base — dater la seule marque par la base ne mettrait pas
 * les deux dates sur la même horloge). Deux passerelles dont les horloges
 * dérivent peuvent donc donner à un invité entré AVANT la fermeture une date
 * d'entrée postérieure à la marque.
 *
 * La marge tient pour « entré avant » tout invité daté jusqu'à dix secondes
 * après la marque : elle couvre une dérive de dix secondes entre instances.
 * Son prix est fail-closed : un invité entré dans les dix secondes qui suivent
 * la fermeture d'un lien ROUVERT aussitôt est retiré avec les autres, et
 * rentre par le lien. Un lien resté fermé ne dépend pas d'elle (`isActive`).
 *
 * Vit ici, et non dans `guestAccessEnd`, depuis #20896 : c'est une propriété de
 * la révocation d'un LIEN, que les deux lecteurs de la loi partagent.
 */
export const GUEST_ADMISSION_CLOCK_MARGIN_MS = 10_000;

/** Le dernier instant d'entrée qu'une révocation en attente depuis `pendingAt` retire. */
export function pendingRevocationAdmissionCutoff(pendingAt: Date): Date {
  return new Date(new Date(pendingAt).getTime() + GUEST_ADMISSION_CLOCK_MARGIN_MS);
}

/**
 * L'échéance, seule — la seule des quatre morts que les portes de lecture par
 * route lisent (#7388), et la seule qui vaille d'un lien INTROUVABLE (elle n'en
 * dit rien : `null` n'expire pas).
 */
export function shareLinkHasExpired(
  link: { readonly expiresAt?: Date | string | null } | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!link?.expiresAt) return false;
  return new Date(link.expiresAt).getTime() < now.getTime();
}

/**
 * Les trois morts qui frappent APRÈS l'admission — tout sauf l'échéance.
 *
 * Séparée de l'échéance parce que `guestAccessEnd` juge la PARTICIPATION entre
 * les deux : l'ordre unique de ses causes (#10457) place le lien échu en
 * premier, puis la participation morte, puis celles-ci. Les fondre ferait
 * répondre « lien expiré » là où quatre portes répondent « accès retiré ».
 *
 * `link` à `null`/`undefined` = ligne INTROUVABLE (`missing`). Un porteur SANS
 * lien ne passe jamais par ici : son admission ne dépend d'aucun lien.
 */
export function shareLinkRevocationAfterAdmission(params: {
  readonly link: ShareLinkAdmissionRow | null | undefined;
  readonly joinedAt?: Date | string | null;
}): ShareLinkDeath | null {
  const { link, joinedAt } = params;
  if (!link) return 'missing';
  if (link.isActive === false) return 'closed';
  if (admittedBeforePendingRevocation(joinedAt, link.guestRevocationPendingAt)) return 'revocation-pending';
  return null;
}

/**
 * La loi ENTIÈRE : `null` ⇒ ce lien admet encore son porteur.
 *
 * FAIL-CLOSED sur l'ignorance d'une date d'entrée sous une marque de
 * révocation — c'est l'arbitrage que `guestAccessEnd` avait déjà pris, et pour
 * la même raison : une admission qu'on ne sait pas dater, sous une révocation
 * en cours, se traite comme antérieure.
 */
export function shareLinkAdmissionEnd(params: {
  readonly link: ShareLinkAdmissionRow | null | undefined;
  readonly joinedAt?: Date | string | null;
  readonly now: Date;
}): ShareLinkDeath | null {
  const { link, joinedAt, now } = params;
  if (shareLinkHasExpired(link, now)) return 'expired';
  return shareLinkRevocationAfterAdmission({ link, joinedAt });
}

/**
 * Une date d'entrée inconnue sous une marque posée vaut « entré avant », et une
 * date dans la marge d'horloge aussi : fail-closed.
 */
function admittedBeforePendingRevocation(
  joinedAt: Date | string | null | undefined,
  pendingAt: Date | string | null | undefined,
): boolean {
  if (!pendingAt) return false;
  if (!joinedAt) return true;
  return new Date(joinedAt).getTime() <= pendingRevocationAdmissionCutoff(new Date(pendingAt)).getTime();
}
