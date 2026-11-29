# 2026-11-29 — L'accusé de remise du drain diffusait UN agrégat pour une écriture qu'il fait PAR MESSAGE (#20978)

**Date** : 2026-11-29 · **Branche** : `claude/drain-accuse-remise-par-message-20978` · **Issue** : #20978

Trouvé par l'audit de la famille lecture / accusés du 2026-11-29 (constat 3), et
instruit par les deux commentaires de l'issue — dont le second CORRIGE le
premier, et c'est lui qui donne la forme du lot.

## Le défaut

`_emitDeliveryForDrainedMessages` grave l'état par message depuis #18614 /
#20084 :

```ts
await this.readStatusService.markMessagesAsReceived(own.id, conversationId, latestMessageId, {
  messageIds: convDelivered.get(conversationId) ?? [],   // ← EXACT
});
```

…et en diffusait un AGRÉGAT : `getLatestMessageSummary(conversationId)`, le
résumé du dernier message non supprimé du FIL, dans un `read-status:updated`
unique. Les clients appliquent le résumé PAR message — le web résout
`findCachedThreadMessage(…, summary.messageId)` et ne patche que cette ligne.

Bob envoie 5 messages pendant qu'Alice est hors ligne. Alice revient, le drain
remet les 5 et gèle `deliveredAt` sur les 5. Bob ne reçoit qu'un résumé, nommant
le message #5 : **#1 à #4 gardent une coche « envoyé »** jusqu'à un
`GET …/messages` complet. L'état en base est juste ; c'est l'accusé qui ne le
dit pas. C'est le scénario le plus COURANT du produit.

## Pourquoi aucun témoin ne tombait

`drain-delivery-receipt-scope.test.ts` est le fichier dédié, et ses cinq témoins
assertent tous le `messageIds` remis à `markMessagesAsReceived` — le périmètre
de l'**ÉCRITURE**. Rien n'y regardait `summary`.

> **Un témoin de périmètre d'écriture n'atteste rien de la DIFFUSION de ce
> périmètre.** Et le fichier le savait à moitié : son doc-comment reconnaissait
> doubler le service et n'exercer jamais l'effet. Il a fallu dix-huit mois pour
> qu'on demande *quel* effet.

C'est la forme JUMELLE de la leçon que `broadcastReadStatus` porte déjà sur son
propre lot : #16961 avait corrigé la diffusion en s'appuyant sur « l'écriture est
déjà par message », prémisse alors FAUSSE, corrigée par #20084. Ici les deux
moitiés sont inversées dans le temps — l'écriture a été corrigée, la diffusion
ne l'a pas suivie.

## La décision écrite qui disait l'inverse, et dont la prémisse avait expiré

Le doc-comment de `ReadStatusBroadcastArgs.messageIds` portait une table, et sa
ligne `received` disait « rien » :

> `received` garde le repli agrégé parce que son écriture n'est pas par
> message : `markMessagesAsReceived(participant, conversation)` avance un curseur
> sur tout le fil, et servir les seuls ids rapportés décrirait MOINS que ce que
> l'appel a figé. C'est une décision, pas un reste.

Lu tel quel, l'agrégat du drain était **voulu**. Mais la décision CITE ELLE-MÊME
la signature qui la borne — `markMessagesAsReceived(participant, conversation)`,
**sans** `latestMessageId`, **sans** `options` : c'est le cas FENÊTRE, celui des
quatre appelants en ligne. Le drain, lui, passe un périmètre, et
`MessageReadStatusService` traite ce cas à part (`:787` et suivantes) :
`freezeMessageStatus({ messageIds })` grave l'ensemble EXACT, `_advanceCursor`
ne suit qu'en index rapide d'un préfixe PROUVÉ.

La ligne se scinde donc, et l'argument d'origine plaide POUR le changement dans
le second cas — ce que l'appel a figé est précisément cette liste, donc c'est
l'agrégat qui décrit moins :

| `type` | périmètre de l'écriture | le champ |
|---|---|---|
| `received` **sans** `messageIds` (4 appelants en ligne) | tout le préfixe, en une passe | rien — décision intacte, et gardée par un témoin |
| `received` **avec** `messageIds` (le drain, depuis #20084) | l'ensemble EXACT gravé | le lot |

> **Une décision écrite est datée, même quand elle n'est pas dated.** Celle-ci
> est juste, motivée, et sa prémisse a été invalidée par un lot qui parlait
> d'autre chose (le périmètre d'une ÉCRITURE), sans que personne ne revienne
> relire ce qui en DÉPENDAIT. La question à poser à tout lot qui change le
> PÉRIMÈTRE d'une écriture : **quelles décisions sur sa DIFFUSION citaient ce
> périmètre comme raison ?**

