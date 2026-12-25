import { resolvedSendRight, type ParticipantRightsOverride } from './participant-rights.js';
import { isPrivilegedPlatformRole } from './platform-privilege.js';

/**
 * **LES DEUX FORMES DE L'ABSENCE SONT ACCEPTÉES** (#6985). Sous
 * `exactOptionalPropertyTypes` — actif dans `apps/web-v2` —, `avatar?: string |
 * null` décrit une propriété ABSENTE ou valant `string | null`, mais REFUSE une
 * propriété PRÉSENTE valant `undefined`. Or c'est exactement la forme du
 * `Participant` du web (`avatar: string | undefined`), et la rampe des visages
 * ne pouvait donc pas appeler la loi partagée sans un cast.
 *
 * Élargir un paramètre d'ENTRÉE ne casse aucun appelant : ces deux types ne
 * décrivent que ce que les fonctions ci-dessous acceptent de LIRE, et
 * `isNonBlank` traite déjà `undefined` et `null` à l'identique. Les deux types
 * bougent ensemble — leur doc-comment les dit « miroir strict », et un miroir
 * qui ne suit qu'à moitié est le début d'une divergence.
 */

/**
 * Forme minimale d'un participant porteur d'un avatar : avatar local optionnel
 * (`Participant.avatar`) + avatar du compte utilisateur lié optionnel (`User.avatar`).
 * Couvre les participants enregistrés, anonymes et les `sender` de message.
 */
export type AvatarBearingParticipant = {
  readonly avatar?: string | null | undefined;
  readonly user?: { readonly avatar?: string | null | undefined } | null | undefined;
};

/**
 * Forme minimale d'un participant porteur d'un nom d'affichage : `displayName`
 * local optionnel (`Participant.displayName`) + `displayName` du compte utilisateur
 * lié optionnel (`User.displayName`).
 */
export type DisplayNameBearingParticipant = {
  readonly displayName?: string | null | undefined;
  readonly user?: { readonly displayName?: string | null | undefined } | null | undefined;
};

const isNonBlank = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim() !== '';

/**
 * Source unique de la résolution de l'avatar à afficher pour un participant.
 *
 * Ordre canonique : avatar **local** du participant (priorité — ex. avatar par
 * conversation) → avatar du **compte utilisateur** lié → `null` (aucune photo).
 *
 * Une chaîne **vide ou blanche** est traitée comme « pas d'avatar » (et non comme
 * une URL valide) : un `avatar: ''` local retombe donc sur l'avatar du compte, et
 * deux valeurs blanches renvoient `null`. Sans cette normalisation, `??` laissait
 * fuir la chaîne vide et le client rendait un `<img src="">` parasite (rechargement
 * de la page courante). Aligne cette source unique sur `getUserDisplayName` (web).
 *
 * Centralise une décision produit jusqu'ici réécrite à la main dans la gateway,
 * supprimant par construction les divergences (fallback local oublié, ordre inversé).
 */
export const resolveParticipantAvatar = (
  participant?: AvatarBearingParticipant | null,
): string | null =>
  [participant?.avatar, participant?.user?.avatar].find(isNonBlank) ?? null;

/**
 * Source unique de la résolution du nom d'affichage porté par un participant.
 *
 * Ordre canonique : `displayName` **local** du participant → `displayName` du
 * **compte utilisateur** lié → `null`. Miroir strict de `resolveParticipantAvatar`
 * pour la même famille de bugs : une chaîne **vide ou blanche** est traitée comme
 * absente, ce qui restaure le fallback compte que `??` court-circuitait (un
 * `displayName: ''` local retombe sur le nom du compte au lieu de le masquer).
 *
 * Ne couvre QUE le niveau `displayName` (local → compte). Les fallbacks
 * `firstName lastName` / `username` restent la responsabilité du client via
 * `getUserDisplayName`, exactement comme aujourd'hui.
 */
export const resolveParticipantDisplayName = (
  participant?: DisplayNameBearingParticipant | null,
): string | null =>
  [participant?.displayName, participant?.user?.displayName].find(isNonBlank) ?? null;

export type AnonymousSenderIdentity = {
  readonly displayName: string;
  readonly username: string;
};

/**
 * Identité d'un auteur SANS COMPTE dans le fil : le nom DONNÉ au formulaire
 * d'entrée prime en nom affiché, le pseudo `ano_…` descend en handle — chacun
 * à sa place, comme pour un inscrit (displayName + @username). Avant ce
 * résolveur, la bulle montrait le pseudo en nom et un handle vide.
 */
