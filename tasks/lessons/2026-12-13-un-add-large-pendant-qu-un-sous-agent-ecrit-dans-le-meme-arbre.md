## Un `add` large pendant qu'un sous-agent écrit dans le MÊME arbre de travail committe ses sondes (#23711)

**Date** : 2026-12-13 · **Lot** : #23711 (cycle 285) · **Famille** : les gardes désarmées en silence

### Ce qui s'est passé

Le lot #23711 était livré, poussé, sa PR ouverte. J'ai lancé l'agent
`auditeur-adversarial` sur le diff — ce que le `CLAUDE.md` exige d'un changement
de protocole — **et il partage le répertoire de travail de la session.** Son
travail consiste précisément à MUTER le code pour éprouver les gardes : c'est la
méthode, pas un écart.

Pendant qu'il sondait, la CI est tombée sur un cliquet de documentation sans
rapport. J'ai corrigé les deux fichiers de journal et committé avec
`git add -A`. Le commit annonçait deux fichiers de journal ; **il en a emporté
quatre**, dont deux sondes de l'auditeur :

| sonde emportée | ce que ça a produit |
|---|---|
| `liveLocationAudienceFrom(...)` remplacé par `socket.to(room)` sur `LOCATION_LIVE_UPDATED` | **une RÉGRESSION DE CONFIDENTIALITÉ** : une coordonnée GPS vivante, à chaque point, vers un compte qui a bloqué le partageur — le défaut exact que #16745 a fermé |
| le verrou de ré-entrance retiré + un relais posé dans `closeSilently` | la forme qui BOUCLE sans borne (ce que ce même lot venait de documenter) |

Poussées toutes les deux. Détectées parce que le hook de fin de session a signalé
un arbre sale, pas parce qu'un témoin est tombé.

### Pourquoi aucun témoin n'est tombé

Le cliquet de #16745 **aurait** rougi : vérifié, il nomme la chaîne
`socket.to(ROOMS.conversation(normalizedId))`. Trois faits se sont composés pour
qu'il ne soit jamais joué sur ce SHA :

1. il lit `services/gateway/src` seulement, donc il n'est **pas** dans la voie de
   parité — celle-ci se DÉRIVE des tests qui lisent HORS de leur zone (#12558),
   et sa place est la suite complète de la passerelle. Rien à corriger là ;
2. la voie de parité est tombée d'abord, sur le cliquet de documentation ;
3. **l'échec de la voie a ANNULÉ le reste du run**, dont la tranche qui aurait
   joué le cliquet.

> **Un échec « rapide » qui annule le reste ne dit pas seulement « il y a un
> problème » : il dit « les autres questions n'ont pas été posées ».** Un run
> dont la première voie rougit n'a pas évalué ses gardes lentes, et lire sa
> conclusion comme « un seul défaut » est le même raisonnement qu'une suite
> SAUTÉE lue comme verte (#21126).

### La règle

**Ne pas committer avec un `add` large pendant qu'un sous-agent capable d'écrire
partage le répertoire de travail.** Les trois formes, par ordre de préférence :

1. lancer l'agent d'audit sur un **worktree** à lui (`isolation: "worktree"`) —
   il lit le même diff et ne peut rien poser chez moi ;
2. à défaut, committer en **nommant les chemins** (`git add <fichier>…`), jamais
   `-A` ni `.` ;
3. et dans tous les cas, **relire `git diff --cached` avant de committer** quand
   un agent tourne : un diff de deux fichiers de journal qui en montre quatre est
   visible en une seconde.

### Ce que la règle n'est PAS

Ce n'est pas « ne pas lancer d'auditeur ». Il a fait son travail, et il a trouvé
la régression tout seul — il l'a diagnostiquée et restaurée dans un commit à lui
(`8b3931a94`), avec la bonne cause écrite. **Deux sessions ont donc corrigé le
même défaut en parallèle**, ce qui est le coût d'un arbre partagé, pas celui de
l'audit.

Et ce n'est pas non plus « l'auditeur aurait dû nettoyer ». Un auditeur qui mute
pour éprouver a forcément une fenêtre où l'arbre est faux ; **c'est l'écrivain
qui committe qui doit savoir ce qu'il committe.** La garde appartient au site qui
écrit, pas à celui qui sonde — même forme que « une défense posée chez un
APPELANT ne protège que cet appelant ».