Et le drain était le CINQUIÈME émetteur de `read-status:updated` hors de l'unité
partagée — non par configuration, mais parce qu'il n'appelait pas
`broadcastReadStatus` du tout.

> **Un repli LEGACY nommé dans un doc-comment ne dit pas QUI est encore
> dessus.** Le champ documente « en son absence, repli LEGACY » comme un choix
> d'appelant, et l'appelant qui en avait le plus besoin ne l'appelait pas. La
> question à poser à tout champ facultatif qui dégrade : *lesquels de mes
> appelants sont sur le repli, et est-ce un choix ?*

## La réparation

1. **Le chemin consomme l'unité partagée.** Il lui déclare `messageIds` — le lot
   exact gravé — et n'implémente donc plus rien de ce qu'elle tient : les trois
   issues de la résolution par message (carte non vide ⇒ un résumé par message ;
   carte incomplète ⇒ les rendus seulement ; carte vide ou lecture qui LÈVE ⇒
   repli agrégé, **fail-OPEN parce qu'il s'agit d'une livraison**), la lecture de
   la préférence, et la dérivation des deux identités.
2. **Le doublon de préférence est RETIRÉ, pas empilé.** Le drain lisait
   `getPreferencesForUsers([{ id: readerKey, isAnonymous }])` et en tirait
   `mayBroadcastReceipt` ; l'unité lit `shouldShowReadReceipts(id, isAnonymous)`.
   Les deux descendent au même `getPreferences` — mesuré. Un second verrou sur la
   même valeur ne protège rien et donne deux endroits où la règle peut dériver.
3. **`ReadStatusBroadcastArgs.participants`** — l'audience que l'appelant a DÉJÀ
   lue. Le drain lit celle de TOUTES les conversations du lot en UNE requête,
   parce que son travail est par LOT ; la faire relire par conversation
   échangerait 1 requête contre K sur le chemin que chaque retour au premier plan
   emprunte. « Avant de conclure qu'une garde coûterait une requête, regarder ce
   que le site lit déjà » vaut dans ce sens-là aussi.

### Une affirmation de l'issue, mesurée FAUSSE

Le premier commentaire annonçait que l'adoption de l'unité « resserrerait
l'audience au passage, la liste du drain étant construite sans la loi ».
**Mesuré** : la lecture du drain porte
`where: { conversationId: { in: … }, ...PARTICIPATION_VIVANTE }` — exactement la
loi de l'unité. L'audience ne change pas, et c'est l'issue la plus sûre pour un
lot d'accusés : rien à instruire sur qui reçoit.

### Et le cliquet de taille a IMPOSÉ la forme du lot

`MeeshySocketIOManager.ts` est hors budget (3 722 lignes) et la règle 3 du
cliquet (`gateway-file-size-budget.test.ts`) interdit qu'il grossisse — « on
extrait d'abord, on ajoute ensuite » (directive 2026-09-02). L'accusé est donc
parti dans `socketio/drainDeliveryReceipt.ts` (une responsabilité, un fichier),
en laissant une couture de 25 lignes sous le nom que le drain appelle et que les
témoins doublent. **Le fichier rend 162 lignes en livrant une feature**
(3 722 → 3 560, entrée du cliquet rabaissée).

> Le cliquet n'a pas « coûté » un refactor : il a converti une addition en
> extraction, et c'est le seul moment où quelqu'un relit ce fichier.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `drain-delivery-receipt-scope.test.ts` | **8 verts** (5 d'avant + 3 neufs) ; les 2 neufs de diffusion prouvés ROUGES avant |
| `broadcastReadStatus.perMessage.test.ts` | **13 verts** (12 + 1 neuf), le neuf prouvé ROUGE sous mutation |
| `MeeshySocketIOManager.test.ts` | **410 verts** |
| les deux cliquets de taille | **verts**, dette de production en BAISSE |

Mutations prouvées :

| mutation | ce qui tombe |
|---|---|
| retirer `messageIds: frozen` de l'appel à l'unité | « diffuse UN résumé PAR message remis » |
| remplacer `args.participants ??` par `undefined ??` | « sert l'audience que l'appelant FOURNIT » |

