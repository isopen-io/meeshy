# 2026-11-29 — Le cache des préférences n'avait rien ENTRE « lire le cache » et « lire la base » (#21008)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-8n0de8` · **Issue** : #21008

Suivi ouvert par l'audit adversarial de #20978 (constat 6a), repris au titre de
« te baser sur le précédent développement de la routine ».

## Le défaut

`loadPrivacyPreferencesCached` lisait le cache, et sur un miss lisait la base
puis mettait en cache. **Rien entre les deux** : K appels concurrents pour le
MÊME identifiant sur un cache froid déclenchaient K `loadStoredPrivacyPreferences`,
dont K−1 de travail jeté. C'est le *cache stampede*, et il est invisible aux
témoins de valeur — chaque appel rend la bonne réponse.

Où il se payait : au démarrage du processus, après une invalidation, et sur toute
cohorte qui revient en même temps — c'est-à-dire sur une **tempête de
reconnexion**, le moment précis où la passerelle a le moins de marge. Le drain de
reconnexion (#20978) lit la préférence une fois par conversation avec arriéré et
part en parallèle : 3 conversations ⇒ 3 lectures, **mesuré**.

## La réparation

Une carte de promesses EN VOL à côté du cache de valeurs : le premier appelant
pose sa promesse, les suivants l'attendent. Le grain est l'**identifiant**, pas
le lot — les appelants demandent des lots qui se CHEVAUCHENT (un éventail par
conversation, une page de membres), jamais le même lot deux fois, donc un
dédoublonnage au grain du lot ne joindrait presque jamais.

Les deux pièges que l'issue nommait, et ce que chacun a coûté à écrire :

| piège | la forme retenue |
|---|---|
| une promesse RETENUE après un rejet mémorise la panne | retrait **synchrone**, dans le premier gestionnaire attaché à la lecture, dans les DEUX issues — pas un `.finally` sur une chaîne détachée, qui laisserait un appelant voir l'entrée d'une lecture déjà rejetée |
| la carte en vol doit être BORNÉE elle aussi | `BoundedTtlCache({ maxSize })` **sans TTL** : l'entrée se retire d'elle-même, donc une expiration n'aurait rien à rattraper qu'un règlement, et elle créerait un état — « en vol mais expiré » — dont la suppression ne se distingue plus de celle d'une entrée NEUVE pour le même identifiant |

Et deux choses que l'issue ne demandait pas :

- **Le retrait compare l'IDENTITÉ** de la promesse. Une entrée évincée (FIFO) ou
  abandonnée puis reconstituée par un autre appelant ne doit pas être retirée par
  la nôtre. Il faut **trois** appelants pour l'observer, et c'est pourquoi la
  première rédaction du lot n'avait aucun témoin dessus (voir ci-dessous).
- **Aucun `void` sur promesse détachée.** `Promise.all` attache un gestionnaire à
  chacune des promesses jointes : une lecture qui lève ne laisse aucun rejet sans
  écouteur, sans qu'il faille une chaîne `.catch().finally()` à côté (§ Critical
  Gotchas du `CLAUDE.md` de la passerelle).

## Ce que le lot a trouvé en chemin, et qui n'était pas dans l'issue

### Une RACE que `invalidatePrivacyPreferences` ne pouvait pas gagner — antérieure au lot

`invalidatePrivacyPreferences` purge le cache de VALEURS. Elle ne peut rien
contre une lecture **partie avant elle**, qui remet sa valeur périmée dans ce
cache APRÈS la purge, pour les cinq minutes du TTL.

C'est **mot pour mot le symptôme que ce module existe pour supprimer** — son
en-tête l'écrit : « couper ses accusés de lecture prenait effet jusqu'à cinq
minutes plus tard, pendant lesquelles le serveur diffusait exactement ce que
l'utilisateur venait de demander de taire ».

**Mesuré sur `origin/dev` NU** : même séquence, même résultat. Le défaut est
antérieur à la carte en vol et n'est pas aggravé par elle — la fenêtre ne change
pas de durée, et l'écriture périmée part une fois au lieu de K. Il est fermé ici
parce que c'est ce lot qui a fait de « une lecture en cours » une chose nommée.

Un compteur d'invalidations GLOBAL, capturé au départ de la lecture et confronté
à sa résolution ; l'appelant reçoit toujours ce que la base a rendu, seul le
RANGEMENT est conditionnel. Global plutôt que par utilisateur pour deux raisons
mesurées : une carte de générations serait une seconde structure à borner, et
**bornée elle PERDRAIT des générations**, c'est-à-dire autoriserait la
mémoïsation périmée qu'on vient d'interdire ; et sa grossièreté ne coûte qu'un
remplissage de cache SAUTÉ, qui se trompe toujours du côté de la fraîcheur.

