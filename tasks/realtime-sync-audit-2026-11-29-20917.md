# #20917 — le double partagé des audiences applique le `select` par DÉFAUT

**2026-11-29**, suite directe de #20906. Le lot précédent a trouvé une projection
manquante que rien ne voyait ; celui-ci répare l'INSTRUMENT qui ne la voyait pas.

## Le défaut de l'instrument

`liveParticipantTable` (`src/__tests__/helpers/live-audience-double.ts`) modélise
sérieusement `where` et `take` — il refuse même un `findMany` NU au titre de
#4165 — et rendait la ligne **entière** quoi que la production ait projeté.

> **Un double aveugle au `select` ne couvre pas mal les projections manquantes :
> il les certifie absentes sans les regarder.**

Coût mesuré au lot précédent : trois lectures d'audience lisaient le lien
d'entrée d'un invité par un REPLI (`anonymousSession.shareLinkId`) que leur
`select` ne demandait pas. Le repli ne se déclenchait jamais ⇒ un porteur sans
compte était vu « sans lien » ⇒ **admis même par un lien FERMÉ**. Trois mutations
l'ont confirmé : retirer une colonne ne faisait tomber aucun témoin, et `tsc`
restait muet.

## Ce que le renversement a coûté : RIEN, et c'est la mesure du lot

L'issue redoutait le coût de « lire ce qui tombe » sur les dix suites qui montent
ce double. Mesuré sur `dev` à `c8928d567`, avec le défaut renversé :

| mesure | résultat |
|---|---|
| suites qui montent le double (`grep`) | 10 dans `src/socketio` + 1 dans `src/__tests__/unit/routes/attachments` |
| `src/socketio` + cette route, défaut renversé | **216 / 216 suites, 3 336 / 3 336 témoins** |
| témoins tombés à classer (faux témoin / projection manquante) | **0** |
| suite ENTIÈRE du gateway, défaut renversé | **3 113 / 3 119 suites, 46 250 / 46 268 témoins** |
| les 6 suites rouges | la famille documentée des binaires absents du conteneur (`heif-convert`, `avifenc`, `jpegtran`) — la trace nomme `UploadProcessor.heif-conversion` |

**La portée du compte est une affirmation comme le compte lui-même** (§ cliquet
des schémas de réponse). Les 216 suites sont les CONSOMMATEURS du double,
relevés par `grep` ; les 3 119 sont le dépôt entier, qui ferme la question « et
un consommateur indirect ? ». Le premier chiffre seul aurait laissé cette
question ouverte sans le dire.

**Ce n'est pas une chance, c'est une propriété** : aucun harnais n'assertait sur
une colonne que son site de production ne demande pas. Le mode aurait donc pu
être le défaut dès le premier jour — ce qui ne se savait pas avant de le mesurer,
et c'est précisément pourquoi l'issue existait.

`projectRows: false` reste l'échappatoire, et change de statut : d'un mode
d'activation, elle devient une **DEMANDE à justifier sur place**. Un harnais qui
en a besoin assert, par construction, sur une donnée que la production ne reçoit
pas.

## Le témoin du DOUBLE, et pourquoi il fallait l'écrire

Un mode par défaut est une affirmation que tous les harnais héritent **sans la
vérifier**. Un double qui prétend projeter et ne projette pas est pire que le
double aveugle d'avant : il rend la classe de défaut invisible ET il la déclare
couverte.

`src/__tests__/helpers/__tests__/live-audience-double.projection.test.ts` tient
la déclaration, en six témoins. **RED prouvé avant la bascule : 4 tombent**, et
les 2 qui passent sont exactement ceux qui doivent passer dans les deux sens
(aucun `select` ⇒ ligne entière ; opt-out explicite ⇒ ligne entière) — un témoin
qui ne peut pas tomber n'est pas un témoin, et il faut savoir lesquels le sont.

Celui qui compte est **la RELATION** :

```ts
Object.fromEntries(Object.entries(row).filter(([key]) => select?.[key] === true))
```

C'est la forme du double local de #20909 — bonne idée, bonne raison citée, et une
relation ne vaut jamais `true`, donc elle est **toujours** retirée de la ligne
rendue, projetée ou non. **La moitié des projections manquantes qu'un double à
plat ne voit pas est celle qui porte les replis** — et un repli ne casse rien : il
se contente de ne jamais se déclencher.

Les deux autres témoins gardent une nuance que ce dépôt arbitre partout :
`undefined` (colonne non demandée) et `null` (pas de valeur) ne se confondent
pas, donc une colonne non projetée doit être **ABSENTE**, pas nulle.

## Ce que ce lot ne fait PAS

Il répare l'instrument ; il ne balaie pas les sites. Une projection manquante ne
se révèle au double projetant que si un témoin EXERCE le chemin qui lit la
colonne — ce qui est la question de #20920 (« ce que Prisma rend d'une colonne
sélectionnée mais absente du document n'est pas mesuré »). Le gain d'ici est que
le prochain témoin de ce genre **peut** tomber.
