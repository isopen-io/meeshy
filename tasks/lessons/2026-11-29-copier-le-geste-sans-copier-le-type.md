## Copier le GESTE d'une règle sans copier son TYPE (#20846)

### Le fait

Un lot avait besoin du prédicat « cette cible d'émission sait-elle exclure ? ».
La forme juste existait, à deux fichiers de là, dans l'unité sœur :

```ts
type ExceptingTarget = ServerEmitTarget & { except(rooms: string[]): ServerEmitTarget };
const canExcept = (target: ServerEmitTarget): target is ExceptingTarget => …
```

Ce qui a été écrit :

```ts
): target is { except(rooms: string[]): { emit(event: string, payload: unknown): unknown } } =>
```

Le GESTE est le bon — un prédicat de type, au même endroit du flux, pour la même
raison. Le TYPE est celui que le dépôt a consolidé **huit fois** : la signature
abrégée `emit(event: string, …)`, qui n'est vérifiée par rien. Et il est obtenu
ici par une **assertion de type**, c'est-à-dire la forme la plus discrète, qui ne
crée aucun type nommé qu'on puisse chercher.

### Pourquoi c'est une forme à part, et pas de la distraction

Quand on reprend une mécanique chez un voisin, l'attention va à **ce qu'elle
fait** — l'ordre des appels, la condition, le repli. Le type d'arrivée, lui,
ressemble à du détail de notation : on le retape « au plus court », et au plus
court veut dire exactement la forme que la règle interdit.

> La question à poser en reprenant une mécanique n'est pas seulement *« fait-elle
> la bonne chose ? »* mais **« d'où viennent ses TYPES, et les ai-je repris ou
> retapés ? »** — un type retapé est un type non dérivé, et c'est précisément ce
> qu'un cliquet de porte garde.

### Ce qui l'a attrapé, et ce qui ne pouvait pas

- **Les dix-huit témoins de comportement du lot étaient VERTS**, porte ouverte :
  le prédicat FONCTIONNAIT. Un prédicat trop permissif ne se trompe pas sur les
  cibles qu'on lui donne, il se tromperait sur celles qu'on ne lui donne pas.
- **Seul un balayage de SOURCE pouvait le voir.** C'est l'argument qu'on invoque
  pour réclamer des gardes de source, mesuré sur le lot qui l'invoquait.

> **Un cliquet qui tombe sur le lot qui l'a fait tomber est la seule preuve
> qu'il sert à quelque chose.** Les autres, verts, n'attestent que leur propre
> silence.

### La réparation

Dériver, jamais inscrire à l'inventaire. Un inventaire de portes se tient à
VIDE : « il n'y a pas de porte non typée légitime à porter. » Quand le cliquet
tombe, la ligne à écrire est un `import`, pas une entrée.
