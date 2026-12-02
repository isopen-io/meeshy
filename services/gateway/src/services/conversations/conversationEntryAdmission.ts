/**
 * L'unique énoncé de « que faire de la ligne `Participant` déjà là quand
 * quelqu'un (re)entre dans une conversation ».
 *
 * Un départ ne supprime pas la ligne `Participant` : `POST /conversations/:id/leave`
 * la passe à `{ isActive: false, leftAt }`, et un bannissement à
 * `{ bannedAt, isActive: false, leftAt }`. Toute porte d'entrée doit donc
 * répondre à une question que le schéma rend inévitable — **une ligne existe
 * peut-être déjà, et son état dit ce qu'il faut en faire** — et les TROIS
 * portes y répondaient différemment. Aucune ne la traitait.
 *
 * | porte                                     | recherche de l'existant                  | ce qu'obtenait un ancien membre |
 * |-------------------------------------------|------------------------------------------|---------------------------------|
 * | `POST /conversations/join/:linkId`        | `{ conversationId, userId }` — sans `isActive` | « vous êtes déjà membre », 200, **jamais réintégré** |
 * | `POST /conversations/:id/participants`    | `{ …, isActive: true }` puis **`create`** | une **SECONDE ligne `Participant`** |
 * | `POST /conversations/:id/invite`          | `participants` inclus `where: { isActive: true }` puis **`create`** | une **SECONDE ligne `Participant`** |
 *
 * Trois défauts distincts, tous produits par le même prédicat absent — mais
 * **dans les deux directions opposées**, ce qui est la raison d'être de cette
 * unité :
 *
 *  1. **Trop permissif (sécurité) — le bannissement s'évade par la porte d'à
 *     côté.** Bannir écrit `isActive: false` ; les deux portes d'ajout ne
 *     cherchent que les lignes actives, ne trouvent donc pas le banni, et lui
 *     **créent une ligne neuve et active**. Le bannissement est défait sans
 *     passer par `POST …/unban` — et un `moderator`, qui n'a PAS le droit de
 *     débannir (`unban` exige le rang `admin`), a le droit d'ajouter : il
 *     débannit donc par un chemin qui ne s'appelle pas ainsi et n'écrit aucune
 *     trace.
 *  2. **Trop restrictif (produit) — on ne revient jamais.** La porte du lien de
 *     partage trouve la ligne inactive, en conclut « déjà membre » et répond
 *     200 sans rien écrire. Le client navigue alors vers une conversation que
 *     `GET /conversations/:id/messages` refuse, puisqu'elle exige une
 *     appartenance ACTIVE. Aucun autre chemin ne réactive la ligne : quitter
 *     une conversation rejointe par lien était **définitif**.
 *  3. **Lignes en double.** `Participant` ne porte aucune contrainte d'unicité
 *     sur `(conversationId, userId)` — le schéma ne rattrape rien. Deux lignes
 *     actives pour la même personne, c'est une identité d'expéditeur ambiguë
 *     (`findFirst` en choisit une au hasard), un fan-out doublé, et des
 *     réactions attribuées à un fantôme.
 *
 * **Pourquoi une unité partagée plutôt que trois corrections.** « Ajouter
 * `isActive: true` » réparait la porte 1 en aggravant les portes 2 et 3 : le
 * filtre fait tomber l'ancien membre dans le `create`, donc dans la seconde
 * ligne. Le prédicat manquant n'a pas de valeur juste dans l'absolu — il dépend
 * de ce qu'on fait ensuite de la ligne trouvée. C'est cette décision-là, et pas
 * le filtre, qui doit exister à un seul endroit.
 *
 * ─── CE QUE LA DÉCISION RETIENT ──────────────────────────────────────────────
 *
 * - **Un banni n'entre par aucune porte.** C'est la seule capacité retirée par
 *   ce cycle, et elle l'est dans le sens que la route de bannissement énonce
 *   explicitement. `POST …/unban` reste le chemin, et il écrit une trace.
 *
 *   **Et `unban` était lui-même une QUATRIÈME porte, non comptée ici** parce
 *   qu'elle ne s'appelle pas « entrer » : il écrivait `{ isActive: true,
 *   leftAt: null }` sans condition, donc il RÉ-ADMETTAIT quiconque avait été
 *   banni après être parti de lui-même — en lui rendant son rang périmé, ce que
 *   les trois portes ci-dessus refusent explicitement de faire. Ce qu'un
 *   bannissement prend et ce qu'un débannissement rend est désormais énoncé une
 *   seule fois dans `conversationBanState.ts`, complément de cette unité-ci :
 *   celle-là dit QUI peut entrer, celle-ci dit CE QUE le geste inverse rend.
 * - **Un ancien membre est RÉINTÉGRÉ sur sa ligne**, jamais dupliqué.
 * - **`joinedAt` est conservé** à la réintégration. Il ne date pas la ligne, il
 *   borne l'historique visible quand le lien de partage porte
 *   `allowViewHistory: false` (`routes/conversations/messages.ts`). Le remettre
 *   à maintenant retirerait à quelqu'un qui revient des messages qu'il avait
 *   déjà légitimement lus — et ce cycle ne retire aucune capacité vivante.
 * - **`role` et `permissions` repartent de ce que la porte donne à un nouvel
 *   arrivant.** Un ancien `admin` qui revient par un lien PUBLIC ne récupère
 *   pas silencieusement son rang : un rang se donne, il ne se retrouve pas dans
 *   une ligne périmée. C'est la leçon 89 — une permission ne doit pas survivre
 *   à la révocation du lien qui la justifiait.
 *
 * ─── L'ÉTAT DU CONTENEUR ─────────────────────────────────────────────────────
 *
 * Les trois portes ci-dessus interrogeaient l'état de la PERSONNE — bannie,
 * membre, ancienne, inconnue — et **aucune n'interrogeait celui de la
 * CONVERSATION.** Une conversation close acceptait donc encore des membres, par
 * les quatre portes, indéfiniment.
 *
 * C'est la moitié symétrique du constat de `conversationWriteAdmission` : le
 * schéma documente `Conversation.closedAt` par « closed for all — **no one can
 * write**, messages stay readable », et cette phrase-là est tenue depuis le
 * cycle 31. Personne n'avait posé la question voisine — *peut-on encore y
 * ENTRER ?* — dont la réponse était non écrite et valait « oui ».
 *
 * **Ce que ça coûtait, et pourquoi ça ne se voyait pas.** Une clôture n'éteint
 * aucun lien de partage : les quatre écrivains de clôture (`core.ts`,
 * `leave.ts`, les deux branches de `delete-for-me.ts`) n'écrivent que sur
 * `Conversation`, et `ConversationShareLink.isActive` leur survit. Un lien qui
 * circule reste donc joignable après la mort du fil, et la porte anonyme vérifie
 * NEUF propriétés du LIEN — actif, expiration, usages, concurrence, pays,
 * langue, plage IP, compte requis, identité requise — et zéro propriété de la
 * conversation. Ce qu'obtient l'arrivant :
 *
 *  - un **200**, et une ligne `Participant` neuve et active dans un fil mort ;
 *  - une conversation que `GET /conversations` ne rend pas (filtre `isActive`)
 *    et que les clients ont retirée de leur cache sur `conversation:closed` —
 *    donc introuvable dans la liste ;
 *  - un premier message refusé par `conversationWriteAdmission`, sans qu'aucun
 *    événement n'ait jamais expliqué pourquoi ;
 *  - un `conversation:participant-joined` diffusé aux membres d'un fil terminé.
 *
 * Pour l'anonyme, c'est terminal : sa seule identité est ce participant-là.
 *
 * **La garde LIT l'état, elle ne fait pas confiance aux écrivains.** Éteindre
 * les liens à la clôture serait l'autre correctif possible ; il ne couvrirait ni
 * l'ajout par un admin ni l'invitation, il ne dirait rien des conversations
 * DÉJÀ closes, et il ferait dépendre la fermeture de la porte de la discipline
 * de quatre écrivains — celle-là même qui a divergé trente-sept cycles durant
 * (cf. `conversationWriteAdmission` § « lire l'état réel de la base plutôt que
 * la discipline de ses écrivains »). Les deux colonnes sont lues, et pour la
 * raison qui y est écrite : les lignes fermées par l'ancien `leave.ts` n'ont
 * pas de `closedAt`.
 *
 * **La porte anonyme n'appelle PAS cette unité** — elle est keyée sur
 * `(conversationId, userId)`, et un anonyme n'a pas de `User.id`. Elle appelle
 * `isConversationClosed` directement, sur la ligne qu'elle charge déjà. C'est le
 * seul site que le typage ne contraint pas ; il a sa propre garde.
 *
 * ─── LES DOUBLONS DÉJÀ EN BASE ───────────────────────────────────────────────
 *
 * Les deux portes d'ajout en ont produit avant ce correctif. La décision lit
 * donc **toutes** les lignes de la paire `(conversationId, userId)`, pas la
 * première : un `findFirst` sur un jeu qui contient une ligne bannie et une
 * ligne active répondrait selon l'ordre de Mongo. L'agrégat est
 * conservateur — le bannissement l'emporte, puis l'appartenance active — et il
 * réintègre la ligne la plus récente, ce qui fait converger l'état sans script
 * de réparation.
 */

