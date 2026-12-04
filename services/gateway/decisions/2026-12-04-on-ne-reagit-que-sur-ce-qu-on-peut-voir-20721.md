## On ne réagit que sur ce qu'on peut voir — la porte d'une réaction lit les DEUX auteurs du fil

- **Date** : 2026-12-04
- **Issue** : #20721 (suite de #20717, décision du porteur du 2026-12-03 sur #20718)
- **Statut** : appliquée

### La décision

Réagir à un commentaire — par `POST /posts/:postId/comments/:commentId/like` ou par
l'événement socket `comment:reaction-add` — se refuse à qui un blocage sépare de
**l'un des deux auteurs du contenu touché** : celui du **commentaire** (#20216,
déjà fermé) et celui du **post qui le porte** (#20721, ce lot). Dans les deux
sens du blocage, et **fermé sur l'échec de lecture**.

**Retirer SA réaction reste permis**, dans toutes les configurations de blocage.

### Pourquoi

« On ne réagit que sur ce qu'on peut voir » (porteur, 2026-12-03). La règle du
dépôt est *voir ⊇ interagir* (décision du 2026-07-08) ; elle ne s'inverse pas.
#20717 a fermé la LECTURE d'une publication chez `canUserConsumePost`. Le verdict
d'INTERACTION, lui, ne lit aucun blocage (`canUserInteractWithPost` →
`canUserViewPost`), donc réagir au commentaire d'un tiers sur la publication d'un
auteur qui vous avait bloqué restait ouvert : exactement l'asymétrie inverse de
la règle — **lecture fermée, réaction ouverte**.

### Où la règle vit, et pourquoi pas ailleurs

Dans la **loi des auteurs du fil** :
`threadContentAuthorsSeparatedFrom(prisma, thread, viewerId)`
(`services/gateway/src/services/posts/separatedCommentAuthors.ts`), qui remplace
`commentAuthorSeparatedFrom` à ses quatre sites d'appel.

**Ce n'est pas un choix de style : c'est une contrainte trouvée en énumérant les
appelants.** `canUserInteractWithThread` en a QUATRE, et DEUX sont les chemins de
RETRAIT d'une réaction (`comment:reaction-remove` à
`CommentReactionHandler.ts:600`, `DELETE …/like` à `comments.ts:791`). Poser la
séparation dans le verdict d'interaction fermerait donc aussi le retrait, c'est-à-dire
**enfermerait une réaction qu'on ne peut plus défaire**. Les deux emplacements
rendent le même verdict sur le cas nominal et divergent exactement sur le retrait.

### Coût

Au plus **deux lectures indexées en parallèle** (`@@index([blockedUserIds])`,
`isBlockedWithAny` → `Promise.all`), **une seule** quand l'auteur du post commente
son propre post — le cas le plus fréquent d'un fil —, **aucune** quand le lecteur
est l'auteur des deux.

Sur les chemins de LECTURE (`translate`, `comment:reaction-request-sync`),
`canUserConsumeThread` lit déjà l'auteur du post : **la redondance est assumée**.
Une garde qui s'appuie sur la lecture d'une voisine se rouvre en silence le jour
où la voisine change — c'est précisément la forme du défaut de #20717, où chaque
moitié d'une délégation renvoyait à l'autre.

### Le témoin retourné

