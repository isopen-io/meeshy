# Cycle 275 — le journal d'appels ne lève plus sur un appel antérieur à `invitedUserIds` (#22268)

## Le défaut, MESURÉ en production

`GET` du journal d'appels levait, le 2026-12-06 :

```
P2010 … PlanExecutor error during aggregation ::
The argument to $size must be an array, but was of type: null   (modèle CallSession)
```

796 des 1 214 `CallSession` n'ont pas la clé `invitedUserIds` — elles sont
antérieures au champ, et **`@default([])` ne pose rien sur les lignes qui le
PRÉCÈDENT.** Le lecteur recevait une erreur à la place de son journal.

La cause est une seule clause, dans le cas (c) de `missedByReader`
(`services/calls/callHistoryList.ts`) : `{ invitedUserIds: { isEmpty: false } }`
devient un `$size` sous un `$expr`, et `$size` exige un tableau.

**La loi en CODE tolérait déjà l'absence** : `isDuoCall` lit
`(call.invitedUserIds ?? []).length === 0`. Le `where` disait exactement la même
chose — en jetant.

## Le correctif

`NOT: { invitedUserIds: { equals: [] } }`, qui ne demande jamais de taille.
Prisma double toute négation d'une exigence de présence de la clé (#8309,
mesuré contre `mongo:8`), donc une liste ABSENTE n'apparie pas : « aucun
invité », le verdict que la loi en code rend déjà. **Ici l'exclusion de
l'absence est VOULUE** — et c'est écrit sur le site, parce que
`negated-filter-on-absent-field-guard` certifie ce genre de site pour une tout
autre raison (voir la dette ci-dessous).

Aucun rattrapage de données n'est nécessaire, et c'est le critère de fin de
l'issue : une ligne sans la clé est une ligne sans invités, ce que les deux
moitiés du dépôt lisent désormais pareil.

## Ce qui rendait le défaut INVISIBLE à tout témoin

Le double partagé `__tests__/helpers/mongo-where.ts` — importé par 197 fichiers,
et l'instrument par lequel ce dépôt atteste ses gardes d'appartenance — répondait
`false` **en silence** à `isEmpty` sur une liste absente, sous le commentaire
« ni vide ni pleine — elle n'apparie aucune des deux formes ». La base, elle,
REFUSE la lecture entière.

> **Un double qui répond FAUX est pire qu'un double qui REFUSE** : le refus
> arrête le témoin, la fausse réponse le certifie. Et le sens de l'erreur est
> tout : ici le double était plus PERMISSIF que la production, le seul sens qui
> rende vert un témoin posé sur une garde inerte.

Deux fidélités rendues au double, mesurées chacune par une mutation :

| réponse d'avant | réponse de MongoDB | mutation qui tombe |
|---|---|---|
| `isEmpty` sur liste absente ⇒ `false` | REFUSE la lecture (`$size` exige un tableau) | 2 témoins (`mongo-where-list-filters`) |
| `equals` sur deux tableaux ⇒ égalité de RÉFÉRENCE | élément par élément, DANS L'ORDRE | 5 témoins, sur les DEUX suites |

La seconde n'est pas cosmétique : sans elle, `NOT: { equals: [] }` — la seule
forme typée qui demande « cette liste a-t-elle un élément ? » sans appeler
`$size` — se serait attestée à l'ENVERS (la liste vide y passait pour non vide).
Le correctif se serait livré vert en classant « appel à plusieurs » tout duo
dont la liste d'invités est vide.

## Témoins

- `__tests__/helpers/mongo-where-list-filters.test.ts` (11) — la loi du double,
  prouvée rouge par les deux mutations ci-dessus.
- `__tests__/unit/services/callHistoryMissedLegacyInvited.test.ts` (5) — le
  journal « manqués » sur les quatre formes : clé absente, liste vide, duo
  invité, groupe. **Rouge d'abord** : 3 des 5 tombent sous la clause d'avant,
  avec le message exact de la production.

Un détail de fidélité, écrit parce qu'il décide de ce que la suite voit : le
`OR` court-circuite par ligne, donc l'appel de GROUPE sans la clé ne jette pas
(sa première branche tranche avant qu'on demande la taille). Seul le duo
ancien jette — et c'est lui que la production rencontrait.

## Gates

- `npx tsc --noEmit` (passerelle) : 0.
- Les 176 suites qui consomment le double partagé : **3 100 témoins verts**.
- Les 7 suites `callHistory*` : 60 verts.
- Le jeu nommé cliquets / balayages / gardes / budgets : voir le commentaire de
  clôture de l'issue.

## Ce que le lot a trouvé et n'a PAS fait

1. **La JUMELLE : `SignupActiveDaysRecorder.purgeExpired`** porte la même
   clause (`signupActiveDays: { isEmpty: false }`) sur `User`, et sa cible est
   exactement la population qui n'a pas la clé — le schéma l'ÉCRIT (« Absent ou
   vide = rien de gardé (compte inscrit avant la mesure…) ») et le filtre ne
   retient que les comptes de plus de quatorze semaines. Le nettoyage journalier
   (`cleanupExpiredData`) lève donc tous les jours. Son témoin existant compare
   la clause reçue à sa propre copie, donc il ne peut pas tomber. Issue à part.
2. **La prémisse de `negated-filter-on-absent-field-guard` est fausse.** Sa
   règle 1 — « chaque liste lue sous NOT naît vide (`@default([])`) » — tient
   `@default([])` pour une preuve que la clé est toujours présente. La
   production vient de mesurer l'inverse sur 796 lignes. Les sites qu'elle
   certifie le sont donc pour une raison disponible, pas pour la bonne : la
   négation y écarte bel et bien des documents. Issue à part.
