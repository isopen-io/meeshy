/**
 * Ce que l'état de la CONVERSATION interdit à ses membres d'y écrire.
 *
 * Deux règles, découvertes par deux passes du cycle 31 et réunies ici parce
 * qu'elles répondent à la même question au même instant : *cette conversation
 * accepte-t-elle encore des messages, et de qui ?*
 *
 * ═══ RÈGLE 1 — L'ÉTAT TERMINAL ═════════════════════════════════════════════
 *
 * `packages/shared/prisma/schema.prisma` documente `Conversation.closedAt` par
 * « Conversation closed for all — **no one can write**, messages stay
 * readable ». La moitié droite était tenue ; la gauche ne l'était par personne.
 *
 * Balayage de tout `services/gateway/src` : `Conversation.isActive` et
 * `Conversation.closedAt` sont ÉCRITS (quatre routes de clôture), DIFFUSÉS
 * (`conversation:closed`) et LUS par le flux de rattrapage
 * (`utils/delta-tombstones.ts`, `closedAt > since`). Aucune lecture ne les
 * oppose jamais à un écrivain — zéro garde, sur aucun des transports.
 *
 * **Pourquoi personne ne l'a vu.** `isActive` existe sur DEUX modèles. Toutes
 * les gardes d'envoi en portent une — `where: { conversationId, userId,
 * isActive: true }` — et c'est celui du `Participant`. Une relecture qui
 * cherche « l'état actif est-il vérifié ? » le trouve partout et s'arrête. Or
 * fermer une conversation ne touche AUCUNE ligne `Participant` : les quatre
 * routes de clôture n'écrivent que sur `Conversation`. Les membres restent donc
 * actifs, indéfiniment, d'un fil que le serveur a déclaré mort — et la clôture
 * est IRRÉVERSIBLE : aucun écrivain du dépôt ne rallume `Conversation.isActive`.
 *
 * **Ce que ça coûtait.** `GET /conversations` filtre `isActive: true` à la
 * racine : la conversation close disparaît de la liste de tout le monde. Les
 * clients qui reçoivent `conversation:closed` la retirent aussi de leur cache
 * (web `use-socket-cache-sync`, iOS `SocialSocketManager`). Un message écrit
 * après coup arrive donc dans un conteneur que le destinataire n'a plus :
 * notification poussée, badge non lu incrémenté, et un fil introuvable dans la
 * liste. La clôture et l'envoi tardif courent l'un contre l'autre, et l'envoi
 * gagne.
 *
 * **Le prédicat lit les DEUX colonnes, et ce n'est pas de la ceinture.** Les
 * quatre écrivains de clôture s'accordent DEPUIS LE CYCLE 67 seulement :
 * `core.ts` et les deux branches de `delete-for-me.ts` posaient `{ isActive:
 * false, closedAt, closedBy }`, quand `leave.ts` (créateur dernier membre)
 * n'écrivait que `isActive: false` — constat latent nº 2 du cycle 30, resté
 * ouvert trente-sept cycles. Il pose désormais les trois champs comme ses
 * jumeaux.
 *
 * **Ce qui ne change pas : la lecture reste sur DEUX colonnes.** Les lignes
 * fermées par l'ancien `leave.ts` existent en base, `isActive: false` et
 * `closedAt` absent, et rien ne les rétro-remplit. Un prédicat qui ne lirait que
 * `closedAt` les laisserait accepter des messages — la discipline retrouvée des
 * écrivains ne dit rien de ce qu'ils ont déjà écrit. C'est aussi la propriété
 * qui a fait tenir cette garde pendant les trente-sept cycles où le quatrième
 * écrivain divergeait : lire l'état réel de la base plutôt que la discipline de
 * ses écrivains est ce qui rend une garde indépendante de leurs oublis.
 *
 * Le rattrapage delta n'a PAS cette double lecture — `utils/delta-tombstones.ts`
 * interroge `closedAt > since` et rien d'autre. C'est ce qui rendait le
 * quatrième écrivain coûteux et non pas seulement inélégant, et c'est ce que le
 * cycle 67 corrige à la SOURCE plutôt qu'en ajoutant une seconde colonne à un
 * second lecteur.
 *
 * ═══ RÈGLE 2 — LE RANG D'ÉCRITURE ══════════════════════════════════════════
 *
 * Le canal d'annonces est une fonctionnalité complète de bout en bout, sauf son
 * application. `POST /conversations` avec `type: 'broadcast'` écrit
 * `{ isAnnouncementChannel: true, defaultWriteRole: 'admin' }` ; `PATCH
 * /conversations/:id` laisse un admin y basculer n'importe quel groupe et
 * l'INTERDIT explicitement aux modérateurs ; `GET /conversations` sélectionne
 * le drapeau et le sert aux clients ; le schéma le documente en toutes lettres
 * — « Announcement-only mode (only creator/admins can write, overrides
 * defaultWriteRole) ». **Le serveur ne l'a jamais fait respecter : tout membre
 * pouvait y publier, avec le client officiel et sans requête forgée.**
 *
 * La règle EXISTAIT pourtant en entier — hiérarchie `everyone < member <
 * moderator < admin < creator`, dispense de la conversation globale,
 * échappatoire du staff plateforme — dans `MessageValidator.checkPermissions`,
 * dont un `grep` sur tout le monorepo ne rendait **aucun appelant de
 * production** : son unique invocateur était son propre fichier de test.
 * `handleMessage` n'appelle de ce module que `validateRequest`,
 * `resolveConversationId` et `detectLanguage`.
 *
 * C'est la variante la plus coûteuse du défaut de la règle 1. Là-bas la garde
 * manquait ; ici elle est écrite, juste, testée et soignée — et un audit qui
 * cherche « le canal d'annonces est-il appliqué ? » tombe dessus et conclut
 * oui. La seule question qui la démasque est celle qu'on ne pose pas à une
 * fonction qu'on vient de lire : **qui l'appelle ?** L'orphelin a donc été
 * SUPPRIMÉ plutôt que câblé : un garde orphelin à côté d'un garde réel est pire
 * qu'aucun garde.
 *
 * ═══ RÈGLE 3 — LE DÉBIT (MODE LENT) ════════════════════════════════════════
 *
 * Troisième et dernière colonne « WRITE PERMISSIONS » du schéma, et le même
 * défaut que les deux précédentes : `Conversation.slowModeSeconds` est complet
 * de bout en bout SAUF son application. Le schéma le documente (« minimum
 * seconds between messages per user »), `PUT /conversations/:id` l'écrit,
 * `conversation:updated` le diffuse, les modèles iOS le décodent, et
 * `ConversationSettingsView` offre un `Picker` qui le RÈGLE. Un modérateur
 * choisissait « 30 s », l'écran le confirmait, et rien ne ralentissait personne.
 *
 * **Pourquoi la règle avait été déclarée hors de portée.** Cet en-tête écrivait
 * qu'elle « demande un état *dernier envoi par personne* qui n'existe nulle
 * part ». C'était faux : l'état existe, c'est la table `Message` elle-même, dont
 * l'index `[senderId, conversationId]` porte exactement cette question. La
 * phrase cherchait un COMPTEUR — une colonne dénormalisée à tenir à jour — là
 * où le journal des messages est déjà autoritatif, et gratuit à interroger.
 *
 * **La fenêtre est bornée à la LECTURE, pas après.** `createdAt > now -
 * slowMode` filtre avant le tri : l'ensemble trié est borné par ce qu'une seule
 * personne a pu écrire pendant la fenêtre — quelques lignes — au lieu de tout
 * son historique dans la conversation. Aucun index neuf, et pas de tri en
 * mémoire qui grandirait avec l'ancienneté du fil.
 *
 * **Seuls les messages `messageSource: 'user'` comptent.** Les résumés d'appel
 * sont écrits par `CallService.postCallSummary` sur le participant de
 * l'INITIATEUR, qui ne les a pas tapés : sans ce filtre, raccrocher faisait
 * taire l'initiateur pendant toute la fenêtre. Le filtre positif ignore aussi
 * les documents antérieurs à la colonne (absent ≠ `'user'` sur le connecteur
 * MongoDB) — sans conséquence ici, la fenêtre ne regardant que les dernières
 * secondes.
 *
 * **Le refus PORTE son décompte.** `retryAfterSeconds` est la seule des trois
 * règles dont le refus est temporaire : un client qui reçoit « pas le droit »
 * range le message en échec, alors qu'ici il doit pouvoir le REPRÉSENTER. Le
 * décompte est arrondi au-dessus (un réessai à la seconde annoncée doit passer)
 * et plafonné au réglage lui-même (une ligne dans le futur, horloges
 * désaccordées, ne promet pas une attente plus longue que le réglage).
 *
 * **Le rang passe avant le débit.** « Vous n'écrivez pas ici » est absolu ;
 * l'annoncer comme un « pas encore » ferait attendre un client qui ne passera
 * jamais. Et les deux règles ont besoin du même rôle : il est lu UNE fois.
 *
 * ═══ RÈGLE 4 — LE MODE LENT DES NOUVEAUX COMPTES (#7740) ═══════════════════
 *
 * Tout compte neuf entre dans le salon global et y est invité à saluer. Sans
 * plafond par compte, une vague d'inscriptions — ou un seul compte jetable —
 * inonde le fil de tous. Dans la conversation `global`, un compte créé depuis
 * moins de `GLOBAL_NEWCOMER_WINDOW_HOURS` heures n'écrit qu'un message toutes
 * les `GLOBAL_NEWCOMER_SLOW_MODE_SECONDS` secondes. Le salon global n'a pas de
 * hiérarchie d'écriture (règle 2), mais la dispense de débit reste celle de la
 * règle 3 : un modérateur du salon ou le staff plateforme n'est pas ralenti.
 * Le refus est TEMPORAIRE et porte son décompte, comme celui de la règle 3,
 * mais sous sa propre raison : le client doit pouvoir dire « tu es nouveau »
 * plutôt que « ce salon est en mode lent » — pour les comptes établis, il ne
 * l'est pas.
 *
 * Comme celle de la règle 3, la fenêtre ne fait pas que se LIRE : elle se
 * RÉSERVE (`newcomerSendReservations`). La ligne `Message` n'existe qu'après
 * `saveMessage`, et une rafale simultanée lisait « rien » à chaque envoi —
 * c'est précisément le scénario que les deux règles doivent arrêter.
 *
 * ═══ RÈGLE 5 — GLOBAL EN LECTURE SEULE POUR UN MINEUR DÉCLARÉ (#9927) ══════
 *
 * Un compte dont la date de naissance déclarée donne 13 à 17 ans révolus lit
 * le salon global sans y écrire (`minor-global`, 403 `GLOBAL_ADULTS_ONLY`).
 * Calculée à chaque envoi depuis `User.birthDate`, sur la lecture que la
 * règle 4 faisait déjà ; un âge non déclaré ne restreint rien. Refus DÉFINITIF
 * (jusqu'aux 18 ans), tranché avant le débit. L'édition (`messageEditAdmission`)
 * et la position partagée (`LocationHandler`) posent la même règle ; le
 * transfert VERS Global passe par ce point de convergence, les réactions ne
 * sont pas des écritures de message et restent permises.
 *
 * ═══ LES ACTES DÉRIVÉS D'UN MESSAGE (#9899) ════════════════════════════════
 *
 * Partager la traduction d'un message n'écrit pas de message, mais fait
 * afficher une ligne sous celui d'un autre, à tous les membres. Les règles qui
 * disent QUI écrit ici s'y appliquent donc — l'état terminal, le rang, le
 * mineur en Global — par `admitDerivedConversationWrite`, sur les lignes que
 * l'appelant a déjà chargées. Les deux débits, eux, ne s'y appliquent pas : ils
 * mesurent l'intervalle entre deux MESSAGES, lu dans la table `Message`, et un
 * acte dérivé n'en écrit aucun — il attendrait sur un compteur qu'il n'avance
 * pas, ou réserverait une fenêtre que l'envoi suivant paierait. Son débit est
 * l'affaire de son propre limiteur.
 *
 * ═══ CE QUE LA DÉCISION RETIENT ════════════════════════════════════════════
 *
 * - **L'état terminal ne connaît AUCUNE dispense** — ni la conversation
 *   globale, ni le créateur, ni le staff plateforme. On n'écrit pas dans ce qui
 *   est clos, et la question du rang ne se pose même pas.
 * - **« Inconnu » n'est pas « terminal ».** Une ligne de conversation absente
 *   n'est pas un refus : cette unité n'est PAS l'autorité d'appartenance —
 *   celle-là est le `Participant`, que chaque appelant a vérifié juste avant.
 *   Lui faire aussi arbitrer l'existence lui donnerait deux raisons de changer
 *   et inventerait un mode d'échec là où le gardien d'à côté répond déjà. Même
 *   choix que `admitMessageForward` face à une source introuvable.
 * - **Un réglage d'écriture absent, inconnu ou négatif est PERMISSIF.** Les
 *   trois champs « WRITE PERMISSIONS » sont ABSENTS de toute conversation créée
 *   avant leur migration, et `PUT /conversations/:id` ne borne pas
 *   `slowModeSeconds` (`type: 'number'` sans minimum, donc une valeur négative
 *   est écrivable) : tous ces cas dégénèrent en « aucune restriction », soit
 *   l'état exact d'avant ce module. À l'inverse, une ligne de PARTICIPANT
 *   introuvable sur un conteneur restreint — par le rang OU par le débit —
 *   refuse : la restriction est connue, seule l'identité manque, et on n'admet
 *   pas ce qu'on ne peut pas prouver.
 * - **Rien n'est lu sur le chemin nominal.** Une conversation à
 *   `defaultWriteRole: 'everyone'` sans canal d'annonces ni mode lent ne coûte
 *   ni lecture de rôle, ni lecture de dernier envoi. Quand une restriction
 *   s'applique, rang de conversation et rôle global de plateforme arrivent en
 *   UNE lecture, jamais deux (idiome de `messageEditAdmission`) — et cette même
 *   lecture sert les deux règles.
 * - **Aucune lecture n'est enveloppée dans un `try`.** L'appelant a déjà
 *   interrogé la base une ligne plus haut (recherche du `Participant`) sans
 *   filet, et un envoi ne survit pas davantage à une base en panne. Avaler
 *   l'erreur ici n'ajouterait pas de robustesse — seulement un trou par lequel
 *   un envoi passerait dans une conversation close le jour où la base hoquette.
 *
 * ═══ CE QUE CE MODULE NE FAIT PAS ══════════════════════════════════════════
 *
 * `Participant.permissions.canSendMessages` et les droits du lien de partage
 * sont appliqués par `routes/links/messages.ts` sur ses deux chemins, et
 * relèvent d'une passe qui leur est propre.
 */

