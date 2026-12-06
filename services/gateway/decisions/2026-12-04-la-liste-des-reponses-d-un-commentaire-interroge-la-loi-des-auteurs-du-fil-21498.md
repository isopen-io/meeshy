## La liste des réponses d'un commentaire interroge la loi des auteurs du fil (#21498)

**Date** : 2026-12-04 · **Issues** : #21498, #21492 · **Famille** : #20721, #20216, #20205, #21496, #21497

### Le constat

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

### La décision

`GET …/replies` interroge `threadContentAuthorsSeparatedFrom`, comme ses deux
voisines, et répond comme un commentaire absent (`404 COMMENT_NOT_FOUND`) — le
refus ne distingue pas « caché » d'« inexistant ».

**La loi ne se pose que sur un viewer NOMMÉ.** Cette route admet un lecteur sans
compte (`currentUserId === undefined`) : il n'a aucun blocage à lire, et la loi
exige un `viewerId: string`. Le garder hors de l'interrogation n'ouvre rien — un
anonyme passe déjà par `canUserConsumeThread`, et la séparation est une relation
entre deux comptes.

### Ce que la phrase du doc-comment devient

Elle cesse d'affirmer une exhaustivité et NOMME les chemins, dans une table
datée. L'affirmation « ce sont LES chemins où la règle s'applique » est la
seconde moitié de toute énumération (leçon 261), et celle-ci n'avait jamais été
vérifiée. La question qui tient la table à jour est écrite avec elle :

> **Quels sont tous les gestes dont ce commentaire est l'ARGUMENT ?**

C'est la question d'#21497, et c'est la seule qui attrape un geste qui le
DÉSIGNE sans le NOMMER — un `parentId`, un point d'ancrage de liste — parce
qu'un tel geste n'apparaît, par construction, dans aucune énumération
d'appelants d'un verdict.

### Le second volet : `postId` redevient REQUIS (#21492)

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


### La réparation de FORME : la porte n'a plus qu'un site

Le troisième appel répare l'instant. Il ne répare pas ce qui a produit le
défaut : **sept gestes nomment un commentaire, et chacun recopiait la même
suite de trois appels** — charger la tranche ACL, interroger le verdict
d'audience, interroger la loi des auteurs du fil. Un site qui en oublie un ne se
voit qu'en le comparant à ses voisins.

> **Une loi qu'on applique en l'APPELANT par son nom à chaque site est une loi
> qu'un site finira par ne pas appeler.** C'est le § « Toute nouvelle surface qui
> sert un participant l'appelle » du `CLAUDE.md` de la passerelle, rencontré sur
> une garde d'ACCÈS au lieu d'un sérialiseur — et l'arbitrage à deux moitiés de
> #21126 : installer le binaire répare l'instant, faire rougir son absence
> répare la forme, et aucune ne subsume l'autre.

`services/posts/commentThreadGate.ts` — `admitCommentThread(prisma, commentId,
viewerId, mode)` — est ce site. Les sept gestes y passent : trois en `read`
(réponses, traduction, synchronisation des réactions), deux en `interact`
(liker, `comment:reaction-add`), deux en `interact-undo`.

**Le troisième régime est la décision du porteur, rendue LISIBLE.** Retirer SA
réaction reste permis (#20721) : ce régime n'interroge pas la loi. C'était
jusqu'ici un appel MANQUANT qu'il fallait remarquer, indiscernable d'un oubli —
exactement la forme du défaut qu'on corrige. C'est désormais un mot au site
d'appel.

Cliquet : `src/__tests__/comment-thread-gate-single-site-guard.test.ts`,
**inventaire VIDE**. Hors du module, aucun fichier de production de la
passerelle ne charge la tranche ACL d'un commentaire ni n'interroge la loi. Il
prouve d'abord sa PORTÉE (une garde négative dont le balayage rend `[]` reste
verte pour la mauvaise raison), dépouille les commentaires — ce fichier cite les
deux identifiants interdits, donc il se dénoncerait lui-même — et compte les
régimes aux sept sites.

**Effet de bord mesuré, et il a forcé la main** : `routes/posts/comments.ts`
était à 999 lignes pour un plafond de 1 000 (`gateway-file-size-budget.test.ts`).
Le commentaire du correctif l'a porté à 1 011, et le gate a rougi — « ajouter à
un fichier déjà hors budget est interdit : on extrait d'abord ». Le fichier
passe à **990** : l'extraction était la réparation juste, et c'est le budget de
taille qui l'a fait trouver.

### Alternatives écartées

