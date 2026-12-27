import crypto from 'crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { enhancedLogger } from '../utils/logger-enhanced';
import { hashPassword } from '../utils/password-hash';
import { clearPendingTwoFactor } from './auth/pending-two-factor';
import { eraseAddressBookOf } from './ContactDirectoryService';
import { eraseAccountScopedRowsOf } from './accountScopedErasure';
import { purgeGameData, type GamePurgeSummary } from './game/GamePurge';
import { eraseSharedTranslationsOfAccount } from './messaging/sharedTranslationErasure';
import { purgePackData, type PackFileStore, type PackPurgeSummary } from './packs/PackPrivacy';
import {
  eraseReadingTelemetryOf,
  type ReadingTelemetryErasure,
} from './social/readingTelemetryErasure';
import { deleteShareLinksRevokingGuests } from '../socketio/deleteShareLinksRevokingGuests';
import { eraseCallTelemetryOf } from './calls/callTelemetryPrivacy';
import { eraseE2EEDataOfUser } from './e2ee/device-retirement';
import { eraseExternalPeerHandlesOpenedBy } from './external-conversation/erase-external-peers';
import { eraseProfileAddressesOf } from './profile-addresses/address-links';
import { eraseProfileLinkVisitsOf } from './profile-link-visits/profileLinkVisits';
import { eraseSentInvitationsOf } from './referrals/emailInvitations';
import type { ShareLinkRevocationLive } from './cleanupExpiredData';
import { bloodProximityRetractorOf } from './bloodLocation/bloodProximityRetraction';
import { eraseKernelOf, type KernelBlobRemover } from './kernel/eraseKernelOf';

const logger = enhancedLogger.child({ module: 'AccountPurgeService' });

export type AccountPurgeSummary = {
  readonly sessionsDeleted: number;
  /** Ses jetons push (#18910) : sans eux, l'appareil resté installé recevrait encore les bannières des groupes dont il reste membre. */
  readonly pushTokensDeleted: number;
  readonly voiceProfileDeleted: number;
  readonly shareLinksDeleted: number;
  readonly notificationsDeleted: number;
  readonly addressBookContactsDeleted: number;
  /** Ses liens de proximité (`UserRelation`, #13927) : la ligne d'une paire dont l'un des deux n'existe plus ne désigne plus personne. */
  readonly relationsDeleted: number;
  /** L'agrégat des échanges par paire (`PairInteractionDay`, #13932) : qui a échangé avec qui, quel jour et combien. */
  readonly pairInteractionDaysDeleted: number;
  /**
   * Les consentements de cercle (`RelationFeatureSetting`, #14399) qu'il a
   * donnés (`ownerId`) et ceux qu'on lui a donnés (`otherId`) : un partage
   * consenti envers un compte effacé ne désigne plus personne (RGPD art. 17).
   */
  readonly relationConsentsDeleted: number;
  /**
   * Ses demandes de lien (`FriendRequest`), envoyées ou reçues, quel qu'en soit le
   * statut (audit #14448, M1) : une demande ACCEPTÉE refaisait de lui un Ami de
   * ses anciens liens (le niveau retombe sur elle sans ligne `UserRelation`), et
   * une demande en attente restait dans la boîte de l'autre, son message compris.
   */
  readonly friendRequestsDeleted: number;
  /** Le journal des suggestions d'amis (#21314), comme lecteur et comme personne proposée. */
  readonly friendSuggestionsDeleted: number;
  readonly contactAliasesDeleted: number;
  readonly contactJoinNoticesDeleted: number;
  readonly arrivalAnnouncementsDeleted: number;
  /** Les traductions PARTAGÉES (#9899) que les participants du compte avaient scellées pour les autres. */
  readonly sharedTranslationsDeleted: number;
  readonly game: GamePurgeSummary;
  readonly packs: PackPurgeSummary;
  /** Ce que le compte a vu, lu, ouvert, fait défiler ou capturé (#10499, O6). */
  readonly readingTelemetry: ReadingTelemetryErasure;
  /** Les lignes d'appel dont la télémétrie et la note ont été effacées (#11277) : la ligne, elle, reste. */
  readonly callTelemetryErased: number;
  /** Ses appareils chiffrés, leurs pré-clés publiques et les enveloppes qui lui restaient adressées (#12543). */
  readonly e2eeErased: { readonly devices: number; readonly preKeys: number; readonly envelopes: number };
  /** Le numéro des amis d'un réseau tiers qu'il avait ouverts (#17117) : gardé pour lui seul, il ne sert plus personne. */
  readonly externalPeerHandlesDeleted: number;
  readonly profileAddressesDeleted: number;
  readonly storyHighlightsDeleted: number;
  /** L'agrégat des visites de son lien de profil, par jour (#19206). */
  readonly profileLinkVisitDaysDeleted: number;
  /** Ses invitations par e-mail (#19207) : chacune porte l'adresse d'un tiers. */
  readonly emailInvitationsDeleted: number;
  /** Ses demandes d'entrée en communauté (#19429) : chacune porte son pays d'arrivée. */
  readonly communityJoinRequestsDeleted: number;
  readonly translationRequestsDeleted: number;
  /** Ses préférences, statistiques, jetons d'authentification, marques personnelles, rôles d'agent et paliers (#4225). */
  readonly accountScopedRowsDeleted: number;
  readonly kernelVaultsErased: number;
};

