## Ce qui décide de l'arbitrage d'une troncature n'est pas la lecture, c'est ce qu'il y a DERRIÈRE l'audience (#20918)

Trois lots ont borné une lecture d'« audience vivante » sur le même balayage
(`live-audience-bound-sweep`), par la même fonction, sur la même table, sous la
même clause — et les trois ont arbitré la troncature DIFFÉREMMENT :

| lot | ce qu'une troncature coûte là | verdict |
|---|---|---|
| #20050 — plancher d'historique | fait disparaître des BLOQUÉS ⇒ **SOUS-exclut** ⇒ fuite | refuser (`{kind:'unknown'}`) |
| #20051 — superset de `message:new` | liste PARTIELLE remise à la file, qui la traite comme entière ⇒ perte DURABLE | refuser (rendue comme une panne) |
| #20918 — adresses signées par lecteur | **SOUS-adresse** : les non-nommés ne reçoivent rien en direct | **servir** ce qui a été nommé |

Deux refus puis un service, et aucun des trois n'avait tort.

**Pourquoi on se trompe.** L'instinct est de copier le lot d'à côté — il a borné
la même table par la même fonction. La copie aurait été fausse dans les deux
sens : copier #20050 sur #20918 priverait les 50 000 premiers lecteurs pour
épargner la queue, sur un chemin où il n'y a aucune diffusion de room derrière ;
copier #20918 sur #20050 ouvrirait une porte, puisque là-bas la liste sert à
composer un **complément** — ceux qui ne doivent RIEN recevoir.

**La question qui tranche** n'est pas « que coûte une troncature ? » mais
**« que fait le site d'EN FACE de ceux que la lecture n'a pas nommés ? »**. Elle
ne se répond ni dans la lecture, ni dans la clause, ni dans le `select` : elle se
répond dans la **boucle d'émission**, et il faut l'ouvrir. Pour #20918,
`messageNewEmission.emitPerReader` n'itère que `targets` — aucun repli de room —
donc la liste EST l'audience entière, donc une troncature perd en direct, et
seulement en direct.

Quatre polarités, et le verdict s'ensuit mécaniquement. C'est la table
« audience / exclusion / mesure » du `CLAUDE.md` de la passerelle, dont la
première ligne en fait DEUX selon qu'il y a un repli derrière :

| la liste répond à | une troncature | verdict |
|---|---|---|
| qui REÇOIT, avec un repli derrière (room) | appauvrit une diffusion | servir |
| qui REÇOIT, **sans** repli derrière | perd ces lecteurs | servir, et DIRE qu'on n'a pas tout vu |
| qui ne doit RIEN recevoir (complément, refus) | SOUS-exclut ⇒ ouvre un accès | refuser |
| COMBIEN ils sont (effectif servi) | rend un nombre FAUX | refuser, ou décider par écrit |

**Le corollaire qui coûte le plus cher.** Pour #20918 un quatrième verdict était
disponible, et il était PIRE que tous les autres : rendre `null`. Le type
l'autorisait, et `null` est déjà le cas nominal de la fonction. Mais `null` y
signifie « la diffusion de room suffit » — donc le rendre sur une troncature
aurait servi l'adresse **NUE** d'une pièce établie comme protégée. **Quand une
valeur de retour signifie déjà quelque chose, elle ne peut pas servir de « je ne
sais pas »** : un troisième état se déclare (un `complete`, un type somme), il ne
se glisse pas dans un `null` qui a un sens.

**Ce qu'il faut faire.** Avant de borner une lecture d'audience, ouvrir la boucle
d'émission qui la consomme et lire ce qui arrive à un absent de la liste ; ranger
la lecture dans la table ci-dessus et écrire la polarité sur place, pour que le
prochain lot borne la lecture voisine en lisant ce commentaire ; ne jamais
reprendre le verdict du lot d'à côté au motif qu'il borne la même table — c'est
la propriété de l'INSTRUMENT qu'ils partagent, pas celle de la décision ; et si
la troncature est servie, faire VOYAGER le verdict avec la valeur, son site
journalisant la CONSÉQUENCE et pas seulement le fait de la borne.