import {
  isConversationClosed,
  type ConversationTerminalStateRow,
} from '../messaging/conversationWriteAdmission';
import { linkGrantsHistory } from '../historyFloor';
import { guestShareLinkId } from '../shareLinkReadGate';

/** L'état de la paire `(conversationId, userId)`, et ce que l'appelant doit en faire. */
export type ConversationEntryOutcome =
  /**
   * La CONVERSATION est terminale. Aucune porte ne s'ouvre, pour personne, et
   * aucune ligne `Participant` n'est même lue — cf. l'en-tête § L'ÉTAT DU
   * CONTENEUR.
   */
  | 'closed'
  /** Une ligne porte `bannedAt`. Aucune porte ne s'ouvre — `POST …/unban` est le chemin. */
  | 'banned'
  /** Une ligne active existe. Rien à écrire ; l'appelant répond « déjà membre ». */
  | 'already-member'
  /** Seules des lignes inactives existent. RÉACTIVER `participantId`, ne rien créer. */
  | 'rejoin'
  /** Aucune ligne. Créer, comme aujourd'hui. */
  | 'create';

export interface ConversationEntryDecision {
  readonly outcome: ConversationEntryOutcome;
  /**
   * La ligne que l'appelant doit réactiver (`rejoin`), ou celle qui explique le
   * refus (`banned`) / l'absence d'écriture (`already-member`). Absent sur
   * `create`, où il n'y a rien à désigner.
   */
  readonly participantId?: string;
  /**
   * #20933 — l'état de départ de la ligne à réintégrer, présent sur `rejoin`
   * seul. Une porte qui rallume la ligne puis se voit démentie (retrait de la
   * communauté, adhésion qui lève) la rend à CET état : un « supprimé pour
   * moi » reste dans la corbeille et restaurable, un départ garde sa date. Sans
   * lui, la fermeture écrivait `leftAt = maintenant` sur une ligne dont la
   * réintégration avait effacé `deletedForMe` — la conversation sortait de la
   * corbeille et `/sync` servait un tombstone neuf.
   */
  readonly departure?: ConversationEntryDeparture;
}

