# Positions et présence enrichie

9 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## positions-presence-enrichie-1 · Un SOS dont le push échoue, ou dont le processus s'arrête juste après l'enregistrement, n'est jamais renvoyé : un second appui et une heure de balayages ne poussent rien vers les Sangs

**Gravité** : critique · **Effort** : S · **État au 2026-12-25** : corrigé (d8418dd0f2b) · **Issue** : #26472

**Où** : `src/services/sos/sosRelay.ts:158-188`, `src/services/sos/sosRelay.ts:181-184`, `src/services/sos/sosRelay.ts:254-279`, `src/services/sos/sosRelay.ts:281-302`, `src/routes/me/sos.ts:52`

**Vérifié dans le code** : services/sos/sosRelay.ts garde à qui l'alerte reste due (`owed`) ; un nouvel appui et le balayage la relancent vers ceux-là seulement (services/relations/alertResend.ts).

### Preuve

Lu : `triggerSos` range l'épisode puis pousse ; `if (step.kind === 'already') { … return { kind: 'already', …, reached: step.stored.deliveredTo.length } }` ne relit pas qui n'a rien reçu. `sweepOne` ne regarde que l'escalade, le numéro d'urgence, l'expiration et les départs. `deliveredTo` sait pourtant qui n'a rien reçu.
Exécuté sur le vrai `sosRelay.ts` (monde de test, horloge simulée), script <banc>/zones/position-etats/sos2.ts :
- Panne APNs de 20 s : `1er appui started joints 0 alert->Sang2:ÉCHEC alert->Sang1:ÉCHEC` ; `2e appui 20 s plus tard, APNs revenu : already joints 0 pushes []` ; pendant 1 h de balayages, seuls `alert->Proche désigné`, `emergency->e1`, `ended->Proche désigné`.
- Processus arrêté pendant le premier push : avant l'arrêt, seul `sos:started->Sang2` est parti ; nouvel appui sur un processus neuf : `already joints 0 []` ; une heure de balayages : aucun push vers Sang1 ni Sang2.
Les reprises internes de `PushNotificationService` durent moins d'une seconde (2 reprises, base 200 ms, l.168-169), et un disjoncteur APNs ouvert refuse tout pendant 60 s (l.201-219). Aucun client ne lit `reached` (grep sur web, iOS, Android) : la personne n'apprend pas que personne n'a été joint.

### Effet

Une personne en danger déclenche son SOS pendant une coupure APNs/FCM de quelques secondes, un disjoncteur ouvert ou un redéploiement de la passerelle. Ses Sangs, application fermée, ne reçoivent jamais l'alerte. Appuyer encore ne change rien. Seuls les Proches désignés, s'il y en a, sont alertés après 2 minutes.

### Correctif

Tout se passe dans `src/services/sos/sosRelay.ts`. Ce correctif a été exécuté sur une copie du fichier.

1) Importer `SOS_CONFIG` depuis '@meeshy/shared/types/sos' (import de valeur ; l'import existant est un `import type`).

2) Extraire l'envoi des pushs (voir aussi le constat sur l'envoi en série) :
```ts
async function pushAlerts(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readers: readonly { readonly userId: string }[]): Promise<readonly string[]> {
  const outcomes = await Promise.all(
    readers.map(async ({ userId }) => ((await pushSafely(deps, { toUserId: userId, emitterId, kind: 'alert', discreet: stored.discreet })) ? userId : null)),
  );
  return outcomes.filter((userId): userId is string => userId !== null);
}
```

3) Juste avant `export async function triggerSos`, ajouter :
```ts
const RETRY_FROM_MS = 20_000;
const RETRY_UNTIL_MS = SOS_CONFIG.emergencyNumberAfterSec * 1000;

function missedReaders(deps: SosRelayDeps, stored: StoredSos): readonly SosReaderEntry[] {
  const age = deps.now() - Date.parse(stored.startedAt);
  if (age < RETRY_FROM_MS || age > RETRY_UNTIL_MS) return [];
  const settled = new Set([...stored.deliveredTo, ...stored.acks.map((ack) => ack.userId)]);
  return stored.servedTo.filter((reader) => !settled.has(reader.userId));
}

async function retryAlert(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readers: readonly SosReaderEntry[]): Promise<readonly string[]> {
  if (readers.length === 0) return [];
  readers.forEach((reader) => emitUpdated(deps, reader.userId, { userId: emitterId, state: stateFor(emitterId, stored, reader) }));
  const delivered = await pushAlerts(deps, emitterId, stored, readers);
  if (await markDelivered(deps, emitterId, stored, delivered)) return delivered;
  await sendEnded(deps, emitterId, { ...stored, deliveredTo: delivered }, readers.map((reader) => reader.userId), 'ended');
  return delivered;
}
```
(`emitUpdated` et non `emitStarted` : un lecteur déjà connecté ne doit pas entendre l'alerte sonner toutes les 15 s.)

4) Dans `triggerSos`, branche `already`.
Avant : `return { kind: 'already', state: sosOwnState(step.stored), reached: step.stored.deliveredTo.length };`
Après :
```ts
const current = liveOrNull(deps, await readSos(deps.cache, userId)) ?? step.stored;
const again = await retryAlert(deps, userId, current, missedReaders(deps, current));
return { kind: 'already', state: sosOwnState(current), reached: new Set([...current.deliveredTo, ...again]).size };
```

5) Dans `sweepOne`.
Avant : `if (!escalated && !emergency && departed.length === 0) return null;`
Après : `if (!escalated && !emergency && departed.length === 0 && missedReaders(deps, kept).length === 0) return null;`

6) Dans `sweepSos`, sous la ligne `if (step.added.length > 0) await alertReaders(...)`, ajouter :
`await retryAlert(deps, emitterId, step.stored, missedReaders(deps, step.stored).filter((reader) => !addedIds.has(reader.userId)));`

7) Corriger la description de la route (`src/routes/me/sos.ts:52`) : « A second press while it runs re-alerts only the people no device has received it for. »

