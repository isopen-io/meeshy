# Cycle 288 — la base d'un cliquet de version est un SHA sur une poussée (#23753)

## D'où vient ce lot

Du cycle 287, qui l'a trouvé en instruisant le rouge de sa propre PR. `dev`
paraissait ROUGE sur `Qualité TS` au commit de fusion du cycle 286, et
l'instruction a montré que **ce rouge n'était l'échec de personne**.

## Le défaut

Les deux cliquets de version des packs allaient chercher leur base **au moment
où ils tournaient** — `git fetch origin "$BASE_BRANCH"` puis
`--baseline "origin/$BASE_BRANCH"`. Sur une poussée vers `dev`, le commit poussé
se comparait donc à `origin/dev` tel qu'il était à l'instant du fetch, et la
cadence de fusion étant de quelques minutes, la base avait presque toujours
avancé.

Reproduit hors CI, sur un export de `f29865c9` :

| base | violations |
|---|---|
| `0c6dbf89` — la branche relue, quatre commits en avance | **13** |
| `faa17fa8` — le SHA d'avant la poussée | **0** |
| `faa17fa8` + `--mutate lower-version` | **62**, sortie 1 |

Les messages disent le mécanisme : « meeshy-instants-fetes@1, **que la base
sert**, n'est plus servi à l'octet ». Le commit se voyait reprocher de ne pas
servir des packs publiés APRÈS lui.

## Les trois choses que ce lot a apprises

### 1. Un correctif de fraîcheur n'est pas un correctif de portée

Le réflexe était de figer la base PARTOUT. **Le témoin existant l'a dit avant
moi** : son doc-comment explique que la base est la branche CIBLE *vivante*
parce que c'est elle qui attrape `reuses-baseline` — deux CONTENUS publiés sous
un même numéro de version, le défaut sérieux de la famille. Geler la base au SHA
d'ouverture d'une PR le manquerait dès qu'un pack est publié pendant la vie de
cette PR.

> **Le défaut n'était pas « lire la branche vivante » mais « la lire là où le
> commit testé est déjà derrière elle ».** Avant d'arranger une base, une
> fenêtre, un cache ou une borne, demander **ce que sa forme actuelle
> ATTRAPE** — un correctif de FRAÎCHEUR qui déborde sur la PORTÉE échange un
> faux positif bruyant contre un faux négatif silencieux, et c'est le mauvais
> côté du marché.

La moitié « PR » n'est donc PAS corrigée, et la raison est écrite sur place.

### 2. Un témoin de FORME ne garde pas ce que le site RÉPOND

Les deux témoins voisins gèlent la forme de l'étape de workflow. Ils sont
nécessaires — ils sont **tombés** au changement, à la ligne près où ils gelaient
l'ancienne forme, ce qui est le couplage voulu — et ils ne suffisent pas : une
étape parfaitement formée appelant un résolveur qui rend toujours la branche
rejouerait le défaut sans faire rougir personne.

D'où un troisième témoin, sur ce que le résolveur RÉPOND. **Et c'est lui qui a
trouvé un défaut de mon propre premier jet** : il passait `origin/<branche>` à
`git fetch`, qui n'est pas un nom de branche. Au-delà, une BRANCHE se
va-chercher par un **refspec explicite**, le checkout d'un job restreignant
`remote.origin.fetch` à la seule branche extraite — `git fetch origin main` ne
pose donc PAS `refs/remotes/origin/main`, et on lirait une référence que le fetch
n'a pas écrite.

### 3. Un résolveur de base refuse plutôt que de rendre une base muette

Sans SHA ni branche, le site jette. Une base non résoluble rend
`baseline === null`, donc **0 violation en silence** : un cliquet vert par
absence de mesure, c'est-à-dire exactement ce qu'un cliquet existe pour ne pas
être.

## Gates

- `bash -n` sur le site (shellcheck absent du conteneur).
- `packages/shared/__tests__/ci/` : **247 témoins** verts, dont les deux témoins
  de workflow mis à jour et le témoin neuf du site.
- `sticker-pack-version-ratchet.test.ts` vert ; `check-verdict-planifie.mjs`
  vert ; `repo-scripts-testpathpatterns-guard` vert.
- **7 témoins neufs** sur le site, jouables hors réseau.
- **ROUGE PROUVÉ quatre fois**, chaque mutation faisant tomber exactement les
  siennes : le résolveur rend toujours la branche ⇒ les 2 témoins du SHA ; une
  base absente retombe en silence sur `dev` ⇒ le témoin du refus ; l'étape
  n'appelle plus le site unique ⇒ les 2 témoins de forme ; `BASE_SHA` retiré des
  étapes ⇒ les 2 témoins de la poussée.

## Ce qui reste, nommé

- **#23762** — un pack qui quitte le registre orpheline sa couverture, parce que
  `retained.json` ne retient que des manifestes. C'est l'autre moitié de ce qui a
  rendu `dev` rouge aujourd'hui, et elle est structurelle.
- **#23754** — la suite `packages/shared` rend 84 rouges sous le bun des
  conteneurs et un seul sous celui que la CI épingle.
