import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { ServerEmitIO } from './serverEmit';

import type { NamedReaderVerdict } from '../services/messaging/namedReaderAdmission';
/**
 * La surface Socket.IO minimale de cet éventail, structurale comme celle de
 * `emitConversationPreviewUpdate` : la fonction accepte aussi bien le `Server`
 * de production que le `socketIOManager.getIO()` que tient une route REST.
 */
export type MentionEmitIO = ServerEmitIO;

export interface MentionCreatedParams {
  io: MentionEmitIO | null | undefined;
  /** Les seuls destinataires : ceux que l'édition vient d'ajouter, en `User.id`. */
  newlyMentionedUserIds: readonly string[];
  messageId: string;
  conversationId: string;
  /** L'AUTEUR de l'édition, en `User.id`. Sert aussi de garde d'auto-mention. */
  editorUserId: string;
  content: string;
  timestamp: Date;
  /**
   * QUI a le droit de LIRE ce message — le verdict ENTIER
   * (`namedReadersWithheld`, `services/messaging/namedReaderAdmission.ts`),
   * jamais l'ensemble de clés qu'il contient.
   *
   * **Il compose DEUX lois, et c'est #20897 qui a ajouté la seconde.** Ce champ
   * portait `messageReadership` — le PLANCHER D'HISTORIQUE — seul. Cette loi
   * est juste, mais elle rend `{ kind: 'room' }` dès que personne n'est sous
   * plancher, ce qui est le cas NOMINAL, et ce verdict n'a jamais regardé le
   * LIEN D'ENTRÉE (`translationReaders` n'interroge
   * `withoutExpiredShareLinks` que sur sa branche `readers`). Un mentionné dont
   * le lien était ÉCHU recevait donc le texte intégral, par la room personnelle
   * qui est la seule qui lui reste — pendant que `GET …/messages` lui refuse ce
   * même message par cette exacte loi.
   *
   * > **Deux lois gardent le même contenu, et la plus permissive décidait
   * > seule.** Le témoin qui gelait ce défaut s'appelait « sur `room`, tout le
   * > monde est servi — le verdict nominal ne restreint rien » : une
   * > affirmation EXACTE sur la loi du plancher, et c'est pourquoi personne
   * > n'a eu de raison de l'ouvrir.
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
   * ─── REQUIS, et il l'est devenu dans le lot qui l'a renommé ─────────────
   *
   * Le champ était OPTIONNEL, sur cette justification : « absent ⇒ aucun
   * lecteur n'est écarté, et c'est le bon défaut pour un véritable chemin
   * d'ENVOI ». **Mesurée fausse par l'audit adversarial de #20897 : le chemin
   * d'envoi n'appelle pas cette fonction.** Il émet `MENTION_CREATED` à CRU,
   * sur deux sites (`MessageHandler.ts`, `MeeshySocketIOManager.ts` — c'est
   * #20967). Les CINQ appelants de cette unité sont des chemins d'ÉDITION, et
   * tous passent le verdict.
   *
   * L'optionalité n'avait donc aucun bénéficiaire, et elle armait un piège :
   * omettre le champ SERT tous les nommés, en silence, et un témoin l'attestait
   * (« un verdict ABSENT ne restreint rien »). Le renommage de `readership` en
   * `withheld` rendait l'omission d'autant plus probable — un appelant qui
   * garde l'ancien nom ne fait plus rien, et le compilateur ne le voyait pas,
   * un champ optionnel inconnu étant simplement ignoré.
   *
   * C'est la règle que le dépôt écrit déjà pour la présence — « un paramètre
   * `viewer` est REQUIS, jamais optionnel […] une porte de confidentialité
   * échoue en montrant moins » — et celle que la loi de ce même lot s'est
   * appliquée à elle-même (`readership` est requis dans
   * `namedReadersWithheld`). Elle manquait au seul endroit qui ÉMET.
   */
  withheld: NamedReaderVerdict;
  onError?: (error: unknown) => void;
}

/**
 * Prévenir, dans son salon PERSONNEL, chaque personne qu'une édition vient de
 * nommer.
 *
 * `message:edited` ne fan qu'à `conversation:<id>` : quelqu'un qui n'est pas
 * dans le salon de la conversation — sur sa liste, sur un autre écran,
 * ailleurs dans l'app — n'apprend par RIEN qu'on vient de le nommer. C'est
 * `mention:created` qui porte cette nouvelle, et le chemin d'envoi l'émet déjà
 * (`broadcastNewMessage`).
 *
 * L'éventail vivait déplié dans le seul `MessageHandler.handleMessageEdit`.
 * Aucune des trois routes REST d'édition n'émettait rien : nommer quelqu'un en
 * éditant depuis un iPhone (`PUT /messages/:messageId`, `routes/messages.ts`)
 * ou depuis le web (`PATCH /messages/:messageId`) ne lui parvenait jamais en
 * direct. Un point d'appel unique, donc, plutôt que quatre blocs qu'un
 * cinquième transport aurait la même occasion de ne pas recopier.
 *
 * La garde d'auto-mention vit ICI : l'auteur sait qu'il vient de se nommer, et
 * c'est une garde qu'un nouvel écrivain oublierait.
 *
 * Best-effort — ne lève jamais. L'édition est déjà commise quand cet éventail
 * part ; une socket fermée ne doit pas la transformer en 500, et l'échec d'un
 * destinataire ne doit pas priver les suivants de leur notification.
 */
export function emitMentionCreated(params: MentionCreatedParams): void {
  const { io, newlyMentionedUserIds, messageId, conversationId, editorUserId, content, timestamp, onError } = params;
  if (!io || newlyMentionedUserIds.length === 0) return;
  // `'unknown'` ⇒ on ne sait NI qui est bloqué, NI qui est autorisé. Rien ne
  // part : c'est le MÊME arbitrage que `message:edited` prend au même instant,
  // depuis la même résolution. Voir `withheld`.
  if (params.withheld.kind === 'unknown') return;
  const blocked = params.withheld.keys;

  for (const mentionedUserId of newlyMentionedUserIds) {
    if (mentionedUserId === editorUserId) continue;
    // Le plancher d'historique ET le lien d'entrée : voir `withheld`. Les clés sont des
    // `userId ?? id`, donc comparables à un `User.id` mentionné.
    if (blocked.has(mentionedUserId)) continue;
    try {
      io.to(ROOMS.user(mentionedUserId)).emit(SERVER_EVENTS.MENTION_CREATED, {
        messageId,
        conversationId,
        senderId: editorUserId,
        mentionedUserId,
        content,
        timestamp: timestamp.toISOString(),
      });
    } catch (error) {
      onError?.(error);
    }
  }
}
