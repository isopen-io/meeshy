# Architecture cible de la passerelle, et le chemin pour y aller

Ce document dit où aller et dans quel ordre. Les défauts isolés sont dans [`fiches/`](fiches/), les chiffres dans [`mesures.md`](mesures.md).

## 1. Le constat en une phrase

La passerelle est juste dans ses règles (présence, blocage, confidentialité, idempotence) et coûteuse dans ses lectures : **le prix d'un geste dépend trop souvent de la taille de la plateforme au lieu de dépendre du compte qui le fait.** Quatre causes couvrent l'essentiel des lenteurs mesurées.

| Cause | Ce qu'elle produit | La règle qui l'empêche |
|---|---|---|
| Un filtre qui traverse une relation Prisma (`participants: { some: … }`) | un `$lookup` sur toute la collection, avant de filtrer | résoudre d'abord les identifiants du lecteur, puis filtrer par `id: { in }` |
| Un `take` imbriqué sur une relation « plusieurs » | tous les enfants de tous les parents chargés, puis coupés en mémoire | une lecture bornée par page, dans un second temps |
| Un `OR` de deux `in`, ou un tri sans index terminé par `id` | parcours complet ou tri en mémoire | deux lectures indexées, ou un index `(clé, date, id)` |
| Une liste vide dans un filtre (`in: []`, `OR: []`) | la collection entière relue pour ne rien trouver, et les autres branches du `OR` perdent leur index | posée une fois au client de base (`utils/prisma-empty-lists.ts`, #26570) : rien à écrire dans les lectures. Dans le doute, elle rend le filtre d'origine : Prisma ignore une branche sans condition (`{}`, `undefined`), et un `OR` imbriqué qui n'en a plus d'autre laisse tout passer |

## 2. La cible : quatre couches, une seule direction

```
routes/ et socketio/   les portes : lire la demande, vérifier qui parle, répondre
        ↓
services/              les règles et leurs effets, une famille par dossier
        ↓
utils/                 des fonctions sans état
runtime/               compose le tout, une fois, au démarrage
```

**Pas de conteneur d'injection ni de bibliothèque.** 21 registres sont posés à la main aujourd'hui (`setSharedNotificationService`, `setPairNotificationBudgetRedis`…), dont 9 ne transportent que « io » ou « redis ». Le problème n'est pas l'absence d'outil : ils se posent à des endroits différents. Un objet typé, construit une fois, suffit et se lit :

```ts
// src/runtime/createRuntime.ts
export type GatewayRuntime = {
  readonly prisma: PrismaClient;
  readonly cache: CacheStore;
  readonly io: () => ServerEmitIO | undefined; // résolu à l'appel : les sockets naissent après les routes
  readonly push: PushNotificationService;
  readonly notifications: NotificationService;
  readonly status: StatusService;
  readonly engagement: EngagementService;
  readonly lifecycle: Lifecycle; // onStop(nom, fn) ; chaque fermeture est isolée des autres
};
```

**Règle des exemplaires.** Un service *sans* état se construit où l'on veut. Un service *avec* état (cache, verrou, minuterie, disjoncteur) n'a qu'un point d'accès, `xServiceFor(prisma)`, sur le modèle d'`engagementScaleServiceFor`.

## 3. Les cinq redécoupages utiles

Chacun se fait **après** les correctifs de son domaine : on ne déplace pas du code qui va disparaître. Un commit qui déplace ne corrige rien ; un commit qui corrige ne déplace rien.

### 3.1 L'envoi d'un message : un seul diffuseur

Aujourd'hui, deux diffuseurs jumeaux (REST/agent et WebSocket) construisent chacun leur `message:new`. Une suite de parité les tient alignés, et liste des écarts admis.

1. `SendContext` : l'expéditeur, sa participation et la conversation, lus une fois à l'admission, puis passés à la suite.
2. `buildNewMessagePayload` : une charge et une série de gardes pour les deux transports.
3. `broadcastNewMessage` unique : salles, pastilles, file hors ligne, accusé groupé.
4. L'éventail de notifications par tranches (livré, #26453).

Le lot est fini quand la liste des écarts admis de `message-new-producer-parity.test.ts` est vide.

### 3.2 La lecture : trois étages, une borne à chacun

1. **Périmètre** : les identifiants que le lecteur peut ouvrir, par l'index `[userId, isActive]` de `Participant`.
2. **Page** : les lignes de la page, avec leurs colonnes et leurs relations uniques.
3. **Enrichissement** : aperçu, membres, non-lus, accusés, chacun par une lecture bornée par la page.

Les deux grands gestionnaires (874 lignes pour la liste, 798 pour les messages) se découpent ensuite le long de ces étages.

### 3.3 Les appels : un seul écrivain de fin, un seul diffuseur

> **Mis à jour le 26 décembre** : le découpage est fait, avec un module par événement (`call-*-event(s).ts`) ; `setupCallEvents` passe de 2 261 à 93 lignes, à comportement constant. Restent les changements de comportement : armer le minuteur de sonnerie avant l'éventail (étape 2), extraire le tampon des offres (étape 3), un seul écrivain de fin (étapes 4 et 5).

`setupCallEvents` faisait 2 261 lignes et dix endroits savent terminer un appel. C'est cette dispersion, plus que la complexité du sujet, qui a produit les défauts de fin d'appel.

| Étape | Contenu | Taille |
|---|---|---|
| 0 | témoin d'inventaire : la liste ordonnée des événements inscrits | S |
| 1 | `call-liveness-events.ts`, `call-transcription-events.ts`, `call-ice-events.ts` | ≈ 420 lignes |
| 2 | `call-start-events.ts` ; armer le minuteur de sonnerie **avant** l'éventail | ≈ 275 lignes |
| 3 | `CallOfferBuffer`, puis `call-negotiation-events.ts` | ≈ 630 lignes |
| 4 | `call-termination.ts` (`announceCallEnded`), copies remplacées une par une | ≈ 880 lignes |
| 5 | `terminateCall(callId, decide)` dans `CallService` : lit, décide, écrit sous version, relit sur conflit | un écrivain au lieu de dix |

À trancher et à écrire avant l'étape 4 : `call:leave` attend le résumé, `call:end` le détache. Garder la version détachée.

### 3.4 La traduction et la voix : trois responsabilités au lieu d'un service de 2 942 lignes

1. `TranslatorLink` : seul à savoir si le traducteur vit. Une demande, un envoi, une échéance donnée par l'appelant.
2. `textResults`, `audioResults`, `voiceDispatch`, `messageDispatch` : un fichier par résultat ; le service actuel reste une façade fine, aucun appelant ne change.
3. Une entrée des médias : envoi direct borné, TUS au-delà, une seule porte pour ffmpeg.

### 3.5 Les tâches de fond : un registre

Une table `{ nom, cadence, au démarrage, exécution }` parcourue par une boucle, qui rend un seul arrêt. Elle remplace environ 25 paires « démarrer / arrêter » recopiées et la longue fermeture de `server.ts`.

## 4. Ce qui prépare 100 000 utilisateurs

- **Une politique de panne par dépendance.** MongoDB est indispensable : `503` en 3 s, jamais `401`. Redis est facultatif : échéance courte, puis mémoire du processus. Le traducteur est facultatif : son état se lit à ce qu'il répond.
- **Adaptateur de grappe à la demande.** En mémoire quand `GATEWAY_INSTANCES=1`, Redis au-delà.
- **Un résultat de traduction appartient à la passerelle qui l'a demandé.** Le canal PUB/SUB sert tous les résultats à toutes les passerelles : à deux, chaque traduction serait écrite et comptée deux fois.
- **L'audience du fil.** Prisma traduit `in: [...]` en une suite de `$eq` : 200 identifiants 24 ms, 1 000 92 ms, 5 000 environ 2 s, contre 1 à 3 ms pour un `$in` natif. Choisir les identifiants de la page par `aggregateRaw`, puis charger ces publications avec Prisma.

## 5. L'ordre conseillé

| Rang | Lot | Effort | Dépend de |
|---|---|---|---|
| 1 | Finir les correctifs mesurés (fiches « à faire ») | S à M | — |
| 2 | Cliquets de direction : couches, cycles, `take` imbriqué, `new` interdit pour un service à état | S | — |
| 3 | `services/access/` : la loi d'accès sort de `routes/` | M | 2 |
| 4 | `services/device-state/` : un registre typé au lieu de quatre listes de douze relais | S puis M | 2 |
| 5 | Diffuseur unique (§ 3.1) | L | correctifs d'envoi |
| 6 | Appels, étapes 0 à 5 (§ 3.3) | L | correctifs d'appel |
| 7 | Traduction (§ 3.4) | L | correctifs de traduction |
| 8 | `createRuntime.ts` et registre des tâches (§ 2, § 3.5) | M | — |
| 9 | TypeScript strict, un dossier à la fois | continu | cliquet par fichier |

**Pourquoi les cliquets passent avant les déplacements :** le dépôt reçoit plusieurs lots par jour. Sans garde, le premier lot voisin réintroduit ce qui vient d'être rangé.

**Le dossier `services/` à plat** (138 fichiers à la racine) ne se range pas d'un coup : un fichier rejoint son dossier de domaine dans le lot qui le modifie déjà, par `git mv`. Un cliquet interdit seulement d'ajouter un fichier à la racine.