export type AccountPurgeOptions = {
  /** Le volume des téléversements vu par la purge des packs ; le disque réel par défaut. */
  readonly packFiles?: PackFileStore;
  /**
   * Le vivant que la révocation des invités de ses liens éteint (sockets,
   * appel, position) — résolu à l'appel. Sans lui, la révocation reste entière
   * en base et dans les caches (#10492).
   */
  readonly shareLinkLive?: ShareLinkRevocationLive;
  /**
   * Éteint son partage de position et efface ses clés sans durée de vie (#16987) : le
   * point que ses amis voyaient ne court pas jusqu'à son terme dans un compte effacé.
   * Best-effort chez l'appelant (`endSharedLocationAfter`) ; absent, rien n'est fait.
   */
  readonly endSharedLocation?: (userId: string) => Promise<void>;
  /** Le stockage des parts chiffrées du coffre My Kernel ; celui du processus par défaut. */
  readonly kernelBlobs?: KernelBlobRemover;
};

/**
 * Purge, à l'expiration de la période de grâce (#3632), les données d'un
 * compte supprimé qui ne désignent plus personne une fois le compte effacé :
 * sessions, profil vocal, liens de partage créés par ce compte, notifications
 * qui lui étaient destinées, et son carnet d'adresses synchronisé (#8284 —
 * `eraseAddressBookOf`, qui retire aussi les annonces « X a rejoint Meeshy »
 * faites à d'autres à son sujet : elles désignent un compte qui n'existe plus),
 * et les traductions PARTAGÉES (#9899) que ses participants avaient scellées
 * pour les autres membres (`eraseSharedTranslationsOfAccount`, par
 * `sharedById` — le `Participant.id`, jamais le `User.id`), et les adresses
 * publiées sur sa fiche (#18863, `eraseProfileAddressesOf`, qui ferme leurs
 * liens de suivi : la ligne `User` survit, la cascade de Prisma ne joue donc pas).
 * Certaines de ces lignes sont PARTAGÉES avec un tiers, et c'est assumé : un
 * lien de cercle (`UserRelation`, #13927), l'agrégat des échanges de la paire
 * (`PairInteractionDay`), un consentement de cercle dont le tiers est
 * propriétaire (`RelationFeatureSetting.otherId`, #14399) et une demande de
 * lien envoyée ou reçue (`FriendRequest`, #14448). Chacune ne vaut que par les
 * DEUX comptes qu'elle relie ; l'un effacé, elle ne désigne plus personne, et
 * la garder ferait revivre le compte dans les cercles du tiers. Rien de ce
 * qu'un AUTRE participant continue de VOIR (messages, médias) n'est ici : ces
 * contenus suivent l'anonymisation (#5689, #5690). Les notifications d'AUTRES comptes
 * nées de son activité (un message, une réaction) ne sont PAS visées ici :
 * elles suivent l'anonymisation des messages (#5689).
 *
 * Un identifiant qui n'est pas un ObjectId (vide, indéfini, blanc) est refusé
 * AVANT toute suppression (`INVALID_USER_ID`, audit #14448 M2) : Prisma ignore
 * un champ `undefined`, et `deleteMany({ where: { userId: undefined } })`
 * viserait toute la collection.
 *
 * Idempotent par construction (`deleteMany` sur une ligne déjà absente ne
 * lève pas) : rejouable sans effet de bord si l'appelant retente après un
 * échec partiel.
 *
 * Volontairement HORS DE PORTÉE ici — chacun est un suivi distinct ouvert
 * depuis #3632, jamais une ligne ajoutée à ce module sans sa propre revue :
 *  - les MESSAGES envoyés par ce compte, visibles par d'autres participants —
 *    l'anonymisation doit reprendre exactement la sémantique de « suppression
 *    pour tous » déjà en place (`translations: null, deletedAt: new Date()`,
 *    cf. `routes/messages-writes.ts`), résolue via `Participant.id` puisque
 *    `Message.senderId` référence un `Participant`, pas un `User` (#5689,
 *    livré) ;
 *  - les MÉDIAS (`MessageAttachment` / `PostMedia`) — la suppression PHYSIQUE
 *    des octets a sa propre infrastructure (`AttachmentService.deleteAttachment`,
 *    `reclaimPostMediaBytes`) qu'un lot dédié doit réutiliser, jamais dupliquer
 *    (#5690, livré).
 *
 * Les PACKS (#10151, LP3, suivi distinct de #9141 avec sa propre revue) :
 * choix d'installation, bibliothèque de stickers et ses fichiers, propositions
 * non publiées — le périmètre et ses raisons vivent dans
 * `services/packs/PackPrivacy.ts`, seul accès RGPD aux tables de packs.
 *
 * L'anonymisation de l'IDENTITÉ (`User.username`/`email`/`displayName`/…) est
 * livrée par `anonymizeUserIdentity`, ci-dessous — voir son doc-comment pour la
 * décision produit sur `Participant.displayName` (#5691, partagée avec #5689).
 */
