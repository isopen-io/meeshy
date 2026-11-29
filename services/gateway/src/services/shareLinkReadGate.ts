/**
 * LA PORTE de lecture d'une participation entrée par LIEN DE PARTAGE — un lien
 * ÉCHU la ferme.
 *
 * Le lien répond à DEUX questions sur la même ligne, et elles restent séparées
 * (doc-comment de `messages-list.ts`) : la PORTE, ici, et le PLANCHER de
 * lecture, rendu par `historyFloor.ts` — qui dit de lui-même qu'il ne refuse
 * pas un lien expiré. La porte vivait INLINE dans `GET /conversations/:id/messages`,
 * seule surface à la tenir : la liste des favoris de message (#7377) servait
 * donc encore le message vivant d'une conversation dont le fil refusait la
 * lecture (403 `SHARE_LINK_EXPIRED`). Une porte qu'une seule surface tient est
 * une porte qu'on contourne par la surface voisine — elle vit donc ici, et le
 * fil l'appelle comme les autres.
 *
 * **La règle n'est pas la même pour les DEUX populations qu'un lien admet, et
 * c'est mesuré, pas supposé (#20906, audit adversarial).** Un lien admet des
 * invités ANONYMES (`type: 'anonymous'`, que `revokeShareLinkGuests` révoque)
 * et des INSCRITS, que `link-admission.ts` appelle « un membre à part
 * entière » et que RIEN ne révoque — `shareLinkActiveGuestsWhere` porte
 * `type: 'anonymous'`. Juger les quatre morts sans regarder le `type`
 * expulsait donc du temps réel, des octets et de la FILE HORS LIGNE la seule
 * population que personne n'avait décidé d'expulser, pendant que
 * `GET …/messages` continuait de lui servir le fil. Le sort de l'inscrit entré
 * par lien est une décision produit ouverte (#20896) : jusqu'à ce qu'elle soit
 * prise, seule l'ÉCHÉANCE le ferme — l'état d'avant ce lot, à l'identique.
 *
 * Pour l'invité ANONYME, la règle du fil tenait que seule la date d'expiration
 * ferme, un lien INTROUVABLE ne fermant rien (#3734) parce qu'un autre chemin
 * retire l'accès des invités d'un lien retiré. Ce lot la resserre pour lui
 * seul : la fermeture et la suppression ferment aussi, parce que la seule ligne
 * anonyme qui SURVIT à l'une ou l'autre est une ligne que la révocation a
 * manquée — et là, fail-closed est le bon sens d'erreur.
 *
 * **Ne pas lire ces phrases comme « un lien introuvable n'a aucun effet ».**
 * Depuis #17140 il BORNE la lecture (`historyFloor.historyFloorFor` rend
 * `joinedAt`) : ce module décide d'une PORTE, celui-là d'une FENÊTRE, et les
 * deux ne se déduisent pas l'un de l'autre.
 * `maxUses` n'y entre pas (#4827) : il compte des ADMISSIONS, pas un droit de
 * lire.
 */