export const resolveAnonymousSenderIdentity = (participant: {
  readonly displayName?: string | null;
  readonly anonymousSession?: {
    readonly profile?: {
      readonly firstName?: string | null;
      readonly lastName?: string | null;
    } | null;
  } | null;
}): AnonymousSenderIdentity => {
  const pseudo = participant.displayName?.trim() ?? '';
  const givenName = [
    participant.anonymousSession?.profile?.firstName,
    participant.anonymousSession?.profile?.lastName,
  ]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part.length > 0)
    .join(' ');
  return { displayName: givenName || pseudo, username: pseudo };
};

type AnonymousSessionNames = {
  readonly profile?: {
    readonly firstName?: string | null;
    readonly lastName?: string | null;
  } | null;
};

/**
 * L'auteur d'un message NEUF tel qu'il part vers les clients (#10120) — la
 * réponse de `POST /conversations/:id/messages`, l'accusé de `message:send` et
 * `message:new`. Même forme que la liste des messages : pour un invité, le nom
 * DONNÉ en `displayName` et le pseudo `ano_…` en `username`, résolus par
 * `resolveAnonymousSenderIdentity` ; le profil de session ne sort jamais.
 *
 * Idempotente : un auteur sans `anonymousSession` (un compte, ou un invité
 * déjà servi) repart tel quel — les deux producteurs de `message:new` la
 * rejouent sur la réponse déjà servie.
 */
export const servedMessageSender = <
  T extends {
    readonly type?: string | null;
    readonly displayName?: string | null;
    readonly anonymousSession?: AnonymousSessionNames | null;
  },
>(
  sender: T,
): Omit<T, 'anonymousSession'> & { readonly username?: string } => {
  const { anonymousSession, ...rest } = sender;
  if (sender.type !== 'anonymous' || anonymousSession === undefined || anonymousSession === null) return rest;
  const identity = resolveAnonymousSenderIdentity(sender);
  return { ...rest, displayName: identity.displayName, username: identity.username };
};

type ParticipantActivityFields = {
  readonly isOnline?: boolean | null;
  readonly lastActiveAt?: Date | null;
};

export type ParticipantActivity = {
  readonly isOnline: boolean | null;
  readonly lastActiveAt: Date | null;
};

/**
 * #9071, #26479 — la paire de présence d'un participant vient d'UNE source : le COMPTE
 * pour un inscrit (la ligne `Participant` ne date que son entrée dans la
 * conversation), la ligne elle-même pour une session sans compte, dont elle
 * porte l'activité. Rien n'est inventé : un compte non chargé sert null.
 */
export const participantActivity = (
  row: ParticipantActivityFields & { readonly userId?: string | null; readonly user?: ParticipantActivityFields | null },
): ParticipantActivity => {
  const source = row.userId ? row.user : row;
  return {
    isOnline: source?.isOnline ?? null,
    lastActiveAt: source?.lastActiveAt ?? null,
  };
};

/**
 * Forme minimale d'un rang `Participant` sérialisable vers le fil. Structurelle
 * — la fabrique ne dépend pas du client Prisma, elle ne lit que ce qu'elle
 * déclare ici. Tout champ ABSENT de ce type l'est aussi de la sortie : c'est la
 * seule garantie qui empêche l'état privé par paire (`bannedAt`, `leftAt`,
 * `deletedForMe`, `nickname`, `shareLinkId`, `sessionTokenHash`,
 * `anonymousSession`) de partir sur un chemin sans sérialiseur.
 */
