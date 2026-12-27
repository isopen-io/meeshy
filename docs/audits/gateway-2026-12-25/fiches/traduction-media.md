# Traduction, voix et médias

8 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## traduction-media-2 · Pendant une panne du traducteur, la passerelle renvoie cinq fois chaque demande dans une file bornée à 1 000 : elle se remplit de doublons et les messages suivants ne seront jamais traduits

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (d0c6cca5320) · **Issue** : #26467

**Où** : `src/services/zmq-translation/ZmqTranslationClient.ts:186`, `src/services/zmq-translation/ZmqTranslationClient.ts:207`, `src/services/zmq-translation/ZmqTranslationClient.ts:685`, `src/services/zmq-translation/ZmqConnectionManager.ts:57`, `src/services/zmq-translation/ZmqConnectionManager.ts:83`, `src/services/message-translation/MessageTranslationService.ts:549`

**Vérifié dans le code** : Un traducteur muet ne reçoit plus de nouvelle copie d'une demande. 250 demandes puis 100 autres pendant 155 s de panne : 1 001 messages remis au retour dont 751 copies et 100 demandes sur 100 refusées avant ; 600 remis dont 250 copies et 100 sur 100 remises après.

**Ce qui reste** : La file d'envoi reste en mémoire, bornée à 1 000 : un redémarrage de la passerelle pendant une panne la perd.

### Preuve

`_registerRequestTimeout` : toutes les 30 s, `await resend(taskId, pendingLanguages)`, jusqu'à 4 fois, sans regarder si le traducteur donne signe de vie. Or une socket PUSH zeromq GARDE les messages tant que le pair est absent (HWM par défaut 1 000 ; `new zmq.Push()` sans option) : l'original attend déjà, chaque renvoi est un doublon. File pleine, zeromq.js refuse tout envoi suivant, et `_processTranslationsAsync` se contente de journaliser (MessageTranslationService.ts:549-552 : `catch (error) { logger.error(...); this.stats.incrementErrors(); }`).

MESURE de bout en bout (<banc>/media/a-retour.ts : vrai client, port fermé, délai ramené à 300 ms, puis un vrai PULL qui revient) :
`vague1: 250 envoyés, 0 refusé → abandons 249, accepteEncore true`
`vague2 pendant la panne: 100 envoyés, 100 REFUSÉS (« Socket is busy writing; only one send operation may be in progress at any time »)`
`au retour: reçus 1001, messages distincts 250, doublons 751, vague2 reçus 0/100`.

### Effet

Panne ou redéploiement long du traducteur : au-delà d'environ 200 messages écrits, chaque nouveau message perd sa traduction définitivement, même après le retour du service. Les premiers sont retraités jusqu'à cinq fois au moment où le traducteur redémarre à froid. Avec des vocaux, les 1 000 places retiennent les octets : 346 Mo de RSS mesurés pour 1 000 trames de 300 Ko.

### Correctif

Mesurer la vie du traducteur et ne renvoyer que s'il parle.

