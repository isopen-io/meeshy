## 2026-12-13 — Un correctif de fraîcheur n'est pas un correctif de portée

Réparer la base des cliquets de version des packs (#23753). Le défaut était net :
sur une poussée vers `dev`, le cliquet allait chercher `origin/dev` **au moment
où il tournait**, donc comparait le commit testé à son propre FUTUR — 13
violations fantômes, `Qualité TS` et `Verdict CI` rouges sur un dépôt correct.

Le réflexe était de remplacer la lecture vivante par un SHA figé **partout**.
C'était faux, et le témoin existant l'a dit avant moi : son doc-comment
expliquait que la base est la branche CIBLE **vivante** parce que c'est elle qui
attrape `reuses-baseline` — deux CONTENUS différents publiés sous un même numéro
de version, le défaut sérieux de la famille. Geler la base au SHA d'ouverture
d'une PR le manquerait dès qu'un pack est publié pendant la vie de cette PR.

> **Le défaut n'était pas « lire la branche vivante », mais « la lire là où le
> commit testé est déjà derrière elle ».** Avant d'arranger une base, une
> fenêtre, un cache ou une borne, demander **ce que sa forme actuelle
> ATTRAPE** — un correctif de FRAÎCHEUR qui déborde sur la PORTÉE échange un
> faux positif bruyant contre un faux négatif silencieux, et c'est le mauvais
> côté du marché.

La forme retenue a donc trois branches, une par événement, chacune portant sa
raison à côté d'elle.

### Deux points de forme, et le premier n'a pas été trouvé par relecture

- **Une BRANCHE se va-chercher par un refspec EXPLICITE, jamais par son seul
  nom.** Le checkout d'un job restreint `remote.origin.fetch` à la seule branche
  extraite : `git fetch origin main` ne pose donc PAS
  `refs/remotes/origin/main`, et on lirait une référence que le fetch n'a pas
  écrite. Mon premier jet passait en plus `origin/<branche>` à `git fetch`, qui
  n'est pas un nom de branche. **C'est le témoin du site qui l'a attrapé** —
  celui que j'ai écrit parce que les deux témoins voisins ne gardent que la
  FORME de l'étape, pas ce que le résolveur RÉPOND. Une étape parfaitement
  formée appelant un résolveur qui rend toujours la branche rejouerait le défaut
  sans faire rougir personne.
- **Un résolveur de base REFUSE plutôt que de rendre une base muette.** Sans SHA
  ni branche, il jette : une base non résoluble rend `baseline === null`, donc
  **0 violation en silence** — un cliquet vert par absence de mesure, ce qui est
  exactement ce qu'un cliquet existe pour ne pas être.

### Et le couplage a fonctionné comme il devait

Les deux témoins qui gelaient l'ancienne forme sont **tombés** au changement, à
la ligne près où ils la gelaient. C'est le prix et la valeur d'un cliquet de
forme : il oblige celui qui change la forme à dire pourquoi, et il n'y a rien à
réparer — il y a une décision à écrire.