### Pourquoi cette solution

Avant : 0 relance. Après, mesuré avec le même script : le second appui à 20 s joint les 2 Sangs ; après un arrêt du processus, le premier balayage suivant pousse `alert->Sang2 alert->Sang1`. Coût borné : au plus 19 passes de 15 s entre 20 s et 5 min, seulement pour les lecteurs non joints. Écarté : allonger les reprises dans PushNotificationService, qui retiendrait toutes les notifications et ne survivrait pas à un arrêt. Écarté : relancer sans borne, inutile pour quelqu'un sans appareil enregistré.

### Témoin à écrire

`src/__tests__/unit/services/sos/sosRelay.test.ts`, deux témoins. (a) `m.nonLivreA(SANG)`, déclencher, avancer de 20 s, rétablir la livraison, déclencher de nouveau : `m.poussesA(SANG)` vaut `['alert','alert']` et `reached` vaut 2. (b) même départ, puis `m.balayer()` au lieu du second appui. Rouges aujourd'hui : un seul 'alert'. Adapter le test existant « la fin part à chaque lecteur servi, et le push de fin à qui a reçu l'alerte » (l.185) : SANG2, jamais livré, reçoit maintenant `['alert','alert']`, toujours sans 'ended'. Sur la copie corrigée, les 30 autres tests du fichier passent.

### Risque et compatibilité

Un lecteur dont l'appareil a reçu l'alerte alors que le fournisseur a répondu une erreur peut l'entendre deux fois ; le même `collapseId` remplace la bannière. Aucun changement de contrat pour les clients : `sos:updated` existe déjà.

### Correction apportée par la contre-vérification

Dans la branche `already` : sous withSosLock, appeler rejudged(...), storeSos, envoyer sendEnded('withdrawn') aux sortis, puis relancer seulement missedReaders(kept). Garder la partie sweepOne, qui utilise déjà `kept`. Adapter sos.ts:52 et le test l.185. À noter : verrou de 12 s et setInterval sans anti-chevauchement, un double push reste possible (même collapseId).

---

## positions-presence-enrichie-2 · L'alerte de chute et « je ne me sens pas bien » se perdent définitivement quand leur push échoue : le signalement suivant est « dédoublonné » et aucun balayage ne les renvoie

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (4b3a4e853ef) · **Issue** : #26472

**Où** : `src/services/fallDetection/fallRelay.ts:178-192`, `src/services/fallDetection/fallRelay.ts:206-245`, `src/services/unwell/unwellRelay.ts:155-156`, `src/services/unwell/unwellRelay.ts:181-222`

**Vérifié dans le code** : L'alerte reste due à chaque Sang jusqu'à ce qu'un appareil la reçoive ; un balayage la renvoie en espaçant toujours plus, après avoir relu l'épisode, l'accord et les droits (relations/sealedRegister.ts, socketio/handlers/AlertResendHandler.ts).

### Preuve

Exécuté sur le vrai `fallRelay.ts`, script <banc>/zones/position-etats/chute.ts : `1er signalement recorded push ÉCHEC` puis `même chute signalée de nouveau 1 min après deduplicated push []`.
Lu : `if (!(await pushSafely(deps, {…}))) continue;` abandonne le lecteur ; `grep sweepFall|fallSweep src` ne rend rien, aucun balayage n'existe. `fallPush.ts` et `unwellPush.ts` précisent « un push SEUL, jamais une ligne `Notification` » : rien d'autre n'apparaît dans l'application avant qu'elle soit ouverte.
`unwellRelay.ts` a la même forme (`if (previous) return { kind: 'deduplicated', stored: previous }`) ; lu, pas exécuté.

### Effet

Une personne âgée tombe pendant une coupure du fournisseur de push ou un redéploiement. La montre a signalé la chute, la passerelle répond « recorded », et aucun Sang n'est prévenu tant qu'il n'ouvre pas l'application, alors que l'épisode vit 6 heures.

### Correctif

À faire après le correctif du SOS, sur le même principe. Ce code n'a pas été exécuté.

1) Nouveau fichier `src/services/relations/pendingAlerts.ts` :
```ts
import type { BatteryCache } from '../battery/batteryStore';
import { openSecret, sealedPseudonym, sealSecret } from '../../utils/secret-at-rest';

const PENDING_SET = 'safety:pending';
const WHO_CONTEXT = 'Safety.who';
const TTL_SECONDS = 900;
const CONCURRENCY = 50;
export const RESEND_FROM_MS = 20_000;
export const RESEND_UNTIL_MS = 10 * 60_000;
export type PendingKind = 'fall' | 'unwell';

const memberOf = (kind: PendingKind, userId: string): string => `${kind}:${sealedPseudonym('safety.pending', userId)}`;
const whoKey = (member: string): string => `safety:who:${member}`;

export async function trackPendingAlert(cache: BatteryCache, kind: PendingKind, userId: string): Promise<void> {
  const member = memberOf(kind, userId);
  await cache.set(whoKey(member), sealSecret(userId, WHO_CONTEXT), TTL_SECONDS);
  await cache.addMember(PENDING_SET, member);
}

/** `resend` rend `true` quand il n'y a plus rien à renvoyer. */
export async function sweepPendingAlerts(cache: BatteryCache, resend: Readonly<Record<PendingKind, (userId: string) => Promise<boolean>>>): Promise<void> {
  const members = await cache.members(PENDING_SET);
  for (let start = 0; start < members.length; start += CONCURRENCY) {
    await Promise.all(members.slice(start, start + CONCURRENCY).map(async (member) => {
      const sealed = await cache.get(whoKey(member));
      const kind: PendingKind = member.startsWith('fall:') ? 'fall' : 'unwell';
      const done = sealed === null || (await resend[kind](openSecret(sealed, WHO_CONTEXT)).catch(() => false));
      if (done) await cache.removeMember(PENDING_SET, member);
    }));
  }
}
```
2) `fallRelay.ts` : dans `reportFall`, sous le verrou, juste après `await storeFall(...)`, ajouter `if (stored.servedTo.length > 0) await trackPendingAlert(deps.cache, 'fall', params.userId);`. Étendre au besoin le type de cache avec `addMember`, `members`, `removeMember` (le cache réel les a : c'est celui de la batterie).
3) Exporter dans `fallRelay.ts` :
```ts
export async function resendFall(deps: FallRelayDeps, userId: string): Promise<boolean> {
  const stored = liveOrNull(deps, await readFall(deps.cache, userId));
  if (stored === null) return true;
  const age = deps.now() - Date.parse(stored.openedAt);
  const missed = stored.servedTo.filter((id) => !stored.deliveredTo.includes(id));
  if (missed.length === 0 || age > RESEND_UNTIL_MS) return true;
  if (age < RESEND_FROM_MS) return false;
  await fanOutDetected(deps, userId, { ...stored, servedTo: missed }, true);
  return false;
}
```
4) Même fonction `resendUnwell` dans `unwellRelay.ts`, avec `declaredAt` au lieu de `openedAt` et `pushedTo` au lieu de `deliveredTo`, en appelant `fanOutDeclared`.
5) Dans `runSosSweep` (`src/socketio/handlers/SosHandler.ts`), qui tient déjà un verrou partagé de 15 s, appeler `sweepPendingAlerts` après `sweepSos`.