import { randomUUID } from 'crypto';
import { isDeclaredMinor } from '@meeshy/shared/utils/age';
import { isPrivilegedPlatformRole } from '@meeshy/shared/utils/platform-privilege';
import {
  isSendReservationRefused,
  newcomerSendReservationKey,
  slowModeReservationKey,
  type SendReservationStore
} from './newcomerSendReservations';

/** La hiérarchie d'écriture, telle que `defaultWriteRole` la nomme au schéma. */
const WRITE_ROLE_RANK: Readonly<Record<string, number>> = {
  everyone: 0,
  member: 1,
  moderator: 2,
  admin: 3,
  creator: 4
};

/** Rang exigé par un canal d'annonces — il PRIME sur `defaultWriteRole`. */
const ANNOUNCEMENT_REQUIRED_ROLE = 'admin';

/**
 * Rang à partir duquel on ne subit plus le mode lent.
 *
 * Le mode lent est un outil de MODÉRATION : celui qui l'a réglé ne se l'impose
 * pas, sans quoi il ne pourrait plus animer le fil qu'il ralentit. Dérivé de la
 * hiérarchie plutôt qu'énuméré, pour qu'un rôle inséré demain se place tout seul
 * du bon côté de la barre.
 */
const SLOW_MODE_BYPASS_RANK = WRITE_ROLE_RANK.moderator;