export type SerializableParticipantRow = ParticipantActivityFields & {
  readonly id: string;
  readonly userId?: string | null;
  readonly type?: string | null;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  readonly role?: string | null;
  readonly language?: string | null;
  readonly isActive?: boolean | null;
  readonly joinedAt?: Date | null;
  readonly permissions?: ParticipantRightsOverride | null;
  /**
   * **REQUIS, et c'est le point du lot** (#20292).
   *
   * `permissions` est l'INSTANTANÉ du join ; `anonymousSession.rights` est le
   * DELTA que l'hôte pose, et il passe DEVANT. Les deux divergent dès le premier
   * `PATCH …/participants/:id/rights`, par décision écrite : la surcharge
   * retirée fait retomber le droit sur sa valeur d'origine, donc il n'y a
   * AUCUNE écriture à aligner — la seule lecture juste est la lecture RÉSOLUE.
   *
   * Le champ n'est pas optionnel parce qu'une fabrique ne peut pas résoudre ce
   * qu'on ne lui donne pas : optionnel, un appelant dont le `select` ne le
   * projette pas servirait l'instantané **en silence**, ce qui est exactement
   * le défaut que ce lot ferme sur cinq sites à la fois. Requis, l'omission est
   * une erreur de COMPILATION — la seule forme de garde qu'un `select` ne peut
   * pas contourner, et que nul témoin de valeur ne peut voir (un double Prisma
   * rend ce qu'on lui dit, quel que soit le `select`).
   *
   * `null` reste la réponse juste pour un membre INSCRIT, qui ne porte aucune
   * surcharge : il faut la DIRE, pas l'omettre.
   */
  readonly anonymousSession: { readonly rights?: ParticipantRightsOverride | null } | null;
  readonly user?: {
    readonly id?: string | null;
    readonly username?: string | null;
    readonly firstName?: string | null;
    readonly lastName?: string | null;
    readonly displayName?: string | null;
    readonly avatar?: string | null;
    readonly role?: string | null;
    readonly systemLanguage?: string | null;
    readonly regionalLanguage?: string | null;
    readonly customDestinationLanguage?: string | null;
    readonly createdAt?: Date | null;
    readonly updatedAt?: Date | null;
    readonly isActive?: boolean | null;
    /** REQUIS, pour la même raison que `anonymousSession` : sans eux, un ami en ligne se sert « hors ligne » (#26479). */
    readonly isOnline: boolean | null;
    readonly lastActiveAt: Date | null;
  } | null;
};

/**
 * Ce que la loi de fermeture lit d'une ligne de participant : le type, le
 * compte rattaché et l'état `isActive` du COMPTE (jamais celui du participant,
 * qui dit l'appartenance à la conversation).
 */
export type AccountClosureSource = {
  readonly type?: string | null;
  readonly userId?: string | null;
  readonly user?: { readonly isActive?: boolean | null } | null;
};

/** La clé n'existe que fermée : absente, un ancien client et le fil ne bougent pas. */
export type ServedAccountClosure = { readonly accountClosed?: true };

/**
 * LOI UNIQUE « le compte de cet interlocuteur est fermé » — supprimé ou
 * désactivé, sans distinction ni horodatage : un booléen, présent seulement à
 * vrai. Un anonyme (type `anonymous` ou sans `userId`) n'a pas de compte à
 * fermer ; un `isActive` non lu (absent ou nul) n'est jamais une fermeture.
 * Indépendante de la présence : elle ne passe par aucune porte de présence.
 */
export const participantAccountClosure = (
  participant: AccountClosureSource,
): ServedAccountClosure =>
  participant.type !== 'anonymous' && !!participant.userId && participant.user?.isActive === false
    ? { accountClosed: true }
    : {};

/**
 * Visibilité de présence telle que la rend `resolveForTargets(viewer, ids)` :
 * deux drapeaux, ou RIEN quand la cible n'a pas de compte (un anonyme n'a pas
 * de `userId`). L'entrée absente MASQUE, sauf pour un viewer ADMIN/BIGBOSS —
 * l'appelant le dit par `PresenceMissingEntryPolicy`.
 * @see utils/presence-visibility.ts, `PresenceMissingEntryPolicy`
 */
export type ParticipantPresenceVisibility = {
  readonly showOnline: boolean;
  readonly showLastSeenTimestamp: boolean;
};

export type SerializeParticipantOptions = {
  /**
   * Visibilité SERVIE pour la cible, résolue par l'appelant PAR VIEWER
   * (`resolveForTarget(s)`, puis `presenceFor` pour une entrée absente).
   * Absente ⇒ MASQUE : la fabrique ne révèle jamais par défaut — un appelant
   * qui l'omet sert `isOnline:false` / `lastActiveAt:null`, pas la colonne.
   */
  readonly presence?: ParticipantPresenceVisibility;
  /**
   * Présence VIVE du `SocketIOManager` quand on l'a : la colonne peut être
   * obsolète (heartbeat manqué, crash gateway, déconnexion non détectée).
   * Absente ⇒ `participantActivity` fait foi.
   */
  readonly liveOnline?: boolean;
};

const ADMIN_ROLES = ['ADMIN', 'BIGBOSS'];

