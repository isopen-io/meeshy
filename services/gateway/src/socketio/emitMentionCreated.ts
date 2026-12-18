import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { ServerEmitIO } from './serverEmit';

import { blockedReaderKeys, type MessageReadership } from './editedAudience';
import {
  loadMentionRecipientRows,
  withheldMentionRecipients,
  type MentionRecipientLoadPrisma,
  type MentionRecipientPrisma,
} from '../services/messaging/mentionRecipients';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { mentionableScope } from '@meeshy/shared/utils/mention-lookup';
/**
 * La surface Socket.IO minimale de cet éventail, structurale comme celle de
 * `emitConversationPreviewUpdate` : la fonction accepte aussi bien le `Server`
 * de production que le `socketIOManager.getIO()` que tient une route REST.
 */
export type MentionEmitIO = ServerEmitIO;

export interface MentionCreatedParams {
  io: MentionEmitIO | null | undefined;
  /**
   * **REQUIS, et c'est lui qui garde les QUATRE transports** (#20897).
   *
   * Deux gardes par destinataire manquaient à cet éventail, et elles
   * manquaient différemment :
   *
   * - la **mort du lien d'entrée** (#20896) n'était interrogée par AUCUN
   *   transport : un inscrit entré par un lien ÉCHU recevait le texte intégral
   *   d'un message dès qu'une édition l'y nommait ;
   * - la **demande de message en attente** (#14107, #17074) n'était appliquée
   *   qu'au transport SOCKET, les trois routes REST d'édition passant les ids
   *   NUS — dont `PUT /messages/:messageId`, que le dépôt nomme « la route que
   *   le client iOS emploie réellement pour éditer ». La règle était formulée
   *   deux fois et appliquée une, exactement ce que
   *   `pendingMessageRequests.ts` raconte de son propre lot.
   *
   * La leçon du dépôt est écrite dans `editedAudience.ts` : « une règle qui
   * doit être retapée à chaque site est une règle qu'un site finira par ne pas
   * avoir ». D'où la loi POSÉE ICI, et un `prisma` que le TYPE exige : un
   * cinquième transport qui l'oublie ne compile pas. C'est la distinction que
   * `fileReaderAdmission` tient pour ses propres appelants — gardé par le type,
   * ou gardé par un témoin — et ici elle tombe du bon côté : aucune liste de
   * sites à tenir à jour.
   */
  prisma: MentionRecipientPrisma & MentionRecipientLoadPrisma & Pick<PrismaClient, 'conversation'>;
  /** L'horloge de la loi des liens. La production ne la passe pas. */
  now?: Date;
  /** Les seuls destinataires : ceux que l'édition vient d'ajouter, en `User.id`. */
  newlyMentionedUserIds: readonly string[];
  messageId: string;
  conversationId: string;
  /**
   * L'AUTEUR de l'écriture, en `User.id`. Sert de garde d'auto-mention.
   *
   * `null` pour un expéditeur ANONYME du chemin d'ENVOI : il n'a aucun
   * `User.id`, donc il ne peut pas s'auto-mentionner et aucun nommé ne peut
   * lui être égal. Les quatre transports d'ÉDITION ont toujours un auteur
   * inscrit.
   */
  editorUserId: string | null;
  /**
   * Ce que la charge ANNONCE comme expéditeur — le `senderId` que
   * `MentionCreatedEventData` exige. **Par défaut `editorUserId`**, ce qui est
   * le cas des quatre transports d'ÉDITION.
   *
   * Les deux champs restent SÉPARÉS parce qu'ils répondent à deux questions —
   * « qui ne doit pas recevoir » et « qui le client doit nommer » — et parce
   * que le chemin d'ENVOI les sépare déjà : un expéditeur anonyme n'a pas de
   * `User.id`, et les deux sites annoncent alors son `Participant.id`. Les
   * confondre ferait comparer un `Participant.id` à des `User.id`, la
   * confusion d'espaces d'identifiants que `messageMentions.ts` documente
   * comme ayant déjà coûté une règle — et, dans l'autre sens, annoncer `null`
   * à des clients qui lisent ce champ serait un changement de FIL que la
   * rétrocompatibilité interdit.
   */
  announcedSenderId?: string;
  content: string;
  timestamp: Date;
  /**
   * QUI a le droit de LIRE ce message — le verdict ENTIER
   * (`messageReadership`, `editedAudience.ts`), jamais l'ensemble de clés qu'il
   * contient.
   *
   * **La distinction n'est pas cosmétique, et c'est la leçon `[]`-vs-`undefined`
   * du cycle 116.** Un `ReadonlySet` ne peut pas dire « je ne sais pas » :
   * `blockedReaderKeys({kind:'unknown'})` rend un ensemble VIDE, donc transforme
   * une IGNORANCE en AFFIRMATION (« personne n'est bloqué »). Passer l'ensemble
   * faisait donc partir le texte édité vers TOUS les nommés à l'instant même
   * où `message:edited` se taisait sur ses deux canaux — deux sorties de la
   * MÊME résolution, arbitrées en sens OPPOSÉS depuis la même valeur, et
   * fail-OPEN du côté où un secret est en jeu.
   *
   * Cette charge porte `content` — le texte APRÈS édition — et c'est la leçon
   * 275 littérale : la garde du plancher retenait la chaîne de
   * `message:edited`, et l'objet voisin la laissait partir, émis à QUATRE
   * lignes de chaque appel gardé. Nommer quelqu'un ne l'autorise pas à lire un
   * message que `GET …/messages` et `/sync` lui refusent : un inscrit entré par
   * un lien sans historique recevait le texte intégral d'un message
   * d'avant son arrivée dès qu'une édition l'y mentionnait.
   *
   * La garde vit ICI, avec celle d'auto-mention, et pour la même raison écrite
   * dans le doc-comment ci-dessous : c'est une garde qu'un nouvel écrivain
   * oublierait.
   *
   * Absent ⇒ aucun lecteur n'est écarté. C'est le bon défaut pour un véritable
   * chemin d'ENVOI (le `createdAt` d'un message neuf est postérieur à tout
   * plancher), et **un chemin d'ÉDITION n'a pas le droit de l'omettre** : les
   * QUATRE transports d'édition le passent, y compris
   * `PUT /messages/:messageId`, que le client iOS emploie réellement pour
   * éditer — omis au premier essai sur la foi d'un « c'est un envoi » que le
   * commentaire du site contredisait.
   */
  readership?: MessageReadership;
  onError?: (error: unknown) => void;
}