/**
 * Les types de conteneur qui n'ont AUCUNE hiérarchie d'écriture.
 *
 * `global` — tout le monde y parle. C'est ce que la règle orpheline énonçait, et
 * rien ne le contredit.
 *
 * `direct` — un tête-à-tête n'a pas d'administrateur. Ses deux lignes
 * `Participant` portent bien des rôles distincts — `creator` pour qui a ouvert
 * le fil, `member` pour l'autre (`routes/conversations/core.ts`, création) —
 * mais cette asymétrie nomme un ORDRE D'ARRIVÉE, pas une autorité sur l'autre
 * partie. Sans cette dispense, l'initiateur posait `isAnnouncementChannel` (ou
 * un plancher `defaultWriteRole`) sur le tête-à-tête et le rang refusait
 * DURABLEMENT les messages de son pair — `member` (1) sous un plancher `admin`
 * (3) — sans retour en arrière pour la victime, à qui `PUT /conversations/:id`
 * répond 403 précisément parce qu'elle est `member`.
 *
 * La route refuse désormais ces trois champs sur un `direct`, et les deux
 * gestes ne sont pas redondants : celui-là empêche l'état d'être écrit, cette
 * ligne-ci GUÉRIT les conteneurs déjà empoisonnés, dont aucune route ne rendra
 * jamais compte.
 *
 * La dispense porte sur le RANG, jamais sur l'existence : un tête-à-tête clos
 * reste refusé, l'état terminal étant tranché avant qu'on arrive ici.
 *
 * Elle porte AUSSI sur le débit, et pour la même raison : contourner le mode
 * lent est un privilège de RANG (cf. `SLOW_MODE_BYPASS_RANK`), donc une
 * hiérarchie. Dans un tête-à-tête, le `creator` — qui n'est que celui qui a
 * ouvert le fil — contournerait en imposant l'attente à son pair `member` :
 * l'attaque du cycle 56-bis, au ralenti.
 */
