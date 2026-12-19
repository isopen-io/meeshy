## Le registre des fermetures de salon manquées n'expire pas, compte ses tentatives, et n'invalide pas le cache des autres instances (2026-11-29, #21054)

**2026-11-29 · #21054**

### 1. Pas d'expiration sur le hachage — la rétention se tient entrée par entrée

Le dépôt fait tourner Redis de production en `--maxmemory 2gb --maxmemory-policy
volatile-lru` (`infrastructure/docker/compose/docker-compose.prod.yml`). Sous
cette politique, **seules les clés qui portent une expiration sont évincibles**.
Le hachage `salon-withdrawal:pending` portait `EXPIRE` sept jours (#20950) : une
pression mémoire pouvait effacer le registre ENTIER, donc laisser actif chaque
occupant qu'il devait sortir, sans une ligne de journal.

Décision : le hachage ne porte plus d'expiration (`persist` à chaque inscription
et à chaque passe du rejeu qui le trouve non vide : un hachage écrit par la
version d'avant perd la sienne au premier balayage horaire, et reste évinçable
jusque-là — au plus une heure). Un retour arrière vers la version d'avant
reposerait l'expiration et laisserait des compteurs de tentatives orphelins,
que la version d'après retire à sa première passe. La rétention
de sept jours reste, tenue par `pending` entrée par entrée : une entrée qui
passe l'âge est soldée ET journalisée en erreur (« abandoned »). Le hachage ne
grossit pas sans borne : il disparaît quand le rejeu en solde le dernier champ,
et chaque entrée est soldée au plus tard à sept jours.

Écartée : `noeviction` pour ces clés. Redis ne connaît pas de politique par
clé ; passer toute l'instance en `noeviction` changerait le comportement de
tous les caches (écritures refusées sous pression) pour deux hachages.

Écartée : la base comme magasin. Le registre existe parce que l'écriture en base
vient de lever : il doit vivre AILLEURS.

**Mesure de l'hôte : non faite.** `/opt/meeshy/production/docker-compose.yml`
diffère du dépôt et n'est pas joignable depuis un conteneur de session. La
décision ci-dessus ne dépend pas de la politique servie tant qu'elle n'est pas
`allkeys-*` : sous `volatile-*` ou `noeviction`, une clé sans expiration n'est
jamais évincée. À relever par `sre-infra` lors du prochain passage sur l'hôte
(`docker exec meeshy-redis redis-cli CONFIG GET maxmemory-policy`) ; une
politique `allkeys-*` y rouvrirait le trou.

### 2. Les tentatives se comptent, et une entrée gardée ne fait pas affamer les autres

`salon-withdrawal:attempts` (un entier par ligne `Participant`, sans
expiration non plus, rien d'autre que l'identifiant) compte les passes qui ont
GARDÉ l'entrée. Au-delà de `SALON_WITHDRAWAL_STARVING_PASSES` (24, un jour de
passes horaires), le rejeu écrit une erreur à CHAQUE passe : un occupant reste
actif là où il n'a pas le droit d'être, et seul un humain lève ce qui bloque.

Le lot de 200 se compose les moins tentées d'abord, puis les plus anciennes :
deux cents entrées bloquées ne repoussent plus à jamais une entrée neuve.

Une nouvelle inscription sur la même ligne (nouvelle décision) remet le
compteur à zéro ; solder l'entrée l'efface. Une tentative ne se compte que sur
l'entrée LUE par la passe (même forme exacte) : une entrée soldée ou réinscrite
dans la fenêtre n'hérite de rien, et un compteur dont l'entrée a disparu est
retiré à la lecture suivante.

### 3. Pas d'invalidation inter-instances du cache de lecture des participants

`invalidateParticipantLookup` n'atteint que le processus qui rejoue ; ailleurs,
la ligne reste en cache au plus 30 s (`participant-lookup-cache.ts`).

Décision : **rien à ajouter dans ce lot.** Trois raisons :

- la passerelle tourne en UNE instance (aucun `replicas` dans les compose de
  staging et de production) : il n'y a pas d'autre cache à atteindre ;
- c'est la borne de TOUTES les portes qui referment une ligne (départ, retrait,
  bannissement, sortie des salons d'une communauté) : les invalidations y sont
  locales elles aussi. Une invalidation inter-instances propre au rejeu
  donnerait à la porte la plus rare une garantie que les fréquentes n'ont pas ;
- la ligne rejouée est restée active une heure : trente secondes de plus sur
  une seconde instance ne changent pas l'ordre de grandeur, et la sortie des
  rooms (`endConversationMembership`) passe, elle, par l'adaptateur Socket.IO.

Le jour où la passerelle passe à plusieurs instances (objectif 100 000
utilisateurs, #9232), l'invalidation se fait pour le cache ENTIER, par un canal
Redis, dans un lot qui couvre toutes les portes — pas site par site.
