## La remise automatique déclare le message LIVRÉ, et le rattrapage du join reste hors de l'unité par décision (2026-11-29, #21006)

**2026-11-29 · #21006**

### Décision

Les deux émetteurs de `read-status:updated` restés hors de l'unité partagée après
#20978 ont été instruits sur les cinq questions de l'issue. Les verdicts
divergent, et c'est le résultat :

| émetteur | verdict | raison |
|---|---|---|
| `MessageHandler.autoDeliverToOnlineRecipients` | **CONSOMME l'unité** | sa conversion coûte zéro requête (l'audience est déjà lue sous la loi) et corrige un défaut que l'issue déclarait absent |
| `ConversationHandler._resyncReadStatusToSocket` | **DIVERGENCE ÉCRITE** | l'unité est un ÉVENTAIL ; ce site est un ENVOI à une socket. Convertir rejouerait un rattrapage strictement personnel à toute la conversation, à chaque join de chaque membre |

Le compte des émetteurs n'est plus écrit dans aucun doc-comment : il est tenu par
`socketio/__tests__/read-status-emitter-convergence.test.ts`.

### Le défaut corrigé, et pourquoi il n'était pas dans l'issue

`getLatestMessageSummary(conversationId)` ne reçoit pas l'id du message livré : il
lit le DERNIER message non supprimé du fil. Deux messages envoyés dans la même
fenêtre, et l'accusé du premier nommait le second — les clients appliquant le
résumé PAR message, la coche du message livré n'avançait jamais.

L'issue exonérait ce site sur « son agrégat EST le message qui vient d'arriver ».

> **Une exonération est une affirmation, et c'est celle que personne ne
> revérifie** — elle dispense justement de regarder. Celle-ci était
> vraisemblable, vraie du cas nominal (un seul message en vol), et vérifiable en
> une ouverture : le producteur du résumé ne reçoit pas l'id du message.

### Déclarer MOINS que ce que l'écriture a figé — la troisième case de la table

La table de `ReadStatusBroadcastArgs.messageIds` accorde à `received` sans
périmètre d'écriture le repli agrégé, au motif qu'« servir les seuls ids
rapportés décrirait MOINS que ce que l'appel a figé ». L'écriture de ce site est
bien la forme FENÊTRE — donc, à la lettre, « rien ».

> **Le motif suppose que l'agrégat décrit AU MOINS ce que l'appel a figé.**
> Quand l'agrégat nomme un message que l'appel n'a pas livré, il ne décrit pas
> *moins*, il décrit **autre chose** : le choix n'est plus entre deux degrés de
> précision mais entre deux SUJETS.

Le discriminant est donc le couple *(forme de l'écriture, sujet de l'accusé)*, et
non la forme de l'écriture seule. Un appelant dont l'accusé porte sur UN message
nommé déclare ce message, sciemment plus étroit que son écriture — les plus
anciens du préfixe ayant déjà reçu leur coche par leur propre éventail.

### Ce qui reste, et qui n'est pas un second verdict

La lecture GROUPÉE de préférence est gardée : elle répond à « qui peut être
NOMMÉ ? » (choisir l'acteur parmi N destinataires, sans quoi un opt-out tairait
un accusé qu'un autre destinataire aurait autorisé), là où l'unité répond à
« l'accusé de CET acteur peut-il partir ? ». Deux questions, deux lectures, **un
seul verrou** — et la seconde est servie par le cache déjà chaud de la première
(#21008). C'est la différence avec #20978, qui avait retiré un doublon rendant le
même verdict sur le même sujet.

### L'extraction, imposée par le cliquet

`MessageHandler.ts` est hors budget et la règle 3 interdit qu'il grossisse. La
décision écrite du lot y ajoutait 37 lignes : elle en sort
`socketio/autoDeliveryReceipt.ts` (257 lignes), qui porte la remise automatique
et les deux helpers d'identité qui ne servaient qu'à elle (mesuré : quatre sites,
tous dans cette fonction). **Le handler rend 132 lignes en livrant une feature**
(2 269 → 2 137), et le témoin dédié prend désormais les cinq collaborateurs que
l'unité déclare au lieu d'un `MessageHandlerDependencies` entier — ce qui le
rendait inécrivable est exactement ce qui l'avait laissé sans témoin.

### Ce que cette décision ne tranche pas

- **`getLatestMessageSummary` compte son dénominateur sous `isActive` NU**, pas
  sous `PARTICIPATION_VIVANTE` : un membre actif-et-banni gonfle `totalMembers`,
  donc « remis à tous » devient inatteignable. C'est une MESURE au sens de la
  table du `CLAUDE.md`, ni une fuite ni le sujet d'ici — famille #20103.
- **TROIS harnais doublaient partiellement les deux services que l'unité lit**,
  et chacun le faisait autrement : `MessageHandler.test.ts` sans
  `getConversationReadStatuses` (l'unité retombait sur l'agrégat — le double
  DÉSACTIVAIT le correctif en restant vert), `unit/handlers/MessageHandler.autoDeliver.test.ts`
  sans `shouldShowReadReceipts` (neuf témoins du chemin anonyme en `TypeError`,
  trouvés par la CI et non par le balayage local), et le harnais socketio, qui
  n'est pas touché par ce lot — **#21025**. Les deux premiers sont PROLONGÉS
  ici, leurs deux lectures de préférence partageant la même surcharge pour
  qu'aucun témoin ne puisse se tromper sur le verrou qui a parlé.
