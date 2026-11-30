## Pousser tôt REVENDIQUE ; ça ne RELÈVE rien — et la revendication ne sert qu'à qui fait le relevé

**Mesuré le 2026-11-29** : dans une seule session, **trois lots sur quatre ont été
SUPPLANTÉS** par une autre session qui instruisait le même défaut en parallèle.

| lot | ce qui s'est passé |
|---|---|
| #20906 (les quatre morts d'un lien) | #20909 livre la même loi pendant son audit ; mieux faite sur trois points mesurables |
| le rouge web de `dev` | une autre session le corrige **à l'identique** (`>0 o<`), au même moment |
| #20918 (la lecture signée bornée) | #20918 livré sur `dev` par une autre session, avec un meilleur design — mon arbre a fini **identique à `dev`, zéro ligne de différence** |

La doctrine du dépôt prévoit exactement ce cas, et en DEUX temps :

1. **pousser le squelette dans les quinze minutes** — « un commit poussé est
   visible de toute session en un `fetch` » ;
2. « une session qui découvre, **au relevé**, qu'une branche vivante écrit déjà
   ses chemins **cède** ce travail et en prend un autre ».

**J'ai fait le premier, jamais le second.** Et c'est le second qui protège : le
premier ne fait que rendre mon travail visible *aux autres*. Pousser tôt
n'économise rien à celui qui pousse — c'est un don à qui relève.

> **Une revendication est un canal à SENS UNIQUE.** Le coût de la collision est
> payé par la session qui ne lit pas, et il est payé en ENTIER : le lot est écrit,
> audité, prouvé, et jeté.

### Ce que le relevé doit lire — et le piège du relevé fait TROP TARD

- **Pas l'issue.** Une issue OUVERTE n'est pas la preuve que personne ne la
  traite : #20918 était ouverte, de ma main, pendant qu'une autre session la
  livrait. L'état d'une issue est en retard sur `git` par construction — c'est
  tout l'argument de la doctrine de la branche poussée.
- **Les PR OUVERTES d'abord, les branches ensuite** — et c'est une correction de
  ce fichier, pas sa rédaction d'origine. Mon premier jet prescrivait de relever
  `origin/claude/*`. Mesuré le jour même : le relevé a rendu **rien du tout**,
  parce que la branche concurrente (`claude/exciting-planck-thh7o5`, la même
  famille de nom que la mienne) **avait été supprimée à la fusion**, vingt
  minutes plus tôt. *Une branche est un signal qui DISPARAÎT au moment où il
  devient certain.* La PR, elle, reste. Une issue fermée nomme en plus la PR qui
  l'a fermée, donc la session qui tenait le lot.
- **Et l'horodatage tranche**, quand on le cherche : cette PR a été ouverte à
  **12:10**, la mienne à **12:17**. Sept minutes. La doctrine n'a même pas besoin
  d'être invoquée dans son cas difficile (« celui qui n'a rien écrit cède ») :
  il y avait un ordre, il était lisible, et je ne l'ai pas lu.
- **`dev` lui-même**, avant de commencer ET à chaque rapprochement : deux des
  trois supersessions sont arrivées *pendant* l'attente de la CI, pas avant le
  démarrage. Le relevé n'est pas une étape d'ouverture, c'est une boucle.

> **Un relevé fait après coup ne mesure pas ce qu'il prétend** : il rend
> l'absence d'un signal déjà effacé. Pour qu'un relevé serve, il faut qu'il lise
> ce qui SURVIT à la fusion.

### Le corollaire qui sauve le travail quand on cède

Céder n'est pas jeter sans regarder. Les deux premières fois, un **complément
mesuré** restait (une projection que leur lot documentait comme dégradée sans
dire chez qui ; une relation que leur double ne pouvait pas voir), et il valait un
lot. La troisième fois, non — et c'est une MESURE, pas une impression :
`git diff --stat origin/dev HEAD` **vide**.

> Devant un lot supplanté, la question n'est pas « qui avait raison ? » mais
> **« que mon arbre mesure-t-il que le leur ne mesure pas ? »** — et avant de
> céder, une dernière : **leur verdict est-il CONSOMMÉ ?** Leur `complete` l'était
> (journalisé *et* propagé au plan), donc rien ne restait. C'est la question du
> cycle 122 appliquée au travail d'autrui, et elle prend deux minutes.

Détail : `tasks/realtime-sync-audit-2026-11-29-20906.md` § Second addendum.