const WRITE_HIERARCHY_FREE_TYPES: ReadonlySet<string> = new Set(['global', 'direct']);

/**
 * Combien de temps une place du mode lent se retient avant que la ligne `Message`
 * prenne le relais. Elle ne couvre que l'envoi EN VOL : un processus coupé avant
 * d'écrire ne fait pas taire l'expéditeur pour toute la fenêtre réglée.
 */
const SLOW_MODE_IN_FLIGHT_SECONDS = 60;

/** Le salon que tout nouveau compte rejoint — celui des règles 4 (nouveaux comptes) et 5 (mineurs déclarés). */
const GLOBAL_CONVERSATION_TYPE = 'global';

/** Règle 4 — l'ancienneté de compte sous laquelle on est « nouveau », en heures. */
export const GLOBAL_NEWCOMER_WINDOW_HOURS = 24;

/** Règle 4 — l'intervalle minimal entre deux messages d'un nouveau compte, en secondes. */
export const GLOBAL_NEWCOMER_SLOW_MODE_SECONDS = 30;

/**
 * Règle 5 — le code et la phrase d'un refus `minor-global`, en UN exemplaire
 * pour les trois transports d'envoi, l'édition et la position partagée. La
 * phrase est celle d'`ErrorMessages[GLOBAL_ADULTS_ONLY].fr` : un client
 * antérieur qui ignore le code affiche ce `message` tel quel.
 */
export const GLOBAL_ADULTS_ONLY_CODE = 'GLOBAL_ADULTS_ONLY' as const;
export const MINOR_GLOBAL_REFUSAL_MESSAGE =
  'Meeshy Global est en lecture seule jusqu’à vos 18 ans : vous pouvez la lire et réagir, pas y écrire.';

/**
 * L'état de la conversation que la décision demande — état terminal ET police
 * d'écriture. Tous les champs sont optionnels : un document hérité ne les porte
 * pas tous, et leur absence est permissive (cf. l'en-tête).
 */
export interface ConversationWriteStateRow {
  readonly type?: string | null;
  readonly isActive?: boolean | null;
  readonly closedAt?: Date | null;
  readonly isAnnouncementChannel?: boolean | null;
  readonly defaultWriteRole?: string | null;
  readonly slowModeSeconds?: number | null;
}

/** Conservé sous son nom d'origine : `isConversationClosed` n'a besoin que de ça. */
export type ConversationTerminalStateRow = Pick<
  ConversationWriteStateRow,
  'isActive' | 'closedAt'
>;

/**
 * Ce que la décision lit du COMPTE de l'expéditeur — en une seule lecture,
 * jointe à son rang de conversation. `birthDate` (#9927) n'est demandée que
 * par la branche Global (règle 5) ; les autres branches s'en tiennent au rôle
 * et à l'ancienneté.
 */
type SenderUserSelect =
  | { role: true; createdAt: true }
  | { role: true; createdAt: true; birthDate: true };

type SenderUserRow = {
  role?: string | null;
  createdAt?: Date | null;
  birthDate?: Date | null;
};

/**
 * Les deux lectures que la décision demande, en structural.
 *
 * `select` typé en littéraux `true` — et non en `Record<string, boolean>` —
 * pour que la surcharge générique de Prisma résolve la ligne rendue : la forme
 * large compile ici mais fait échouer l'appelant qui passe le vrai client.
 * Même contrainte, et même remède, que `ForwardSourceReader`.
 *
 * `participant.findUnique` rend le rang de conversation ET le rôle global dans
 * la même ligne : la branche restreinte coûte une lecture, pas deux.
 */
export interface ConversationWriteReader {
  conversation: {
    findUnique(args: {
      where: { id: string };
      select: {
        type: true;
        isActive: true;
        closedAt: true;
        isAnnouncementChannel: true;
        defaultWriteRole: true;
        slowModeSeconds: true;
      };
    }): Promise<ConversationWriteStateRow | null>;
  };
  participant: {
    findUnique(args: {
      where: { id: string };
      select: { role: true; user: { select: SenderUserSelect } };
    }): Promise<{ role?: string | null; user?: SenderUserRow | null } | null>;
  };
  /**
   * Le dernier envoi de l'expéditeur DANS la fenêtre du mode lent.
   *
   * `createdAt: { gt }` borne le candidat AVANT le tri : l'ensemble trié est ce
   * qu'une personne a pu écrire pendant quelques secondes, pas son historique
   * entier dans le fil. L'égalité `conversationId` + `senderId` est portée par
   * l'index `[senderId, conversationId]` de `Message`.
   */
  message: {
    findFirst(args: {
      where: {
        conversationId: string;
        senderId: string;
        messageSource: string;
        createdAt: { gt: Date };
      };
      orderBy: { createdAt: 'desc' };
      select: { createdAt: true };
    }): Promise<{ createdAt?: Date | null } | null>;
  };
}

