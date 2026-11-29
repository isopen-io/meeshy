## Un double qui CONTOURNE la clause qu'il prétend exercer rend la garde indémontrable (#20969)

**2026-11-29 · passerelle · mesuré par l'audit adversarial du lot**

### La forme

Un lot ferme une porte en remplaçant `isActive: true` nu par la loi
`PARTICIPATION_VIVANTE`, à DEUX endroits. Il écrit un témoin nommé « ne sert
RIEN d'une conversation où le lecteur n'a aucune participation admise », vert,
avec un doc-comment qui explique le mécanisme : « une ligne bannie ne passe pas
la clause, donc elle est ABSENTE de la lecture ».

Mesuré, en remettant les deux clauses à `isActive` nu : **2 suites / 27 témoins
verts** d'un côté, **17 suites / 268 témoins verts** de l'autre. La garde était
indéfendue.

### Pourquoi le témoin ne pouvait pas tomber

Son double de `participant.findMany` **ignorait le `where`** :

```ts
const wanted = args?.where?.conversationId?.in ?? [];
return wanted.map((id) => participantRows[id]).filter(Boolean);
```

et la fixture **fabriquait** l'absence de ligne, en ne mettant simplement pas la
conversation bannie dans sa table. Le témoin prouvait donc la **POLARITÉ** du
fail-closed — « pas de ligne ⇒ rien n'est servi », ce qui est vrai et utile — et
**rien du tout** sur la clause. Son doc-comment, lui, affirmait la clause.

> **Une garde ANNONCÉE par un doc-comment n'est pas une garde.** Et un double
> qui contourne la clause qu'il prétend exercer ne peut, PAR CONSTRUCTION, pas
> voir cette clause disparaître — exactement comme un double aveugle au `select`
> ne voit pas une projection manquante (#20906-C3).

### La question à poser

Devant un témoin qui garde une CLAUSE, demander : **« qu'est-ce qui, dans ce
harnais, dépend de la clause ? »** Si la réponse est « la fixture », le témoin
mesure la fixture.

Et le discriminant est simple : **la ligne que la clause doit écarter existe-t-elle
dans le double ?** Si on l'a omise, on a écrit le verdict dans les données au
lieu de le laisser au code.

### Le remède, et il existe déjà dans le dépôt

`matchesMongoWhere` (`src/__tests__/helpers/mongo-where.ts`) évalue un `where`
Prisma contre des documents nus. Le double HONORE alors la clause, la fixture
porte une vraie ligne `isActive: true, bannedAt ≠ null`, et la mutation tombe.

Et **deux témoins, pas un** : celui de COMPORTEMENT (le double évalue) et celui
de REQUÊTE (`expect(where).toMatchObject(PARTICIPATION_VIVANTE)`, depuis la
constante **importée** — une recopie dériverait d'elle en silence). Aucun ne
subsume l'autre : le second tombe même si le double cessait d'évaluer.

### Corollaire d'instrument

Quand aucun cliquet ne voit la clause, le témoin est la SEULE garde — donc il
doit être vérifié par mutation, pas par relecture. Ici les deux cliquets de la
famille étaient structurellement aveugles : celui des audiences écarte toute
clause qui NOMME une personne, celui des portes à clé d'appelant n'instrumente
pas `findMany`. **Un lot qui ferme une porte qu'aucun instrument ne garde doit le
DIRE** — c'est ce qui transforme une dette documentaire en dette mesurée.
