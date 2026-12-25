# Contenus et publications

7 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## contenus-publications-1 · Une vue dont l'écriture échoue est perdue pour toujours : le serveur répond « enregistré » et garde le reçu qui bloque le renvoi

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26475

**Où** : `src/services/posts/postReach.ts:255-271`, `src/routes/social/events.ts:228-236`, `src/routes/social/events.ts:545-558`, `src/services/posts/anonymousReach.ts:147-163`, `src/routes/social/events.ts:612-625`

**Vérifié dans le code** : services/gateway/src/services/posts/postReach.ts:266-270 : recordView avale toujours l'erreur et rend false ; routes/social/events.ts:235-236 compte la vue quand même ; anonymousReach.ts garde aussi son catch par vue.

### Preuve

Code : `recordView` attrape toute erreur autre que P2002, journalise « recordView failed » et rend `false` (postReach.ts:266-270). `applyViews` ne distingue pas ce `false` et exécute sans condition `recorded += 1; counted([event]);` (events.ts:235-236). `orReleaseReceipts` ne rend donc jamais le reçu.

Exécuté sur la passerelle compilée, base neuve, index de démarrage posés par `ensureSocialEventIndexesByCommand`, une seule écriture `postView.create` mise en échec (P2024) :
- témoin sans panne : `recorded 1 | PostView 1 | viewCount 1`
- panne : `recorded 1 | PostView 0 | viewCount 0`
- renvoi du MÊME eventId, base rétablie : `recorded 1 | PostView 0 | viewCount 0`
La vue n'est jamais comptée. Le chemin sans compte a la même forme (catch par vue dans `creditAnonymousViews`, puis `counted(ofType('view'))`) : lu, pas exécuté.

### Effet

Pendant une courte panne MongoDB ou une saturation du pool, chaque vue envoyée est perdue. Le client reçoit 200, vide sa file, et même un renvoi serait pris pour un rejeu. L'auteur voit un compteur de vues trop bas et aucune réponse en erreur ne le signale.

### Correctif

1) src/services/posts/postReach.ts, fin du catch de `recordView` :
AVANT
    log.warn('recordView failed', {
      postId,
      error: errorIdentity(error),
    });
    return false;
APRÈS
    log.warn('recordView failed', {
      postId,
      error: errorIdentity(error),
    });
    throw error;
(la branche P2002 qui rend `false` ne change pas)

