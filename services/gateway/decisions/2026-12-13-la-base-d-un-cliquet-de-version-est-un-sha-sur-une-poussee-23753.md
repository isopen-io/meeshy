## La base d'un cliquet de version est un SHA sur une poussée, une branche sur une PR (#23753)

### Le fait, mesuré

Les deux cliquets de version des packs (#10278 cadres, #23144 stickers) allaient chercher leur base **au moment où ils tournaient** :

```yaml
env:
  BASE_BRANCH: ${{ github.base_ref || github.ref_name }}
run: |
  git fetch --no-tags --depth=1 origin "$BASE_BRANCH"
  bun run sticker-packs:check-versions -- --baseline "origin/$BASE_BRANCH"
```

Sur une **POUSSÉE vers `dev`**, `github.base_ref` est vide, donc `BASE_BRANCH` vaut `dev` : le commit poussé se comparait à `origin/dev` **tel qu'il était à l'instant du `fetch`**, et non tel qu'il était au commit testé. La cadence de fusion de ce dépôt étant de quelques minutes, la base avait presque toujours avancé entre les deux.

Reproduit hors CI, sur un export du commit `f29865c9` :

| base | violations |
|---|---|
| `0c6dbf89` — la branche relue, quatre commits en avance | **13** |
| `faa17fa8` — le SHA d'avant la poussée | **0** |
| `faa17fa8` + `--mutate lower-version` | **62**, sortie 1 (la preuve tient) |

Les treize sont des `below-baseline` / `reuses-baseline` que l'avance de la base fabrique, et leurs messages le disent : « meeshy-instants-fetes@1, **que la base sert**, n'est plus servi à l'octet ». Le commit testé se voyait reprocher de ne pas servir des packs publiés **après** lui.

### Pourquoi c'est plus qu'un faux positif

`Qualité TS` est un des premiers jobs qu'on regarde et `Verdict CI` l'agrège : **`dev` paraissait ROUGE alors que rien n'était cassé**, et `node scripts/ci/dev-verte.mjs` le rapportait fidèlement. C'est le piège de #21661 — « un verdict porte sur un SHA, pas sur une branche » — rejoué **à l'intérieur** d'un cliquet : ici c'est la BASE qui portait sur une branche quand elle devait porter sur un SHA.

Et un rouge dont personne ne peut dire s'il est le sien est un rouge qu'on apprend à ignorer (#23396).

### Ce qui est décidé

Le choix de la base a **trois branches**, et chacune porte sa raison — site unique : `scripts/ci/ratchet-baseline.sh`.

| événement | base | pourquoi |
|---|---|---|
| **POUSSÉE** | `github.event.before`, le SHA d'AVANT | relire la branche compare le commit à son propre FUTUR |
| **PULL REQUEST** | la branche CIBLE **VIVANTE** | c'est elle qui attrape `reuses-baseline` — deux CONTENUS sous un même numéro de version. Geler la base au SHA d'ouverture de la PR le manquerait dès qu'un pack est publié pendant la vie de la PR |
| **dispatch, planifié** | la branche courante | elle se compare à elle-même : no-op assumé, le cliquet y valant par sa confrontation à `retained.json`, qui ne dépend d'aucune base |

**La moitié « PR » n'est donc PAS corrigée, et c'est délibéré.** Le défaut n'était pas « lire la branche vivante » mais « la lire là où le commit testé est déjà derrière elle ». La raison de #10278 — la base est la branche CIBLE, jamais `dev` en dur, sans quoi une PR de correctif vers `main` rendrait `below-baseline` sur un dépôt correct — reste intacte et gardée.

> **Un correctif de fraîcheur n'est pas un correctif de portée.** Avant d'« arranger » une base, demander ce que sa forme actuelle ATTRAPE : ici la lecture vivante attrape le défaut le plus sérieux de la famille, et la remplacer partout l'aurait perdu.

### Deux points de forme, payés en écrivant le lot

- **Une BRANCHE se va-chercher par un refspec EXPLICITE, jamais par son seul nom.** Le checkout d'un job restreint `remote.origin.fetch` à la seule branche extraite : `git fetch origin main` ne pose donc PAS `refs/remotes/origin/main`, et on lirait une référence que le fetch n'a pas écrite. Le premier jet du résolveur passait en plus `origin/<branche>` à `git fetch`, qui n'est pas un nom de branche — **c'est le témoin du site qui l'a attrapé**, pas une relecture.
- **Le résolveur REFUSE plutôt que de rendre une base muette.** Sans SHA ni branche, il jette : une base non résoluble rendrait `baseline === null`, donc **0 violation en silence**, c'est-à-dire un cliquet vert par absence de mesure.

### Preuve

Deux familles de témoins, dont aucune ne subsume l'autre :

- **la FORME de l'étape** — les deux témoins de workflow existants (`glory-frame-ratchet-baseline.test.ts`, `sticker-pack-version-ratchet.test.ts`) gelaient l'ancienne forme et sont **tombés** au changement, ce qui est le couplage voulu ; ils exigent désormais `BASE_SHA: ${{ github.event.before }}`, l'appel au site unique, et l'absence de `--baseline "origin/…`.
- **ce que le site RÉPOND** — `__tests__/ci/ratchet-baseline-choice.test.ts`, 7 témoins, jouables hors réseau. Une étape parfaitement formée appelant un résolveur qui rend toujours la branche rejouerait le défaut sans faire rougir personne.

Quatre mutations, chacune faisant tomber exactement les siennes :

| mutation | ce qui tombe |
|---|---|
| le résolveur rend toujours la branche (le défaut d'origine) | les 2 témoins du SHA |
| une base absente retombe en silence sur `dev` | le témoin du refus |
| l'étape n'appelle plus le site unique | les 2 témoins de forme |
| `BASE_SHA` retiré des étapes | les 2 témoins de la poussée |

Famille : #21661, #23396, #10278, #23144.