export type ConversationWriteRefusal =
  /** La conversation porte son état terminal — plus personne n'y écrit. */
  | 'conversation-closed'
  /** Le rang de l'expéditeur est sous celui que la conversation exige. */
  | 'write-role-insufficient'
  /** L'expéditeur a écrit trop récemment pour le mode lent du conteneur. */
  | 'slow-mode-active'
  /** Règle 4 — un compte de moins de 24 h a écrit dans le salon global il y a moins de 30 s. */
  | 'newcomer-slow-mode'
  /** Règle 5 — un mineur déclaré (13-17 ans) n'écrit pas dans le salon global (#9927). */
  | 'minor-global';

export type ConversationWriteAdmission =
  | {
      readonly admitted: true;
      /**
       * Règles 3 et 4 — la fenêtre du mode lent que cet envoi a RÉSERVÉE. L'appelant
       * la rend s'il n'écrit finalement pas le message (refus plus loin, panne
       * de persistance) ; une fois la ligne écrite, il la laisse expirer.
       * Absente partout ailleurs.
       */
      readonly releaseReservation?: () => Promise<void>;
    }
  | {
      readonly admitted: false;
      readonly reason: ConversationWriteRefusal;
      /**
       * Secondes à attendre avant que l'envoi passe — porté par les SEULS refus
       * temporaires (`slow-mode-active`, `newcomer-slow-mode`). Les autres
       * sont des refus définitifs, et annoncer une attente y ferait patienter
       * pour rien.
       */
      readonly retryAfterSeconds?: number;
    };

export type ConversationWriteRefused = Extract<ConversationWriteAdmission, { admitted: false }>;

/**
 * Le gateway compile en `strict: false`, où TypeScript ne rétrécit PAS une
 * union sur un discriminant littéral booléen : `if (!admission.admitted)`
 * laisse le type entier et `admission.reason` ne compile pas. Même prédicat
 * explicite que `isForwardRefused`, pour la même raison.
 */
export const isConversationWriteRefused = (
  admission: ConversationWriteAdmission
): admission is ConversationWriteRefused => admission.admitted === false;

/**
 * Ce qu'on DIT à l'expéditeur, en un seul exemplaire.
 *
 * Les trois sites de refus (le point de convergence et les deux chemins de lien)
 * portaient chacun un `if/else` binaire sur `reason`, en deux dialectes. La forme
 * binaire n'est pas seulement duplicatoire : elle range tout refus AJOUTÉ dans sa
 * branche par défaut, ce qui a fait annoncer le mode lent — un « pas encore » —
 * avec les mots d'un « jamais ». Un `switch` exhaustif sur l'union rend la
 * prochaine addition visible plutôt que silencieuse.
 */
export const describeConversationWriteRefusal = (refusal: ConversationWriteRefused): string => {
  switch (refusal.reason) {
    case 'conversation-closed':
      return 'Cette conversation est fermée : elle n’accepte plus de messages';
    case 'slow-mode-active':
      return `Mode lent actif : réessayez dans ${refusal.retryAfterSeconds ?? 1} s`;
    case 'newcomer-slow-mode':
      return `Bienvenue ! Les nouveaux comptes écrivent un message toutes les ${GLOBAL_NEWCOMER_SLOW_MODE_SECONDS} s ici : réessayez dans ${refusal.retryAfterSeconds ?? 1} s`;
    case 'minor-global':
      return MINOR_GLOBAL_REFUSAL_MESSAGE;
    case 'write-role-insufficient':
    default:
      return 'Vous n’avez pas le droit d’écrire dans cette conversation';
  }
};

export type WriteRefusalHttpResponse =
  | { readonly status: 410; readonly code: 'CONVERSATION_CLOSED' }
  | { readonly status: 403 }
  | { readonly status: 403; readonly code: typeof GLOBAL_ADULTS_ONLY_CODE }
  | {
      readonly status: 429;
      readonly code: 'SLOW_MODE_ACTIVE' | 'NEWCOMER_SLOW_MODE';
      readonly retryAfterSeconds: number;
    };

const assertNever = (value: never): never => {
  throw new Error(`Unhandled write refusal: ${String(value)}`);
};

/**
 * Ce qu'on RÉPOND en HTTP à un refus, en un seul exemplaire — 410 (parti pour
 * de bon), 403 (jamais), 429 + `Retry-After` (pas encore). Le 410 NOMME sa raison
 * (`CONVERSATION_CLOSED`) : une file cliente qui ne lit que le statut le classerait
 * sinon en panne passagère et rejouerait le geste. Le `switch` est
 * EXHAUSTIF : un refus ajouté à l'union ne compile pas tant qu'on n'a pas dit
 * s'il est définitif ou temporaire. Le repli à 1 s évite d'annoncer
 * « réessayez dans 0 s », qui inviterait à une boucle serrée.
 */
export const writeRefusalHttpResponse = (refusal: ConversationWriteRefused): WriteRefusalHttpResponse => {
  const reason: ConversationWriteRefusal = refusal.reason;
  switch (reason) {
    case 'conversation-closed':
      return { status: 410, code: 'CONVERSATION_CLOSED' };
    case 'write-role-insufficient':
      return { status: 403 };
    case 'minor-global':
      return { status: 403, code: GLOBAL_ADULTS_ONLY_CODE };
    case 'slow-mode-active':
      return { status: 429, code: 'SLOW_MODE_ACTIVE', retryAfterSeconds: refusal.retryAfterSeconds ?? 1 };
    case 'newcomer-slow-mode':
      return { status: 429, code: 'NEWCOMER_SLOW_MODE', retryAfterSeconds: refusal.retryAfterSeconds ?? 1 };
    default:
      return assertNever(reason);
  }
};

/**
 * Le code que le point de convergence pose sur un refus — celui que les
 * clients lisent pour distinguer « pas encore » (`NEWCOMER_SLOW_MODE`) de
 * « pas avant tes 18 ans » (`GLOBAL_ADULTS_ONLY`). Les autres refus n'ont
 * jamais porté de code sur ce chemin, et n'en gagnent pas.
 */