2) src/routes/social/events.ts, `applyViews` :
AVANT
  let recorded = 0;
  for (const event of events) {
    const isNewView = await deps.postService.recordView(event.postId, actor.userId, event.durationMs, { ... });
    recorded += 1;
    counted([event]);
APRÈS
  let recorded = 0;
  const echecs: unknown[] = [];
  for (const event of events) {
    let isNewView: boolean;
    try {
      isNewView = await deps.postService.recordView(event.postId, actor.userId, event.durationMs, { ... /* inchangé */ });
    } catch (error) {
      echecs.push(error);
      continue;
    }
    recorded += 1;
    counted([event]);
et, juste avant `return recorded;` :
  if (echecs.length > 0) throw echecs[0];
L'erreur remonte APRÈS la boucle : les vues réussies gardent leur reçu, seules les vues en échec rendent le leur, et la route répond 5xx.

3) src/services/posts/anonymousReach.ts, `creditAnonymousViews` : ajouter un paramètre optionnel `onCounted?: (view: AnonymousViewInput) => void`, l'appeler juste après `counted += 1`, garder l'erreur dans un tableau `echecs` au lieu de l'avaler, et la relancer après la boucle. Dans events.ts, porter l'événement avec la vue et remplacer `counted(ofType('view'))` par un `counted([event])` appelé depuis `onCounted`.

À livrer avec le constat sur `Promise.all` ci-dessous : ce correctif rend les relances plus fréquentes.

### Pourquoi cette solution

Le mécanisme de reçus rendus existe déjà et promet « le comptage ne perd rien » (#10553) ; il suffit de cesser de lui cacher l'échec. Écarté : rendre le reçu tout en répondant 200, car le client viderait sa file et la vue serait perdue quand même.

### Témoin à écrire

Nouveau fichier src/__tests__/unit/routes/social/events-view-write-failure.test.ts : `recordView` rejette une fois, puis réussit. Assertions : le premier appel rejette et émet une commande `delete` sur ContentEvent avec la clé de cet événement ; avec deux vues dont une échoue, seule la clé de l'échec est rendue. Rouge avant : l'appel se résout avec `recorded: 1` et aucun `delete` ne part. Le témoin `src/__tests__/unit/services/PostService.test.ts:766` (« returns false (no throw) when a DB error occurs ») fige le défaut : le remplacer par `await expect(...).rejects.toThrow('DB error')`.

### Risque et compatibilité

Le web garde son lot et réessaie sur tout statut >= 500 : une vue qui échouerait à chaque fois retiendrait la file du client. Les vues sans `eventId` (anciens clients) déjà comptées dans le lot repassent au renvoi ; la ligne PostView étant unique par lecteur, le compteur de lecteurs ne bouge pas, mais vérifier la durée cumulée. L'alias `POST /posts/:postId/view` répondrait 500 au lieu de `viewed: true` pendant la panne. Les suites viewerAudienceSeparation-20720, unitaryAccessSeparation-20720 et recordViewReferenceAccess attendent `false` pour un post hors audience : ce cas ne change pas.

### Correction apportée par la contre-vérification

Isoler le crédit de la racine dans son propre try/catch (journal, sans relancer) et ne relancer que les échecs survenus AVANT ou PENDANT le crédit du post affiché. Côté anonyme, appeler onCounted juste après `counted += 1`, avant la racine. Dire aussi qu'un lot rejoué recompte viewCount pour les anciens événements sans eventId. Remplacer le témoin PostService.test.ts:767.

---

## contenus-publications-3 · Une vue coûte environ 44 commandes MongoDB, dont 21 pour relire tout le détail du post afin d'y prendre trois champs

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26475

**Où** : `src/routes/social/events.ts:228-252`, `src/routes/social/events.ts:282-283`, `src/services/posts/postReach.ts:172`, `src/services/PostService.ts:607`

**Vérifié dans le code** : services/gateway/src/routes/social/events.ts:282 appelle toujours getPostById pour chaque vue, et postReach.ts:172 recalcule le filtre de visibilité à chaque événement.

### Preuve

`broadcastStoryViewed` appelle `getPostById(targetId, actor.userId)` pour CHAQUE vue, puis sort aussitôt si `post.type !== 'STORY'`. De son côté, `recordView` recalcule `visibilityFilter(userId)` à chaque événement alors que le lecteur est le même pour tout le lot.

Mesuré sur la passerelle compilée, 20 posts publics, événements `query` de Prisma :
- 1 vue d'un POST : 48 commandes, dont 21 dans `getPostById`, 0 diffusion
- 10 vues de POST dans un lot : 444 commandes, dont 211 dans `getPostById`, 0 diffusion
- 10 impressions, pour comparaison : 8 commandes

Avec le correctif simulé, 10 vues :
- lecture légère seule : 244 commandes
- lecture légère et filtre calculé une fois par lot : 145 commandes

Les durées ne sont pas citées pour l'après : la machine était chargée (18 de charge pour 4 cœurs) et elles ne se comparent pas.

### Effet

La vue est l'un des événements les plus fréquents. Un lecteur qui ouvre dix posts fait exécuter plus de 400 commandes à la base, en série, pour ne rien diffuser. C'est de la capacité retirée aux messages.

### Correctif

1) src/routes/social/events.ts, `broadcastStoryViewed` :
AVANT
    const post = await deps.postService.getPostById(targetId, actor.userId);
APRÈS
    const post = await deps.prisma.post.findUnique({
      where: { id: targetId },
      select: { type: true, authorId: true, viewCount: true },
    });
L'audience est déjà jugée en amont par `consumablePostAuthors` puis par `recordView`. Retirer `'getPostById'` du `Pick` de la ligne 172 et corriger le commentaire qui parle du viewer passé.

2) Dans `applyViews`, calculer le filtre une fois par lot, sans toucher PostService.ts :
AJOUTER avant la boucle
  let filtre: ReturnType<typeof buildViewerVisibilityFilter> | undefined;
  const reach = {
    prisma: deps.prisma,
    visibilityFilter: (viewer: string) => (filtre ??= buildViewerVisibilityFilter(deps.prisma, viewer)),
  };
REMPLACER `deps.postService.recordView(event.postId, ...)` par `recordView(reach, event.postId, ...)` (mêmes arguments ensuite), avec
  import { recordView } from '../../services/posts/postReach';
  import { buildViewerVisibilityFilter } from '../../services/posts/viewerAudience';

### Pourquoi cette solution

444 commandes deviennent 145 pour dix vues (-67 %) sans changer le résultat : les dix vues sont enregistrées dans les deux cas. `recordEngagementBatch` calcule déjà son filtre une fois par lot (`visibilityFilter ??=`) : c'est le modèle suivi. L'étape 1 seule tient en quelques lignes et gagne 45 %.

### Témoin à écrire