import type { FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { logger } from '../utils/logger';
import { sendForbidden } from '../utils/response';
import type { HistoryReader } from './historyFloor';

/** Ce qu'il faut d'une ligne `ConversationShareLink` pour trancher. `null` = introuvable. */
export type ShareLinkExpiry = { readonly expiresAt?: Date | string | null } | null | undefined;

export function shareLinkHasExpired(link: ShareLinkExpiry, now: Date = new Date()): boolean {
  if (!link?.expiresAt) return false;
  return new Date(link.expiresAt).getTime() < now.getTime();
}

/**
 * La RÉPONSE d'une porte fermée — site unique, pour que le fil, la recherche,
 * les épinglés et le fil de réponses refusent avec les mêmes mots et le même
 * code machine (`SHARE_LINK_EXPIRED`), que les clients branchent.
 */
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
 * rentre par le lien. Un lien resté fermé ne dépend pas d'elle
 * (`linkIsActive`).
 */
export const GUEST_ADMISSION_CLOCK_MARGIN_MS = 10_000;

/** Le dernier instant d'entrée qu'une révocation en attente depuis `pendingAt` retire. */
export function pendingRevocationAdmissionCutoff(pendingAt: Date): Date {
  return new Date(new Date(pendingAt).getTime() + GUEST_ADMISSION_CLOCK_MARGIN_MS);
}

/**
 * CE QU'IL FAUT SAVOIR D'UN LIEN pour dire s'il admet encore — les QUATRE
 * faits, pas le seul premier (#20906).
 *
 * `loadGuestShareLinkGate` les projette tous (et `guestAccessEnd` les juge),
 * pendant que `withoutClosedShareLinks` — la porte des FICHIERS et des
 * audiences — ne lisait que l'échéance. Un lien FERMÉ par un admin, SUPPRIMÉ,
 * ou en révocation DIFFÉRÉE y répondait donc « admis », et ses invités
 * téléchargeaient les fichiers de la conversation.
 *
 * **Ce n'est PAS le site unique du dépôt, et la première rédaction de ce
 * commentaire l'affirmait** (« le dépôt lisait ce fait à DEUX endroits ») :
 * l'audit adversarial en a relevé HUIT, dont six jugent encore sur la seule
 * échéance — `messages-list.ts`, `messageReadAccess.readingLawOf`,
 * `readerShareLinkHasExpired` et `loadExpiredShareLinkConversationIds`
 * ci-dessous, et `captureNoticeVisibility`. Ce fichier porte donc deux énoncés
 * de la même règle, et c'est #20916 qui les réconcilie. Pour l'invité ANONYME
 * ces six-là ne s'ouvrent pas (`middleware/auth.ts` interroge `guestAccessEnd`
 * à chaque requête) : l'exposition est bornée aux INSCRITS entrés par lien,
 * c'est-à-dire à la population de #20896.
 *
 * > **Une énumération de sites porte DEUX affirmations** — « ces sites
 * > appliquent la règle » (vérifiable) et « ce sont les sites où la règle
 * > s'applique » (presque jamais vérifiée). La seconde était fausse ici, dans
 * > le commentaire d'en-tête du fichier qui PORTE la règle.
 */
/**
 * Les trois faits sont REQUIS, et c'est la garde que le compilateur rend
 * (audit adversarial de #20906). Déclarés optionnels, un appelant qui
 * sous-projetait retombait EN SILENCE sur « la date seule » — le défaut même
 * que ce lot répare — sans erreur de compilation ni témoin rouge : mesuré,
 * `{ expiresAt: null }` admettait un lien FERMÉ. Un champ non projeté vaut
 * `undefined`, donc une loi qui le lit répond pour tout le monde, et seule la
 * forme du TYPE peut le refuser.
 */
export type ShareLinkAdmissionFacts = {
  readonly expiresAt: Date | string | null;
  readonly guestRevocationPendingAt: Date | string | null;
  readonly isActive: boolean | null;
};

/** La LIGNE du lien n'existe plus — une forme à part, pour que le type ci-dessus reste total. */
export type MissingShareLink = { readonly missing: true };

export const MISSING_SHARE_LINK: MissingShareLink = { missing: true };

export type ShareLinkAdmission = ShareLinkAdmissionFacts | MissingShareLink;

/** La projection que `shareLinkStillAdmits` exige — à copier, jamais à retaper. */
export const SHARE_LINK_ADMISSION_SELECT = {
  id: true,
  expiresAt: true,
  guestRevocationPendingAt: true,
  isActive: true,
} as const;

/**
 * QUELLE population le lien admet — le discriminant qui décide combien de
 * morts s'appliquent. `'anonymous'` : les quatre. `'registered'` : l'échéance
 * seule, jusqu'à #20896. Il se dérive de `Participant.type`, jamais d'une
 * absence de `userId` : une ligne anonyme n'en a pas, mais une ligne dont la
 * projection a omis `userId` n'en a pas non plus.
 */
export type LinkGuestKind = 'anonymous' | 'registered';

export const linkGuestKindOf = (type: string | null | undefined): LinkGuestKind =>
  type === 'anonymous' ? 'anonymous' : 'registered';

/** L'invité dont on juge l'admission : sa date d'entrée et sa population. */
export type LinkGuestFacts = {
  readonly joinedAt: Date | null | undefined;
  readonly kind: LinkGuestKind;
};

/**
 * **CE LIEN ADMET-IL ENCORE l'invité entré à `joinedAt` ?** — la loi des quatre
 * morts d'un lien, déclarée UNE fois (#20906).
 *
 * Elle ne regarde que le LIEN : la participation (active, jamais bannie) est la
 * question de `PARTICIPATION_VIVANTE`, que les appelants posent déjà dans leur
 * `where`. `guestAccessEnd` compose les deux pour les sessions, et distingue en
 * plus `'link-expired'` de `'revoked'` parce que ses deux refus n'ont pas le
 * même code machine.
 *
 * `joinedAt` ne décide QUE sous une révocation en attente, et il y est
 * fail-closed : une date d'entrée inconnue vaut « entré avant la fermeture ».
 * Un appelant qui ne le projette pas est donc sûr au cas nominal (aucune
 * révocation en attente) et strict dans la fenêtre d'une fermeture — jamais
 * laxiste.
 *
 * **L'ÉCHÉANCE se juge avant le `kind`, les trois autres morts après.** C'est
 * l'ordre qui tient la rétrocompatibilité : l'échéance fermait déjà les deux
 * populations avant ce lot, les trois autres n'en fermaient aucune. Inverser
 * les deux tests expulserait l'inscrit d'un lien échu — une régression que la
 * seule lecture du `kind` ne montre pas.
 */
export function shareLinkStillAdmits(
  link: ShareLinkAdmission,
  guest: LinkGuestFacts,
  now: Date = new Date(),
): boolean {
  if ('missing' in link) return guest.kind !== 'anonymous';
  if (shareLinkHasExpired(link, now)) return false;
  if (guest.kind !== 'anonymous') return true;
  if (link.isActive === false) return false;
  return !admittedBeforePendingRevocation(guest.joinedAt, link.guestRevocationPendingAt);
}

/**
 * Une date d'entrée inconnue sous une marque posée vaut « entré avant », et
 * une date dans la marge d'horloge aussi : fail-closed.
 */
function admittedBeforePendingRevocation(
  joinedAt: Date | null | undefined,
  pendingAt: Date | string | null | undefined,
): boolean {
  if (!pendingAt) return false;
  if (!joinedAt) return true;
  return new Date(joinedAt).getTime() <= pendingRevocationAdmissionCutoff(new Date(pendingAt)).getTime();
}

export const SHARE_LINK_EXPIRED_CODE = 'SHARE_LINK_EXPIRED';

export function refuseExpiredShareLink(reply: FastifyReply): void {
  return sendForbidden(reply, 'This share link has expired', { code: SHARE_LINK_EXPIRED_CODE });
}

/**
 * Forme PAR LECTEUR, pour les routes qui lisent UNE conversation sans avoir
 * d'autre raison de charger la ligne du lecteur (#7388) : la recherche, les
 * épinglés, le fil de réponses. Le fil (`messages-list.ts`) tient déjà la ligne
 * et le lien ; il n'appelle que `shareLinkHasExpired`.
 *
 * Le lecteur se lit par la même règle que le plancher
 * (`historyReaderFromAuthContext` : `participantId` d'abord), pour que les deux
 * réponses ne divergent pas sur qui est l'appelant.
 *
 * Propage ses erreurs — fail-CLOSED : le `try/catch` de la route en fait un 500,
 * jamais une lecture servie sur la foi d'une porte illisible.
 */
export async function readerShareLinkHasExpired(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>,
  params: { readonly conversationId: string; readonly reader: HistoryReader | null },
  now: Date = new Date(),
): Promise<boolean> {
  const { conversationId, reader } = params;
  if (!reader) return false;

  const row = await prisma.participant.findFirst({
    where: reader.kind === 'anonymous'
      ? { id: reader.participantId, conversationId, isActive: true }
      : { userId: reader.userId, conversationId, isActive: true },
    select: { shareLinkId: true },
  });
  if (!row?.shareLinkId) return false;

  const link = await prisma.conversationShareLink.findUnique({
    where: { id: row.shareLinkId },
    select: { expiresAt: true },
  });
  return shareLinkHasExpired(link, now);
}

/** Une participation telle que les lecteurs multi-conversations la chargent. */
export type LinkedParticipation = {
  readonly conversationId: string;
  readonly shareLinkId?: string | null;
};

/**
 * Forme ENSEMBLISTE pour les lectures qui traversent PLUSIEURS conversations
 * (la liste des favoris) : les conversations dont la porte est fermée, en UNE
 * lecture des seuls liens concernés.
 *
 * Fail-CLOSED : une lecture de liens qui échoue ferme toutes les conversations
 * dont un lien décidait — une porte illisible est une porte fermée, comme un
 * plancher illisible (`loadHistoryFloorsOrFail`). Les participations sans lien
 * ne dépendent de rien ici, et restent ouvertes quoi qu'il arrive.
 */
export async function loadExpiredShareLinkConversationIds(
  prisma: Pick<PrismaClient, 'conversationShareLink'>,
  participations: readonly LinkedParticipation[],
  now: Date = new Date(),
): Promise<ReadonlySet<string>> {
  const linked = participations.filter(
    (participation): participation is LinkedParticipation & { readonly shareLinkId: string } =>
      typeof participation.shareLinkId === 'string' && participation.shareLinkId.length > 0,
  );
  if (linked.length === 0) return new Set();

  try {
    const links = await prisma.conversationShareLink.findMany({
      where: { id: { in: [...new Set(linked.map((participation) => participation.shareLinkId))] } },
      select: { id: true, expiresAt: true },
    });
    const expired = new Set(links.filter((link) => shareLinkHasExpired(link, now)).map((link) => link.id));
    return new Set(linked.filter((participation) => expired.has(participation.shareLinkId)).map((p) => p.conversationId));
  } catch (error) {
    logger.warn('[share-link-gate] lookup failed, closing every conversation a link decides', {
      error: error instanceof Error ? error.message : String(error),
    });
    return new Set(linked.map((participation) => participation.conversationId));
  }
}

/**
 * Le lien par lequel un INVITÉ est entré : la colonne de la participation
 * d'abord (`readerShareLinkHasExpired` lit la même), la session embarquée en
 * repli — les deux sont posées à l'entrée par lien (`link-admission.ts`).
 */
export type GuestShareLinkRow = {
  readonly shareLinkId?: string | null;
  readonly anonymousSession?: { readonly shareLinkId?: string | null } | null;
};

export function guestShareLinkId(guest: GuestShareLinkRow): string | null {
  return guest.shareLinkId || guest.anonymousSession?.shareLinkId || null;
}

/**
 * L'échéance du lien d'un invité — `null` sans lien, sans échéance, ou lien
 * introuvable (la règle du fil : un lien retiré révoque ses invités par
 * `revokeShareLinkGuests`, pas par cette porte).
 *
 * Propage ses erreurs — fail-CLOSED : la résolution de session qui l'appelle
 * refuse la session plutôt que de la servir sur la foi d'un lien illisible.
 */
export async function loadGuestShareLinkExpiry(
  prisma: Pick<PrismaClient, 'conversationShareLink'>,
  guest: GuestShareLinkRow,
): Promise<Date | null> {
  return (await loadGuestShareLinkGate(prisma, guest)).expiresAt;
}

/**
 * Ce que la garde commune d'un invité lit de son lien, en UNE lecture :
 * l'échéance, et la révocation DIFFÉRÉE en attente (#10470) — un gros lien
 * fermé sans attendre l'éviction de ses invités. Erreurs propagées
 * (fail-CLOSED). Un lien INTROUVABLE n'a pas d'échéance, mais il est déclaré
 * (`missing`, #10492) : la garde commune refuse l'invité qui lui survit.
 */
export type GuestShareLinkGate = {
  readonly expiresAt: Date | null;
  readonly revocationPendingAt: Date | null;
  /** `null` : lien introuvable (ou sans lien) — `missing` dit lequel des deux. */
  readonly isActive: boolean | null;
  /** #10492 — l'invité porte un lien dont la ligne n'existe plus : la garde commune le refuse. */
  readonly missing: boolean;
};

export async function loadGuestShareLinkGate(
  prisma: Pick<PrismaClient, 'conversationShareLink'>,
  guest: GuestShareLinkRow,
): Promise<GuestShareLinkGate> {
  const shareLinkId = guestShareLinkId(guest);
  if (!shareLinkId) return { expiresAt: null, revocationPendingAt: null, isActive: null, missing: false };
  const link = await prisma.conversationShareLink.findUnique({
    where: { id: shareLinkId },
    select: { expiresAt: true, guestRevocationPendingAt: true, isActive: true },
  });
  return {
    expiresAt: link?.expiresAt ? new Date(link.expiresAt) : null,
    revocationPendingAt: link?.guestRevocationPendingAt ? new Date(link.guestRevocationPendingAt) : null,
    isActive: typeof link?.isActive === 'boolean' ? link.isActive : null,
    missing: link === null || link === undefined,
  };
}

/**
 * LA GARDE COMMUNE d'un invité (#10437) : son lien a-t-il expiré ? Appelée par
 * les deux résolutions de session anonyme — `middleware/auth.ts` (toute
 * requête REST, lecture ou écriture) et `AuthHandler` (connexion socket, et
 * minuteur d'échéance d'une session déjà connectée). Les quatre portes de
 * lecture par route (#7388) restent : elles couvrent aussi l'inscrit entré par
 * lien, que cette garde ne voit pas.
 */
export async function guestShareLinkHasExpired(
  prisma: Pick<PrismaClient, 'conversationShareLink'>,
  guest: GuestShareLinkRow,
  now: Date = new Date(),
): Promise<boolean> {
  return shareLinkHasExpired({ expiresAt: await loadGuestShareLinkExpiry(prisma, guest) }, now);
}

/** La cause TYPÉE d'un refus de session invitée pour lien échu — traduite en 403 `SHARE_LINK_EXPIRED`. */
export class ShareLinkExpiredError extends Error {
  constructor() {
    super('This share link has expired');
    this.name = 'ShareLinkExpiredError';
  }
}
