# Cycle 281 — les dix doubles partiels de `types/video-call` partent, et un cliquet ferme la porte (#22130)

## Pourquoi ce lot, après deux rouges du même genre dans le même run

Les cycles 278 et 279 ont rencontré **trois harnais** dont le double partiel
décidait du verdict : deux lignes de participant sans leur `user` (donc un
chargeur qui jette, déguisé par un `catch`) et un témoin qui attestait le
laundering. La famille est connue du dépôt depuis le cycle 91 — « un double
PARTIEL d'un module perd en silence tout ce que le module GAGNE » — et #22130 en
porte le relevé. Ce lot en solde la part la plus nette.

## Le relevé, REMESURÉ

#22130 datait du 2026-12-06 et comptait des FABRIQUES. Mesure du 2026-12-12, en
FICHIERS (les deux unités ne se comparent pas) :

| module | fichiers avec un `jest.mock` | dont SANS `requireActual` |
|---|---|---|
| `types/video-call` | 10 | **10** |
| `config/message-limits` | 16 | 8 |
| `types/socketio-events` | 38 | 23 |
| `api-schemas` | 71 | 49 |

## Ce que le lot fait

**Les dix doubles de `types/video-call` sont RETIRÉS**, pas convertis à
`requireActual` : le module n'expose que des types et des constantes
(`CALL_EVENTS`, `CALL_TERMINAL_STATUSES`), donc le doubler ne remplace aucun
comportement — il réénumère une table à la main. `CallCleanupService.test.ts` en
déclarait **UNE** (`ENDED`), si bien que tout autre `CALL_EVENTS.*` de ce chemin
arrivait `undefined`.

Mesure du retrait : **81 suites, 1 242 témoins, tous verts.** Les doubles ne
remplaçaient rien.

Puis un cliquet, `pure-constant-module-double-ratchet.test.ts`, avec :
- `types/video-call` à **ZÉRO** — l'état à défendre ;
- `types/socketio-events` (23) et `config/message-limits` (8) **GELÉS** : une
  ligne ne peut que partir, un site neuf rougit, et une entrée dont le site a
  disparu rougit aussi (sinon l'inventaire raconte une dette soldée).

## Deux corrections de PRÉMISSE, mesurées en l'écrivant

1. **`config/message-limits` n'est PAS un module de constantes pures**, et
   #22130 le rangeait là. C'est un module de la PASSERELLE (pas du paquet
   partagé) qui expose trois FONCTIONS — `validateMessageLength`,
   `shouldConvertToTextAttachment`, `canTranslateMessage`. Le doubler peut donc
   être légitime : sa bonne forme est `requireActual` + surcharge ciblée, jamais
   le retrait. Ce que le cliquet garde pour lui est donc plus faible et reste
   utile : **aucun double partiel NEUF**.
2. **`api-schemas` reste dehors, et c'est dit sur place.** Ses schémas sont
   FAITS RESPECTER par `fast-json-stringify` : les retirer demande une relecture
   par route, et l'arbitrage est déjà instruit par #4649. Un cliquet dont
   l'inventaire compte 49 dettes d'un seul module n'interdit plus rien d'utile.

## Le piège du balayage, et il a coûté une passe

`walk()` prend par défaut `isHandWrittenSource`, qui **EXCLUT tout ce qui vit
sous un `__tests__`** — c'est-à-dire exactement ce qu'un cliquet sur les HARNAIS
veut lire. Avec le défaut, le balayage rendait zéro site et les deux règles
d'inventaire tombaient en annonçant **31 dettes soldées qui ne l'étaient pas**.
Le sélecteur est `isHandWrittenTest`, et un témoin vérifie désormais que le
balayage voit bien des `.test.ts` — pas seulement « plus de mille fichiers »,
que les sources de production suffisaient à satisfaire.

> **Un témoin de non-vacuité doit porter sur la POPULATION qu'on cherche, pas
> sur le volume lu.** « Plus de mille fichiers » était vrai et sans rapport.

## Gates

- `npx tsc --noEmit` : 0.
- 81 suites d'appel sans leurs doubles : 1 242 verts.
- Le cliquet : 9 témoins, **prouvé rouge** en réintroduisant un seul double (2
  des 9 tombent).
- Le jeu nommé cliquets / balayages / gardes : voir le commentaire de clôture.

## Ce qui reste, nommé

`types/socketio-events` (23) et `config/message-limits` (8) sont gelés, pas
soldés — et `api-schemas` (49) reste à #4649. L'issue #22130 reste donc OUVERTE
pour ces trois parts, avec son relevé remesuré.