/**
 * #20951 — l'INSTANTANÉ de la ligne à réintégrer : chaque colonne qu'une porte
 * réécrit en la rallumant. `REJOIN_PARTICIPANT_STATE` efface la borne
 * d'historique et la demande ; les champs d'arrivée de chaque porte
 * remplacent le rang, les droits (dont `canViewHistory` du lien), le lien
 * lui-même, le nom et la langue. Rendre seulement `leftAt` et `deletedForMe`
 * sur un démenti laissait le reste tel que la porte démentie l'avait écrit :
 * un admin restauré plus tard depuis la corbeille revenait `member`, sans sa
 * borne d'historique, et rattaché à un lien dont la place lui avait été rendue.
 *
 * Les colonnes REQUISES (`type`, `displayName`, `role`, `language`,
 * `permissions`) ne sont rendues que lues : une ligne héritée qui ne les porte
 * pas n'y reçoit jamais `null`.
 */
export const REJOIN_DEPARTURE_COLUMNS = {
  leftAt: true,
  deletedForMe: true,
  historyVisibleFrom: true,
  messageRequestAt: true,
  messageRequestRisk: true,
  messageRequestFromId: true,
  shareLinkId: true,
  avatar: true,
  type: true,
  displayName: true,
  role: true,
  language: true,
  permissions: true,
} as const;

