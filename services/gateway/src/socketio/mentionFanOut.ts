/**
 * **L'ÉVENTAIL de `mention:created` d'une édition : les deux lois, puis
 * l'émission — en UN point d'appel (#20897).**
 *
 * `message:edited` ne fan qu'à `conversation:<id>` : quelqu'un qui n'est pas
 * dans le salon de la conversation — sur sa liste, sur un autre écran, ailleurs
 * dans l'app — n'apprend par RIEN qu'on vient de le nommer. C'est
 * `mention:created` qui porte cette nouvelle, dans le salon PERSONNEL de chaque
 * entrant.
 *
 * ─── Pourquoi une unité de plus, au-dessus d'`emitMentionCreated` ───────────
 *
 * Parce que la garde et l'émission étaient DEUX gestes, et que le site d'appel
 * devait les coudre lui-même :
 *
 * ```ts
 * emitMentionCreated({ withheld: await namedReadersWithheld({ … }), … })
 * ```
 *
 * L'audit adversarial de #20897 a mesuré ce que cette couture coûte : en
 * rendant UN des quatre sites à la loi du plancher seul, **368 suites et 5 035
 * témoins restaient verts.** Le compilateur ne peut pas la tenir — un verdict
 * fabriqué depuis le plancher satisfait `NamedReaderVerdict` aussi bien que le
 * composé — donc **le type dit la FORME, jamais la PROVENANCE.**
 *
 * Ici, la provenance n'est plus une question : l'appelant ne fournit plus de
 * verdict, il fournit ce qu'il faut pour le CALCULER. Il n'y a plus de couture
 * à oublier.
 *
 * ─── Et pourquoi `MessageHandler` en particulier ────────────────────────────
 *
 * Le budget de taille (`gateway-file-size-budget`, règle 3) a REFUSÉ les douze
 * lignes que cette couture ajoutait à `MessageHandler.ts`, déjà hors budget
 * (2 269 lignes). La règle du dépôt est explicite — « ajouter à un fichier déjà
 * hors budget est interdit : on extrait d'abord, on ajoute ensuite » — et elle
 * a eu raison deux fois : le lot avait identifié le risque, puis se l'était
 * accordé en estimant l'ajout à « +1 ligne ». Le gate a mesuré +12.
 *
 * > **Un budget refusé n'est pas un obstacle à contourner : c'est la question
 * > « où ce code doit-il vivre ? » posée par un outil.** La réponse ici était
 * > celle que le doc-comment d'`emitMentionCreated` donnait déjà pour son
 * > propre existence — « un point d'appel unique, plutôt que quatre blocs qu'un
 * > cinquième transport aurait la même occasion de ne pas recopier » —, d'un
 * > cran plus haut.
 */
import { emitMentionCreated, type MentionEmitIO } from './emitMentionCreated';
import {
  namedReadersWithheld,
  type NamedReaderAdmissionPrisma,
} from '../services/messaging/namedReaderAdmission';
import type { MessageReadership } from './editedAudience';

export interface MentionFanOutParams {
  readonly prisma: NamedReaderAdmissionPrisma;
  readonly io: MentionEmitIO | null | undefined;
  /** Les seuls destinataires : ceux que l'édition vient d'ajouter, en `User.id`. */
  readonly newlyMentionedUserIds: readonly string[];
  readonly messageId: string;
  readonly conversationId: string;
  /** L'AUTEUR de l'édition, en `User.id`. Sert aussi de garde d'auto-mention. */
  readonly editorUserId: string;
  readonly content: string;
  readonly timestamp: Date;
  /**
   * Le PLANCHER D'HISTORIQUE, déjà résolu par l'appelant — qui le PARTAGE avec
   * `message:edited`. Le résoudre ici serait deux lectures pour une question,
   * et deux occasions de n'en garder qu'une.
   */
  readonly readership: MessageReadership;
  readonly now?: Date;
  /**
   * La panne NOMMÉE chez l'appelant, qui a le contexte pour la journaliser.
   * `'admission'` ⇒ la loi n'a pas conclu, donc RIEN ne part (fail-closed) ;
   * `'emission'` ⇒ une socket a lâché, les destinataires suivants sont servis.
   */
  readonly onError?: (error: unknown, phase: 'admission' | 'emission') => void;
}

/**
 * Best-effort — ne lève jamais. L'édition est déjà commise quand cet éventail
 * part ; une socket fermée ne doit pas la transformer en 500.
 */
export async function fanOutMentionCreated(params: MentionFanOutParams): Promise<void> {
  const { prisma, io, newlyMentionedUserIds, readership, onError } = params;
  if (!io || newlyMentionedUserIds.length === 0) return;

  const withheld = await namedReadersWithheld({
    prisma,
    conversationId: params.conversationId,
    userIds: newlyMentionedUserIds,
    readership,
    ...(params.now === undefined ? {} : { now: params.now }),
    onError: (error) => onError?.(error, 'admission'),
  });

  emitMentionCreated({
    withheld,
    io,
    newlyMentionedUserIds,
    messageId: params.messageId,
    conversationId: params.conversationId,
    editorUserId: params.editorUserId,
    content: params.content,
    timestamp: params.timestamp,
    onError: (error) => onError?.(error, 'emission'),
  });
}
