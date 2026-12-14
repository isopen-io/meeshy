## Une refactorisation qui GARDE la propriété et CHANGE la forme casse tout garde qui assertait la forme (2026-12-12, #23474, #23490)

*2026-12-12, cycle 254, en lisant le verdict du lot que je venais de fusionner.*

### Ce qui s'est passé

#23474 a remplacé six boucles `apt-get update && apt-get install …` par un appel au site
unique `scripts/ci/apt-install.sh`. La propriété était intacte, et prouvée : `tranche 3/3`
— le job qui mourait avant — rend **1 155 suites, 16 165 témoins, 0 rouge** en CI.

Et `Tests · shared` est devenu rouge :

```
FAIL __tests__/ci/redis-server-installed-where-the-gateway-suite-runs.test.ts
  > installe `redis-server` par apt, dans l'étape conditionnée sur la passerelle
AssertionError: expected 0 to be greater than 0
```

Le cliquet de #21126 cherchait la ligne d'installation **par son verbe** :

```ts
(line) => line.includes('apt-get') && line.includes('install')
```

`redis-server` était toujours installé, dans la même étape, sous la même condition. Seule
la FORME avait changé, et c'est la forme qui était assertée.

### La leçon

> **Une refactorisation qui préserve une propriété mais change sa forme casse tout garde
> qui assertait la forme** — et le rouge qu'elle produit ne ressemble pas à une
> régression de forme : il dit « `redis-server` n'est pas installé », ce qui est faux, et
> envoie chercher dans la mauvaise direction.

Le pire est que les deux gardes se CONTREDISAIENT. Le mien, écrit dans le même lot,
interdit qu'un workflow appelle `apt-get` en direct. L'autre exigeait exactement cette
ligne. **Chacun était vert sur son propre critère, et ensemble ils rendaient l'arbre
impossible à satisfaire** — un état qu'aucun des deux ne pouvait signaler, parce qu'un
cliquet ne connaît pas ses voisins.

La réparation n'est pas d'élargir une regex : c'est de faire juger la PROPRIÉTÉ —
`redis-server` figure sur la ligne qui l'installe, quel que soit le verbe — et d'écrire
dans chaque doc-comment que l'autre existe. Deux gardes qui gouvernent la même ligne
doivent se nommer mutuellement, sinon le prochain lot n'en trouvera qu'un.

### Ce qui aurait dû m'alerter, et c'est le plus coûteux

**Le dépôt me l'avait dit.** `services/gateway/CLAUDE.md`, § « une suite SAUTÉE est
verte », nomme ce cliquet mot pour mot :

> « la ligne `apt` ne disparaît pas en silence (cliquet côté `shared` :
> `packages/shared/__tests__/ci/redis-server-installed-where-the-gateway-suite-runs.test.ts`) »

J'ai lu ce paragraphe en instruisant #23474 — j'y ai pris la liste des sept suites qui
exigent un binaire absent du conteneur, et je l'ai citée dans mon issue. La phrase sur le
cliquet était deux lignes plus bas.

> **Lire un paragraphe pour ce qu'on y cherche n'est pas le lire.** J'y cherchais « quels
> binaires manquent » et j'ai trouvé exactement cela. La phrase qui disait « cette ligne
> est gardée ailleurs » n'était pas une réponse à ma question, donc elle ne s'est pas
> présentée comme une information. La question à poser à un paragraphe qu'on consulte
> pour une raison est : **« que dit-il d'autre sur ce que je vais TOUCHER ? »**

### Et la réparation d'un garde se prouve dans le sens du ROUGE

Rendre le cliquet vert ne prouve rien : un garde qui ne tombe plus est une décoration.
Mesuré en retirant `redis-server` de l'appel au site unique — `expected false to be true`,
puis vert après restauration. **C'est cette mesure, pas le vert, qui dit que le garde
garde encore quelque chose.**