export type DepartedPermissions = {
  readonly canSendMessages?: boolean;
  readonly canSendFiles?: boolean;
  readonly canSendImages?: boolean;
  readonly canSendVideos?: boolean;
  readonly canSendAudios?: boolean;
  readonly canSendLocations?: boolean;
  readonly canSendLinks?: boolean;
  readonly canViewHistory?: boolean;
};

export type ConversationEntryDeparture = {
  readonly leftAt: Date | null;
  readonly deletedForMe: Date | null;
  readonly historyVisibleFrom: Date | null;
  readonly messageRequestAt: Date | null;
  readonly messageRequestRisk: number | null;
  readonly messageRequestFromId: string | null;
  readonly shareLinkId: string | null;
  readonly avatar: string | null;
  readonly type?: string;
  readonly displayName?: string;
  readonly role?: string;
  readonly language?: string;
  readonly permissions?: DepartedPermissions;
};

type DepartedRow = {
  leftAt?: Date | null;
  deletedForMe?: Date | null;
  historyVisibleFrom?: Date | null;
  messageRequestAt?: Date | null;
  messageRequestRisk?: number | null;
  messageRequestFromId?: string | null;
  shareLinkId?: string | null;
  avatar?: string | null;
  type?: string | null;
  displayName?: string | null;
  role?: string | null;
  language?: string | null;
  permissions?: Readonly<Record<string, boolean | null | undefined>> | null;
  anonymousSession?: { shareLinkId?: string | null } | null;
};

const PERMISSION_NAMES = [
  'canSendMessages', 'canSendFiles', 'canSendImages', 'canSendVideos',
  'canSendAudios', 'canSendLocations', 'canSendLinks', 'canViewHistory',
] as const;

/**
 * Les droits d'avant, les huit, champ par champ. `canViewHistory` ABSENT d'une ligne
 * antérieure à ce champ voulait dire « le lien décide » (`historyFloorFor`) ;
 * une écriture ne sait pas rendre l'absence (le composite reprend son
 * `@default(true)`), donc elle FIGE ce que la lecture aurait conclu : ce que le
 * lien accorde (`linkGrants`, lu par `departedLinkGrant`). Sans lien, rien ne
 * bornait (`true`) ; par un lien introuvable, il borne (`false`) — une porte de
 * confidentialité échoue en montrant moins (#20993, qui remplace le « fermé »
 * systématique de #20951).
 */
function departedPermissions(row: DepartedRow, linkGrants: boolean): DepartedPermissions | undefined {
  const stored = row.permissions;
  if (!stored) return undefined;
  return Object.fromEntries(PERMISSION_NAMES.map((name) => [name, departedRight(stored[name], name, linkGrants)]));
}

/**
 * Un droit d'émission ABSENT se lit `false` partout (`=== true`) : il est
 * rendu `false` EXPLICITE, sans quoi l'écriture du composite poserait le
 * `@default` du schéma (`canSendMessages`, `canSendImages` à `true`).
 */
function departedRight(value: boolean | null | undefined, name: typeof PERMISSION_NAMES[number], linkGrants: boolean): boolean {
  if (typeof value === 'boolean') return value;
  return name === 'canViewHistory' ? linkGrants : false;
}

