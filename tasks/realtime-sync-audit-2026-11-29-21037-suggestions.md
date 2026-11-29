# 2026-11-29 — #21037 : la TROISIÈME route du fichier ne jugeait pas le lien

Lot livré sur `claude/exciting-planck-aot3lf`, immédiatement après #21029 — dont
l'audit adversarial l'a trouvé, **contre une affirmation de #21029 lui-même**.

## Ce qui était mesuré

#21029 écrivait, en déclarant la dimension 6 mûre : « les deux routes du fichier
jugent enfin la même appartenance ». `routes/mentions.ts` en enregistre **TROIS**.

`services/mentions/mentionSuggestions.ts` → `resolveScope` lisait :

```ts
where: { conversationId, userId: currentUserId, ...PARTICIPATION_VIVANTE },
select: { id: true }
```

La clause épelait bien la loi — **le bannissement était jugé** — mais la mort du
lien ne l'était pas, et la projection ne portait aucune de ses colonnes. Or un
inscrit entré par un lien ÉCHU reste `isActive` et jamais banni : l'échéance ne
touche ni l'une ni l'autre colonne, c'est la prémisse de toute cette famille.

| route du même fichier | bannissement | lien échu | ce qu'elle rend |
|---|---|---|---|
| `/mentions/messages/:messageId` | oui (#21029) | oui (#21029) | les nommés d'UN message |
| `/mentions/me` | oui (#20969) | oui (#20969) | le TEXTE des messages qui me nomment |
| **`/mentions/suggestions`** | oui | **NON** | **tous** les membres, plus l'annuaire en portée `directory` |

Donc : l'inscrit au lien échu que #21029 venait d'écarter de la liste nominative
d'**UN** message obtenait la liste nominative **ENTIÈRE** de la conversation par
la route voisine, dans le même fichier. **Le lot a fermé la plus petite des deux
fuites et déclaré la cohérence mûre** — la forme qu'il reprochait lui-même à
#20969, rejouée contre son propre diff.

## La réparation — une UNITÉ, et pas trois lignes chez l'appelant

`services/conversations/conversationReaderAdmission.ts` →
`readerAdmittedToConversation(prisma, { conversationId, userId })`, qui tient la
lecture, les deux lois, et la **PORTÉE** — qu'un paramètre requis rend
impossible à oublier.

L'extraction n'était pas prévue : la version inline a fait **rougir
`MentionService.test.ts`** (8 témoins), et la cause est instructive plutôt que
mécanique. En passant de `findFirst` à `findMany`, la lecture d'ADMISSION et la
lecture du **TROMBINOSCOPE** du même service se sont retrouvées sur la même
méthode du même modèle : **aucun double ne pouvait plus les distinguer**, donc
poser une valeur pour l'une décidait de l'autre. La suite des suggestions s'est
mise à refuser l'accès parce que son `mockResolvedValue` de membres servait
aussi de verdict d'admission.

> **Deux lectures qui posent deux questions ne doivent pas être
> indiscernables pour un double.** Le remède n'est pas un double plus malin,
> c'est un SITE nommé : la suite des suggestions double désormais l'unité (elle
> juge les suggestions, pas l'admission), et l'admission a ses propres témoins
> là où un faux Prisma honore le `where`.

Et le pluriel n'est pas cosmétique : la loi du lien juge l'**ENSEMBLE** des
lignes du lecteur (« on accorde dès qu'une ligne accorde »), à l'inverse de la
demande en attente qui est une RESTRICTION. Ce dépôt a déjà payé de s'être fié à
l'unicité d'une participation pour porter une garde — c'est une des raisons du
retrait de #20971.

## Preuve — les CINQ axes, chacun séparément

Sur l'unité (`conversationReaderAdmission.test.ts`, 8 témoins) :

| axe muté | rouges |
|---|---|
| **portée** (`conversationId` retiré) | 2 |
| **clause** (`PARTICIPATION_VIVANTE` → `isActive` nu) | 2 |
| **loi du lien** retirée | 2 |
| **projection** (`LINKED_READER_SELECT` retiré) | 1 — le témoin de projection SEUL |
| **polarité** (zéro ligne ⇒ `true`) | 2 |

C'est l'inventaire exact de la leçon du jour sur les axes d'un tableau de
mutations, appliqué pour la première fois en entier.

Sur la route (`MentionService.mentionable-scope.test.ts`, 18 témoins) : porte
retirée ⇒ 2 rouges ; portée retirée ⇒ **4** ; projection retirée ⇒ 1.

**La portée était DÉJÀ porteuse ici**, et c'est la différence avec #21029 : la
retirer fait tomber un témoin **pré-existant** — « refuse de lister les membres
d'un groupe dont l'appelant n'est pas membre » — parce que cette lecture servait
déjà de contrôle d'appartenance. Sur #21029, la lecture était NEUVE et sa portée
n'était tenue par rien (64 témoins verts).

> **Une portée est gardée quand une règle ANTÉRIEURE en dépend ; elle ne l'est
> jamais le jour où on l'écrit.** C'est le discriminant pratique : chercher si
> quelque chose d'ANCIEN rougirait. Si rien ne rougit, la portée est neuve et
> sans témoin.

## Ce que l'audit adversarial a cassé — quatrième du cycle, quatrième BLOQUANT

### C1. Le lot cassait le garde-fou DÉDIÉ de la porte qu'il modifiait

**Deux suites pré-existantes ROUGES, 8 témoins** — et ma mesure ne l'avait pas vu :

- `mention-non-member-14066.test.ts` (7) : son double n'honorait que
  `where.userId.not`, jamais l'ÉGALITÉ. Ma lecture d'admission nomme un lecteur,
  donc le double lui rendait **la ligne de quelqu'un d'AUTRE** ⇒ un non-membre
  était admis, et les sept témoins qui portent précisément le refus — dont
  « un membre BANNI, encore actif, ne reçoit rien » — tombaient.
- `mention-suggestion-decor-10945.test.ts` (1) : son assertion visait
  `findMany.mock.calls[0]`, et j'ai inséré une lecture en amont. **Un index
  d'appel est une affirmation sur l'ORDRE des lectures d'un service** — la chose
  qu'un lot d'en face change le plus volontiers.

**C'est exactement la collision que le commit précédent DÉCRIT et dont il tire
une leçon.** J'ai traité le seul exemplaire qui m'a rougi sous les yeux
(`MentionService.test.ts`) et je n'ai pas cherché les autres porteurs du même
patron : il y en a onze, et deux avaient la même infidélité.

> **Pourquoi ma mesure ne l'a pas vu, et c'est la leçon du lot** : j'ai lancé
> `src/__tests__/unit/services/MentionService` — un **PRÉFIXE** — et j'ai écrit
> « toute la famille mention ». `mention-non-member-14066` et
> `mention-suggestion-decor-10945` vivent dans le MÊME répertoire et ne
> commencent pas par `MentionService`. **La PORTÉE d'une mesure est une
> affirmation comme son RÉSULTAT**, et un préfixe de chemin ne décrit pas une
> famille.

Réparation : les deux doubles rendus FIDÈLES, jamais mis en sourdine — un
`jest.mock(…=> true)` sur #14066 aurait laissé ses 7 témoins rouges, la porte
devant y refuser. Et le double réparé est PORTEUR : la porte retirée fait
désormais tomber 8 témoins de ce fichier.

### C3 à C5. Trois mutations que rien ne voyait

Mon propre tableau annonçait cinq axes couverts. L'audit en a joué trois autres :

| mutation | avant | après |
|---|---|---|
| la LOI **RETOURNÉE** (`OR` inversé ⇒ n'admettre QUE les bannis) | **145 témoins verts** | 1 rouge |
| `READER_ROWS_CAP` 2 → 1 | **145 verts** | 2 rouges |
| `isActive: true` retiré | 1 rouge (la FORME seule) | 2 rouges |

La cause des trois est la même : **mon double interprétait le `where` à la
main**, et son raccourci jugeait la PRÉSENCE de la clé `OR` au lieu de ses
BRANCHES. Le dépôt écrit déjà la règle — « la garde de bannissement se reconnaît
par une LISTE BLANCHE de formes, jamais par le mot `bannedAt` » — et mon
raccourci était plus faible encore. Il passe désormais par `matchesMongoWhere`,
le helper mesuré contre un vrai `mongo:8`, qui **JETTE** sur une forme inconnue
au lieu de l'ignorer. Il honore aussi `take`, sans quoi le seul jeton que mon
doc-comment défendait sur un paragraphe entier n'était gardé par rien.

Et les fixtures posent `bannedAt: null` EXPLICITEMENT : ABSENT et NULL ne sont
pas la même chose sous MongoDB, et une fixture qui omet la colonne n'exerce
qu'une branche de la loi.

### C6. « Un quatrième site n'a plus à retaper la règle » était un VŒU

Mesuré : l'unité avait **un seul** appelant de production, et le fichier portait
donc TROIS expressions de la même admission au lieu d'une. Le dépôt a la règle
outillée : « un helper à un appelant ne garde pas une règle : il documente qu'un
site l'applique. »

`GET /mentions/messages/:messageId` est converti dans ce lot — deux appelants, et
la lecture inline que #21029 avait écrite disparaît.

## Dimensions

Mûres : **maintenabilité (11)** — deux sites consomment l'unité, dont la portée
est un paramètre requis.

**NON mûre : sécurité (1), et c'est le constat C2.** La fuite nommée reste
ouverte à la MÊME population, une route plus loin :
`verdictAccesConversation` — la source unique d'appartenance de **dix-huit**
appelants — ne juge pas la mort du lien, et `GET /conversations/:id/participants`
sert à Bob le roster paginé entier (`username`, `displayName`, `firstName`,
`lastName`, `avatar`, `role`), un **sur-ensemble strict** des ≤10 suggestions que
ce lot vient de fermer. → **#21055**.

C'est la troisième fois du cycle que cette forme se rejoue : #21029 l'a faite
contre #20969, #21037 contre #21029, et celle-ci contre #21037. **Fermer la plus
petite fuite et déclarer la cohérence acquise est le défaut de méthode de ce
cycle entier**, pas un accident de lot.

**NON mûre : cohérence de positionnement (6)** — deux écarts restent :

- le **SUJET LISTÉ** n'est pas jugé : un membre au lien échu reste proposé et
  mentionnable, et ne recevra aucune notification. L'invariant de tête du module
  (« la recherche propose tous ceux que l'envoi accepterait ») est désormais faux
  **dans les deux sens** → **#21056** ;
- le refus est **403** ici et **404** sur `/mentions/messages/:messageId`, où
  #21029 a écrit un paragraphe pour justifier le 404 (« un 403 confirmerait
  exactement ce qu'on lui cache »). Ce n'est pas un oracle d'existence — une
  conversation absente rend aussi 403 ici — mais c'est une divergence.

## Mes affirmations, vérifiées une par une par l'audit

| affirmation | verdict |
|---|---|
| « `routes/mentions.ts` a TROIS routes » | **vrai** |
| « les trois chaînes passent par `PARTICIPATION_VIVANTE` et `withoutDeadShareLinks` » | **faux d'une branche sur quatre** — `/mentions/suggestions` en a DEUX, et `contextType='post'` ne passe par aucune des deux (elle passe par `resolveConsumptionTarget`, ce qui est juste pour un post, mais la phrase est un COMPTE, dans un cycle où trois comptes ont déjà été corrigés) |
| « la portée était DÉJÀ porteuse ici » | **vrai**, remesuré : `conversationId` retiré ⇒ 6 rouges, dont des témoins antérieurs au lot. Le discriminant tient |
| « un quatrième site n'a plus à retaper la règle » | **vœu** — corrigé par C6 ci-dessus |
| « aucun appelant sous `routes/conversations/` » | **exact**, mais portée d'un cran trop étroite (#21055) |

Axe que je n'avais pas annoncé et que l'audit a gardé : `userId` retiré du
`where` (la porte devient « quelqu'un est-il admis ici ? », inerte pour un
INCONNU) ⇒ 5 rouges. Et `userId` retiré du `select` ⇒ `TS2345` au compilateur,
par la garde de type de `ShareLinkBoundParticipant`.

## Ce que l'audit n'a pas pu vérifier

Aucune exécution contre un vrai MongoDB ni contre staging : tous les verdicts de
`where` sont raisonnés sur des doubles — dont deux étaient **infidèles**, ce qui
est la limite principale et la raison du passage à `matchesMongoWhere`. La suite
entière de la passerelle (3 000+ suites) n'a pas été jouée.

## Gates

`tsc --noEmit` : 0. 370 témoins sur les 25 suites de la famille mention et de
`services/conversations`. `MentionService.test.ts` exactement à son plafond gelé
(1945), les deux cliquets de taille verts.
