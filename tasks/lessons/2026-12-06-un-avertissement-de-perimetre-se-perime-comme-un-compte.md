## Un avertissement de PÉRIMÈTRE est une affirmation, et il se périme comme un compte (cycle 240, #21946)

**2026-12-06.**

L'issue #21946 portait un bandeau « ⚠️ ce qui rend ce lot plus gros qu'il n'en a
l'air », rédigé au cycle 236. Il annonçait deux choses :

1. « `checkLimit` est SYNCHRONE et il est appelé depuis une douzaine de
   handlers » — donc le portage touche chaque site d'appel ;
2. « Redis absent ou en panne : FAIL-OPEN », à reprendre du budget jumeau.

**Aucune des deux ne tenait au moment de prendre le lot.** #21945 avait rendu
`checkLimit` asynchrone trois semaines plus tôt, et les douze sites l'attendaient
déjà ; la prescription de fail-open était juste pour le seau jumeau (qui borne du
spam de notification) et fausse pour celui-ci (qui borne l'épuisement de
ressource, donc dont le fail-open rend le défaut PIRE).

Le coût de ne pas vérifier n'est pas du temps perdu : c'est un lot **reporté**.
Ce bandeau avait déjà, légitimement, fait choisir un autre lot au cycle 239 — et
il aurait pu le faire une fois de plus, sur une phrase que deux lots avaient
invalidée entre-temps.

### La règle

Le dépôt sait déjà qu'un **compte** (cycle 93), un **tri** (cycle 86 bis), un
**suivi hérité** (cycle 107) et un **commentaire qui énonce une contrainte**
(cycle 94) sont des affirmations à remesurer. Un **avertissement de périmètre**
en est une aussi, et il est plus discret que les quatre autres : il ne ressemble
pas à une mesure, il ressemble à de la prudence.

> La question à poser à un « c'est plus gros qu'il n'en a l'air » n'est pas
> **« combien de temps ça prend ? »** mais **« cette phrase est-elle encore
> vraie ? »** — et elle se répond par une commande sur la tête de `dev`, pas en
> relisant l'issue.

Ici : trois `grep` sur les appelants de `checkLimit`, `getRateLimitInfo`, `reset`
et `getTrackedCount`, et la vraie surface est apparue — 2 appelants de production
pour l'un, zéro pour les deux autres.

### Le cas symétrique, dans le même lot

Un avertissement périmé fait SURESTIMER. Une prescription recopiée fait
SOUS-ESTIMER : le journal du lot a d'abord écrit « la fenêtre devient fixe, c'est
une relaxation assumée », par reprise de #21078. Mesuré, la fenêtre de ce
limiteur-ci était **déjà fixe** — seule son origine changeait, et la concession
annoncée n'existait pas. **Une concession annoncée est une concession qu'on
n'instruit plus** : avant d'écrire « relaxation assumée », vérifier de quel
régime on part.
