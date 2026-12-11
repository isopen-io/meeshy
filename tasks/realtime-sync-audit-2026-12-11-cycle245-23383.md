# Cycle 245 — `dev` était rouge sur quatre cliquets, et deux d'entre eux étaient le même lot à moitié livré (#23311, #23312, #23383)

**Date** : 2026-12-11 · **Branche** : `claude/exciting-planck-j77n24` · **PR** : #23385 · **`dev` contenu** : `2f0d695659` ·
**Issues** : #23311, #23312 (livrées), #23383 (ouverte et livrée) · **Milestones** : #319, #341 ·
**Instruit par** : cycle 244 (un verdict porte sur un SHA *et* sur un ensemble de workflows ;
un cliquet de comptabilité rougit pour tout le dépôt), leçon 261 (une énumération
porte DEUX affirmations)

## Comment ce cycle a choisi son lot

`node scripts/ci/dev-verte.mjs` a répondu **ROUGE** — verdict `failure` du run
48786449870, sha `b6f24344`, cinq jobs rouges. Il n'y avait donc rien à
chercher : le lot était là.

**Et le relevé de réservation a été joué AVANT la première ligne**, par la
commande que le `CLAUDE.md` prescrit depuis #22200 : sur les cinq chemins des
quatre cliquets, aucune branche vivante des 48 dernières heures n'écrivait.
Dix-neuf branches `claude/*` étaient actives au même instant, toutes sur les
cercles et le Bring.

## Les quatre causes, et pourquoi elles tiennent dans UN lot

