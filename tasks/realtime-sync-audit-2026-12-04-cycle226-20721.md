# Cycle 226 — « on ne réagit que sur ce qu'on peut voir » (#20721)

**Date** : 2026-12-04 · **Branche** : `claude/exciting-planck-r9och7` · **Issue** : #20721

## Ce que le cycle précédent avait laissé

#20717 (cycle 225) a fermé le verdict de LECTURE d'une publication :
`canUserConsumePost` lit désormais le blocage, et le domicile que `viewerAudience.ts`
désignait depuis #7184 applique enfin la règle qu'il déclarait.

Son journal portait un témoin nommé « laisse le verdict d'INTERACTION hors de ce
lot », qui GELAIT l'asymétrie **lecture fermée / réaction ouverte** sur un argument
de coût. Le porteur l'a tranché le 2026-12-03, sur #20718 :

> La règle « voir ⊇ interagir » du 2026-07-08 reste celle du dépôt, elle ne
> s'inverse pas. […] Le témoin de ce lot qui gèle l'asymétrie inverse (lire fermé,
> réagir ouvert) est à retourner, et la porte « réagir à un commentaire » à fermer
> avec les autres.

Et sur #20721 : « On ne réagit que sur ce qu'on peut voir. »

## Le défaut, mesuré

`canUserInteractWithPost` → `canUserViewPost` : **aucune lecture de blocage**. La
porte « réagir à un commentaire » gardait donc l'auteur du COMMENTAIRE (#20216)
et l'ACL du post, jamais l'auteur du POST. Un lecteur séparé de l'auteur d'une
publication pouvait réagir au commentaire d'un tiers dessus, par les deux
transports :

| porte | verdict d'ACL | auteur du post gardé avant ce lot ? |
|---|---|---|
| `POST …/comments/:id/like` | `canUserInteractWithThread` | **non** |
| `comment:reaction-add` | `canUserInteractWithThread` | **non** |
| `POST …/comments/:id/translate` | `canUserConsumeThread` | oui, depuis #20717 |
| `comment:reaction-request-sync` | `canUserConsumeThread` | oui, depuis #20717 |

## Où la règle a été posée, et la contrainte qui l'y a mise

Pas dans le verdict d'interaction. **L'énumération de ses appelants l'interdit** :
`canUserInteractWithThread` en a quatre, et deux sont les chemins de RETRAIT d'une
réaction (`CommentReactionHandler.ts:600`, `comments.ts:791`). Le porteur garde le
retrait permis ; l'y poser **enfermerait une réaction qu'on ne peut plus défaire**.

Elle vit donc dans la loi des auteurs du fil : `commentAuthorSeparatedFrom` devient
`threadContentAuthorsSeparatedFrom` et lit `[thread.authorId, thread.post?.authorId]`.
`isBlockedWithAny` dédoublonne, se filtre de l'acteur et ferme sur l'échec : deux
lectures indexées en parallèle au pire, une quand l'auteur commente son propre post,
aucune quand le lecteur est l'auteur des deux.

## Preuve

- `tsc` passerelle : **0**.
- Les 59 suites qui touchent commentaires / réactions / séparation / visibilité :
  **896 témoins verts** (dont 7 nouveaux sur la loi, 6 sur les portes REST, 10 sur
  les portes socket).
- **Rouge prouvé par mutation** (`[thread.authorId, thread.post?.authorId]` réduit à
  une seule entrée) : 2 témoins de la loi, 2 des portes REST, 2 des portes socket
  tombent — et **aucun** témoin de retrait ne bouge, ce qui est exactement la
  frontière que la décision du porteur dessine.

## Second volet — ce que l'audit adversarial a trouvé au-delà du correctif

Le lot ci-dessus ferme la porte sur les deux auteurs que le fil **nomme**. L'audit
a posé une question de plus — *et si le post est une republication ?* — et mesuré :

```
Alice publie. Bob republie. Alice bloque Carol.
  canUserConsumeThread(fil du repost, Carol)                    → false
  canUserInteractWithThread ∧ la loi des auteurs du fil         → ADMETTENT
```

Le fil d'une republication est le sien (#9584), son audience de LECTURE exige
AUSSI la racine (`isRepostRootOpen` → `canUserConsumePost`, qui lit le blocage
depuis #20717), et l'auteur de la RACINE n'entrait dans aucune de mes deux
lectures. **L'asymétrie que ce lot ferme survivait un cran plus loin, dans le lot
qui la fermait.**

La loi appelée est `isBlockedWithContentAuthors` (#14242, #14247) — celle que les
portes de republication, de citation et de partage emploient déjà —, et elle n'est
interrogée que si le fil porte effectivement le contenu d'un autre
(`carriesAnotherAuthorsContent` : `repostOfId`, `originalRepostOfId`,
`snapshotAuthorId`, ce dernier ajouté à `CommentThreadAcl` pour cela). La
publication ordinaire garde son coût exact, et les deux témoins de COÛT du
premier volet tombent si ce prédicat est désarmé.

Mon énumération des APPELANTS du verdict était juste et m'a donné le bon
emplacement ; ce que je n'avais pas énuméré, ce sont les AUTEURS DU CONTENU.
Détail : `tasks/lessons/2026-12-04-un-correctif-ferme-ce-que-l-objet-nomme-et-laisse-ce-qu-il-porte.md`.

## Deux casualties de la fusion de `dev`, trouvées en rejouant les suites

La fusion `b21569a36` (3 230 commits de `dev`) avait laissé deux défauts que seule
l'exécution révélait, `tsc` étant muet sur les deux :

1. `postVisibility.repostRedirect.test.ts` **utilisait** `noBlockUserDelegate` dont
   l'**import avait disparu** dans la résolution d'un conflit : 20 témoins en
   `ReferenceError`. `tsc` ne la voit pas (la suite n'est pas dans son programme).
2. `PostReactionHandler.test.ts` était repassé de 1 482 à **1 483** lignes — ma
   propre résolution de conflit avait ajouté un commentaire de deux lignes là où le
   cliquet de taille gèle le fichier à sa valeur héritée.

> **Une fusion sans conflit restant n'est pas une fusion vérifiée, et `tsc` n'est
> pas le détecteur.** Les deux défauts étaient dans des fichiers que la fusion a
> TOUCHÉS, pas dans ceux que le lot écrivait ; le second n'est même pas une erreur
> de code, mais un cliquet que le travail de fusion a franchi. Ce qui les attrape
> est de rejouer les suites **et** les cliquets sur l'arbre fusionné — ce que la
> directive #18654 demande, et dont voici la mesure.

## Ce qui reste ouvert

- **#20720** — les cinq accès unitaires (`getPostById`, `recordView`,
  `recordMediaDownloads`, `recordEngagementBatch`, `deletePost`) ne passent par
  aucun de ces verdicts. `recordView` fait en outre **apparaître le lecteur séparé
  dans la liste des vues de l'auteur**.
- **#20722**, **#20723**, **#20724** — suivis ouverts au cycle 225.
- **#7416** — module d'éviction audité, perdu avec son conteneur ; son commentaire
  d'issue tient la spécification à refaire.