### Pourquoi cette solution

Un ensemble Redis unique et un balayage déjà armé, au lieu d'une minuterie par état. Au repos, le coût est un SMEMBERS toutes les 15 s. Écarté : des `setTimeout` en mémoire, perdus avec le processus, qui est l'un des deux cas à couvrir.

### Témoin à écrire

`src/__tests__/unit/services/fallDetection/` : push qui rend `false`, avancer de 20 s, push qui rend `true`, appeler `resendFall` : un second push part, et l'appel suivant rend `true` sans pousser. Rouge avant : aucune fonction ne renvoie. Second témoin : une réponse « je vais bien » entre-temps, et aucun renvoi.

### Risque et compatibilité

Une chute au-delà du plafond de 3 alertes urgentes par jour serait renvoyée comme urgente : ranger `urgent` dans `StoredFall` pour le rejouer tel quel. Un lecteur dont les préférences bloquent le push sera réessayé pendant 10 minutes sans effet visible.

### Correction apportée par la contre-vérification

(a) Ranger urgent et push dans StoredFall et StoredUnwell à l'ouverture, et ne suivre l'alerte que si push vaut vrai. (b) La reprise est un push seul, sans réémettre l'événement ni l'annonce. (c) Figer à l'ouverture la liste des destinataires de l'alerte, reprendre cette liste moins deliveredTo, rejugée avant l'envoi. (d) Mettre openSecret dans le try par épisode. (e) trackPendingAlert ne doit jamais faire échouer un rapport déjà rangé : capturer et journaliser.

---

## positions-presence-enrichie-3 · Le SOS part vers un Sang après l'autre : même l'événement temps réel du deuxième attend la fin du push du premier, et la réponse à la personne attend tout le monde

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (5ce0f6f4ddf) · **Issue** : #26472

**Où** : `src/services/sos/sosRelay.ts:78-83`, `src/services/sos/sosRelay.ts:86-93`, `src/services/sos/sosRelay.ts:281-302`

**Vérifié dans le code** : services/sos/sosRelay.ts : les pushs partent ensemble (`settleWithConcurrency`), hors verrou, et le balayage traite les SOS de front.

### Preuve

Code : `for (const reader of readers) { emitStarted(…); if (await pushSafely(…)) delivered.push(…) }`.
Mesuré sur le vrai relais avec un push de 300 ms et 2 Sangs (script sos.ts) : `32ms socket sos:started -> b2`, `32..333ms push b2`, `333ms socket sos:started -> b1`, `333..643ms push b1`, `POST /me/sos répond à 650 ms`.
Chaque appel fournisseur a un délai maximal de 10 s plus reprises (`PushNotificationService.ts:201-219`, l.168). Ce service explique lui-même pourquoi il envoie ses jetons en parallèle : un jeton lent ne doit pas retenir les autres. `sweepSos` traite aussi tous les SOS de la plateforme l'un après l'autre.

### Effet

Cinq Sangs, le premier a un vieux jeton qui expire : les quatre autres apprennent le SOS 10 s ou plus après, même si leur application est ouverte. La personne attend la confirmation pendant tout ce temps. L'escalade d'un SOS attend celle des autres.

### Correctif

`src/services/sos/sosRelay.ts`, exécuté sur une copie.

Corps de `sendStarted`, après (avec `pushAlerts`, défini dans le premier constat) :
```ts
  readers.forEach((reader) => emitStarted(deps, reader.userId, { userId: emitterId, state: stateFor(emitterId, stored, reader) }));
  return pushAlerts(deps, emitterId, stored, readers);
```
Corps de `sendEnded`, après :
```ts
  readerIds.forEach((readerId) => emitEnded(deps, readerId, { userId: emitterId, reason, startedAt: stored.startedAt }));
  await Promise.all(
    readerIds
      .filter((readerId) => stored.deliveredTo.includes(readerId))
      .map((readerId) => pushSafely(deps, { toUserId: readerId, emitterId, kind: 'ended', discreet: stored.discreet })),
  );
```
`sweepSos` (non exécuté) : déplacer le corps de la boucle dans `async function sweepEmitter(deps, emitterId): Promise<boolean>`, qui rend `false` quand `step` est nul et `true` sinon, puis :
```ts
const SWEEP_CONCURRENCY = 20;
export async function sweepSos(deps: SosRelayDeps): Promise<number> {
  const emitters = await activeSosEmitters(deps.cache);
  let changed = 0;
  for (let start = 0; start < emitters.length; start += SWEEP_CONCURRENCY) {
    const batch = await Promise.all(emitters.slice(start, start + SWEEP_CONCURRENCY).map((emitterId) => sweepEmitter(deps, emitterId).catch(() => false)));
    changed += batch.filter(Boolean).length;
  }
  return changed;
}
```
Ne pas toucher à la relecture de l'épisode après l'envoi (`markDelivered` puis `sendEnded`) : c'est elle qui corrige une fin survenue pendant les envois.

