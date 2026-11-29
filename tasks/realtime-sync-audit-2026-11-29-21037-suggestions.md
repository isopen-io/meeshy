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

## Dimensions

Mûres : sécurité (1), cohérence de positionnement (6), maintenabilité (11) —
**les TROIS routes du fichier jugent maintenant la même appartenance**, et cette
phrase-ci est vérifiable : `routes/mentions.ts` enregistre trois `fastify.get`,
et les trois chaînes passent par `PARTICIPATION_VIVANTE` et par
`withoutDeadShareLinks`. La maintenabilité est mûre parce qu'un quatrième site
n'a plus à retaper la règle : il appelle l'unité, dont le type exige la portée.

Non mûre : complétude (13) — ce lot est LOCAL. L'audit a mesuré qu'**aucun
appelant de `withoutDeadShareLinks` n'existe sous `routes/conversations/`** :
les lectures de trombinoscope du REST (liste des participants, et tout ce qui
rend « qui est dans cette conversation ») ne jugent la mort du lien nulle part.
C'est un lot de FAMILLE, avec son cliquet, et il reste à faire — nommé dans
#21037 et non refermé par celui-ci.

## Gates

`tsc --noEmit` : 0. 18 témoins sur la suite de la portée.
