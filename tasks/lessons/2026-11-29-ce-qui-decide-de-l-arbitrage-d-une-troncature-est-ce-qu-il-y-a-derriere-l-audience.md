# Ce qui décide de l'arbitrage d'une troncature n'est pas la lecture, c'est ce qu'il y a DERRIÈRE l'audience

**Date** : 2026-11-29 · **Lot** : #20918 · **Famille** : bornes de lecture d'audience

## Le fait

Trois lots ont borné une lecture d'« audience vivante » sur le même balayage
(`live-audience-bound-sweep`), et les trois ont arbitré la troncature
DIFFÉREMMENT :

| lot | troncature | verdict |
|---|---|---|
| #20050 — plancher d'historique | fait disparaître des BLOQUÉS ⇒ **SOUS-exclut** ⇒ fuite | refuser (`{kind:'unknown'}`) |
| #20051 — superset de `message:new` | remet à la file une liste PARTIELLE traitée comme entière ⇒ perte DURABLE | refuser (rendue comme une panne) |
| #20918 — adresses signées par lecteur | **SOUS-adresse** ⇒ remise perdue pour la queue | **servir** ce qui a été nommé |

Deux refus puis un service, sur la même famille d'instrument, et aucun des trois
n'avait tort.

## Pourquoi on se trompe

L'instinct est de copier le lot d'à côté — il a borné la même table, sous la même
clause, par la même fonction. Et la copie aurait été FAUSSE dans les deux sens :

- copier #20050 sur #20918 priverait les 50 000 premiers lecteurs pour épargner
  la queue, sur un chemin où il n'y a **aucune** diffusion de room derrière ;
- copier #20918 sur #20050 ouvrirait une porte, puisque là-bas la liste sert à
  composer un **complément** — ceux qui ne doivent RIEN recevoir.

## La question qui tranche

> **Que fait le site d'EN FACE de ceux que la lecture n'a pas nommés ?**

Elle ne se répond pas dans la lecture, ni dans la clause, ni dans le `select` :
elle se répond dans la **boucle d'émission**, et il faut l'ouvrir. Pour #20918,
`messageNewEmission.emitPerReader` n'itère que `targets` — pas de room derrière,
donc la liste EST l'audience entière, donc une troncature perd en direct et
seulement en direct.

Trois polarités possibles, et leur verdict s'ensuit mécaniquement :

| la liste répond à | une troncature | verdict |
|---|---|---|
| qui REÇOIT, avec un repli derrière (room) | appauvrit une diffusion | servir |
| qui REÇOIT, **sans** repli derrière | perd ces lecteurs | servir, et DIRE qu'on n'a pas tout vu |
| qui ne doit RIEN recevoir (complément, refus) | SOUS-exclut ⇒ ouvre un accès | refuser |
| COMBIEN ils sont (effectif servi) | rend un nombre FAUX | refuser, ou décider par écrit |

C'est la table « audience / exclusion / mesure » du `CLAUDE.md` de la passerelle,
prolongée d'une ligne : la première colonne y était UNE ligne et elle en fait
DEUX, selon qu'il y a un repli derrière.

## Le corollaire qui coûte le plus cher

Pour #20918, un quatrième verdict était disponible et il était PIRE que tous les
autres : rendre `null`. Le type l'autorisait, et `null` est déjà le cas nominal
de la fonction. Mais `null` y signifie « la diffusion de room suffit » — donc
rendre `null` sur une troncature aurait servi l'adresse **NUE** d'une pièce
établie comme protégée.

> **Quand une valeur de retour signifie déjà quelque chose, elle ne peut pas
> servir de « je ne sais pas ».** Un troisième état se déclare (`complete`, un
> type somme) ; il ne se glisse pas dans un `null` qui a un sens.

## Ce qu'il faut faire

1. Avant de borner une lecture d'audience, ouvrir la **boucle d'émission** qui la
   consomme et lire ce qui arrive à un absent de la liste.
2. Ranger la lecture dans la table ci-dessus, et écrire la polarité sur place —
   le prochain lot bornera la lecture voisine en lisant ce commentaire.
3. Ne jamais reprendre le verdict du lot d'à côté parce qu'il borne la même
   table : c'est la propriété de l'INSTRUMENT qu'ils partagent, pas celle de la
   décision.
4. Si la troncature est servie, le verdict **voyage** avec la valeur (`complete`)
   et son site journalise sa CONSÉQUENCE, pas seulement le fait de la borne.
