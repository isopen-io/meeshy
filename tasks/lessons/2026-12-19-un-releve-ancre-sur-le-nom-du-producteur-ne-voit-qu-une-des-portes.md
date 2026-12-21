## Un relevé ancré sur le NOM DU PRODUCTEUR ne voit qu'une des portes

**Date** : 2026-12-19 · **Lot** : #24770 · **Mesuré** : 9 annoncés, 28 trouvés.

### Ce qui s'est passé

L'issue #24770 portait un relevé exemplaire : une commande, une date, un SHA.

```
grep -rnE "sendInternalError\(reply, *error\.message" services/gateway/src | grep -v __tests__
# rend 9 sites, mesuré le 2026-12-19 sur b1ac005af
```

Le chiffre était juste. **La propriété qu'il prétendait mesurer en comptait
vingt-huit**, et les dix-neuf manquants ne se cachaient nulle part : ils
étaient dans les mêmes fichiers, souvent dans le même `catch`.

| ce qui manquait | combien | pourquoi le relevé ne pouvait pas le voir |
|---|---|---|
| `error instanceof Error ? error.message : '…'` | 4 | l'ancre `reply, *error\.message` ne colle pas — et cette forme a l'air GARDÉE |
| `const errorMessage = …` puis `sendInternalError(reply, errorMessage)` | 2 | aucun grep ancré sur le site d'APPEL ne traverse une variable |
| le canal `message` de l'enveloppe | 11 | l'ancre nomme le 2ᵉ argument ; `{ message: … }` est le 3ᵉ |
| `reply.status(500).send({ … })` à la main | 2 | ne passe par AUCUN producteur, donc par aucun nom |
| l'échange `isDev ? err.message : '…'` | 2 | le nom du producteur y est, le motif d'ancrage non |

### La leçon

Un relevé s'ancre sur ce qu'on sait déjà nommer. Ici, l'ancre était le NOM DU
PRODUCTEUR (`sendInternalError`) — et le nom d'un producteur ne dit ni combien
de CHAMPS il remplit, ni combien d'autres portes mènent au même endroit.

> **Avant de croire un relevé, demander de quoi son ANCRE est le nom.** Le nom
> d'une fonction ne borne ni sa surface de sortie, ni ses concurrents. La
> question n'est pas « ce compte est-il exact ? » — il l'était — mais
> **« qu'est-ce qui produit le même effet SANS porter ce nom ? »**.

C'est la leçon 261 (une énumération porte deux affirmations) appliquée non à une
liste de sites mais à la COMMANDE qui l'a produite. Et c'est la leçon 275 (une
protection se mesure sur tout ce que la charge TRANSPORTE) appliquée au relevé
plutôt qu'au correctif : `errorResponseSchema` déclare `error` ET `message`, et
onze fuites sur vingt-huit voyageaient par le second — dont une sous un `error`
parfaitement fixe (`'METADATA_FETCH_FAILED'`), c'est-à-dire sous l'apparence
d'un site déjà corrigé.

### Le remède, et sa polarité

Le cliquet qui remplace le relevé ne cherche pas les formes fautives : il exige
une forme SÛRE — un littéral de chaîne, ou un gabarit sans interpolation — et
**rapporte tout le reste, y compris ce qui est sûr.** Une liste noire de formes
fautives aurait porté exactement la seconde affirmation que ce relevé a payée.

Corollaire de polarité, celui qui rend la liste blanche praticable : elle échoue
en rapportant TROP, jamais trop peu. Les quinze sites qu'elle publie sans savoir
les juger portent chacun leur résolution écrite — et aucun ne porte d'issue,
parce qu'un inventaire de RÔLES et un report de DETTE ne sont pas la même
phrase.

### Et le lot a trouvé sa propre limite en l'écrivant

Le premier jet du cliquet énumérait « les DEUX producteurs de 500 du paquet ».
C'était une énumération, donc elle portait sa seconde affirmation — fausse : la
troisième porte est un `reply.status(500).send({…})` écrit à la main, et elle
portait deux fuites dont celle du valideur PARTAGÉ par des dizaines de routes.
Elle a été trouvée en posant au relevé du cliquet la question que le cliquet
existe pour poser aux autres.

