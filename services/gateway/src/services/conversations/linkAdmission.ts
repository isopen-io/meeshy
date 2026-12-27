/**
 * La loi d'admission UNIQUE d'un lien de partage — #4167.
 *
 * Deux portes appliquaient deux polices au même lien : `POST
 * /anonymous/join/:linkId` (`routes/anonymous.ts`) contrôlait neuf propriétés
 * du lien, sa jumelle authentifiée `POST /conversations/join/:linkId`
 * (`routes/conversations/sharing.ts`) n'en contrôlait que deux — si bien qu'un
 * lien « à usage unique » était réutilisable indéfiniment par un compte
 * inscrit. `admitLinkEntry` est l'endroit unique où cette question se
 * tranche, pour les DEUX identités, dans l'ORDRE fixé par l'issue :
 *
 *   isActive → expiresAt → isConversationClosed (410) → maxUses →
 *   maxConcurrentUsers → maxUniqueSessions → allowedCountries →
 *   allowedIpRanges → requireAccount → bannissement → resolveConversationEntry
 *
 * Une porte qui a besoin d'admettre un visiteur APPELLE cette fonction ; elle
 * ne recopie jamais la séquence — c'est exactement la dérive que #4167 ferme.
 *
 * ─── CE QUE LA FONCTION NE FAIT PAS ──────────────────────────────────────────
 *
 * Sa signature — `{ link, identity, request } → Verdict` — ne prend
 * délibérément AUCUN corps de requête. `allowedLanguages`, `requireEmail`,
 * `requireNickname`, `requireBirthday` dépendent de ce que le VISITEUR
 * soumet, pas du lien ni de son identité : ce sont des validations de forme,
 * qu'un appelant fait APRÈS avoir reçu un verdict `granted`. Les mélanger ici
 * ferait de cette loi une loi de FORMULAIRE plutôt qu'une loi d'ACCÈS.
 *
 * ─── `maxUses` BORNE L'ADMISSION, JAMAIS LA LECTURE (#4827) ──────────────────
 *
 * `currentUses` compte des ADMISSIONS et le prouve par son unique incrément —
 * `claimLinkUse` (`routes/conversations/link-admission.ts`) : une « use » EST
 * une entrée. Le seuil de la séquence ci-dessous, et le `WHERE` atomique qui le
 * revérifie au moment d'écrire, sont donc les DEUX seuls sites du dépôt où ce
 * compteur a le droit de décider d'un accès.
 *
 * `GET /conversations/:id/messages` le relisait sur la ligne du lien du
 * PARTICIPANT, APRÈS l'admission (403 `SHARE_LINK_MAX_USES`). Le N-ième admis —
 * celui dont l'entrée vient précisément de porter `currentUses` à `maxUses` —
 * recevait son 201, son cookie, ses droits, et un fil illisible ; un lien
 * `maxUses:1` était donc inutilisable par son unique invité. Cette relecture
 * est RETIRÉE : elle faisait d'un compteur d'entrées une garde de PERMISSION,
 * deux notions qu'aucune ligne ne relie. Les états du LIEN (`isActive`,
 * `expiresAt`, conversation close) restent, eux, opposables à la lecture.
 *
 * Un vrai plafond de LECTURE (« N personnes peuvent LIRE ») serait un champ
 * DISTINCT, refusé à l'APERÇU avant la jonction — jamais ce compteur-ci.
 *
 * ─── LA DÉCISION DU 2026-08-29 SUR `allowedCountries` / `allowedIpRanges` ────
 *
 * `trustProxy` est posé depuis #4137 (`server.ts`) : `request.ip` reflète
 * désormais la vraie IP du visiteur, pas celle du conteneur Traefik.
 * `allowedIpRanges` est donc RÉEL et reste appliqué ci-dessous.
 *
 * `allowedCountries` était DÉCORATIF sous #4167 : l'ancienne
 * `extractCountryFromIP` devinait un pays sur le premier octet de l'IP.
 * La base GeoIP locale est en place (#9609) : #19503 réapplique le champ
 * ci-dessous, lu sur `request.ip` via `GeoIPService.lookup`. Une liste
 * non vide et aucun pays lu (base absente, adresse inconnue) REFUSE
 * (fail-closed) — jamais d'admission silencieuse sur une restriction demandée.
 *
 * ─── LE `bannissement` D'UN INVITÉ SANS COMPTE ───────────────────────────────
 *
 * `resolveConversationEntry` clé sa lecture sur `(conversationId, User.id)` —
 * un invité n'en a pas : chaque jointure lui crée une ligne `Participant`
 * NEUVE (`routes/anonymous.ts`, inchangé par ce lot). Il n'existe donc, dans
 * tout le dépôt, AUCUN mécanisme qui retrouve « cet invité précis a déjà été
 * banni de cette conversation » — bannir un participant anonyme aujourd'hui
 * ferme SA ligne, pas la porte. Étendre le bannissement à une identité sans
 * compte persistant (par IP, empreinte d'appareil…) est une capacité NEUVE,
 * hors du critère 1 de #4167 (qui unifie ce qui EXISTE des deux côtés) — elle
 * est signalée en suivi, pas ajoutée ici en silence.
 */