`postConsumptionSeparation.test.ts` portait « laisse le verdict d'INTERACTION hors
de ce lot », et gelait l'asymétrie que le porteur vient d'abroger. Il est retourné :
ce qu'il garde désormais est un **fait d'implémentation** (le verdict ne lit rien
par lui-même, ses portes d'AJOUT le font), pas une décision produit.

> Un témoin qui GÈLE une frontière affirme DEUX choses : que le code la respecte
> (vérifiable) et qu'elle DOIT exister (une décision). Quand la seconde tombe, le
> témoin ne devient pas faux — il devient MENTEUR, parce qu'il continue d'attester
> une décision abrogée.

### Second volet — le contenu que le fil PORTE, pas seulement celui qu'il nomme

L'audit adversarial du lot a mesuré que les deux auteurs ci-dessus sont ceux que
le fil **nomme**, et que cela ne suffit pas sur une **republication simple** :

```
Alice publie. Bob republie. Alice bloque Carol.
  canUserConsumeThread(fil du repost, Carol)                       → false
  canUserInteractWithThread ∧ threadContentAuthorsSeparatedFrom    → ADMETTENT
```

Le fil d'une republication est le sien (#9584) et son audience de LECTURE exige
AUSSI la racine (`isRepostRootOpen` → `canUserConsumePost`, qui lit le blocage
depuis #20717) ; l'auteur de la RACINE n'entrait dans aucune des deux lectures du
chemin d'AJOUT. **C'est l'asymétrie que le porteur vient d'abroger, survivante un
cran plus loin dans le lot qui la fermait.**

> Un correctif qui ferme une porte sur le contenu qu'un objet NOMME laisse ouvert
> le contenu qu'il PORTE. La question n'est pas « quels auteurs ce fil cite-t-il ? »
> mais « de qui est le contenu qu'on touche ? » — et un repost, une citation, une
> copie d'éphémère répondent autrement que `authorId`.

La loi appelée est **`isBlockedWithContentAuthors`** (#14242, #14247), celle que
les portes de republication, de citation et de partage emploient déjà : l'auteur
du post, ceux de sa source et de sa racine, et l'auteur d'ORIGINE d'un contenu
copié (`snapshotAuthorId`, seul champ qui le nomme encore quand la source
éphémère a été nettoyée). Jamais une quatrième réécriture de la règle.

**Elle n'est interrogée que si le fil porte effectivement le contenu d'un autre**
(`carriesAnotherAuthorsContent`, trois champs de la tranche ACL — `snapshotAuthorId`
ajouté à `CommentThreadAcl` pour cela). Une publication ordinaire — l'immense
majorité — garde donc le coût exact d'avant, et le lecteur qui relit son propre
contenu ne paie toujours **rien** : les deux témoins de COÛT du premier volet
tombent si ce prédicat est désarmé, et c'est mesuré.

Ce volet ne ferme ces auteurs que pour les portes du FIL. `canUserConsumePost` ne
les lit toujours pas — c'est **#20723**, qui reste ouverte.

### Preuve

| témoin | ce qu'il garde |
|---|---|
| `services/gateway/src/services/posts/__tests__/threadAuthorsSeparation-20721.test.ts` | la loi : les deux auteurs, les deux sens, fermée sur l'échec, une lecture quand les deux auteurs n'en font qu'un, aucune quand c'est le lecteur |
| `services/gateway/src/__tests__/unit/routes/posts/comment-actions-separated-20216.test.ts` | les portes REST : liker refusé sur les quatre configurations + la panne ; **retirer son like permis sur les quatre** |
| `services/gateway/src/socketio/handlers/__tests__/comment-reaction-auteur-du-post-20721.test.ts` | les portes socket : `reaction-add` refusé, `reaction-remove` permis |
| `services/gateway/src/services/posts/__tests__/threadAuthorsSeparation-repost-20721.test.ts` | le second volet : racine vivante, racine nettoyée (`snapshotAuthorId` seul), chaîne à deux niveaux, les deux sens, fermée sur l'échec et sur la publication introuvable, contrôle positif |

Rouge prouvé par mutation (`[thread.authorId, thread.post?.authorId]` → une seule
entrée) : 2 témoins de la loi, 2 des portes REST, 2 des portes socket tombent, et
**aucun témoin de retrait** ne bouge.

Second volet, deux mutations de plus : la loi des auteurs portés jamais
interrogée fait tomber 5 témoins ; le prédicat de portage rendu TOUJOURS vrai fait
tomber les 3 témoins de COÛT du premier volet — ce qui prouve que le chemin
ordinaire est bien resté gratuit.

### Ce que ce lot ne ferme PAS

`PostService.getPostById`, `recordView`, `recordMediaDownloads`,
`recordEngagementBatch` et `deletePost` ne passent par aucun de ces verdicts —
**suivi #20720**, qui reste ouvert.