/**
 * #20993 — ce que le lien d'ARRIVÉE de la ligne accorde de l'historique, lu
 * seulement quand l'instantané en dépend (droit `canViewHistory` absent). Le
 * lien se désigne par `guestShareLinkId()` — la colonne, puis la copie
 * embarquée d'une ligne migrée —, jamais par la colonne seule (cf.
 * `historyFloor.ts`). Un lecteur sans accès aux liens rend « introuvable », donc
 * fermé. Une lecture qui lève remonte, comme celle des lignes.
 */
/** `AnonymousSession.shareLinkId` n'est pas typé ObjectId : une valeur malformée se lit introuvable, jamais en 500. */
const OBJECT_ID = /^[0-9a-f]{24}$/i;

async function departedLinkGrant(prisma: ConversationEntryReader, row: DepartedRow): Promise<boolean> {
  const linkId = guestShareLinkId(row);
  if (!linkId) return true;
  if (!row.permissions || typeof row.permissions.canViewHistory === 'boolean') return false;
  const link = prisma.conversationShareLink && OBJECT_ID.test(linkId)
    ? await prisma.conversationShareLink.findUnique({ where: { id: linkId }, select: { allowViewHistory: true } })
    : null;
  return linkGrantsHistory(linkId, link);
}

const definedText = <K extends 'type' | 'displayName' | 'role' | 'language'>(row: DepartedRow, key: K) =>
  (typeof row[key] === 'string' ? { [key]: row[key] } : {}) as { readonly [P in K]?: string };

function departureOf(row: DepartedRow, linkGrants: boolean): ConversationEntryDeparture {
  const permissions = departedPermissions(row, linkGrants);
  return {
    leftAt: row.leftAt ?? null,
    deletedForMe: row.deletedForMe ?? null,
    historyVisibleFrom: row.historyVisibleFrom ?? null,
    messageRequestAt: row.messageRequestAt ?? null,
    messageRequestRisk: row.messageRequestRisk ?? null,
    messageRequestFromId: row.messageRequestFromId ?? null,
    shareLinkId: row.shareLinkId ?? null,
    avatar: row.avatar ?? null,
    ...definedText(row, 'type'),
    ...definedText(row, 'displayName'),
    ...definedText(row, 'role'),
    ...definedText(row, 'language'),
    ...(permissions ? { permissions } : {}),
  };
}

/**
 * La seule lecture que la décision demande, en structural : le double de test
 * reste trivial et l'unité n'importe pas `PrismaClient`.
 */
export interface ConversationEntryReader {
  participant: {
    findMany(args: {
      where: { conversationId: string; userId: string };
      select: { id: true; isActive: true; bannedAt: true; joinedAt: true; anonymousSession: { select: { shareLinkId: true } } } & typeof REJOIN_DEPARTURE_COLUMNS;
    }): Promise<
      Array<DepartedRow & {
        id: string;
        isActive?: boolean | null;
        bannedAt?: Date | null;
        joinedAt?: Date | null;
      }>
    >;
  };
  /**
   * #20993 — le lien d'arrivée d'une ligne héritée, quand son instantané en
   * dépend. Facultatif pour que les doubles qui ne réintègrent personne restent
   * triviaux ; absent, le lien se lit introuvable (fermé).
   */
  conversationShareLink?: {
    findUnique(args: { where: { id: string }; select: { allowViewHistory: true } }): Promise<{ allowViewHistory: boolean } | null>;
  };
}

export interface ConversationEntryParams {
  prisma: ConversationEntryReader;
  conversationId: string;
  /** `User.id` de celui qui entre — jamais son `Participant.id`, qui n'existe pas encore au premier passage. */
  userId: string;
  /**
   * L'état terminal de la conversation qu'on rejoint — **obligatoire**, et
   * volontairement passé plutôt que lu.
   *
   * Passé, parce que DEUX des trois portes tiennent déjà la ligne
   * (`shareLink.conversation` pour la jointure par lien, le `findUnique` de
   * l'invitation) : leur faire payer une lecture de plus pour reposer une
   * question dont elles ont la réponse serait un coût gratuit — c'est le motif
   * qu'`isConversationClosed` énonce déjà pour lui-même.
   *
   * Obligatoire, parce qu'un paramètre optionnel aurait laissé la question sans
   * réponse à la porte qui l'oublie, et EN SILENCE. Requis, il fait échouer la
   * COMPILATION de toute porte — y compris une porte future — qui n'y répond
   * pas. `null` reste une réponse recevable : c'est celle d'un appelant qui a
   * cherché la conversation et ne l'a pas trouvée, et elle est permissive par
   * la même règle que les champs absents d'une ligne héritée (cf.
   * `isConversationClosed`) — la porte qui ne trouve pas la conversation a déjà
   * son propre 404 à rendre.
   */
  conversation: ConversationTerminalStateRow | null;
}