import type { Prisma } from '@meeshy/shared/prisma/client';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { shareLinkActiveGuestsWhere } from '../../socketio/shareLinkGuestsWhere';
import {
  isConversationClosed,
  type ConversationTerminalStateRow,
} from '../messaging/conversationWriteAdmission';
import {
  resolveConversationEntry,
  type ConversationEntryDecision,
  type ConversationEntryReader,
} from './conversationEntryAdmission';
import { isIpInRange } from '../../utils/ip-range';
import { newMemberRefusal, type NewMemberRefusalCode } from './newMemberAdmission';
import { GeoIPService } from '../GeoIPService';

/** D'où vient qui entre — jamais du CHEMIN appelé, toujours de la créance. */
export type LinkAdmissionIdentity =
  | { readonly kind: 'guest' }
  | { readonly kind: 'registered'; readonly userId: string };

/**
 * Les colonnes de `ConversationShareLink` que la loi lit. Un sous-ensemble
 * délibéré (structural) : un appelant qui tient le rang Prisma complet le
 * passe tel quel, un test construit un objet littéral minimal.
 */
export interface LinkAdmissionShareLink {
  readonly id: string;
  readonly conversationId: string;
  readonly isActive: boolean;
  readonly expiresAt: Date | null;
  readonly maxUses: number | null;
  readonly currentUses: number;
  readonly maxConcurrentUsers: number | null;
  readonly maxUniqueSessions: number | null;
  readonly currentUniqueSessions: number;
  readonly allowedIpRanges: readonly string[];
  // #19503 — absent (appelant minimal) ou vide = aucune restriction par pays.
  readonly allowedCountries?: readonly string[];
  readonly requireAccount: boolean;
}

export interface LinkAdmissionRequestInfo {
  /** IP résolue de l'appelant — `request.ip` sous `trustProxy` (#4137). */
  readonly ip: string;
}

/**
 * Les six codes que #4167 fixe pour `POST /links/:key/members` — exhaustifs :
 * toute autre situation est un `granted`.
 */
export type LinkAdmissionRefusalCode =
  | 'LINK_EXPIRED'
  | 'CONVERSATION_CLOSED'
  | 'LINK_EXHAUSTED'
  | 'REGION_NOT_ALLOWED'
  /** #19503 — pays lu dans la base GeoIP locale hors `allowedCountries`, ou aucun pays lu (fail-closed). */
  | 'COUNTRY_NOT_ALLOWED'
  | 'ACCOUNT_REQUIRED'
  | 'BANNED'
  /**
   * #16695 — le salon appartient à une communauté PRIVÉE : n'y entre qu'un de
   * ses membres actifs, ou quiconque par le lien d'un créateur, administrateur
   * ou modérateur de la communauté. Posé par `performLinkJoin`, après la loi
   * du lien — la communauté n'est pas une propriété du lien.
   */
  | 'COMMUNITY_MEMBERS_ONLY'
  /**
   * #20930 — la relecture de l'appartenance, après l'écriture de la ligne, a
   * levé : la ligne s'est refermée (fail-closed), et la personne réessaie —
   * ce n'est pas un refus.
   */
  | 'COMMUNITY_MEMBERSHIP_UNVERIFIABLE'
  /**
   * #17117 — une conversation externe n'a qu'un membre Meeshy, et #16188 — un
   * tête-à-tête chiffré de bout en bout reste à deux : un lien qui y mènerait
   * (écrit avant la garde de création) n'y fait entrer personne.
   */
  | NewMemberRefusalCode;

export interface LinkAdmissionRefusal {
  readonly granted: false;
  readonly status: 410 | 409 | 403 | 503;
  readonly code: LinkAdmissionRefusalCode;
  readonly message: string;
}

export interface LinkAdmissionGrant {
  readonly granted: true;
  /**
   * `resolveConversationEntry` pour un inscrit ; toujours `{outcome:'create'}`
   * pour un invité — cf. doc-tête § bannissement.
   */
  readonly entry: ConversationEntryDecision;
}

export type LinkAdmissionVerdict = LinkAdmissionRefusal | LinkAdmissionGrant;

export type LinkAdmissionReader = ConversationEntryReader & {
  readonly participant: { count(args: { where: Prisma.ParticipantWhereInput; take: number }): Promise<number> };
};

export interface AdmitLinkEntryParams {
  readonly prisma: LinkAdmissionReader;
  readonly link: LinkAdmissionShareLink;
  readonly conversation: (ConversationTerminalStateRow & { readonly type?: string | null; readonly encryptionMode: string | null }) | null;
  readonly identity: LinkAdmissionIdentity;
  readonly request: LinkAdmissionRequestInfo;
}

function refuse(
  status: 410 | 409 | 403,
  code: LinkAdmissionRefusalCode,
  message: string
): LinkAdmissionRefusal {
  return { granted: false, status, code, message };
}

