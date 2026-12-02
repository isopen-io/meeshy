## Un balayage par FAMILLE ne voit pas un SITE qui déserte sa famille — et la propriété qu'il garde a l'air de l'impliquer

**Mesuré le 2026-11-29 (#20982).** `reflectCallReactionOnBubble` — le cinquième
transport des réactions de message — écrivait une vraie ligne `Reaction`, puis
émettait à la room de la conversation et **rien d'autre** : ni la file hors
ligne, ni la remontée de liste. Ses dépendances ne portaient même pas de file.
L'emoji posé pendant un appel était perdu pour toujours pour qui était hors
ligne à cet instant, et la conversation ne remontait chez personne alors que son
rang en base venait de bouger.

Le dépôt a un cliquet pour cette classe exacte : `unqueued-family-verdict-sweep`
(#20045), qui garde les familles d'événements émises HORS de la file. Il était
**vert**, et il ne pouvait pas être autre chose. Sa table est indexée par NOM
D'ÉVÉNEMENT, et son premier témoin refuse qu'on y déclare une famille que la
file sait déjà rejouer :

```ts
const queued = new Set<string>(Object.values(DRAINED_EVENT));
expect(Object.keys(UNQUEUED_FAMILY_VERDICT).filter((n) => queued.has(n))).toEqual([]);
```

`reaction:added` EST une famille enfilée. Donc elle ne peut pas figurer dans la
table, donc **aucun site qui la déserte ne peut y apparaître.**

> **La propriété gardée — « cette famille est enfilée » — est vraie, et elle
> n'implique pas celle qu'on croit lire : « chaque producteur de cette famille
> enfile ».** C'est la forme jumelle, du côté de l'INSTRUMENT, de « une règle
> qu'il faut retaper à chaque site est une règle qu'un site finira par ne pas
> avoir ». La règle au niveau de la famille est tenue ; le défaut est au niveau
> du site, et l'instrument n'a pas de prise à ce niveau-là.

### Ce qu'il faut demander à un cliquet avant de s'y fier

Pas « est-il vert ? » ni même « que garde-t-il ? », mais : **à quel GRAIN
garde-t-il, et le défaut que je cherche vit-il à ce grain ?** Un cliquet indexé
par famille, par route, par type, par fichier ferme sa classe *dans la langue de
son index* — et laisse dehors tout ce qui se décline un cran plus fin. C'est la
leçon 261 (« une énumération ferme une classe dans la langue où on l'a énoncée »)
portée des inventaires de code aux inventaires de garde.

Le remède n'est pas un cliquet plus gros, c'est un cliquet qui pose la question
par l'autre bout. Celui du lot gèle **QUI nomme** `SERVER_EVENTS.REACTION_ADDED`
/ `REACTION_REMOVED` dans les sources de production — deux transports et deux
contrats, chacun avec sa raison écrite — plus un témoin que l'inventaire n'a pas
POURRI (fichier renommé, émission déplacée : une entrée morte rend le cliquet
plus permissif en silence) et un témoin de corpus (un balayage qui rend `[]` ne
doit pas passer au vert). Mesuré : rajouter une émission nue dans un sixième
site le fait rougir.

### Corollaire sur l'ABSENCE comme symptôme

L'autre moitié du défaut vaut d'être dite parce qu'elle change la gravité :
`offlineParticipantQueue` fait `continue` sur une clé exclue. **Une entrée
absente n'est donc pas un report, c'est un néant** — rien ne la rejouera, aucune
reconnexion ne la retrouvera, aucun journal ne la nommera. Un canal de remise
dont le mode d'échec est « rien n'a été créé » ne laisse aucune trace à mesurer
après coup : il ne se trouve qu'en regardant le SITE, jamais les données.
