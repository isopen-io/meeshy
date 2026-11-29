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

## La réparation

`findMany` et non `findFirst`, avec `LINKED_READER_SELECT` et
`withoutDeadShareLinks` — la loi partagée, jamais une copie.

Le pluriel n'est pas cosmétique : la loi du lien juge l'**ENSEMBLE** des lignes
du lecteur (« on accorde dès qu'une ligne accorde »), et ce dépôt a déjà payé de
s'être fié à l'unicité d'une participation — le lot #20971 a été retiré en partie
pour cela, et `mentionRecipients.ts` comme `conversationEntryAdmission.ts`
lisent tous deux au pluriel.

## Preuve, et une différence instructive avec #21029

| mutation | rouges |
|---|---|
| la porte des liens retirée (l'arbre d'avant) | **2** |
| la **PORTÉE** (`conversationId`) retirée | **4** |
| la projection du lien retirée | **1** (le témoin de PROJECTION seul) |

**La portée était DÉJÀ porteuse ici**, et c'est la différence avec #21029 : la
retirer fait tomber un témoin **pré-existant** — « refuse de lister les membres
d'un groupe dont l'appelant n'est pas membre » — parce que cette lecture-ci
servait déjà de contrôle d'appartenance. Sur #21029, la lecture était NEUVE et sa
portée n'était tenue par rien (64 témoins verts).

> **Une portée est gardée quand une règle ANTÉRIEURE en dépend ; elle ne l'est
> jamais le jour où on l'écrit.** C'est le discriminant pratique de la leçon sur
> les axes d'un tableau de mutations : chercher si quelque chose d'ancien
> rougirait. Si rien ne rougit, la portée est neuve et sans témoin.

Et la projection ne tombe QUE sur son propre témoin, les valeurs restant vertes —
le faux Prisma rend ses lignes quel que soit le `select`, ce qui est précisément
la raison d'être du témoin de projection (#20906).

## Dimensions

Mûres : sécurité (1), cohérence de positionnement (6) — **les TROIS routes du
fichier jugent maintenant la même appartenance**, et cette phrase-ci est
vérifiable : `routes/mentions.ts` enregistre trois `fastify.get`, les trois
chaînes passent par `PARTICIPATION_VIVANTE` et par `withoutDeadShareLinks`.

Non mûre : complétude (13) — ce lot est LOCAL. L'audit a mesuré qu'**aucun
appelant de `withoutDeadShareLinks` n'existe sous `routes/conversations/`** :
les lectures de trombinoscope du REST (liste des participants, et tout ce qui
rend « qui est dans cette conversation ») ne jugent la mort du lien nulle part.
C'est un lot de FAMILLE, avec son cliquet, et il reste à faire — nommé dans
#21037 et non refermé par celui-ci.

## Gates

`tsc --noEmit` : 0. 18 témoins sur la suite de la portée.
