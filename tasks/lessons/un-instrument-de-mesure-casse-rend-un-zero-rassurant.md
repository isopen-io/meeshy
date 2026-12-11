## Un instrument de mesure cassé rend un ZÉRO, et un zéro ne pose aucune question (cycle 245, #23383)

**Mesuré le 2026-12-11, cycle 245 (#23383).** Pour trouver les deux erreurs de
typecheck qui faisaient dépasser le plafond du cliquet #6160, j'ai rejoué sa
commande à la main et filtré sa sortie :

```bash
tsc -p tsconfig.test.json --noEmit --pretty false 2>&1 \
  | grep -E "^src/.+\(\d+,\d+\): error TS" \
  | grep -vE "error (TS2322|TS2339|TS2345|TS2740)" > nonmute.txt
# COUNT=0
```

**`COUNT=0`.** Le cliquet, lui, mesurait 78 pour un plafond de 76.

La cause n'est pas dans le dépôt : **`\d` n'existe pas dans une expression
régulière POSIX étendue.** `grep -E` ne connaît que `[0-9]`. Le cliquet, qui
lit la même sortie avec une regex JavaScript, matche ; ma commande ne matchait
rien. Le même filtre réécrit `\([0-9]+,[0-9]+\)` rend 78, puis 76 après le
correctif.

Ce qui rend ce défaut cher n'est pas la minute perdue, c'est la CONCLUSION
qu'un zéro invite à tirer : *il n'y a pas d'erreur non muette, donc le rouge de
la CI vient d'ailleurs.* Un filtre qui ne matche rien et un corpus qui ne
contient rien rendent **le même chiffre**, et seul le second est une
information.

> **Le dépôt a déjà cette leçon, pour les artefacts : « un rouge pose une
> question, un vert n'en pose aucune » (§ *Local Test Parity* du `CLAUDE.md`
> racine). Elle vaut identiquement de l'INSTRUMENT qu'on fabrique pour mesurer.**
> Un artefact périmé rend un vert qu'on ne vérifie pas ; un filtre cassé rend un
> zéro qu'on ne vérifie pas. Même forme, même remède.

### Le remède : borner la mesure par sa propre non-vacuité

C'est exactement ce que le cliquet #6160 fait, et qu'il ÉCRIT :

```ts
it('la commande voit bien un corpus substantiel — sinon une mesure vide passerait au vert', () => {
  const totalErreurs = (sortie.match(/error TS\d+/g) ?? []).length;
  expect(totalErreurs).toBeGreaterThan(1000);
});
```

Une mesure filtrée se livre donc avec son TOTAL non filtré à côté. `TOTAL=19885`
et `NONMUTE=0` se contredisent à voix haute ; `NONMUTE=0` seul se lit comme une
bonne nouvelle.

**La règle praticable, en une ligne de plus dans la commande** : imprimer le
compte AVANT filtrage avec le compte après.

```bash
echo "TOTAL=$(grep -c 'error TS' brut.txt)  NONMUTE=$(wc -l < filtre.txt)"
```

### Et une SEPTIÈME espèce de rouge d'environnement, trouvée au même endroit

Le § *Local Test Parity* du `CLAUDE.md` racine recense les rouges qui
n'appartiennent pas au dépôt : artefacts périmés (trois lignes), binaires
système absents, runner de bun différent. En voici une de plus, mesurée le même
jour.

`tsc -p tsconfig.test.json` demande **≈ 4,4 Go** (le doc-comment du cliquet le
chiffre). Lancé parmi trois suites en parallèle sur un conteneur de 15 Go, il
meurt sans écrire une ligne, et ce qui tombe n'est pas la mesure mais **la garde
de non-vacuité du cliquet lui-même** :

```
la commande voit bien un corpus substantiel — sinon une mesure vide passerait au vert
    Expected: > 1000
    Received:   0
```

Rejoué SEUL (`npx jest -i <la suite>`) : **2/2 verts.** Le discriminant est donc
la concurrence, pas l'arbre — et le symptôme est le plus déroutant de la
famille, parce qu'il accuse l'instrument et non la mesure.

> **Un cliquet qui borne sa propre vacuité rend, sous contrainte mémoire, un
> rouge qui RESSEMBLE à un dépôt cassé.** Avant de le croire, le rejouer seul.
> Et c'est la preuve que la borne de non-vacuité valait son prix : sans elle, ce
> run aurait rendu « 0 erreur non muette ≤ 76 », VERT, pour la pire des raisons.

### Les trois questions à poser

1. **À une mesure qu'on vient de fabriquer** : *si mon instrument était cassé,
   rendrait-il un chiffre distinguable de celui-ci ?* Si la réponse est non, la
   mesure n'en est pas une.
2. **À un rouge qui accuse l'instrument et non le sujet** : *combien de choses
   tournaient à côté ?*

3. **À un « CI check failed » qui arrive sur une PR dont on vient de pousser** :
   *la conclusion du RUN est-elle `cancelled` ?* Ce cycle a reçu trois faux
   rouges de cette forme, pour avoir dispatché `ci.yml` après CHAQUE poussée —
   exactement la faute que
   `lessons/un-verdict-agrege-en-if-always-ne-distingue-pas-non-reussi-de-non-eu-lieu.md`
   (cycle 230, #21538) avait déjà consignée, avec sa règle : **pousser tout, puis
   dispatcher UNE fois.** Elle était écrite ; je ne l'ai pas récitée. C'est la
   même leçon qu'ici d'un cran plus haut — un rouge d'instrument ressemble à un
   rouge de sujet, dans les deux sens.
