## Un fichier qui grossit par ajouts LÉGITIMES franchit sa borne sans que personne ne décide (2026-12-12, #23480)

*2026-12-12, cycle 252, en rendant `dev` verte pour la troisième fois de la nuit.*

### Ce qui s'est passé

Troisième cause de `dev` rouge en une nuit, et la plus silencieuse :

```
FAIL src/__tests__/gateway-test-file-size-budget.test.ts
  + "services/messaging/__tests__/contentCaptureNotices.test.ts (1057 lignes)"
```

Plafond : 1 000. Aucun lot n'a « fait grossir un fichier » : #9617 a posé ce qui
s'annonce, #18830 combien de captures, #23402 le budget d'une déclaration rejouée,
#23406 les deux sens du jeton horaire. **Chaque ajout était un `describe` de plus à un
fichier déjà dense, chacun parfaitement justifié, et le dernier a franchi la borne.**

Et pendant que je découpais, `dev` a reçu #23409 — **298 lignes de plus dans le même
fichier**, portant la version de référence à **1 349**. Le découpage a dû être rejoué
sur l'arbre fusionné, en gardant la version de `dev`.

### La leçon

**Un budget de taille ne se franchit jamais par une décision.** Il se franchit par le
N-ième ajout légitime, écrit par quelqu'un qui n'a pas de raison de compter les lignes
du fichier qu'il complète — et qui, s'il les comptait, trouverait 980 et ajouterait
quand même.

Le cliquet est donc la seule chose qui décide, et il décide **après**. Ce qui veut dire
que sa réparation tombe toujours sur un lot qui faisait autre chose, et que la tentation
y est double : inscrire la suite à la DETTE HÉRITÉE, ou monter le plafond. Les deux
rendent le vert en une ligne.

> `CLAUDE.md` racine l'interdit d'avance : **« Ajouter à un fichier déjà hors budget est
> interdit : on extrait d'abord, on ajoute ensuite »** et « un fichier qui dépasse se
> DÉCOUPE — par responsabilité, pas par tranche arbitraire ». La dette ne se solde pas
> en montant le plafond.

### Ce que « par responsabilité » coûte, concrètement

Le fichier portait **seize `describe`** et **334 lignes de préambule** — un double
Prisma qui HONORE ses filtres (conversation, identifiants, `isActive`, `bannedAt`, ligne
d'accusés de CE participant), les identifiants, les fabriques de lignes. Couper en deux
« par tranche » aurait recopié ce préambule, et c'est précisément le défaut que
`services/gateway/CLAUDE.md` documente sur quatre exemplaires mesurés : **un double
PARTIEL d'un module perd en silence tout ce que le module GAGNE**, dont une fois une
propriété de sécurité qui n'était gardée par personne.

Le préambule est donc devenu **un** module de support, et la césure s'est lue dans les
titres : *ce qui s'annonce et à qui* d'un côté, *ce que ça COÛTE* de l'autre.

**Un détail qui n'en est pas un** : le préambule déclarait un `afterEach` qui détruit
les limiteurs. Un hook Jest est **par FICHIER** — déclaré dans un module importé, il ne
s'appliquerait à aucun lecteur, et les intervalles de `SocketRateLimiter` fuiraient
d'une suite à l'autre. Il est devenu une fonction (`releaseLimiters`) que chaque moitié
branche elle-même.

### La mesure qui valide un découpage

Ni le vert, ni le compte de lignes. **Le nombre de témoins.**

```
avant (dev) : 1 suite,  77 témoins
après       : 2 suites, 77 témoins
```

Un découpage qui en perd un seul a troqué un rouge de budget contre un trou de
couverture — et le trou ne se voit pas, parce que les deux fichiers sont verts. La
mesure se fait en deux temps : la suite d'origine sur l'arbre d'avant (`git stash`),
la paire sur l'arbre d'après, et les deux chiffres côte à côte.