export const writeRefusalCode = (
  refusal: ConversationWriteRefused
): 'NEWCOMER_SLOW_MODE' | typeof GLOBAL_ADULTS_ONLY_CODE | undefined => {
  if (refusal.reason === 'newcomer-slow-mode') return 'NEWCOMER_SLOW_MODE';
  if (refusal.reason === 'minor-global') return GLOBAL_ADULTS_ONLY_CODE;
  return undefined;
};

const ADMITTED: ConversationWriteAdmission = { admitted: true };
const REFUSED = (reason: ConversationWriteRefusal): ConversationWriteAdmission => ({
  admitted: false,
  reason
});
const THROTTLED = (
  retryAfterSeconds: number,
  reason: 'slow-mode-active' | 'newcomer-slow-mode' = 'slow-mode-active'
): ConversationWriteAdmission => ({
  admitted: false,
  reason,
  retryAfterSeconds
});

/**
 * L'état terminal, sur une ligne DÉJÀ chargée.
 *
 * Exporté à part parce que les deux routes de lien de partage ramènent l'état
 * de la conversation par la relation qu'elles chargent déjà : leur faire payer
 * une lecture de plus pour reposer une question dont elles tiennent la réponse
 * serait un coût gratuit.
 */
export const isConversationClosed = (
  conversation: ConversationTerminalStateRow | null | undefined
): boolean => {
  if (!conversation) return false;
  return conversation.isActive === false || conversation.closedAt != null;
};

/**
 * Le rang minimal qu'une conversation exige de qui y écrit. `0` = aucune
 * restriction, et c'est là que s'arrête le chemin nominal — sans lire personne.
 */
const requiredWriteRank = (conversation: ConversationWriteStateRow): number => {
  const requiredRole = conversation.isAnnouncementChannel
    ? ANNOUNCEMENT_REQUIRED_ROLE
    : conversation.defaultWriteRole ?? 'everyone';
  return WRITE_ROLE_RANK[requiredRole] ?? 0;
};

/**
 * Les conteneurs dont la police d'écriture ne s'applique pas — ni le rang, ni le
 * débit. Cf. WRITE_HIERARCHY_FREE_TYPES pour le raisonnement.
 */
const hasWriteHierarchy = (conversation: ConversationWriteStateRow): boolean =>
  conversation.type == null || !WRITE_HIERARCHY_FREE_TYPES.has(conversation.type);

/**
 * La fenêtre du mode lent, en secondes. `0` = désactivé, et c'est aussi ce que
 * rend une valeur absente, non finie ou NÉGATIVE — `PUT /conversations/:id` ne
 * borne pas le champ, donc un négatif est écrivable et doit se lire « pas de
 * restriction » plutôt que produire un décompte à l'envers.
 */
const slowModeWindowSeconds = (conversation: ConversationWriteStateRow): number => {
  const configured = conversation.slowModeSeconds;
  if (typeof configured !== 'number' || !Number.isFinite(configured) || configured <= 0) return 0;
  return configured;
};

/**
 * La règle entière, sur une ligne DÉJÀ chargée — la forme qu'emploient les
 * routes de lien de partage.
 *
 * L'état terminal passe en premier et sans dispense possible ; le rang n'est
 * interrogé que si la conversation restreint réellement l'écriture, et lui seul
 * peut coûter une lecture.
 */
export async function admitConversationWriteFor(
  prisma: Pick<ConversationWriteReader, 'participant' | 'message'>,
  params: {
    readonly conversation: ConversationWriteStateRow | null | undefined;
    /**
     * EXIGÉ, et non déduit de `conversation.id` : la fenêtre du mode lent se
     * cherche par `conversationId`, et le faire dépendre de la projection de
     * l'appelant rendrait la règle silencieusement INERTE là où ce champ
     * manquerait au `select`. Le compilateur pose la question à chaque site.
     */
    readonly conversationId: string;
    readonly senderParticipantId: string;
    /**
     * Règles 3 et 4 — où la fenêtre du mode lent se RÉSERVE. EXIGÉE pour la même
     * raison que `conversationId` : une lecture seule de la base laisse passer
     * toute une rafale simultanée (cf. `newcomerSendReservations`).
     */
    readonly reservations: SendReservationStore;
    /** L'identifiant de l'envoi (`clientMessageId`), pour laisser passer son rejeu. */
    readonly sendId?: string;
    /** Injectable pour les tests ; `Date.now()` en production. */
    readonly now?: number;
  }
): Promise<ConversationWriteAdmission> {
  const { conversation, conversationId, senderParticipantId, reservations, sendId, now = Date.now() } = params;

  if (isConversationClosed(conversation)) return REFUSED('conversation-closed');
  if (!conversation) return ADMITTED;
  if (conversation.type === GLOBAL_CONVERSATION_TYPE) {
    return admitGlobalWrite(prisma, { conversationId, senderParticipantId, reservations, sendId, now });
  }
  if (!hasWriteHierarchy(conversation)) return ADMITTED;

  const requiredRank = requiredWriteRank(conversation);
  const slowModeSeconds = slowModeWindowSeconds(conversation);
  if (requiredRank === 0 && slowModeSeconds === 0) return ADMITTED;

  // UNE lecture pour les deux règles : toutes deux se tranchent sur le rôle de
  // conversation, avec le rôle global de plateforme dans la même ligne.
  const sender = await prisma.participant.findUnique({
    where: { id: senderParticipantId },
    select: { role: true, user: { select: { role: true, createdAt: true } } }
  });
  if (!sender) return REFUSED('write-role-insufficient');

  const senderRank = WRITE_ROLE_RANK[sender.role ?? ''] ?? 0;
  const globalRole = sender.user?.role;
  const isPlatformStaff = isPrivilegedPlatformRole(globalRole);

  // Le RANG d'abord : un refus définitif ne doit jamais être annoncé comme une
  // attente, qui ferait patienter un client qui ne passera jamais.
  if (requiredRank > 0 && senderRank < requiredRank && !isPlatformStaff) {
    return REFUSED('write-role-insufficient');
  }

  if (slowModeSeconds === 0) return ADMITTED;
  if (senderRank >= SLOW_MODE_BYPASS_RANK || isPlatformStaff) return ADMITTED;

  const retryAfterSeconds = await secondsUntilNextSend(prisma, {
    conversationId, senderParticipantId, windowSeconds: slowModeSeconds, now
  });
  if (retryAfterSeconds > 0) return THROTTLED(retryAfterSeconds);
  return reserveSlowModeWindow({ conversationId, senderParticipantId, reservations, sendId, slowModeSeconds, now });
}

