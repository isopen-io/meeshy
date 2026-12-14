# Cycle 292 — le balayage des cliquets transverses couvre les trois zones (#23778)

## D'où vient ce lot

Du cycle 291 (#23775), dont la portée était la passerelle et qui a chiffré ce
qui restait dehors. L'issue a été écrite en livrant 291, avec sa mesure
d'entrée — et la mesure d'entrée s'est révélée fausse dans un sens instructif.

## Les trois choses que ce lot a apprises

### 1. Ma propre mesure d'entrée était fausse, et le script l'a corrigée

L'issue annonçait « 18 / 502 pour `shared`, 43 / 1 591 pour `web` ». Le script
rend **45 / 506** et **72 / 3 228**.

Deux causes, toutes deux de mesure et non de dépôt :

- **le total du web** — 1 591 contre 3 228 : la mesure d'entrée passait ses
  motifs `**` au SHELL, qui les a développés autrement que `git ls-files` ; le
  script les lui passe en arguments et laisse git les résoudre ;
- **les cliquets dérivés** — 18 → 45 et 43 → 72 : la mesure d'entrée n'appliquait
  que la regex, pas le **suivi des imports d'un cran**, qui est la moitié
  intéressante de la dérivation de 291.

> **Une mesure d'entrée écrite à la main dans une issue n'est pas l'instrument
> qu'elle anticipe.** Elle sert à dire l'ORDRE DE GRANDEUR — « quelques dizaines,
> pas des centaines » — et c'était juste. La citer comme un chiffre serait
> l'erreur ; la comparer à ce que l'instrument rend est le rendement du lot.

### 2. La dérivation est la MÊME dans les trois zones, et c'est mesuré

L'issue demandait de MESURER plutôt que de recopier, en anticipant qu'un test du
web inventorie peut-être par `Bun.file` ou `import.meta.glob`. Mesuré : **oui,
mais pour UN SEUL cliquet** — `src/routes/admin-catalog-loading.test.ts`, le seul
du dépôt que ces signaux attrapent et que la regex d'origine ratait.

Il est dans l'inventaire du web **pour cette raison précise** : sans lui, retirer
ces signaux ne ferait tomber aucun témoin, et l'ajout serait une décoration.
Prouvé — la mutation le fait tomber, et lui seul.

### 3. Il y a DEUX familles de cliquet transverse, et le dépôt a déjà l'instrument de l'autre

Trouvé en vérifiant que les cliquets que le `CLAUDE.md` cite sont bien dérivés.
Trois ne le sont pas, et ce n'est pas un trou :

| cliquet | ce qu'il lit |
|---|---|
| `shared/__tests__/ci/redis-server-installed-where-the-gateway-suite-runs` | le workflow de CI |
| `web/src/lib/game/ios-catalog-parity` | les catalogues d'iOS |
| `web/scripts/brand-assets` | les actifs de marque |

Ils ne lisent pas leur zone, ils lisent AILLEURS — et c'est exactement ce que
`voie-parite.mjs` (#12558) relève, mieux, sa regex nommant les racines hors zone
zone par zone.

> **Un cliquet transverse l'est de DEUX façons : parce qu'il INVENTORIE sa zone,
> ou parce qu'il LIT HORS d'elle.** Aucun des deux instruments ne subsume
> l'autre. Les composer ici doublerait la voie de parité, qui est déjà le PREMIER
> job de la CI : la commande NOMME l'autre en finissant.

**Et le premier jet de ce pointeur MENTAIT** : il renvoyait vers
`voie-parite.mjs --liste shared`, une zone que cet outil ne connaît pas (il n'a
que `web` et `gateway`). Corrigé — et le dire est plus utile que de renvoyer à
vide : **pour `shared`, la seconde famille n'a AUCUN instrument**, ce qui est en
soi le renseignement.

## Gates

- `--self-test` : VERT sur les **trois zones** —
  gateway **225 / 3 546** (6,3 %), shared **45 / 506** (8,9 %),
  web **72 / 3 228** (2,2 %). L'heuristique trie partout.
- Les trois lanceurs, joués bout en bout :
  `shared` **45 suites / 836 témoins** verts en 41 s (vitest) ·
  `web` **72 suites / 1 018 témoins** verts en 57 s (bun test) ·
  `gateway` 225 suites / 2 038 témoins, code **3** (verdict partiel, binaires).
- `claude-md-paths-exist-guard` : 11 témoins verts.
- **ROUGE PROUVÉ sept fois au total sur la commande** (cinq au cycle 291, deux
  ici) : les signaux bun/vite quittent le discriminant ⇒ `admin-catalog-loading`,
  **et lui seul** · la zone `shared` ne voit plus aucun fichier ⇒ ses trois
  entrées d'inventaire.

## Ce qui reste, nommé

- **La seconde famille n'a pas d'instrument pour `shared`.** Écrit dans la
  commande et dans le `CLAUDE.md` ; étendre `voie-parite.mjs` à cette zone est un
  lot à lui, pas une ligne à ajouter — sa regex de racines hors zone se MESURE.
- **Une zone n'est pas close sur elle-même** : `shared-file-size-budget` vit dans
  les tests de la passerelle et mesure `packages/shared`.
- **#23763** (découpage d'`AuthHandler.ts`) et **#23768** (gel de la CI des PR)
  restent ouvertes.
