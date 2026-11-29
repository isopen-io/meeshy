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
 * | `isActive: false` (fermeture) | **huit sites au moins** — voir ci-dessous | la voit | **ADMET** |
 * | ligne SUPPRIMÉE | `deleteShareLinksRevokingGuests` | la voit (`missing`) | **ADMET** |
 * | révocation DIFFÉRÉE en attente | `closeShareLinkRevokingGuests` (#10470) | la voit | **ADMET** |
 *
 * ─── « Écrite par » est une énumération, donc une affirmation (leçon 261) ────
 *
 * La première rédaction de cette table nommait DEUX écrivains de la fermeture.
 * Il y en a au moins huit, et **trois ferment un lien sans aucune révocation ni
 * marque** : `routes/conversations/participant-ban-core.ts` (un bannissement
 * ferme le lien d'ENTRÉE de la cible, et ne touche pas aux autres invités de ce
 * lien), `services/conversations/shareLinkClosure.ts` (clôture d'une
 * conversation) et `services/world/worldSeedOperations.ts`. Aucun des trois
 * n'appelle `revokeShareLinkGuests` ni `closeShareLinkRevokingGuests`, et
 * **aucune passe du balayage ne rattrape un lien simplement INACTIF** :
 * `ExpiredShareLinksCleanupService` élit les marques en attente, les liens
 * disparus et les liens ÉCHUS (`isActive: true, expiresAt < now`) — jamais
 * `isActive: false` nu.
 *
 * Conséquence, et c'est la meilleure justification de cette loi : pour les
 * autres invités d'un tel lien, la divergence n'était **pas bornée dans le
 * temps** — REST refusé à chaque requête, room servie indéfiniment. L'omission
 * de ces trois écrivains SOUS-VENDAIT ce que ce module répare.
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
 * La date d'admission d'un porteur, ou l'AVEU qu'on ne l'a pas lue — et c'est
 * une SOMME, pas une valeur sentinelle.
 *
 * Les deux états ne se confondent pas, et c'est un défaut mesuré qui l'a imposé
 * (audit adversarial de #20896) : une date NON LUE n'est pas un fait sur le
 * porteur mais sur l'APPELANT, et aucun des trois `select` d'audience socket ne
 * porte `joinedAt`. Les fondre faisait fail-CLOSER le chemin NOMINAL : tout
 * porteur sans compte d'un lien MARQUÉ était éjecté, **y compris celui entré
 * après la réouverture du lien**, que la garde commune admet. Une branche de
 * sûreté qui s'exécute sur le chemin nominal n'est pas une sûreté, c'est un
 * défaut.
 *
 * ─── Pourquoi une SOMME et non la chaîne `'unknown'` ────────────────────────
 *
 * La première réparation employait la sentinelle `'unknown'`, et la seconde
 * passe de l'audit a mesuré qu'elle rendait l'abstention **INFALSIFIABLE** :
 * `new Date('unknown').getTime()` vaut `NaN`, et `NaN <= cutoff` vaut `false`,
 * donc la sentinelle s'abstenait TOUTE SEULE en traversant la comparaison. Les
 * deux `if` explicites qui l'écrivaient étaient de la documentation exécutable —
 * les retirer tous les deux laissait **34 témoins verts**, et changer la
 * sentinelle ramenait le défaut bloquant en silence.
 *
 * C'est le défaut que `decisions.md` décrit sous #20779 — « un court-circuit
 * écrit DEUX fois dont chaque couche couvrait l'autre » — avec une troisième
 * couche ACCIDENTELLE. Le remède du dépôt est d'en garder UNE et de la rendre
 * falsifiable, jamais d'en ajouter une quatrième : sous cette somme, retirer la
 * branche `kind === 'unread'` **ne compile plus** (`at` n'existe pas sur
 * l'union). La garde est portée par le compilateur, pas par un témoin qui
 * pourrait ne pas la voir.
 *
 * Et l'état se DÉCLARE à l'appel. La version précédente le déduisait de la
 * présence de la clé (`'joinedAt' in participant`), si bien que `{ joinedAt:
 * undefined }` — ce que produit le `spread` le plus anodin — ressuscitait le
 * fail-closed sans que `tsc` puisse le voir.
 */
export type AdmissionDate =
  | { readonly kind: 'read'; readonly at: Date | string | null }
  | { readonly kind: 'unread' };

/** La date d'admission a été LUE — `null` = la ligne ne la porte pas. */
export const admissionRead = (at: Date | string | null): AdmissionDate => ({ kind: 'read', at });

/** L'appelant DÉCLARE qu'il ne l'a pas lue. */
export const ADMISSION_UNREAD: AdmissionDate = { kind: 'unread' };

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
 *
 * ─── Ce que la marque de révocation exige pour conclure ──────────────────────
 *
 * Une révocation EN ATTENTE se compare à une date d'admission ; sans date, elle
 * ne prouve rien du porteur et la loi **s'abstient**. Ce que coûte l'abstention
 * est borné par la POPULATION que la marque vise, et c'est cette chaîne qui
 * porte la justification — non pas une énumération des écrivains d'aujourd'hui,
 * qui se périme au neuvième (ce module s'est déjà fait prendre deux fois sur
 * cette table) :
 *
 * 1. la marque ne vise que `type: 'anonymous'` (`shareLinkActiveGuestsWhere`) —
 *    un INSCRIT n'est pas dans sa population, la question ne se pose pas ;
 * 2. tout porteur sans compte est tenu par TROIS portes qui projettent toutes
 *    `joinedAt` et appliquent la loi ENTIÈRE : `middleware/auth.ts` (chaque
 *    requête REST), la porte de connexion socket, et le minuteur de session qui
 *    le DÉCONNECTE en ~6 min ;
 * 3. les OCTETS ne partent jamais : `attachmentReadVerdict` projette `joinedAt`
 *    sur ses deux moitiés, donc l'abstention ne remet qu'une adresse SIGNÉE que
 *    la route de fichier refuse ensuite — une vignette cassée, pas un secret.
 *
 * Le prix est donc une période de relecture d'événements vivants à une socket
 * DÉJÀ ouverte, puis la coupure. En face, le fail-closed coûtait à un nouveau
 * venu LÉGITIME le noir total du temps réel — adresse, `except` sur la room du
 * fil, et file hors ligne — sans borne et sans recours.
 */
export function shareLinkRevocationAfterAdmission(params: {
  readonly link: ShareLinkAdmissionRow | null | undefined;
  readonly admittedAt?: AdmissionDate;
}): ShareLinkDeath | null {
  const { link, admittedAt } = params;
  if (!link) return 'missing';
  if (link.isActive === false) return 'closed';
  // Retirer cette branche NE COMPILE PAS : `at` n'existe pas sur l'union. C'est
  // la seule écriture de l'abstention, et elle est portée par le compilateur.
  if (admittedAt === undefined || admittedAt.kind === 'unread') return null;
  if (admittedBeforePendingRevocation(admittedAt.at, link.guestRevocationPendingAt)) return 'revocation-pending';
  return null;
}

/**
 * La loi ENTIÈRE : `null` ⇒ ce lien admet encore son porteur.
 *
 * Fail-CLOSED sur une date ABSENTE (ligne abîmée) ; s'ABSTIENT sur une date non
 * LUE (`'unknown'`) — voir `AdmissionDate`, et la raison complète sur
 * `shareLinkRevocationAfterAdmission`.
 */
export function shareLinkAdmissionEnd(params: {
  readonly link: ShareLinkAdmissionRow | null | undefined;
  readonly admittedAt?: AdmissionDate;
  readonly now: Date;
}): ShareLinkDeath | null {
  const { link, admittedAt, now } = params;
  if (shareLinkHasExpired(link, now)) return 'expired';
  return shareLinkRevocationAfterAdmission({ link, admittedAt });
}

/**
 * Une date d'entrée ABSENTE sous une marque posée vaut « entré avant », et une
 * date dans la marge d'horloge aussi : fail-closed. L'état NON LU n'arrive
 * jamais ici — le type ne le permet pas, et c'est ce qui rend son unique garde
 * falsifiable.
 */
function admittedBeforePendingRevocation(
  joinedAt: Date | string | null,
  pendingAt: Date | string | null | undefined,
): boolean {
  if (!pendingAt) return false;
  if (!joinedAt) return true;
  return new Date(joinedAt).getTime() <= pendingRevocationAdmissionCutoff(new Date(pendingAt)).getTime();
}