### Pourquoi cette solution

Mesuré après correctif, même script : les deux événements partent à 19 ms, les deux pushs vont de 20 à 320 ms, la réponse part à 328 ms au lieu de 650. Le délai devient celui du plus lent, pas la somme. Écarté : répondre avant les pushs, ce qui ferait perdre `reached` et la correction de fin.

### Témoin à écrire

`sosRelay.test.ts` : un `push` dont la promesse vers SANG2 ne se résout jamais ; après quelques tours de boucle d'événements, `m.vers(SANG)` contient `sos:started` et SANG a reçu son push. Rouge avant : SANG n'a rien.

### Risque et compatibilité

L'ordre des envois entre lecteurs n'est plus fixe ; 30 des 31 tests existants passent sur la copie corrigée, le 31e tient à la relance du premier constat. La chute (`fanOutDetected`) garde volontairement un envoi en série avec relecture avant chacun : ne pas la changer dans ce lot.

---

## positions-presence-enrichie-4 · Le balayage de la batterie basse réécrit un état inchangé et repousse son expiration : l'ensemble à relire ne se vide pas

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (366f19c32b0) · **Issue** : #26479

**Où** : `src/services/battery/batteryRelay.ts:382-411`, `src/services/battery/batteryRelay.ts:406`, `src/services/battery/batteryRelay.ts:470-489`, `src/services/battery/batteryStore.ts:12`

**Vérifié dans le code** : L'état vit 24 h à compter de sa mesure et un tour qui n'annonce rien n'écrit rien : à +25 h, 0 émetteur surveillé au lieu de 200 ; une passe fait 1 001 commandes de cache au lieu de 1 401.

### Preuve

`advanceLocked` appelle `storeBatteryRecord` (SET avec un TTL de 86 400 s) à chaque pas, y compris le `tick` du balayage qui ne change rien (`stepTick` rend l'état tel quel hors phase critique).
Exécuté avec un cache qui respecte les TTL et UNE seule mesure à 28 % (script battery.ts) : à +25 h, +72 h et +240 h, l'enregistrement existe toujours, `surveillés=1`, et `batterySnapshotFor` sert encore au Sang `{"phase":"low","level":28,…,"measuredAt":"2026-11-15T10:00:00.000Z"}`.
Coût : 200 émetteurs surveillés, une passe (toutes les 60 s) = `200 user.findUnique, 1401 commandes cache (7.0 par émetteur)`, toutes lancées en même temps.
Durée visée par le store : 24 h.

### Effet

Une personne passe une fois sous 30 %, puis perd son téléphone ou désinstalle l'application : son dernier niveau reste en Redis et part à ses proches à chaque connexion, indéfiniment. Les clients masquent les mesures de plus de 24 h, donc l'effet visible est limité. L'ensemble surveillé ne fait que grossir, et avec lui les requêtes de chaque minute.

### Correctif

`src/services/battery/batteryRelay.ts`, exécuté sur une copie.

1) Dans `advanceLocked`, juste après `const { state, announcements } = batteryEpisodeStep(previous, input, config);` :
```ts
  if (input.kind === 'tick' && stored !== null && announcements.length === 0) {
    return { emitterId, previous, record: stored, announcements, audience: null, departed: [], critical: new Set<string>() };
  }
```
Laisser le test `collectionClosed` au-dessus, inchangé. Rien d'autre à nettoyer : quand l'enregistrement expire, `sweepBatteryOff` retire déjà l'émetteur de l'ensemble (branche `!record`).

2) Borner le balayage, comme `sweepInactivity` :
```ts
const SWEEP_CONCURRENCY = 50;

export async function sweepBatteryOff(deps: BatteryRelayDeps): Promise<number> {
  const emitters = await watchedBatteryEmitters(deps.cache);
  const now = new Date(deps.now()).toISOString();
  let announced = 0;
  for (let start = 0; start < emitters.length; start += SWEEP_CONCURRENCY) {
    const batch = await Promise.all(emitters.slice(start, start + SWEEP_CONCURRENCY).map((emitterId) => tickEmitter(deps, emitterId, now).catch(() => 0)));
    announced += batch.filter((count) => count > 0).length;
  }
  return announced;
}
```
`tickEmitter` reprend tel quel le corps de l'ancien `map` (lecture, branche `!record`, branche `critical` connectée, `advance` avec `tick`).

### Pourquoi cette solution

Mesuré après correctif : à +25 h, `enregistrement=expiré | surveillés=0 | servi au Sang={"items":[]}` ; 1 001 commandes au lieu de 1 401 pour 200 émetteurs, et l'ensemble se vide tout seul. Écarté : filtrer à la lecture par `measuredAt`, ce qui garderait la donnée stockée et le balayage croissant.

### Témoin à écrire

`batteryRelay.test.ts` : une lecture à 28 %, puis `sweepBatteryOff` toutes les heures pendant 25 h avec un cache qui respecte les TTL (reprendre `cacheQuiExpire` de `sos/sosWorld.ts` ; `batteryCacheInMemory` ignore les TTL et ne peut pas voir ce défaut). Attendu : `readBatteryRecord` rend null et `watchedBatteryEmitters` est vide. Rouge avant. Les 27 tests existants passent sur la copie corrigée.

### Risque et compatibilité

Faible. Le passage à « probablement éteint » porte une annonce, donc il s'écrit toujours. Un appareil critique mais connecté passe par `alive` et reste prolongé, ce qui est voulu.

**À coordonner avec** : #19746 touche l'affichage de la batterie dans l'alerte d'inactivité, pas cette durée

---

## positions-presence-enrichie-5 · À chaque connexion, un client lance 14 rattrapages d'état : 118 requêtes MongoDB et 124 commandes Redis pour apprendre que personne ne partage rien

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (3e53360aa61) · **Issue** : #26479