/**
 * Prévenir, dans son salon PERSONNEL, chaque personne qu'une édition vient de
 * nommer.
 *
 * `message:edited` ne fan qu'à `conversation:<id>` : quelqu'un qui n'est pas
 * dans le salon de la conversation — sur sa liste, sur un autre écran,
 * ailleurs dans l'app — n'apprend par RIEN qu'on vient de le nommer. C'est
 * `mention:created` qui porte cette nouvelle, sur le chemin d'ÉDITION comme
 * sur celui d'ENVOI.
 *
 * L'éventail vivait déplié dans le seul `MessageHandler.handleMessageEdit`.
 * Aucune des trois routes REST d'édition n'émettait rien : nommer quelqu'un en
 * éditant depuis un iPhone (`PUT /messages/:messageId`, `routes/messages.ts`)
 * ou depuis le web (`PATCH /messages/:messageId`) ne lui parvenait jamais en
 * direct. Un point d'appel unique, donc, plutôt que quatre blocs qu'un
 * cinquième transport aurait la même occasion de ne pas recopier.
 *
 * **Les SIX transports y sont depuis #20970.** La version de #20897 disait que
 * « le chemin d'envoi l'émet déjà (`broadcastNewMessage`) » : c'était faux au
 * sens qui compte — le chemin d'envoi émettait son PROPRE bloc, à deux
 * fichiers d'ici (`MessageHandler.broadcastNewMessage`,
 * `MeeshySocketIOManager._broadcastNewMessage`), donc sans la porte des liens
 * que cette unité venait de poser. Une prose juste par accident est une dette ;
 * celle-là ne l'était même pas par accident, et la convergence l'a rendue vraie
 * plutôt que de la réécrire. Le cliquet `mention-created-emission-sites-20970`
 * interdit un septième bloc déplié.
 *
 * La garde d'auto-mention vit ICI : l'auteur sait qu'il vient de se nommer, et
 * c'est une garde qu'un nouvel écrivain oublierait.
 *
 * Best-effort — ne lève jamais. L'édition est déjà commise quand cet éventail
 * part ; une socket fermée ne doit pas la transformer en 500, et l'échec d'un
 * destinataire ne doit pas priver les suivants de leur notification.
 */