Dans src/__tests__/unit/routes/social/events.test.ts : pour un post de type POST, `getPostById` n'est jamais appelé et `post.findUnique` l'est avec exactement les trois champs (rouge avant). Pour dix vues, le constructeur du filtre est appelé une seule fois (rouge avant : dix). Garder les témoins de diffusion de `events-story-view-ghost-25120` et `events-story-view-blood-25217` en remplaçant la source simulée.

### Risque et compatibilité

`viewCount` doit rester lu APRÈS `recordView` : l'ordre actuel est conservé. Quatre suites simulent `getPostById` ou `postService.recordView` et sont à adapter. L'étape 2 fige l'audience le temps d'un lot, comme le font déjà les séances de lecture.

**À coordonner avec** : #26450 réécrit PostService.ts, donc `getPostById` lui-même ; ce correctif n'y touche pas et ne modifie que events.ts

---

## contenus-publications-7 · Au-delà de 50 séances de lecture dans un lot, les suivantes disparaissent sans être signalées, alors que la porte en accepte 200

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26475

**Où** : `src/services/posts/postReach.ts:341`, `src/routes/social/events.ts:679-692`, `src/routes/social/eventsSchemas.ts:81`

**Vérifié dans le code** : services/gateway/src/services/posts/postReach.ts:341 : sessions.slice(0, 50) coupe toujours le lot sans le dire.

### Preuve

`const capped = sessions.slice(0, 50);` dans `recordEngagementBatch`, alors que `SOCIAL_EVENTS_BATCH_CAP = 200` à l'entrée. Le web envoie jusqu'à 100 événements par lot (`apps/web/src/lib/api/social-events.ts`, `SOCIAL_EVENTS_SEND_CAP`).

Exécuté : un lot de 60 séances rend `{"recorded":50,"rejected":0}` et la base contient 50 lignes PostEngagement. Les dix autres ne sont ni enregistrées ni refusées.

### Effet

Un client resté hors ligne qui renvoie un lot de plus de 50 séances en perd une partie. Il reçoit 200 et vide sa file. Les temps de lecture et le classement qui en dépend sont faussés pour les lecteurs les plus actifs.

### Correctif