export async function purgeAccountIsolatedData(
  prisma: PrismaClient,
  userId: string,
  options: AccountPurgeOptions = {},
): Promise<AccountPurgeSummary> {
  if (!isValidObjectId(userId)) throw new Error('INVALID_USER_ID');
  const [sessions, pushTokens, voiceProfile, relations, pairInteractionDays, relationConsents, friendRequests, friendSuggestions, contactAliases, shareLinks, notifications, addressBook, sharedTranslations, game, packs, readingTelemetry, callTelemetry, e2ee, externalPeerHandles, profileAddresses, storyHighlights, profileLinkVisitDays, emailInvitations, communityJoinRequests, translationRequests, accountScopedRows, kernelVaults] =
    await Promise.all([
      prisma.userSession.deleteMany({ where: { userId } }),
      prisma.pushToken.deleteMany({ where: { userId } }),
      prisma.userVoiceModel.deleteMany({ where: { userId } }),
      prisma.userRelation.deleteMany({ where: { OR: [{ userLowId: userId }, { userHighId: userId }] } }),
      prisma.pairInteractionDay.deleteMany({ where: { OR: [{ userLowId: userId }, { userHighId: userId }] } }),
      prisma.relationFeatureSetting.deleteMany({ where: { OR: [{ ownerId: userId }, { otherId: userId }] } }),
      prisma.friendRequest.deleteMany({ where: { OR: [{ senderId: userId }, { receiverId: userId }] } }),
      prisma.friendSuggestion.deleteMany({ where: { OR: [{ userId }, { suggestedUserId: userId }] } }),
      prisma.contactAlias.deleteMany({ where: { OR: [{ ownerId: userId }, { targetUserId: userId }] } }),
      // #10492 — les invités de ses liens sont révoqués AVANT la suppression :
      // la ligne emportait la marque d'une révocation différée, et ses invités
      // restaient actifs. Un lien dont la révocation échoue reste, fermé et
      // marqué pour le balayage horaire, et la panne propage.
      deleteShareLinksRevokingGuests({
        prisma,
        io: options.shareLinkLive?.resolveIO?.() ?? null,
        manager: options.shareLinkLive?.resolveManager?.() ?? null,
        where: { createdBy: userId },
      }),
      prisma.notification.deleteMany({ where: { userId } }),
      eraseAddressBookOf(prisma, userId),
      // Une panne PROPAGE, comme celle de chaque suppression voisine : les deux
      // appelants la journalisent. Aucune passe ne la rejoue aujourd'hui — la
      // demande est déjà `GRACE_PERIOD_EXPIRED`, que l'élection horaire ne relit
      // plus (rejeu jusqu'au succès : #10021) ; l'idempotence de la purge
      // l'autorise, elle ne la déclenche pas. La taire ferait compter comme purgé
      // un compte dont des contributions subsistent.
      eraseSharedTranslationsOfAccount(prisma, userId),
      purgeGameData(prisma, userId),
      purgePackData(prisma, userId, { files: options.packFiles }),
      eraseReadingTelemetryOf(prisma, userId),
      eraseCallTelemetryOf(prisma, userId),
      eraseE2EEDataOfUser(prisma, userId),
      eraseExternalPeerHandlesOpenedBy(prisma, userId),
      // #18863 : ses adresses de fiche partent, et leurs liens de suivi se ferment.
      eraseProfileAddressesOf(prisma, userId),
      // #19394 : ses albums « à la une » partent ; les stories qu'ils rangeaient suivent leur propre sort.
      prisma.storyHighlight.deleteMany({ where: { ownerId: userId } }),
      // #19206 : l'agrégat des visites de son lien de profil.
      eraseProfileLinkVisitsOf(prisma, userId),
      // #19207 : ses invitations par e-mail, adresses de tiers comprises.
      eraseSentInvitationsOf(prisma, userId),
      // #19429 : ses demandes d'entrée en communauté — son pays d'arrivée, et une demande qu'on accepterait après lui.
      prisma.communityJoinRequest.deleteMany({ where: { userId } }),
      // #26312 : ce qu'il a demandé à faire traduire.
      prisma.translationRequest.deleteMany({ where: { requesterId: userId } }),
      // #4225 : ce que seul ce compte lit, que la pierre tombale empêchait la cascade d'emporter.
      eraseAccountScopedRowsOf(prisma, userId),
      // Audit de #21482 : son coffre My Kernel, ses clés enveloppées et ses parts chiffrées.
      eraseKernelOf(prisma, userId, options.kernelBlobs),
      // #13937 : l'historique de position du Sang et le journal de ses consultations partent avec le compte.
      prisma.bloodLocationPoint.deleteMany({ where: { ownerId: userId } }),
      prisma.bloodLocationConsultation.deleteMany({ where: { OR: [{ observedId: userId }, { observerId: userId }] } }),
      options.endSharedLocation?.(userId),
      // #20688 : les alertes « un Sang s'approche » qui le nomment, chez chacun de ses Sangs.
      bloodProximityRetractorOf(prisma)({ kind: 'everywhere', ownerId: userId }),
    ]);

  const summary: AccountPurgeSummary = {
    sessionsDeleted: sessions.count,
    pushTokensDeleted: pushTokens.count,
    voiceProfileDeleted: voiceProfile.count,
    relationsDeleted: relations.count,
    pairInteractionDaysDeleted: pairInteractionDays.count,
    relationConsentsDeleted: relationConsents.count,
    friendRequestsDeleted: friendRequests.count,
    friendSuggestionsDeleted: friendSuggestions.count,
    contactAliasesDeleted: contactAliases.count,
    shareLinksDeleted: shareLinks.count,
    notificationsDeleted: notifications.count,
    addressBookContactsDeleted: addressBook.contactsDeleted,
    contactJoinNoticesDeleted: addressBook.joinNoticesDeleted,
    arrivalAnnouncementsDeleted: addressBook.arrivalAnnouncementsDeleted,
    sharedTranslationsDeleted: sharedTranslations,
    game,
    packs,
    readingTelemetry,
    callTelemetryErased: callTelemetry,
    e2eeErased: e2ee,
    externalPeerHandlesDeleted: externalPeerHandles,
    profileAddressesDeleted: profileAddresses,
    storyHighlightsDeleted: storyHighlights.count,
    profileLinkVisitDaysDeleted: profileLinkVisitDays,
    emailInvitationsDeleted: emailInvitations,
    communityJoinRequestsDeleted: communityJoinRequests.count,
    translationRequestsDeleted: translationRequests.count,
    accountScopedRowsDeleted: accountScopedRows,
    kernelVaultsErased: kernelVaults,
  };

  logger.info(
    `[AccountPurge] user=${userId} sessions=${summary.sessionsDeleted} pushTokens=${summary.pushTokensDeleted} voiceProfile=${summary.voiceProfileDeleted} ` +
      `relations=${summary.relationsDeleted} pairInteractionDays=${summary.pairInteractionDaysDeleted} relationConsents=${summary.relationConsentsDeleted} friendRequests=${summary.friendRequestsDeleted} friendSuggestions=${summary.friendSuggestionsDeleted} contactAliases=${summary.contactAliasesDeleted} shareLinks=${summary.shareLinksDeleted} notifications=${summary.notificationsDeleted} ` +
      `addressBook=${summary.addressBookContactsDeleted} joinNotices=${summary.contactJoinNoticesDeleted} ` +
      `arrivalAnnouncements=${summary.arrivalAnnouncementsDeleted} sharedTranslations=${summary.sharedTranslationsDeleted} ` +
      `gameDuos=${summary.game.duosDeleted} ` +
      `packChoices=${packs.choicesDeleted} stickers=${packs.libraryDeleted} packSubmissions=${packs.submissionsDeleted} ` +
      `packsAnonymized=${packs.publishedAnonymized} packFiles=${packs.filesDeleted} packOwnerships=${packs.ownershipsDeleted} partnerProfiles=${packs.partnerProfilesDeleted} ` +
      `impressions=${readingTelemetry.impressions} engagements=${readingTelemetry.engagements} ` +
      `views=${readingTelemetry.views} contentEvents=${readingTelemetry.contentEvents} callTelemetry=${callTelemetry} externalPeerHandles=${externalPeerHandles} profileAddresses=${profileAddresses} storyHighlights=${storyHighlights.count} profileLinkVisitDays=${profileLinkVisitDays} emailInvitations=${emailInvitations} communityJoinRequests=${communityJoinRequests.count} translationRequests=${translationRequests.count} accountScopedRows=${accountScopedRows} kernelVaults=${kernelVaults}`
  );

  return summary;
}