| alternative | pourquoi non |
|---|---|
| Filtrer les réponses APRÈS lecture plutôt que fermer la porte | La page reviendrait courte avec un `hasMore` faux — l'arbitrage que `separatedCommentAuthors.ts` écrit déjà pour `getComments` — et la confirmation d'existence du parent partirait quand même. |
| Répondre `403` | Distinguer « interdit » d'« inexistant » fait de la route un oracle, ce que tout ce fichier de routes refuse. |
| Poser la règle dans `canUserConsumeThread` | Elle fermerait aussi le RETRAIT d'une réaction, que le porteur garde PERMIS (#20721) : on enfermerait une réaction qu'on ne peut plus défaire. |
| Rendre `viewerId` optionnel dans la loi pour couvrir l'anonyme | Une garde dont un paramètre absent change le verdict est exactement le défaut d'#21492, qu'on corrige dans le même lot. |

### Ce que le lot a trouvé chez le HARNAIS, et qui n'était pas dans l'issue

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

### Ce qui reste ouvert

**#21497** — répondre sous le commentaire d'un auteur qui vous a bloqué : c'est
un chemin d'AJOUT, et sa porte (`admitCommentHome`) ne lit pas l'auteur du
commentaire PARENT. Même forme, autre unité.

### Le régime du RETRAIT, repris de l'autre bout (#21495, #21496)

La décision du porteur garde permis le retrait d'une réaction sur le fil d'un
auteur qui vous a bloqué : « le geste ne sert rien du commentaire et défait ce
que le lecteur avait posé avant le blocage ».

**Cette phrase n'est vraie que lorsqu'il y a quelque chose à défaire.** Mesuré
par l'audit adversarial de la même PR :

| chemin | ce qu'un retrait qui ne retire RIEN rendait |
|---|---|
| `DELETE …/comments/:commentId/like` | `200`, le `likeCount` exact et la carte emoji → compte d'un commentaire tu au lecteur ; un `comment:unliked` diffusé dans la room du post, qui NOMME le lecteur, pour une réaction jamais posée ; un `postComment.update` (`syncCommentLikeCounters`) |
| `comment:reaction-remove` | deux accusés DISTINCTS — `{success:true}` (rien à retirer) contre `{success:false, error:'Comment not found'}` (introuvable) : **un bit d'existence par requête**, soit la surveillance d'un identifiant détenu d'avant le blocage |

Le régime `interact-undo` porte donc la nuance que la décision suppose :
**séparé, on ne passe que si le lecteur a RÉELLEMENT une réaction à défaire.**
La décision est préservée mot pour mot ; ce qui disparaît est le geste qui ne
défait rien, et il disparaît sous la forme d'un commentaire ABSENT — la seule
qui ne remplace pas une fuite par un oracle.

Deux propriétés de coût, écrites parce qu'elles décident de la forme :

- **la lecture ne se paie que là où elle décide** : pas de blocage ⇒ pas de
  question. Le cas nominal — l'immense majorité — ne paie rien, et les deux
  autres régimes jamais ;
- **fail-CLOSED** : une lecture qui ne conclut pas répond « rien à défaire »,
  donc refuse. Un retrait refusé se rejoue ; une confirmation d'existence
  servie ne se reprend pas.

Second volet, dans la route : `comment:unliked` ne part plus que si quelque
chose a été retiré. **Un `unliked` décrit une TRANSITION** — et la forme juste
était déjà écrite, appliquée et MOTIVÉE chez les deux jumelles du niveau POST
(`routes/posts/interactions.ts` : « Rien retiré ⇒ rien annoncé »). Deux sites
implémentaient la même règle, un seul l'appliquait : c'est la question « cette
entité a-t-elle une JUMELLE ? » posée dans le sens inverse de l'habituel —
ici la jumelle avait raison et c'est le site principal qui divergeait.

### Trois harnais que ce volet a corrigés, et pourquoi c'étaient des harnais

Le changement de régime a fait rougir trois suites dont les NOMS disaient
« retirer SON like reste permis ». Leurs doubles ne déclaraient pas la réaction
de l'acteur : le scénario qu'elles exerçaient était donc « retirer un like
JAMAIS POSÉ », et elles auraient attesté le contraire de leur nom. Un
quatrième harnais, celui de la diffusion, n'avait **aucun** `prisma.user` — la
loi y levait, et son fail-closed répondait « séparé » ; son `UNLIKE_RESULT`
omettait de plus `removedEmoji`, décrivant un retrait qui ne retire rien.

> **Un double qui rend une charge utile INVENTÉE propage la fiction** (§ du
> `CLAUDE.md` de la passerelle). Quand un changement de règle fait rougir un
> témoin, la première question n'est pas « faut-il adapter le témoin ? » mais
> **« le scénario que son double exerce est-il celui que son nom annonce ? »**.
> Ici il ne l'était pas, et c'est le rouge qui l'a dit.

