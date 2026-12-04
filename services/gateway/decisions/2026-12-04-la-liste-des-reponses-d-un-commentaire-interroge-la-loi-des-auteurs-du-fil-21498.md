# La liste des réponses d'un commentaire interroge la loi des auteurs du fil (#21498)

**Date** : 2026-12-04 · **Issues** : #21498, #21492 · **Famille** : #20721, #20216, #20205, #21496, #21497

## Le constat

Le commit de #20721 écrit que la loi des auteurs du fil vit là « que **seuls les
chemins d'AJOUT et de LECTURE interrogent** ». Il y a TROIS chemins de lecture
d'un commentaire ; deux l'interrogeaient.

| chemin | interrogeait la loi ? |
|---|---|
| `POST /posts/:postId/comments/:commentId/translate` | oui |
| `comment:reaction-request-sync` | oui |
| `GET /posts/:postId/comments/:commentId/replies` | **non** |

Mesure : Bob commente sous la publication PUBLIQUE d'Alice, **Bob bloque
Carol**. `getComments` tait le commentaire de Bob à Carol (#20205). Carol
appelait `GET …/comments/<bob>/replies` et recevait **200**, les réponses des
TIERS au commentaire caché — `withoutSeparatedAuthors` n'écarte que les lignes
**de Bob lui-même** — et la confirmation que le parent existe. C'est l'oracle
d'existence d'#21496 **avec du contenu**.

## La décision

`GET …/replies` interroge `threadContentAuthorsSeparatedFrom`, comme ses deux
voisines, et répond comme un commentaire absent (`404 COMMENT_NOT_FOUND`) — le
refus ne distingue pas « caché » d'« inexistant ».

**La loi ne se pose que sur un viewer NOMMÉ.** Cette route admet un lecteur sans
compte (`currentUserId === undefined`) : il n'a aucun blocage à lire, et la loi
exige un `viewerId: string`. Le garder hors de l'interrogation n'ouvre rien — un
anonyme passe déjà par `canUserConsumeThread`, et la séparation est une relation
entre deux comptes.

## Ce que la phrase du doc-comment devient

Elle cesse d'affirmer une exhaustivité et NOMME les chemins, dans une table
datée. L'affirmation « ce sont LES chemins où la règle s'applique » est la
seconde moitié de toute énumération (leçon 261), et celle-ci n'avait jamais été
vérifiée. La question qui tient la table à jour est écrite avec elle :

> **Quels sont tous les gestes dont ce commentaire est l'ARGUMENT ?**

C'est la question d'#21497, et c'est la seule qui attrape un geste qui le
DÉSIGNE sans le NOMMER — un `parentId`, un point d'ancrage de liste — parce
qu'un tel geste n'apparaît, par construction, dans aucune énumération
d'appelants d'un verdict.

## Le second volet : `postId` redevient REQUIS (#21492)

`threadContentAuthorsSeparatedFrom` ne lisait la loi des auteurs PORTÉS que si
elle avait un `postId`, et ce champ était OPTIONNEL : **son absence DÉSARMAIT la
garde.** C'est la polarité que `postVisibility.ts` § `PostConsumptionOptions`
interdit nommément (« L'ABSENCE fait LIRE, elle ne désarme pas »), et celle que
le commit voisin de la même PR avait tranchée **en sens inverse** sur
`ReferenceAccessPost.authorId` — « c'est le compilateur qui tient la liste des
sites, pas un commentaire ».

Aucune fuite vivante : les quatre sites de production passent un
`CommentThreadAcl`, dont `postId` est requis — et `tsc --noEmit` le PROUVE, sans
qu'aucun site de production ait eu à changer. Le défaut était une porte laissée
ouverte pour le cinquième appelant.

Le témoin est un **cliquet de TYPE**, posé dans le module lui-même et non dans
`__tests__` (que `tsconfig.json` exclut : une assertion posée là n'est jamais
lue, donc jamais rouge). Il dit la polarité dans les DEUX sens, et aucun ne
subsume l'autre : un thread sans `postId` doit être REFUSÉ, un `CommentThreadAcl`
doit être ACCEPTÉ. Vérifié rouge sous la mutation qu'il nomme
(`readonly postId?: string` ⇒ `TS2344: Type 'false' does not satisfy the
constraint 'true'`).

## Alternatives écartées

| alternative | pourquoi non |
|---|---|
| Filtrer les réponses APRÈS lecture plutôt que fermer la porte | La page reviendrait courte avec un `hasMore` faux — l'arbitrage que `separatedCommentAuthors.ts` écrit déjà pour `getComments` — et la confirmation d'existence du parent partirait quand même. |
| Répondre `403` | Distinguer « interdit » d'« inexistant » fait de la route un oracle, ce que tout ce fichier de routes refuse. |
| Poser la règle dans `canUserConsumeThread` | Elle fermerait aussi le RETRAIT d'une réaction, que le porteur garde PERMIS (#20721) : on enfermerait une réaction qu'on ne peut plus défaire. |
| Rendre `viewerId` optionnel dans la loi pour couvrir l'anonyme | Une garde dont un paramètre absent change le verdict est exactement le défaut d'#21492, qu'on corrige dans le même lot. |

## Ce que le lot a trouvé chez le HARNAIS, et qui n'était pas dans l'issue

Le contrôle positif d'un fil de REPUBLICATION
(`comments-audience.test.ts` § « les réponses d'un commentaire rangé sous une
republication se ferment avec sa racine ») est passé au ROUGE au premier essai —
**pour une incomplétude du DOUBLE, pas pour une règle.** Le nouveau chemin
atteint `isBlockedWithContentAuthors`, qui lit `post.findMany` pour les SOURCES
d'une republication ; le double ne le déclarait pas, l'appel levait, et le
fail-CLOSED de cette loi répondait « séparé ».

> **Un double partiel perd en silence tout ce que le module GAGNE** (§ du
> `CLAUDE.md` de la passerelle, troisième exemplaire). Ici la perte s'est vue
> bruyamment, ce qui est la bonne issue : la mauvaise serait un contrôle positif
> vert sur un refus.

## Ce qui reste ouvert

**#21497** — répondre sous le commentaire d'un auteur qui vous a bloqué : c'est
un chemin d'AJOUT, et sa porte (`admitCommentHome`) ne lit pas l'auteur du
commentaire PARENT. Même forme, autre unité.