> **Écrire une règle ne l'applique pas au lot qui l'écrit.** La relire contre
> son propre diff est une étape, pas une évidence.

### Corollaire payé dans le même lot : une mutation qui n'a pas été appliquée rend le même vert qu'une garde qui ne tombe pas

En ouvrant le suivi #24801, il fallait prouver que le cliquet reste VERT quand on
injecte la fuite chez l'APPELANT d'une garde partagée — la limite écrite de ce
cliquet. La première tentative a copié la chaîne à muter de travers : le `sed`
n'a rien remplacé, et la suite a rendu **✓ vert**.

C'est-à-dire exactement ce que la mutation RÉUSSIE devait rendre. Le verdict
attendu et le verdict d'une mesure qui n'a pas eu lieu étaient le même caractère.

> **Vérifier que le fichier a CHANGÉ fait partie de la mesure, pas de
> l'hygiène.** C'est la forme #21126 — *une suite sautée est verte* — appliquée
> non au lancement d'une suite mais à l'ARMEMENT de ce qu'elle doit voir : quand
> le résultat attendu est un vert, rien dans la sortie ne distingue la preuve de
> l'absence de preuve. La seule parade est de faire ÉCHOUER bruyamment
> l'application de la mutation (ici un `assert` sur le compte d'occurrences), et
> de lire cet échec avant de lire le verdict.

Le cas est plus discret que celui d'une mutation attendue ROUGE, où un vert
inattendu alerte de lui-même. Devant une mutation dont le verdict attendu est le
vert, l'ordre de lecture s'inverse : d'abord « ai-je muté ? », ensuite « qu'a
rendu la suite ? ».


### La même erreur, trois fois dans un seul lot — et la troisième par la porte d'à côté

Ce n'est pas la forme du relevé qui a récidivé, c'est le RÉFLEXE : ancrer la
question sur l'endroit où je regardais plutôt que sur la propriété.

| # | la question que j'ai posée | la question juste | ce que ça a coûté |
|---|---|---|---|
| 1 | « quels sites citent `sendInternalError(reply, error.message` ? » | « qu'est-ce qui sert le texte d'une exception sous un 500 ? » | 19 sites sur 28 |
| 2 | « quels TÉMOINS DE ROUTE gèlent la fuite ? » | « quel témoin, où qu'il soit, gèle la fuite ? » | 2 témoins, dans la suite d'un valideur que des routes MONTENT |
| 3 | « ce chemin journalise-t-il ? » | « que CONTIENT ce qu'il journalise ? » | 12 lignes qui écrivaient « {} », dont 6 que j'avais retirées EN INVOQUANT leur existence |

La troisième est la plus instructive, parce qu'elle s'est produite **dans un
commit qui corrigeait la deuxième**. J'avais retiré une ligne de journal en
écrivant que « les six appelants journalisent déjà » : ils appellent bien
`logger.error(…, error)`, et ce qu'ils écrivent est `{}`, `JSON.stringify` d'une
Error ne rendant ni `message` ni `stack`.

> **Une ligne de journal qui s'EXÉCUTE n'est pas une ligne de journal qui DIT
> quelque chose.** Et plus généralement : quand un correctif retire une
> information d'un endroit en s'appuyant sur sa présence ailleurs, l'« ailleurs »
> se LIT, il ne se constate pas. Vérifier qu'un appel existe coûte une seconde ;
> vérifier ce qu'il produit coûte une commande — et seule la seconde répond.

### Et l'audit adversarial a trouvé ce que la règle du dépôt disait déjà

La fuite la plus grave du lot n'était pas subtile : `routes/voice/translation.ts`
porte la JUMELLE EXACTE de l'`errorResponse` que je venais de corriger dans
`routes/voice/analysis.ts` — même nom, même rôle, même branche, répertoire
voisin — et elle servait `error.message` à cinq routes authentifiées. Le
`CLAUDE.md` porte la question qui l'attrape, en titre de section : *« Cette
entité a-t-elle une JUMELLE ? »*.

Je ne l'ai pas posée, et mon cliquet ne pouvait pas la poser à ma place : il
absolvait ce site par un trou de regex. **Un cliquet n'est pas un substitut aux
questions du dépôt — il garde ce qu'il sait voir**, et ce qu'il ne sait pas voir
est exactement ce qu'on doit encore demander à la main.