src/services/posts/postReach.ts :
AVANT
  const capped = sessions.slice(0, 50);
  ...
  for (const s of capped) {
APRÈS
  (supprimer la ligne `capped`)
  for (const s of sessions) {
La borne reste à l'entrée : 200 pour `/social/events`, 50 pour l'ancienne route (`EngagementBatchSchema`).

### Pourquoi cette solution

Une seule borne, à la porte, qui refuse au lieu de jeter en silence. Le même défaut a déjà été corrigé ainsi pour les impressions (`IMPRESSION_BATCH_CAP`). Écarté : importer la constante de la route dans le service, qui inverserait la dépendance.

### Témoin à écrire

src/__tests__/posts-engagement.test.ts : 60 séances distinctes sur des posts visibles rendent 60 et produisent 60 écritures. Rouge avant : 50.

### Risque et compatibilité

La boucle est en série : un lot de 200 séances dure plus longtemps qu'aujourd'hui. Acceptable, le lot étant déjà plafonné.

---

## contenus-publications-8 · Si une impression échoue, les ouvertures du même lot peuvent être comptées deux fois

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26475

**Où** : `src/routes/social/events.ts:524-529`, `src/routes/social/events.ts:545-558`

**Vérifié dans le code** : services/gateway/src/routes/social/events.ts:524-529 : Promise.all rejette toujours au premier échec, sans attendre les autres effets avant de rendre les reçus.

### Preuve

`await Promise.all([applyOpens(...).then((n) => { counted(...); return n; }), applyImpressions(...), applyDownloads(...), applyDwell(...)])`. `Promise.all` rejette au PREMIER échec sans attendre les autres. Le `catch` de `orReleaseReceipts` rend alors les reçus des événements absents de `settled`, donc ceux des ouvertures encore en cours, qui finiront pourtant par s'écrire. Le renvoi au même `eventId` les compte une seconde fois. Établi par lecture, pas exécuté.

### Effet

Lors d'une panne partielle de la base, le compteur d'ouvertures d'un post peut augmenter deux fois pour une seule ouverture. Le constat sur les vues perdues augmente le nombre de renvois, donc la probabilité.

### Correctif

src/routes/social/events.ts :
AVANT
    const [ouvertures, impressions, telechargements, sessions] = await Promise.all([
      applyOpens(...).then(...),
      applyImpressions(...),
      applyDownloads(...),
      applyDwell(...),
    ]);
APRÈS
    const effets = [
      applyOpens(...).then(...),
      applyImpressions(...),
      applyDownloads(...),
      applyDwell(...),
    ] as const;
    await Promise.allSettled(effets);
    const [ouvertures, impressions, telechargements, sessions] = await Promise.all(effets);

### Pourquoi cette solution

Tout est terminé avant de décider quels reçus rendre, et le premier échec remonte toujours. Aucun coût quand tout réussit : les quatre effets restent parallèles.

### Témoin à écrire

src/__tests__/unit/routes/social/events.test.ts : l'écriture des impressions rejette tout de suite, celle des ouvertures se résout 20 ms plus tard. Assertion : la clé de l'ouverture n'est pas dans la commande `delete`. Rouge avant : elle y est.

### Risque et compatibilité

En cas d'échec, la réponse attend la fin des autres effets. Aucun changement de contrat.

---

## contenus-publications-9 · Afficher les compteurs d'un son lit toutes ses utilisations et toutes les publications liées, sans borne et à chaque affichage

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26475

**Où** : `src/services/posts/soundStats.ts:100-140`, `src/routes/posts/sounds.ts:330`, `src/routes/posts/sounds.ts:367`, `src/routes/posts/sounds.ts:404`, `src/routes/posts/sounds.ts:459`, `src/routes/posts/audio.ts:100`

**Vérifié dans le code** : services/gateway/src/services/posts/soundStats.ts:108-133 : toutes les utilisations puis tous les posts liés sont lus, sans borne ni cache.

### Preuve

`soundUsage.findMany({ where: { soundId: { in: unique } } })` sans `take`, puis `post.findMany({ where: { id: { in: postIds } } })`. Le commentaire du fichier le reconnaît (« n'est pas borné ») et pose une alerte à 5 000 utilisations.

Mesuré : un son avec 4 000 utilisations fait lire 4 000 lignes puis 4 000 posts pour rendre deux nombres, en 2,8 à 5,7 s. La machine était très chargée (18 de charge pour 4 cœurs) : retenir le volume lu, pas la durée.

### Effet

Un son populaire ralentit la liste de tout le sélecteur, puisque les compteurs d'une page se calculent ensemble. Le coût grandit avec le succès du son et se répète à chaque ouverture. Effet faible tant que les sons sont peu utilisés.

### Correctif

src/services/posts/soundStats.ts : garder le calcul tel quel dans une fonction `computeSoundStats(prisma, ids)` et mettre un cache de 60 s devant.
  import { getCacheStore } from '../CacheStore';
  const SOUND_STATS_TTL_SECONDS = 60;
  const cacheKey = (id: string) => `sound:stats:${id}`;

  export async function loadSoundStats(prisma, soundIds) {
    const unique = [...new Set(soundIds)].filter((id) => !!id);
    if (unique.length === 0) return new Map();
    const store = getCacheStore();
    const cached = await Promise.all(unique.map((id) => store.get(cacheKey(id)).catch(() => null)));
    const known = new Map(unique.flatMap((id, i) => cached[i] ? [[id, JSON.parse(cached[i]!) as SoundStats] as const] : []));
    const missing = unique.filter((id) => !known.has(id));
    if (missing.length === 0) return known;
    const computed = await computeSoundStats(prisma, missing); // rend null si la base a échoué
    if (computed === null) return known;
    await Promise.all(missing.map((id) =>
      store.set(cacheKey(id), JSON.stringify(computed.get(id) ?? EMPTY_SOUND_STATS), SOUND_STATS_TTL_SECONDS).catch(() => undefined)));
    return new Map([...known, ...computed]);
  }
`computeSoundStats` rend `null` dans son `catch` au lieu d'une carte vide : un échec ne doit pas être gardé 60 s.

### Pourquoi cette solution

Un calcul par son et par minute, quel que soit le nombre de lecteurs, sans migration. Écarté pour l'instant : des compteurs enregistrés sur `Sound`, plus rapides mais à maintenir à chaque publication, suppression et expiration ; ce sera l'étape suivante si l'alerte des 5 000 se déclenche.

### Témoin à écrire

Test unitaire de soundStats : deux appels de suite pour le même son ne lisent `soundUsage` qu'une fois (rouge avant : deux). Second témoin : après un échec de la base, l'appel suivant relit.

### Risque et compatibilité

Compteurs en retard d'une minute au plus. Le cache mémoire est partagé entre tests : le vider entre les cas.

---

## contenus-publications-10 · Une lens dont les images ne s'enregistrent pas reste en attente sans images et bloque son nom

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26475

**Où** : `src/services/packs/LensPacks.ts:380-406`, `src/services/packs/LensPacks.ts:353-354`, `src/services/packs/LensPacks.ts:608-611`

**Vérifié dans le code** : services/gateway/src/services/packs/LensPacks.ts:380-406 : si l'enregistrement des images échoue, la lens créée n'est pas retirée ; au renvoi, la ligne 354 répond slug-taken.

### Preuve

`lensPack.create({ status: 'pending' })` est suivi de `lensPackAsset.createMany(...)`, sans transaction ni annulation : le `catch` ne traite que l'unicité puis relance. Au renvoi, `replacing` exige `existing.status === 'rejected'` ; la ligne orpheline est `pending`, donc la réponse est `slug-taken`. Établi par lecture, pas exécuté.

### Effet

Un créateur dont l'envoi échoue au mauvais moment ne peut plus proposer sa lens sous ce nom, jusqu'à ce qu'un modérateur refuse une proposition vide. Elle compte aussi dans son quota de propositions en attente. S'il remplaçait une version refusée, l'ancienne a déjà été supprimée.

### Correctif

src/services/packs/LensPacks.ts :
AVANT
      await this.prisma.lensPackAsset.createMany({ data: [...] });
APRÈS
      try {
        await this.prisma.lensPackAsset.createMany({ data: [...] /* inchangé */ });
      } catch (error) {
        await this.discard(row.id).catch(() => undefined);
        throw error;
      }

### Pourquoi cette solution

`discard` existe déjà et retire les images puis le pack. Écarté : une transaction autour des deux écritures, qui porterait plusieurs mégaoctets d'images et risquerait les conflits P2034.

### Témoin à écrire

src/__tests__/unit/routes/lens-packs.test.ts : `lensPackAsset.createMany` rejette une fois ; aucune ligne `lensPack` ne reste, et une seconde soumission sous le même nom est acceptée. Rouge avant : la seconde rend `slug-taken`.

### Risque et compatibilité

Si la base est toujours en panne, l'annulation échoue aussi : le cas est réduit, pas supprimé.

### Correction apportée par la contre-vérification

Garder l'annulation proposée (discard, l.608-611) ET dédoublonner les fichiers par `src` avant createMany. Ajouter un témoin avec deux références aux octets identiques : la proposition doit réussir avec un seul fichier stocké.

---

## contenus-publications-11 · Un compteur de débit dont l'expiration échoue une fois refuse ce visiteur sans fin

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26475

**Où** : `src/routes/social/anonymousReader.ts:142-150`, `src/routes/social/anonymousReader.ts:178-181`

**Vérifié dans le code** : services/gateway/src/routes/social/anonymousReader.ts:144-145 : l'expiration n'est posée qu'au premier ajout et son échec est avalé.

### Preuve

`const after = await redis.incrby(key, weight); if (after === weight) await redis.pexpire(key, WINDOW_MS).catch(() => 0);`. L'expiration n'est posée qu'au premier ajout et son échec est avalé. Les clés (`social:events:anon:reader:<clé>` et `...:address:<empreinte>`) ne portent aucune fenêtre de temps : sans expiration, le total ne redescend jamais. Établi par lecture, pas exécuté.

### Effet

Après une coupure Redis tombée entre les deux commandes, un visiteur sans compte atteint 60 événements au total et plus aucune de ses vues n'est comptée. Pour le compteur d'adresse, dont l'empreinte change chaque jour, l'effet touche jusqu'au lendemain tous les visiteurs qui partagent l'adresse.

### Correctif

AVANT
type WeightedRedis = {
  incrby(key: string, increment: number): Promise<number>;
  pexpire(key: string, milliseconds: number): Promise<number>;
};
...
    if (after === weight) await redis.pexpire(key, WINDOW_MS).catch(() => 0);
APRÈS
type WeightedRedis = {
  incrby(key: string, increment: number): Promise<number>;
  pexpire(key: string, milliseconds: number, mode: 'NX'): Promise<number>;
};
...
    await redis.pexpire(key, WINDOW_MS, 'NX').catch(() => 0);

### Pourquoi cette solution

`NX` ne pose l'expiration que si elle manque : la fenêtre garde sa durée, et un échec se répare à l'appel suivant. Un script Lua ferait la même chose avec plus de code.

### Témoin à écrire

Test de anonymousReader : un Redis simulé dont le premier `pexpire` rejette ; au second appel, `pexpire` est rappelé avec 'NX'. Rouge avant : il ne l'est jamais.

### Risque et compatibilité

Une commande Redis de plus par appel. L'option `NX` demande Redis 7 ou plus ; le dépôt utilise redis:8-alpine.