/**
 * La porte, rendue INCAPABLE de faire échouer l'édition qui l'appelle.
 *
 * `null` ⇒ on ne sait NI qui est retenu NI qui est admis, donc rien ne part :
 * le même arbitrage que `readership.kind === 'unknown'`, pris sur la même
 * charge. Les trois sources de ce `null` sont la lecture des participations
 * (gardée dans `loadMentionRecipientRows`), la lecture des liens (gardée dans
 * `withoutDeadShareLinks`) et l'imprévu.
 */
async function admissionOrSilence(
  params: MentionCreatedParams,
  conversationId: string,
  candidates: readonly string[],
  onError: ((error: unknown) => void) | undefined,
): Promise<ReadonlySet<string> | null> {
  try {
    const rows = await loadMentionRecipientRows(params.prisma, conversationId, candidates, onError);
    if (rows === null) return null;
    const withheld = await withheldMentionRecipients(params.prisma, {
      conversationId,
      candidateUserIds: candidates,
      rows,
      ...(params.now ? { now: params.now } : {}),
    });
    const strangers = await unreadableStrangers(params.prisma, conversationId, candidates, rows);
    return new Set([...withheld, ...strangers]);
  } catch (error) {
    onError?.(error);
    return null;
  }
}

/**
 * Les nommés SANS participation vivante, quand la conversation n'est pas
 * lisible hors de ses participants (#24377, décision porteur du 2026-12-18 :
 * « ni le texte ni l'alerte »). Un salon de communauté ouverte ACCEPTE la
 * mention d'un étranger — sa portée de mention est l'annuaire —, mais son
 * contenu reste réservé à ses participants : rien n'en part vers qui ne peut
 * pas le lire.
 *
 * La lisibilité se juge sur le TYPE seul (`mentionableScope(type)` sans
 * l'option de communauté) : seule une conversation publique, globale ou de
 * diffusion se lit sans y participer. La lecture n'a lieu que s'il existe un
 * étranger ; si elle tombe, l'appelant se tait (fail-closed).
 */
async function unreadableStrangers(
  prisma: Pick<PrismaClient, 'conversation'>,
  conversationId: string,
  candidates: readonly string[],
  rows: readonly { readonly userId: string | null }[],
): Promise<readonly string[]> {
  const participants = new Set(rows.flatMap((row) => (row.userId == null ? [] : [row.userId])));
  const strangers = candidates.filter((candidate) => !participants.has(candidate));
  if (strangers.length === 0) return [];
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { type: true },
  });
  return conversation && mentionableScope(conversation.type) === 'directory' ? [] : strangers;
}