/**
 * Prédicat explicite plutôt qu'un simple `!verdict.granted` au site
 * d'appel : `tsconfig.json` du gateway porte `strict: false` /
 * `strictNullChecks: false`, sous lequel la narrowing automatique d'union
 * discriminée sur un littéral booléen ne se propage pas de façon fiable à
 * travers un `Promise` awaité (mesuré — `tsc` refusait `refusal: verdict`
 * après `if (!verdict.granted)`). Un garde de type NOMMÉ, lui, narrow
 * toujours.
 */
export function isLinkAdmissionRefusal(
  verdict: LinkAdmissionVerdict
): verdict is LinkAdmissionRefusal {
  return verdict.granted === false;
}

/**
 * Les places se recomptent à chaque entrée : `currentConcurrentUsers` ne baisse qu'au départ volontaire d'un invité, et
 * un lien dont l'hôte avait retiré les invités restait plein pour toujours (#26473).
 */
async function isFullOfGuests(prisma: LinkAdmissionReader, linkId: string, places: number): Promise<boolean> {
  const present = await prisma.participant.count({
    where: { AND: [PARTICIPATION_VIVANTE, shareLinkActiveGuestsWhere(linkId)] },
    take: places,
  });
  return present >= places;
}

/**
 * La loi, une fois. Voir le doc-tête du fichier pour l'ordre : `allowedCountries`
 * et `allowedIpRanges` sont tous deux réels (#19503, #4167).
 */
export async function admitLinkEntry(
  params: AdmitLinkEntryParams
): Promise<LinkAdmissionVerdict> {
  const { prisma, link, conversation, identity, request } = params;

  if (!link.isActive) {
    return refuse(410, 'LINK_EXPIRED', "Ce lien n'est plus actif");
  }

  if (link.expiresAt !== null && link.expiresAt < new Date()) {
    return refuse(410, 'LINK_EXPIRED', 'Ce lien a expiré');
  }

  // Porte sur ce vers quoi le lien POINTE, pas sur le lien lui-même : une
  // clôture n'éteint aucun lien de partage (cf. `conversationEntryAdmission.ts`
  // § « L'ÉTAT DU CONTENEUR »).
  if (isConversationClosed(conversation)) {
    return refuse(410, 'CONVERSATION_CLOSED', 'Cette conversation est terminée');
  }

  const closedToNewMembers = conversation ? newMemberRefusal({ type: conversation.type, encryptionMode: conversation.encryptionMode }) : null;
  if (closedToNewMembers) {
    return refuse(409, closedToNewMembers.code, closedToNewMembers.message);
  }

  if (link.maxUses !== null && link.currentUses >= link.maxUses) {
    return refuse(409, 'LINK_EXHAUSTED', "Ce lien a atteint sa limite d'utilisation");
  }

  if (link.maxConcurrentUsers !== null && (await isFullOfGuests(prisma, link.id, link.maxConcurrentUsers))) {
    return refuse(409, 'LINK_EXHAUSTED', "Nombre maximum d'utilisateurs concurrents atteint");
  }

  if (
    link.maxUniqueSessions !== null &&
    link.currentUniqueSessions >= link.maxUniqueSessions
  ) {
    return refuse(409, 'LINK_EXHAUSTED', 'Ce lien a atteint sa limite de sessions');
  }

  if (link.allowedCountries !== undefined && link.allowedCountries.length > 0) {
    let country: string | null = null;
    try {
      country = (await new GeoIPService().lookup(request.ip))?.country?.toUpperCase() ?? null;
    } catch {
      country = null;
    }
    if (country === null || !link.allowedCountries.some((allowed) => allowed.toUpperCase() === country)) {
      return refuse(403, 'COUNTRY_NOT_ALLOWED', 'Accès non autorisé depuis votre pays');
    }
  }

  if (link.allowedIpRanges.length > 0) {
    const allowed = link.allowedIpRanges.some((range) => isIpInRange(request.ip, range));
    if (!allowed) {
      return refuse(403, 'REGION_NOT_ALLOWED', 'Accès non autorisé depuis votre adresse IP');
    }
  }

  if (identity.kind === 'guest' && link.requireAccount) {
    return refuse(403, 'ACCOUNT_REQUIRED', 'Un compte est requis pour rejoindre cette conversation');
  }

  // Un invité n'a pas de `User.id` à retrouver : chaque jointure lui crée une
  // ligne neuve (cf. doc-tête § bannissement). Rien à résoudre de plus.
  if (identity.kind === 'guest') {
    return { granted: true, entry: { outcome: 'create' } };
  }

  const entry = await resolveConversationEntry({
    prisma,
    conversationId: link.conversationId,
    userId: identity.userId,
    conversation,
  });

  if (entry.outcome === 'closed') {
    // Ne devrait plus survenir (la clôture est déjà tranchée plus haut) —
    // fail-closed si l'état a divergé entre les deux lectures.
    return refuse(410, 'CONVERSATION_CLOSED', 'Cette conversation est terminée');
  }

  if (entry.outcome === 'banned') {
    return refuse(403, 'BANNED', 'Vous avez été banni de cette conversation');
  }

  return { granted: true, entry };
}
