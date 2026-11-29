## Le cache des préférences de confidentialité déduplique ses lectures EN VOL, et une invalidation gagne contre une lecture déjà partie (2026-11-29, #21008)

**Date** : 2026-11-29 · **Issue** : #21008 · **Suivi ouvert** : #21025

### Décision

`loadPrivacyPreferencesCached` (`services/preferences/privacy-cache.ts`) tient
désormais **deux** structures, et la seconde est la pièce qui manquait entre
« lire le cache » et « lire la base » :

| structure | ce qu'elle garde | sa borne |
|---|---|---|
| `PRIVACY_PREFERENCES_CACHE` | les valeurs résolues | 5 000 entrées, TTL 5 min |
| `PRIVACY_PREFERENCES_IN_FLIGHT` | une promesse par identifiant EN COURS de lecture | `PRIVACY_PREFERENCES_IN_FLIGHT_MAX`, **sans TTL** |

Le grain de la carte en vol est l'**identifiant**, pas le lot : les appelants
demandent des lots qui se CHEVAUCHENT (un éventail par conversation, une page de
membres), jamais le même lot deux fois.

Trois propriétés, chacune gardée par un témoin et prouvée par mutation
(`src/__tests__/unit/services/preferences/privacy-cache.test.ts`) :

1. **K appels concurrents pour le même identifiant ⇒ UNE lecture**, et un appel
   qui demande un identifiant déjà en vol plus un neuf ne redemande que le neuf.
2. **Une promesse en vol ne survit pas à son rejet.** Le retrait est SYNCHRONE,
   dans le premier gestionnaire attaché à la lecture, dans les DEUX issues. Un
   retrait différé (`.finally` sur une chaîne détachée) laisserait un appelant
   voir l'entrée d'une lecture déjà rejetée — c'est-à-dire mémoriser la panne,
   l'inverse exact du fail-OPEN que ce module tient.
3. **Le retrait compare l'IDENTITÉ** de la promesse : une entrée évincée ou
   abandonnée puis reconstituée par un autre appelant n'est pas retirée par la
   nôtre. Il faut TROIS appelants pour l'observer.

### Pourquoi la carte en vol est sans TTL

L'entrée se retire d'elle-même dans les deux issues : une expiration n'aurait
rien à rattraper qu'un règlement. Elle introduirait en revanche un état — « en
vol mais expiré » — dont la suppression ne se distingue plus de celle d'une
entrée NEUVE pour le même identifiant, c'est-à-dire qu'elle **casserait la
propriété 3**. Le seul cas où l'entrée ne se retire pas est une promesse qui ne
se règle JAMAIS, et c'est la borne de TAILLE qui le transforme en dépense fixe :
l'entrée la plus ancienne est évincée (FIFO), au pire coût d'une lecture
dupliquée pour un appelant ultérieur.

### Et une invalidation gagne contre une lecture déjà partie

Défaut **antérieur** à ce lot, mesuré sur `origin/dev` nu, et fermé ici parce que
c'est ce lot qui a fait de « une lecture en cours » une chose nommée.

`invalidatePrivacyPreferences` purge le cache de VALEURS. Elle ne pouvait rien
contre une lecture partie AVANT elle, qui remettait sa valeur périmée dans ce
cache APRÈS la purge, pour les cinq minutes du TTL — c'est-à-dire **le symptôme
que ce module existe pour supprimer** (son en-tête : « couper ses accusés de
lecture prenait effet jusqu'à cinq minutes plus tard »).

Deux moitiés, et la seconde n'est pas couverte par la première :

- un compteur d'invalidations **global**, capturé au départ de la lecture et
  confronté à sa résolution. L'appelant reçoit TOUJOURS ce que la base a rendu ;
  seul le RANGEMENT est conditionnel ;
- l'invalidation **abandonne** la lecture en vol : la laisser servirait au
  prochain appelant la valeur d'avant l'écriture, sans aucune lecture pour la
  contredire.

**Global plutôt que par utilisateur**, et ce n'est pas une approximation : une
carte de générations serait une seconde structure à borner, et **bornée elle
PERDRAIT des générations**, c'est-à-dire autoriserait la mémoïsation périmée
qu'on vient d'interdire. La grossièreté du compteur unique ne coûte qu'un
remplissage de cache SAUTÉ — la valeur servie reste juste, la lecture suivante
repart de la base — et elle se trompe toujours du côté de la FRAÎCHEUR. Les
préférences changent rarement : c'est l'hypothèse qui porte déjà le TTL.

### Conséquence : l'atténuation de #20978 est retirée

`socketio/drainDeliveryReceipt.ts` lisait la préférence une fois avant l'éventail
et JETAIT son résultat — un ORDRE, pas un verdict, posé uniquement parce que la
déduplication manquait. Mesuré dans les deux sens
(`drain-delivery-receipt-scope.test.ts` § « le drain ne paie qu'UNE lecture de
préférence pour K conversations ») : la prémisse de l'atténuation était JUSTE
(sans déduplication et sans elle, 3 conversations ⇒ 3 lectures ; avec elle ⇒ 1),
et elle est désormais SANS OBJET (avec la déduplication et sans elle ⇒ 1).

> **Une défense posée chez un appelant ne protège que cet appelant-là.** La même
> protection dans l'unité partagée couvre tous les appelants du cache. Le
> commentaire du drain ne porte aucun NOMBRE d'appelants, il porte la commande
> qui les relève : ce lot a d'abord estimé sept et mesuré vingt-et-un.

### Ce que cette décision ne tranche pas

Le double de `PrivacyPreferencesService` du harnais socketio ne porte pas
`shouldShowReadReceipts`, le `TypeError` est avalé, et le drain n'émet aucun
accusé sous ce harnais sans qu'un témoin rougisse — **#21025**. La mesure du
drain de ce lot DÉCLARE sa couture (le site d'appel branché sur le vrai cache
partagé) au lieu de la nier.