/**
 * SOURCE UNIQUE de la forme de fil déclarée par `conversationParticipantSchema`.
 *
 * Elle existe parce que la forme était réécrite à la main à chaque surface, et
 * que cette dispersion avait une conséquence mesurée (cycle 92 bis) : les trois
 * routes qui LISTENT des participants gardaient la présence, les deux qui en
 * MUTENT un passaient le rang Prisma brut et ne la gardaient pas. La garde
 * n'était pas oubliée — elle n'avait aucun endroit unique où être posée.
 *
 * Deux pièges que la fabrique ferme par construction :
 *
 * 1. **`role` porte DEUX taxonomies.** `Participant.role` est le rang DANS LA
 *    CONVERSATION (`creator|admin|moderator|member`) ; `conversationParticipantSchema.role`
 *    déclare le rôle GLOBAL (`USER|ADMIN|…`). Passer le rang brut servait donc
 *    `member` là où le contrat promet `USER`, en laissant `conversationRole` vide.
 * 2. **La présence ne sort jamais toute seule.** `isOnline`/`lastActiveAt` sont
 *    DÉCLARÉS par le schéma : sur un rang brut ils traversent sans garde. Ici
 *    ils ne sortent qu'à travers `options.presence`, et seulement quand elle
 *    le DIT (`showOnline === true`, `showLastSeenTimestamp === true`) : sans
 *    visibilité fournie, la fabrique sert `false` / `null`. Le défaut FERME —
 *    les trois appelants du gateway passent déjà `presenceFor` ; le quatrième,
 *    qui l'oublierait, ne fuit plus.
 */
export const serializeConversationParticipant = (
  participant: SerializableParticipantRow,
  options: SerializeParticipantOptions = {},
) => {
  const { presence, liveOnline } = options;
  const user = participant.user ?? null;
  const localName = participant.displayName ?? '';
  const joinedAt = participant.joinedAt ?? null;
  const language = participant.language ?? null;
  const isGlobalAdmin = ADMIN_ROLES.includes(user?.role ?? '');

  const activity = participantActivity(participant);
  const effectiveOnline = liveOnline === undefined ? activity.isOnline ?? false : liveOnline;

  return {
    id: participant.id,
    participantId: participant.id,
    userId: participant.userId ?? null,
    type: participant.type ?? null,
    username: user?.username ?? localName,
    firstName: user?.firstName ?? localName,
    lastName: user?.lastName ?? '',
    displayName: participant.displayName ?? null,
    avatar: resolveParticipantAvatar(participant),
    role: user?.role ?? 'USER',
    conversationRole: participant.role ?? null,
    joinedAt,
    isOnline: presence?.showOnline === true ? effectiveOnline : false,
    lastActiveAt:
      presence?.showLastSeenTimestamp === true ? activity.lastActiveAt : null,
    systemLanguage: user?.systemLanguage ?? language,
    regionalLanguage: user?.regionalLanguage ?? language,
    customDestinationLanguage: user?.customDestinationLanguage ?? language,
    // `autoTranslateEnabled: true` était écrit EN DUR — un champ de contrat
    // qui ne disait rien de vrai (`User` ne porte aucune colonne de ce nom ;
    // le magasin réel est `UserPreferences.application`). #4161 avait retiré
    // le même littéral du profil PUBLIC ; ce chemin PARTICIPANT portait le
    // défaut identique, jamais compté par ce correctif. Retiré (#4643) plutôt
    // que servi depuis le magasin réel : la directive du 2026-08-25 sur la
    // présence est explicite — la co-participation à une conversation ne
    // donne accès à AUCUNE préférence personnelle d'un tiers, et
    // `autoTranslateEnabled` en est une, au même titre que `isOnline`.
    isActive: participant.isActive ?? false,
    ...participantAccountClosure(participant),
    createdAt: user?.createdAt ?? joinedAt,
    updatedAt: user?.updatedAt ?? joinedAt,
    isAnonymous: participant.type === 'anonymous',
    canSendMessages: resolvedSendRight(participant, 'canSendMessages'),
    canSendFiles: resolvedSendRight(participant, 'canSendFiles'),
    canSendImages: resolvedSendRight(participant, 'canSendImages'),
    permissions: {
      canAccessAdmin: isGlobalAdmin,
      canManageUsers: isGlobalAdmin,
      canManageGroups: isGlobalAdmin,
      canManageConversations: isGlobalAdmin,
      canViewAnalytics: isGlobalAdmin,
      canModerateContent: isPrivilegedPlatformRole(user?.role),
      canViewAuditLogs: isGlobalAdmin,
      canManageNotifications: isGlobalAdmin,
      canManageTranslations: isGlobalAdmin,
    },
  };
};
