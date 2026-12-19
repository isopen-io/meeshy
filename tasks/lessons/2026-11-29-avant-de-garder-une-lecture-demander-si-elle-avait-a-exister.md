## Avant de GARDER une lecture, demander si elle avait à EXISTER (#20991)

Une issue bien écrite nommait un défaut réel — une lecture non gardée en amont
d'un enfilage durable, qui faisait perdre la diffusion ET l'entrée de file d'une
réaction déjà commise — et prescrivait sa réparation : « la forme de #20305,
appliquée aux quatre sites : hisser les lectures hors du `try`, en best-effort ».

La prescription était la bonne catégorie de remède et le mauvais remède.

Sur deux des quatre sites, la lecture fautive était :

```ts
const message = await this.prisma.message.findUnique({
  where: { id: validated.messageId },
  select: { conversationId: true }
});
if (message) { /* diffusion + ENFILAGE DURABLE */ }
```

Et vingt lignes plus haut, la fonction de résolution du participant faisait
**exactement la même requête**, pour borner sa recherche — puis **jetait** la
valeur :

```ts
const msg = await this.prisma.message.findUnique({
  where: { id: messageId }, select: { conversationId: true }
});
if (!msg) return undefined;
// … et ne rend que `participant.id`
```

La réparation n'était donc pas un enrobage best-effort : c'était de **rendre ce
qui avait déjà été lu**. La panne se déplace alors AVANT l'écriture, là où elle
refuse l'opération entière au lieu de la perdre après l'ACK — et le chemin socket
le plus chaud perd une requête par réaction.

**Pourquoi la prescription séduit.** Elle est juste sur le site qu'elle décrit,
elle cite un précédent qui a fonctionné, et elle propose une forme qu'on sait
écrire. Rien n'invite à la contester. Hisser la lecture aurait rendu les témoins
verts, fermé l'issue, et laissé une requête qui n'avait aucune raison d'exister —
désormais **protégée**, donc plus difficile à voir, parce qu'entourée de code qui
a l'air d'être là pour une raison.

> La question à poser à toute lecture qu'on s'apprête à garder, enrober ou
> hisser n'est pas **« comment la rendre sûre ? »** mais d'abord **« qui, en
> amont, a déjà lu cela ? »** — et elle se répond en cherchant la REQUÊTE, pas la
> fonction : `grep` sur le `select`, sur le nom du champ, sur la table. Une
> requête dupliquée ne se voit jamais dans l'appel, parce que les deux appels
> portent des noms différents (`_resolveParticipantId`, « le post-ACK ») et que
> rien dans l'un ne mentionne l'autre.

### Le corollaire : une charge DÉGRADÉE n'est pas toujours mieux que rien

Le même lot posait la seconde question de l'issue — « que vaut l'enfilage sans
l'agrégation ? » — en laissant ouvert « une charge dégradée, ou rien ». La
tentation est forte de livrer quelque chose : ne rien perdre a l'air d'être
toujours mieux.

Ce que la mesure a rendu : le client **POSE** l'agrégat reçu, il ne l'additionne
jamais (web `withCount` : « le compte se POSE, il ne s'additionne jamais » ;
Kotlin `MessageDeltaApplier`, qui applique le résumé en bloc). Un total fabriqué
s'inscrirait donc **durablement** chez le destinataire HORS LIGNE — précisément
celui que rien ne viendra contredire avant un rechargement complet.

> **Écrire faux est pire que ne pas livrer, et pire d'une façon qui a l'air d'une
> donnée juste.** Avant de fabriquer un repli, lire ce que le destinataire FAIT
> de ce qu'il reçoit : s'il le pose, un repli est un mensonge persistant ; s'il
> l'accumule ou le réconcilie, un repli est une réparation. La réponse n'est pas
> dans le producteur.

Et quand on choisit de perdre, le choix s'écrit en TÉMOIN, pas en commentaire :
un témoin qui assert « rien n'atteint le pair hors ligne » dit la TAILLE du choix
et tombera le jour où quelqu'un fabriquera une charge. Un commentaire, non.

### Le troisième terme existe, et il se refuse séparément

Entre « perdre » et « mentir » il y avait une troisième sortie — une entrée de
file qui demande une **resynchronisation** au lieu de porter un agrégat. Elle est
juste, et elle n'appartenait pas à ce lot : c'est un type d'événement de plus à
honorer par deux clients sous la règle de rétrocompatibilité. L'écrire aurait
transformé un lot de suppression de lecture redondante en lot de protocole à
trois clients. Elle est devenue #21050, et les témoins qui mesurent la perte sont
écrits pour tomber ce jour-là — c'est leur office.

### Le témoin qui exerçait la bonne mutation et asserait la mauvaise conséquence

Le témoin existant faisait rejeter l'agrégation et n'épinglait que l'ACK. Son
commentaire **déclarait la perte acceptable** : « aucun pair n'en entend parler
jusqu'à la prochaine `reaction:sync` ». Faux du pair HORS LIGNE, qui ne
resynchronise rien — l'entrée de file était son seul canal.

> Un témoin peut provoquer exactement le défaut qu'on cherche et le certifier
> acceptable dans son propre commentaire. Il est alors pire qu'absent : il
> occupe la place où quelqu'un aurait cherché le défaut, et il y répond.

### Et une limite d'outil se déclare avec sa TAILLE, pas seulement son existence

Le cliquet du dépôt déclarait honnêtement ne pas voir cette moitié de la famille.
Ce qu'il ne disait pas, c'est combien : mesuré, **44** sites d'enfilage, **17**
dans un `try`, **12** dont ce `try` porte une lecture avant l'enfilage — dont il
voit **zéro**. Une limite sans taille se lit comme une réserve de forme ; avec sa
taille, elle se lit comme un angle mort.

Et le même chiffre montre pourquoi la limite n'est pas réparable par un
inventaire : ces 12 ne sont pas 12 défauts. Le discriminant est de savoir si la
lecture précède l'ÉCRITURE DURABLE (la perdre refuse l'opération, et c'est juste)
ou si elle la SUIT (c'est le défaut). Un balayage textuel ne distingue pas les
deux. **Donner la taille d'une limite, c'est aussi devoir dire pourquoi elle
n'est pas une liste de corrections** — sans quoi le chiffre devient une dette
imaginaire que le prochain lot croira devoir solder.
