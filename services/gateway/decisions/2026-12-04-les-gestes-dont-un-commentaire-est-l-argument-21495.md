## Les gestes dont un contenu est l'ARGUMENT se ferment aussi, et le retrait sans effet n'est pas une exemption

- **Date** : 2026-12-04
- **Issues** : #21492, #21495, #21496, #21497, #21498, #21501 (suites de l'audit adversarial de la PR #20718)
- **Statut** : appliquée

### La décision

Cinq portes se ferment, et une sixième — le retrait d'une réaction **réellement posée** — reste ouverte, intacte, par décision du porteur du 2026-12-03.

| geste | ce qu'il servait à un lecteur séparé | issue |
|---|---|---|
| lister les réponses d'un commentaire | les réponses des TIERS, et l'existence du parent | #21498 |
| répondre SOUS un commentaire | la ligne écrite, le `replyCount` du parent monté, la réponse affichée | #21497 |
| retirer un like de commentaire JAMAIS POSÉ | `likeCount`, `reactionSummary`, et un `comment:unliked` **qui nomme le lecteur** | #21495 |
| retirer une réaction de publication JAMAIS POSÉE | `reactionSummary`, et l'existence de la publication | #21501 |
| l'accusé socket de `comment:reaction-remove` | « rien à retirer » ≠ « introuvable » : un oracle à 1 bit | #21496 |
| `postId` optionnel dans la loi des auteurs du fil | rien aujourd'hui, mais l'absence DÉSARMAIT la garde | #21492 |

### La forme commune, et c'est elle qui compte

> **#20721 a fermé les portes qui NOMMENT un commentaire — réagir, liker, traduire,
> synchroniser son roster. Il a laissé ouvertes celles qui le DÉSIGNENT sans le
> nommer.** L'énumération des appelants d'un verdict trouve les premières ; elle
> ne peut pas trouver les secondes, qui n'appellent pas le verdict. La question
> qui les attrape est **« quels sont tous les gestes dont ce contenu est
> l'ARGUMENT ? »**, pas « quels sites appellent cette garde ? ».

### L'exemption du retrait n'est pas une exemption d'oracle

La décision du porteur dit « retirer SA réaction reste permis » — « le geste ne
sert rien du contenu et défait ce que le lecteur avait posé avant le blocage ».
**Elle ne dit pas « répondre à qui n'a RIEN posé reste permis ».**

Quand il n'y a rien à défaire, les deux chemins de retrait servaient l'agrégat du
contenu et sa confirmation d'existence, et le chemin COMMENTAIRE diffusait en
prime. La garde se pose donc sur la seule branche où il n'y a **rien à
enfermer** — et le coût ne tombe que sur un geste sans effet, jamais sur le
chemin chaud. Les témoins des deux régimes sont côte à côte dans les mêmes
fichiers, parce que c'est leur ÉCART qui porte la règle.

**Le jumeau au niveau POST avait déjà la moitié de la réponse** et l'écrivait :
« Rien retiré ⇒ rien annoncé. Un `unreacted` décrit une TRANSITION. » Le site
avait compris que « rien retiré » n'est pas un ÉVÉNEMENT ; il n'en avait pas tiré
que ce n'est pas non plus une **RÉPONSE**. Le chemin COMMENTAIRE, lui, n'avait
même pas la première moitié : il diffusait inconditionnellement. Deux sites
implémentaient la même règle, un seul l'appliquait.

### La forme du refus est la moitié de la règle

Un parent dont un blocage sépare le répondeur répond `PARENT_NOT_FOUND` —
**mot pour mot ce que lève `PostCommentService` pour un `parentId` inexistant**.
Un refus d'une autre forme distinguerait les deux mondes et serait l'oracle
d'#21496 une porte plus loin. `CommentHomeAdmission` gagne donc ce troisième
refus, et c'est la seule raison pour laquelle il existe.

### `postId` REQUIS, parce que l'absence ne désarme pas

La première rédaction de la loi déclarait `postId?: string` et court-circuitait la
loi des auteurs portés quand il manquait. Aucune fuite vivante — les quatre sites
passent un `CommentThreadAcl` —, mais la polarité est celle que `postVisibility.ts`
interdit (« L'ABSENCE fait LIRE, elle ne désarme pas ») et celle que le lot voisin
de la même PR argumentait en sens inverse pour `ReferenceAccessPost.authorId`.
Requis, c'est le compilateur qui tient la liste des sites. Le cliquet lit la
SOURCE, parce qu'un témoin de valeur ne peut pas appeler la fonction sans le
champ : cela ne compile plus.

### Deux extractions, et la règle qui les impose

`routes/posts/comments.ts` et `routes/posts/interactions.ts` étaient à **999
lignes** — une sous le plafond de 1 000 du cliquet #4426. La règle du dépôt est
d'EXTRAIRE avant d'ajouter, par RESPONSABILITÉ et non par tranche :

- `separationGates.ts` — les trois portes de ce lot, avec leur prose ;
- `comments-replies.ts` — la liste des réponses, une surface entière ;
- `interactions-pin.ts` — l'épinglage, deux routes et un seul service.

Le cliquet des schémas de réponse a relevé le DÉPLACEMENT des deux routes
d'épinglage (son inventaire est clé par chemin de fichier) : son entrée a suivi,
même verbe, même adresse, nouveau domicile.

### Ce que ce lot ne ferme pas

**#21499** — `attachReferenceAccess` paie une lecture de blocage sérielle et
redondante à chaque `getPostById`. **#20723** — `canUserConsumePost` ne lit
toujours pas les auteurs PORTÉS.

### Preuve

`tsc --noEmit` : 0. Cliquet de typecheck des tests : 76, son plafond. Voie de
parité du gateway : **2 330 / 2 334**, les 4 rouges étant les 3 suites HEIF du
conteneur. 180 suites commentaires / fil / réactions / interactions : **2 421
témoins verts**.

Rouges prouvés par mutation, un par porte : la loi des auteurs portés jamais
interrogée (5 témoins), le prédicat de portage toujours vrai (3 témoins de coût),
`postId` rendu optionnel (2 témoins du cliquet), la garde du parent retirée
(2 témoins).