/**
 * La place que la base ne montre pas encore : un seul des envois en vol la prend.
 * Un cache qui échoue ne fait taire personne — la lecture de la base a déjà tranché.
 */
async function reserveSlowModeWindow(params: {
  readonly conversationId: string;
  readonly senderParticipantId: string;
  readonly reservations: SendReservationStore;
  readonly sendId: string | undefined;
  readonly slowModeSeconds: number;
  readonly now: number;
}): Promise<ConversationWriteAdmission> {
  const { conversationId, senderParticipantId, reservations, sendId, slowModeSeconds, now } = params;
  const inFlightSeconds = Math.min(slowModeSeconds, SLOW_MODE_IN_FLIGHT_SECONDS);
  const reservation = await reservations
    .reserve({
      key: slowModeReservationKey(conversationId, senderParticipantId, slowModeSeconds),
      holder: sendId || randomUUID(),
      windowMs: inFlightSeconds * 1000,
      now
    })
    .catch(() => null);
  if (reservation === null) return ADMITTED;
  if (!isSendReservationRefused(reservation)) return { admitted: true, releaseReservation: reservation.release };

  // L'attente annoncée est celle du RÉGLAGE : l'envoi en vol va s'écrire, et sa ligne la tiendra.
  const remainingMs = reservation.retryAfterMs + (slowModeSeconds - inFlightSeconds) * 1000;
  return THROTTLED(waitSeconds(remainingMs, slowModeSeconds));
}

/** Ce que la décision lit du participant qui pose un acte dérivé : son rang ici, et son compte. */
export type DerivedWriteSenderRow = {
  readonly role?: string | null;
  readonly user?: { readonly role?: string | null; readonly birthDate?: Date | null } | null;
};

/**
 * Les règles 1, 2 et 5 pour un acte DÉRIVÉ d'un message (voir l'en-tête), sur
 * des lignes déjà chargées — aucune lecture, aucune réservation.
 *
 * Même ordre et mêmes dispenses qu'à l'envoi : l'état terminal sans exception,
 * le mineur en Global sans dispense de rôle, puis le rang hors des conteneurs
 * qui n'en ont pas, le staff plateforme passant. Un participant introuvable sur
 * un conteneur restreint par le rang refuse : la restriction est connue, seule
 * l'identité manque.
 */
export function admitDerivedConversationWrite(params: {
  readonly conversation: ConversationWriteStateRow | null | undefined;
  readonly sender: DerivedWriteSenderRow | null | undefined;
  readonly now: Date;
}): ConversationWriteAdmission {
  const { conversation, sender, now } = params;
  if (isConversationClosed(conversation)) return REFUSED('conversation-closed');
  if (!conversation) return ADMITTED;
  if (conversation.type === GLOBAL_CONVERSATION_TYPE && isDeclaredMinor(sender?.user?.birthDate, now)) {
    return REFUSED('minor-global');
  }
  if (!hasWriteHierarchy(conversation)) return ADMITTED;

  const requiredRank = requiredWriteRank(conversation);
  if (requiredRank === 0) return ADMITTED;
  if (!sender) return REFUSED('write-role-insufficient');

  const senderRank = WRITE_ROLE_RANK[sender.role ?? ''] ?? 0;
  const platformRole = sender.user?.role;
  const isPlatformStaff = isPrivilegedPlatformRole(platformRole);
  return senderRank >= requiredRank || isPlatformStaff ? ADMITTED : REFUSED('write-role-insufficient');
}

/**
 * Secondes avant que l'expéditeur puisse réécrire sous une fenêtre de débit —
 * `0` s'il peut écrire maintenant. Partagé par les règles 3 et 4.
 */
async function secondsUntilNextSend(
  prisma: Pick<ConversationWriteReader, 'message'>,
  params: {
    readonly conversationId: string;
    readonly senderParticipantId: string;
    readonly windowSeconds: number;
    readonly now: number;
  }
): Promise<number> {
  const { conversationId, senderParticipantId, windowSeconds: slowModeSeconds, now } = params;
  const windowStart = new Date(now - slowModeSeconds * 1000);
  const lastSend = await prisma.message.findFirst({
    where: {
      conversationId,
      senderId: senderParticipantId,
      // Ce que l'utilisateur a lui-même envoyé. Les résumés d'appel portent le
      // participant de l'initiateur sans qu'il les ait tapés.
      messageSource: 'user',
      createdAt: { gt: windowStart }
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true }
  });

  // C'est la FENÊTRE de la requête qui tranche l'admission, pas l'arithmétique
  // ci-dessous : une ligne rendue est, par construction du filtre `gt`, dans les
  // `slowModeSeconds` dernières secondes. Reposer la question ici (`remaining >
  // 0 ?`) serait le MÊME calcul une seconde fois, et une branche qu'aucun état
  // de la base ne peut atteindre. L'absence de ligne est donc le seul « oui ».
  const lastSendAt = lastSend?.createdAt;
  if (lastSendAt == null) return 0;

  // Il ne reste qu'à CHIFFRER l'attente. Arrondie au-dessus pour qu'un réessai à
  // la seconde annoncée passe ; bornée des deux côtés parce qu'aucune horloge
  // n'est sûre — plafond au réglage (une ligne datée dans le futur ne promet pas
  // plus d'attente que le mode lent lui-même), plancher à 1 s (jamais un refus
  // qui invite à réessayer immédiatement, ni un décompte négatif).
  return waitSeconds(lastSendAt.getTime() + slowModeSeconds * 1000 - now, slowModeSeconds);
}