export async function emitMentionCreated(params: MentionCreatedParams): Promise<void> {
  const { io, newlyMentionedUserIds, messageId, conversationId, editorUserId, content, timestamp, onError } = params;
  if (!io || newlyMentionedUserIds.length === 0) return;
  // `'unknown'` ⇒ on ne sait NI qui est bloqué, NI qui est autorisé. Rien ne
  // part : c'est le MÊME arbitrage que `message:edited` prend au même instant,
  // depuis la même résolution. Voir `readership`.
  if (params.readership?.kind === 'unknown') return;
  const blocked = params.readership ? blockedReaderKeys(params.readership) : undefined;

  // Les gardes qui ne coûtent RIEN d'abord : un éventail dont il ne reste
  // personne ne doit pas payer de lecture. Le plancher d'historique est déjà
  // résolu (`readership`), et l'auto-mention est une comparaison.
  // `Boolean(mentionedUserId)` RESTITUE la garde de véracité que les deux blocs
  // dépliés du chemin d'ENVOI portaient (`if (targetUserId && …)`) et que la
  // convergence de #20970 avait laissée tomber. Inoffensive aujourd'hui — les
  // deux résolveurs ne rendent que des `User.id` de base — mais une room
  // `user:` composée sur un id vide est une adresse que personne n'habite, et
  // la retirer en silence serait un écart de comportement non déclaré.
  const candidates = newlyMentionedUserIds.filter(
    (mentionedUserId) =>
      Boolean(mentionedUserId) && mentionedUserId !== editorUserId && !blocked?.has(mentionedUserId),
  );
  if (candidates.length === 0) return;

  // Ce que la charge annonce, résolu UNE fois : `announcedSenderId` quand
  // l'appelant le dit, l'auteur sinon. **`null` des deux côtés ⇒ rien ne
  // part** — un appelant qui ne sait NI qui écrit NI qui annoncer ne peut pas
  // composer une charge que `MentionCreatedEventData` déclare complète, et
  // fabriquer une chaîne vide livrerait aux trois clients un expéditeur qui
  // n'existe pas. Le même arbitrage FERMÉ que les deux ignorances ci-dessus,
  // sur la même charge.
  const announcedSenderId = params.announcedSenderId ?? editorUserId;
  // VIDE autant que `null` : la prose ci-dessus parle de « fabriquer une chaîne
  // vide », et un `=== null` ne la gardait pas — l'audit adversarial de #20970 a
  // mesuré qu'une chaîne vide passait sous un commentaire qui affirmait
  // l'inverse. Un prédicat qui ne garde pas ce que sa prose annonce est la
  // forme de défaut que ce dépôt paie le plus cher.
  if (!announcedSenderId) return;

  // La loi PARTAGÉE avec le puits de notification (`mentionRecipients.ts`), sur
  // une lecture bornée aux seuls nommés. `null` ⇒ on ne sait NI qui est retenu
  // NI qui est admis : rien ne part, le même arbitrage que `'unknown'`
  // ci-dessus prend sur la même charge.
  //
  // **La porte est enrobée, et ce n'est pas une précaution de style.** Le
  // contrat de cette unité est écrit plus bas — « best-effort, ne lève
  // JAMAIS » — et il tenait gratuitement tant qu'elle était SYNCHRONE. Devenue
  // `async` et attendue par ses quatre transports, une levée inattendue
  // rejetterait la promesse DANS le `try` de l'appelant : l'édition, déjà
  // commise en base, repartirait au client en « échec ». Les deux unités
  // appelées gardent chacune leur lecture, donc ce `catch` ne couvre rien de
  // connu — il couvre ce qu'on ne connaît pas, et il le fait du côté FERMÉ
  // (rien n'est émis), comme les deux ignorances ci-dessus.
  const withheld = await admissionOrSilence(params, conversationId, candidates, onError);
  if (withheld === null) return;

  for (const mentionedUserId of candidates) {
    if (withheld.has(mentionedUserId)) continue;
    try {
      io.to(ROOMS.user(mentionedUserId)).emit(SERVER_EVENTS.MENTION_CREATED, {
        messageId,
        conversationId,
        senderId: announcedSenderId,
        mentionedUserId,
        content,
        timestamp: timestamp.toISOString(),
      });
    } catch (error) {
      onError?.(error);
    }
  }
}
