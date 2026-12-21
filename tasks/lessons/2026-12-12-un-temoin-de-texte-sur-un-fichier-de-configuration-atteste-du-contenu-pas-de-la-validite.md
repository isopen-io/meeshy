## Un témoin de texte sur un fichier de configuration atteste du contenu, pas de la validité (2026-12-12, #23498)

*2026-12-12, cycle 257 bis — trois défauts dans un lot que je venais de fusionner, trouvés
en lisant les sites d'appel que le lot avait réécrits sans les regarder.*

### Ce qui s'est passé

Le cycle 257 a routé trois sites d'appel vers un site unique
(`scripts/ci/playwright-install.sh`) et posé un cliquet de quatre invariants. Il a été
fusionné. En vérifiant ensuite les **deux sites d'appel que je n'avais pas lus**, j'ai
trouvé trois défauts, tous les trois à moi :

| # | défaut | ce qu'il aurait coûté |
|---|---|---|
| 1 | chemin RELATIF, dans un job qui pose `defaults.run.working-directory` | l'étape meurt sur « No such file or directory » |
| 2 | `./node_modules/.bin/playwright` (1.56.1, épinglé) remplacé par `npx` | le job compare des pixels, et sa référence a été produite par le Chromium de CETTE version |
| 3 | `run: "$CHEMIN" argument` — pas du YAML valide | **aucun job du fichier ne tourne** |

### La règle, et c'est le (3) qui la porte

Les **cinq** témoins du cliquet sont restés VERTS sur le défaut (3). Ils comparent des
chaînes dans le workflow, et les chaînes étaient justes.

> **Un témoin qui lit un fichier de configuration par recherche de texte atteste de son
> CONTENU sans rien dire de sa VALIDITÉ.** Il vérifie ce qui est écrit dans le fichier en
> supposant qu'il y ait un fichier — et la supposition n'est jamais écrite, donc jamais
> relue.

Le pire n'est pas que la CI aurait rougi : **la CI n'aurait pas tourné.** Un garde dont le
mode de défaillance supprime le mécanisme qui l'exécute ne peut pas se signaler lui-même.
C'est une famille à part, et le remède est d'un mot : **charger le fichier avec son vrai
parseur**, pas de chercher mieux dans son texte.

### Pourquoi c'est la leçon du cycle 257 retournée

Le cycle 257 a appris qu'un cliquet de site unique garde une ORTHOGRAPHE et pas un acte.
Ici, le même cliquet garde un CONTENU et pas une VALIDITÉ — et c'est moi qui l'ai écrit,
une heure plus tôt, en sachant la leçon. Comme au cycle 255 : **écrire une règle ne
l'applique pas au lot qui l'écrit.**

### Les deux autres défauts ont chacun leur signe

- **(1)** : `defaults.run.working-directory` vit au niveau du **job**, parfois cent lignes
  au-dessus de l'étape. *Un chemin relatif dans un workflow dépend d'un réglage qui ne se
  lit pas à l'endroit de l'appel* — donc on écrit le chemin en absolu, sans attendre d'avoir
  la preuve qu'un réglage existe.
- **(2)** : le commentaire du job DISAIT pourquoi la version est épinglée (« bumper
  l'épingle sans régénérer l'échantillon rougit les témoins »). Je l'ai lu après. *Une
  version épinglée pour une raison de MESURE ne se remplace pas par une résolution
  « équivalente »* : l'équivalence porte sur l'API, et ce qui est en jeu est un rendu.

### La règle de geste qui les attrape tous les trois

> **Un lot qui route N sites d'appel vers un site unique doit LIRE les N sites, pas celui
> qui a motivé le lot.** Les N−1 autres sont là depuis longtemps, chacun avec une raison
> locale — un répertoire de travail, une version épinglée, une forme de citation — et
> aucune de ces raisons ne se trouve en cherchant la commande qu'on remplace.

### Les signes

- Un lot qui remplace une commande par un script, sur plus d'un site.
- Un témoin de workflow (ou de `docker-compose`, de `tsconfig`, de `*.toml`) qui fait du
  `grep` et jamais de `load()`.
- Une étape à chemin relatif dans un dépôt où des jobs posent `working-directory`.
- Une version épinglée dont le commentaire explique la raison de l'épingle.