/**
 * La règle, une fois. Une lecture, quelle que soit la porte.
 *
 * Elle ne rattrape aucune erreur : une base illisible doit faire échouer la
 * jointure, pas produire un `create` qui doublerait la ligne qu'on n'a pas pu
 * lire. Les trois routes enveloppent déjà leur corps dans un `try/catch` qui
 * répond 500 — c'est la fermeture voulue.
 */
export async function resolveConversationEntry(
  params: ConversationEntryParams
): Promise<ConversationEntryDecision> {
  const { prisma, conversationId, userId, conversation } = params;

  // AVANT toute lecture de `Participant`, et ce n'est pas qu'une économie : la
  // question « que faire de la ligne déjà là » ne se pose que dans un conteneur
  // qui accepte encore quelqu'un. Une conversation terminale n'a ni membre à
  // réintégrer ni ligne à créer, et un `create` y serait exactement le défaut
  // que ce prédicat existe pour empêcher.
  if (isConversationClosed(conversation)) return { outcome: 'closed' };

  const rows = await prisma.participant.findMany({
    where: { conversationId, userId },
    select: { id: true, isActive: true, bannedAt: true, joinedAt: true, ...REJOIN_DEPARTURE_COLUMNS, anonymousSession: { select: { shareLinkId: true } } },
  });

  if (rows.length === 0) return { outcome: 'create' };

  const banned = rows.find((row) => row.bannedAt != null);
  if (banned) return { outcome: 'banned', participantId: banned.id };

  const active = rows.find((row) => row.isActive === true);
  if (active) return { outcome: 'already-member', participantId: active.id };

  const rejoined = mostRecentlyJoined(rows);
  return {
    outcome: 'rejoin',
    participantId: rejoined.id,
    departure: departureOf(rejoined, await departedLinkGrant(prisma, rejoined)),
  };
}

/**
 * Sans `joinedAt` exploitable, l'ordre rendu par la base fait foi — c'est le
 * comportement d'avant, et il ne concerne que des lignes toutes inactives, donc
 * équivalentes du point de vue de la décision.
 */
function mostRecentlyJoined<T extends { joinedAt?: Date | null }>(rows: readonly T[]): T {
  return rows.reduce((latest, row) => {
    const rowAt = row.joinedAt?.getTime();
    const latestAt = latest.joinedAt?.getTime();
    if (rowAt === undefined) return latest;
    if (latestAt === undefined) return row;
    return rowAt > latestAt ? row : latest;
  }, rows[0]);
}

/**
 * Ce qu'une réintégration écrit EN PLUS des champs que la porte donne à un
 * nouvel arrivant (`role`, `permissions`, `displayName`, `shareLinkId`…), et
 * qui diffèrent d'une porte à l'autre pour des raisons de produit antérieures à
 * ce cycle.
 *
 * `joinedAt` n'y figure pas : il est conservé, cf. l'en-tête.
 *
 * `historyVisibleFrom` y figure, lui, et c'est le pendant EXACT de la remise à
 * zéro du rang et des droits que les portes opèrent déjà (« un ancien admin qui
 * revient par un lien public ne récupère pas son rang dans une ligne
 * périmée ») : l'octroi par date est accordé à UNE arrivée. Il PRIME de plus sur
 * le droit figé et sur le lien — rang 2 de `historyFloorFor` —, donc le laisser
 * survivre ne se contentait pas d'être périmé : il court-circuitait la borne que
 * la nouvelle venue vient d'établir, dans les deux sens (un ancien octroi rouvre
 * ce que le lien ferme ; une ancienne restriction ferme ce qu'il ouvre).
 */