**Où** : `src/services/sleep/sleepRelay.ts:156`, `src/services/motion/motionRelay.ts:144`, `src/services/unwell/unwellRelay.ts:294`, `src/services/fallDetection/fallRelay.ts:306`, `src/services/inactivityCheck/inactivityRelay.ts:358`, `src/services/phoneCall/phoneCallRelay.ts:162`, `src/services/phoneReachability/phoneReachabilityRelay.ts:308`, `src/services/activity/activityRelay.ts:179`, `src/services/localTime/localTimeRelay.ts:151`, `src/services/callAvailability/callAvailabilityRelay.ts:325`, `src/services/battery/batteryRelay.ts:491`, `src/services/sos/sosRelay.ts:311`, `src/services/nowPlaying/nowPlayingRelay.ts:395`, `src/services/relations/pairAccess.ts:94-133`

**Vérifié dans le code** : Les lectures identiques et simultanées n'en font plus qu'une (relations/sharedReads.ts). Mesuré, 40 liens : une connexion fait 47 à 52 requêtes MongoDB au lieu de 106 ; cent connexions, 1 924 au lieu de 10 501.

### Preuve

Mesuré sur une base MongoDB privée et un Redis privé (script snap.ts), une personne avec 40 liens dont aucun ne partage d'état :
batterie 4 requêtes Mongo et 20 GET ; sommeil 10 ; mouvement 9 ; malaise 10 ; chute 10 ; inactivité 10 ; SOS 4 ; en appel 10 ; injoignable 10 et 20 GET ; heure locale 13 ; pas du jour 10 ; disponible pour un appel 14 et 43 GET ; écoute 4 ; distance 0.
`TOTAL des 14 rattrapages : 118 requêtes Mongo {"User":54,"UserRelation":52,"RelationFeatureSetting":10,"FriendRequest":2}, 124 commandes Redis`. L'authentification de chaque requête HTTP n'est pas comptée.
Le web monte un hôte par état (`apps/web/src/components/deferred-chrome.tsx:53-71`), et chaque hôte redemande son instantané à chaque branchement de socket. iOS fait `catchUp()` à la reconnexion pour plusieurs de ces états, et Android a une API par état.
Ces lectures sont les mêmes d'un état à l'autre : `pairAccessAmong` lit niveaux, blocages et personnes, puis tranche avec une fonction pure.

### Effet

Après un redéploiement, 10 000 clients qui se reconnectent demandent environ 1,2 million de requêtes MongoDB pour des réponses presque toutes vides, au moment où la passerelle est la plus chargée.

### Correctif

Trois étapes, dans cet ordre. Aucune n'a été exécutée.

1) `src/services/relations/pairAccess.ts` : séparer lire et juger, sans changer `pairAccessAmong` pour ses appelants.
```ts
export type PairFacts = {
  readonly subjectId: string;
  readonly ids: readonly string[];
  readonly levels: Awaited<ReturnType<typeof niveauxParmi>>;
  readonly blocked: Awaited<ReturnType<typeof getBlockedUserIdsAmong>>;
  readonly people: ReadonlyMap<string, PairPerson>;
  readonly coMembers: ReadonlySet<string>;
};
export async function readPairFacts(prisma, { subjectId, otherIds, now, community }): Promise<PairFacts> { /* le Promise.all actuel, l.101-106 */ }
export function judgePairs(facts: PairFacts, params: Omit<PairAccessAmongParams, 'subjectId' | 'otherIds'>): ReadonlyMap<string, RelationAccess> { /* le ids.map actuel, l.108-132 */ }
export async function pairAccessAmong(prisma, params) {
  const facts = await readPairFacts(prisma, { …, community: relationAccessReads(params.feature).community });
  return judgePairs(facts, params);
}
```
2) Nouvelle route `GET /api/v1/relations/live-states`, qui rend `{ battery: {items}, sleep: {items}, … }`. Elle lit les candidats une fois, `readPairFacts` une fois, `RelationFeatureSetting` une fois avec toutes les colonnes de partage, puis juge chaque état, puis lit les états Redis des seuls autorisés. Garder cet ordre : juger tous les candidats AVANT de lire un état est voulu (`phoneReachabilityRelay.ts:304-307`). Garder aussi, dans chaque relais, la relecture sous verrou qui inscrit le lecteur dans `servedTo`.
3) Les clients demandent la route groupée et retombent sur les routes séparées en cas de 404. Les anciennes routes restent jusqu'à usage nul mesuré.

### Pourquoi cette solution

Avant : 118 requêtes. Estimation après (non mesurée) : 10 à 15, car candidats, niveaux, blocages et personnes ne se lisent plus qu'une fois, et une requête HTTP authentifiée au lieu de 14. Écarté : lire l'état Redis avant la loi, plus simple mais contraire à l'ordre ci-dessus. Écarté : mettre les droits en cache quelques secondes, ce qui retarderait un blocage.

### Témoin à écrire

Un témoin qui compte les appels Prisma (patron de `LocationHandler.unknownSession.test.ts`) : la route groupée fait au plus 15 lectures pour 40 liens. Un témoin d'égalité : pour un monde avec un état de chaque sorte, un bloqué et un lien trop bas, chaque section est identique à celle de l'ancienne route. Rouge avant : la route n'existe pas.

### Risque et compatibilité

Une route de plus modifie `route-manifest.json`, que la PR #26450 touche aussi : fusionner après elle. Une erreur sur un état ne doit pas vider les autres : attraper par section et rendre `null` pour celle qui échoue, jamais une liste vide qui effacerait l'état chez le client.

### Correction apportée par la contre-vérification

D'abord côté serveur : partager par sujet les lectures EN VOL de readPairFacts (une promesse retirée dès sa résolution, sans cache durable, pour ne pas retarder un blocage). Cela sert les clients déjà installés. Ensuite la route groupée, après la PR #26450 (route-manifest.json). Dans judgePairs, ne passer coMembers que si relationAccessReads(feature).community, et age que si reads.age.

