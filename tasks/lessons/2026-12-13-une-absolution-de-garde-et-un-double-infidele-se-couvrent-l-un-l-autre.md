## Une absolution de garde et un double infidèle se couvrent l'un l'autre (2026-12-13, #23627)

La garde des négations (#8309) interdit depuis deux mois qu'un filtre `NOT`
écarte en silence les documents où la clé est ABSENTE. Elle avait une
échappatoire, écrite dans sa règle 1 :

> Une LISTE lue sous `NOT` porte `@default([])` ⇒ le site est certifié.

La prémisse est que le défaut du schéma prouve que la clé est là. La production
l'a mesurée fausse à l'occasion de #22268 : `@default([])` pose la liste vide sur
les lignes **neuves**, et rien sur celles qui **précèdent** la colonne — 796 des
1 214 `CallSession` n'avaient pas `invitedUserIds` malgré son défaut. Le schéma
du dépôt l'écrit même noir sur blanc d'une autre liste : `GameSeason.creditedSteps`
est « absent d'une saison d'avant le sceau ».

Cinq sites étaient absous par cette règle. Un seul l'était pour une raison juste.

### Ce que l'absolution cachait

`SeasonService.claim` réclame une étape de saison par un compare-and-swap :

```ts
const claimed = await prisma.gameSeason.updateMany({
  where: { userId, number: season, NOT: { claimedSteps: { has: step } } },
  data: { claimedSteps: { push: step } },
});
if (claimed.count === 0) return this.alreadyClaimed(...);
```

Sur une saison **sans** la clé, la négation n'apparie rien, donc le compte vaut
zéro, donc le service répond « déjà réclamée » — et la récompense est perdue
**pour toujours**, chaque nouvelle tentative repassant par le même compte à zéro.
Le joueur voit une étape atteinte qu'il ne peut pas réclamer, sans message
d'erreur : la réponse est un succès.

### La seconde absolution, qui rendait la première invisible

Le faux client Prisma du jeu (`services/game/__tests__/fakeGameDb.ts`)
implémentait `NOT` par une négation **logique** :

```ts
if (key === 'NOT') return !matches(row, expected as Where);
```

Sur une ligne sans la clé, `{ claimedSteps: { has: 3 } }` est faux, donc la
négation rendait **vrai**, donc la ligne appariait : le faux disait l'INVERSE du
connecteur. Aucun témoin de ce fichier ne pouvait tomber sur ce défaut, et son
en-tête annonçait pourtant, depuis l'origine :

> « … une transaction s'annule en bloc, `NOT`/absence ne s'inventent pas. »

La loi juste existait à vingt fichiers de là, dans le double PARTAGÉ
(`__tests__/helpers/mongo-where.ts` § `matchesNot`), avec sa mesure contre
`mongo:8` en doc-comment — et elle citait même, nommément, le site de
publication que ce lot a fini par juger.

### Ce qu'il faut en retenir

**Deux absolutions indépendantes peuvent se poser sur le même site, et aucune ne
sait que l'autre existe.** L'une dit « ce site est conforme » (la règle de la
garde) ; l'autre dit « ce site est testé » (le double). Elles ne se contredisent
pas : elles s'additionnent, et le site qu'elles couvrent ensemble est le plus
silencieux du dépôt.

Trois questions, et la troisième est celle qui manquait :

1. *Cette règle certifie-t-elle sur une PREUVE ou sur une PRÉMISSE ?* Une
   justification qui tient à un attribut de schéma, à un nom de champ ou à un
   type n'a pas été relue, parce qu'elle ne ressemble pas à un inventaire.
2. *Qui AUTORISE ce que cette clause rend ?* — la question d'aval, déjà au
   dépôt. Elle a classé deux des cinq sites : leur exclusion est reprise trois
   lignes plus bas, et c'est l'aval, pas la clause, qui tient la règle.
3. **Le double qui rendrait ce défaut visible dit-il la même chose que la
   base ?** Un double qui se trompe dans le sens PERMISSIF ne rougit jamais, et
   son erreur a exactement la forme d'une absence de défaut.

Et un corollaire de rédaction, qui s'est vérifié deux fois dans ce lot : **une
phrase d'en-tête qui AFFIRME une fidélité est une affirmation, pas une garantie.**
Celle du faux disait « `NOT`/absence ne s'inventent pas » au-dessus d'un code qui
les inventait ; celle de la garde disait « naît vide » d'une population dont la
majorité ne naissait pas. Les deux se lisaient comme une raison de ne pas
regarder.

### Ce que le lot a livré

- La règle 1 est remplacée par un JUGEMENT par site (`NEGATIONS_DE_LISTE`), à
  deux verdicts qui ne disent pas la même phrase — `voulue` (l'exclusion est
  juste, et la raison dit si c'est l'absence qui le veut ou un aval qui la
  reprend) et `reprise` (c'est un défaut qu'aucune clause ne ferme ; l'entrée
  porte son issue). Confondre les deux dans un inventaire unique transformerait
  la dette en autorisation.
- `@default([])` reste RELEVÉ — chaque jugement le déclare et un témoin le
  confronte au schéma dans les deux sens — mais il n'absout plus rien.
- Le `NOT` du faux du jeu mire la loi partagée ; trois témoins le prouvent.
- La réclamation d'étape départage son compte à zéro par une lecture-écriture en
  transaction, la forme que le sceau du crédit employait déjà dans le même
  fichier pour la même raison.
- La PORTÉE de la garde est devenue un témoin : l'agent, seconde racine à
  instancier un client Prisma, ne porte aucune clause `NOT:`, et le jour où il en
  porte une, la garde le dira au lieu de laisser le commentaire vieillir.
- Le seul site sans remède de clause — le filtre du fil des publications — a son
  issue (#23678) et sa migration, dont la passe à blanc est aussi la mesure.