export type AccountIdentityAnonymizeSummary = {
  readonly userId: string;
  readonly anonymized: boolean;
};

/** Préfixe des valeurs de repli — jamais une constante seule (collision `@unique`). */
const ANONYMIZED_MARKER = 'compte-supprime';

/** Le préfixe du `username` d'un compte anonymisé — ce par quoi un rattrapage retrouve les comptes déjà purgés. */
export const ANONYMIZED_USERNAME_PREFIX = `${ANONYMIZED_MARKER}-`;

/** Le pseudo EXACT d'un compte anonymisé : préfixe + ses 24 hex, hors de portée de toute validation de pseudo (≤ 32). */
export function anonymizedUsername(userId: string): string {
  return `${ANONYMIZED_USERNAME_PREFIX}${userId}`;
}

function anonymizedEmail(userId: string): string {
  return `${ANONYMIZED_MARKER}-${userId}@deleted.meeshy.invalid`;
}

/**
 * Anonymise, à l'expiration de la période de grâce (#3632, suivi #5691), la
 * ligne `User` d'un compte supprimé : identité, contact, recherche, secrets
 * d'authentification. La ligne SURVIT — jamais un `delete` — parce que
 * `Participant.userId` et donc `Message.senderId → Participant.id` (#5689)
 * continuent de la référencer pour tout historique visible par d'autres
 * participants.
 *
 * `username`/`email`/`referralCode` portent `@unique` en base : la valeur de
 * repli est dérivée de `userId` (jamais une constante partagée entre deux
 * comptes supprimés), même patron que `jetonConsomme()`
 * (`routes/account-deletion.ts`).
 *
 * Idempotent par construction — `updateMany` filtre sur `username` DÉJÀ
 * anonymisé : rejouable sans effet de bord (`anonymized: false` la seconde
 * fois, jamais d'erreur d'unicité en réappliquant la même valeur).
 *
 * **Décision produit (#5691, partagée avec #5689) — `Participant.displayName`
 * n'est PAS réécrit ici.** C'est une copie dénormalisée, figée par
 * conversation au moment où le participant l'a rejointe — un instantané
 * historique, pas l'identité vivante du compte. Le retranscrire exigerait un
 * balayage non borné de `Participant` sur potentiellement des milliers de
 * conversations, pour un gain de confidentialité marginal : le contenu que ce
 * compte a écrit est anonymisé séparément (#5689, `Message.deletedAt`), et
 * c'est LUI que `privacy.json` promet anonymisé (« les messages … sont
 * anonymisés ») — jamais le nom qui apparaissait à côté. C'est la même
 * sémantique que le dépôt applique déjà à un message supprimé : le contenu
 * disparaît, l'historique structurel (qui a écrit quoi) survit pour les
 * autres participants. `User` — l'identité INTERROGEABLE (recherche,
 * connexion, contact) — est la seule chose que cette fonction anonymise.
 */
