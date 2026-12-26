/**
 * Les surfaces qui appliquent le masquage personnel EN MÉMOIRE : elles
 * échappent au balayage de `personal-history-hiding-surface-guard.test.ts`, qui
 * les tient par leurs marqueurs.
 */

/**
 * Le troisième compteur de non-lus applique le masquage EN MÉMOIRE, pas par un
 * `where` Prisma : la poussée temps réel (`conversation:unread-updated`) fait
 * une requête pour tous les participants à la fois et découpe le résultat par
 * lecteur. Un `applyPersonalHistoryHiding` n'y a donc rien à faire, et le
 * balayage de la garde ne peut pas le voir — exactement la forme qui échappe à un
 * dénombrement naïf, d'où sa déclaration séparée (même raison que les aperçus
 * imbriqués plus bas).
 */
export const IN_MEMORY_HIDING_SURFACES: Record<string, readonly string[]> = {
  /**
   * #7199 — `exclusiveFloorMsFor(` a suivi le calcul dans `unreadCountsCore.ts`
   * (déclaré juste en dessous). Ce qui reste ici est ce que ce fichier fait
   * encore lui-même : CHARGER le masquage de chaque lecteur, et le REMETTRE au
   * calcul partagé — `unreadFloorFor(` tombe avec elle. #20873 : `proven…(`, pas
   * `load…(` — seule porte qui DIT qu'une lecture n'a pas conclu (3e axe dessous).
   */
  'MessageReadStatusService.ts': [
    'provenPersonalHistoryHidingByUser(',
    'provenPersonalHistoryHidingByConversation(',
    'unreadFloorFor(',
  ],
  'unreadCountOfParticipant.ts': ['provenPersonalHistoryHiding(', 'applyPersonalHistoryHiding('],

  /**
   * Le calcul partagé lui-même. Ses DEUX coupes personnelles sont exigées
   * séparément parce qu'elles se perdent séparément, exactement comme pour
   * `ConversationBridgeService.ts` : `exclusiveFloorMsFor(` fond la coupure
   * d'historique dans le plancher de lecture, `!hidden.has(` écarte un par un
   * les messages effacés pour soi. `!hidden.has(` et non `hiddenMessageIds` :
   * le nom seul survivrait à la suppression du filtre (il reste porté par le
   * type et par la CONSTRUCTION de l'ensemble) — un marqueur doit tomber avec
   * ce qu'il garde.
   */
  'unreadCountsAcross.ts': ['floor.floorMs', 'floor.hiddenMessageIds === null', 'measureUnreadCounts('],
  'unreadCountsCore.ts': ['exclusiveFloorMsFor(', '!hidden.has(', 'floors[0].hiddenMessageIds === null ?'],

  /**
   * #7377 — la liste des favoris CHARGE le masquage de chaque conversation de
   * la page et le remet au verdict de lecture ; le verdict porte les deux
   * coupes, exigées séparément parce qu'elles se perdent séparément : les
   * messages retirés un par un (`hiddenMessageIds.includes(`) et l'historique
   * effacé (`clearHistoryBefore`, comparé en `gte` comme le `where` partagé).
   */
  'messaging/messageStars/StarredMessagesReader.ts': [
    'loadPersonalHistoryHidingByConversation(',
    'readableByReader(',
  ],
  'messaging/messageStars/starredMessageVerdict.ts': [
    'reader.hiding.hiddenMessageIds.includes(',
    'const cutoff = reader.hiding.clearHistoryBefore;',
  ],

  /**
   * La passe par LECTEURS de `buildBridgeDataForViewers` (REV-5/B2) a la MÊME
   * forme : une fenêtre commune à tous les destinataires, donc un masquage qui
   * ne peut pas entrer dans la clause SQL. Il est appliqué en mémoire, lecteur
   * par lecteur. Ses deux coupes personnelles sont exigées SÉPARÉMENT parce
   * qu'elles se perdent séparément — `exclusiveFloorMsFor` fond la coupure
   * d'historique dans le plancher de lecture, `hiddenMessageIds?.has` écarte les
   * messages effacés un par un. Retirer l'un de ces trois marqueurs, c'est faire
   * fuiter dans le pont ✦ d'un lecteur des messages qu'il a effacés pour lui.
   *
   * `hiddenMessageIds?.has(` et non `hiddenMessageIds` : le nom seul est
   * satisfait par la CONSTRUCTION de l'ensemble, vingt lignes plus haut, et
   * survit donc à la suppression de son USAGE — vérifié, le marqueur large reste
   * vert quand on retire le filtre (cycle 62 bis). Un marqueur doit tomber avec
   * ce qu'il garde.
   */
  'relations/sharedLinks.ts': ['loadPersonalHistoryHidingByConversation(', 'hiddenFromReader('],
  'relations/sharedMedia.ts': ['loadPersonalHistoryHidingByConversation(', 'hiddenByReader(row, hiding)', 'filter((row) => servable(row, hiding))'],
  'ConversationBridgeService.ts': [
    'loadPersonalHistoryHidingByUser(',
    'exclusiveFloorMsFor(',
    'hiddenMessageIds?.has(',
  ],
};

/**
 * Le même besoin, sous `src/routes/` cette fois (#3616) : l'aperçu de
 * transfert de `messages-list-query.ts` relit son message SOURCE par id, hors
 * du `where` de la liste principale, et ces sources peuvent appartenir à
 * PLUSIEURS conversations dans une même page — `applyPersonalHistoryHiding`
 * ne peut merger qu'un seul `where`. Le masquage du lecteur y est donc
 * appliqué EN MÉMOIRE, par conversation source, exactement comme
 * `ConversationBridgeService.ts` ci-dessus. Sans ces marqueurs, le
 * `applications: 0` déclaré pour ce fichier se relirait comme un trou.
 */
export const ROUTE_IN_MEMORY_HIDING_SURFACES: Record<string, readonly string[]> = {
  'conversations/messages-list-query.ts': [
    'loadPersonalHistoryHidingByConversation(',
    'hiddenMessageIds.includes(',
    'clearHistoryBefore',
  ],
  // #9899 — le verdict de lecture vient de `messageReadAccess.ts` (son énoncé
  // unique : plancher et masquage personnel), la route en tient trois choses :
  // l'APPEL, la posture fail-closed, et le FILTRE de ce qu'elle sert. Le nom de
  // l'appel seul survivrait à la suppression de son usage — `readable.has(` est
  // ce qui tombe avec le filtre. La posture figure aux DEUX appels (écriture et
  // lecture) : un marqueur de texte ne dit pas lequel a changé, et ce sont les
  // témoins de comportement de `conversation-shared-translations*.test.ts` (« le
  // masquage personnel de l'appelant ne répond pas ») qui tiennent chacun d'eux.
  'conversations/shared-translations.ts': [
    'readerMayReadMessage(',
    'readerMayReadMessages(',
    "whenHidingUnreadable: 'refuse'",
    'readable.has(',
  ],
};
