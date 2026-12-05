## Défaire ce qu'on n'a jamais posé n'est pas défaire — le volet POST, et la règle n'a plus qu'un site (#21501)

**Date** : 2026-12-05 · **Issue** : #21501 · **Famille** : #21495, #21496, #20717, #20720, #20721

### Le constat

`DELETE /posts/:postId/like` se garde par `canUserInteractWithPost`, **qui ne lit aucun blocage** — et c'est VOULU : la décision du porteur du 2026-12-03 garde permis le retrait d'une réaction réellement posée.

Mais `unlikePost` ne rend `null` que pour une publication **ABSENTE**. Sans aucune réaction de l'acteur, il rend la publication entière, et la route servait sa carte :

```
200 OK
{ liked: false, reactionSummary: { '❤️': 12, '🔥': 3 } }
postReaction.deleteMany → JAMAIS APPELÉ
```

Alice publie en `PUBLIC` et bloque Carol. Depuis #20717 et #20720, Carol ne peut plus lire la publication, ni rejoindre sa salle, ni y compter une vue. Par cette seule porte, elle obtenait **la confirmation de son existence et son compte exact par emoji**.

> Le site avait DÉJÀ compris que « rien retiré » n'est pas un ÉVÉNEMENT — sa diffusion est gardée sur `removedEmoji`, avec la raison écrite (« un `unreacted` décrit une TRANSITION »). Il n'en avait pas tiré que « rien retiré » n'est pas non plus une **RÉPONSE**. La garde portait sur ce qui PART vers les autres, jamais sur ce qui REVIENT à l'appelant.

### La décision

Séparé **et** rien à défaire ⇒ la route répond comme une publication absente. La décision du porteur est préservée mot pour mot : un retrait d'une réaction réellement posée passe, puisque dans ce cas il y a quelque chose à retirer.

La loi interrogée est celle des auteurs du contenu **PORTÉ** (`isBlockedWithContentAuthors`, #14242) : l'auteur, ceux de la source et de la racine d'une republication, et l'auteur d'ORIGINE d'un contenu copié. Jamais une quatrième réécriture.

### La règle a UN site, et c'est le point du lot

#21501 est arrivée **trois heures** après #21495 : le même défaut, un niveau plus haut. Les deux niveaux ont des LOIS différentes (les auteurs du fil / les auteurs du contenu porté) et des TABLES différentes (`CommentReaction` / `PostReaction`) ; ce qu'ils partagent est la règle — son ORDRE et sa POLARITÉ.

`services/posts/reactionUndoGate.ts` la porte :

```ts
export async function undoRefusedBySeparation(questions: UndoSeparationQuestions): Promise<boolean> {
  if (!(await questions.separated())) return false;
  return !(await questions.hasOwnReaction());
}
```

Chaque niveau fournit sa loi et sa lecture ; aucun ne réécrit la règle. `commentThreadGate` (#21495) y passe désormais aussi.

**L'ordre n'est pas une optimisation, c'est la règle** : la séparation se lit d'abord, donc le cas nominal ne paie RIEN et un retrait idempotent ordinaire reste idempotent — un témoin l'assert (`postReaction.findFirst` jamais appelé sans blocage). **Fermé sur l'échec** : une lecture qui ne conclut pas répond « rien à défaire », donc refuse — un retrait refusé se rejoue, une confirmation d'existence servie ne se reprend pas.

### Ce que le budget de taille a décidé

`routes/posts/interactions.ts` était à **999** lignes pour un plafond de 1 000, et `overBudget` compare en `>=` : le fichier ne pouvait pas recevoir même une ligne d'import. La forme du correctif n'était donc pas libre.

Le prédicat vit dans `postVisibility.ts` (793 lignes, de la place, et le domicile naturel des lois d'accès à une publication), exposé sur l'import que `interactions.ts` possédait DÉJÀ ; la condition se replie dans le `if (!target)` existant. **Net : zéro ligne.** Le call site ne porte donc aucun commentaire — la raison est chez le prédicat, que l'import nomme.

> Un budget de taille ressemble à une règle d'hygiène. Deux fois en deux cycles, il a rendu un verdict d'ARCHITECTURE : ici, il a interdit de poser la garde dans le routeur et l'a envoyée chez la loi, où elle est réutilisable. C'est son office.

### Le rejeu, vérifié plutôt que supposé

Le critère de fin demandait de regarder `onDuplicate`. Vérifié : il relit par `getPostById`, dont le filtre (`buildViewerVisibilityFilter`) lit le blocage depuis #20720 — il rendrait `null`. Mais la porte vit **AVANT** `withMutationLog`, si bien qu'un appel séparé n'atteint jamais ce chemin : le refus ne laisse aucune trace et il est lui-même idempotent. Deux témoins le gravent (`mutationLogService.store.size === 0`, `getPostById` jamais appelé).

### Cinq harnais complétés — et la leçon qui se répète

Le changement a fait rougir cinq doubles Prisma, tous pour la même raison : **une loi fail-CLOSED transforme chaque délégué absent en REFUS.** Trois ne portaient aucun délégué `user`, un n'en avait que `findMany`, un n'avait pas `post.findMany` pour les sources d'une republication.

`separation-double.ts` documentait déjà ce piège pour `user` — « le lot #20717 l'a payé sur 33 suites, chacune manquant une méthode DIFFÉRENTE », d'où « les trois méthodes ensemble, ou rien ». Le lot étend donc ce **site unique** avec `ownReactionDelegate()` / `noOwnReactionDelegate()`, plutôt que de patcher suite par suite.

> Et le piège est pire d'un cran que son voisin : **la séparation se lit d'abord**, donc un double dont le délégué `user` est complet n'atteint jamais la lecture de réaction, et son omission reste invisible jusqu'au jour où un témoin pose un blocage. Une garde qui se lit en deux temps rend le second invisible aux doubles — il faut le fournir AVANT d'en avoir besoin.

### Alternatives écartées

| alternative | pourquoi non |
|---|---|
| Garder `canUserInteractWithPost` séparation-conscient | Fermerait le retrait d'une réaction POSÉE, ce que le porteur garde permis : on enfermerait une réaction qu'on ne peut plus défaire. |
| Refuser APRÈS `unlikePost`, sur `removedEmoji === null` | L'écriture (`syncCounters`) et l'entrée de journal auraient déjà eu lieu, et le critère de fin exige qu'un appel refusé n'inscrive aucune mutation. |
| Servir un agrégat vide au lieu de refuser | Deux formes de réponse pour le même geste, donc un oracle d'un autre genre. Le refus doit être indiscernable d'une publication absente — un témoin compare les deux octet pour octet. |
| Extraire le handler de retrait dans son module pour faire de la place | Le vrai geste serait de découper `interactions.ts`, ce qui est un lot à soi et collisionnerait avec les sessions qui y écrivent. Le prédicat chez la loi coûte zéro ligne et laisse ce découpage à qui le fera exprès. |