| cliquet | ce que le rouge DIT | cause |
|---|---|---|
| `socket-event-platform-parity-gate` | `user:identity-updated — cité par 1 client sur 3 ; manque à : web, android` | #23310 a livré l'événement et le seul lecteur iOS |
| `swift-socket-payload-shape-gate` | `199 des 241 (dernière mesure : 198)` | la référence du balayage Swift n'a pas suivi le même lot |
| `rate-limit-key-route-config-sweep` | `routes/stickers.ts#{keyGenerator,…}` | la config de l'adresse signée d'un sticker (#23143) est un littéral muet |
| `tsc-never-loaded-tests-ratchet` | `<= 76` contre `78` | deux `TS2554` dans un double Prisma du même lot de stickers |

**Un cliquet à référence mesurée rougit pour TOUT le dépôt.** Toute branche
coupée depuis `dev` hérite d'un rouge qui ne lui appartient pas — la pathologie
que `scripts/check-any-debt.sh` documente depuis #16660 et que le cycle 244 a
payée sur `check-verbosity-native.mjs`. Aucune PR ne peut être verte tant que
les quatre tiennent, donc aucune ne fusionne. Un lot par cause aurait produit
quatre PR rouges ; c'est la situation, pas le goût, qui impose un seul lot.

> **Le PR qui a laissé ces quatre-là savait, et l'a écrit.** Le corps de #23382
> dit : « Il y a 2 rouges, `socket-event-platform-parity-gate` et
> `swift-socket-payload-shape-gate`, qui tombent de la même façon sur `dev` nu. »
> La phrase est VRAIE, et c'est elle qui a laissé `dev` rouge : « ça tombe aussi
> sur `dev` nu » est une preuve d'innocence du lot, et se lit comme une
> autorisation de fusionner. Les deux ne sont pas la même chose. La question que
> le cycle 244 posait d'un VERT — *de quoi ce verdict parle-t-il ?* — se pose
> identiquement d'un rouge hérité : *qui le solde, si chacun se contente de
> montrer qu'il n'en est pas la cause ?*

## Ce que les deux lecteurs ont appris, et qui n'était pas dans les issues

`user:identity-updated` porte `{ userId, identityVersion }` et rien d'autre. Les
issues #23311 et #23312 demandaient « le lecteur, plus une relecture bornée ».
Deux mesures ont changé la forme du lot.

### 1. Ce qu'il faut repeindre n'est pas l'identité, c'est le CONTOUR

Le web ÉCOUTE DÉJÀ `user:updated` (#8889) et repeint nom et photo dans chaque
copie du cache (`repaintProfile`, règle sur la FORME et non sur la clé de
requête). Mesuré sur la passerelle : `PUT /me/profile-decor` n'annonce QUE
`user:identity-updated`, et le delta de `user:updated` ne porte que nom et
photo. **Le contour est donc le seul champ d'identité sans aucun autre porteur
sur le fil** — et c'est exactement le symptôme que #23310 a constaté au
simulateur.

Et le NOM ne doit PAS passer par ce chemin : il voyage en GROUPE
(`displayName`, `firstName`, `lastName`, `username`) et
`GET /users/identities` ne sert ni prénom ni nom. Mesuré au code :
`servedName` ramène `firstName`/`lastName` à `clearedLike(current)` quand le
groupe ne les porte pas, donc réutiliser `repaintProfile` avec un `ProfileName`
fabriqué les EFFACERAIT du cache.

> **Un lot de parité se mesure sur ce qui MANQUE au miroir, pas sur ce que la
> source fait.** « iOS repeint l'identité, donc le web doit repeindre
> l'identité » envoie réécrire un chemin qui existe — et le réécrire moins bien,
> la route d'identités servant moins de champs que l'événement qui le nourrit
> déjà.

### 2. La « relecture bornée » était DÉJÀ payée, et c'est structurel

Les deux issues réclamaient une relecture bornée au retour en ligne, miroir du
`revalidationInterval` de 5 min de l'`InterlocutorIdentityRepainter` iOS.
Mesuré : elle n'a rien à programmer sur les deux autres plateformes.

Sous la capacité `identity-ref` (#23274 web, #23275 Android, active par
défaut), **chaque lecture de liste — page ET delta — sert les personnes
réduites à `{ id, identityVersion }`**, donc confronte la version servie à
celle du cache et relit ce qui diffère
(`readWithIdentityRefs` ; `ConversationCacheSource.identifiedSweep`). L'angle
mort que le moteur iOS doit combler par une tâche cadencée est ici refermé par
la lecture elle-même. Capacité coupée : la relecture complète du web
(`FULL_RECONCILE_INTERVAL_MS`, 15 min) rattrape.

> **Avant d'écrire le miroir d'un mécanisme, demander ce que la plateforme
> d'arrivée fait DÉJÀ de la même question.** Deux clients qui lisent la même
> route n'ont pas forcément le même trou : iOS doit cadencer parce que son delta
> est aveugle à l'identité ; le web et Android ne le sont pas, du jour où ils
> annoncent `identity-ref`. Ajouter la tâche cadencée aurait coûté un appel
> réseau par reconnexion, à tous les utilisateurs, pour rien.

### 3. La case absente devait être CRÉÉE, et c'est le cas qui a ouvert l'issue

`repaintProfile` ne touche que les clés qui EXISTENT (`Object.entries`), par une
décision écrite : « ne pas faire mentir une forme qui ne la déclarait pas ».
Appliquée au contour, cette règle rendait le lot INERTE sur son cas nominal —
équiper un contour qu'on n'avait pas, c'est-à-dire précisément la recette de
#23310. La rangée de liste lit `servedRingOf(peerOf(conversation, viewerId))`
(`lens-row.tsx`), **sans repli sur le cache de personnes**, donc une entrée de
cache fraîche sans écriture dans le cache de requêtes n'atteint aucun pixel.

La création est bornée aux objets qui portent déjà un champ d'identité
(`username`, `displayName`, `avatar`, `avatarUrl`) : une ligne qui partage
l'identifiant du compte sans décrire une personne n'en reçoit pas. Et la
bannière d'un décor existant est préservée — l'identité ne porte que le contour.

> **« Suivre la donnée jusqu'au PIXEL » (cycle 123) a un corollaire pour un
> CACHE** : la question n'est pas « le cache apprend-il la nouvelle valeur ? »
> mais **« la surface lit-elle CE cache ? »**. Ici deux caches coexistent — le
> cache de personnes et le cache de requêtes — et la rangée ne lit que le
> second.

## Android : la loi dans `:core:model`, et le reste à la CI

`InterlocutorIdentityRepaint.kt` + `ConversationMergeRules.identityUpdated`
vivent dans `:core:model`, du Kotlin pur, donc **prouvés en TDD local**
(`jvm-check`, 8 témoins, deux mutations rouges). Le demi-lot `sdk-core` — route
socket, binding Hilt, écriture Room — est écrit sur le patron exact de
`UserRepaintBinding` / `SenderRepaint` et n'est prouvé que par `android.yml`.

Trois règles de forme, chacune avec sa raison :

- « complète » décide du sens de l'absence — un contour absent est un contour
  RETIRÉ — donc la repeinture **REMPLACE** là où `ApiParticipant.hydrated`
  (qui complète une personne RÉDUITE) préserve ;
- **seule une identité VERSIONNÉE repeint** : sans version, la personne vient
  d'une charge qui ne la portait pas, et on ne sait pas distinguer « contour
  retiré » de « contour non servi » ;
- **la bannière d'un décor existant est préservée.**

### Et `jvm-check` ne tourne PAS dans un conteneur de session, sans un drapeau

`./apps/android/meeshy.sh jvm-check` échoue sur
`build-artifacts.signal.org` (403 du proxy sortant) : le projet compile aussi
`:core:crypto` et `:core:e2ee`, qui dépendent de `org.signal:libsignal-client`.
`-PjvmCheckModelOnly` les exclut et rend la boucle locale praticable. Le
bandeau d'`apps/android/CLAUDE.md` annonce « deux minutes » sans ce drapeau —
une sixième espèce de rouge d'environnement, voisine de celle des binaires
média de la passerelle : rien à corriger dans le dépôt, un fait à connaître.

## La comptabilité (#23383)

- **`perIp` à côté de `perAccount`** (`routes/stickers.ts`) : la config de
  l'adresse SIGNÉE vient d'un NOM et déclare ses trois gardes. Son
  `skipOnError: true` **diverge** de celui de `perAccount`, et la raison est
  écrite sur place : ce débit borne un VOLUME d'octets, la loi de lecture est
  rejouée à chaque requête par `resolveFileRouteVerdict`, et un compteur en
  panne fermerait l'affichage de tous les stickers de toutes les bulles pour
  n'économiser aucune garde d'accès. Les deux valeurs posées sont celles qui
  étaient HÉRITÉES : le geste ne change pas, il se déclare.
- **Les deux `TS2554`** : le double Prisma `findFirst` ne déclarait pas son
  argument, donc `toHaveBeenCalledWith` y était typé « 0 argument attendu ». Le
  plafond ne monte pas — c'est un plancher.
- **Les deux références de balayage** montent avec leur ligne de provenance
  (date, événement, issue) : 198 → 199 côté Swift, 168 → 169 côté Android.

## Preuve

| garde | verdict |
|---|---|
| `packages/shared` — suite complète | **537 fichiers, 13 517 témoins verts** |
| `packages/shared` — les 27 cliquets de `__tests__/ci/` | 237 verts, parité **3 clients sur 3** |
| `apps/web` — suite complète | **3 197 fichiers, 40 391 témoins verts** |
| `apps/web` — `bun run build` | **vert** (PWA v2.0.0, 2 046 entrées de precache) |
| `apps/web` — `people/identity-updated.test.ts` | **8/8** |
| `apps/web` — `my-portrait.test.ts` + `socket.test.ts` | **59/59** |
| `:core:model` — `jvm-check -PjvmCheckModelOnly` | BUILD SUCCESSFUL ; `InterlocutorIdentityRepaintTest` **8/8** (relevé dans le rapport JUnit) |
| passerelle — `rate-limit-key-route-config-sweep` | **25/25** |
| passerelle — `fileRouteVerdict.library-sticker` + `account-keyed-rate-limit-sweep` | verts |
| passerelle — `tsc-never-loaded-tests-ratchet`, rejoué SEUL (`jest -i`) | **2/2** ; mesure directe : **76** non muettes pour un plafond de 76, dont **0** dans le fichier corrigé |

**Quatre mutations prouvées ROUGES** : la création de la case `profileDecor`,
les deux gardes de version du web, la préservation de la bannière et la garde
de version d'Android.

### Deux rouges d'INSTRUMENT, rencontrés en produisant cette preuve

Aucun des deux n'appartient au dépôt, et les deux sont consignés dans
`tasks/lessons/un-instrument-de-mesure-casse-rend-un-zero-rassurant.md`.

1. **Mon filtre de mesure rendait `0` là où le cliquet mesurait 78.** `grep -E`
   ne connaît pas `\d` (POSIX ERE), donc la commande ne matchait RIEN — et un
   filtre qui ne matche rien rend le même chiffre qu'un corpus vide. C'est « un
   rouge pose une question, un vert n'en pose aucune » appliqué à l'INSTRUMENT
   qu'on fabrique, pas à l'artefact qu'on lit.
2. **Le cliquet de typecheck a rendu un rouge qui accusait sa propre garde de
   non-vacuité**, lancé parmi trois suites en parallèle : `tsc` demande ≈ 4,4 Go
   et meurt sans écrire une ligne. Rejoué SEUL : 2/2. **Septième espèce de rouge
   d'environnement**, et celle dont le symptôme ressemble le moins à sa cause —
   la preuve, au passage, que la borne de non-vacuité valait son prix : sans
   elle, ce run aurait rendu « 0 ≤ 76 », VERT.

## Suivis ouverts

- **`android.yml` et `ci.yml` sur la PR #23385** sont la seule preuve du
  demi-lot `sdk-core` : les conteneurs n'atteignent pas `dl.google.com`.
- **#23395 — le bandeau Android annonce `jvm-check` en deux minutes sans dire
  que `-PjvmCheckModelOnly` est nécessaire derrière un proxy sortant.** Ouverte.
- **`dev-verte.mjs` ne voit que `ci.yml`** — suivi du cycle 244, intact : la
  commande d'ouverture de la routine a une portée qu'elle n'annonce pas.
- **#23396 — un rouge hérité de `dev` a un porteur** (voir l'encadré
  ci-dessus). Le remède n'est pas une interdiction : un lot n'a pas à solder la
  dette d'un autre. C'est de faire DIRE au constat ce qu'il implique — « ce
  rouge n'est pas de moi ET il n'est de personne » — et de l'outiller dans
  `dev-verte.mjs` plutôt que dans une convention de prose. Ouverte.
- **Suivis des cycles précédents intacts** : **#22338**, **#22130**, C5–C7 de
  l'audit, **S6 du cycle 240**, **#22060**, **#21993**, **#21661**, **#21721**,
  **#21625 pt 2**, **#21683**, et les trois suivis du cycle 243.
