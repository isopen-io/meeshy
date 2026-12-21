import { createHash } from 'crypto';

/**
 * La clé de la porte de déduplication des accusés (#23831) — site UNIQUE.
 *
 * ## Ce que cette porte décide, et pourquoi sa clé est tout
 *
 * `MessageReadStatusService` garde ses deux marquages derrière une fenêtre de
 * 2 s : un second appel qui retombe sur la MÊME clé rend `0` **avant toute
 * écriture**. La clé n'est donc pas un détail de cache — c'est la définition
 * opérationnelle de « c'est le même travail », et tout ce qu'elle omet devient
 * du travail silencieusement avalé.
 *
 * ## Les deux moitiés, et l'asymétrie qu'elles ont portée
 *
 * Le marquage REÇU portait déjà son périmètre (`messageIds`) depuis #18614, et
 * son doc-comment en énonçait la règle générale :
 *
 * > « deux rejeux qui livrent des ensembles différents sous le même message le
 * > plus récent sont deux travaux distincts, et aucun ne doit avaler l'autre. »
 *
 * Le marquage LU ne portait rien. Sa clé nommait le dernier message EN BASE
 * pendant que son écriture visait la frontière RAPPORTÉE
 * (`caughtUpId ?? messageId`) : deux accusés de frontières différentes, sous un
 * même dernier message, se confondaient — et c'est le chemin de lecture
 * NOMINAL du web, qui poste `{ type: 'read', caughtUpToMessageId }` sans aucun
 * `messageIds`. Mesuré : curseur posé sur la frontière la plus ANCIENNE, gel
 * `readAt` perdu, puis `conversation:unread-updated` remesuré qui fait REMONTER
 * la pastille sur l'appareil qui vient de lire.
 *
 * **Les deux clés se composent ici, par `composeKey`, et chacune DOIT passer un
 * périmètre.** C'est la seule forme qui empêche l'asymétrie de se reformer :
 * tant que les deux clés vivaient à 275 lignes l'une de l'autre, corriger l'une
 * ne posait aucune question à l'autre.
 *
 * ## Pourquoi un digest, et pas l'identifiant nu
 *
 * La porte s'exécute AVANT toute lecture de base, donc avant que l'id rapporté
 * soit validé : une valeur forgée de taille arbitraire deviendrait une clé d'un
 * cache de PROCESSUS. Le digest borne la clé quelle que soit l'entrée, et rend
 * les deux moitiés uniformes. Il n'a pas à résister à une collision adverse —
 * deux périmètres qui collisionnent ne font que retrouver le comportement
 * d'avant ce lot, sur une fenêtre de 2 s.
 */

/**
 * Le périmètre d'un appelant qui ne nomme RIEN : toute la fenêtre.
 *
 * C'est le comportement d'origine des deux moitiés, et la sémantique juste d'un
 * appelant qui sait que « tout ce qui précède est arrivé ».
 */
const WHOLE_WINDOW = 'window';

function digest(value: string): string {
  return createHash('sha1').update(value).digest('hex').slice(0, 12);
}

function composeKey(params: {
  readonly participantId: string;
  readonly conversationId: string;
  readonly kind: 'read' | 'received';
  readonly latestMessageId: string;
  readonly perimeter: string;
}): string {
  return `${params.participantId}:${params.conversationId}:${params.kind}:${params.latestMessageId}:${params.perimeter}`;
}

/**
 * Le périmètre d'un accusé de LECTURE : sa frontière de rattrapage.
 *
 * `caughtUpToMessageId` est ce que l'écriture VISE. Deux frontières distinctes
 * sont deux travaux distincts, même sous un dernier message identique — y
 * compris quand l'une d'elles sera refusée plus bas (fail-closed d'une
 * frontière étrangère) : son refus n'a alors sa propre clé, et n'empoisonne
 * pas l'accusé légitime qui le suit.
 */
export function readDedupKey(params: {
  readonly participantId: string;
  readonly conversationId: string;
  readonly latestMessageId: string;
  readonly caughtUpToMessageId?: string;
}): string {
  return composeKey({
    participantId: params.participantId,
    conversationId: params.conversationId,
    kind: 'read',
    latestMessageId: params.latestMessageId,
    perimeter:
      params.caughtUpToMessageId === undefined
        ? WHOLE_WINDOW
        : `upto:${digest(params.caughtUpToMessageId)}`,
  });
}

/**
 * Le périmètre d'un accusé de REMISE : la liste NOMMÉE, s'il y en a une.
 *
 * Un digest, pas la liste : une clé de cache ne porte pas un identifiant par
 * message livré. L'ordre ne compte pas — c'est un ensemble.
 */
export function receivedDedupKey(params: {
  readonly participantId: string;
  readonly conversationId: string;
  readonly latestMessageId: string;
  readonly messageIds?: readonly string[];
}): string {
  return composeKey({
    participantId: params.participantId,
    conversationId: params.conversationId,
    kind: 'received',
    latestMessageId: params.latestMessageId,
    perimeter: params.messageIds
      ? `ids:${digest([...params.messageIds].sort().join(','))}`
      : WHOLE_WINDOW,
  });
}
