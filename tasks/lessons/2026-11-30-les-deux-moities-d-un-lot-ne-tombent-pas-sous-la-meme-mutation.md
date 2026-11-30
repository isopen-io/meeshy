## Les deux moitiés d'un lot ne tombent pas sous la même mutation — et un témoin qui l'ignore atteste la mauvaise (#20990)

Un lot de performance a bordé une lecture d'audience. La borne créait un danger
que la lecture d'avant n'avait pas : elle pouvait désormais être **incomplète**,
et sur une liste de REFUS une liste amputée est indiscernable d'une absence de
refus. J'ai donc ajouté un verdict fail-closed, et deux témoins « la frappe ne
part pas quand l'audience n'est pas prouvée ».

**Ils passaient sur le code d'AVANT.** Non par chance : la lecture d'avant
LEVAIT, la levée abortait le gestionnaire, et rien ne partait non plus. Même
silence, autre cause. Mes témoins ne mesuraient donc pas le verdict — ils
mesuraient que, dans les deux mondes, il ne se passe rien.

> **Un lot qui fait DEUX choses a DEUX mutations discriminantes, et il n'y a
> aucune raison qu'un revert les attrape toutes les deux.** La borne rougit sur
> un revert ; le verdict ne peut pas, parce que l'état qu'il garde n'existait
> pas avant lui. Sa mutation est le retrait de sa propre ligne
> (`if (!scan.complete)`), et il faut la jouer séparément.

C'est la forme générale de « prouver le ROUGE », un cran plus fin : la question
n'est pas *« mes témoins tombent-ils quand je réverte ? »* mais **« pour chaque
propriété que j'ajoute, quelle est la mutation qui la nie, et l'ai-je jouée ? »**.
Un lot qui garde un danger qu'il vient lui-même de créer n'a, par construction,
aucun avant où le mesurer.

Et quand on le découvre, la réparation n'est pas de supprimer le témoin : c'est
de l'écrire sur l'état réellement neuf — ici une lecture TRONQUÉE (la sonde rend
`cap + 1` lignes), le seul état que la lecture non bornée ne pouvait pas
atteindre. Le témoin de la lecture qui TOMBE se garde aussi, mais son
doc-comment dit ce qu'il ne prouve pas : il garde ce que le lot aurait pu
PERDRE, la levée étant désormais avalée par le site partagé.

### Le corollaire vicieux : un témoin peut passer VACUEMENT

Le troisième témoin appelait `retractTypingIn` sans entrée de suivi préalable.
Cette méthode sort **avant toute I/O** quand il n'y a rien à retracter — donc le
témoin passait parce que *rien n'avait lieu*, pas parce que la garde tenait. Il
passait aussi sous la mutation.

> Devant un témoin vert qui assert une ABSENCE (« rien n'est émis », « aucun
> appel »), la question n'est pas « la garde tient-elle ? » mais **« le chemin
> a-t-il même été parcouru ? »** — et elle se répond en vérifiant que le témoin
> rougit quand on retire la garde, jamais en lisant son assertion.

### Et une affirmation sur un PLANIFICATEUR est une affirmation comme les autres

J'ai écrit, pour justifier le coût : « l'index sur `conversationId` filtre
d'abord, donc c'est la taille de la requête qui monte, pas le coût
d'exécution ». L'audit l'a renversée en lisant le schéma : il n'y a pas d'index
`[conversationId, userId]`, donc le multiplanificateur a deux candidats, et sous
le second la borne devient une borne d'index **par élément** du `$in` — pire que
la lecture qu'elle remplace sur un tête-à-tête avec une passerelle peuplée.

> Une phrase sur ce que fera un planificateur, un cache, un JIT ou un noyau est
> une MESURE qu'on n'a pas faite. Le dépôt punit déjà les comptes et les tris
> non mesurés ; un comportement d'optimiseur est plus traître, parce qu'il est
> plausible, qu'il se raconte bien, et qu'il n'a pas de nombre pour le trahir.
> Écrire « je ne sais pas, voici les deux plans possibles et la mesure est
> #21082 » coûte trois lignes et ne ment pas.

### Ce qu'un audit adversarial rapporte quand on lui donne ses propres cibles

Le brief de l'auditeur nommait les cinq raisonnements à attaquer, dont celui du
coût. Il en a confirmé quatre avec leurs mesures et renversé le cinquième — et
c'est précisément celui que j'avais écrit avec le plus d'assurance. **Lui
désigner les points faibles présumés n'a pas biaisé le résultat ; ça l'a
accéléré.** Donner à un auditeur la liste de ce qu'on croit solide est plus utile
que lui demander « trouve quelque chose ».

Il a aussi rapporté deux choses qu'aucune de mes cibles ne couvrait : une
affirmation du dépôt devenue FAUSSE à cause de mon lot (un témoin déclarait que
`narrowing?: never` était tenu par le compilateur — vrai la veille, et dans un
témoin une telle phrase se lit comme une garde en vigueur), et un objet d'erreur
qui disparaissait du journal parce que le site partagé l'avale sans `onError`.

> **Un lot qui remplace une lecture écrite sur place par un appel partagé hérite
> de tout ce que le partagé fait DIFFÉREMMENT** — ne pas lever, ne pas
> journaliser, ne pas étiqueter. La question à poser n'est pas « rend-il la même
> valeur ? » mais **« que faisait l'ancien code que celui-ci ne fait plus ? »**,
> et le journal en fait partie.