**À coordonner avec** : Distinct du constat connu sur les 52 requêtes par geste de lien ; l'étape 1 sert aux deux. Aucune issue ouverte trouvée sur ce point.

---

## positions-presence-enrichie-6 · « Regarder ensemble » : deux gestes presque simultanés reçoivent le même numéro de révision, et les deux écrans restent sur un état que le serveur n'a pas

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (b60ff11c6c8) · **Issue** : #26479

**Où** : `src/services/together/togetherRelay.ts:268-281`, `src/services/together/togetherRelay.ts:254-266`, `src/services/together/togetherStore.ts:32`, `src/services/together/togetherDeps.ts:20-24`

**Vérifié dans le code** : services/together/togetherRelay.ts : la séance se relit et se réécrit sous `withTogetherLock`.

### Preuve

`syncTogether` lit la séance, attend la loi d'accès (une dizaine de lectures Mongo selon #19759), puis écrit `rev: session.playback.rev + 1`, sans verrou.
Exécuté sur le vrai relais (script together.ts), A avance à 60 s et B met en pause à 12 s en même temps : `accusé A true 1 60000 | accusé B true 1 12000` ; émis : `[{"rev":1,"playing":true,"positionMs":60000},{"rev":1,"playing":false,"positionMs":12000}]` ; un client garde `playing 60000`, le serveur range `paused 12000`.
Les trois clients ignorent une révision inférieure ou égale à la leur (web `together-live.ts:90`, iOS `TogetherState.swift:80`, Android `TogetherState.kt:61`). Le lecteur web envoie un `sync` par événement `play`, `pause` et `seeked` sans attendre l'accusé (`use-together-sync.ts`) : une seule personne qui déplace le curseur puis relance peut suffire.

### Effet

B appuie sur pause, reçoit « succès », et la vidéo continue chez les deux. Les écrans et le serveur divergent jusqu'au geste suivant.

### Correctif

Exécuté sur une copie.

1) `togetherStore.ts:32` : `export type TogetherCache = Pick<CacheStore, 'get' | 'set' | 'del' | 'setnx'>;`
2) `togetherDeps.ts`, dans `lazyCache` : `setnx: (key, value, ttlSeconds) => getCacheStore().setnx(key, value, ttlSeconds),`
3) `togetherRelay.ts` : `import { withCacheLock } from '../phoneReachability/phoneReachabilityStore';`, puis dans `syncTogether`, après `stillAllowed`, remplacer la fin par :
```ts
  const synced = await withCacheLock(deps.cache, `together:lock:${payload.sessionId}`, async () => {
    const current = await readTogether(deps.cache, payload.sessionId, deps.now());
    if (!current?.joined) return null;
    const playback = { playing: payload.playing, positionMs: payload.positionMs, at: deps.now(), rev: current.playback.rev + 1, byUserId: userId };
    return save(deps, { ...current, playback });
  });
  if (!synced) return NOT_FOUND;
  emitTo(deps.io, membersOf(synced), SERVER_EVENTS.TOGETHER_SYNCED, { sessionId: synced.sessionId, playback: synced.playback });
  return { success: true, data: { playback: synced.playback } };
```
4) Même verrou et même relecture autour du `save` de `joinTogether` (non exécuté).
La loi reste jugée HORS du verrou, pour le tenir le moins longtemps possible. Si le verrou reste pris, l'exception est déjà rendue « momentanément indisponible » par `TogetherHandler`.

### Pourquoi cette solution

Mesuré après correctif : révisions 1 puis 2, et le client comme le serveur finissent sur `paused 12000`. Le coût ajouté est de 4 commandes Redis par geste. Écarté : départager les clients par l'heure `at`, ce qui demanderait trois livraisons d'applications et laisserait l'état serveur faux.

### Témoin à écrire

`togetherRelay.test.ts` : deux `syncTogether` lancés par `Promise.all`, révisions `[1, 2]`, et l'état relu est celui de la révision 2. Rouge avant : `[1, 1]`. Ajouter `setnx` au cache de test ; les 71 tests existants passent alors sur la copie corrigée.

### Risque et compatibilité

Les caches de test de `togetherReception`, `togetherLiveDeps` et `nowPlayingRelay` peuvent devoir gagner `setnx` pour compiler. Aucun changement pour les clients.

**À coordonner avec** : #19759 (ouverte) porte sur les ~10 lectures Mongo par geste dans la même fonction, pas sur cette course ; à traiter ensemble ou l'une après l'autre

---

## positions-presence-enrichie-7 · Vérification d'inactivité : l'échec d'une seule personne arrête la passe pour les suivantes, et une alerte rangée avant un arrêt du processus ne part jamais

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (1f688b4596f) · **Issue** : #26472

**Où** : `src/services/inactivityCheck/inactivityRelay.ts:322-335`, `src/services/inactivityCheck/inactivityRelay.ts:346-352`, `src/services/inactivityCheck/inactivityRelay.ts:226-230`

**Vérifié dans le code** : L'alerte reste due à chaque Sang jusqu'à sa notification, pendant 24 h au plus. Témoin, 120 personnes dont une illisible : 119 alertées dès la première passe.

### Preuve

Exécuté sur le vrai relais (script inact.ts) :
- 120 personnes, dont une (4e) dont la lecture échoue toujours : `40 passes d'une minute : personnes alertées 49 / 119 attendues`. Le `Promise.all` du lot rejette et la boucle s'arrête avant les lots suivants.
- Processus arrêté entre `storeInactivity(phase: 'alerted')` et l'envoi : `24 h de balayages par un processus neuf : push [] événements []`, car `mayBeDue` rend `false` dès que la phase vaut `alerted`.
Nuance : en production, `push` crée une ligne `Notification` et rend `true` même si APNs échoue ensuite. Une panne APNs ne perd donc pas l'alerte ici, à la différence du SOS et de la chute.

### Effet

