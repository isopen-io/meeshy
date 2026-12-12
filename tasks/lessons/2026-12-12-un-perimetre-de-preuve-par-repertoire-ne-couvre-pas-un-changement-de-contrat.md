## Un périmètre de preuve par RÉPERTOIRE ne couvre pas un changement de CONTRAT (2026-12-12, #23409)

### Ce qui s'est passé

Le lot #23409 change deux choses que **seuls des doubles de test** portent :

- le type de `ContentCaptureDeps['mayRead']` — forme unitaire
  (`Promise<boolean>`) → forme ensembliste (`Promise<ReadonlySet<string>>`) ;
- la méthode Prisma de l'entrée d'écran — `findFirst` → `findMany`.

J'ai prouvé le lot sur **six périmètres**, choisis parce que c'étaient les
répertoires que j'avais édités ou qui les voisinent : `src/services/messaging`,
`src/socketio/utils`, `unit/services/messaging`, `services/conversations`,
`routes/conversations`, `__tests__/security`. **140 suites, 2 745 témoins
verts**, plus `tsc --noEmit` à 0. J'ai écrit ces chiffres dans le commit, la PR
et l'issue.

**Les deux suites qui portent ces doubles ne sont dans aucun des six.** Elles
vivent dans `src/socketio/handlers/__tests__/` et `src/__tests__/unit/routes/`,
et ce sont les SEULES qui prouvent que la chaîne entière écrit un avis **sur
chacun des deux transports** (socket nominal + repli REST). L'audit adversarial
les a lancées : **4 rouges**, et les deux transports rendaient un ack de SUCCÈS
avec zéro avis.

### La leçon

> **Le périmètre d'un lot qui change un CONTRAT se relève sur le contrat, pas
> sur les répertoires qu'on a édités.** Un double vit là où vit son APPELANT,
> jamais là où vit le type qu'il double — et c'est précisément pourquoi un
> périmètre géographique le rate.

La commande juste, pour ce lot :

```bash
grep -rl "ContentCapture\|messages-capture\|capture-detected" --include=*.test.ts src   # 11 fichiers
```

La forme générale, à jouer avant de citer un chiffre de suites : **chercher le
NOM du contrat qui change** (le type, la méthode, la constante, l'événement) à
travers tous les tests, pas les chemins qu'on vient de toucher.

### Pourquoi `tsc` ne protège pas ici, et pourquoi je l'ai cru

`tsconfig.json` exclut `src/**/__tests__/**` et `src/**/*.test.ts`. Le seul
typecheck des tests est le cliquet #6160, qui **muselle `TS2322`, `TS2339`,
`TS2345` et `TS2740`** — exactement les codes qu'un `async () => true` rendu
contre `Promise<ReadonlySet<string>>` produirait.

Le dépôt écrit déjà cette règle, mot pour mot : « Avant d'écrire *`tsc` le
prouve* d'un fichier de test, vérifier que le `tsconfig` invoqué le LIT. » Je
l'ai lue en travaillant sur ce fichier, et j'ai quand même mis « `tsc --noEmit` |
0 » dans ma table de preuve, à côté de chiffres de suites qui ne couvraient pas
les doubles. **Écrire une règle, ou la lire, ne l'applique pas au lot qui la
cite** — le dépôt porte déjà cette observation ailleurs, et elle vaut ici.

### Le vrai danger n'était pas le rouge : c'était son DÉGUISEMENT

Un `TypeError` dans le relevé de preuve (`readable.has is not a function`) était
avalé par le `catch` de `readEvidence`, qui rend « aucune preuve ». Le défaut ne
se présentait donc pas comme une erreur mais comme **« rien à annoncer »** : ack
vert, HTTP 200, liste vide. Les quatre témoins ne sont tombés que parce qu'ils
assertaient la LISTE ; un témoin qui n'eût asserté que le succès serait resté
vert.

Et le doc-comment de la fonction affirmait « une erreur de programmation
remonte » — faux, puisque le `catch` attrapait tout. Le lot fait désormais
remonter `TypeError`, `ReferenceError`, `RangeError` et `SyntaxError`, et un
témoin le garde : *un défaut du langage remonte au lieu de se déguiser en « rien
à annoncer »*.

> **Un `catch` large sur un chemin qui peut rendre « rien » transforme tout
> défaut en résultat vide plausible.** Sur un chemin qui ANNONCE quelque chose à
> une victime, le résultat vide est le pire déguisement possible : il est
> indiscernable du cas nominal.

### Règle pour la suite

1. Un lot qui change un type de dépendance ou une méthode de persistance relève
   son périmètre par `grep -rl` sur le NOM du contrat, à travers `src` entier.
2. Ne jamais citer « `tsc` le prouve » d'un fichier que le `tsconfig` n'ouvre
   pas — et sur ce dépôt, il n'ouvre aucun test.
3. Devant un `catch` qui rend une valeur VIDE légitime, demander : *un bug
   ressemblerait-il à ce vide ?* Si oui, faire remonter les défauts du langage.