L'invalidation ABANDONNE en plus la lecture en vol : la laisser servirait au
prochain appelant la valeur d'avant l'écriture, sans aucune lecture pour la
contredire.

> **Deux moitiés, et la seconde n'est pas couverte par la première.**
> Disqualifier la mémoïsation d'une lecture périmée ne dit rien de ce qu'on sert
> à l'appelant SUIVANT.

### Le double de `PrivacyPreferencesService` du harnais socketio ne porte pas `shouldShowReadReceipts`

Trouvé en voulant mesurer le drain avec le vrai service :
`message-new-parity-mocks` remplace la classe par un objet à DEUX méthodes
(`getPreferences`, `getPreferencesForUsers`). `broadcastReadStatus` appelle
`shouldShowReadReceipts` — le `TypeError` est **avalé** par le `catch` de
l'éventail, et le drain n'émet **aucun accusé**, sans qu'un témoin rougisse.

Sur les onze fichiers de cette famille, **un seul** surcharge la méthode (celui
des accusés du drain) ; `drain-history-floor` et `drain-message-liveness` font
courir le drain sans elle. Aucun des deux ne MENT sur son sujet — mais c'est le
patron exact que le `CLAUDE.md` de la passerelle décrit sous « Un double PARTIEL
d'un module perd en silence tout ce que le module GAGNE », trouvé pour la
quatrième fois. **Suivi : #21025** — pas réparé ici, parce que rendre la méthode
réelle ferait émettre des accusés à deux fichiers qui n'en attendent pas, et
qu'un lot qui gouverne une surface jusque-là libre ne doit rien y décider
d'autre.

### Et l'atténuation de #20978 est RETIRÉE

Le drain lisait la préférence une fois avant l'éventail et JETAIT son résultat —
un ORDRE, pas un verdict, posé uniquement parce que la déduplication manquait.
Mesuré dans les deux sens : la prémisse de l'atténuation était **juste** (sans
déduplication et sans elle : 3 conversations ⇒ 3 lectures ; avec elle ⇒ 1), et
elle est désormais **sans objet** (avec la déduplication et sans elle ⇒ 1).

> **Une défense posée chez un appelant ne protège que cet appelant-là.** La même
> protection dans l'unité partagée couvre tous les appelants du cache. Le lot a
> d'abord écrit « ses SEPT appelants » dans le commentaire, puis les a COMPTÉS :
> **vingt-et-un sites d'appel, dix-neuf fichiers**. Le commentaire ne porte donc
> aucun nombre — il porte la commande qui les relève.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `privacy-cache.test.ts` | **16 verts** (8 d'avant + 8 neufs) |
| `drain-delivery-receipt-scope.test.ts` | **9 verts** (8 d'avant + 1 neuf) |
| les deux cliquets de taille, le cliquet de promesses détachées | **verts** |

Mutations prouvées — chacune nomme ce qui tombe, et les deux premières font
tomber des témoins ANTÉRIEURS au lot :

| mutation | ce qui tombe |
|---|---|
| ne pas consulter la carte en vol | les 3 témoins de jointure + la mesure du drain |
| la promesse en vol survit à son rejet | « la panne n'est pas mémorisée » **+ le témoin d'échec d'avant le lot** |
| l'entrée n'est pas retirée à la résolution | « la promesse disparaît » **+ les 2 témoins d'invalidation d'avant le lot** |
| la carte en vol n'est plus bornée | « la carte en vol est BORNÉE » |
| mémoïser sans regarder le compteur d'invalidations | « une invalidation PENDANT une lecture en vol n'est pas écrasée » |
| l'invalidation n'abandonne pas la lecture en vol | « l'appelant suivant repart de la base » |
| retrait INCONDITIONNEL (sans identité) | « une lecture abandonnée n'emporte pas l'entrée de celle qui l'a remplacée » |

### Deux défauts de MES témoins, trouvés en les faisant tomber

- **Mon nouveau `describe` était de PREMIER niveau**, donc sans les crochets du
  bloc voisin : le cache de valeurs survivait d'un témoin au suivant et servait
  `USER` déjà chaud. Trois des cinq premiers témoins mesuraient alors un chemin
  **sans miss**, c'est-à-dire exactement l'absence du mécanisme qu'ils gardent.
- **`oid()` TRONQUE à 24 caractères** : « conv-receipt » en fait déjà exactement
  24, donc `oid('conv-receipt-b')` rendait le MÊME identifiant. Mes trois
  conversations n'en étaient qu'une, et la mesure du drain comptait une
  diffusion en croyant en compter trois — elle aurait rendu « 1 lecture » quelle
  que soit l'implémentation.

> Les deux ont la même forme : **un témoin de VOLUME dont le harnais réduit le
> volume ne mesure plus rien, et il le fait en passant au VERT.**
