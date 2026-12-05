## Le retrait d'une réaction JAMAIS POSÉE sur une publication se ferme — et cinq portes voisines ont été fermées en parallèle sur `dev`

- **Date** : 2026-12-04
- **Issue** : #21501 · suivi de convergence : #21636
- **Contexte** : #20717 et #20720 ont fermé la LECTURE d'une publication à un lecteur séparé. `DELETE /api/v1/posts/:postId/like` est la porte qu'ils avaient laissée ouverte, **exprès** : la décision du porteur du 2026-12-03 garde permis le retrait d'une réaction réellement posée.

### La décision

La garde ne porte que sur `removedEmoji === null` — la branche où il n'y a **rien** à défaire.

`unlikePost` ne rend `null` que pour une publication **absente**. Quand il n'y a rien à retirer, il rend la publication entière (`postInclude`), et la route en servait `reactionSummary` à un lecteur qui ne peut plus la lire. Le retrait RÉEL n'est pas touché : la décision du porteur reste intacte, et deux témoins la **gèlent** pour que le prochain lot ne la referme pas « par cohérence ».

La loi appelée est celle des auteurs **PORTÉS** (`isBlockedWithContentAuthors`), pour que la republication du contenu d'un auteur séparé réponde comme son original.

### Pourquoi la garde vit à son propre site

`dev` a livré, dans le même cycle, un gate **unifié** pour les commentaires : `admitCommentThread` (`services/posts/commentThreadGate.ts`), modes `read` / `interact` / `interact-undo`, sept sites. Son `interact-undo` exprime la MÊME règle qu'ici pour un commentaire, et mieux : par une **précondition** (`hasOwnReaction`) plutôt qu'une vérification après coup sur `removedEmoji`.

Il ne peut pas couvrir ce chemin-ci. Il prend un `commentId` et résout son fil ; `DELETE /posts/:postId/like` n'a ni `commentId`, ni fil, ni `CommentThreadAcl`. Lui donner deux formes d'entrée serait un **lot de convergence**, pas une garde — d'où `services/posts/idlePostRemovalGate.ts` et le suivi #21636.

### Ce que le site savait déjà à moitié

La diffusion de ce chemin était **déjà** gardée sur `removedEmoji`, et le commentaire sur place le disait : « Rien retiré ⇒ rien annoncé. Un `unreacted` décrit une TRANSITION. »

> Le site avait compris que « rien retiré » n'est pas un **ÉVÉNEMENT**. Il n'en avait pas tiré que ce n'est pas non plus une **RÉPONSE**.

### La leçon du cycle n'est pas dans le code

**Cinq des six portes de ce lot ont été fermées en parallèle sur `dev` pendant qu'il les fermait** — #21492, #21495, #21496, #21497, #21498 — et deux fois par un instrument **strictement plus fort** :

| porte | ce lot | `dev` |
|---|---|---|
| #21492 (`postId` requis) | 4 témoins qui lisent la SOURCE | un cliquet de **TYPE** dans le module (`ThreadParameterRatchet`) |
| #21495 · #21496 · #21498 | TROIS gardes, trois sites (`separationGates.ts`) | **UN** site, trois modes (`admitCommentThread`) |
| #21497 (auteur du parent) | refus délégué au service | refusé **ICI**, fail-closed, avec un témoin de ROUTE |

La résolution (#18654) a gardé `dev` partout : `separationGates.ts` et `comments-replies.ts` **supprimés**, le témoin de source de #21492 **retiré** comme jumelle divergente, et un témoin **retourné** vers la décision inverse de `dev` — un parent ABSENT se refuse ici, ce qui est un oracle d'existence de moins que ce que ce lot avait écrit.

> Une loi qu'on applique en l'APPELANT par son nom à chaque site est une loi qu'un site finira par ne pas appeler. `dev` l'a tiré avant nous, et c'est pourquoi sa forme gagne.

### Preuve

- `services/gateway/src/__tests__/unit/routes/posts/unlike-sans-reaction-separe-21501.test.ts` — 6 témoins : les deux sens du blocage, la panne (**fail-closed**), les deux retraits RÉELS qui restent permis, et l'idempotence sans blocage.
- Le refus est `404 POST_NOT_FOUND` — indiscernable d'une publication absente, donc aucun oracle.
- `interactions-pin.ts` : extraction qui reste due au cliquet de taille — `interactions.ts` est à 960 lignes avec elle, ~1 042 sans.

### Ce qui reste ouvert

- **#21636** — faire converger la règle du retrait à vide entre publication et commentaire, si une forme d'entrée commune se dessine.
- **#20723** — `canUserConsumePost` ne lit pas encore les auteurs PORTÉS.
- **#21499** — la lecture de blocage est faite deux fois en série sur les chemins de fil.
