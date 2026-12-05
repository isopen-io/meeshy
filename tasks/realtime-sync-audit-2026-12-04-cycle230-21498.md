# Cycle 230 — le troisième chemin de lecture d'un commentaire, et deux rouges de `dev` (#21498, #21492, #21532, #21549)

**Date** : 2026-12-04 · **Branche** : `claude/exciting-planck-jy35jc` · **PR** : #21538

## Comment ce cycle a commencé, et pourquoi pas par un balayage

Le relevé d'ouverture n'a pas cherché un défaut : il a cherché **si `dev` était
verte**, parce que le critère de fusion de cette routine en dépend. Elle ne
l'était pas, à deux endroits, tous deux hérités du même lot fusionné une heure
plus tôt (#21525, qui ferme #21509) :

| rouge | job | cause |
|---|---|---|
| `interface_catalogs` 232,91 Ko > 232 | `Qualité TS (bun)` | onze clés `kernelDestroy.*` dans les sept catalogues que CHAQUE lecteur télécharge |
| `EMAIL_LINK_PATHS` attendu à sept chemins | suite `apps/web` | `/kernel/destroy` est entré dans l'ensemble, le cliquet d'inventaire n'a pas suivi |

> **Un lot qui répare une voie de parité la répare, et dépasse un budget dans le
> même mouvement.** Ce n'est pas un reproche : c'est la forme habituelle d'un
> plafond serré, et c'est pour cela que le budget existe. Ce qui compte est que
> le rouge soit ATTRIBUÉ par une mesure, pas par une intuition — ici
> « l'ENTRÉE de la construction est identique à celle de `dev` », une mesure plus
> forte qu'un second run et qui coûte une commande.

Les deux correctifs ont leur propre issue (#21532, #21549) et leur propre
commit. Le premier suit le précédent du dépôt (`i18n-account-deletion-guide.ts`,
#9921) : les libellés d'une page atteinte UNE fois, depuis un courriel, vivent
dans un fragment importé par elle seule. Le plafond ne bouge pas — le monter
était explicitement refusé par l'issue, et par la règle du `CLAUDE.md` racine
sur son jumeau de taille.

## Le lot du cycle : #21498

Trouvé dans la famille que l'audit adversarial de la PR #20718 a ouverte le même
jour. Son intérêt pour ce journal n'est pas le défaut — il est bien décrit dans
l'issue — mais ce que le correctif a appris.

### Le défaut

Le commit de #20721 écrit que la loi des auteurs du fil vit là « que **seuls les
chemins d'AJOUT et de LECTURE interrogent** ». Trois chemins LISENT un
commentaire ; deux interrogeaient la loi. `GET …/comments/:commentId/replies`
servait **200**, les réponses des TIERS à un commentaire que `getComments` tait
(#20205), et la confirmation que le parent existe — l'oracle d'#21496 **avec du
contenu**.

### Ce que le lot ajoute à la doctrine

- **Une phrase d'exhaustivité dans un commit est une affirmation, et elle était
  fausse le jour où elle a été écrite.** Le remède n'est pas de la corriger mais
  de la remplacer par une table DATÉE des chemins, accompagnée de la question
  qui la tient à jour : *quels sont tous les gestes dont ce commentaire est
  l'ARGUMENT ?* — la seule qui attrape un geste qui le DÉSIGNE sans le NOMMER
  (un `parentId`, un point d'ancrage de liste), lequel n'apparaît par
  construction dans aucune énumération d'appelants d'un verdict.
- **Le témoin porte sur un blocage de l'auteur du COMMENTAIRE, jamais de celui
  du POST.** Sur le second, `canUserConsumeThread` refuse déjà depuis #20717 :
  un témoin posé là ne pourrait pas tomber — c'est la règle du témoin de RANG
  (leçon 261) appliquée à une garde d'accès. D'où un double Prisma qui répond
  PAR SUJET sur la clause `where.OR`.
- **La loi ne se pose que sur un viewer NOMMÉ.** Cette route admet un lecteur
  sans compte ; la séparation est une relation entre deux comptes, et la loi
  exige un `viewerId: string`. L'exclure n'ouvre rien.

### Le volet #21492, et pourquoi il va avec

`threadContentAuthorsSeparatedFrom` n'interrogeait la loi des auteurs PORTÉS que
si elle avait un `postId` — OPTIONNEL, donc **son absence DÉSARMAIT la garde**.
Deux commits de la MÊME PR avaient tranché cette question dans les deux sens, et
celui qui a raison est celui qui rend le champ REQUIS.

Le témoin est un **cliquet de TYPE dans le module lui-même**, pas dans
`__tests__` — que `tsconfig.json` exclut, si bien qu'une assertion posée là
n'est jamais lue, donc jamais rouge. Il dit la polarité dans les DEUX sens, et
aucun ne subsume l'autre : un thread sans `postId` doit être REFUSÉ, un
`CommentThreadAcl` doit être ACCEPTÉ. Sans le second, un resserrement qui casse
les quatre sites de production passerait pour un succès.

`tsc --noEmit` est vert **sans qu'aucun site de production ait changé** : c'est
la mesure que l'issue demandait, et elle confirme que le défaut était une porte
laissée ouverte pour le cinquième appelant, pas un trou actuel.


## La réparation de FORME, trouvée par un gate de TAILLE

Le troisième appel répare l'instant. Ce qui a produit le défaut est que **sept
gestes nomment un commentaire et recopiaient chacun la même suite de trois
appels** — tranche ACL, verdict d'audience, loi des auteurs du fil. Un site qui
en oublie un ne se voit qu'en le comparant à ses voisins.

`services/posts/commentThreadGate.ts` (`admitCommentThread`) est désormais le
site unique, avec trois régimes — `read`, `interact`, `interact-undo` — et un
cliquet d'inventaire VIDE qui interdit le retour du motif privé. Le troisième
régime n'est pas une commodité : c'est la décision du porteur du 2026-12-03
(défaire SA réaction reste permis), qui était jusqu'ici un appel MANQUANT
indiscernable d'un oubli, c'est-à-dire la forme exacte du défaut qu'on corrige.

**Et c'est un gate de TAILLE qui a forcé l'extraction.** `routes/posts/comments.ts`
était à 999 lignes pour un plafond de 1 000 ; le commentaire du correctif l'a
porté à 1 011, `gateway-file-size-budget.test.ts` a rougi, et la règle du dépôt
dit « ajouter à un fichier déjà hors budget est interdit : on extrait d'abord ».
Le fichier finit à **990**.

> Un budget de taille ressemble à une règle d'hygiène. Ici il a rendu un verdict
> d'ARCHITECTURE : la forme à laquelle il ne laissait pas de place est
> précisément celle qui avait permis au défaut d'exister. La bonne lecture d'un
> gate qui rougit sur un correctif juste n'est pas « comment tenir dans le
> budget ? » mais **« qu'est-ce que ce budget refuse, et avait-il raison ? »**.

## Ce que le lot a trouvé chez le HARNAIS, et qui n'était dans aucune issue

Le contrôle positif d'un fil de REPUBLICATION
(`comments-audience.test.ts` § « les réponses d'un commentaire rangé sous une
republication se ferment avec sa racine ») est passé au ROUGE au premier essai.
**Pour une incomplétude du DOUBLE, pas pour une règle** : le nouveau chemin
atteint `isBlockedWithContentAuthors`, qui lit `post.findMany` pour les SOURCES
d'une republication ; le double ne le déclarait pas, l'appel levait, et le
fail-CLOSED de cette loi répondait « séparé ».

> **Un double partiel perd en silence tout ce que le module GAGNE** — quatrième
> exemplaire au `CLAUDE.md` de la passerelle. Ici la perte s'est vue
> BRUYAMMENT, ce qui est la bonne issue : la mauvaise aurait été un contrôle
> positif vert sur un refus, c'est-à-dire un témoin qui atteste la fermeture
> d'une porte qu'il croit ouverte.


## Les deux lots que la question du lot a rendus

#21498 corrigé, la question de la table (« quels sont tous les gestes dont ce
commentaire est l'ARGUMENT ? ») désignait #21497 sans détour : **répondre**.
C'est un chemin d'AJOUT, son argument est un `parentId`, et `admitCommentHome`
ne lisait pas l'auteur du parent. La ligne était écrite, `replyCount`
incrémenté, la réponse affichée sous un commentaire que son autrice ne peut pas
voir. Le refus emprunte la forme d'un parent ABSENT, indiscernable d'un
`parentId` inexistant — échanger une fuite de contenu contre un oracle
d'existence (#21496) n'aurait pas été une réparation.

**La garde était gratuite**, et c'est la règle du dépôt qui l'a dit : les deux
colonnes — le post du parent (qui décide du rangement) et son auteur (qui décide
de l'admission) — viennent de la MÊME lecture que le site faisait déjà.

#21562 est le **troisième rouge de `dev`** que ce cycle a trouvé, et le seul
qu'aucune issue ne suivait : `KernelVaultService` (#21480) écrit sept types
d'événements de sécurité qu'aucune ligne du registre des acteurs ne classait.

> **Ce rouge n'était pas une fuite** — le registre est fermé par défaut, un
> type non classé est masqué. C'est exactement le témoin qui existe pour forcer
> un producteur neuf à se classer, et il a fonctionné. La leçon n'est pas sur le
> défaut mais sur la LECTURE du rouge : devant un cliquet d'inventaire qui
> tombe, la question est « que garde-t-il, et de quel côté échoue-t-il ? »
> avant « quel est le dégât ? ».

Ce qu'il a fallu décider, et qui n'était pas dans le rouge : **un type dont
l'acteur VARIE se classe au plus FAIBLE de ses acteurs.** `KERNEL_DESTROYED` a
trois raisons — deux portent le titulaire, `FAILURES` porte celui qui a essayé.
Le classer sur le cas le plus fréquent aurait servi la trace du cas le plus
dangereux. Le prix est assumé et écrit : le titulaire ne voit plus la trace
d'une destruction qu'il a lui-même demandée, et s'il faut la lui rendre, le type
se SCINDE.


## Le septième lot, et la phrase d'une décision lue de trop près

#21495 et #21496 ferment le RETRAIT. Leur intérêt n'est pas le défaut mais ce
qu'ils disent d'une DÉCISION : le porteur a tranché « retirer SA réaction reste
permis — le geste ne sert rien du commentaire et défait ce que le lecteur avait
posé avant le blocage », et cette phrase a été implémentée **littéralement**,
c'est-à-dire sans sa condition.

Quand il n'y a RIEN à défaire, le chemin REST sert l'agrégat du commentaire,
diffuse un événement qui NOMME le lecteur, et écrit ; et les deux accusés du
chemin socket distinguaient « rien à retirer » d'« introuvable » — un bit
d'existence par requête.

> **La justification d'une décision en porte la condition d'application.**
> « Le geste ne sert rien du commentaire » est vrai *quand il y a quelque chose
> à défaire*, et c'est la seule lecture sous laquelle la décision reste la
> décision. L'implémenter sans la condition, c'est l'étendre à un geste que le
> porteur n'a pas décrit — et la décision devient l'argument qui protège le
> défaut.

La réparation ne retourne donc rien : séparé, le régime ne passe que s'il y a
une réaction à retirer. La décision est préservée mot pour mot.

### Et le rouge a corrigé quatre harnais, pas la production

Le changement de régime a fait rougir trois suites dont les NOMS disaient
« retirer SON like reste permis » : leurs doubles ne déclaraient pas la
réaction de l'acteur, donc elles exerçaient « retirer un like JAMAIS POSÉ » et
auraient attesté le contraire de leur nom. Un quatrième n'avait **aucun**
`prisma.user` — la loi y levait et son fail-closed répondait « séparé » — et son
résultat de retrait omettait `removedEmoji`, décrivant un retrait qui ne retire
rien.

> Quand un changement de règle fait rougir un témoin, la première question n'est
> pas « faut-il adapter le témoin ? » mais **« le scénario que son double
> exerce est-il celui que son nom annonce ? »**. Quatre fois sur quatre dans ce
> cycle, il ne l'était pas — et c'est le rouge qui l'a dit, ce qui est la bonne
> issue.

**Troisième fois dans le même cycle qu'un double partiel décide d'un verdict de
sécurité** (après `post.findMany` d'#21498 et les doubles ci-dessus). Ce n'est
plus une anecdote : une loi fail-CLOSED transforme chaque colonne absente d'un
double en REFUS, donc en témoin vert quand le témoin attend un refus, et en
rouge trompeur quand il attend un succès. Les deux sont faux pour la même
raison.

## Suivis ouverts

- **#21472** — le second rouge de la suite `apps/web` relevé par ce cycle
  (`act-leak-guard`, la garde anti-cascade) est déjà suivi par son issue ; il
  n'appartient pas à cette branche.
- **#21501** (le même oracle sur une PUBLICATION fermée par un blocage) et
  **#21499** (une lecture de blocage SÉRIELLE et redondante sur le chemin
  nominal d'ouverture d'une publication) — le reste de la famille de l'audit
  adversarial de #20718. Le premier est la JUMELLE au niveau POST de ce que
  #21495 vient de fermer au niveau COMMENTAIRE : à prendre en entier, pas par
  recopie.
- **Scinder `KERNEL_DESTROYED`** si la trace d'une destruction demandée par le
  titulaire doit lui être servie (#21562). À ouvrir si le besoin est réel ; ne
  pas le deviner.

## Preuve

- `npx tsc --noEmit` (passerelle) : vert, et ROUGE sous la mutation que le
  cliquet nomme (`readonly postId?: string` ⇒ `TS2344`).
- Témoin d'#21498 : **2 rouges / 1 vert** avant le correctif (les deux sens du
  blocage tombent, le contrôle positif passe), 3/3 après.
- `npx jest src/__tests__/unit/routes/posts src/services/posts/__tests__
  src/socketio/handlers/__tests__ src/__tests__/gateway-file-size-budget.test.ts` :
  **225 suites, 3 812 témoins verts**.
- Cliquet du site unique : 5/5, portée prouvée (> 400 fichiers de production
  balayés), dépouillement vérifié dans les deux sens.
- Les 5 rouges restants de la suite entière sont les rouges de CONTENEUR que le
  `CLAUDE.md` racine documente (`heif-convert`, `avifenc`, `jpegtran` absents —
  vérifié par `command -v`), reproductibles sur `dev` nu.
- Web : `interface_catalogs` 231,14 Ko sous 232, première peinture 102,31 Ko sous
  103, `measure-weight.mjs` sort 0 ; `email-link-secret.test.ts` 19/19.