/** Une attente en millisecondes, rendue en secondes entières dans `[1, windowSeconds]`. */
const waitSeconds = (remainingMs: number, windowSeconds: number): number =>
  Math.min(windowSeconds, Math.max(1, Math.ceil(remainingMs / 1000)));

/**
 * Règles 5 puis 4 — le salon global ne connaît ni rang ni mode lent configuré,
 * mais il se ferme aux mineurs déclarés et ralentit les comptes de moins de
 * 24 h. Une lecture (rang + rôle plateforme + date de création + date de
 * naissance du compte) ; la fenêtre de débit n'est lue que pour un nouveau
 * compte. Une date de création absente ne fabrique pas un « nouveau », une
 * date de naissance absente ne fabrique pas un mineur.
 *
 * RÈGLE 5 (#9927) — de 13 à 17 ans révolus, Global se lit sans s'écrire. La
 * règle est CALCULÉE à chaque envoi depuis `User.birthDate` (aucun état
 * stocké : elle tombe d'elle-même le jour des 18 ans), et elle passe AVANT le
 * mode lent : un refus définitif ne s'annonce jamais comme une attente. Aucun
 * rôle n'en dispense — ni le staff plateforme, ni un modérateur du salon :
 * c'est une protection du mineur, pas une police d'écriture. Un participant
 * sans compte (anonyme) n'a pas de date de naissance, donc pas de mineur.
 *
 * Lire la base ne suffit PAS à trancher : la ligne n'existe qu'après
 * `saveMessage`, et une rafale simultanée lisait « rien » à chaque envoi. La
 * base écarte ce qui est déjà écrit ; la RÉSERVATION atomique départage les
 * envois en vol — un seul la prend, les autres attendent ce qu'elle a d'âge.
 */
async function admitGlobalWrite(
  prisma: Pick<ConversationWriteReader, 'participant' | 'message'>,
  params: {
    readonly conversationId: string;
    readonly senderParticipantId: string;
    readonly reservations: SendReservationStore;
    readonly sendId: string | undefined;
    readonly now: number;
  }
): Promise<ConversationWriteAdmission> {
  const sender = await prisma.participant.findUnique({
    where: { id: params.senderParticipantId },
    select: { role: true, user: { select: { role: true, createdAt: true, birthDate: true } } }
  });
  if (isDeclaredMinor(sender?.user?.birthDate, new Date(params.now))) return REFUSED('minor-global');
  const accountCreatedAt = sender?.user?.createdAt;
  if (!sender || accountCreatedAt == null) return ADMITTED;

  const platformRole = sender.user?.role;
  const isPlatformStaff = isPrivilegedPlatformRole(platformRole);
  const senderRank = WRITE_ROLE_RANK[sender.role ?? ''] ?? 0;
  if (isPlatformStaff || senderRank >= SLOW_MODE_BYPASS_RANK) return ADMITTED;

  const accountAgeMs = params.now - accountCreatedAt.getTime();
  if (accountAgeMs >= GLOBAL_NEWCOMER_WINDOW_HOURS * 3600 * 1000) return ADMITTED;

  const retryAfterSeconds = await secondsUntilNextSend(prisma, {
    conversationId: params.conversationId,
    senderParticipantId: params.senderParticipantId,
    windowSeconds: GLOBAL_NEWCOMER_SLOW_MODE_SECONDS,
    now: params.now
  });
  if (retryAfterSeconds > 0) return THROTTLED(retryAfterSeconds, 'newcomer-slow-mode');

  const reservation = await params.reservations.reserve({
    key: newcomerSendReservationKey(params.conversationId, params.senderParticipantId),
    holder: params.sendId || randomUUID(),
    windowMs: GLOBAL_NEWCOMER_SLOW_MODE_SECONDS * 1000,
    now: params.now
  });
  return isSendReservationRefused(reservation)
    ? THROTTLED(waitSeconds(reservation.retryAfterMs, GLOBAL_NEWCOMER_SLOW_MODE_SECONDS), 'newcomer-slow-mode')
    : { admitted: true, releaseReservation: reservation.release };
}

/**
 * La règle, pour le point de convergence.
 *
 * Appelée depuis `MessagingService.handleMessage`, où REST, socket texte et
 * socket pièces jointes se rejoignent avant l'écriture — la même position, et
 * pour la même raison, qu'`admitMessageForward` : un garde posé plus près de
 * chaque route en aurait été la énième copie.
 */
export async function admitConversationWrite(
  prisma: ConversationWriteReader,
  params: {
    readonly conversationId: string;
    readonly senderParticipantId: string;
    readonly reservations: SendReservationStore;
    readonly sendId?: string;
    /** Injectable pour les tests ; `Date.now()` en production. */
    readonly now?: number;
  }
): Promise<ConversationWriteAdmission> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    select: {
      type: true,
      isActive: true,
      closedAt: true,
      isAnnouncementChannel: true,
      defaultWriteRole: true,
      slowModeSeconds: true
    }
  });

  return admitConversationWriteFor(prisma, {
    conversation,
    conversationId: params.conversationId,
    senderParticipantId: params.senderParticipantId,
    reservations: params.reservations,
    sendId: params.sendId,
    now: params.now
  });
}
