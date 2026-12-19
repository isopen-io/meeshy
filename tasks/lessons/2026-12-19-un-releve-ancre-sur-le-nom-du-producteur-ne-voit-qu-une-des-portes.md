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