export const REJOIN_PARTICIPANT_STATE = {
  isActive: true,
  leftAt: null,
  // #17072 — la JUMELLE de `leftAt`, et elle manquait. `Participant` porte
  // TROIS colonnes de départ, et le dépôt les lit ENSEMBLE à l'endroit qui en
  // dépend : `routes/sync/conversations.ts` interroge
  // `OR: [{leftAt:{gt}}, {bannedAt:{gt}}, {deletedForMe:{gt}}]` et sert un
  // tombstone de conversation dès que l'une est postérieure au curseur.
  //
  // `delete-for-me` écrit `{ deletedForMe: now, isActive: false }` d'un seul
  // geste ; `resolveConversationEntry` ne lit que la seconde, donc rentrer
  // après avoir supprimé « pour soi » rendait `'rejoin'` et rallumait la ligne
  // en laissant la première posée. L'appartenance redevenait VIVANTE pour tout
  // le service — `PARTICIPATION_VIVANTE` est `isActive` + `bannedAt`, sans
  // aucune mention de `deletedForMe` — donc messages reçus, écriture permise,
  // présence au trombinoscope des autres ; et `GET /conversations` ne servait
  // JAMAIS la conversation, que `core-list` filtre sur cette colonne. Elle
  // restait de plus listée dans la CORBEILLE, et `/sync` en servait le
  // tombstone. C'est le symptôme que `MessagingService` décrit déjà comme payé
  // en production (« Participants invisibles, conversations DM disparues de la
  // liste »).
  //
  // `bannedAt`, la troisième, n'est PAS ici et ne doit pas l'être : une rentrée
  // ne débannit personne.
  //
  // #19688 — et l'amont ne suffit PAS. Cette note affirmait « les trois portes
  // refusent un banni en amont », ce qui est vrai de la LECTURE et faux de la
  // FENÊTRE : `resolveBanWrite` n'écrit QUE `bannedAt` quand la cible est déjà
  // inactive, si bien qu'un bannissement commis entre la décision `'rejoin'` et
  // l'écriture laissait celle-ci rallumer `isActive: true` sur une ligne BANNIE
  // — l'état qu'aucune lecture du service ne sait refuser. Les quatre portes
  // commettent donc leur rentrée par `commitParticipantRejoin`
  // (`rejoinParticipantWrite.ts`), qui porte `unsetOrNull('bannedAt')` dans le
  // `where` et rend la vraie cause sur `P2025`. L'affirmation est désormais
  // VRAIE, et c'est l'ÉCRITURE qui la tient, pas l'amont — **aux deux côtés de
  // la course** : l'écriture du bannissement repose `isActive: false` même sur
  // une cible qu'elle a lue inactive (`resolveBanWrite`), sans quoi l'ordre
  // inverse produisait le même état interdit.
  //
  // Le verdict des trois colonnes est gardé par
  // `__tests__/unit/rejoin-clears-departure-columns.test.ts`, qui les relève
  // dans le source du flux plutôt que de les recopier.
  deletedForMe: null,
  historyVisibleFrom: null,
  // #14107 (audit 3, M-b) — une demande d'un passage précédent ne survit pas au
  // retour. Les portes qui POSENT une demande répandent cet état AVANT leurs champs.
  messageRequestAt: null,
  messageRequestRisk: null,
  messageRequestFromId: null,
} as const;

/**
 * #20993 — ce qu'une réintégration par un AJOUT ou une INVITATION écrit en plus :
 * elle n'est pas une arrivée par lien. Sans cela la ligne gardait le lien d'un
 * passage précédent — `shareLinkArrivals.ts` la comptait encore parmi les
 * arrivées de ce lien, et le lien continuait de décider de son historique. La
 * porte du lien pose le sien et ne s'en sert pas.
 */
export const REJOIN_WITHOUT_LINK = { shareLinkId: null } as const;