export async function anonymizeUserIdentity(
  prisma: Pick<PrismaClient, 'user'>,
  userId: string,
): Promise<AccountIdentityAnonymizeSummary> {
  const username = anonymizedUsername(userId);
  const email = anonymizedEmail(userId);
  const inertPassword = await hashPassword(crypto.randomBytes(32).toString('hex'));

  const result = await prisma.user.updateMany({
    where: { id: userId, username: { not: username } },
    data: {
      username,
      usernameHistory: [],
      email,
      phoneNumber: null,
      phoneCountryCode: null,
      firstName: 'Compte',
      lastName: 'supprimé',
      displayName: null,
      avatar: null,
      banner: null,
      // #10632 — le décor de profil ÉQUIPÉ se voit des autres : il part avec l'avatar et la bannière.
      equippedAvatarRing: null,
      equippedBanner: null,
      equippedBannerFrame: null,
      bio: '',
      // #19395 — la langue de la bio et ses traductions SONT la bio : elles partent avec elle.
      bioLanguage: null,
      bioTranslations: null,
      birthDate: null,
      // #18862 — la ville DÉCLARÉE est une donnée personnelle : elle part avec le compte, et son réglage aussi.
      city: null,
      cityCircle: null,
      // #18739 — le fuseau de l'appareil dit où vit la personne : il part avec le compte, et sa coupure aussi.
      deviceTimeZone: null,
      localTimeSharingDisabledAt: null,
      // #18740 — l'accord au partage du sommeil part avec le compte : plus rien ne se range ensuite.
      sleepSharingConsentedAt: null,
      sleepSharingConsentVersion: null,
      // #18749 — l'accord « je ne me sens pas bien » part avec le compte : plus rien ne se déclare ensuite.
      unwellAlertConsentedAt: null,
      unwellAlertConsentVersion: null,
      // #18750 — l'accord au partage des pas du jour part avec le compte : plus rien ne se rapporte ensuite.
      activitySharingConsentedAt: null,
      activitySharingConsentVersion: null,
      // #24284 — l'accord à l'agent Meeshy part avec le compte : plus rien ne part vers un fournisseur d'IA.
      aiAgentConsentAt: null,
      aiAgentConsentVersion: null,
      // #18742 — la coupure du partage du mode de déplacement est un réglage du compte : elle part avec lui.
      motionSharingDisabledAt: null,
      // #19201 — la couleur d'accent de la vitrine se voit des autres : elle part avec le compte.
      profileAccentColor: null,
      // #19203 — le fantôme global de position est un réglage du compte : il part avec lui.
      locationGhostAt: null,
      searchTokens: [],
      blockedUserIds: [],
      // #20620 — les jours d'activité des trente premiers jours sont une donnée d'usage du compte : ils partent avec lui.
      signupActiveDays: [],
      referralCode: null,
      // Défense en profondeur — le compte est déjà `isActive: false`, donc
      // injoignable par login ; un hash INERTE (jamais une chaîne non-bcrypt,
      // cf. `utils/password-hash.ts`) garantit qu'une comparaison échoue aussi
      // si cette garde venait à sauter ailleurs.
      password: inertPassword,
      pendingEmail: null,
      pendingEmailVerificationToken: null,
      pendingEmailVerificationExpiry: null,
      pendingPhoneNumber: null,
      pendingPhoneVerificationCode: null,
      pendingPhoneVerificationExpiry: null,
      emailVerificationToken: null,
      emailVerificationCode: null,
      emailVerificationExpiry: null,
      emailVerificationDeviceHash: null,
      phoneVerificationCode: null,
      phoneVerificationExpiry: null,
      lastLoginIp: null,
      lastLoginLocation: null,
      lastLoginDevice: null,
      registrationIp: null,
      registrationLocation: null,
      registrationDevice: null,
      twoFactorSecret: null,
      twoFactorBackupCodes: [],
      twoFactorPendingSecret: null,
      // Colonnes du défi d'étape 2 — SITE UNIQUE `services/auth/pending-two-factor.ts`
      // (#4542) : jamais nommées ici, le fragment vient de son propre effaceur.
      ...clearPendingTwoFactor(),
      signalIdentityKeyPublic: null,
      signalIdentityKeyPrivate: null,
      signalRegistrationId: null,
      signalPreKeyBundleVersion: null,
      // `engagementScore`/`currentStreakDays`/`longestStreakDays`/`lastStreakDate`
      // (#5691) : NON réécrits — agrégats d'engagement, pas des données
      // personnelles identifiantes ; les vider casserait des agrégats globaux
      // sans bénéfice de confidentialité (décision confirmée, pas par défaut).
    },
  });

  const anonymized = result.count > 0;
  logger.info(`[AccountAnonymize] user=${userId} anonymized=${anonymized}`);

  return { userId, anonymized };
}