1. `ZmqTranslationClient`, champs :
```ts
private static readonly TRANSLATOR_SILENT_AFTER_MS = 60_000;
/** Dernier message REÇU du translator ; la recréation du SUB ne le touche pas. */
private lastHeardAt = Date.now();
private _translatorIsSilent(): boolean {
  return Date.now() - this.lastHeardAt > ZmqTranslationClient.TRANSLATOR_SILENT_AFTER_MS;
}
```
2. `_startResultListener` (l.650) : garder `lastMessageAt = Date.now();` et ajouter `this.lastHeardAt = Date.now();`. NE PAS l'ajouter à la l.625 : recréer la socket n'est pas une preuve de vie.
3. `_registerRequestTimeout` (l.207) :
Avant : `await resend(taskId, pendingLanguages);`
Après :
```ts
// Muet : l'original est encore dans la file PUSH, qui le livrera au retour.
if (!this._translatorIsSilent()) await resend(taskId, pendingLanguages);
```
Le reste ne bouge pas : l'essai se compte, l'échec s'annonce à 150 s comme aujourd'hui, et un résultat tardif reste rangé (`_handleTranslationCompleted` n'exige pas de demande en attente).
Attention : `registerTimeout` a retiré l'entrée de `pendingRequests` avant d'appeler le rappel, et c'est `resend` qui la remet. Quand on ne renvoie pas, remettre l'entrée soi-même : ajouter à `ZmqRequestSender` une méthode `keepWaiting(taskId, entry)`, ou ne supprimer l'entrée dans `registerTimeout` qu'à l'abandon.
4. Le client envoie lui-même un ping toutes les 15 s (`guardedInterval` + `connectionManager.sendPing()`), arrêté dans `close()` : le silence ne dépend plus de qui interroge `/health`.

### Pourquoi cette solution

Même scénario, renvois supprimés (<banc>/media/a-retour-fix.ts) : `reçus 350, distincts 350, doublons 0, vague2 100/100`, contre 250 distincts sur 1 001 et 0/100. La capacité utile pendant une panne passe d'environ 200 messages à 1 000.
Alternatives écartées : (a) appeler `_cbRecordError()` au timeout : le disjoncteur ouvert LÈVE dans `sendTranslationRequest`, donc on perdrait tout de suite des messages que la file sait garder ; (b) monter le HWM : repousse le mur et retient plus de mémoire native ; (c) file durable en base : juste à terme, bien plus lourd.

### Témoin à écrire

`src/services/zmq-translation/__tests__/ZmqTranslationClient.silentTranslator.test.ts` (patron `buildClient` de `callerDeadline.test.ts`, minuteries factices) : aucun message reçu, avancer de 150 s, attendre au plus 3 envois du même taskId et UN seul `translationError` ; second témoin : un pong toutes les 15 s, les 5 envois ont lieu. Rouge avant : 5 envois dans le premier cas.

### Risque et compatibilité

Des témoins comptent cinq envois sans aucun signe de vie (`ZmqTranslationClient.test.ts`, `gap`, `timeoutErrorPayload`, `callerDeadline`) : leur ajouter un pong. Un traducteur occupé peut être muet plus de 60 s (#26342) : ne pas le relancer est alors le bon comportement. Cas limite : une demande reçue par un traducteur qui meurt juste après est encore renvoyée au moins une fois, le seuil étant le double du délai.

**À coordonner avec** : #26284 traite le traducteur CHARGÉ qui répond ; ici il est absent. #26342 est voisin.

---

## traduction-media-4 · Une conversation dont la traduction automatique est coupée voit ses vocaux traduits en anglais et en français, puis ses messages texte aussi pendant une minute

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (cd83d1bdcb9) · **Issue** : #26467

**Où** : `src/services/message-translation/MessageTranslationService.ts:2229`, `src/services/message-translation/MessageTranslationService.ts:2236`, `src/services/message-translation/ConversationLanguages.ts:74`, `src/services/message-translation/ConversationLanguages.ts:92`, `src/services/messaging/MessageProcessor.ts:903`

**Vérifié dans le code** : Une conversation sans traduction automatique demande la transcription seule. Un vocal y partait en anglais et en français, et les textes suivants aussi ; après, aucune traduction.

**Ce qui reste** : La transcription seule ne transmet pas la langue de l'auteur : un vocal très court peut recevoir une mauvaise étiquette de langue. À corriger dans le traducteur.

### Preuve

`ConversationLanguages.of` met en cache et rend `[]` quand `autoTranslateEnabled === false` (l.90-94), puis rend l'objet du cache PAR RÉFÉRENCE (`return cached;`, l.74). `processAudioAttachment` prend ce tableau vide pour « rien trouvé » : `if (targetLanguages.length === 0) { … targetLanguages.push('en', 'fr'); }` (l.2233-2236). Le `push` modifie le tableau du cache. L'appelant `MessageProcessor` ne passe pas de langues et ne lit pas `autoTranslateEnabled`.

PREUVE (<banc>/media/b-langs.ts, vraie classe, prisma factice) :
`{"autoTranslateEnabled":false,"languesTexteAvant":[],"vocalEnvoyeVers":["en","fr"],"languesTexteApres":["en","fr"]}`.

### Effet

Un groupe d'hispanophones coupe la traduction automatique. Un vocal part quand même en traduction et en synthèse vocale anglaise et française ; pendant les 60 s de cache, les messages texte suivants sont traduits aussi. Le réglage est ignoré et le traducteur paie la tâche la plus chère (NLLB et voix, deux fois).

### Correctif

1. `ConversationLanguages` : distinguer « coupé » de « rien trouvé » et ne jamais prêter l'objet du cache.
```ts
export type ConversationTranslationRegime = { readonly autoTranslate: boolean; readonly languages: readonly string[] };
async regime(conversationId: string): Promise<ConversationTranslationRegime> { /* corps actuel de of(), le cache range ce type */ }
async of(conversationId: string): Promise<string[]> { return [...(await this.regime(conversationId)).languages]; }
```
`LanguageCache` range alors un `ConversationTranslationRegime` au lieu d'un `string[]`.
2. `MessageTranslationService.ts:2226-2237` :
Avant :
```ts
if (targetLanguages.length === 0) {
  logger.warn(...);
  targetLanguages.push('en', 'fr');
}
```
Après :
```ts
const explicit = (params.targetLanguages?.length ?? 0) > 0;
const regime = explicit ? null : await this.conversationLanguages.regime(params.conversationId);
let targetLanguages = explicit
  ? diffTranslationTargets(params.targetLanguages!, []).missing
  : [...regime!.languages];
if (targetLanguages.length === 0 && regime?.autoTranslate !== false) targetLanguages = ['en', 'fr'];
```
Avec `[]`, le vocal est transcrit seulement : c'est déjà le chemin du cas « pas d'accord pour l'audio traduit ».

### Pourquoi cette solution

Une demande de transcription au lieu de deux traductions et deux synthèses par vocal, et le réglage est respecté sur le texte. Copier le tableau seul corrigerait la contamination du cache mais laisserait les vocaux traduits malgré le réglage. Le repli `en/fr` reste pour le cas où il a un sens.

### Témoin à écrire

Dans `src/__tests__/unit/services/MessageTranslationService.audio.test.ts` : `autoTranslateEnabled: false`, un participant `es` ; appeler `processAudioAttachment`, attendre `targetLanguages` égal à `[]`, puis `conversationLanguages.of('c')` toujours `[]`. Rouge avant : `['en','fr']` aux deux endroits. Le témoin existant du repli en/fr doit rester vert.

### Risque et compatibilité

Faible. Une demande explicite de traduction d'un vocal passe par `params.targetLanguages` et n'est pas touchée.

---

## traduction-media-6 · La sonde de santé déclare le traducteur en ligne alors qu'il est absent, et le disjoncteur ne peut pas s'ouvrir sur son silence

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (c236aa082ad) · **Issue** : #26467

**Où** : `src/services/zmq-translation/ZmqTranslationClient.ts:876`, `src/services/zmq-translation/ZmqTranslationClient.ts:258`, `src/services/zmq-translation/ZmqTranslationClient.ts:394`, `src/services/zmq-translation/ZmqConnectionManager.ts:186`, `src/route-registration.ts:141`, `src/routes/admin/monitoring.ts:133`, `src/services/translation-requests/launchTranslation.ts:66`, `src/server.ts:954`

**Vérifié dans le code** : La passerelle interroge le traducteur toutes les 15 s, et 60 s sans réponse le déclarent muet. Traducteur absent : la sonde disait toujours « sain » ; elle dit « muet » à 59 s et « sain » à son retour.

### Preuve

`healthCheck()` fait `await this.connectionManager.sendPing(); return true;` : il dit que le ping est ENTRÉ dans la file locale, jamais que le traducteur a répondu. Le `pong` est reçu puis ignoré (ZmqMessageHandler.ts:241).
PREUVE (<banc>/media/a-health.ts, port fermé) : `healthCheck avec traducteur absent: [true,true,true,true,true]`.
Les commentaires affirment l'inverse : route-registration.ts:138 « un traducteur qui ne répond plus se lit `down` », monitoring.ts « Le traducteur RÉPOND-il maintenant ? ».
Disjoncteur : `_cbRecordError()` n'a qu'un appel (l.394), à la réception d'un `translationError`, donc quand le traducteur RÉPOND. Mesuré (<banc>/media/a-breaker.ts) : 50 demandes, 50 abandons sans réponse, compteur 0, `isAcceptingRequests()` toujours `true`.

### Effet

Traducteur arrêté : `/health` et la page d'administration affichent « up ». Le ping passant toutes les 5 s (healthcheck Docker de production) et la file en gardant 1 000, il faut environ 83 minutes avant que l'envoi se bloque et que la sonde bascule. L'utilisateur qui demande une traduction est accepté puis attend 150 s.

### Correctif

Avec le champ `lastHeardAt` et `_translatorIsSilent()` du constat sur les renvois :
1. `healthCheck()` :
Avant : `await this.connectionManager.sendPing(); return true;`
Après : `await this.connectionManager.sendPing(); return !this._translatorIsSilent();`
2. `isAcceptingRequests()` :
Avant : `return !this._cbIsOpen();`
Après : `return !this._cbIsOpen() && !this._translatorIsSilent();`
3. NE PAS faire lever `sendTranslationRequest` sur le silence : la file livre ces messages au retour.
4. Ping périodique de 15 s dans le client, pour que le silence ne dépende pas de la fréquence de `/health`.
5. Corriger la phrase de `_retryOrAnnounce` (« il mesure un translator injoignable ») : c'est `lastHeardAt` qui le mesure.

### Pourquoi cette solution

La panne se lit en 60 s au lieu d'environ 83 min, sans attente ajoutée à la sonde. Attendre le pong dans `healthCheck()` a été écarté : `server.ts:954` LÈVE hors développement si la sonde rend `false`, donc la passerelle refuserait de démarrer quand le traducteur démarre après elle. Avec `lastHeardAt = Date.now()` à la construction, le démarrage garde 60 s de grâce et ne change pas.

### Témoin à écrire

`src/__tests__/unit/services/ZmqTranslationClient.healthCheck.test.ts`, minuteries factices : sans aucun message reçu, `healthCheck()` rend `true` à 0 s et `false` à 61 s ; un pong reçu à 61 s le ramène à `true`. Même témoin pour `isAcceptingRequests()`. Rouge avant : `true` partout.

### Risque et compatibilité

Un traducteur dont la boucle est bloquée par Whisper plus de 60 s (#26342) se lira « down » : c'est vrai du point de vue de l'utilisateur, et `/health` rend toujours 200, donc Traefik n'écarte pas la passerelle.

**À coordonner avec** : #26342 est voisin (côté traducteur). Aucune issue ne vise la sonde ni le disjoncteur.

---

## traduction-media-9 · Un envoi dont toutes les pièces échouent rend 200 avec une liste vide et consomme le quota, et un envoi de 31 pièces rend 500 au lieu de 413

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (f62de06de35) · **Issue** : #26467

**Où** : `src/services/attachments/UploadProcessor.ts:718`, `src/services/attachments/UploadProcessor.ts:734`, `src/routes/attachments/upload.ts:335`, `src/routes/attachments/upload.ts:342`, `src/server.ts:574`

**Vérifié dans le code** : Un envoi dont rien n'est gardé rend l'échec au lieu de 200 ; un envoi partiel nomme chaque pièce manquante (`failed`) ; trop de pièces ou une pièce trop lourde rend 413 ; le quota ne compte que les pièces gardées (routes/attachments/upload.ts, attachments/UploadProcessor.ts).

### Preuve

`uploadMultiple` : `catch (error) { logger.error('Erreur upload fichier', error as Error); }`, puis la boucle continue et rend les seules réussites. La route compte ensuite TOUS les octets (`uploadQuota.record({ userId, bytes: incomingBytes })`, l.335). Et son `catch` général rend 500 pour toute exception, dont les limites multipart que `server.ts:574-596` sait pourtant traduire en 413 : ces branches ne sont jamais atteintes depuis cette route.

PREUVE (<banc>/media/g-upload.ts, vraie route, `uploadFile` simulant un disque plein) :
`{"envoyes":2,"statut":200,"rendus":1,"quotaCompte":40}`
`{"envoyes":1,"statut":200,"rendus":0,"quotaCompte":20}`
`{"envoyes":31,"statut":500,"erreur":"Error uploading files"}`.

### Effet

Disque plein ou photo HEIC illisible : l'application reçoit un succès sans pièce. Avec un lot, la réponse ne dit pas LAQUELLE manque ; un client qui rapproche par rang peut attribuer une pièce à une autre (Android s'en protège explicitement dans `MediaRepository.seed`, le web compare les longueurs). Au-delà de 30 pièces, l'utilisateur lit une panne du serveur.

### Correctif

1. `UploadProcessor.uploadMultiple` rend les deux issues :
```ts
export type UploadBatch = { readonly uploaded: UploadResult[]; readonly failed: ReadonlyArray<{ index: number; code: string; error: unknown }> };
// dans le catch, garder la ligne de journal et ajouter :
failed.push({ index: i, code: (error as { code?: string }).code ?? 'PROCESSING_FAILED', error });
```
Adapter le délégué `AttachmentService.uploadMultiple`.
2. `upload.ts`, après l'appel :
```ts
if (batch.uploaded.length === 0) throw batch.failed[0].error; // rien n'est passé : c'est un échec
const lost = new Set(batch.failed.map((f) => f.index));
await uploadQuota.record({ userId, bytes: files.reduce((t, f, i) => (lost.has(i) ? t : t + f.size), 0) });
return sendSuccess(reply, { attachments: batch.uploaded, failed: batch.failed.map(({ index, code }) => ({ index, code })) });
```
3. Déclarer `failed` dans le schéma de réponse 200 (tableau d'objets `{ index: integer, code: string }`), sinon Fastify le retire en silence.
4. En tête du `catch` de la route :
```ts
if (error?.code === 'FST_FILES_LIMIT' || isFileSizeOverflow(error)) return sendPayloadTooLarge(reply, 'Too many or too large files');
const typed = typedErrorResponse(error);
if (typed) { const { statusCode, ...body } = typed; return reply.code(statusCode).send(body); }
```
(`typedErrorResponse` est la fonction déjà utilisée par server.ts : un HEIC refusé rend alors 415 comme TUS.)

### Pourquoi cette solution

Le succès partiel reste possible (un fichier abîmé ne perd pas les 29 autres) mais il se dit, et le quota compte ce qui est stocké. Faire échouer tout le lot à la première erreur a été écarté : les pièces déjà écrites deviendraient orphelines. Champ ajouté, rien de retiré : rétrocompatible.

### Témoin à écrire

`src/__tests__/unit/routes/attachments-upload-partial.test.ts` : (a) une pièce, traitement en échec ⇒ statut ≥ 400 et `record` jamais appelé (rouge : 200, quota compté) ; (b) deux pièces dont une échoue ⇒ 200, `failed: [{ index: 1, … }]`, quota = taille de la première ; (c) 31 pièces ⇒ 413 (rouge : 500).

### Risque et compatibilité

Les témoins qui doublent `uploadMultiple` avec un tableau sont à adapter (une dizaine de fichiers `attachments-upload-*.test.ts`). Garder le témoin #24770 : un 500 ne montre jamais le texte de l'exception.

**À coordonner avec** : #6603 et #6604 (fermées) ont traité le refus d'ADMISSION, pas l'échec de traitement.

---

## traduction-media-10 · L'appelant abandonne avant le client ZMQ, qui continue de renvoyer : une analyse de voix peut tourner cinq fois pour une réponse que personne n'attend

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (a5372bcd82d) · **Issue** : #26467

**Où** : `src/services/zmq-translation/ZmqTranslationClient.ts:773`, `src/services/zmq-translation/ZmqTranslationClient.ts:798`, `src/services/VoiceProfileService.ts:61`, `src/services/VoiceProfileService.ts:545`, `src/services/VoiceProfileService.ts:739`, `src/services/AudioTranslateService.ts:224`, `src/services/AudioTranslateService.ts:519`, `src/services/message-translation/directTextTranslation.ts:12`, `src/services/message-translation/directTextTranslation.ts:126`

**Vérifié dans le code** : L'échéance de l'appelant accompagne la demande, qui ne repart plus derrière lui. Trois demandes sans réponse : 15 envois et 20 Mo avant, 3 envois et 4 Mo après.

### Preuve

Budgets de l'appelant : profil vocal 60 s, analyse et comparaison de voix 30 s, traduction directe 10 s. Budget du client par défaut : 30 s × 5 envois = 150 s. `sendVoiceProfileRequest` et `sendVoiceAPIRequest` n'acceptent pas d'échéance ; seuls `voice_translate` et `voice_translate_async` coupent les renvois.

MESURES :
- <banc>/media/h2.ts (vrai client, audio de 2 Mo) : `{"voice_profile_analyze":5,"voice_analyze":5,"voice_translate":1}`, 22 Mo envoyés ;
- <banc>/media/h-direct.ts (délais réels) : l'appelant rend la main à 10 002 ms, 5 envois comptés au bout de 160 s.
Le dédoublonnage par `taskId` du traducteur ne couvre que les traductions longues (zmq_voice_handler.py). Le même mécanisme a déjà été corrigé pour `sendAudioProcessRequest`.

### Effet

Créer un profil vocal sur un traducteur chargé, au-delà de 30 s : une deuxième analyse identique démarre, puis une troisième, et l'utilisateur lit « ZMQ request timeout » à 60 s pendant que le traducteur travaille encore. La charge ajoutée ralentit les autres vocaux.

### Correctif

Le mécanisme existe (`TranslationDeadline`, #16622) : le passer partout où l'appelant attend.
1. `ZmqTranslationClient` :
```ts
async sendVoiceAPIRequest(request: VoiceAPIRequest, deadline?: TranslationDeadline): Promise<string>
// dernier argument de _registerRequestTimeout :
isLongRunning ? { retryEnabled: false, timeoutMs: ZMQ_VOICE_TRANSLATE_DEADMAN_MS } : deadline
async sendVoiceProfileRequest(request: VoiceProfileRequest, deadline?: TranslationDeadline): Promise<string>
// ajouter `deadline` en dernier argument de _registerRequestTimeout
```
2. Appelants :
- `AudioTranslateService._sendRequest` : `this.zmqClient.sendVoiceAPIRequest(request, { retryEnabled: false, timeoutMs: timeout })` ;
- `VoiceProfileService.ts:545` et `:739` : `sendVoiceProfileRequest(zmqRequest, { retryEnabled: false, timeoutMs: ZMQ_RESPONSE_TIMEOUT_MS })` ;
- `directTextTranslation.ts:126` : `sendTranslationRequest(request, { retryEnabled: false, timeoutMs: RESPONSE_TIMEOUT_MS })`, et élargir le type `DirectTranslationClient`.
3. Même fichier, à part : sur échec, la fonction rend 200 avec `translatedText: "[EN] Où est la gare ?"` (mesuré). Rendre l'original par `untranslatedResult(text, sourceLanguage)`, comme pour une paire non servie.

### Pourquoi cette solution

1 envoi au lieu de 5 et une échéance unique pour les deux côtés, avec un mécanisme déjà testé. Allonger les délais des appelants ferait attendre l'utilisateur 150 s ; dédoublonner côté traducteur ferait encore voyager cinq fois l'audio.

### Témoin à écrire

Étendre `src/services/zmq-translation/__tests__/ZmqTranslationClient.callerDeadline.test.ts` : `sendVoiceProfileRequest(req, { retryEnabled: false, timeoutMs: 60_000 })`, avancer de 150 s, attendre 1 envoi et 1 `voiceProfileError` ; idem `voice_analyze`. Rouge avant : 5 envois. Dans les témoins des deux services, vérifier que l'échéance est transmise.

### Risque et compatibilité

Un message perdu n'est plus rattrapé par un renvoi pendant l'attente : l'utilisateur relance, ce qu'il fait déjà. Le point 3 change deux témoins (`translation-routes-extended.test.ts`, « relays the fallback ») ; aucun appel à `/translate-blocking` trouvé dans les écrans iOS, Android ou web.

**À coordonner avec** : #26342 et #26330 côté traducteur ; #16622 (fermée) a créé le mécanisme.

---

## traduction-media-11 · Le profil vocal complet est lu en base et encodé à chaque vocal, puis presque tout est jeté avant l'envoi : l'empreinte Chatterbox n'arrive jamais au traducteur

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : en partie corrigé (86538ffe6e6) · **Issue** : #26467

**Où** : `src/services/message-translation/MessageTranslationService.ts:2253`, `src/services/message-translation/MessageTranslationService.ts:2266`, `src/services/message-translation/MessageTranslationService.ts:2286`, `src/services/zmq-translation/ZmqRequestSender.ts:226`, `src/services/AttachmentTranslateService.ts:297`, `src/services/AttachmentTranslateService.ts:582`, `src/services/AudioTranslateService.ts:387`

**Vérifié dans le code** : La traduction d'une pièce ne lit plus le profil vocal, que personne ne transmettait ; un vocal envoyé lit quatre colonnes au lieu de douze, et rien quand aucune voix ne se clone.

**Ce qui reste** : L'empreinte Chatterbox n'est toujours pas transmise au traducteur : c'est un choix de produit, pas une correction.

### Preuve

`processAudioAttachment` lit 12 colonnes de `UserVoiceModel` dont `chatterboxConditionals` (binaire) et pose `chatterbox_conditionals_base64`, `audioCount`, `version`, `fingerprint`… `ZmqRequestSender` n'en garde que trois : `voiceProfileMetadata = { profileId, userId, qualityScore }` plus l'empreinte en trame. En face, `zmq_audio_handler.py` reconstruit un dictionnaire à quatre clés, alors que `voice_clone_model_creation.py:358` cherche `chatterbox_conditionals_base64` et que `translation_stage.py` en fait sa « PRIORITÉ 1 … plus rapide et qualité constante ». Cette priorité est donc inatteignable depuis un profil envoyé par la passerelle.
Second exemplaire : `AttachmentTranslateService` lit et encode le profil (l.297, 582-625), le passe à `translateSync` et `translateAsync`, dont les requêtes (`AudioTranslateService.ts:387-405` et 430-452) ne le contiennent pas : lecture morte à chaque demande.

### Effet

Chaque vocal d'une personne qui a un profil : la voix est recalculée depuis l'audio du moment au lieu d'utiliser l'empreinte stockée (plus lent, qualité variable d'un vocal à l'autre), et la passerelle paie une lecture binaire et un encodage base64 pour rien.

### Correctif

Deux lots.
Lot 1 (passerelle seule, sans effet audible) : retirer la lecture morte d'`AttachmentTranslateService` : `_getVoiceProfile`, `existingVoiceProfile` et `useOriginalVoice` dans les deux appels, et les champs correspondants d'`AudioTranslationOptions` si plus rien ne les lit.
Lot 2 (transmettre vraiment) : dans `ZmqRequestSender.sendAudioProcessRequest`,
```ts
const { embedding, chatterbox_conditionals_base64, ...profile } = request.existingVoiceProfile;
voiceProfileMetadata = profile;
if (chatterbox_conditionals_base64) {
  binaryFrames.push(Buffer.from(chatterbox_conditionals_base64, 'base64'));
  binaryFrameInfo.voiceConditionals = binaryFrames.length;
}
```
puis, dans le traducteur : `_inject_binary_frames` lit `voiceConditionals` dans `_voiceConditionalsBinary`, et `zmq_audio_handler.py:172` construit `{**profile_metadata, 'embedding': …, 'chatterbox_conditionals_base64': …}`. Livrer le traducteur d'abord : il ignore l'absence de la trame, donc l'ordre est sûr.
Si le lot 2 n'est pas retenu, retirer les colonnes du `select` (l.2253-2270).

### Pourquoi cette solution

Soit la donnée sert, soit on cesse de la lire : aujourd'hui on paie sans effet. Ajouter la chaîne base64 au JSON a été écarté : le protocole a quitté le base64 pour les trames binaires.

### Témoin à écrire

`ZmqRequestSender.test.ts` : envoyer un profil avec `chatterbox_conditionals_base64`, attendre une troisième trame aux octets exacts et `audioCount`/`version` dans le JSON. Rouge avant : deux trames, trois clés. Le témoin existant « includes chatterbox conditionals » s'arrête à l'appel du client, une couche trop tôt : c'est pourquoi il est vert.

### Risque et compatibilité

Le lot 2 change le son des voix clonées : faire écouter avant de promouvoir. Le lot 1 est sans effet observable.

**À coordonner avec** : #26361 (« garde la voix de son auteur ») touche le même objet : à faire dans le même lot.

---

## traduction-media-12 · Chaque piste audio traduite est écrite deux fois et annoncée deux fois, y compris des langues d'une demande précédente

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : en partie corrigé (ef785eb0ae8) · **Issue** : #26467

**Où** : `src/services/message-translation/MessageTranslationService.ts:947`, `src/services/message-translation/MessageTranslationService.ts:1099`, `src/services/message-translation/MessageTranslationService.ts:1216`, `src/services/message-translation/MessageTranslationService.ts:1547`, `src/services/message-translation/MessageTranslationService.ts:1609`

**Vérifié dans le code** : Une piste traduite ne s'écrit qu'une fois, et seules les langues demandées s'annoncent. Vocal en trois langues : 6 fichiers écrits avant, 3 après.

**Ce qui reste** : Un vocal en plusieurs langues s'annonce encore deux fois par langue, sous deux noms d'événement : l'application Android n'écoute que le second.

### Preuve

Le traducteur publie chaque langue avec ses octets dès qu'elle est prête (`_publish_translation_ready`), puis TOUTES à nouveau avec leurs octets dans `audio_process_completed` (`_publish_audio_result`, zmq_audio_handler.py:338 et 400). La passerelle refait tout : `_handleAudioProcessCompleted` réécrit chaque piste en série, puis émet `audioTranslationReady` pour toutes les langues de la carte FUSIONNÉE.

PREUVE (<banc>/media/j-double.ts : 3 langues, une piste `de` plus ancienne en base) :
par langue : 9 lectures, 3 écritures, 3 annonces (en, es, pt) ;
après l'événement final : 14 lectures, 4 écritures, 4 annonces de plus (de, en, es, pt), pistes réécrites 3/3.

### Effet

Un vocal en N langues : 2N écritures de fichiers (chiffrées au repos si la pièce l'est), 2N+1 événements diffusés à toute la conversation, dont des langues que personne ne vient de demander. Chaque client relit et redessine la bulle.

### Correctif

Rendre l'événement final idempotent par (tâche, langue).
1. Mémoriser ce que la tâche a déjà servi : `private readonly deliveredTracks = new Map<string, { languages: Set<string>; at: number }>()`, alimentée en fin de `_processTranslationEvent` quand `translationEntry.url` existe, purgée par le minuteur de 30 min déjà présent.
2. `_handleAudioProcessCompleted`, avant la boucle :
```ts
const delivered = this.deliveredTracks.get(data.taskId)?.languages ?? new Set<string>();
const missing = data.translatedAudios.filter((a) => !delivered.has(a.targetLanguage));
for (const translatedAudio of missing) { /* corps actuel */ }
```
La transcription et le nouveau profil vocal continuent d'être écrits.
3. L'émission ne parcourt que ces langues :
Avant : `for (const ta of savedTranslatedAudios)`
Après : `for (const ta of savedTranslatedAudios.filter((t) => missing.some((a) => a.targetLanguage === t.targetLanguage)))`
4. `this.deliveredTracks.delete(data.taskId)` à la fin.
5. `_processTranslationEvent` : supprimer la première lecture (l.1569), la relecture sous verrou suffit à constater l'absence de la pièce.

### Pourquoi cette solution

N écritures et N annonces au lieu de 2N et 2N+1. L'événement final reste le filet : une langue dont l'annonce progressive s'est perdue est dans `missing`. Ne plus envoyer les octets dans l'événement final côté traducteur économiserait aussi le réseau, mais casserait une passerelle plus ancienne : à faire après.

### Témoin à écrire

`src/__tests__/unit/services/MessageTranslationService.audioDelivery.test.ts` : 3 événements progressifs puis l'événement final de la même tâche ; attendre 3 écritures de piste et 3 annonces. Rouge avant : 6 et 7. Second témoin : l'événement final seul écrit et annonce les 3 langues.

### Risque et compatibilité

`voiceModelId` n'est posé que par l'événement final : le fusionner dans l'écriture finale pour les langues déjà servies, sans récrire la piste.

**À coordonner avec** : #26330 et #26378 voisins ; aucune ne vise ce doublon.

---

## traduction-media-13 · La table de dédoublonnage des traductions est parcourue en entier à chaque traduction reçue, alors qu'un minuteur la purge déjà

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (4ac7326e7eb) · **Issue** : #26467

**Où** : `src/services/message-translation/MessageTranslationService.ts:92`, `src/services/message-translation/MessageTranslationService.ts:142`, `src/services/message-translation/MessageTranslationService.ts:831`, `src/services/zmq-translation/ZmqMessageHandler.ts:258`

**Vérifié dans le code** : La purge s'arrête à la première entrée encore utile. 10 800 résultats dans l'heure : 0,346 ms par résultat avant, 0,002 ms après ; 200 000 : 7,550 ms avant, 0,003 ms après.

### Preuve

l.831-836 : `if (this.processedTasks.size > 500) { for (const [key, ts] of this.processedTasks) { if (ts < expiry) this.processedTasks.delete(key); } }`. La durée de vie est d'une heure : dès 500 traductions dans l'heure, chaque résultat parcourt toute la table, le plus souvent sans rien supprimer. Le constructeur (l.142-153) fait déjà la même purge toutes les 30 min, et `ZmqMessageHandler.processedResults` dédoublonne en amont.

MESURE (<banc>/media/e-scan.ts, 0 suppression utile) : 10 800 entrées (3 par seconde pendant une heure) : 0,37 ms par traduction ; 50 000 : 1,0 ms ; 200 000 : 4,6 ms, CPU synchrone.

### Effet

Négligeable aujourd'hui ; le coût croît comme le carré du débit. À 55 traductions par seconde (200 000 par heure), un quart de la boucle d'événements part dans ce parcours.

### Correctif

Une `Map` garde l'ordre d'insertion : les plus anciennes entrées sont en tête, on s'arrête à la première encore fraîche.
Avant :
```ts
if (this.processedTasks.size > 500) {
  const expiry = now - this.PROCESSED_TASK_TTL_MS;
  for (const [key, ts] of this.processedTasks) {
    if (ts < expiry) this.processedTasks.delete(key);
  }
}
```
Après :
```ts
const expiry = now - this.PROCESSED_TASK_TTL_MS;
for (const [key, ts] of this.processedTasks) {
  if (ts >= expiry) break;
  this.processedTasks.delete(key);
}
```
Et juste avant `this.processedTasks.set(taskKey, now)`, ajouter `this.processedTasks.delete(taskKey)` pour qu'une clé réinscrite repasse en queue. Retirer ensuite la purge jumelle du minuteur, qui ne garde que `latestRetranslationTask`.

### Pourquoi cette solution

Coût constant amorti : chaque entrée est vue une fois à sa mort, au lieu d'une fois par traduction reçue. Une seule purge au lieu de deux. Un cache borné externe serait une dépendance pour cinq lignes.

### Témoin à écrire

`src/__tests__/unit/services/MessageTranslationService.processedTasks.test.ts` : 5 000 entrées fraîches dans une `Map` dont l'itérateur compte ses pas ; un résultat ne doit en consommer qu'un. Rouge avant : 5 000. Second témoin : trois entrées expirées en tête sont supprimées.

### Risque et compatibilité

Quasi nul : même durée de vie, même clé.