Un verrou resté pris ou une erreur MongoDB passagère retarde d'une minute toutes les personnes des lots suivants. Une erreur durable sur un seul compte prive d'alerte tous ceux qui viennent après lui. Un redéploiement au mauvais moment fait taire une alerte pour de bon.

### Correctif

`src/services/inactivityCheck/inactivityRelay.ts`, exécuté sur une copie.

1) Dans `sweepInactivity`, le corps de la boucle devient :
```ts
alerted.push(...(await Promise.all(users.slice(start, start + SWEEP_CONCURRENCY).map((userId) => sweepOne(deps, userId).catch(() => false)))));
```
avec
```ts
async function sweepOne(deps: InactivityRelayDeps, userId: string): Promise<boolean> {
  if (!mayBeDue(await readInactivity(deps.cache, userId), iso(deps))) return false;
  const step = await withInactivityLock(deps.cache, userId, () => tickLocked(deps, userId));
  await step.fanOut?.();
  return step.alerted;
}

const RESEND_FROM_MS = 60_000;
const RESEND_UNTIL_MS = 60 * 60_000;

function unsentReaders(record: StoredInactivity, now: string): readonly string[] {
  if (record.phase !== 'alerted' || !record.alertedAt) return [];
  const age = Date.parse(now) - Date.parse(record.alertedAt);
  if (age < RESEND_FROM_MS || age > RESEND_UNTIL_MS) return [];
  const sent = new Set(record.deliveredTo ?? []);
  return record.alertedTo.filter((id) => !sent.has(id));
}
```
2) Dans `mayBeDue`. Avant : `if (record.phase === 'alerted') return false;` Après : `if (record.phase === 'alerted') return unsentReaders(record, now).length > 0;`
3) Dans `tickLocked`, juste avant `const due = inactivityCheckStep(…)` :
```ts
  const unsent = unsentReaders(previous, now);
  if (unsent.length > 0 && previous.alertedAt) {
    const again: InactivityAnnouncement = { kind: 'alert', inactiveSince: previous.lastActivityAt ?? previous.alertedAt, at: previous.alertedAt };
    return { alerted: false, fanOut: () => fanOutAlert(deps, userId, { ...previous, alertedTo: unsent }, again) };
  }
```
Aucun champ nouveau : `deliveredTo` dit déjà à qui l'alerte a été émise. Journaliser l'erreur avalée dans le `catch` (sans identifiant de lecteur), sinon elle devient invisible.
4) Même `catch` par personne dans `sweepPhoneReachability` (`src/services/phoneReachability/phoneReachabilityRelay.ts`), qui lance aussi tout le monde en un seul `Promise.all` non borné.

### Pourquoi cette solution

Mesuré après correctif : 119 alertées sur 119, et le processus neuf envoie `push ["ok"] événements ["inactivity:alert"]`. Les 28 tests des trois fichiers existants passent. Écarté : ranger l'état après l'envoi, ce qui doublerait l'alerte en cas d'arrêt au milieu.

### Témoin à écrire

`inactivityRelay.test.ts` : (a) 60 personnes, la première dont `trackedSession` lève, et la 60e est quand même alertée ; (b) `lastPositionFor` qui ne se résout jamais pendant la passe d'alerte, puis une passe normale 1 minute plus tard : un push part. Rouges avant.

### Risque et compatibilité

Un lecteur dont `servedStateFor` rend `null` (droit perdu) serait réessayé pendant une heure sans effet : coût d'une lecture par minute. Une double alerte n'est possible que si le processus meurt entre l'envoi et l'écriture de `deliveredTo`.

### Correction apportée par la contre-vérification

Un catch par personne dans le lot, et le même dans sweepPhoneReachability (phoneReachabilityRelay.ts:292-300). Pour la reprise : ne renvoyer que si deliveredTo est vide (arrêt avant tout envoi), ou figer la liste initiale ; rejuger audienceOf avant l'envoi ; placer la reprise après le contrôle trackedDeviceConnected.

**À coordonner avec** : #19747 (ouverte) porte sur l'expiration et le journal de l'alerte d'inactivité, pas sur ce balayage

---

## positions-presence-enrichie-8 · Chaque point de position partagé relit deux fois les mêmes comptes : 10 requêtes MongoDB par point, dont 2 en double

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (ef369dff469) · **Issue** : #26479

**Où** : `src/services/sharedLocation/sharedLocationRelay.ts:245-279`, `src/services/sharedLocation/sharedLocationRelay.ts:407-416`, `src/services/sharedLocation/sharedLocationAccounts.ts:23-32`, `src/services/relations/pairAccess.ts:65-76`

**Vérifié dans le code** : Une seule lecture des comptes sert la loi d'accès et le mode fantôme : 8 requêtes MongoDB par point au lieu de 10, pour 1, 5 ou 40 destinataires.

### Preuve

Mesuré sur une base privée de 1 500 comptes (script mesure.ts) : un `share-update` = 10 requêtes Mongo (8 `User`, 2 `UserRelation`) et 20 commandes Redis, autant pour 1, 5 ou 40 destinataires.
La loi est jugée deux fois par point, avant l'envoi et après (`revokedSince`, garde voulue #16987). À chaque jugement, `accessOf` lance en parallèle `pairAccessAmong`, dont `peopleOf` lit les comptes `[émetteur, …destinataires]`, et `accountStates`, qui relit exactement les mêmes lignes pour `isActive`, `deactivatedAt`, `deletedAt` et `locationGhostAt`. Les trois premiers champs sont déjà jugés par la loi (`UNUSABLE_VERDICT`) ; il ne manque que `locationGhostAt` de l'émetteur.
Rythme : un point toutes les 5 s au plus sur iOS, plafond serveur de 120 par minute.

### Effet

1 000 personnes qui partagent leur position en même temps, un point toutes les 5 s, font environ 2 000 requêtes MongoDB par seconde, dont 400 pour rien.

### Correctif

