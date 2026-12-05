## Un élément de travail se reconfirme quand on l'ATTAQUE, pas quand on l'a listé (cycle 231, #21501)

J'ai relevé les issues ouvertes au début d'une session, puis j'en ai pris une
**trois heures plus tard** sans la relire. Entre les deux, une autre session
l'avait livrée : le lot entier — loi, porte, six témoins, décision, PR — était
redondant avant d'être écrit.

Les horodatages, parce que c'est la mesure qui porte la leçon :

| fait | UTC |
|---|---|
| relevé des issues ouvertes, #21501 y figure | 20:51 |
| le commit de l'autre session (`b0c29f7e6`) existe déjà | 20:11 |
| je commence mon lot | ~23:30 |
| leur branche fusionne `dev` : « cinq des six portes y étaient déjà » | 00:06 |
| ma PR ouverte | 00:09 |
| #21501 fermée par leur commit | 00:19 |

Leur travail **précédait** mon relevé de quarante minutes. Ce n'était donc même
pas une course perdue de dix minutes : c'était une course déjà perdue au moment
où j'ai lu la liste, et la liste ne pouvait pas le dire — une issue reste OUVERTE
pendant tout le temps où quelqu'un la livre.

> **Une liste d'issues ouvertes dit ce qui n'est pas FERMÉ, jamais ce qui n'est
> pas EN COURS.** C'est précisément le trou que la règle de la branche poussée
> tôt (#5243) existe pour combler : « l'issue dit QUOI ; la branche poussée dit
> QUI, MAINTENANT ». Je connaissais la règle, je l'ai appliquée au premier lot
> de la session — et pas au quatrième, parce qu'à ce moment-là je ne choisissais
> plus un chantier, je prenais « la suite ».

### Ce qu'il faut faire, et ce que ça coûte

Au moment de commencer un lot, deux commandes :

```bash
gh api repos/<o>/<r>/issues/<n> --jq '.state'            # elle est encore ouverte ?
git fetch --all -q && git branch -r --sort=-committerdate | head -20
git log --oneline origin/dev -20 -- <les chemins que je vais écrire>
```

**L'asymétrie est le cœur de la règle** : le relevé coûte une commande, le lot
coûte une heure. Et elle est encore plus brutale ici qu'en cas de collision de
fichier — il n'y avait rien à négocier, rien à fusionner, rien à récupérer :
`dev` portait la même loi, le même arbitrage, et des témoins qui couvraient en
prime un cas que les miens ratent (la PANNE de la loi, paramétrée).

### Le corollaire qui a sauvé quelque chose

Avant de fermer, j'ai comparé les deux jeux de témoins au lieu de supposer que
le mien était redondant en entier. Deux propriétés n'étaient pas gardées chez
eux — l'indiscernabilité de la réponse d'un refus, et l'absence de mutation
journalisée — et elles sont devenues une issue additive (#21647) plutôt que de
partir avec la branche.

> **Céder un lot n'est pas le jeter.** La question à poser en cédant n'est pas
> « qui a gagné ? » mais **« qu'est-ce que mon lot savait que le leur ne sait
> pas ? »** — et elle se répond en lisant leurs témoins un par un, pas leur
> diff. Ce qui reste devient une issue ; le reste disparaît sans regret, y
> compris une forme qu'on préférait : leur décision (#21500) était écrite, avec
> sa raison, et sur `dev`.