Non exécuté.
1) `pairAccess.ts` : ajouter à `PairAccessAmongParams` le champ `readonly people?: Promise<ReadonlyMap<string, PairPerson>>;`, et dans `pairAccessAmong` remplacer `peopleOf(prisma, [subjectId, ...ids], now)` par `params.people ?? peopleOf(prisma, [subjectId, ...ids], now)`.
2) Extraire dans `pairAccess.ts` la ligne de projection de `peopleOf` sous le nom `personOf(row, now)`, exportée, avec son `select` (`PERSON_SELECT`).
3) `sharedLocationAccounts.ts` : `accountStates` lit `{ ...PERSON_SELECT, locationGhostAt: true }` et rend en plus `people: new Map(rows.map((row) => [row.id, personOf(row, now)]))`.
4) `accessOf` : lancer `const accounts = accountStates(deps.prisma, [emitterId, ...candidates], now);` et passer `people: accounts.then((a) => a.people)` à la loi, dans le même `Promise.all`.
NE PAS supprimer le second jugement (`revokedSince`) : c'est lui qui retire la position à quelqu'un bloqué pendant l'envoi.

### Pourquoi cette solution

10 requêtes deviennent 8 par point, sans toucher aux droits. Écarté : garder le verdict en mémoire quelques secondes, plus rentable mais qui retarderait l'effet d'un blocage sur une position.

### Témoin à écrire

Un compteur de `prisma.user.findMany` dans le témoin du relais : un point servi fait au plus 6 lectures `User` au lieu de 8. Rejouer les témoins de blocage pendant l'envoi et du mode fantôme.

### Risque et compatibilité

`accountStates` traite `isActive !== false` comme utilisable, la loi exige `isActive === true` : garder le verdict de la loi, plus strict, en plus de l'ensemble `usable`. Vérifier les autres appelants d'`accountStates`.

---

## positions-presence-enrichie-9 · Douze états de téléphone recopient le même relais, le même stockage et les mêmes réglages : la même correction a déjà divergé en quatre balayages différents

**Gravité** : mineur · **Effort** : L · **État au 2026-12-25** : en partie corrigé (585a6600fbb) · **Issue** : #26479

**Où** : `src/services/sleep/sleepRelay.ts:1`, `src/services/motion/motionRelay.ts:1`, `src/services/unwell/unwellRelay.ts:1`, `src/services/activity/activityRelay.ts:1`, `src/services/callAvailability/callAvailabilityRelay.ts:1`, `src/services/battery/batteryRelay.ts:470`, `src/services/phoneReachability/phoneReachabilityStore.ts:115`

**Vérifié dans le code** : Sommeil, déplacement et pas du jour passent par un relais commun (src/services/deviceState/registeredState.ts) : 208, 204 et 201 lignes avant, 136, 131 et 132 après. L'envoi qui ne lève jamais et le silence au verrou pris ont un seul site (relayKit.ts).

**Ce qui reste** : Les autres relais gardent leur forme : ils partagent moins d'un quart de leurs lignes (batterie 13 %, SOS 21 %), le gain ne vaut pas le risque.

### Preuve

Compté en remplaçant le nom de l'état par un nom neutre et en ôtant les commentaires (script commun.py).
Relais, part des lignes présentes à l'identique dans au moins un autre état : mouvement 82 %, sommeil 79 %, malaise 75 %, pas du jour 63 %, disponibilité 62 %. Entre sommeil et mouvement : 77 lignes communes sur 101 et 107.
Stockage : malaise 86 %, « en appel » 86 %, mouvement 87 %, sommeil 74 %. Réglages : 100 % pour sommeil, malaise, pas du jour et chute (38 lignes chacun).
Les 14 dossiers de la famille font 9 482 lignes.
La divergence se voit dans les balayages : l'inactivité est bornée à 50 mais sans protection par personne ; la batterie et le téléphone injoignable partent tous en même temps ; le SOS protège chaque personne mais traite tout en série.

### Effet

Un défaut corrigé dans un état reste dans les autres : la relance d'alerte manque au SOS, à la chute, au malaise et à l'inactivité, et chaque correction se refait à la main. Un nouvel état coûte 400 à 800 lignes.

### Correctif

Voir `redesign` pour la cible. Première étape, petite et sans risque : `src/services/relations/boundedSweep.ts`
```ts
/** Un pas par compte, par lots ; l'échec d'un compte est signalé et ne retient ni son lot ni les suivants. */
export async function sweepEach<T>(ids: readonly string[], step: (id: string) => Promise<T>, options: { readonly concurrency?: number; readonly report?: (error: unknown) => void } = {}): Promise<readonly T[]> {
  const size = options.concurrency ?? 50;
  const done: T[] = [];
  for (let start = 0; start < ids.length; start += size) {
    const batch = await Promise.allSettled(ids.slice(start, start + size).map(step));
    batch.forEach((outcome) => (outcome.status === 'fulfilled' ? done.push(outcome.value) : options.report?.(outcome.reason)));
  }
  return done;
}
```
puis y passer `sweepBatteryOff`, `sweepInactivity`, `sweepPhoneReachability` et `sweepSos`, un par commit.

### Pourquoi cette solution

Un seul endroit décide de la borne et de l'isolement, au lieu de quatre. Écarté : fusionner tous les relais d'un coup ; batterie (13 % de lignes communes) et SOS (21 %) ont une vraie logique propre qui n'y gagnerait rien.

### Témoin à écrire

`boundedSweep.test.ts` : 120 identifiants dont un qui lève ; 119 résultats, un seul signalement, jamais plus de 50 pas en cours. Les suites de chaque état servent de non-régression.

### Risque et compatibilité

L'étape 1 est faible. Les étapes suivantes touchent des états de santé et de position : un état par PR, suites existantes inchangées.

### Correction apportée par la contre-vérification

Faire passer les quatre balayages par settleWithConcurrency et journaliser chaque résultat rejeté. Remplacer settleEach par le même utilitaire. Ne pas créer boundedSweep.ts.

**À coordonner avec** : Complète le constat connu sur les quatre listes de douze relais tenues à la main ; ne le répète pas
