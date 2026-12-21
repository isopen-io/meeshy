# Routine « calling agent » : journal de continuité

Ce fichier est un JOURNAL : il dit d'où repart le cycle suivant. Il ne pilote rien.
L'état d'une tâche vit dans son issue GitHub (CLAUDE.md racine, § « Pilotage du
développement ») : en cas d'écart, l'issue a raison. Le backlog de la routine est la
liste des issues `appels` du milestone #31 « Appels de groupe et appels traduits »
et du milestone #6, pas une liste dans ce dossier.

## Direction (2026-11-07, porteur via la session « appels de bout en bout »)

- **La cible de la vue d'appel est écrite : [`docs/product/appels-vue-finale.md`](../../product/appels-vue-finale.md)** (#16633), avec 27 vues dessinées (portrait, paysage, duo vidéo et audio, groupe, partage, entrant, réduit, après l'appel, grand écran). Toute évolution de l'interface d'appel web se lit contre elle.
- **Deux issues sont prises par la session « appels de bout en bout », côté web, branche `claude/calls-end-to-end-cvakev`** : #16634 (le journal pendant et après l'appel porte la couleur de chaque auteur, nom ET phrase) et #16635 (ma vignette porte ma couleur). Fichiers touchés : `apps/web/src/components/call-journal-panel.tsx`, `call-transcript-panel.tsx`, `call-grid.tsx`, `call-screen.tsx`, `lib/calls/call-speaker-color.ts`. Ne pas les reprendre en parallèle ; tirer `dev` après leur fusion.
- Les deux « prochaines étapes » de couleur notées au cycle 3 bis (vignette de moi, journal iOS d'après l'appel) sont ces deux issues.
- Reste à la routine : la recette staging fr↔en de « l'original puis la traduction » (#16613) et le reste du backlog `appels`.

## Cycle 1 — 2026-11-06

- **Base** : `origin/dev` @ `782fca69a`.
- **Branche** : `claude/fervent-wozniak-7fylor`, PR #16549 vers `dev`.
- **Objectif** : #16548, sous-issue de #3722 (« sous-titres traduits affichés en < 2 s »).
  Le critère de #3722 n'était mesurable par rien.
- **Livré** :
  - `services/gateway/src/services/metrics/callCaptionMetrics.ts` :
    `call_caption_translation_seconds{outcome=translated|timeout|error}` et
    `call_caption_deliveries_total{path=translated|timeout|error|same_language|untranslated}`,
    rangés dans le registre que le port interne `METRICS_PORT` sert déjà.
  - le relais `translateAndEmitSegment` les alimente, une observation par LANGUE servie.
- **Tests** : `callCaptionMetrics.test.ts` 8/8, en passant par le vrai relais. Rouge prouvé en
  retirant `finish('translated')` (2 témoins tombent) puis `finish('timeout')` (1 témoin tombe).
  Suites d'appel 363/363. `tsc --noEmit` code 0.
- **Mesures** : aucune encore. Les séries existent ; les chiffres viendront du staging.

### Lire les chiffres (staging, port interne)

```
histogram_quantile(0.95, sum by (le) (rate(call_caption_translation_seconds_bucket{outcome="translated"}[1h])))
sum(rate(call_caption_deliveries_total{path="translated"}[1h])) / sum(rate(call_caption_deliveries_total[1h]))
```

Le temps mesuré va de la demande au traducteur jusqu'à l'émission vers les auditeurs.
Il ne contient ni la capture, ni la reconnaissance vocale sur l'appareil, ni le trajet
socket jusqu'au client.

### Limites connues

- Un segment final reçu quand la passerelle n'a AUCUN client ZMQ part par la branche
  « relais brut » de `CallEventsHandler` et n'est pas compté. Seule la course où le
  client disparaît entre les deux contrôles est comptée (`untranslated`).
- Le délai de 10 s du relais n'est pas changé : il se réglera sur les chiffres.

### Cycle suivant : par où reprendre

1. Lire les séries sur le staging après quelques appels réels, puis décider du délai
   (issue à ouvrir avec la mesure, pas avant).
2. Autres pistes relevées pendant l'audit du cycle 1, à instruire avant d'en faire des issues :
   - ~~chaque segment final fait trois lectures Mongo en série~~ → traité au cycle 2 (#16575) ;
   - un auditeur dans une autre langue n'a rien à l'écran tant que la traduction n'est pas
     revenue. Lui servir l'original tout de suite, puis le remplacer, est une décision
     produit (Prisme) : à poser en issue `décision-produit`, pas à trancher ici.
- Une routine iOS parallèle travaille sur `apps/ios/.../Features/Call/Views/`
  (`apps/ios/tasks/routine-appels.md`). Ne pas toucher à ces vues sans s'y coordonner.

## Cycle 2 — 2026-11-07

- **Base** : `origin/dev` @ `8253b5c43` (le cycle 1, #16549, y est fusionné).
- **Branche** : `claude/fervent-wozniak-66fy29`.
- **Objectif** : #16575, sous-issue de #3722.
- **Constat** : un segment final attendait trois lectures EN SÉRIE avant la demande de
  traduction — `getCallSession` (4 requêtes Prisma-Mongo enchaînées), l'admission e2ee (2),
  les auditeurs (3) — soit ~9 allers-retours. Et une lecture d'auditeurs qui levait PERDAIT
  le segment pour tout le monde (le `catch` du gestionnaire n'émet rien).
- **Livré** :
  - `socketio/call-transcription-segment.ts` (`relayTranscriptionSegment`) : les trois lectures
    partent ensemble par `Promise.all` ; aucune ne rejette, les décisions restent dans l'ordre
    locuteur → admission → relais. Le gestionnaire sort de `CallEventsHandler.ts`
    (4 109 → ~4 015 lignes).
  - `readCallListeners` (relais) ne rejette jamais ; liste illisible ⇒ original à la salle,
    compté `call_caption_deliveries_total{path="untranslated"}`.
  - `settleCallCaptionsAdmission` sépare la décision d'admission de sa lecture ;
    `admitCallCaptions` (utilisé par `call:transcription-active`) en est la composition.
- **Tests** : `CallEventsHandler-transcription-parallel-reads.test.ts` 5/5 sur le vrai
  gestionnaire. Rouge prouvé sur le code d'avant : « trois lectures émises avant la première
  réponse » et « auditeurs illisibles ⇒ original » tombent ; les trois gardes d'ordre
  (non-participant, e2ee, partiel) passent avant ET après. Suites d'appel 151/151
  (1 904 témoins). `tsc --noEmit` code 0.
- **Mesure** : structurelle — le chemin critique avant traduction passe de trois attentes de la
  base à une (la plus lente des trois). Aucune mesure de latence de bout en bout : l'histogramme
  du cycle 1 mesure l'aller-retour traducteur, pas ce qui le précède.

### Cycle suivant : par où reprendre

1. Toujours : lire `call_caption_translation_seconds` sur le staging et décider du délai de 10 s.
   Un auditeur attend jusqu'à 10 s quand le traducteur ne répond pas — au-delà du critère de 2 s
   de #3722. C'est la piste à plus fort impact dès qu'il y a des chiffres.
2. Mesurer ce qui précède la traduction (réception du segment → `translateText`) si on veut
   chiffrer le gain de ce cycle : un timer de plus dans `callCaptionMetrics`, étiquette bornée.
3. La décision produit « servir l'original tout de suite, puis le remplacer » reste à poser en
   issue `décision-produit`.

## Cycle 3 — 2026-11-07

- **Base** : `origin/dev` @ `d9179d46b` (le cycle 2, #16577, y est fusionné).
- **Branche** : `claude/fervent-wozniak-sobae2`.
- **Objectif** : #16599, sous #3722. Il est hors du dossier des appels, mais il est sur leur chemin critique.
- **Constat** : `ZmqTranslationClient._startResultListener` lançait UN `receive()` par tick
  de 100 ms et ne relançait qu'au tick suivant. Le canal retour du traducteur, que se partagent
  messages, sous-titres d'appel, audio et pongs, plafonnait ainsi à ~10 résultats/s, et le
  N-ième résultat d'une rafale attendait N × 100 ms.
- **Livré** : la lecture boucle tant que le client tourne. Un seul `receive()` reste en vol ;
  une erreur sort de la boucle et c'est le tick qui relance, donc aucune boucle chaude. Le chien
  de garde du socket zombie est inchangé.
- **Tests** : `zmq-translation/__tests__/ZmqTranslationClient.drainResults.test.ts` 4/4.
  Rouge prouvé sur le code d'avant : 1 résultat lu sur 3, et une vidange incomplète.
  ZMQ + socketio 87 suites / 1 624 témoins ; consommateurs de ZMQ 20 suites / 544 témoins.
  `tsc --noEmit` code 0.
- **Mesure** (jest, horloge réelle, 30 résultats prêts sur le socket simulé) : vidés en
  **3 005 ms avant, 103 ms après** (dont 100 ms d'attente du premier tick). Le temps de
  traduction du modèle n'y entre pas ; c'est la file de lecture qui disparaît.

### Cycle suivant : par où reprendre

1. Toujours : lire `call_caption_translation_seconds` sur le staging. Ce cycle doit en baisser
   le p95 sous charge. Décider ensuite du délai de 10 s.
2. Le relais de sous-titres abandonne à 10 s, mais `sendTranslationRequest` arme un délai de
   30 s AVEC retry : une traduction de sous-titre déjà abandonnée est re-poussée au traducteur
   pour rien. Il faut instruire la piste (`_registerRequestTimeout`) avant d'ouvrir une issue.
3. Un segment final à N langues envoie N requêtes ZMQ (`translateText` par langue) alors que
   `translateToMultipleLanguages` existe. Le gain réel est à mesurer côté traducteur avant de
   changer quoi que ce soit.
4. ~~La décision produit « servir l'original tout de suite, puis le remplacer » reste à poser.~~ Tranchée par le porteur le jour même (#16612), voir le cycle 3 bis.

## Cycle 3 bis — 2026-11-07, décision du porteur

- **Décision #16612** (porteur, close) :
  1. un sous-titre part tout de suite, en original, et sa traduction le rejoint à tout moment, comme un message ;
  2. le sous-titre, texte compris, porte la couleur vive de son auteur, tirée de LA fonction partagée ;
  3. la voix traduite viendra plus tard, avec sa propre latence (#16615, horizon moyen/long terme).
- **#16613 (passerelle)** : `translateAndEmitSegment` émet l'original à `ROOMS.call` avant toute
  demande de traduction, puis chaque traduction à ses seuls auditeurs, sous le même énoncé. Un délai
  dépassé ou une erreur n'émet plus de second original. Les fusions client existaient déjà sur les
  trois plateformes (web `mergeCaption`, iOS `CallTranscriptMergeRules`, Android
  `CallLiveJournal.merged`). Nouveau témoin : `call-caption-instant-original.test.ts`, 4/4, rouge
  sur l'ancien code. Les anciens témoins de ciblage ont été réécrits sur le nouveau contrat. Les
  traductions ne partent toujours jamais à la salle. Suites socketio, appels et métriques :
  3 147 témoins ; `tsc` 0.
- **#16614 (couleur)** : sur le web, `speakerColor` = `authorAccentColor`, éclaircie par
  `legibleTint` (extraite d'`author-ink`) jusqu'à l'AA sur le pire fond de `glass-call-prominent`.
  La palette propre de #8393 a disparu. Le texte du bandeau prend la couleur, ma parole comprise.
  Sur iOS et Android, le texte du bandeau prend `CallSpeakerColor`, qui était déjà
  `colorForName(userId)` adapté au sombre.
  Restes connus : la vignette de SOI reste blanche sur le web (le modèle `self` de `call-grid` ne
  porte pas d'identifiant) ; le journal d'après-appel iOS (`CallTranscriptSection`) colore encore le
  nom en `indigo400` / `brandPrimary`.

### Cycle suivant : par où reprendre

1. Recette staging : un appel fr↔en, vérifier que l'original s'affiche avant la traduction, puis
   qu'il est remplacé dans la même ligne, sur web, iOS et Android.
2. Les deux restes ci-dessus, en issues s'ils tiennent.
3. Lire `call_caption_translation_seconds` sur le staging.

## Cycle 4 — 2026-11-07

- **Base** : `origin/dev` @ `f57a6a076` (le cycle 3, #16618, y est fusionné).
- **Branche** : `claude/intelligent-edison-y68gfr`.
- **Objectif** : #16622, sous #3722. C'est la piste 2 du cycle 3.
- **Constat** : le relais abandonne la traduction d'un sous-titre à 10 s, mais le client ZMQ
  gardait son délai générique (30 s) avec renvois. Le même taskId repartait au traducteur à
  +30, +60, +90 et +120 s (5 envois mesurés), précisément quand le traducteur est lent.
- **Livré** : `translateText` / `sendTranslationRequest` acceptent un `TranslationDeadline`
  optionnel. Le relais leur passe `CALL_CAPTION_TRANSLATION_TIMEOUT_MS` (10 s, seule source,
  partagée avec son propre minuteur) avec `retryEnabled: false`. Les autres appelants ne changent pas.
- **Tests** : `ZmqTranslationClient.callerDeadline.test.ts` (3) et
  `call-caption-translation-deadline.test.ts` (3). Rouge prouvé sur le code d'avant : 5 sur 6
  échouent, le sixième est le témoin de non-régression « renvoi à 30 s sans option ». Suites
  socketio, ZMQ, métriques et traduction de messages : 238 suites, 3 396 témoins. `tsc` 0.
  Ces chiffres ont été relevés par l'agent et par la QA, et j'ai moi-même relancé les 4 suites touchées (25/25).
- **QA** : favorable avec réserves. Le disjoncteur n'est pas touché (20 expirations,
  `cbConsecutiveErrors === 0`) et aucun texte de sous-titre n'est journalisé.

### Limites connues

- Un identifiant `call-<callId>-<startMs>` est pris pour un `Message.id` par
  `MessageTranslationService`. Chaque traduction réussie fait une lecture Mongo perdue et un warn.
  Chaque expiration (désormais à 10 s) laisse un `logger.error`, incrémente le compteur d'erreurs
  des messages et émet un `translation:failed` vers une salle vide. → #16625.

### Cycle suivant : par où reprendre

1. #16625 : petit lot passerelle, à fort ratio. Vérifier d'abord comment le traducteur Python
   traite le `messageId` avant de choisir entre un espace de noms et un filtre côté passerelle.
2. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en
   de #16613 (l'original d'abord, puis la traduction dans la même ligne).
3. Piste 3 du cycle 3 (N requêtes ZMQ par segment au lieu d'une requête multi-langues) : mesurer
   d'abord côté traducteur.

## Cycle 5 — 2026-11-07

- **Base** : `origin/dev` @ `d305c36fd` (le cycle 4, #16627, y est fusionné).
- **Branche** : `claude/determined-volta-7rerrp`.
- **Objectif** : #16625, sous #3722 (piste 1 du cycle 4).
- **Constat** : le relais nommait ses demandes `call-<callId>-<startMs>`, un identifiant sans
  espace de noms. Le pipeline des messages le prenait donc pour un `Message.id` :
  - à chaque sous-titre traduit, et pour chaque langue : `message.findUnique`, sauvegarde, stats
    et `translationReady`, plus une relecture dans `deliverTextTranslation` ;
  - à chaque délai (10 s depuis #16622) : `logger.error`, `stats.errors` incrémenté et un
    `translationFailed` vers une conversation qui n'existe pas.
- **Livré** :
  - nouvel espace de noms `call-caption` dans `TRANSLATION_TARGET_NAMESPACES` ;
  - le relais construit `call-caption:<callId>:<startMs>` par `translationTargetId` ;
  - les gardes `isMessageTranslationTarget`, qui existaient déjà, écartent désormais les sous-titres
    sans code supplémentaire ;
  - le délai sans renvoi de `ZmqTranslationClient` garde le niveau `error`, avec un libellé neutre
    (« retry disabled by caller »). La QA a refusé le passage en `warn` : ce délai sert aussi de
    chien de garde de 15 min aux pipelines vocaux, qui doivent rester visibles en `error`.
- **Le traducteur Python renvoie le `messageId` tel quel** : `zmq_translation_handler.py:363`
  puis `:419`, et `zmq_pool/translation_processor.py:278` / `:428`. Aucun client ne voit
  l'identifiant (`buildTranslatedSegment` ne le porte pas).
- **Tests** : `call-caption-translation-target.test.ts`, 3 témoins, qui passent par le vrai relais,
  le vrai `MessageTranslationService` et le vrai `deliverTextTranslation`.
  - **Rouge sur le code d'avant** : 3 sur 3 tombent. On voyait `message.findUnique` ×3,
    `message.update`, `message.findFirst`, et un `translationFailed` vers la conversation.
  - **Suites** : 198 suites, 2 711 témoins. `tsc` 0. J'ai moi-même relancé le témoin : 3/3.

### Limites connues

- Pendant un déploiement, une traduction demandée sous l'ancien format et revenue après le
  redémarrage prend une dernière fois l'ancien chemin. L'effet se limite à un warn et une lecture
  perdue, et l'écouteur scopé a de toute façon disparu au redémarrage.

- La QA a relevé un défaut antérieur au lot : le traducteur met en cache Redis le texte traduit
  des sous-titres, avec le TTL des traductions de messages (`redis_service.py:578`). → #16648.

### Cycle suivant : par où reprendre

1. #16648 : exclure les sous-titres d'appel du cache Redis du traducteur. C'est un lot Python
   à faible risque, lié à la vie privée.
2. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en
   de #16613.
3. Piste 3 du cycle 3 : un segment final à N langues envoie N requêtes ZMQ. Mesurer d'abord côté
   traducteur (`translateToMultipleLanguages`, lot de `translation_processor.py:278`).

## Cycle 6 — 2026-11-07

- **Base** : `origin/dev` @ `eb3dda579` (le cycle 5, #16625, y est fusionné).
- **Branche** : `claude/determined-volta-26ijeh`.
- **Objectif** : #16648 (piste 1 du cycle 5). Un sous-titre d'appel ne doit être ni lu ni rangé dans
  le cache Redis de traduction du traducteur.
- **Constat** : le processeur ZMQ lisait et écrivait le cache du texte entier pour toute tâche
  au régime ordinaire. `set_translation` rangeait la traduction indexée sous
  `call-caption:<callId>:<startMs>`, au TTL des messages. Le cache par segment du service ML
  était aussi LU (il n'écrivait rien, faute d'ObjectId dans le contexte).
- **Livré** (traducteur seul, la passerelle et le protocole ZMQ ne changent pas) :
  - `task_privacy.is_live_call_caption(message_id)`, prédicat source unique, reconnaît `call-caption:`
    et l'ancien `call-` (transition) ;
  - `message_scope` pose `_LIVE_CAPTION`, et `cache_allowed()` est faux sous une tâche de sous-titre.
    Toute porte de cache qui le consulte se tait donc ;
  - le processeur (`_cache_forbidden`) coupe le cache du texte entier et transmet `use_cache=False`
    au service ML, chemin simple et repli du batch ;
  - défense en profondeur : `set_translation` refuse un identifiant de sous-titre nommé explicitement.
- **Tests** : `tests/test_call_caption_never_cached.py`, 9 témoins (dont 1 ajouté par la QA pour le
  batch). Ils passent par le vrai `process_single_translation` et le vrai `TranslationCacheService`.
  - **Rouge sur le code d'avant** : 6 sur 8 tombent (les 2 qui passent sont les témoins des
    messages de conversation). Le témoin batch : 1 sur 1.
  - **Vert** : 9/9. Suites voisines (22 fichiers) : 497 passés, 6 sautés. La suite complète a les
    mêmes échecs avant et après, tous dus à des dépendances ML absentes du conteneur (torch,
    langdetect, fastapi). J'ai moi-même relancé le témoin : 8/8, avant l'ajout de la QA.
- **QA** : favorable avec réserves. L'isolation contextvars a été vérifiée en concurrence asyncio et
  après une exception. Aucun autre espace de noms n'est exclu (un ObjectId ne peut pas commencer
  par `call`).
- **Environnement** : le pytest du conteneur n'a pas pytest-asyncio. Il faut un venv avec pytest,
  pytest-asyncio, redis, pydantic, pyzmq, psutil, prometheus_client et numpy, lancé par
  `python -m pytest <fichiers> -q -p no:cacheprovider -o addopts=""`.

### Limites connues

- Le préfixe `call-` est large, et il doit tomber à zéro usage mesuré de l'ancien format. → #16681.
- `shown()` ne tait pas encore le texte d'un sous-titre déclaré `atRest: false`. Aucun site ne le
  journalise aujourd'hui, mais la garde n'est que circonstancielle. → #16682.

### Cycle suivant : par où reprendre

1. #16682 : petit lot Python de vie privée, il s'appuie sur le drapeau posé par ce cycle.
2. Piste 3 du cycle 3 : un segment final à N langues envoie N requêtes ZMQ. Mesurer d'abord côté
   traducteur (`translation_processor.py`, chemin batch).
3. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en
   de #16613.

## Cycle 7 — 2026-11-07

- **Base** : `origin/dev` @ `f7dd924df` (le cycle 6, #16648, y est fusionné).
- **Branche** : `claude/determined-volta-5q1g5o`.
- **Objectif** : #16682 (piste 1 du cycle 6). Le traducteur ne doit jamais journaliser le texte d'un
  sous-titre d'appel, même quand la tâche est déclarée au régime ordinaire (`atRest: false`).
- **Livré** (traducteur seul : ni la passerelle ni le protocole ZMQ ne changent) :
  - `task_privacy.text_may_be_logged()` vaut faux sous une tâche au repos, sous un régime non
    déclaré et sous un sous-titre d'appel (`_LIVE_CAPTION`, posé depuis #16648). `shown()` s'en sert.
    `in_at_rest_task()` et `cache_allowed()` ne changent pas ;
  - fuite trouvée pendant la relecture des journaux : quand le pipeline NLLB rendait une forme
    inattendue, `translator_engine.py` écrivait la sortie brute (la traduction) dans un
    `logger.error` et dans le message de l'exception. Ce message était ensuite rejournalisé par
    `translation_processor.py` via `{e}`. Les trois sites passent maintenant par `shown()`.
- **Tests** : `tests/test_call_caption_never_logged.py`, 12 témoins.
  - **Rouge sur le code d'avant** : 7 sur 12 tombent. Les 5 autres sont les témoins de
    non-régression : message ordinaire, au repos, régime non déclaré.
  - **Vert** : 12/12. J'ai moi-même relancé ce fichier avec `test_call_caption_never_cached` :
    21/21. Suites voisines (24 fichiers) : 323 passés, 9 sautés, 4 échecs. Ces 4 échecs sont les
    mêmes sur `origin/dev` : des tests de détection de langue (`test_21`, `test_detect_language`),
    sans lien avec le lot.
- **QA** : favorable avec réserves. Elle a relu tous les journaux et toutes les exceptions du chemin
  handler ZMQ → `zmq_pool` → `translation_ml` : le texte n'y apparaît que par sa longueur.

### Limites connues

- Le moteur NLLB lance ses threads sans recopier le contexte. Le diagnostic « sortie inattendue » y
  tait donc aussi le texte d'un message ordinaire, et les témoins du moteur ne prouvent pas la règle
  propre aux sous-titres. Il reste aussi un risque théorique sur les `{e}` du pipeline Hugging Face.
  → #16701.

### Cycle suivant : par où reprendre

1. #16701 : petit lot Python. Recopier le contexte dans les trois `run_in_executor` du moteur, puis
   écrire un témoin pour le cas ordinaire et un pour le sous-titre.
2. Piste 3 du cycle 3 : un segment final à N langues envoie N requêtes ZMQ. Mesurer d'abord côté
   traducteur (`translation_processor.py`, chemin batch).
3. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en
   de #16613.

## Cycle 8 — 2026-11-07

- **Base** : `origin/dev` @ `598fd0e3c` (le cycle 7, #16682, y est fusionné).
- **Branche** : `claude/determined-volta-d2e6zi`.
- **Objectif** : #16701 (piste 1 du cycle 7). Les threads d'inférence NLLB doivent connaître le régime
  de la tâche qu'ils servent.
- **Livré** (seul le traducteur change : ni la passerelle ni le protocole ZMQ ne bougent) :
  - les trois `run_in_executor` de `translator_engine.py` passent par `_in_inference_thread`. Cette
    méthode s'appuie sur `run_in_thread_with_context` (premier site de `src` à l'utiliser). Le
    thread reçoit donc `_AT_REST` et `_LIVE_CAPTION`. Le diagnostic « sortie NLLB inattendue »
    garde le texte d'un message ordinaire et tait celui d'un sous-titre ;
  - les `{e}` du pipeline Hugging Face (`translate_sync`, `_infer_batch_sync`) passent par
    `shown(str(e))`, dans le journal comme dans le message de `TranslationInferenceError`. Une
    exception qui citait l'entrée faisait fuir le texte d'un sous-titre : le rouge l'a montré.
- **Tests** : `tests/test_translator_engine_task_regime.py`, 23 témoins sur trois chemins
  (`translate_sync`, lot via `translate_text`, lot via `translate_batch`). La QA y a ajouté deux
  témoins de concurrence : deux tâches de régimes différents sur le même pool, et un thread réutilisé.
  - **Rouge sur le code d'avant** : 9 sur 21 tombent. 3 viennent du contexte absent, 6 des `{e}`
    bruts. Les deux témoins de concurrence tombent aussi.
  - **Vert** : 23/23. Lancés avec les deux fichiers des cycles 6 et 7, j'obtiens 42/42 avant l'ajout
    de la QA. Fichiers qui importent le moteur : 208 passés, 9 sautés, 4 échecs. Ces 4 échecs sont les
    mêmes sur `origin/dev` : de la détection de langue (`langdetect` absent du venv).
- **QA** : favorable avec réserves → #16715 et #16716.

### Limites connues

- `__cause__` garde l'exception brute du pipeline. Aucun appelant ne l'imprime aujourd'hui, mais un
  futur `exc_info` la ferait fuir. → #16715.
- Le lot ZMQ (`translation_processor.py:232`) tourne hors régime déclaré. C'est fail-closed, mais
  le diagnostic d'un lot ordinaire reste tu. → #16716.

### Cycle suivant : par où reprendre

1. #16715 : petit lot Python de vie privée, dans la suite directe de celui-ci.
2. Piste 3 du cycle 3 : un segment final à N langues envoie N requêtes ZMQ. Mesurer d'abord côté
   traducteur (`translation_processor.py`, chemin batch). #16716 touche le même site : les grouper.
3. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en
   de #16613.

## Cycle 9 — 2026-11-07

- **Base** : `origin/dev` @ `7c620ef7f` (le cycle 8, #16701, y est fusionné).
- **Branche** : `claude/determined-volta-lbhlo4`.
- **Objectif** : #16715 (piste 1 du cycle 8). La cause d'une `TranslationInferenceError` ne doit pas
  porter le texte d'un sous-titre d'appel.
- **Livré** (seul le traducteur change : ni la passerelle ni le protocole ZMQ ne bougent) :
  - `task_privacy.caused_by(error, cause)` attache la cause seulement si `text_may_be_logged()` est
    vrai ;
  - aux deux sites de `translator_engine.py` (`translate_sync`, `_infer_batch_sync`), l'erreur est
    construite dans le `except`, puis levée APRÈS le bloc. Elle n'a donc aucun `__context__`. Un
    simple `from None` ne masquerait le contexte qu'à l'affichage, il le laisserait rempli ;
  - régime ordinaire : la cause reste attachée et le diagnostic ne change pas.
- **Tests** : `tests/test_inference_error_cause_redacted.py` (12) et
  `tests/test_inference_error_cause_qa_16715.py` (8, ajoutés par la QA : régime non déclaré,
  `logger.exception` en amont, KeyboardInterrupt intacte). L'ancien témoin
  `test_the_pipeline_exception_stays_the_cause` exigeait ce que #16715 interdit : il tourne
  maintenant sous le régime ordinaire.
  - **Rouge sur le code d'avant** : 9/12, puis 3/8 sur le fichier QA.
  - **Vert** : 20/20. Avec les fichiers des cycles 6 à 8, 56/56, relancé par moi.
  - **Suites voisines** : 349 passés, 9 sautés, 4 échecs. Ces 4 échecs sont préexistants
    (`langdetect` absent). La suite complète échoue à l'identique, ligne à ligne, entre HEAD et
    `origin/dev`.
- **QA** : favorable avec réserves → #16735, #16736, #16737.
- **Environnement** : il n'y a pas de venv pour le traducteur. On construit un venv jetable avec uv
  (`--index-url https://pypi.org/simple`), puis on lance `pytest --no-cov` (→ #16737).

### Limites connues

- Hors du moteur, des `logger.error(f"…{e}")` citent encore une exception arbitraire en clair. La
  publication du résultat tourne hors régime. → #16735.
- Le pipeline audio au repos imprime des traces complètes. → #16736.

### Cycle suivant : par où reprendre

1. #16735 avec #16716 : même site (`translation_processor.py`), faire entrer la publication et le
   lot ZMQ dans le régime de la tâche.
2. Piste 3 du cycle 3 : un segment final à N langues envoie N requêtes ZMQ. Mesurer d'abord.
3. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en
   de #16613.

## Cycle 10 — 2026-11-08

- **Base** : `origin/dev` @ `6a08a6227` (le cycle 9, #16715, y est fusionné).
- **Branche** : `claude/determined-volta-ifcb29`.
- **Objectif** : #16735 et #16716 (piste 1 du cycle 9), groupés parce qu'ils touchent le même site.
  La publication d'un résultat et le lot ZMQ doivent tourner sous le régime de leurs tâches.
- **Livré** (seul le traducteur change : ni la passerelle, ni le protocole ZMQ, ni la forme des
  résultats publiés) :
  - `task_privacy.batch_is_ordinary` / `batch_scope` : un lot est ordinaire seulement si toutes ses
    tâches le sont (non au repos, pas un sous-titre). Sinon il est tu ;
  - `process_single_translation` : toute la tâche tourne sous `task_scope`, y compris le refus de
    langue et la publication du résultat ou de l'erreur. Ses journaux passent par `shown(str(e))` ;
  - `process_batch_translation` → `_process_batch` sous `batch_scope`. Chaque publication passe
    sous le régime de SA tâche. Les erreurs du lot sont publiées HORS du bloc `except` : sans
    cela, la publication ratée d'un message ordinaire, dans un lot mixte, joignait par
    `__context__` l'exception qui citait le sous-titre (réserve R1 de la QA, corrigée dans le
    cycle) ;
  - `_publish_translation_result` : `{e}` → `shown(str(e))`, et `traceback.print_exc()` →
    `exc_info=text_may_be_logged()`. Le régime ordinaire garde sa trace, désormais par le logger
    et non plus par stderr ;
  - `translation_service.py` : trois `logger.error` passent par `shown`. Dans
    `translator_engine.py`, la création du pipeline journalise avec `exc_info=True` (R2 de #16716).
- **Tests** : `tests/test_call_caption_publish_regime.py` (39 témoins) et
  `tests/test_call_caption_publish_regime_qa.py` (8 témoins, ajoutés par la QA).
  - **Rouge sur le code d'avant** : 25 des 39, puis le témoin R1 seul (1 sur 8).
  - **Vert** : 119/119 sur les 9 fichiers des cycles 6 à 10 et du processeur, relancé par moi.
  - **Suites `zmq_pool` / `translation_processor`** : 316 passés, 6 sautés, aucun échec.
  - **56 fichiers voisins** : la différence avant/après se réduit aux 25 témoins. Les échecs
    restants sont préexistants : torch, `langdetect`, un vrai service attendu.
- **QA** : favorable avec réserves. R1 est corrigée dans le cycle ; R2 → #16765, R3 → #16766.
- **Environnement** : venv uv jetable avec
  `uv pip install --no-config --index-url https://pypi.org/simple pytest pytest-asyncio pytest-cov
  numpy pydantic psutil pyzmq redis python-dotenv fastapi httpx prometheus-client`.
  `--no-config` est indispensable : la configuration uv du dépôt ajoute l'index pytorch, que le
  proxy refuse.

### Limites connues

- Quatre sites tournent hors régime et citent encore `{e}` en brut : `zmq_pool_manager.py:284` et
  `:351`, `zmq_translation_handler.py:396` et `:398`. Aucun texte plausible n'y arrive aujourd'hui.
  → #16765.
- Le champ `error` d'un résultat de lot porte l'exception du lot. `_is_valid_translation` le jette
  avant l'envoi, mais aucun témoin ne le verrouille. → #16766.

### Cycle suivant : par où reprendre

1. **Changer d'axe.** Dix cycles ont été consacrés à la vie privée des journaux du traducteur.
   #16765, #16766 et #16736 restent petits et peuvent attendre un cycle groupé.
2. Piste 3 du cycle 3 : un segment final à N langues envoie N requêtes ZMQ. Mesurer d'abord côté
   traducteur (chemin batch, désormais sous `batch_scope`).
3. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en
   de #16613.

## Cycle 11 — 2026-11-08

- **Base** : `origin/dev` @ `fa0281356` (le cycle 10, #16768, y est fusionné).
- **Branche** : `claude/determined-volta-huumhr`.
- **Changement d'axe** : on quitte la vie privée des journaux pour la latence.
- **Piste 3 instruite, écartée pour l'instant** : un segment final à N langues envoie N requêtes ZMQ. Dans le traducteur, l'inférence est sérialisée par le verrou du modèle (`process_single_translation`, commentaire en tête de boucle). N requêtes ne se parallélisent donc pas, et une requête multi-langues ne ferait gagner que le surcoût ZMQ et la file, de l'ordre de la milliseconde. Elle obligerait en plus le relais à démultiplexer par langue sous un seul taskId. Ratio trop faible.
- **Objectif** : #16780. Un sous-titre d'appel est pris par un worker dès son arrivée.
- **Constat** :
  - `_get_next_task` regardait la voie rapide une seule fois, puis bloquait jusqu'à 1 s sur la file ordinaire. Au repos, une tâche courte, c'est-à-dire la plupart des sous-titres, attendait **~969 ms** avant d'être prise.
  - Un sous-titre de 100 caractères ou plus passait par l'accumulateur de lots (~19 ms), puis par `normal_pool`.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni la forme des résultats) :
  - `SignalingQueue` : les trois files lèvent un `asyncio.Event` partagé à chaque dépôt.
  - `take_next_task` : le worker baisse le drapeau, lit les files dans l'ordre, puis attend le drapeau. Il n'attend jamais un `get()`, donc une annulation ne consomme rien.
  - `_enqueue_live_caption` : un sous-titre (`is_live_call_caption`) prend la voie rapide quelle que soit sa longueur, ne passe jamais par un lot et ne dépend plus de `utils.performance`. Si la voie rapide est pleine, il va dans la file régulière directe, et son refus se compte.
- **Tests** : `tests/test_call_caption_fast_lane.py` (10) et `tests/test_call_caption_fast_lane_qa.py` (2, ajoutés par la QA).
  - **Rouge sur le code d'avant** : 5 sur 10.
  - **Vert** : 12/12. Suites `zmq_pool`, `translation_processor` et `call_caption` : 298 passés et 6 sautés, relancé par moi. La QA a relevé 219 passés sur son propre sous-ensemble.
  - **Mutation** : remettre l'échéance à zéro à chaque réveil fait tomber le témoin QA.
- **Mesure** (`BENCHMARKS.md`) : prise d'une tâche de la voie rapide au repos, **p50 968,98 ms avant, 0,15 ms après**. Pour un sous-titre long, **18,91 ms avant, 0,15 ms après**.
- **QA** : favorable avec réserves. R1 → #16782, R2 → #16783. R3 est notée ci-dessous.
- **Trouvé en chemin** : `_enqueue_batch` jette en silence un lot refusé par une file pleine. → #16781.

### Limites connues

- La voie rapide passe toujours en premier, sans quota : les tâches longues ordinaires peuvent être affamées sous forte charge. → #16782.
- Un sous-titre qui déborde de la voie rapide perd sa priorité sans signal. → #16783.
- R3 : `stop_workers` attend encore jusqu'à 1 s par worker au repos, comme avant. Il suffirait d'y lever `work_arrived`. C'est optionnel.
- Le temps d'inférence NLLB n'est pas mesuré ici.

### Cycle suivant : par où reprendre

1. #16781 : perte silencieuse d'un lot refusé (fiabilité, petit lot sur le même fichier).
2. #16782 avec #16783 : quota de la voie rapide et compteur de débordement, groupés parce qu'ils touchent le même site.
3. Toujours : lire `call_caption_translation_seconds` sur le staging. Ce cycle doit en baisser le p50 d'environ 0,5 à 1 s quand le traducteur est au repos. Faire aussi la recette fr↔en de #16613.

## Cycle 12 — 2026-11-08

- **Base** : `origin/dev` @ `9d802fcdc` (le cycle 11, #16780, y est fusionné).
- **Branche** : `claude/determined-volta-mh6bq1`.
- **Objectif** : #16781 (piste 1 du cycle 11). Quand une file pleine refuse un lot de traductions, aucune tâche ne doit disparaître en silence.
- **Constat** : quand la file était pleine, `ConnectionManager._enqueue_batch` jetait le lot sans journal, sans compteur et sans valeur de retour. Ses trois appelants (flush immédiat, boucle des 50 ms, `stop()`) croyaient donc la tâche acceptée. La passerelle n'avait ni traduction ni erreur et attendait son délai. Les messages ordinaires passent par ce chemin. Les sous-titres d'appel n'y passent plus depuis #16780.
- **Livré** (seul le traducteur change : ni la passerelle, ni le protocole ZMQ, ni la forme de `translation_error`) :
  - `_enqueue_batch` rend un bool. Un lot refusé compte une unité de `pool_full_rejections` par tâche. Il est journalisé par ses task_id et sa taille, jamais par son texte.
  - Rappel optionnel `on_tasks_rejected`, appelé hors de `_batch_lock`. Un rappel qui lève est absorbé et seul le type de l'exception est journalisé. Les trois chemins le passent. Une tâche entrée dans l'accumulateur est acceptée : `enqueue_task` rend `True`, et son refus éventuel ne se dit que par le rappel. Il n'y a donc jamais de double erreur.
  - `TranslationPoolManager.set_rejection_handler`. Le `TranslationHandler` le branche lui-même sur `publish_pool_full`, qui publie une `translation_error` par tâche. Sa forme est identique, octet pour octet, à celle du refus direct, et elle est construite en un seul site, `_pool_full_error`.
  - R1 de la QA, corrigée dans le cycle : une tâche signalée « pool full » libère sa réserve en vol (`release_inflight`). Avant, les relances de la passerelle à 30 s et 60 s étaient ignorées comme « déjà en vol » (réserve de 75 s au moins). Pour un texte long, la tâche n'était jamais traduite. Une tâche acceptée garde sa réserve.
- **Tests** : `tests/test_batch_pool_full_rejection.py` (10) et `tests/test_batch_pool_full_rejection_qa.py` (10, ajoutés par la QA : concurrence 6×60, ré-enfilage sans interblocage, any/normal, sous-titres, forme JSON, PUB absent ou en échec).
  - **Rouge sur le code d'avant** : 6 sur 7, puis 2 sur 10 pour R1.
  - **Vert** : 37/37 sur les témoins, la déduplication et la voie rapide, relancé par moi.
  - **Suites voisines** : 448 passés, 7 sautés et 4 erreurs. Les 4 erreurs sont préexistantes (`test_23_translation_api.py::TestBatchTranslateEndpoint`, reproduites sur `origin/dev`).
- **QA** : favorable avec réserves. R1 est corrigée dans le cycle. R2 → #16819, R3 → #16820, R4 et R5 → #16822.

### Limites connues

- Les tâches acceptées au flush final de `stop()` tombent dans des files dont les workers sont déjà arrêtés. → #16819.
- La clé de lot ignore `conversation_id`, donc un lot peut mélanger any et normal. → #16820.
- Le `{e}` brut d'`enqueue_task` / `_handle_translation_request`, et une exception levée après le `pop` de l'accumulateur. → #16822.
- `pool_full_rejections` compte désormais des tâches, pas des lots, ce qui peut faire monter les tableaux de bord sous saturation.

### Cycle suivant : par où reprendre

1. #16782 avec #16783 : quota de la voie rapide et compteur de débordement des sous-titres (même site, `connection_manager.py`).
2. #16819 et #16820 : petits lots du même fichier, à grouper.
3. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 13 — 2026-11-08

- **Base** : `origin/dev` @ `ba11708dc`. Le cycle 12 (#16824) y est fusionné.
- **Branche** : `claude/determined-volta-6kbp55`.
- **Objectif** : #16782 et #16783, piste 1 du cycle 12. Sous une rafale de sous-titres, une traduction ordinaire est prise dans un délai borné, et un sous-titre qui déborde de la voie rapide se compte.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni la forme des résultats) :
  - `FastLaneBurst` donne à chaque worker un état de rafale propre. Après `TRANSLATOR_FAST_LANE_BURST` tâches rapides d'affilée (8 par défaut, une valeur invalide retombe sur 8), si sa file régulière attend, la prise suivante la sert. Le compteur repart à zéro dès qu'une tâche régulière est prise ou que la file régulière est vide.
  - La borne : K workers sur une même file régulière laissent passer au plus K × N prises rapides. Les sous-titres gardent au moins N/(N+1) de la capacité, soit environ 89 %.
  - `take_next_task(..., burst=None)` : sans `burst`, l'ordre reste strict comme avant. Les invariants de #16780 sont intacts.
  - `stats['caption_fast_lane_overflow']` est exposé par `get_stats()`, puis par `health_check`. Il compte aussi un sous-titre qui déborde vers une file régulière pleine et y est refusé. Le journal est en debug et ne porte que le task_id.
- **Tests** : `tests/test_fast_lane_quota.py` (23) et `tests/test_fast_lane_quota_qa.py` (10, QA).
  - **Rouge sur le code d'avant** : 21 sur 23. Les 2 verts sont la rétrocompatibilité et la vie privée.
  - **Vert** : 33/33 sur le lot, plus 55 passés sur les suites voisines du lot, relancés par moi. La QA a mesuré 224 passés et 6 sautés sur les suites ciblées, et 419 passés, 6 sautés et 5 erreurs sur les suites voisines. Les 5 erreurs sont préexistantes sur `origin/dev` : `test_zmq_integration_gateway_translator.py::TestRealTranslatorIntegration`, attribut `TRANSCRIPTION_SERVICE_AVAILABLE`.
  - **Mutations QA** : 5 sur 5 tuées.
- **Mesure** (`BENCHMARKS.md`) : voie rapide saturée, 2 et 4 workers. Sans quota, **0 tâche régulière sur 20** est servie. Avec N=8, **20 sur 20**, la dernière à 437 ms (2 workers) et à 154 ms (4 workers). Le coût pour les sous-titres est de +0 à 1 ms au p50 et de +1 à 3 ms au p95.
- **QA** : favorable avec réserves. R1 (ce que compte le compteur) et R2 (la borne à K workers) sont désormais écrites dans les docstrings. R3, mineure : le témoin d'intégration d'origine dépose ses sous-titres d'avance, et le témoin QA couvre le flux continu.
- **Intégration** : l'orchestrateur a fait lui-même la PR et la fusion. Le lot ne touche qu'un service et n'a aucun conflit, donc pas de 3e sous-agent.

### Limites connues

- Il n'y a pas de métrique Prometheus des stats du pool, donc pas d'alerte possible sur `caption_fast_lane_overflow`. `prometheus_client` ne sert qu'au pipeline audio. → #16933.
- Une tâche régulière prise au titre du quota peut être un lot de 10 traductions. Elle retarde alors un sous-titre de la durée de ce lot. N est réglable par l'environnement.
- `TestRealTranslatorIntegration` est rouge sur `dev`, hors lot. → #16934.

### Cycle suivant : par où reprendre

1. #16819 et #16820 : flush final de `stop()` vers des workers arrêtés, et clé de lot sans `conversation_id`. Ce sont des petits lots sur `connection_manager.py`, à grouper.
2. #16822 : `{e}` brut et exception levée après le `pop` de l'accumulateur.
3. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 14 — 2026-11-08

- **Base** : `origin/dev` @ `4fb1112cc`. Le cycle 13 (#16782, #16783) y est fusionné.
- **Branche** : `claude/determined-volta-77he7d`.
- **Objectif** : #16819 et #16820, piste 1 du cycle 13. À l'arrêt du traducteur, aucune tâche acceptée ne disparaît en silence, et un lot ne mélange plus des tâches « any » et des tâches de conversation.
- **Constat** :
  - `stop_workers` arrêtait les workers avant `connection_manager.stop()`. Le flush final, et tout ce qui restait dans `fast_pool`, `normal_pool` et `any_pool`, tombait dans des files que plus aucun worker ne lisait. La passerelle n'avait ni traduction ni erreur et attendait son délai (~30 s).
  - `_get_batch_key` ignorait `conversation_id`. Un lot mélangeant « any » et conversation allait dans la file de sa première tâche.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni la forme des erreurs) :
  - `ConnectionManager.reject_pending_at_shutdown()` est appelé par `stop_workers` après le flush final. Il vide l'accumulateur (sous `_batch_lock`) et les trois files, déplie chaque lot en ses tâches d'origine, et remet le tout à `_report_rejected`, donc à `publish_pool_full`.
  - La forme JSON est identique à celle du cycle 12, et la réserve en vol est libérée. La passerelle (`ZmqTranslationClient.ts:361`) traite « pool full » comme transitoire et relance avec le même taskId.
  - Nouvelle stat : `shutdown_rejections`.
  - On ne flushe pas avant d'arrêter les workers : un worker inactif aurait pu prendre un lot de 10 et allonger l'arrêt.
  - La clé de lot est préfixée `any_` ou `normal_`. Elle n'est jamais découpée par conversation, pour garder le regroupement.
- **Tests** : `tests/test_shutdown_and_batch_key.py` (8) et `tests/test_shutdown_and_batch_key_qa.py` (9, QA).
  - **Rouge sur le code d'avant** : 7 sur 8 (le vert restant garde le regroupement de deux conversations), puis 9 sur 9 pour la QA.
  - **Vert** : 82/82 sur le lot, la voie rapide, le quota et le refus de lot, relancé par moi.
  - **Suites voisines** (QA) : 327 passés, 4 sautés et 6 erreurs, contre 319 passés et les mêmes 6 erreurs sur `origin/dev`. Les erreurs sont préexistantes : `sacrebleu` et `soundfile` absents du venv, et `TestBatchTranslateEndpoint`.
  - **Mutations QA** : 4 sur 5 tuées. Le mutant survivant, qui inverse l'ordre flush/vidange, est quasi équivalent et va dans #17002.
- **CI** : le run `workflow_dispatch` 42491615899 est rouge sur `Qualité TS`, au budget du chunk web « zod » (18,86 Ko pour 9 Ko). Ce rouge est celui de `dev` : je l'ai reproduit sur `origin/dev` pur. → #17014. Comme les jobs traducteur dépendent de `quality`, ils ont été sautés. J'ai donc relancé moi-même la commande de `test-python` en local, sur toute la suite :
  - **branche** : 2257 passés ;
  - **`dev`** : 2240 passés ;
  - 38 échecs et 95 erreurs, identiques des deux côtés (modules ML absents, sans torch).
- **QA** : favorable avec réserves. R1 et R5 → #17002, R2 → #17003, R3 → #17004, R4 → #17005.

- **Intégration** : PR #17006 ouverte, mais **non fusionnée**. La fusion, refusée par le garde-fou d'autonomie tant que la CI n'est pas verte, attend que #17014 soit corrigé ou que le porteur donne son feu vert.

### Limites connues

- Une tâche reçue par PULL entre `stop_workers` et la fermeture du socket se perd encore. → #17002.
- Le journal d'un refus en masse n'est pas borné. → #17003.
- Plus de 8 signalements ouvrent le disjoncteur de la passerelle pour 30 s. → #17004.
- La livraison PUB à l'arrêt n'est pas mesurée. → #17005.
- Les tâches **en cours**, annulées par le délai d'arrêt de 30 s de `zmq_server_core`, ne sont pas signalées. Le minuteur de renvoi de la passerelle les couvre.

### Cycle suivant : par où reprendre

0. **PR #17006** : dès que `Qualité TS` est vert (#17014), mettre la branche à jour sur `dev`, relancer `workflow_dispatch`, puis fusionner.
1. #17002 : refuser l'enfilement une fois l'arrêt lancé (petit lot, même site), avec #17003 si le temps le permet.
2. #16822 : `{e}` brut et exception levée après le `pop` de l'accumulateur.
3. #17014 : tant que `Qualité TS` est rouge sur `dev`, aucune PR traducteur n'a sa preuve CI. Vérifier son état d'abord.
4. #17004 côté passerelle : un refus transitoire n'alimente plus le disjoncteur.
5. Toujours : lire `call_caption_translation_seconds` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 15 — 2026-11-08

- **Base** : `origin/dev` @ `341b14db2`. La PR #17006 du cycle 14 y est fusionnée, et #17014 est fermé.
- **Branche** : `claude/determined-volta-cl1cqc`.
- **Objectif** : #17002 et #17003, pistes 1 du cycle 14. Une traduction reçue pendant l'arrêt est refusée et signalée, et un refus en masse est journalisé en lignes bornées.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni le JSON publié) :
  - **Drapeau `ConnectionManager._shutting_down`** : il est levé en première instruction de `stop()`. Ensuite, toute tâche passée à `enqueue_task` est refusée sur toutes les voies (lot, voie rapide, sous-titre, directe, any) par `_refuse_at_shutdown`. Ce refus incrémente `shutdown_rejections` et passe par `_report_rejected` puis `publish_pool_full`, qui libère la réserve en vol. Il rend `True`, pour ne pas signaler deux fois.
  - **Course** : aucun `await` entre le test du drapeau et le dépôt en file. Le drapeau est aussi relu sous `_batch_lock`, une défense en profondeur dont la mutation qui la retire est équivalente.
  - **PULL n'est pas fermé avant `stop_workers`** : la fermeture pendant `recv_multipart` provoquerait un double `stop()`. Le drapeau suffit.
  - **`summarize_task_ids`** : le total plus au plus 20 task_id par ligne. `publish_pool_full` écrit une ligne de résumé (deux si des envois ratent), au lieu d'une ligne par tâche. Le JSON du PUB est identique octet pour octet, vérifié par la QA.
- **Tests** : `tests/test_shutdown_ingress_and_bounded_logs.py` (13 tests) et `..._qa.py` (QA : 15 tests et 1 `xfail(strict)`).
  - **Rouge sur le code d'avant** : 12 sur 12, puis 13 tests QA rouges sur 15 sur `dev`.
  - **Vert** : relancé par moi, `45 passed, 1 xfailed` sur les 4 fichiers d'arrêt.
  - **Suites voisines** (QA, `-k "zmq_pool or translation_processor or call_caption or batch or shutdown or pool or zmq or handler"`, sans `TestBatchTranslateEndpoint`) : 552 passés, 7 sautés et 7 erreurs sur la branche, contre 539 passés et les mêmes 7 erreurs sur `dev` (sacrebleu et soundfile absents, `TestRealTranslatorIntegration`).
  - **Mutations** : 12 sur 15 tuées, dont celle qui inverse « flush final puis vidange » (R5 de #17002). Les 3 survivantes sont équivalentes.
- **CI** : deux runs `workflow_dispatch` (42507151398, puis la relance 42508176873) ont été **annulés** sans qu'aucun job échoue. Sur la même période, tous les runs dispatch de `ci.yml` du dépôt ont été annulés, toutes branches confondues : l'annulation est externe à la PR.
- **Intégration** : PR #17065 ouverte, mais **non fusionnée**. Il faut une CI verte, ou le feu vert du porteur.
- **QA** : favorable avec réserves. R1 → #17063, R2 → #17064. R3 (deux gardes sans effet observable aujourd'hui), R4 (le témoin « handler » du lot recopie la logique du handler, et la QA ajoute le vrai chemin) et R5 (la longueur des identifiants n'est pas bornée, ce qui est sans effet avec des UUID) sont consignées ici sans issue.

### Limites connues

- Un lot refusé pendant que `stop()` annule la boucle de flush est perdu. Ce défaut est antérieur au lot. → #17063 (xfail strict).
- Les arrivées pendant l'arrêt donnent encore une ligne WARNING par tâche. → #17064.
- Les tâches **en cours**, annulées par le délai de 30 s de `zmq_server_core`, ne sont toujours pas signalées.

### Cycle suivant : par où reprendre

0. **PR #17065** : relancer `workflow_dispatch` de `ci.yml` sur la branche, mise à jour sur `dev`, puis fusionner au vert.
1. #17063 et #17064 : petits lots sur le même site (`connection_manager.py`), à grouper.
2. #16822 : `{e}` brut et exception levée après le `pop` de l'accumulateur.
3. #17004 côté passerelle : un refus transitoire n'alimente plus le disjoncteur.
4. #17005 : mesurer la livraison PUB à l'arrêt.
5. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 16 — 2026-11-08

- **Base** : `origin/dev` @ `f625d0c5b`. La PR #17065 du cycle 15 y est fusionnée.
- **Branche** : `claude/determined-volta-1jsemr`.
- **Objectif** : #17063 et #17064, piste 1 du cycle 15. Un lot refusé pendant que l'arrêt annule la boucle de flush est quand même signalé, et les refus d'arrivée tardive ne remplissent plus le journal.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni le JSON publié) :
  - **#17063** : `_report_through_cancellation` signale les lots refusés de `_flush_batches` sous `asyncio.shield`. Une annulation reçue pendant le report n'est relancée qu'une fois le report fini, donc `stop()` l'attend. Aucune tâche n'est signalée ni comptée deux fois.
  - **#17064** : une tâche refusée à l'entrée pendant l'arrêt passe par le rappel `on_refused_at_shutdown`. Côté traducteur, `TranslationHandler.publish_refused_at_shutdown` publie le même JSON que `publish_pool_full`, avec le même `release_inflight`, mais sa ligne de refus est en DEBUG. Le gestionnaire écrit une seule WARNING au premier refus tardif.
  - `set_rejection_handler(handler, at_shutdown=None)` : un appel à un seul rappel reçoit tout, comme avant. Hors arrêt, un refus de file pleine garde sa WARNING.
- **Tests** : `tests/test_shutdown_flush_cancel_and_quiet_logs.py` (7 tests) et `..._qa.py` (QA : 3 tests et 1 `xfail(strict)`). L'`xfail` de #17063 dans `test_shutdown_ingress_and_bounded_logs_qa.py` est retiré.
  - **Rouge sur le code d'avant** : 4 sur 7, dont `assert 5 == 500` (WARNING pour N=5 contre N=500) et `['blocker'] == ['acc-0-0', …]`.
  - **Vert** : relancé par moi, `109 passed, 1 xfailed` sur `test_shutdown_*`, `test_fast_lane_quota*` et `test_batch_pool_full_rejection*`.
  - **Suites voisines** (QA, `-k "zmq_pool or translation_processor or call_caption or batch or shutdown or pool or zmq or handler"`) : 519 passés sur la branche contre 511 sur `dev`. Les 5 échecs et les 31 erreurs de collecte (torch absent) sont identiques des deux côtés.
  - **Mutations QA** : 10 sur 10 tuées, après l'ajout des tests QA. Deux survivaient aux seuls tests du lot (relance de l'annulation, remise à zéro de `at_shutdown`), et les tests QA les ont bouchés.
- **QA** : favorable avec réserves. R1 → #17132. R4 → #17133. R5 (libellé de la WARNING) est corrigé dans ce lot. R2 : `stop()` absorbe sa propre annulation, un comportement antérieur rattaché à #17132. R3 : un double tiers à l'ancienne signature lèverait `TypeError`, mais aucun n'existe dans le dépôt.

### Limites connues

- Une seconde annulation, celle de `stop()` lui-même, perd encore le lot en cours de report. → #17132 (xfail strict).
- Si le PUB est cassé pendant l'arrêt, il y a une ligne ERROR par envoi raté. → #17133.
- `stop()` attend le report sans limite de temps : un PUB qui ne rend pas la main bloque l'arrêt.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : la mettre à jour sur `dev`, lancer `workflow_dispatch` de `ci.yml`, puis fusionner au vert.
1. #16822 : `{e}` brut, et exception levée après le `pop` de l'accumulateur.
2. #17004 côté passerelle : un refus transitoire n'alimente plus le disjoncteur.
3. #17132 et #17133 : petits lots du même site.
4. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 17 — 2026-11-08

- **Base** : `origin/dev` @ `ee28259f9`. La PR du cycle 16 (`claude/determined-volta-1jsemr`) y est fusionnée.
- **Branche** : `claude/determined-volta-2xnkrh`.
- **Objectif** : #16822, piste 1 du cycle 16. L'entrée en file ne journalise plus l'exception brute, et aucune tâche ne se perd si l'entrée d'un lot lève.
- **Constat** :
  - Si `_enqueue_batch` levait dans `_accumulate` après le `pop`, l'exception remontait à `enqueue_task`, qui rendait `False`. Seule la tâche déclenchante était signalée, et les N-1 autres disparaissaient.
  - Si `_enqueue_batch` levait au milieu de `_flush_batches`, on sortait du verrou sans `clear()`. Les lots déjà enfilés étaient alors **ré-enfilés** au flush suivant (traduction en double), et les refus déjà rassemblés se perdaient.
  - Quatre sites journalisaient `{e}` en brut : `enqueue_task`, `_batch_flush_loop`, et les deux `except` de `_handle_translation_request`.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni le JSON publié) :
  - `ConnectionManager._enqueue_batch_or_refused` : il enfile un lot déjà retiré de l'accumulateur, ou rend ses tâches à signaler, que la file soit pleine ou que l'entrée lève. Il sert à `_accumulate` et à `_flush_batches`, donc au flush périodique comme au flush final de `stop()`. Chaque tâche est signalée une fois, et l'accumulateur est toujours vidé.
  - Nouvelle stat : `enqueue_error_rejections`, comptée par tâche.
  - Les quatre sites ne journalisent plus que `[TRANSLATOR] … {type(e).__name__}`.
- **Tests** : `tests/test_enqueue_errors_and_raw_logs.py` (6 tests) et `..._qa.py` (QA : 5 tests, dont le vrai chemin passerelle `TranslationHandler` + `TranslationPoolManager`, le flush final de `stop()` et l'annulation).
  - **Rouge sur `origin/dev`** : 6 sur 6, puis 5 sur 5 pour la QA. Exemples : `Error enqueueing task t3: SECRET-TEXT-16822 boom` et `assert [True, True, False] == [True, True, True]`.
  - **Vert** : relancé par moi, `11 passed` sur les deux fichiers, et `82 passed, 1 xfailed` sur `test_enqueue_*`, `test_shutdown_*` et `test_batch_pool_full_rejection*`.
  - **Suites voisines** (QA, `-k "zmq_pool or translation_processor or batch or pool or zmq or handler"`) : 454 passés et 5 échecs sur la branche, contre 446 passés et 13 échecs sur `dev` (les 8 nouveaux témoins). Les 5 échecs préexistants et les 31 erreurs de collecte sont identiques des deux côtés (dépendances ML absentes).
  - **Mutations QA** : 8 sur 8 tuées.
- **QA** : favorable avec réserves. R1 → #17173. R2 et R4 → #17174. R3 (un code ajouté après le `pool.put` de `_enqueue_batch` et qui lèverait ferait enfiler ET signaler le lot) n'est pas atteignable aujourd'hui, et je le consigne ici.

### Limites connues

- Une tâche refusée sur exception part à la passerelle sous le libellé « translation pool full ». La différence ne se lit que dans les stats du traducteur. → #17174.
- Le gestionnaire garde des `{e}` bruts hors du chemin d'entrée des traductions. → #17173.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : la mettre à jour sur `dev`, lancer `workflow_dispatch` de `ci.yml`, puis fusionner au vert.
1. #17004 côté passerelle : un refus transitoire n'alimente plus le disjoncteur.
2. #17173 et #17174 : petits lots sur `zmq_translation_handler.py`, à grouper.
3. #17132 et #17133.
4. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 18 — 2026-11-09

- **Base** : `origin/dev` @ `ee28259f9`. La PR #17175 du cycle 17 (#16822) n'est **pas fusionnée**. La CI `workflow_dispatch` est verte sur sa tête (`7119ae8d6`, run 42536705135), sa base est la tête de `dev`, et j'ai relancé ses témoins (`67 passed, 1 xfailed` sur `test_enqueue_*` et `test_shutdown_*`). La fusion échoue : `405 Cannot change this locked branch`, car `dev` est verrouillée et rien n'y fusionne depuis 00:22 (heure de Paris). Le porteur est prévenu. Cette branche **inclut** la branche du cycle 17 (fusionnée dedans), pour que les deux journaux ne se contredisent pas.
- **Branche** : `claude/determined-volta-ickams`.
- **Objectif** : #17004, piste 1 du cycle 17. Un arrêt chargé du traducteur n'ouvre plus le disjoncteur de traduction de la passerelle.
- **Constat** : `ZmqTranslationClient` appelait `_cbRecordError()` pour **chaque** `translation_error`, avant de tester « translation pool full ». Les trois chemins de refus du traducteur publient tous ce libellé, via `_pool_full_error` :
  - file pleine ;
  - arrivée pendant l'arrêt ;
  - tâches restantes signalées à l'arrêt.
  Huit refus de suite suffisaient donc à ouvrir le disjoncteur, qui rejetait alors **toutes** les traductions pendant 30 s.
- **Livré** (seule la passerelle change, d'une ligne : ni le protocole ZMQ, ni le traducteur, ni le JSON) : un refus « translation pool full » ne compte plus au disjoncteur et ne remet pas la série à zéro, puisque ce n'est pas un succès. `errors_received`, `pool_full_rejections`, le maintien de la requête armée et l'émission de `translationError` sont inchangés.
- **Tests** :
  - Fichiers : `ZmqTranslationClient.circuitBreakerTransient.test.ts` (4 tests) et `..._qa.test.ts` (QA : 5 tests). Les tests QA font passer le JSON réel de `_pool_full_error` par le vrai `ZmqMessageHandler`.
  - **Rouge avant le correctif** : `✕ laisse partir une traduction après vingt refus « pool full » consécutifs`, avec `Rejected to value: [Error: ZMQ circuit breaker OPEN …]`.
  - **Vert** : relancé par moi, 9 sur 9. Les suites `ZmqTranslationClient*` et `zmq-translation/__tests__` donnent 18 suites et 413 tests (QA). `tsc --noEmit` passe.
  - **Mutations QA** : 7 tuées sur 8. Celle qui survit, `includes('pool full')`, est équivalente.
- **QA** : favorable avec réserves.
  - R1 : le libellé est un contrat non déclaré, écrit en dur à quatre endroits. → #17189.
  - R2 : en saturation durable, le disjoncteur ne déleste plus la charge. C'est voulu : le renvoi est borné à `maxRetries+1` = 5 envois espacés de 30 s, puis un seul échec est annoncé, ce que vérifie le témoin QA 5. Je le consigne ici sans issue.
  - R3 : le témoin de l'auteur contournait le décodeur. Les tests QA comblent ce manque.

### Limites connues

- Le libellé « translation pool full » est un contrat implicite. → #17189, à coordonner avec la partie R2 de #17174.
- Un traducteur saturé en permanence n'est plus délesté par le disjoncteur. Seul le renvoi borné le limite.

### Cycle suivant : par où reprendre

0. **Dès que `dev` est déverrouillée** :
   - fusionner #17175, déjà verte, en relançant `workflow_dispatch` si `dev` a bougé ;
   - puis fusionner la PR de ce cycle, qui contient #17175.
1. #17173 et #17174 : petits lots sur `zmq_translation_handler.py`, à grouper. #17189 pourra les suivre.
2. #17132 et #17133.
3. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 19 — 2026-11-09

- **Base** : `origin/dev` @ `a1914f562`. Les PR #17175 (cycle 17) et #17190 (cycle 18) y sont fusionnées.
- **Branche** : `claude/determined-volta-ko85so`.
- **Objectif** : #17173 et #17174 (R4), piste 1 du cycle 18. Le gestionnaire de traduction ne journalise plus d'exception brute. Une requête qui lève avant d'entrer en file est signalée, et sa réserve est libérée.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni le JSON publié) :
  - **#17173** : sept sites de `zmq_translation_handler.py` n'écrivent plus que `type(e).__name__` (init voix ×2, JSON multipart, sauvegarde base, post, Voice API, plus le nouveau site de signalement). Le `traceback.print_exc()` du site Voice API, qui écrivait sur stderr, est retiré.
  - **#17174 R4** : `_handle_translation_request` suit la réserve prise (`claimed_task_id`), la tâche construite et le moment où la file prend la charge (`outcome_owned`). Si une exception arrive avant ce moment, `_report_unprocessed` libère la réserve et publie **une** `translation_error` au JSON inchangé (« translation pool full », transitoire côté passerelle). Il n'y a jamais de double publication, même si le signalement lève. Le gain réel tient à la réserve libérée : la relance de la passerelle (à 30 s) est réacceptée, alors qu'avant elle était ignorée jusqu'au TTL de déduplication (≥ 75 s). La passerelle, elle, attend toujours ses 30 s.
  - **R2** (libellé distinct pour saturation et panne) : non fait. Il est rattaché à #17189.
- **Tests** : `tests/test_handler_raw_logs_and_raising_task.py` (17 tests) et `..._qa.py` (QA, 4 gardes : la vraie file, `CancelledError`, un re-push dédupliqué, une branche sans tâche).
  - **Rouge sur `origin/dev`** : 14 sur 17, par exemple `exception brute journalisée : ['❌ [TRANSLATOR] Erreur traitement Voice API: SECRET-TEXT-17173 voice']` ou `assert [] == [{'type': 'tr...l full', ...}]`.
  - **Vert** : relancé par moi, `115 passed, 1 xfailed` sur les fichiers du lot, `test_enqueue_*`, `test_shutdown_*`, `test_batch_pool_full_rejection*` et `test_translation_task_dedup*`.
  - **Suites qui importent le handler** (QA, 21 fichiers) : 319 passés et 3 échecs sur la branche, contre 302 passés et 3 échecs sur `dev`. Les 3 échecs sont les mêmes des deux côtés : `test_20::test_audio_process_missing_fields` et deux cas de `test_audio_at_rest_and_forget`, liés à l'environnement.
  - **Mutations QA** : 9 tuées, 2 survivantes équivalentes. La ligne morte que montrait M2 est retirée.
  - La garde textuelle voit maintenant aussi `{e!r}`, `{str(e)}` et `{repr(e)}` (réserve R4 de la QA).
- **Environnement** : `python -m pytest` est absent du conteneur. On utilise un venv jetable (`uv pip install --no-config --index-url https://pypi.org/simple`, parce que l'index pytorch est refusé par le proxy) et on lance avec `-p no:cacheprovider --no-cov`.
- **QA** : favorable avec réserves. R1 (le gain annoncé au commit était surévalué) est corrigé ici et dans la docstring. R2 → #17189. R3 (ligne morte) et R4 (garde faible) sont corrigées dans ce lot. R5 : les échecs préexistants, hors périmètre.

### Découvert en chemin

- #17204 : `MessageLimits` n'est pas importé. Un message trop long lève `NameError` au lieu de publier `translation_skipped`.
- #17205 : un premier frame multipart qui n'est pas de l'UTF-8 lève `UnicodeDecodeError`, et cette exception remonte. Le `{error}` de `_handle_cache_forget` reste à trancher.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : lancer `workflow_dispatch` de `ci.yml`, puis fusionner au vert.
1. #17204 : petit, net et visible côté passerelle.
2. #17205, puis #17189 (contrat déclaré du libellé et R2 de #17174).
3. #17132 et #17133.
4. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 20 — 2026-11-13

- **Base** : `origin/dev` @ `df2559c7`. La PR du cycle 19 (#17173/#17174) y est fusionnée.
- **Branche** : `claude/determined-volta-cv5nm1`.
- **Objectif** : #17204, piste 1 du cycle 19. Un texte trop long pour être traduit est annoncé à la passerelle, qui le solde sans le renvoyer.
- **Constat** : le défaut avait deux moitiés.
  - Côté traducteur : `MessageLimits` n'était pas importé. Le `NameError` était avalé, et aucun `translation_skipped` ne partait.
  - Côté passerelle : `translation_skipped` était inconnu (le `default` de `routeEvent`). Même publié, il laissait la requête armée, et le délai la renvoyait jusqu'à `ZMQ_MAX_RETRIES` avant un `translationError`.
- **Livré**, sans changer aucun champ existant :
  - **Traducteur** : l'import est corrigé. Le JSON `translation_skipped` reçoit en plus un champ `taskId`, quand la requête en porte un. Le log reste un warning, sans le texte.
  - **Passerelle** : `ZmqMessageHandler` route `translation_skipped` vers `translationSkipped`, en ne gardant un `taskId` que s'il est une chaîne non vide. `ZmqTranslationClient` solde alors la requête (`retryCount` et pending). Il ne touche ni au disjoncteur ni aux `stats`, et n'émet pas `translationError`, si bien que le lecteur garde l'original. Il ré-émet `translationSkipped`.
  - **Rétrocompatibilité** : l'ancienne passerelle ignore l'événement, comme avant. Un skipped sans `taskId` venu d'un ancien traducteur ne solde rien.
- **Tests** :
  - Fichiers : `services/translator/tests/test_translation_skipped_too_long.py` (3 tests), `ZmqTranslationClient.translationSkipped.test.ts` (4 tests) et `..._qa.test.ts` (QA, 9 tests).
  - **Rouge avant le correctif** :
    - traducteur : `[TRANSLATOR] Erreur lors du traitement de la requête: NameError`, puis `2 failed, 1 passed` ;
    - passerelle : `3 failed, 1 passed`.
  - **Vert** : relancé par moi, `13 passed` sur les deux suites passerelle et `3 passed` côté traducteur. La QA mesure 19 suites et 417 tests passerelle `zmq-translation`, `tsc` qui passe, et 24 tests traducteur sur les fichiers du lot et ceux du cycle 19.
  - **Mutations QA** : 8 sur 8 font rougir les témoins.
- **QA** : favorable avec réserves.
  - R2 : la traduction directe d'un texte trop long attend encore ses 10 s. → #18041.
  - R1, R3 et R4 : le solde n'est pas restreint aux traductions texte, aucun compteur ne compte les refus, et des champs sont relayés sans contrôle de type. → #18042.

### Limites connues

- Aucun client ne sait encore dire « texte trop long pour être traduit ». Le lecteur voit l'original, sans indication.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : lancer `workflow_dispatch` de `ci.yml`, puis fusionner au vert.
1. #18041 (petit, visible) et #18042.
2. #17205, puis #17189 (contrat déclaré du libellé « pool full »).
3. #17132 et #17133.
4. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 21 — 2026-11-13

- **Base** : `origin/dev` @ `16999369`. La PR du cycle 20 (#18043, #17204) y est fusionnée.
- **Branche** : `claude/determined-volta-xyx877`.
- **Objectif** : #18041, piste 1 du cycle 20. Une traduction directe (`POST /translate-blocking` sans `message_id`) d'un texte trop long rend l'original tout de suite au lieu d'attendre 10 s puis de servir le faux `"[EN] <texte>"`.
- **Livré** (seule la passerelle change : ni le protocole ZMQ, ni le traducteur, ni la forme de la réponse) :
  - `directTextTranslation.ts` : `awaitResponse` écoute `translationSkipped`. Sur le `taskId` de sa requête, `cleanup()` retire les QUATRE écouteurs et le délai, puis rejette `TooLongRefusal`. `servesOriginal` (ex-`isUnsupportedPair`) rend alors `untranslatedResult` (`modelType: 'none'`, règle 1 du Prisme), sans `incrementErrors`.
  - **Rétrocompatibilité** : un skipped sans `taskId` (ancien traducteur) est ignoré, et la requête retombe sur le comportement d'avant. La route sert la même forme que pour une paire non servie (#3659).
- **Tests** : `MessageTranslationService.direct-too-long.test.ts` (8 tests, dont un bout-en-bout qui fait passer la trame JSON réelle du traducteur par le vrai `ZmqMessageHandler` et le vrai `ZmqTranslationClient`).
  - **Rouge avant le correctif** : `3 failed, 5 passed` (`still waiting after 1s`, `Exceeded timeout of 10000 ms`). Les 5 verts gardent le nettoyage.
  - **Vert** : relancé par moi, `11 passed` sur `MessageTranslationService.direct*`. La QA mesure 41 suites et 818 tests (`MessageTranslationService*`, `routes/translation-*`, `zmq-translation`), `tsc --noEmit` à 0.
  - **Mutations QA** : 7 sur 7 font rougir les témoins.
- **QA** : favorable. Remarques non bloquantes : le bout-en-bout touche des internes privés par cast (comme le test de référence de `ZmqTranslationClient`) ; un refus qui arriverait avant la pose des écouteurs reste théorique, comme pour les trois autres événements.

### Limites connues

- La route ne dit pas au client POURQUOI rien n'a été traduit (texte trop long). Le dire changerait le contrat ; ce n'est pas demandé tant qu'aucun client ne sait l'afficher (voir la limite du cycle 20).

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : lancer `workflow_dispatch` de `ci.yml`, puis fusionner au vert.
1. #18042 (solde restreint aux traductions texte, compteur des refus, contrôle de type des champs relayés).
2. #17205, puis #17189 (contrat déclaré du libellé « pool full »).
3. #17132 et #17133.
4. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 22 — 2026-11-13

- **Base** : `origin/dev` @ `6e2d9e55`. Le lot du cycle 21 (#18041) y est fusionné.
- **Branche** : `claude/determined-volta-fe3zrg`.
- **Objectif** : #18042, piste 1 du cycle 21. Un `translation_skipped` ne solde que la traduction texte qu'il vise, il se compte, et ses champs sont filtrés par type.
- **Livré** (seule la passerelle change : ni le protocole ZMQ, ni le traducteur) :
  - **`ZmqRequestSender`** : chaque entrée en attente porte un `kind` (`translation`, `audio_process`, `transcription`, `voice_api` ou `voice_profile`), posé aux cinq sites d'insertion. Le `kind` survit au réarmement. Nouvel accesseur : `hasPendingTranslationRequest`.
  - **`ZmqTranslationClient`** : l'écouteur `translationSkipped` ne solde que si l'entrée est une traduction texte, et il ré-émet toujours l'événement. La traduction directe (#18041) reste soldée. Nouveau compteur `translation_skipped` dans `ZMQClientStats`.
  - **`ZmqMessageHandler`** : un `messageId` ou un `conversationId` qui n'est pas une chaîne devient `''`, et une `reason` qui n'en est pas une devient `'unknown'`. Le log utilise les valeurs filtrées.
- **Tests** : `ZmqTranslationClient.translationSkipped-scope.test.ts` (8) et `..._qa.test.ts` (QA, 6). Tous passent par une vraie trame JSON.
  - **Rouge avant le correctif** : `5 failed, 3 passed`. Les 3 verts gardaient le comportement existant.
  - **Vert** : relancé par moi, `29 passed` sur `translationSkipped*` et `direct-too-long`, puis `14 passed` sur les deux fichiers du lot.
  - **Gate QA** : 41 suites et 883 tests (`zmq-translation`, `ZmqRequestSender`, `MessageTranslationService`, `ZmqMessageHandler`, `admin-monitoring`). `tsc --noEmit` passe.
  - **Mutations QA** : 12 sur 12 font rougir les témoins. M3c (site audio posé en `translation`) survivait à la suite d'origine ; c'est le témoin QA qui la tue.
- **Preuve CI** : le gel `CI_DEV_SEUL` (#18048) ne fait tourner que les jobs de `dev`. Le lot est donc prouvé en local, puis par la CI de `dev` après fusion.
- **QA** : favorable avec réserves.
  - R1 (le compteur n'est lu par aucun monitoring) et R3 (la `reason` n'a pas de borne de longueur) → #18064.
  - R4 : `''` sur un identifiant invalide n'a aucun consommateur aujourd'hui.
  - La même largeur subsiste sur `translationError` → #18063.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18063 (`translationError` borné aux requêtes texte, champs filtrés), puis #18064 (compteurs ZMQ visibles dans le monitoring admin).
2. #17205, puis #17189 (contrat déclaré du libellé « pool full »).
3. #17132 et #17133.
4. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 23 — 2026-11-13

- **Base** : `origin/dev` @ `04a61d59`. Le lot du cycle 22 (#18042) y est fusionné.
- **Branche** : `claude/determined-volta-xsbr3g`.
- **Objectif** : #18063. Un `translationError` ne solde que la traduction texte qu'il vise, et ses champs relayés sont filtrés par type.
- **Livré** (seule la passerelle change : ni le protocole ZMQ, ni le traducteur, ni la forme émise pour une trame valide) :
  - **`ZmqTranslationClient`** : l'écouteur `translationError` commence par une garde (`_isPendingNonTranslationRequest`). Une erreur qui porte le taskId d'une requête audio, transcription ou voix en attente n'est ni soldée, ni comptée (`errors_received`, `pool_full_rejections`, disjoncteur), ni relayée : un `warn` seulement. Le traducteur ne publie `translation_error` que pour du texte, donc l'erreur est mal adressée. La relayer aurait fait diffuser `translation:failed` par `MessageTranslationService`. La garde passe avant les branches `UNSUPPORTED_LANGUAGE` et « pool full » : `settleTranslationLanguage` supprimait toute entrée sans `pendingLanguages`.
  - **`ZmqMessageHandler.handleTranslationError`** filtre par type, comme `handleTranslationSkipped` : `messageId` et `conversationId` → `''`, `error` → `'unknown error'`, `taskId`, `errorCode` et `targetLanguage` gardés seulement s'ils sont des chaînes non vides, `metadata` gardé seulement si c'est un objet simple, sinon `{}`. Nouveau type `TranslationErrorPayload`.
  - **Rétrocompatibilité** : une erreur sans taskId (ancien traducteur) ou sous un taskId inconnu est toujours relayée.
- **Tests** : `ZmqTranslationClient.translationError-scope.test.ts` (18, sur de vraies trames JSON).
  - **Rouge avant le correctif** : `11 failed, 7 passed`. La QA l'a reproduit en remettant le code de `origin/dev` en place.
  - **Vert** : relancé par moi, `45 passed` sur `translationError-scope` et `translationSkipped*`. La QA mesure 36 suites et 730 tests (`zmq-translation`, `ZmqRequestSender`, `ZmqMessageHandler`, `MessageTranslationService`, `admin-monitoring`, `directTextTranslation`). `tsc --noEmit` sort à 0.
  - **Mutations QA** : 15 sur 16 font rougir les témoins. La survivante (M15, garde `if (taskId)` autour de `settle`) est équivalente.
- **QA** : favorable avec réserves. R1 (`_handleTranslationError` typé `taskId: string`) et R2 (`translation:failed` diffusé vers la room fantôme `conversation:`) → #18097.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18064 (compteurs ZMQ visibles dans le monitoring admin, borne de longueur sur `reason`), puis #18097.
2. #17205, puis #17189 (contrat déclaré du libellé « pool full »).
3. #17132 et #17133.
4. Toujours : lire `call_caption_translation_seconds` sur le staging et faire la recette fr↔en de #16613.

## Cycle 24 — 2026-11-14

- **Base** : `origin/dev` @ `fc9ac0a2`. Le lot du cycle 23 (#18063) y est fusionné.
- **Branche** : `claude/determined-volta-vs83hp`.
- **Objectif** : #18064. Les compteurs du client ZMQ (`translation_skipped`, `pool_full_rejections`, `errors_received`) se lisent dans le monitoring admin, et la `reason` loguée d'un refus est bornée.
- **Livré** (seule la passerelle change : ni le protocole ZMQ, ni le traducteur ; aucun champ existant renommé ni retiré) :
  - **`routes/admin/monitoring.ts`** : nouvelle clé `translatorClient`, qui peut valoir `null`. Elle est lue par `translationService.getZmqClient().getStats()` et porte `requestsSent`, `resultsReceived`, `errorsReceived`, `poolFullRejections` et `translationSkipped`. Elle est déclarée au schéma de réponse. Elle vaut `null`, avec un statut 200, si le service n'a pas de client, si le client est `null`, s'il n'a pas de `getStats` ou si `getStats` lève. Un compteur absent ou non fini sort à 0. `MessageTranslationService.ts` (3023 lignes, hors budget) n'est pas touché.
  - **`ZmqMessageHandler`** : la `reason` d'un `translation_skipped` est bornée à 64 caractères, dans le journal comme dans l'événement relayé. Aucun consommateur ne lit son contenu (`directTextTranslation` ne lit que `taskId`).
  - **Correction QA** : `avg_response_time` n'est jamais mis à jour dans `ZmqTranslationClient`, il sortait donc toujours à 0. Le champ est retiré de la réponse et un témoin vérifie qu'il est filtré. `errorsReceived` contient déjà les refus de pool plein, et le doc-comment le dit.
- **Tests** : 9 dans `admin-monitoring.test.ts`, qui passent par le vrai sérialiseur via `app.inject`, dont un avec un vrai `ZmqTranslationClient` qui reçoit une trame du fil. 4 dans `ZmqMessageHandler.skippedReasonBound.test.ts`. Plus 1 témoin QA.
  - **Rouge avant le correctif** : `10 failed, 23 passed`. La QA l'a reproduit en remettant le code de `origin/dev` : `10 failed, 27 passed`.
  - **Vert** : relancé par moi, `60 passed` sur 6 suites (`admin-monitoring.test`, `skippedReasonBound`, `translationSkipped*`). `tsc --noEmit` sort à 0. La QA mesure 84 suites et 1187 tests (`admin-monitoring`, `zmq-translation`, `ZmqTranslationClient`, `ZmqMessageHandler`, `MessageTranslationService`, `security/`), plus `route-manifest` (43 tests).
  - **Mutations QA** : 7 sur 7 font rougir les témoins.
- **QA** : favorable avec réserves. Affichage web de `translatorClient`, confusion possible entre les deux `poolFullRejections`, temps de réponse ZMQ jamais mesuré → #18154.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18097 (`_handleTranslationError` typé, et `translation:failed` qui ne part plus vers la room fantôme `conversation:`).
2. #17205, puis #17189 (contrat déclaré du libellé « pool full »).
3. #17132, #17133 et #18154.
4. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 25 — 2026-11-14

- **Base** : `origin/dev` @ `ac59c0e6`. Le lot du cycle 24 (#18064) y est fusionné.
- **Branche** : `claude/determined-volta-ah45gp`.
- **Objectif** : #18097. `_handleTranslationError` reçoit un `TranslationErrorPayload`, et aucun `translation:failed` ne part sans `conversationId`.
- **Livré** (seule la passerelle change ; aucune charge socket modifiée pour un `conversationId` valide) :
  - **`MessageTranslationService._handleTranslationError`** est typé `TranslationErrorPayload`.
  - Un échec dont le `conversationId` est vide est toujours compté (`errors`, `pool_full_rejections`). Il n'émet plus `translationFailed` : un `warn` le dit. C'est le seul émetteur de `translationFailed`, et son seul abonné est `MeeshySocketIOManager._handleTranslationFailed`. La room fantôme `conversation:` ne reçoit donc plus rien.
  - Budget : le fichier fait 3023 lignes, hors budget. Le diff y est de +7/−7, sans aucun ajout net.
- **Tests** : `MessageTranslationService.translationFailedNoConversation.test.ts` (4). L'événement `translationError` est émis sur le faux client ZMQ.
  - **Rouge avant correctif** : `2 failed, 2 passed`. La QA l'a reproduit en remettant le code de `origin/dev` en place.
  - **Vert** : relancé par moi, `4 passed`, avec `toStrictEqual` sur le cas sans `taskId` (réserve QA 3). La QA mesure 44 suites et 877 tests (`translation-failure-broadcast`, `MessageTranslationService`, `zmq-translation`, `ZmqTranslationClient`, `ZmqMessageHandler`, `directTextTranslation`, `admin-monitoring`). `tsc --noEmit` sort à 0.
  - **Mutations QA** : 4 sur 4 font rougir les témoins.
- **QA** : favorable avec réserves.
  - Un `conversationId` non vide mais invalide est encore diffusé, et le chien de garde émet sans `metadata` → #18232.
  - Témoin du `taskId` absent trop laxiste (`toEqual`) : corrigé dans le lot.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18232 (identifiant de conversation validé avant diffusion, `metadata` du chien de garde).
2. #17205, puis #17189 (contrat déclaré du libellé « pool full »).
3. #17132, #17133 et #18154.
4. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 26 — 2026-11-14

- **Base** : `origin/dev` @ `4408c1e7`. Le lot du cycle 25 (#18097) y est fusionné.
- **Branche** : `claude/determined-volta-wqyhpl`.
- **Objectif** : #18232. Un échec de traduction n'est diffusé qu'à une conversation dont l'identifiant est un ObjectId, et le chien de garde émet un `TranslationErrorPayload` complet.
- **Livré** (seule la passerelle change : ni le protocole ZMQ, ni le traducteur, ni la charge `translation:failed` quand l'identifiant est valide) :
  - **`MessageTranslationService._handleTranslationError`** : la garde passe de `!data.conversationId` à `!isValidObjectId(data.conversationId)`. Un identifiant invalide (`'  '`, `conv-1`, 23 hex, un `z`) est toujours compté, n'est pas diffusé, et un `warn` le dit. Le fichier fait 3023 lignes avant comme après : l'import en double de `TranslationErrorPayload` a été fusionné pour garder zéro ajout net.
  - **`ZmqTranslationClient._registerRequestTimeout`** devient générique sur le nom d'événement (`TimeoutErrorEvent<E>`). Pour `'translationError'`, `tsc` exige un `TranslationErrorPayload`, et le site texte fournit `metadata: {}`. Les chemins audio, transcription et voix gardent leur forme.
  - La QA a vérifié qu'aucun identifiant légitime n'est perdu. `Message.conversationId` est un `@db.ObjectId`, les trois appelants de `sendTranslationRequest` le lisent en base, et les requêtes qui ne portent pas sur un message (`direct-text:`, `call-caption:`, post, story) sont écartées plus haut par `isMessageTranslationTarget`.
- **Tests** : 6 témoins ajoutés à `MessageTranslationService.translationFailedNoConversation.test.ts`, et `ZmqTranslationClient.timeoutErrorPayload.test.ts` (4, sur minuteries simulées et les trois chemins d'expiration). Une fixture de `MessageTranslationService.branches.test.ts` passe de `conv-1` à un ObjectId, sans changer son assertion.
  - **Rouge avant correctif** : `9 failed, 6 passed`. La QA l'a reproduit en remettant le code de `origin/dev` en place.
  - **Vert** : relancé par moi, `15 passed` sur les deux fichiers. La QA mesure 48 suites et 898 tests (`MessageTranslationService`, `translation-failure-broadcast`, `zmq-translation`, `ZmqTranslationClient`, `ZmqMessageHandler`, `call-caption`, `directTextTranslation`, `admin-monitoring`). `tsc --noEmit` sort à 0.
  - **Mutations QA** : 4 sur 4 font rougir les témoins de la garde. Retirer `metadata`, puis `messageId`, du chien de garde fait échouer `tsc` (TS2345).
- **QA** : favorable. Remarque : un ObjectId en majuscules passe la garde et part vers une room où personne n'est abonné (déjà le cas sur `origin/dev`) → #18371.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #17205, puis #17189 (contrat déclaré du libellé « pool full »).
2. #17132, #17133, #18154 et #18371.
3. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 27 — 2026-11-14

- **Base** : `origin/dev` @ `8ab427ff`. Le lot du cycle 26 (#18232) y est fusionné.
- **Branche** : `claude/determined-volta-c27utf8`.
- **Objectif** : #17205. Un premier frame multipart qui n'est pas de l'UTF-8, ou qui n'est pas un objet JSON, est refusé proprement par le traducteur.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni le routage par `type`) :
  - **`zmq_request_frame.parse_request_frame`** (nouveau) : une fonction pure qui rend le `dict` ou `None`. Elle attrape `UnicodeDecodeError` et `JSONDecodeError`, et refuse un JSON qui n'est pas un objet. Sa seule ligne `[TRANSLATOR]` ne nomme que le type.
  - **Le routeur `zmq_server_core`** décodait le frame sans garde, et il le fait avant le handler. Le défaut y était plus large que ce que décrivait l'issue : un `b'\xff\xfe'` remontait jusqu'à la boucle de réception, qui loguait `{e}` puis imprimait une traceback. Le routeur et le handler passent maintenant tous deux par la fonction, et sortent sur `None`.
  - **`_handle_cache_forget`** : décision d'aligner le log sur `type(error).__name__`. Les quatre sites de levée actuels ne portent aucun identifiant, mais un site futur pourrait en porter. Le refus reste fail-closed.
- **Tests** : `tests/test_zmq_non_utf8_frame.py` (15). Ils couvrent le routeur, le handler, la vraie boucle `start()` et l'oubli non confirmé, avec un secret placé dans le frame.
  - **Rouge avant le correctif** : `14 failed, 1 passed`. La QA l'a reproduit avec le code de `origin/dev`.
  - **Vert** : relancé par moi, `59 passed` sur le nouveau fichier et trois voisins. Sur la QA, 16 fichiers `test_*zmq*`, `test_*handler*` et `test_*forget*` donnent `376 passed, 6 skipped, 5 errors` avant comme après, avec une liste d'échecs identique. Les 5 erreurs, préexistantes, viennent de `TestRealTranslatorIntegration`.
  - **Mutations QA** : 8 sur 8 font rougir les témoins.
- **Environnement** : venv uv jetable (recette du cycle 20), lancé par `python -m pytest -p no:cacheprovider -o addopts=""`.
- **QA** : favorable avec réserves. Les trois réserves vont dans #18436 :
  - R2 : la boucle de réception logue encore `{e}` et imprime une traceback pour les autres exceptions.
  - R1 : la branche `except JSONDecodeError` du handler est morte.
  - R3 : un avertissement `never awaited` apparaît dans le test.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #17189 (contrat déclaré du libellé « pool full »), puis #18436.
2. #17132, #17133, #18154 et #18371.
3. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 28 — 2026-11-14

- **Base** : `origin/dev` @ `a978a2c2`. Le lot du cycle 27 (#17205) y est fusionné.
- **Branche** : `claude/determined-volta-6f599d`.
- **Objectif** : #17189. Le refus transitoire du traducteur (« translation pool full ») devient un contrat déclaré : un `errorCode` additif `TRANSLATION_POOL_FULL`, lu par la passerelle à côté du libellé historique, et un test de contrat qui tombe si l'un des deux côtés change.
- **Livré** (passerelle et traducteur ; aucune charge socket vers les clients ne change) :
  - **Traducteur** : `_pool_full_error` ajoute `errorCode: 'TRANSLATION_POOL_FULL'` en dernière clé, à côté de `error: 'translation pool full'`. Le code et le libellé deviennent deux constantes de module. Une ancienne passerelle reçoit le même JSON avec un champ de plus ; son parseur, qui n'est pas strict, le relaie déjà sans effet.
  - **Passerelle** : `TRANSLATION_POOL_FULL_ERROR_CODE` et `LEGACY_POOL_FULL_ERROR` sont déclarés dans `zmq-translation/types.ts`, à côté de `UNSUPPORTED_LANGUAGE`. Un prédicat unique, `isTransientPoolRefusal` (`utils/zmq-helpers.ts`, hors du barrel qui chargerait l'addon zeromq), reconnaît le code OU le libellé. Il remplace le littéral aux trois sites : le disjoncteur neutre, la requête laissée armée avec `pool_full_rejections`, et `MessageTranslationService` (diff net 0, fichier hors budget).
  - **Décision** : le code n'est pas négocié par `acceptsErrorCodes`. Il est additif et ne termine pas la requête : une passerelle qui l'ignore lit le libellé et garde le même comportement. `UNSUPPORTED_LANGUAGE`, lui, se négocie parce qu'il REMPLACE un comportement.
- **Tests** :
  - `transientPoolRefusal.contract.test.ts` (11) : il lit la source Python, teste le prédicat et le client avec le code seul.
  - `test_pool_full_error_code.py` (3) : le test symétrique, qui lit `types.ts`.
  - Un témoin s'ajoute à `MessageTranslationService.translationFailedNoConversation`.
  - Sept témoins Python figeaient la forme du refus : ils l'ont gardée exacte, avec `errorCode` en plus.
  - **Rouge avant correctif** : passerelle `11 failed, 12 passed`, traducteur `5 failed, 18 passed`. La QA l'a reproduit avec le code de `origin/dev` : 11/181 côté passerelle, 14/76 côté traducteur.
  - **Vert** : relancé par moi, passerelle `23 passed` sur 2 suites et traducteur `23 passed`. La QA mesure 47 suites et 949 tests côté passerelle ; `tsc --noEmit` sort à 0. Côté traducteur : `475 passed, 18 skipped, 1 xfailed`, plus 8 erreurs connues ou d'environnement (`TestRealTranslatorIntegration`, `soundfile`).
  - **Mutations QA** : 9 sur 9 tuées (libellé, code et constante TS renommés, `errorCode` retiré, chaque branche du prédicat retirée, chaque site ramené au libellé seul).
- **QA** : favorable avec réserves.
  - Défaut corrigé dans le lot : le chemin du test jest vers le Python échappait à `scripts/ci/voie-parite.mjs`, si bien qu'une PR qui ne touche que le traducteur ne l'aurait pas lancé. Le chemin cite maintenant `services/translator/…`.
  - Réserves : lecture par expression régulière, `as never`. Elles partent dans #18497, avec la bascule et le retrait.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18436 (logs de la boucle de réception, branche morte, `never awaited`).
2. #17132, #17133, #18154 et #18371.
3. #18497 seulement après déploiement du traducteur sur le staging ET en production. Mesurer d'abord.
4. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 29 — 2026-11-14

- **Base** : `origin/dev` @ `04a31e14`. Le lot du cycle 28 (#17189, PR #18498) a été fusionné pendant ce cycle (`671c6e01`), et ses fichiers ne recoupent pas ceux de ce lot.
- **Branche** : `claude/determined-volta-40rrxt`.
- **Objectif** : #17132. Un lot refusé reste signalé à la passerelle même si `stop()` est lui-même annulé, une fois ou plus, pendant le report.
- **Livré** (seul le traducteur change : ni le protocole ZMQ, ni la passerelle, ni les compteurs) :
  - **`ConnectionManager._report_through_cancellation`** n'attend plus le report sous `asyncio.shield` puis par un `await report` sans protection. Il l'attend en boucle par `asyncio.wait`, qui ne l'annule pas. Chaque annulation suivante retrouve donc le même report, qui ne s'exécute qu'une fois. L'annulation n'est rendue qu'une fois le report fini.
  - Un `shield` en boucle a été essayé puis écarté : si le report lève, `await shield(report)` relance l'exception avant la branche d'annulation. La boucle de flush ne voit alors jamais l'annulation, et `stop()` ne se termine pas. Le témoin « report qui lève » l'a montré.
  - Un report qui lève après une annulation est journalisé par son seul type. Sans annulation, son exception est relancée telle quelle, comme avant.
  - `connection_manager.py` passe de 609 à 618 lignes.
- **Tests** : dans `test_shutdown_flush_cancel_and_quiet_logs_qa.py`, l'`xfail` de `TestSecondCancellation` est retiré. Deux témoins sont ajoutés : `TestThirdCancellation` (deux `cancel()`) et `TestReportThatRaisesAfterCancellation`.
  - **Rouge avant correctif** : `3 failed, 3 passed`. La QA l'a reproduit avec le code de `origin/dev`.
  - **Vert** : relancé par moi, `6 passed`. La QA mesure 29 fichiers : `447 passed, 6 skipped, 5 errors` avant comme après, avec une liste d'échecs identique. Les 5 erreurs, préexistantes, viennent de `TestRealTranslatorIntegration`. Sur 15 lancements avec `-W error::RuntimeWarning`, aucun avertissement « never retrieved ».
  - **Mutations QA** : 8 sur 8 font rougir les témoins.
- **QA** : favorable avec une réserve. `stop()` ne peut plus être annulé tant que le rappel de rejet n'a pas rendu la main. En production, le rappel est un envoi PUB qui ne bloque pas, et aucun appelant ne borne `stop()` → #18535.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle (#18536) n'est pas fusionnée, la reprendre.
1. #18436, puis #17133 et #18535.
2. #18371, #18154 et #18497.
3. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 30 — 2026-11-14

- **Base** : `origin/dev` @ `c0308760`. Le lot du cycle 29 (#17132, PR #18536) y est fusionné.
- **Branche** : `claude/determined-volta-tzamrs`.
- **Objectif** : #18436. La boucle de réception du traducteur ne journalise plus que le type d'une exception, la branche JSON morte du handler de traduction disparaît, et les tests de routage n'émettent plus « never awaited ».
- **Livré** (seul le traducteur change ; ni le protocole ZMQ ni la passerelle) :
  - **`zmq_server_core.start()`** : le `except Exception` journalise `[TRANSLATOR] Requête non traitée par la boucle de réception: <Type>`. Il n'imprime plus de traceback, et la boucle continue comme avant.
  - **Le rappel de fin de `_create_tracked_task`**, que l'issue ne citait pas, avait le même défaut un cran plus loin : il journalisait `{exc}` pour toute tâche de requête qui lève. Il ne garde plus que le type.
  - **`_handle_translation_request`** : la branche `except json.JSONDecodeError` est retirée. Elle était morte : depuis #17205, le frame est décodé par `parse_request_frame` avant le handler. Le `except Exception` restant a le même corps.
  - **R3** : le faux `_create_tracked_task` ferme désormais la coroutine qu'il reçoit, dans `test_zmq_non_utf8_frame.py` et dans `test_zmq_story_text_object_routing.py`. Le même défaut existait dans ce second fichier, et le ramasse-miettes l'attribuait au premier.
- **Tests** : `tests/test_zmq_receive_loop_exception_logging.py` (2). Le premier pilote la vraie boucle `start()` avec une exception qui porte un secret, puis vérifie qu'elle continue. Le second vise une tâche suivie qui lève.
  - **Rouge** : `2 failed`. La QA l'a reproduit sur la base.
  - **Vert** : relancé par moi, `21 passed` sur les 3 fichiers touchés, sans aucun avertissement sous `-W always::RuntimeWarning`.
  - **Suites `test_*zmq*` et `test_*handler*`** : `368 passed, 6 skipped, 1 warning, 5 errors` avant, `370 passed, 6 skipped, 5 errors` après. La liste des échecs est identique : les 5 erreurs connues de `TestRealTranslatorIntegration`.
  - **Mutations QA** : 10 sur 10 font rougir les témoins.
- **QA** : favorable avec réserves.
  - R1 → #18571 : les handlers audio, transcription et voix journalisent encore `{e}` et `print_exc`, et le handler voix renvoie `str(e)` à la passerelle.
  - R2, une nuance du témoin : un vrai échec du handler `ping` est absorbé par le `try` du handler. La boucle n'est atteinte que par une erreur levée avant ce `try`, dans le routeur (`binaryFrames` mal formé, `_inject_binary_frames`). Le témoin fixe le contrat de la boucle, quelle que soit la source de l'exception.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18571 : les handlers audio, transcription et voix. Le champ `error` du handler voix doit changer de façon rétrocompatible.
2. #17133 et #18535.
3. #18371, #18154 et #18497.
4. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 31 — 2026-11-14

- **Base** : `origin/dev` @ `13484857`. Le lot du cycle 30 (#18436, PR #18572) y est fusionné.
- **Branche** : `claude/determined-volta-vn6lrc`.
- **Objectif** : #18571. Les handlers audio, transcription et voix du traducteur ne journalisent plus que le type d'une exception, et les erreurs qu'ils publient à la passerelle ne portent plus le message brut.
- **Livré** (seul le traducteur change ; ni la passerelle, ni le routage, ni les types d'événements) :
  - **Logs** : 19 sites des trois handlers passent à `type(e).__name__`, et les `traceback.print_exc()` disparaissent. Le site oublié par l'issue, le nettoyage du fichier temporaire de transcription, a été trouvé par la QA et suit la même règle.
  - **Charges publiées** : le champ `error` devient un libellé fixe et non vide. `voice_api_error` porte « Voice API request failed », `voice_profile_error` « Voice profile request failed » avec `errorCode: 'INTERNAL_ERROR'` ajouté, `audio_process_error` « Audio processing failed » et `transcription_error` « Transcription failed ». Rien ne compare ce texte, ni dans la passerelle ni dans les clients. Le SDK iOS déclare `TranscriptionFailedEvent.error` non optionnel, et il reste satisfait. Avant ce lot, le message brut partait vers les logs de la passerelle, vers les réponses HTTP des routes voice et vers les sockets de conversation (`audio:transcription-failed`).
  - **Base64 invalide** : le `ValueError` levé n'embarque plus le message de l'exception d'origine (`from e`).
  - **Sites gardés** : `zmq_audio_handler.py` l.43, 66 et 83. Ce sont des `ImportError` au chargement du module, sans donnée de requête ; le diagnostic de démarrage a été voulu après l'incident du 2026-07-03.
- **Tests** : `tests/test_handlers_exception_logging.py` (15). Le helper refuse aussi tout `exc_info` dans les logs.
  - **Rouge** : `14 failed` avec les sources de `origin/dev`, que la QA a reproduit, puis `1 failed, 14 passed` pour le témoin du nettoyage.
  - **Vert** : relancé par moi, `32 passed` sur ce fichier et les deux témoins de logs des cycles 27 et 30.
  - **Suites voisines** : 30 fichiers `test_*{zmq,handler,voice,transcription}*` lancés fichier par fichier, avant et après. Les listes d'échecs sont identiques. Les échecs d'environnement préexistants sont `test_12` (5), `test_27` (1), `test_28_voice_api` (9 F et 43 E, `python-multipart` absent), `test_35` (3), et les 5 erreurs connues de `TestRealTranslatorIntegration`.
  - **Mutations QA** : 22 sur 24 tuées. Le survivant équivalent est le message du `ValueError` base64, que le handler englobant ne ressort plus. Le survivant réel était `exc_info=True`, et le témoin le tue désormais.
- **QA** : favorable avec réserves. Les deux réserves de fond sont corrigées dans le lot. Hors périmètre, deux issues ont été ouvertes :
  - #18599 : une transcription demandée par `audioPath` seul lève `UnboundLocalError` sur `Path`, à cause d'imports locaux. La passerelle actuelle envoie toujours le binaire, donc le défaut est latent.
  - #18600 : le balayage du reste du traducteur (341 sites dans 70 fichiers, à trier) et son cliquet. La règle doit réécrire le § « `except Exception` large » de `services/translator/CLAUDE.md`, qui fait encore du message brut le seul indice d'une erreur de programmation.
- **Effet de bord assumé** : un appelant HTTP des routes voice reçoit désormais un libellé générique au lieu du message brut. Le diagnostic d'une panne passe par le type dans les logs du traducteur et par `errorCode`.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #17133 et #18535.
2. #18599, puis #18600, à découper par répertoire.
3. #18371, #18154 et #18497.
4. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 32 — 2026-11-15

- **Base** : `claude/determined-volta-vn6lrc` @ `76ab6cc8`, la tête de la PR #18603 (cycle 31), elle-même sur `origin/dev` @ `13484857`.
  - **`dev` est verrouillée** (« Lock branch ») depuis le 2026-11-14 vers 23:10 UTC. Toute fusion rend `405 Cannot change this locked branch`. #18603 (cycle 31, #18571) et #18612 (cycle 31 bis, #18535) attendent, CI verte et QA favorable. Le porteur a été prévenu. Le lot de ce cycle touche le même fichier que #18603, d'où l'empilement.
- **Branche** : `claude/determined-volta-73ayv3`.
- **Objectif** : #18599. Une transcription demandée par simple chemin (`audioPath` seul) aboutit au lieu de lever `UnboundLocalError`.
- **Livré** (seul le traducteur change ; ni le protocole ni les événements) : les trois `from pathlib import Path` locaux de `_handle_transcription_only_request` sont retirés. Ils faisaient de `Path` une variable locale de toute la fonction.
- **Tests** : `tests/test_transcription_audio_path_mode.py` (3).
  - **Les témoins** : le mode `audioPath` ; les modes `_audioBinary` et base64, avec le nettoyage du fichier temporaire. Ces deux modes n'avaient jusqu'ici aucun témoin de succès.
  - **Rouge** : `1 failed, 2 passed` sur la base. Je l'ai relancé, et la QA l'a reproduit.
  - **Vert** : `3 passed`, relancé par moi.
  - **Suites voisines** : `59 passed` avant comme après (`test_handlers_exception_logging`, `test_06`, `test_transcription_guards`, `test_audio_at_rest_and_forget`).
  - **Mutations QA** : 3 sur 3 tuées (import local dans le `finally`, imports locaux dans les blocs binaire et base64, `unlink` retiré).
- **Environnement** : le conteneur n'a pas de pytest. Le venv monté par l'agent installe depuis pypi.org avec `uv pip install --no-config --index-url https://pypi.org/simple`, parce que la configuration du dépôt passe par `download.pytorch.org`, refusé par le proxy.
- **QA** : favorable avec réserves, toutes deux de sécurité et préexistantes.
  - #18628 : le traducteur lit des chemins fournis par ZMQ sans confinement, dans `transcription_only`, `audio_process` (legacy) et `voice_api`. Le lot remet en service une porte de plus de cette famille. Le mode n'a aucun appelant légitime : la passerelle envoie toujours le binaire.
  - #18629 : le socket PULL est lié sur `0.0.0.0:5555` sans CURVE ni ZAP, et il est publié sur l'hôte en dev et en local.
  - #18630 : `test_transcription_translation_only.py` ne collecte aucun test.

### Cycle suivant : par où reprendre

0. Si `dev` est toujours verrouillée : ne pas ouvrir d'autre lot empilé. Prévenir le porteur, ou attendre. Une fois le verrou levé, fusionner dans l'ordre #18603, #18612 (garder les sections 31, 31 bis et 32 de ce fichier), puis la PR de ce cycle, rebasée sur `dev`.
1. #18628, avec la revue de l'agent `auditeur-adversarial`, puis #17133 et #18611.
2. #18600, à découper par répertoire, puis #18630.
3. #18629, avec l'agent `sre-infra`, puis #18371, #18154 et #18497.
4. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.
## Cycle 31 bis — 2026-11-15

- **Base** : `origin/dev` @ `13484857`. **`dev` est verrouillé** (« Lock branch », `enforce_admins`) depuis environ 23:10 UTC le 2026-11-14. Le lot du cycle 31 (#18571, PR #18603, CI verte, QA favorable) n'a pas pu être fusionné : `405 Cannot change this locked branch`, essai refait à 02:35 UTC. Le porteur a été notifié.
- **Branche** : `claude/determined-volta-vxp60o`. Aucun fichier commun avec #18603, sauf ce journal.
- **Objectif** : #18535. Un rappel de rejet qui ne rend jamais la main n'empêche plus `ConnectionManager.stop()` de se terminer.
- **Livré** (seul `zmq_pool/connection_manager.py` change ; ni le protocole ZMQ ni la passerelle) :
  - `REJECTED_REPORT_SHUTDOWN_GRACE_S = 5.0` est copié dans `self.rejected_report_grace_s`.
  - Dans `_report_through_cancellation`, l'échéance est fixée à la PREMIÈRE annulation, et une annulation suivante ne la repousse pas. À l'échéance, le report est annulé, une ligne est journalisée (`… abandoned at shutdown after {grace}s: {n} tasks`), puis `CancelledError` est relancée. Sans annulation, le comportement ne change pas.
- **Tests** : `test_shutdown_report_bounded_after_cancel.py` (7) et `_qa.py` (2, ajoutés par la QA).
  - Rouge sur la base : `5 failed, 2 passed`, puis `2 failed` pour le fichier QA.
  - Vert : relancé par moi, `22 passed` avec les témoins de #17063 et #17132.
  - Suites `test_shutdown_*` et `*zmq*` : `357 passed` avant (plus 5 rouges, les nouveaux témoins), `364 passed` après. Dans les deux cas, `6 skipped, 5 errors` connues (`TestRealTranslatorIntegration`).
  - `-W error::RuntimeWarning` : `340 passed`.
  - Mutations QA : 14 sur 14 tuées. Deux survivaient d'abord (`report.cancel()` retiré, total = premier lot) ; le fichier QA les tue.
- **QA** : favorable avec réserves → #18611. `stop_workers()` → `reject_pending_at_shutdown()` et `_refuse_at_shutdown` appellent encore le rappel sans délai. Un rappel qui avale `CancelledError` laisse un report orphelin. Le commentaire sur les 10 s de `docker stop` est optimiste.
- **Fusion** : ce journal est aussi modifié par #18603, qui ajoute la section du cycle 31. La seconde PR fusionnée aura un conflit à la fin du fichier : il faut garder les deux sections, la 31 avant la 31 bis.

### Cycle suivant : par où reprendre

0. Vérifier le verrou de `dev`. S'il est levé, fusionner #18603, puis la PR de ce cycle (conflit de journal, voir plus haut).
1. #18611, puis #17133.
2. #18599 et #18600, les suites de #18571.
3. #18371, #18154 et #18497.
4. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 34 — 2026-11-15

- **Base** : `origin/dev` @ `d12608dc`, puis `c9de00ae` après la fusion de #18612. Le cycle 33 n'a fait qu'un relevé, avec `dev` verrouillée. Le verrou a été levé depuis : #18603 et #18631 (cycles 31 et 32) sont fusionnées, et ce cycle a fusionné #18612 (cycle 31 bis, #18535), dont la CI était verte sur la tête qui porte le code.
- **Branche** : `claude/determined-volta-02t5it`.
- **Objectif** : #18628. Le traducteur ne lit un chemin audio reçu par ZMQ que sous une racine autorisée.
- **Livré** (seul le traducteur change ; ni le protocole ZMQ, ni la passerelle, ni les modes binaire et base64) :
  - **Garde unique** `src/utils/audio_path_guard.py`. Il applique `resolve(strict=True)`, puis `is_relative_to` d'une racine, puis `is_file`. Il refuse aussi l'octet nul et les valeurs qui ne sont pas des chaînes. Un refus lève `AudioPathRejected`, qui ne porte qu'une raison fixe, et le garde rend la cible résolue.
  - **Six sites gardés** : `transcription_only` (seulement en mode fichier direct), le repli legacy d'`AudioFetcherService`, et dans la Voice API translate, translate_async, analyze, compare (`audioPath_1` et `audioPath_2`), profile_create, profile_update, ainsi que `extract_audio_paths`.
  - **Refus publié** : `errorCode: AUDIO_PATH_REJECTED` avec le libellé fixe « Audio path rejected ». Ni le chemin refusé ni le chemin accepté n'apparaissent dans les journaux.
  - **Racines** : `TRANSLATOR_AUDIO_PATH_ROOTS` (séparateur `os.pathsep`). Chaque entrée est nettoyée par `strip`. Les entrées relatives sont ignorées, comme celles qui se résolvent en `/`. Les racines retenues sont journalisées une seule fois. Par défaut, la seule racine est `UPLOAD_PATH` (`/app/uploads`).
  - **`/tmp` exclu des racines par défaut**, comme l'a demandé l'audit : le traducteur y garde, sous des noms prévisibles, l'audio en cours de traitement des autres utilisateurs.
- **Rétrocompatibilité** : seule la Voice API reçoit un `audioPath` de la passerelle (`AudioTranslateService.ts`, `path.join(UPLOAD_PATH, filePath)`). Aucun compose ne monte `/app/uploads` dans le traducteur, donc cette voie échouait déjà en « introuvable ». Le garde ne casse rien de ce qui marchait. Les modes binaire et base64 ne passent pas par le garde.
- **Tests** : `tests/test_audio_path_guard.py` (47), et `test_transcription_audio_path_mode.py`, adapté pour déclarer sa racine.
  - **Rouge** : `11 failed, 28 passed` sur les sites, puis `8 failed, 39 passed` pour les corrections d'audit.
  - **Vert** : relancé par moi, `72 passed` sur ces fichiers, `test_handlers_exception_logging` et `test_shutdown_report_bounded_after_cancel`.
  - **Suites voisines** (`*voice*`, `*zmq*`, transcription, audio) : la liste des échecs est identique avant et après. Les 25 échecs et 48 erreurs connus viennent de l'environnement : `test_28`, `test_35`, `test_12` et l'intégration ZMQ réelle.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - F1 (`/tmp`), F3 (racines non validées) et F4 (chemin accepté journalisé) sont corrigées dans le lot.
  - F5, une mutation « rend le chemin brut » qui survivait, est tuée par un témoin ajouté.
  - 15 mutations sur 16 sont tuées dès le premier passage, la seizième l'est ensuite.
  - Hors diff, trois issues sont ouvertes : #18666 (SSRF par `audioUrl`), #18667 (écriture de profil vocal pilotée par `user_id`), #18668 (`str(e)` dans le `except` générique de la Voice API).
  - L'audit rappelle que le garde ne remplace pas l'authentification du canal (CURVE, #18629).

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18667, puis #18666, avec l'agent `auditeur-adversarial`. Puis #18668.
2. #18629, avec l'agent `sre-infra` : c'est la vraie fermeture de la surface ZMQ.
3. #17133 et #18611, puis #18600 à découper par répertoire, puis #18630.
4. #18371, #18154 et #18497.
5. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 35 — 2026-11-15

- **Base** : `origin/dev` @ `cfaea72f`. Le lot du cycle 34 (#18628, PR #18669) a été fusionné en ouverture de ce cycle (`f02e978b`), toutes les vérifications de fond étant vertes.
- **Branche** : `claude/determined-volta-3frqmx`.
- **Objectif** : #18667. Un profil vocal reçu par ZMQ ne s'écrit que sous le répertoire temporaire du traducteur, quel que soit son `user_id`.
- **Livré** (seul `voice_profile_handler.py` change, de 761 à 824 lignes ; ni le protocole ZMQ, ni la passerelle, ni les champs de réponse) :
  - **`user_id`** : à l'entrée de `handle_analyze` et de `handle_verify`, seule une `str` qui vérifie `fullmatch(r'[0-9a-fA-F]{24}')` (un ObjectId) est acceptée. Le refus intervient avant tout décodage ou écriture : `success: False`, `error: 'Invalid user_id'`, `user_id: ''`, et rien dans les logs. La passerelle envoie toujours `auth.registeredUser.id`.
  - **Nom de fichier** : `profile_<uuid4>.<ext>` et `verify_<uuid4>.<ext>`. Aucune donnée de la requête n'y entre.
  - **Extension** : elle est tirée d'une liste fermée, `ACCEPTED_AUDIO_FORMATS`, en minuscules. La liste reprend les formats de la passerelle (`wav, mp3, ogg, webm, m4a, flac`) et leurs alias MIME. Hors de la liste, la réponse est `'Unsupported audio format'`, sans écriture.
  - **Garde** : le chemin résolu doit avoir pour parent `temp_dir` résolu. C'est une défense en profondeur.
- **Tests** : `tests/test_voice_profile_handler_temp_path.py` (104 cas sur les deux sites, dont 24 ajoutés par la QA). Dans `test_15_voice_profile_handler.py`, 10 `user_123` passent à un ObjectId.
  - **Rouge** : `24 failed, 34 passed`, puis `18 failed, 62 passed` pour la validation de l'ObjectId. La QA mesure `43 failed, 37 passed` sur le fichier final avec la base `cfaea72f`.
  - **Vert** : je l'ai relancé, `139 passed` (temp_path, test_15, exception_logging).
  - **Suites voisines** : `test_20` et `test_31` ont les mêmes 3 échecs connus avant et après (`test_audio_process_missing_fields`, deux `test_tts_result_*`).
  - **Mutations QA** : 17 essayées. 15 sont tuées, dont les 2 qui survivaient (retrait des `isinstance`), que des témoins ajoutés tuent désormais. Une est équivalente.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - R1 → #18697. La passerelle envoie `voice_profile_analyze`, que le routeur ZMQ ne route pas : le flux du profil vocal ne fonctionne probablement pas. Le défaut est donc latent. Le jour où le routage sera réparé, cette garde deviendra la seule barrière tant que #18629 n'est pas livrée.
  - R2 : déjà #18691. Les méthodes de `VoiceCloneService` appelées par le handler n'existent plus.
  - R3, non suivie : la liste admet `caf`, `amr`, `3gp`, `aac`, `opus`, `mp4`, qu'aucun client ne produit. ffmpeg sonde le contenu de toute façon. À réduire si on touche de nouveau la liste.
- **Ouvert pendant le cycle** :
  - #18691 : le chemin mort de `VoiceCloneService`.
  - #18692 : les messages d'exception bruts de ce handler.
  - #18694 : le format multipart `blob` côté passerelle.
  - #18695 : `voice_cache_dir / user_id` atteint par le pipeline audio ZMQ (`sender_id`), `voice_api` (`get_user_id`) et `audio_api`. C'est le plus grave.
  - #18697 : le routage de `voice_profile_analyze`.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18695, avec l'agent `auditeur-adversarial` : l'écriture dans le cache de modèles vocaux reste ouverte par trois flux, dont le pipeline audio ZMQ.
2. #18666 (SSRF par `audioUrl`), puis #18668 et #18692.
3. #18697, puis #18691. Avant d'écrire, mesurer sur le staging si le flux du profil vocal répond.
4. #18629, avec l'agent `sre-infra`, puis #17133 et #18611, puis #18600.
5. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 36 — 2026-11-15

- **Base** : `origin/dev` @ `70c7bf29`. Le lot du cycle 35 (#18667) était déjà fusionné, et aucune PR de la routine n'était ouverte.
- **Branche** : `claude/determined-volta-8psi9c`.
- **Objectif** : #18695. Le cache de modèles vocaux du traducteur ne crée de dossier, n'écrit de fichier et ne forme de clé Redis que depuis un identifiant validé, sous `voice_cache_dir`.
- **Livré** (seul le traducteur change ; ni le protocole ZMQ, ni la passerelle, ni le format des clés pour un identifiant valide) :
  - **Garde unique** `src/utils/voice_cache_guard.py` :
    - `guard_voice_cache_id` impose `fullmatch(r'[A-Za-z0-9_-]{1,64}')` ;
    - `voice_cache_user_dir` vérifie que le `resolve()` du dossier a pour parent la racine résolue, ce qui couvre les liens symboliques ;
    - `VoiceCacheIdRejected` porte une raison fixe, jamais l'identifiant.
  - **Sites gardés** :
    - côté création : `get_or_create_voice_model` (avant la lecture du cache), `_create_voice_model`, `_improve_model` et le profil passerelle (`userId` et `profileId`) ;
    - côté cache et fichiers : l'améliorateur, le nom de l'audio combiné, `load_cached_model`, les trois clés `voice:profile:*` ;
    - côté pipeline : le multi-locuteur rend `{}` et retombe sur le mono-locuteur ;
    - côté HTTP : `get_user_id` de la Voice API (10 routes), `DELETE /voice/profile`, et `/v1/tts`, `/v1/register-voice`, `/v1/voice-message` répondent 400 « Invalid user identifier ».
  - **Défaut plus grave trouvé en chemin, corrigé** : `DELETE /voice/profile` avec `Bearer abc/../../x` effaçait par `rmtree` un dossier voisin du cache (rouge : 200 et dossier supprimé).
- **Rétrocompatibilité** : la QA a vérifié que tous les identifiants réellement produits passent le garde :
  - l'ObjectId de `senderId` ;
  - les `vfp_`, `vp_` et `uuid.hex[:12]` de `profileId` ;
  - les `s{n}` et `SPEAKER_00` de la diarisation ;
  - les `temp_speaker_`+UUID.
  
  Aucun client n'appelle les routes HTTP vocales du traducteur, qui n'est pas exposé. Dans le pipeline, un refus saute le clonage sans faire tomber la traduction.
- **Tests** : `tests/test_voice_cache_guard.py` (53) et `_qa.py` (36).
  - **Rouge** sur la base : `46 failed, 4 passed`. Les 2 témoins HTTP ajoutés ensuite sont aussi rouges sur la base.
  - **Vert** : `53 passed`, relancé par moi, puis `89 passed` avec le fichier QA.
  - **Suites voisines** : la liste des échecs est identique avant et après. Un échec préexistant, `test_12::test_cache_behavior` (librosa absent). Les 41 suites importatrices donnent `10 failed, 42 errors` d'environnement, identiques avant et après.
  - **Mutations QA** : 22 sur 24 tuées, dont les 2 qui survivaient d'abord (M10 DELETE, M18 `profileId`). Les deux survivantes sont redondantes entre elles, et leur retrait conjoint (M24) est tué.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - #18727 : `translation_stage` journalise le `senderId` brut avant le garde, ce qui permet de forger une ligne de journal. Il manque aussi une métrique des refus.
  - #18728 : l'identité de la Voice API est faite des 8 derniers caractères de l'en-tête, et `/v1/tts` accepte le `voice_id` d'autrui. Ces surfaces sont internes et sans client.
  - #18729 : des noms de fichiers temporaires sont faits d'identifiants ZMQ, et `translation_pipeline_service` n'a pas de repli mono-locuteur.
  - Complément ajouté sur #18691 : `_load_cached_model` et `_save_model_to_cache` n'existent plus.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #18727, petit, puis #18666 (SSRF par `audioUrl`) avec l'agent `auditeur-adversarial`.
2. #18668 et #18692, les messages d'exception bruts, puis #18729.
3. #18697, puis #18691 (mesurer d'abord sur le staging si le flux du profil vocal répond), puis #18728.
4. #18629, avec l'agent `sre-infra`, puis #17133, #18611 et #18600.
5. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 37 — 2026-11-16

- **Base** : `origin/dev` @ `ce1d2596`, puis `dev` @ `d2a1643f` fusionnée dans la branche avant la PR. Le lot du cycle 36 (#18695, PR #18730) était déjà fusionné.
- **Branche** : `claude/determined-volta-ee6sna`.
- **Objectif** : #18666. Le traducteur ne télécharge un `audioUrl` reçu par ZMQ que depuis un hôte autorisé.
- **Mesure de rétrocompatibilité** : aucun producteur de la passerelle n'envoie un `audioUrl` non vide. `ZmqRequestSender.ts:244` pose `''` et écrase le `fileUrl` que posent `MessageProcessor.ts:878` et `MessageTranslationService.ts:2718`. Le refus par défaut ne retire donc rien.
- **Livré** (seul le traducteur change ; ni le protocole ZMQ, ni la passerelle) :
  - **Garde** `src/utils/audio_url_guard.py` :
    - `admit_audio_url` accepte `https` seulement, sans identifiants, port absent ou 443. L'hôte doit figurer exactement dans `TRANSLATOR_AUDIO_URL_ALLOWED_HOSTS`, qui est **vide par défaut**, donc fail-closed. Une IP littérale doit être globale.
    - Un hôte qu'aiohttp prendrait pour une adresse sans qu'`ipaddress` le lise comme telle (`2852039166`, `127.1`, `0177.0.0.1`) est refusé. Ce correctif vient de la QA.
  - **`VerifiedAudioHostResolver`** : le connecteur aiohttp se connecte à l'adresse que le résolveur a vérifiée, ce qui supprime le DNS rebinding. Toutes les adresses résolues doivent être globales, y compris les IPv6 mappées vers de l'IPv4. Il n'y a pas de cache DNS, et `trust_env=False` fait que les proxys d'environnement sont ignorés.
  - **`_download_from_url`** : `allow_redirects=False`, et un 3xx est refusé. Le plafond de taille tient, et un fichier partiel est effacé. Les journaux ne portent plus que la raison, l'hôte autorisé ou le type de l'exception, jamais l'URL. `zmq_audio_handler.py` journalise `url=yes/none`.
  - **`tests/conftest.py`** : aiohttp n'est plus remplacé par un mock quand il est installé. Auparavant, la condition `'aiohttp' not in sys.modules` était toujours vraie.
- **Tests** : `tests/test_audio_url_guard.py` (41) et `_qa.py` (36).
  - **Rouge** sur la base : une erreur de collecte, puis `9 failed, 32 passed` avec le garde et l'ancien fetcher. La QA mesure `6 failed, 30 passed` avant son correctif.
  - **Vert** : `77 passed`, relancé par moi. La QA obtient aussi `77 passed` sous Python 3.10.20 avec aiohttp 3.13.3, la version du `uv.lock`.
  - **Suites voisines** :
    - les 5 suites qui importent `audio_fetcher` donnent `68 passed` avant comme après ;
    - les 24 suites qui importent aiohttp, la Voice API ou le pipeline donnent la même liste d'échecs avant et après, `59 failed, 434 passed, 18 skipped, 86 errors`, dus à l'environnement (`prometheus_client` absent).
- **QA** (`auditeur-adversarial`) : favorable avec réserves, **après correctif**. Sans ce correctif, le verdict aurait été défavorable : sous aiohttp 3.13.3, `https://2852039166/` listé a atteint 169.254.169.254:443.
  - #18772 : SSRF par `webhookUrl` (`translation_pipeline_service.py:787`), accessible à un utilisateur authentifié. **C'est le plus grave.**
  - #18773 : NAT64, 6to4 et Teredo à refuser explicitement ; les refus tardifs de `0x7f.1` et des IDN ; un témoin de redirection avec le vrai client ; le test d'intégration mort `src/tests/integration/test_audio_fetcher.py`.
  - #18774 : `original.audio_url` renvoie la requête à la passerelle telle quelle.
  - Complément sur #18729 : `_generate_temp_filename` utilise l'`attachment_id` ZMQ.
- **Non vérifié** : la suite complète du traducteur sous `uv sync`, faute de mémoire dans le conteneur, donc la CI fait foi ; la version de Python de l'image GPU.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre. Surveiller en particulier la CI du traducteur, à cause du changement de `conftest`.
1. #18772, avec l'agent `auditeur-adversarial` : mesurer d'abord quels clients envoient une `webhookUrl`.
2. #18727, qui est petit, puis #18773.
3. #18668 et #18692, les messages d'exception bruts, puis #18729 et #18774.
4. #18697, puis #18691 (mesurer d'abord sur le staging), puis #18728.
5. #18629, avec l'agent `sre-infra`, puis #17133, #18611 et #18600.
6. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 38 — 2026-11-17

- **Base** : `origin/dev` @ `af3e0db4`. Le lot du cycle 37 (#18666, PR #18775) était déjà fusionné, et aucune PR de la routine n'était ouverte.
- **Branche** : `claude/determined-volta-lm94u0`.
- **Objectif** : #18772. Le traducteur n'envoie le webhook de fin de traduction vocale que vers un hôte autorisé.
- **Mesure de rétrocompatibilité** : aucun client (iOS, web, Android, MeeshySDK) n'envoie de `webhookUrl`. Seules les routes de la passerelle `routes/voice/translation.ts:334` et `routes/attachments/translation.ts:98` l'acceptent et la relaient.
- **Livré** (seul le traducteur change ; ni le protocole ZMQ, ni la passerelle, ni le comportement de l'`audioUrl`) :
  - **Garde** `utils/audio_url_guard.py` paramétré par une `UrlPolicy` :
    - `AUDIO_URL_POLICY` est inchangée (même classe, mêmes messages, mêmes raisons) ;
    - `WEBHOOK_URL_POLICY` lit `TRANSLATOR_WEBHOOK_ALLOWED_HOSTS`, **vide par défaut**, donc fail-closed ;
    - les refus webhook lèvent `WebhookUrlRejected`, distincte de `AudioUrlRejected`, et les deux listes sont séparées dans les deux sens.
  - **`services/job_webhook.py`** :
    - `submit_job` ne garde qu'une URL admise ; une URL refusée devient `None`, sans échec de la soumission ;
    - à l'envoi, l'URL est revérifiée, le connecteur passe par `VerifiedAudioHostResolver` sous la politique webhook, et l'envoi se fait avec `allow_redirects=False` et `trust_env=False` ;
    - seul un 2xx compte comme délivré.
  - **Journaux** : ils ne portent plus que `webhook=yes|none`, une raison fixe, un statut ou le type de l'exception.
  - **Charge envoyée au tiers** : elle ne recopie plus `webhook_url`.
  - **Traduction** : elle aboutit même si le webhook est refusé ou injoignable.
- **Tests** : `tests/test_job_webhook_guard.py` (33) et `_qa.py` (30, ajoutés par la QA). `test_26` a été adapté : ses deux témoins postaient vers `http://`.
  - **Rouge** : erreur de collecte, `ImportError: cannot import name 'job_webhook'`.
  - **Vert** : relancé par moi, `178 passed` (nouveau garde, garde audio, test_26).
  - **Suites voisines** (15 fichiers qui importent le pipeline ou la Voice API) : `1 failed, 547 passed` avant, `1 failed, 657 passed` après, avec le même échec préexistant `test_12::test_cache_behavior`.
  - **Mutations QA** : 17 sur 18 tuées. La survivante, `use_dns_cache=True`, n'est pas exploitable : le cache ne contient que des résultats déjà vérifiés.
- **QA** (`auditeur-adversarial`) : favorable avec réserves, sans aucun contournement trouvé. Elle a testé, entre autres, IDN, point final, `%`-encodage, `\@`, `[::ffff:…]`, les plages de transition IPv6 et les ports 80 et 0443.
  - #19253 : la passerelle accepte encore `webhookUrl` sans prévenir qu'il sera ignoré.
  - #19254 : la charge du webhook porte encore le résultat (textes traduits) et `user_id`.
  - #19255 : le webhook occupe le créneau du worker jusqu'à 30 s (dette antérieure).

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #19254, qui est petit, puis #19253 (passerelle) et #19255.
2. #18727, puis #18773.
3. #18668 et #18692, les messages d'exception bruts, puis #18729 et #18774.
4. #18697, puis #18691 (mesurer d'abord sur le staging), puis #18728.
5. #18629, avec l'agent `sre-infra`, puis #17133, #18611 et #18600.
6. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 39 — 2026-11-17

- **Base** : `origin/dev` @ `e6f09991`. Le lot du cycle 38 (#18772) était déjà fusionné, et aucune PR de la routine n'était ouverte.
- **Branche** : `claude/determined-volta-e6lw66`.
- **Objectif** : #19254. Le webhook de traduction vocale ne porte que l'identifiant et l'état du job, jamais son contenu.
- **Mesure de rétrocompatibilité** : aucun récepteur de ce webhook n'existe dans le dépôt, et aucun client n'envoie de `webhookUrl` (mesure du cycle 38). La forme reste compatible : `event`, `job.id`, `job.status` et `metadata` sont gardés, `job_id` est ajouté à la racine.
- **Livré** (seul le traducteur change) :
  - fonction pure `webhook_payload(job)` (`translation_pipeline_service.py`), qui rend `{event, job: {id, status}, job_id, metadata}` ;
  - ne partent plus : `result` (textes traduits, transcription, audio), `user_id`, `error`, `error_code` et `target_languages` ;
  - `to_dict()` est inchangé, et la route d'état garde la vue complète.
- **Tests** : `tests/test_job_webhook_payload.py` (5 témoins).
  - **Rouge** sur la base : `2 failed, 3 passed`.
  - **Vert** : relancé par moi, `38 passed` avec le garde webhook.
  - **Suites voisines** (garde webhook, `_qa`, test_26, garde audio) : `172 passed` avant, `177 passed` après.
  - **Mutations QA** : remettre `result`, ou ajouter `user`/`err` à la racine, fait échouer 2 témoins.
- **QA** (`auditeur-adversarial`) : favorable avec réserves, toutes antérieures au lot.
  - #19292 : l'identifiant de job porte `user_id[:8]`, qui part au webhook.
  - #19293 : la route d'état du traducteur, `GET`/`DELETE /voice/job/{id}`, n'a aucune authentification (défense en profondeur ; réseau interne).
  - #19294 : `callbackMetadata` n'est jamais transmise, donc `metadata` arrive toujours vide.
  - #19295 : un job annulé est annoncé `translation_failed`.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre.
1. #19292, qui est petit (vérifier d'abord que personne ne parse l'identifiant de job), puis #19293 avec l'agent `auditeur-adversarial`.
2. #19253 (passerelle), #19294 et #19255.
3. #18727, puis #18773.
4. #18668 et #18692, les messages d'exception bruts, puis #18729 et #18774.
5. #18697, puis #18691 (mesurer d'abord sur le staging), puis #18728.
6. #18629, avec l'agent `sre-infra`, puis #17133, #18611 et #18600.
7. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 40 — 2026-11-17

- **Base** : `origin/dev` @ `56e4bf53`. La PR du cycle 39 (#19296, #19254) était encore ouverte, avec trois jobs en file d'attente depuis 19 h 45 UTC. La QA l'avait jugée favorable. L'auto-merge n'est pas autorisé sur le dépôt, donc la fusion se fait à la main une fois la CI verte.
- **Branche** : `claude/determined-volta-ifsl8t`, partie de la tête de `claude/determined-volta-e6lw66` puis fusionnée avec `dev`. Elle est **empilée sur #19296**, parce que les deux lots touchent `translation_pipeline_service.py`.
- **Objectif** : #19292. L'identifiant de job de traduction vocale est opaque.
- **Mesure de rétrocompatibilité** : rien ne lit le format, ni dans la passerelle, ni dans `packages/shared`, ni dans les clients web, iOS et Android. Le `jobId` y est un `string` sans motif ni longueur maximale. Les deux formats font 37 caractères. Les jobs vivent en mémoire et se cherchent par clé exacte.
- **Livré** (seul le traducteur change) :
  - `_generate_job_id()` rend `mshy_` suivi de `uuid4().hex`, soit 122 bits aléatoires, sans horodatage ni `user_id[:8]` ;
  - l'argument `user_id` est retiré, et `submit_job` est mis à jour ;
  - le webhook, `to_dict()`, ZMQ et la passerelle sont inchangés.
- **Tests** : 3 témoins dans `tests/test_job_webhook_payload.py`, dont un vrai `submit_job` avec un `user_id` au format ObjectId. Les anciens témoins de `test_26` et `test_12`, qui affirmaient la fuite, vérifient maintenant le motif `mshy_[0-9a-f]{32}`.
  - **Rouge** : `3 failed, 5 passed`. Le premier échec montre `'6553a1b2'` dans `mshy_20261117203648_6553a1b2_a3467613`.
  - **Vert** : le fichier des témoins, relancé par moi, donne `8 passed`. Avec les gardes webhook, `test_26` et `test_12` : `1 failed, 164 passed, 4 skipped`, contre `1 failed, 156 passed` avant. L'échec est le même des deux côtés, `test_12::test_cache_behavior`, déjà connu.
  - **Mutations QA** : 3 sur 3 tuées (`user_id` remis dans l'id, ancienne forme horodatée, `user_id` dans la charge).
- **QA** (`auditeur-adversarial`) : favorable avec réserves, toutes antérieures au lot.
  - **R1, élevée** : IDOR sur l'état et l'annulation d'un job, **atteignable par la passerelle par tout utilisateur authentifié**. Le traducteur ignore le `userId` que la passerelle lui transmet. La preuve est commentée sur #19293. Ce lot en réduit l'exploitation, puisque l'id ne se devine plus, mais ne la ferme pas.
  - **R2** : #19380. `operation_handlers` déballe le `bool` de `cancel_job`, donc l'annulation par la passerelle échoue toujours.
  - **R3 et R5** : #19381. `_generate_output_filename`, du code mort, encode `user_id[:8]`, et deux identifiants de profil vocal dérivent de l'utilisateur.
  - **R4** : les assertions `"user" not in job_id` ne pouvaient pas échouer. Je les ai remplacées par le motif.

### Cycle suivant : par où reprendre

0. Fusionner #19296 si elle ne l'est pas, puis la PR de ce cycle (son diff se réduit alors à #19292).
1. **#19293 + #19380 ensemble**, avec l'agent `auditeur-adversarial` : propriétaire vérifié sur l'état et l'annulation, `user_id` retiré de la vue, et l'annulation qui fonctionne. C'est la priorité de sécurité.
2. #19381, puis #19253 (passerelle), #19294, #19295 et #19255.
3. #18727, puis #18773.
4. #18668 et #18692, les messages d'exception bruts, puis #18729 et #18774.
5. #18697, puis #18691 (mesurer d'abord sur le staging), puis #18728.
6. #18629, avec l'agent `sre-infra`, puis #17133, #18611 et #18600.
7. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 41 — 2026-11-17

- **Base** : `origin/dev` @ `53de788b`. La PR du cycle 39 (#19296) était fusionnée ; celle du cycle 40 (#19382, #19292) restait ouverte, CI en file d'attente (95 runs en file sur le dépôt).
- **Branche** : `claude/determined-volta-dstzf8`, **empilée sur #19382** (même fichier `operation_handlers` voisin de `translation_pipeline_service.py`).
- **Objectif** : #19293 (voie ZMQ) et #19380. L'état et l'annulation d'un job vocal ne servent que son propriétaire, et l'annulation par la passerelle fonctionne.
- **Mesure de rétrocompatibilité** : la passerelle pose déjà le `userId` du JWT dans `voice_job_status` / `voice_job_cancel` (`AudioTranslateService.ts:561-585`, seuls producteurs, appelés aussi par `AttachmentTranslateService`). Le schéma passerelle `translationJobSchema` ne laissait passer que `status`, `progress`, `result`, `error` : retirer `user_id` et `webhook_url` de la vue ne change rien pour les clients. L'annulation n'avait jamais fonctionné (déballage d'un `bool`).
- **Livré** (seul le traducteur change) :
  - `voice_api_handler` transmet `userId` ; `operation_handlers._owned_job` refuse userId absent/vide, job inconnu ou d'autrui par la MÊME réponse `NOT_FOUND` « Job not found » (aucun oracle) ;
  - la vue servie est `to_dict()` sans `user_id` ni `webhook_url` ;
  - l'annulation par le propriétaire rend `{success, message}` (forme attendue par la passerelle) ; un job non en attente rend `success: False` ;
  - messages d'erreur fixes, le journal ne porte que le type de l'exception.
- **Tests** : `tests/test_voice_job_owner.py`, 13 témoins (10 du spécialiste, 3 cas ajoutés par la QA), par `VoiceAPIHandler.handle_request` sur un vrai `TranslationPipelineService` et un vrai `submit_job`.
  - **Rouge** : `10 failed` (dont `cannot unpack non-iterable bool object`).
  - **Vert** : relancé par moi, `13 passed`.
  - **Suites voisines** (test_12, 13, 26, 28, webhooks) : même échec unique avant et après, `test_12::test_cache_behavior` ; QA : `1 failed, 148 passed`.
  - **Mutations QA** : 10 mutants, tous tués après ses deux témoins (M2 `None == None` et M9 message constant survivaient) ; M5 équivalent.
  - Environnement : venv Python 3.11 dans le scratchpad (pytest, pytest-asyncio, aiohttp, fastapi, prometheus_client), `-o addopts=""` faute de pytest-cov.
- **QA** (`auditeur-adversarial`) : favorable avec réserves, toutes antérieures au lot.
  - #19471 : les routes HTTP FastAPI `/voice/job/{id}` restent sans authentification (exposées en dev/local seulement). **#19293 reste donc ouverte** jusqu'à cette branche.
  - #19472 : la passerelle retire `{success, message}` à l'annulation, rend 500 au lieu de 404, et son schéma ne mappe pas le snake_case du traducteur.
  - #19473 : `job.error = str(e)` servi au propriétaire.
  - Limite du modèle : le PULL ZMQ n'est pas authentifié (connu, #18628).

### Cycle suivant : par où reprendre

0. Fusionner #19382 puis la PR de ce cycle quand la CI est verte (l'auto-merge n'est pas autorisé). Fermer à la main #19254 (fusionnée par #19296), #19292 et #19380 avec leur preuve : `Closes` ne ferme pas sur `dev`.
1. #19471 (fermera #19293), puis #19472 (passerelle) avec un test jest.
2. #19473, #18668 et #18692 (messages d'exception bruts), puis #19381, #19253, #19294, #19295, #19255.
3. #18727, #18773, #18729, #18774.
4. #18697, puis #18691 (mesurer d'abord sur le staging), puis #18728.
5. #18629, avec l'agent `sre-infra`, puis #17133, #18611 et #18600.
6. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 42 — 2026-11-18

- **Base** : `origin/dev` @ `5161f92c`. Les PR #19382 (#19292) et #19474 (#19293 voie ZMQ, #19380) ont été fusionnées pendant le démarrage du cycle. #19292, #19380 et #19254 sont fermées. Je n'ai pas pu activer l'auto-merge : il n'est pas autorisé sur le dépôt.
- **Branche** : `claude/determined-volta-evedav`.
- **Objectif** : #19471. Les routes HTTP `GET` et `DELETE /api/v1/voice/job/{id}` du traducteur ne servent et n'annulent un job que pour leur propriétaire.
- **Mesure de rétrocompatibilité** : aucun appelant HTTP de ces routes dans le dépôt.
  - Les clients iOS et Android appellent la route `/api/v1/voice/job/:jobId` de la **passerelle**, qui relaie par ZMQ (voie corrigée au cycle 41).
  - La passerelle n'appelle `translator:8000` que pour la diffusion, `serverLanguage` et `MessageValidator`.
  - En prod et en staging, le traducteur a `traefik.enable=false` et aucun `ports:` (constat sur le dépôt).
- **Livré** (seul le traducteur change) :
  - `_owned_job` dérive l'appelant avec le même `get_user_id` que `POST /voice/translate/async`. Si l'appelant n'est pas le propriétaire, le refus est le même `404 {"detail":"Job not found"}` que pour un job inconnu.
  - `DELETE` vérifie le propriétaire **avant** `cancel_job`.
  - Un job de la passerelle (`user_id` = ObjectId) n'est donc plus jamais lisible ni annulable en HTTP.
- **Tests** : `tests/test_voice_job_http_owner.py` (12 témoins). Dans `test_28`, 5 témoins lisaient un job sans appelant ; ils envoient maintenant le bearer du propriétaire.
  - **Rouge** : relancé par moi, `7 failed, 5 passed`.
  - **Vert** : `12 passed`.
  - **Suites voisines** (`test_28`, `test_voice_job_owner`, `test_13`) : `112 passed` avant et après, puis `124 passed` avec le nouveau fichier.
- **QA** (`auditeur-adversarial`) : favorable avec réserves pour ce durcissement, **mais le critère de fin de #19471 n'est pas rempli**. Elle reste donc ouverte.
  - **Mutations** : 9 sur 10 tuées. La survivante, l'inversion de l'ordre `get_job`/`get_user_id`, est équivalente.
  - **R1, élevée** : l'identité est déclarée, pas vérifiée. Quiconque connaît un `job_id` HTTP et le suffixe de 8 caractères du jeton de son auteur peut lire et annuler le job (#18728).
  - **R2** : un soumetteur HTTP anonyme, ou dont le jeton a été rafraîchi, ne peut plus suivre son job. Cela plaide pour **retirer** `/voice/translate/async` et `/voice/job/*` après mesure des journaux d'accès sur le serveur.
  - **R3, préexistante** : `error=job.error` sert le texte brut de l'exception au propriétaire (#18668, #18692).
  - **Témoin d'infrastructure manquant** : #19520.
- **Incident de méthode** : un commit d'étape, lancé pendant les mutations de la QA, a capturé un mutant (`3654628f`, « Job not yours », un oracle d'existence). Il est corrigé par le commit suivant, et l'arbre vérifié est identique à `e38fe665`. **Leçon** : ne jamais commiter pendant qu'une QA mute l'arbre.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre (l'auto-merge n'est pas autorisé : fusionner à la main quand la CI est verte).
1. #19520, le témoin `ports:` du traducteur, qui est petit. Puis fermer #19471 par la branche « retrait », après avoir mesuré les journaux d'accès du traducteur sur le serveur avec `sre-infra`, ou par #18728.
2. #19472 (passerelle) avec un test jest.
3. #19473, #18668 et #18692 (messages d'exception bruts), puis #19381, #19253, #19294, #19295, #19255.
4. #18727, #18773, #18729, #18774.
5. #18697, puis #18691 (mesurer d'abord sur le staging), puis #18728.
6. #18629, avec l'agent `sre-infra`, puis #17133, #18611 et #18600.
7. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 43 — 2026-11-18

- **Base** : `origin/dev` @ `765e011b`. La PR du cycle 42 (#19521, #19471) était verte sauf un job en file ; je l'ai mise à jour avec `dev` (la CI repart). Elle n'est pas fusionnée au moment d'écrire.
- **Branche** : `claude/determined-volta-th0761`, **empilée sur #19521** (le journal `STATE.md` des deux cycles), puis fusionnée avec `dev` @ `0f5647e4`.
- **Objectif** : #19472. Suivre ou annuler un job vocal par la passerelle rend la vraie réponse et le bon statut HTTP.
- **Mesure de rétrocompatibilité** (aucun client modifié) :
  - Android `VoiceApi.job` décode `VoiceJob(jobId, status, progress, currentStep, error, result)` en camelCase avec défauts : c'est exactement la forme désormais servie (avant, `jobId` et `currentStep` n'arrivaient jamais). `cancelJob` décode un `JsonElement` libre. Le dépôt de jobs Android traite tout 4xx comme définitif : un 404 arrête désormais le sondage qu'un 500 relançait.
  - iOS : `VoiceEndpoint.jobByJobId` est déclaré, sans appelant. Web : aucun consommateur.
  - Avant ce lot, l'annulation servait `data: {}` et un 200 même sans annulation.
- **Livré** (passerelle seule) :
  - `routes/voice/servedJob.ts` : `toServedJob` (vue snake_case du traducteur → camelCase déclaré, liste fermée, jamais `userId`, nulls omis), `toCancelOutcome` (annonce `cancelled` seulement sur `success: true`), `isTranslatorNotFound`.
  - `DELETE` : 200 `{jobId, status: 'cancelled'}` ou 400 `JOB_NOT_CANCELLABLE` ; `NOT_FOUND` du traducteur ⇒ 404 (inconnu et d'autrui, même corps) ; le reste ⇒ 500. `errorResponse` passe par `sendError`.
  - `userId` retiré de `translationJobSchema`.
- **Tests** : `__tests__/unit/routes/voice/job-routes.test.ts`.
  - **Rouge** : `7 failed, 2 passed`. **Vert** : `9 passed` (relancé par moi), puis `12 passed` avec les 3 témoins de la QA.
  - Suites voice / AudioTranslate / AttachmentTranslate / cliquets de schéma : `35 suites, 692 passed` (QA). `tsc --noEmit` : 0.
  - Doubles `cancelJob` réalignés sur la forme réelle `{success, message}` dans deux suites qui simulaient `{jobId, status}`.
  - **Mutations QA** : 18 ; 12 tuées d'abord, 5 des 6 survivantes tuées par les témoins ajoutés ; M1 (`jobId` ignore `view.id`) quasi équivalente.
- **QA** (`auditeur-adversarial`) : favorable avec réserves, toutes antérieures au lot → #19595 (`result` perd ses null et ses `segments` au sérialiseur), #19596 (horodatages ISO naïfs), #19597 (type du service, annulation de pièce jointe, jumelle d'`errorResponse` dans `analysis.ts`, doubles fictifs). Le texte brut des exceptions reste couvert par #18668 / #18692 / #19473.

### Cycle suivant : par où reprendre

0. Fusionner #19521 puis la PR de ce cycle quand la CI est verte (auto-merge non autorisé : à la main), refusionner `dev` avant. Fermer #19472 à la main avec sa preuve si `Closes` ne la ferme pas.
1. #19520, le témoin `ports:` du traducteur. Puis fermer #19471 (retrait des routes HTTP après mesure des journaux avec `sre-infra`, ou #18728).
2. #19597 et #19595 (passerelle), #19596.
3. #19473, #18668 et #18692 (messages d'exception bruts), puis #19381, #19253, #19294, #19295, #19255.
4. #18727, #18773, #18729, #18774.
5. #18697, puis #18691 (mesurer d'abord sur le staging), puis #18728.
6. #18629, avec l'agent `sre-infra`, puis #17133, #18611 et #18600.
7. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 44 — 2026-11-18

- **Base** : `origin/dev` @ `14404376`. Les PR #19521 et #19598 des cycles 42 et 43 avaient été fusionnées le 2026-11-18 à 07:40. #19472 est fermée ; #19471 reste ouverte (retrait des routes HTTP ou #18728).
- **Branche** : `claude/determined-volta-i6uufl`.
- **Objectif** : deux issues, #19520 et #19595, toutes deux dans la passerelle, sur des fichiers disjoints.
  - **#19520** : une garde échoue si le traducteur publie un port en staging ou en prod, s'il est routé par Traefik, ou s'il déclare un `network_mode`.
  - **#19595** : le résultat d'un job vocal garde ses `null` et ses `segments`.
- **Livré** :
  - **Garde `__tests__/unit/config/translator-never-published.test.ts`.** Elle couvre toute composition déployante de `infrastructure/docker/compose/`, c'est-à-dire tout ce qui n'est ni `dev`, ni `local`, ni `local-https`. Elle reconnaît le service traducteur à son nom ou à son image. Elle refuse :
    - un `ports:` non vide ;
    - `traefik.enable=true` ou un routeur Traefik ;
    - **tout** `network_mode` (`host`, `service:`, `container:`, variable, commentaire en fin de ligne) ;
    - `<<:` et `extends:` ;
    - un service traducteur attendu introuvable, et une composition sans bloc de service reconnu (pas de vert vide).
  - **Schéma `routes/voice/types.ts`.**
    - Il déclare les segments en liste fermée, en suivant `TranscriptionSegment`.
    - `audioUrl`, `audioBase64`, `voiceProfile`, `profileId` et `confidence` sont nullables.
    - `voiceTranslationItemSchema` est extrait. `translatedAudios` de `POST /voice/translate` reçoit `items: voiceTranslatedAudioSchema`, ce qui ferme une fuite antérieure : `audioPath` (chemin disque serveur) et les clés internes `audio_path` et `fallback` partaient à côté de `result`.
- **Tests** :
  - **Garde** : `33 passed`. Elle avait d'abord `22 passed` ; les réserves de la QA y ont ajouté des témoins, rouges à `11 failed, 22 passed`. Les mutations des vrais compose de prod et de staging sont toutes tuées (ports, Traefik, renommage, `network_mode: host # …`, `services: # …`, `Services:`).
  - **#19595** : rouge `5 failed, 12 passed`, que j'ai relancé moi-même en remettant l'ancien `types.ts` ; vert `17 passed`. Les réserves de la QA ont ajouté les témoins de `translatedAudios`, de `confidence` et de nullabilité.
  - **Gates finaux, relancés par moi** :
    - `translator-never-published`, `routes/voice` et `security/response-schema` : `15 suites, 307 passed` ;
    - `tsc --noEmit` : 0 erreur.
- **Rétrocompatibilité** : aucun client ne lit ces champs.
  - Android garde `result` en `JsonElement?` (avec `explicitNulls = false` et `coerceInputValues`), et `VoiceApi.translate` rend du `JsonElement` sans appelant.
  - iOS déclare les routes sans les décoder.
  - Le web n'a aucun consommateur.
  - Un `""` ou un `{}` devient `null`.
- **QA** (`auditeur-adversarial`) : favorable avec réserves. Le premier passage a trouvé 6 mutants survivants dans le schéma, et le mutant `network_mode: host # …` survivait sur le vrai compose de prod. Il a aussi relevé le vert vide de `services: # …` et la fuite de `translatedAudios`. Tout a été corrigé dans ce cycle, sauf :
  - #19647 : la même fuite d'`audioPath` sur `POST /voice/transcribe` et sur la traduction de pièce jointe ;
  - #19648 : le traducteur rend `audio_url=""` sur le chemin texte seul, et le type partagé n'a pas de `| null`.
  - **Non vérifié** : le compose réellement déployé sur le serveur, injoignable depuis le conteneur. C'est le second critère de #19520, qui reste donc ouverte.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : fusion à la main quand la CI est verte.
1. #19647, petite et de sécurité, puis #19648.
2. #19520, second critère : constat sur le serveur avec `sre-infra` (`docker port meeshy-translator`, `docker inspect … NetworkMode`), dans la même séance que la mesure des journaux d'accès pour #19471.
3. #19597, #19596, puis #19473, #18668 et #18692 (messages d'exception bruts), #19381, #19253, #19294, #19295, #19255.
4. #18727, #18773, #18729, #18774 ; #18697, #18691, #18728 ; #18629, #17133, #18611, #18600.
5. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 45 — 2026-11-18

- **Base** : `origin/dev` @ `02c4bd697`. La PR du cycle 44 (#19649) était fusionnée. #19595 est fermée ; #19520 reste ouverte pour son second critère, le constat sur le serveur.
- **Branche** : `claude/determined-volta-mmvigf`.
- **Objectif** : #19647. `POST /voice/transcribe` et `POST /attachments/:id/transcribe` ne servent plus le chemin disque serveur (`audioPath`) des pistes traduites.
- **Livré** (passerelle seule) :
  - Les deux routes déclarent `translatedAudios: { type: 'array', items: voiceTranslatedAudioSchema }`. Le schéma du cycle 44 est réutilisé, pas dupliqué.
  - La vue riche (`attachmentAudioRichView`) a dix clés : seule `audioPath` est retirée. Les clés internes `audio_path` et `fallback` ne passent plus non plus.
- **Tests** :
  - **Rouge** (`-t "chemin serveur"`, deux suites) : `2 failed, 67 skipped, 1 passed`. Le diff montrait `+ "audioPath": "/srv/meeshy/uploads/translated/…"`.
  - **Vert** : `voice/translation` et `attachments/translation` donnent `70 passed`, relancé par moi.
  - Suites voice et attachments : `46 suites, 771 passed`. Gardes `security/response-schema*` : `27 passed`. `tsc --noEmit` : 0.
  - La QA a ajouté un témoin qui part du vrai producteur `attachmentAudioRichView`. Il est rouge sur la route d'avant le lot (`2 failed, 25 passed`) et vert après. Avec lui : `49 suites, 800 passed`.
  - **Mutations QA** : ajouter `audioPath` au schéma, ou retirer `format`. Chacune fait tomber 3 tests.
- **Rétrocompatibilité** : aucun client ne lit `translatedAudios` sur ces routes.
  - iOS : `AttachmentService.requestTranscription` décode un `SimpleAPIResponse`, et `VoiceEndpoint.transcribe` n'a pas d'appelant.
  - Android : `MediaApi.transcribe` décode un `JsonElement` ; `TranscribeOutcome` ne lit que `status` et `transcription`.
  - Web : `attachment-processing.ts` ne lit que `data.transcription`.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - #19672 (**moyenne, sécurité**) : `messageAttachmentSchema` déclare `translations.<langue>.path` et `translatedAudios[].path`, et `cleanAttachmentsForApi` les recopie. Le chemin absolu (`/app/uploads/translated/…`) part donc avec toute liste de messages, sur une dizaine de routes.
  - #19673 : `transcription.segments` n'a pas d'`items`. Dans la même issue, l'`attachment` de `/attachments/:id/transcribe` est tronqué à 6 champs.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : fusion à la main quand la CI est verte.
1. **#19672 d'abord** : même classe que #19647, surface large, sécurité. Vérifier qu'aucun client ne lit `path` avant de le retirer du schéma partagé, et regarder aussi le socket. Puis #19673, puis #19648.
2. #19520, second critère : constat sur le serveur avec `sre-infra`, dans la même séance que la mesure des journaux d'accès pour #19471.
3. #19597, #19596, puis #19473, #18668 et #18692 (messages d'exception bruts), #19381, #19253, #19294, #19295, #19255.
4. #18727, #18773, #18729, #18774 ; #18697, #18691, #18728 ; #18629, #17133, #18611, #18600.
5. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 46 — 2026-11-18

- **Base** : `origin/dev` @ `6ccc8482b`, puis fusionnée avec `dev` @ `09fc63152`. La PR du cycle 45 (#19675) était encore ouverte : sa CI était annulée à chaque mise à jour depuis `dev`, puis bloquée en file. Le cliquet de poids (#19684) passe de nouveau sur `dev` (`measure-weight.mjs` EXIT=0, mesuré).
- **Branche** : `claude/determined-volta-5jflwy`, **empilée sur #19675**, parce que les deux cycles écrivent dans le même journal.
- **Objectif** : #19672. Aucune route ni aucun événement socket ne sert plus le chemin disque (`path`) des pistes traduites d'une pièce jointe de message.
- **Livré** (passerelle et schéma partagé) :
  - `messageAttachmentSchema` ne déclare plus `translations.<lang>.path` ni `translatedAudios[].path`. Toutes les routes qui le servent sont fermées par le sérialiseur.
  - `servedAttachmentTranslations` (`services/attachments/`) est le seul endroit qui retire `path`. Son type de sortie ne déclare plus `path`, et un cliquet `tsc` le garantit. Il est appliqué :
    - au socket (`serializeAttachmentForSocket` : `message:new`, `message:edited`, `attachment:updated`, `ready-listener`) ;
    - à `cleanAttachmentsForApi` ;
    - au fil de réponses (`GET /conversations/:id/threads/:messageId`, schéma `additionalProperties: true`) ;
    - aux deux lectures d'administration (projection souveraine, `GET /admin/messages`).
  - La persistance n'a pas changé : `path` reste en base.
- **Rétrocompatibilité** : aucun client ne lit `path` sur une traduction de pièce jointe (vérifié par le spécialiste puis par la QA).
  - iOS : `APIAttachmentTranslation`, `MessageTranslatedAudio`, `TranslatedAudioInfo`.
  - Android : `ApiAttachmentTranslation`, `TranslatedAudioPayload`.
  - Web : aucun accès.
- **Tests** :
  - Rouge du premier commit : `4 failed, 15 passed` ; vert : `19 passed`.
  - B, C et D ont chacun un témoin, rouge puis vert, qui traverse la route par `app.inject`, ou qui appelle directement `cleanAttachmentsForApi`.
  - Sur l'arbre fusionné avec `dev` et #19675, j'ai relancé moi-même les suites security, routes/voice, routes/attachments, threads, admin et serializeAttachmentForSocket : `94 suites, 1223 passed`. `tsc --noEmit` : 0.
  - Échecs préexistants, sans lien avec ce lot : `call-live-frame-events` (plafond d'appel de 6 à 5) et 4 suites d'images (sharp/libvips du conteneur).
- **QA** (`auditeur-adversarial`, deux passages) :
  - Premier passage : défavorable pour fermer l'issue. Le fil de réponses, les deux routes d'administration et `audioPath` sur les transcriptions servaient encore le chemin. Le diff était sain par ailleurs.
  - Second passage : **favorable à la fermeture**, à condition que #19675 soit fusionnée (elle ferme `audioPath`, ce que la QA a vérifié par la vraie route).
  - Mutations B, C1, C2 et D : chacune fait tomber un test (`1 failed, 156 passed`).
  - Réserves : #19702 (retirer `audioPath` à la source, dans les vues audio) ; formes non-carte de `translations` laissées telles quelles (aucun producteur connu) ; médias de post non examinés.

### Cycle suivant : par où reprendre

0. Si #19675 ou la PR de ce cycle ne sont pas fusionnées, les reprendre : fusion à la main quand la CI est verte, #19675 d'abord. Fermer #19647 et #19672 à la main avec leur preuve si `Closes` ne les ferme pas.
1. #19702, petite ; puis #19673, puis #19648. Examiner aussi `PostMedia.translations` (même classe de fuite, hors appels : ouvrir une issue si la fuite existe).
2. #19520, second critère : constat sur le serveur avec `sre-infra`, dans la même séance que la mesure des journaux d'accès pour #19471.
3. #19597, #19596, puis #19473, #18668 et #18692 (messages d'exception bruts), #19381, #19253, #19294, #19295, #19255.
4. #18727, #18773, #18729, #18774 ; #18697, #18691, #18728 ; #18629, #17133, #18611, #18600.
5. Toujours : lire `call_caption_translation_seconds` et `translatorClient` sur le staging, et faire la recette fr↔en de #16613.

## Cycle 47 — 2026-11-18

- **Base** : `origin/dev` @ `2fcb40b94`, puis fusionnée avec `dev` @ `ba1f209bf`. La PR du cycle 46 (#19704, qui contient aussi le cycle 45) attendait sa CI, en file depuis 17:22 ; je n'y ai pas poussé, pour ne pas l'annuler.
- **Branche** : `claude/determined-volta-mn4257`, partie de `dev`. Ses fichiers sont disjoints de ceux de #19704, sauf le journal.
- **Objectif** : #19648 (une traduction vocale sans audio rend `audioUrl` null de bout en bout) et #19596 (horodatages d'un job vocal en ISO 8601 UTC avec `Z`).
- **Livré** :
  - **Traducteur.**
    - `TranslatedAudioVersion.text_only_version` pose `audio_url=None` (`audio_path` reste `""` en interne).
    - `VoiceMessageResponse.audio_url` devient `Optional`. Sans ce changement, `/voice-message` tombait en 500.
    - `utils/served_time.py` : `served_utc()` est le site unique de formatage (forme `toISOString`, millisecondes, `Z`). Il sert `TranslationJob.to_dict()` et `/voice/job`.
    - Les jobs sont créés en `datetime.now(timezone.utc)`. Le nettoyage normalise avant de comparer.
  - **Passerelle.**
    - `AudioTranslateService._saveTranslationResult` et la branche post/story de `MessageTranslationService` **omettent** `url` et `path` sans adresse, comme le chemin message depuis #16340. Avant, ils persistaient `url: ""`.
    - La garde est en vérité : un ancien traducteur qui envoie `""` est traité comme `null`.
  - **Partagé** : `voice-api.ts` déclare `| null` sur `audioUrl`, `audioBase64`, `voiceProfile` et `profileId`.
- **Tests** :
  - **Pytest** :
    - `test_text_only…` : rouge `3 failed, 4 passed`, puis vert `7 passed` ;
    - `test_voice_message_response…` : rouge `1 failed`, puis vert `2 passed` ;
    - `test_job_timestamps…` : rouge `5 failed, 1 passed`, puis vert, et `7 passed` avec le témoin de la QA.
  - **Jest** : `AudioTranslateService` et `MessageTranslationService.audio` sont rouges (`Received value: null`), puis verts.
  - **Relancé par moi sur l'arbre fusionné avec `dev`** :
    - passerelle : `3 suites, 91 passed`, `tsc --noEmit` à 0 ;
    - traducteur : `83 passed` (lot et `test_28`, sous Python 3.13, alors que le projet déclare 3.10).
  - Les échecs du traducteur sont identiques à ceux de `dev` (`18 failed, 37 errors` sur `test_23`, `test_job_webhook_guard`, `test_12`, `test_audio_pipeline_metrics`, `test_audio_url_guard`). Ils viennent de l'environnement local (QA, `git archive`).
- **Rétrocompatibilité** (QA, en lisant chaque lecteur) :
  - Ancienne passerelle face au nouveau traducteur : aucun lecteur n'appelle de méthode sur `audioUrl`. Les lecteurs de `translations[].url` tolèrent `null`, `""` ou l'absence.
  - Aucune boucle de retraduction : la décision « déjà traduit » porte sur la clé de langue.
  - iOS `url: String?`, Android `String? = null`, le web filtre `trim() !== ''`.
  - Les jobs ne vivent qu'en mémoire : aucun `fromisoformat` ne relit `Z` (3.10).
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - Mutations : 5 tuées d'emblée. M4 et G3/G4 survivaient, et sont tuées par ses témoins (`01e798d67`). M5 est équivalente. Retirer le `| null` du type partagé n'est détecté par aucun test (simple typage, `strictNullChecks: false`).
  - Réserves ouvertes en issues : #19734 (piste orpheline quand un texte seul suit une voix, antérieure au lot), #19735 (cache `audio_url` à `""`, témoin de la route `/voice-message`, type `PostAudioService`), #19736 (horodatages de santé et d'analyse).

### Cycle suivant : par où reprendre

0. Fusionner #19704 (cycles 45 et 46) puis la PR de ce cycle quand leur CI est verte (fusion à la main ; la CI des PR était en file depuis des heures). Le journal entre en conflit entre les deux : garder les deux sections, dans l'ordre 46 puis 47. Fermer à la main #19647, #19672, #19648 et #19596 avec leur preuve si `Closes` ne les ferme pas.
1. #19734 (effacement, sécurité), puis #19702, #19673 et #19735.
2. #19520, second critère : constat sur le serveur avec `sre-infra`, dans la même séance que la mesure des journaux d'accès pour #19471.
3. #19597, #19736, puis #19473, #18668 et #18692 (messages d'exception bruts), #19381, #19253, #19294, #19295, #19255.
4. #18727, #18773, #18729, #18774 ; #18697, #18691, #18728 ; #18629, #17133, #18611, #18600.
5. **Recentrer la routine sur les appels eux-mêmes.** Les cycles 42 à 47 ont soldé la dette de la surface vocale de la passerelle. Le prochain lot sans P0 devrait viser la chaîne de traduction en direct (latence mesurée de `call_caption_translation_seconds` sur le staging, recette fr↔en de #16613).

## Cycle 48 — 2026-11-18

- **Base** : `origin/dev` @ `d6f1d3284`. #19704 (cycles 45-46) et #19737 (cycle 47) étaient fusionnées. #19647, #19672, #19648 et #19596 sont fermées.
- **#19742** : fermée sans code. Le témoin `call-live-frame-events` lit déjà `CALL_MAX_PARTICIPANTS` depuis `e1da28c23` (lot #19688). Relancé sur `dev` : `17 passed`.
- **Branche** : `claude/determined-volta-61m0c8`.
- **Objectif** : #19734. Une traduction texte seule qui suit une piste vocale de la même langue garde la référence (`path`/`url`) de cette piste, pour que le fichier s'efface avec la pièce.
- **Livré** (passerelle seule) :
  - `AudioTranslateService._saveTranslationResult` (voix API) fusionne par `mergeTranslationEntries` au lieu de remplacer l'entrée de langue.
  - `PostAudioService.handleAudioTranslationsReady` relit `postMedia.translations` puis fusionne, au lieu de remplacer toute la carte.
  - `mergeTranslationEntries` devient générique (`NoInfer<T>`) : les entrées de post n'ont pas de `createdAt`. Son corps n'a pas changé.
- **Tests** :
  - **Rouge** : voix API `2 failed, 2 passed` ; post `2 failed, 2 passed`. Les deux cas verts dès le départ décrivent ce qui ne doit pas changer.
  - **Vert**, relancé par moi : les 2 témoins et `message-translation` donnent `4 suites, 12 passed`. `tsc --noEmit` : 0.
  - **QA** : 9 suites ciblées `118 passed`, voisines `172 suites, 3023 passed`. Les mutations M1 à M7 sont toutes tuées. La suite complète de la passerelle n'a pas été lancée.
- **Rétrocompatibilité** : la forme servie ne change pas. `audioUrl: ""` (ancien traducteur) compte comme une absence sur les deux chemins.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - #19749 : la branche post/story est un chemin mort. Le traducteur ne renvoie pas `postId`/`postMediaId`, et le résultat retombe sur la voie message. La moitié post du lot garde donc un chemin qui ne s'exécute pas aujourd'hui.
  - #19750 : les pistes traduites d'un `PostMedia` ne s'effacent jamais (`reclaimPostMediaBytes` ne lit pas `translations`), et `path` part brut dans les réponses de post.
  - #19751 : la fusion tombe sur une entrée inscrite non objet, et une piste gardée garde des métadonnées fausses (`durationMs: 0`).

### Cycle suivant : par où reprendre

0. **PR #19753, ouverte et non fusionnée.** La CI est gelée par le porteur depuis le 2026-11-18 à 19:24 : les 25 workflows sont désactivés, et seule la session `v2-meeshy-88` fusionne vers `dev` (consigne sur #19704). Tant que le gel tient, il ne faut ni fusionner, ni lancer de `workflow_dispatch`. Il faut seulement fusionner `origin/dev` dans la branche, rejouer les gardes locales et le dire sur la PR. Après la fusion, vérifier #19734 et relancer les témoins `textOnlyKeepsTrack` sur `dev`.
1. **#19750 et #19749 ensemble** (sécurité : effacement et fuite de `path` sur les posts), puis #19702, #19673, #19735 et #19751.
2. #19520, second critère : constat sur le serveur avec `sre-infra`, dans la même séance que la mesure des journaux d'accès pour #19471.
3. #19597, #19736, puis #19473, #18668 et #18692, #19381, #19253, #19294, #19295, #19255.
4. #18727, #18773, #18729, #18774 ; #18697, #18691, #18728 ; #18629, #17133, #18611, #18600.
5. **Recentrer sur les appels eux-mêmes** dès que la dette d'effacement est soldée : latence de `call_caption_translation_seconds` sur le staging, recette fr↔en de #16613.

## Cycle 49 — 2026-11-19

- **Base** : `origin/dev` @ `d88c406d7`. #19753 (cycle 48) est fusionnée, #19734 fermée. La CI de `dev` tourne de nouveau sur push ; celle des PR reste « skipped », la preuve passe par `workflow_dispatch`.
- **Branche** : `claude/determined-volta-qasy8w`.
- **Objectif** : #19750. Les pistes traduites d'un `PostMedia` s'effacent avec lui, et aucune réponse de post ne sert leur chemin disque (`translations.<lang>.path`).
- **Livré** (passerelle seule) :
  - **Effacement** : `POST_MEDIA_FILE_COLUMNS` et `PostMediaFileRow` portent `translations`. `reclaimMediaRowBytes` efface les `url` rendues par `translationTrackUrls` (`derivedAttachmentFiles.ts` : seulement une adresse de notre stockage, jamais une clé avec `..`, jamais `path`). La garde `Sound` s'applique. Tous les lecteurs répandent les colonnes : expiration des stories, édition, purge de compte, balayage, `DELETE` d'un média.
  - **Sortie** : `servedPostMedia.ts` (`withServedPostMedia`, `withServedCarrierMedia`, `servedMediaRow`) réutilise `servedAttachmentTranslations` (#19672) sur `media[]`, `repostOf`, `comments[]` et `quotedMedia`. Appliqué à `withMentions` (tout le REST des posts), `emitPostToAudience` et `comment:*` (socket), `hoistCommentCarriers` (extrait de `comments.ts`, qui reste sous 1000 lignes), `serveCitedPostMedia` et `GET /admin/posts/:postId`.
  - La persistance n'a pas changé : `path` reste en base.
- **Tests** :
  - Rouge : reclaim `2 failed, 14 passed` ; expiration des stories `1 failed, 15 passed` ; routes + socket `10 failed, 1 passed` ; fiche admin `1 failed, 4 passed` ; `quotedMedia` (réserve R1 de la QA) `5 failed, 8 passed`.
  - Vert, relancé par moi : reclaim + routes + socket `3 suites, 27 passed`, puis après R1 `2 suites, 13 passed`.
  - Spécialiste : `333 suites, 5384 passed` (posts, routes/posts, socketio, lot), `tsc --noEmit` à 0. Échec préexistant sans lien : `gateway-test-file-size-budget` (`calls-routes.test.ts` 2154 → 2175, déjà rouge sur `dev`).
- **Rétrocompatibilité** : aucun client ne lit `path` (iOS `APIAttachmentTranslation`, Android `ApiAttachmentTranslation`, web : aucune lecture). Seule la clé `path` disparaît ; une carte d'une autre forme traverse inchangée.
- **QA** (`auditeur-adversarial`) : favorable avec réserves. Mutations M1 à M14 toutes tuées.
  - R1 (`quotedMedia` fuyait) : corrigée dans le lot (`514e28764`).
  - R2 : l'effacement ne libère encore aucun octet en production, car la voie post enregistre l'`audioUrl` du traducteur (`/outputs/…`) sans écrire de fichier passerelle. Rattachée à #19749.
  - R3 : #19825 (ne viser que les clés sous `translated/`).
  - Non couvert : `Sound.translations` n'a aucun écrivain aujourd'hui.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre (preuve par `workflow_dispatch` de `ci.yml` sur la branche, puis fusion).
1. **#19749** (le résultat ZMQ atteint le post, et la piste s'écrit par `saveTranslatedTrack`) : sans lui, l'effacement de #19750 reste sans effet. Puis #19825.
2. #19702, #19673, #19735, #19751.
3. #19520 (second critère, avec `sre-infra`) et #19471.
4. **Recentrer sur les appels** dès #19749 soldée : latence `call_caption_translation_seconds` sur le staging, recette fr↔en de #16613.

## Cycle 49 bis — 2026-11-19 (session parallèle, PR #19772)

- **Collision** : cette session et la session de la PR qui a fermé #19750 (`8a97db9b90`) ont livré le même lot en parallèle. La version de `dev` est gardée, parce qu'elle projette `path` à la sérialisation (`servedPostMedia.ts`) et non dans le client Prisma. Elle évite ainsi la réserve R2 de cette session : le miroir du seau et les relectures-réécritures restaient aveugles au `path`. Les deux commits de lot de cette session sont annulés (`git revert`) dans la PR, et #19769 et #19770 sont à requalifier, puisqu'elles visaient l'extension Prisma retirée.
- **Ce que la PR #19772 apporte encore à `dev`** : quatre rouges de `dev` révélés par la preuve CI.
  - **`Tests · web`** : la garde `capability-guard.test.ts` relevait `lib/calls/call-network-recovery.ts`, qui écoute `navigator.connection` pour relancer ICE. C'est une exception motivée.
  - **Budget de taille** : `calls-routes.test.ts` passait de 2154 à 2175 lignes (#19778). La suite est scindée en join, retrait et harnais partagé, avec 93 témoins avant comme après. La dette est enregistrée en baisse, de 2154 à 1198.
  - **`ci.yml`** : une reprise d'apt lance `dpkg --configure -a`. Jusqu'ici, le `timeout 300` laissait dpkg interrompu et toutes les reprises échouaient.
  - **Cliquet #4649** : les suites scindées chargent les vrais schémas de réponse.
- **Leçon** : deux sessions de la routine ont tourné en même temps sur le même lot. Le relevé du démarrage (§ 1.1) doit aussi lister les PR ouvertes ou fusionnées dans l'heure qui citent l'issue visée, et pas seulement les branches qui touchent les fichiers.
## Cycle 50 — 2026-11-19

- **Base** : `origin/dev` @ `96f5519cca`, puis fusionnée avec `dev` @ `0da8f615f3` (merge `c7088d4da3`). #19753 (cycle 48) est fusionnée. Le cycle 49 (#19772, effacement des pistes de post et retrait de `path`, branche `claude/determined-volta-98am8h`) avait une session vivante, qui avait poussé 15 min avant ce cycle : **je lui ai cédé la PR** et je n'ai touché aucun de ses fichiers.
- **Branche** : `claude/determined-volta-32m83u`. PR **en brouillon**, non fusionnée (voir les conditions plus bas).
- **Objectif** : #19749. Les traductions vocales d'un post ou d'une story arrivent jusqu'à `PostMedia.translations`.
- **Livré** :
  - **Traducteur** (`zmq_audio_handler.py`) : `audio_process_completed` et `transcription_ready` recopient `postId` et `postMediaId` quand la requête les porte. Pour un message, aucune clé n'est ajoutée.
  - **Passerelle** :
    - `ZmqMessageHandler` relaie les deux champs.
    - Repli pour un ancien traducteur : quand aucune `MessageAttachment` ne porte l'id, la passerelle cherche un `PostMedia` (et passe par `comment.postId` pour un média de commentaire).
    - La branche post est extraite dans `message-translation/postAudioResult.ts`. `MessageTranslationService.ts` passe de 3022 à 2984 lignes.
    - La piste est persistée par `saveTranslatedTrack` sous `translated/post/<postMediaId>_<lang>.<ext>`, que la route de fichiers sert comme l'original d'un post (`not-an-attachment`). Le refus #9588 des pistes de message n'est pas touché.
    - Rien ne s'écrit avant validation : ObjectId, existence du `PostMedia`, cohérence avec le `postId`, langue et extension dans des listes fermées.
- **Tests** :
  - **Pytest**, `test_post_audio_events_carry_post_reference.py` : rouge `2 failed, 2 passed`, puis vert `4 passed`.
  - **Jest**, `postAudioResult.test.ts` :
    - premier passage : rouge `3 failed, 2 passed`, puis vert ;
    - après la QA : rouge `8 failed, 5 passed`, puis `13 passed`. Je l'ai relancé moi-même sur l'arbre fusionné : `13 passed`.
  - Le témoin B1 demande la piste à la vraie `registerFileStreamRoute` : 200, les octets, et le même cache que l'original.
  - Spécialiste, sur l'arbre fusionné : `80 suites` vertes, `1276 passed`, et 1 rouge sans lien avec le lot (`gateway-test-file-size-budget` sur `calls-routes.test.ts`, 2154 → 2175, un fichier identique à `dev`). `tsc` : 0.
- **QA** (`auditeur-adversarial`, deux passages) :
  - Premier passage : **défavorable** (B1, l'adresse rendait 404 ; R2, `postMediaId='../../evil'` écrivait hors de `UPLOAD_PATH`).
  - Second passage : **favorable avec réserves**. Mutations N1, N2, N4 à N6 et N11 à N13 tuées ; N8, N9 et N10 survivent ; N3 et N7 sont équivalentes.

### Conditions de fusion (à tenir au cycle 51, avant tout passage à « prête »)

- **A (élevée, sécurité)** : la clé `translated/post/<postMediaId>_<lang>` se devine (l'id est servi, et un ObjectId est en partie prévisible). L'original est protégé par un UUID, et la route ne juge aucun propriétaire pour les fichiers de post. Correction : reprendre le secret de l'original (le nom de base de son fichier) ou un jeton aléatoire écrit en base. Cela règle aussi E (cache d'un an sur une clé réécrite en place).
- **B** : fusionner #19772 AVANT ce lot. Sans #19772, `path` part brut chez les clients, et les pistes survivent à leur média.
- **C** : avec `audio/mp4` (m4a) ou `audio/flac`, toute l'entrée est écartée, texte compris. Il faut associer `mp4` à `m4a` et dégrader en `textOnly` au lieu d'écarter l'entrée.
- **D** : écrire des témoins pour N9 (transcription nommée incohérente), N8 (choix `||` contre `&&` dans `namesPostAudio`) et N10 (`mpeg` vers `mp3`).
- Issues de suivi ouvertes : #19804 (verrou sur `PostMedia.translations`), #19805 (événements progressifs d'un post), #19806 (langue et extension non validées sur la voie message).

### Cycle suivant : par où reprendre

0. Vérifier si #19772 est fusionnée. Sinon, la laisser à sa session si celle-ci a poussé depuis moins d'une heure ; sinon la reprendre (preuve par `workflow_dispatch` de `ci.yml`, car la CI des PR est en `skipped`).
1. Sur la branche de ce cycle, corriger A, C et D (un spécialiste), passer la QA adversariale sur le diff, fusionner `origin/dev` (qui contiendra #19772), prouver la CI par `workflow_dispatch`, retirer le brouillon et fusionner. Fermer #19749 avec sa preuve.
2. Puis #19702, #19673, #19735, #19751 et #19806.
3. #19520, second critère : constat sur le serveur avec `sre-infra`, dans la même séance que la mesure des journaux d'accès pour #19471.
4. **Recentrer sur les appels eux-mêmes** dès que la dette des pistes de post est soldée : latence de `call_caption_translation_seconds` sur le staging, recette fr↔en de #16613.

## Cycle 51 — 2026-11-19

- **Base** : `origin/dev` @ `d65d51c29`, puis `dev` @ `cd0157b87` fusionnée dans la branche. #19810 (cycle 50, #19749) a été fusionnée dans `dev` alors que ses conditions A, C et D étaient encore ouvertes. Elles sont reprises ici, sous l'issue #19841.
- **Branche** : `claude/determined-volta-evhnjw`.
- **Objectif** : #19841. La voix traduite d'un post privé ne se télécharge plus par une adresse devinable.
- **Livré** (passerelle seule) :
  - **Clé de piste** : `translated/post/<postMediaId>_<lang>_<jeton>.<ext>`, avec un jeton de 128 bits tiré à chaque écriture (`postTranslatedTrack.ts`). Une clé neuve par écriture : le cache d'un an ne fige plus une piste périmée.
  - **Ancienne forme** : `resolveFileRouteVerdict` répond `gone` à toute clé sous `translated/post/` qui n'a pas la forme à jeton. Les routes nue et signée la servent comme un fichier absent (404).
  - **Remplacement** : la piste remplacée de la même langue s'efface après l'écriture, à deux conditions : que la ligne relue ne la référence plus, et que la piste nouvelle ait été écrite. Les écritures d'un même média sont sérialisées dans le processus. Une écriture en base qui échoue efface les fichiers neufs.
  - **Formats** : `mp4` devient `m4a`, `flac` est admis et servi en `audio/flac`. Un format hors liste ramène l'entrée au texte au lieu de l'écarter. Une langue en double n'écrit qu'une piste. Le jeton ne passe plus dans les journaux.
- **Tests** :
  - Rouge : `postAudioResult` `10 failed, 13 passed`. Après l'audit : `4 failed / 40` (course, orphelin, jeton journalisé, `flac`).
  - Vert, relancé par moi sur l'arbre fusionné : `5 suites, 56 passed`. `tsc --noEmit` : 0.
  - Spécialiste : 911 des 916 suites liées sont vertes. Les 5 rouges sont des suites d'images (sharp, HEIF, AVIF), rouges aussi sans le lot.
- **QA** (`auditeur-adversarial`) : favorable avec réserves. R1, R2, R4, R5 et R6 sont corrigées dans le lot, et tous les mutants qu'elles visaient sont tués.
- **Limites** :
  - **Course entre deux instances de passerelle** : pas de version sur `PostMedia`, donc une piste peut encore s'effacer pendant que l'autre instance l'inscrit. Rattachée à #19804.
  - **R3** : je n'ai pas pu vérifier sur staging s'il reste des pistes à l'ancienne forme. Ces pistes rendent 404 jusqu'à leur retraduction, et la purge #19750 les efface toujours.
  - **Événement audio à moitié nommé** : la recherche de repli l'accepte, mais `transcription_ready` le refuse.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, prouver sa CI par `workflow_dispatch` de `ci.yml`, puis la fusionner.
1. #19804 (version ou compare-and-swap sur `PostMedia.translations`, vérifié contre un vrai Mongo), puis #19825 et #19806.
2. **Recentrer sur les appels** : latence de `call_caption_translation_seconds` sur le staging, recette fr↔en de #16613.

## Cycle 52 — 2026-11-19

- **Base** : `origin/dev` @ `3bbd958d2`. #19857 (cycle 51, #19841) est fusionnée. Le travail recentre sur les appels eux-mêmes et sort de la dette des pistes de post.
- **Branche** : `claude/determined-volta-vxgvmw`.
- **Objectif** : #19876, la moitié web de #11932. Le web rapporte, dans `call:analytics`, les gels, la cause de limitation, le MOS et la route élue de chaque appel.
- **Livré** :
  - **MOS, une seule source TS** : `packages/shared/utils/call-mos.ts` (`estimateCallMos`), copie ligne à ligne de `CallMOS.swift`. Le témoin reprend les six cas de `CallMOSTests.swift`.
  - **Lecture des stats** : `apps/web/src/lib/calls/call-analytics-stats.ts` lit chaque relevé de la boucle de qualité, sur le même `getStats` que `readStats` :
    - inbound-rtp vidéo : gels, NACK, PLI ;
    - inbound-rtp audio : tampon de gigue, échantillons masqués ;
    - outbound-rtp vidéo : limitation ;
    - paire élue, prise au transport puis à défaut à la paire nominée : seulement `candidateType`, et `relayProtocol` si `relay`. Ni adresse, ni ufrag, ni URL TURN.
  - **Rapport** : `analyticsPayload` émet chaque champ seulement s'il est mesuré, jamais un 0 inventé.
    - Rien n'appelle `getStats` au raccrochage : le rapport part du dernier relevé.
    - Il garde le dernier relevé de chaque pair, combinés à la fin, pour qu'un pair parti ne soit pas perdu (QA R1).
    - Le tampon de gigue ne compte que les flux qui portent le délai et un compte émis positif (QA R2).
  - **Schéma** : `socketCallAnalyticsSchema` n'est pas modifié, et tous les champs restent optionnels.
- **Tests** :
  - Rouge, puis vert, à chaque étape. Le détail est dans les commits.
  - `bun test src/lib/calls/` → `2439 pass / 0 fail`, et `tsc --noEmit` donne 0.
  - `vitest run utils/call-mos` → `6 passed`.
  - Relancé par moi : `call-analytics*` + `call-quality-loop`, `28 pass` après correction, et MOS `6 passed`.
  - Suite web complète, chez le spécialiste : `34717 pass, 1 fail`. Le rouge, `act-leak-guard.test.ts`, est déjà rouge sans le lot.
- **QA** : favorable avec réserves.
  - R1 et R2 sont corrigées dans le lot.
  - R3 n'est pas corrigée : `readStats`, pour le rtt, prend la paire nominée, et la lecture média prend la paire du transport. C'est mineur.
  - Un témoin de stats hostiles (NaN, Infinity, chaînes, `null`) vérifie que le rapport passe toujours le schéma de la passerelle. Un payload invalide aurait perdu toute la télémétrie de l'appel.
- **Limites** :
  - **Écart avec iOS** : iOS émet certains compteurs à 0 quand une mesure manque, et n'émet pas `candidateType` ni `relayProtocol` (il n'émet que `relayed`). Écart consigné dans le commentaire de #11932.
  - **Non vérifié ici** : les gardes navigateur `check-calls-*.mjs`, faute de Chromium joignable par ces scripts dans ce conteneur.
  - **Non vérifié non plus** : un agrégat non nul sur staging après un appel web réel.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la prouver par `workflow_dispatch` de `ci.yml`, puis la fusionner.
1. Sur staging, un appel web↔web ou web↔iOS, puis `GET /admin/analytics/calls` : `quality.reportingCalls` > 0. C'est le critère qui ferme #19876.
2. Android, moitié restante de #11932 (même MOS, dont la source unique reste `CallMOS.swift` / `call-mos.ts`).
3. #12236 (ancrage de la négociation de l'appelant sur la réponse, iOS et web), puis #16933 (export Prometheus du débordement de la voie rapide des sous-titres).

## Cycle 53 — 2026-11-19

- **Base** : `origin/dev` @ `ebb68519d`, puis `dev` @ `07609bfa9` fusionnée dans la branche (9 commits, aucun sur les chemins du lot).
- **Branche** : `claude/determined-volta-5pzxw0`. **PR** : #19898.
- **Objectif** : #19895, moitié Android de #11932. Android rapporte dans `call:analytics` les gels, la limitation, le MOS et le relais de chaque appel.
- **Livré** (Android seul) :
  - **MOS** : `core/model/.../call/CallMos.kt`, miroir de `CallMOS.swift` et de `call-mos.ts`, qui sont désormais trois copies d'une même formule. Le témoin reprend les six cas iOS.
  - **Lecture des stats** : `CallStatsCollector` projette sept compteurs de plus et deux textes, `relayProtocol` et `qualityLimitationReason`. La projection reste en liste blanche : ni adresse, ni port, ni ufrag, ni URL.
  - **Lecture média** : `CallMediaQuality.read` reprend `readMediaQuality` du web.
    - Chaque somme ne compte que les flux qui portent la mesure. Une mesure absente vaut `null`, jamais 0.
    - Le tampon de gigue ne lit que l'audio dont le compte émis est positif.
    - Du candidat local de la paire élue, seul le type part, et `relayProtocol` seulement s'il est `relay`.
  - **Repli sur la paire nominée** : libwebrtc rend `nominated` en booléen, maintenant lu comme 1/0. Ce repli n'avait jamais fonctionné ; `relayed` en profite aussi.
  - **Ce que l'appel retient** : `CallMediaTally` garde le dernier relevé, la somme des gigues et le décompte des causes de limitation.
    - Chaque champ ne part que s'il est mesuré et fini.
    - Les compteurs sont bornés à 2^53−1, car zod 4 refuse au-delà, vérifié à l'exécution.
    - La cause dominante l'emporte ; à égalité, l'ordre alphabétique tranche.
    - Le MOS est calculé sur les moyennes de l'appel, perte convertie en pourcentage.
  - **Rétrocompatibilité** : aucun champ existant n'a changé, et le schéma serveur non plus.
- **Tests** :
  - Ajoutés : `CallMosTest`, `CallMediaQualityTest` (9), `CallAnalyticsMediaTest` (9), plus un test sur l'échantillonneur et un sur le collecteur. Ils étaient rouges à la compilation avant le code.
  - **Preuve** : `workflow_dispatch` d'`android.yml`, run 44546671378 sur `1c04ffae7`, **success**. `assembleDebug`, `testDebugUnitTest`, kit, Room et gardes sont tous verts.
  - Gradle ne tourne pas dans le conteneur : le plugin AGP est introuvable hors ligne, et `build-artifacts.signal.org` répond 403.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - Le schéma, la vie privée et les appelants (aucun `distinctUntilChanged` touché) ont été vérifiés.
  - Réserves 2 et 3 → #19899 : `averageRtt`, `averagePacketLoss` et `maxPacketLoss` ne sont pas bornés (préexistant, inatteignable aujourd'hui), et le RTT n'est pas lu sur la paire élue.
- **Suivis ouverts** :
  - #19896 : la perte est en fraction sur Android, en pourcentage sur iOS et le web.
  - #19897 : le web ne borne pas les compteurs démesurés.
  - #19899.
- **Limites** :
  - Je n'ai pas vérifié sur un appareil la présence de `freezeCount`, `qualityLimitationReason` et `relayProtocol` dans le libwebrtc embarqué.
  - Il n'y a pas encore de recette staging web↔Android (`reportingCalls` > 0).

### Cycle suivant : par où reprendre

0. Si #19898 n'est pas fusionnée, la reprendre : fusionner `dev`, puis `workflow_dispatch` d'`android.yml`, puis fusionner.
1. #19899 et #19896 (Android, petits), puis #19897 (web).
2. Recette staging de #11932 (`GET /admin/analytics/calls`, `quality.reportingCalls` > 0) : c'est le critère qui ferme #11932.
3. #12236 (ancrage de la négociation de l'appelant), puis #16933 (alerte sur le débordement de la voie rapide des sous-titres).

## Cycle 54 — 2026-11-19

- **Base** : `origin/dev` @ `1c183a31c`. #19898 (cycle 53) est fusionnée. La branche contient la tête de `dev`.
- **Branche** : `claude/determined-volta-9cg0j1`.
- **Objectif** : #19897. Un compteur WebRTC démesuré ne fait plus rejeter tout le rapport `call:analytics` du web.
- **Livré** (`apps/web/src/lib/calls/call-analytics.ts`) :
  - `count` omet un compteur non fini, négatif ou supérieur à `Number.MAX_SAFE_INTEGER` après arrondi. Sont concernés `freezeCount`, `concealedSamples`, `nackCount` et `pliCount` : zod 4 refuse un entier non sûr.
  - `measure` omet `totalFreezesDuration` et `jitterBufferDelay` s'ils sont non finis ou négatifs. Cela couvre le débordement de somme de `combineMediaQuality` (1e308 + 1e308) et celui de `delay*1000/emitted`.
  - Un payload valide reste identique, et le schéma serveur ne change pas.
- **Tests** :
  - Le témoin `call-analytics-hostile-stats.test.ts` reçoit `1e30`, `2^53`, une somme infinie et une division qui déborde. Il était rouge avant le correctif (`safeParse().success` à `false`), vert après.
  - La borne incluse `MAX_SAFE_INTEGER` est bien émise.
  - `bun test src/lib/calls/` : `2440 pass / 0 fail`. `tsc --noEmit` : 0.
  - Relancé par moi : `bun test src/lib/calls/call-analytics`, `29 pass / 0 fail`.
- **QA** : favorable avec réserves. Les réserves sont préexistantes et le diff ne les aggrave pas. Elles sont versées dans **#19911** :
  - une perte de paquets négative (RFC 3550, paquets dupliqués, scénario réaliste) fait rejeter tout le rapport ;
  - un RTT de `1e306` aussi ;
  - `codec` n'est pas coupé à 50 caractères.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : `workflow_dispatch` de `ci.yml`, puis la fusionner.
1. **#19911** (web, réaliste : la perte négative perd toute la télémétrie de l'appel). Vérifier aussi iOS et Android.
2. #19899 et #19896 (Android, petits).
3. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.

## Cycle 55 — 2026-11-19

- **Base** : `origin/dev` @ `76169fde8`. #19912 (cycle 54) est fusionnée.
- **Branche** : `claude/determined-volta-s7xm21`.
- **Objectif** : #19911. Une perte négative, un RTT démesuré, une somme qui déborde ou un codec trop long ne font plus rejeter tout le rapport `call:analytics` du web.
- **Livré** :
  - **`call-quality.ts`** (`positive` = fini et > 0, sinon 0) :
    - `readStats` : les sommes, le RTT et la gigue passent par `milliseconds`/`positive`. Un RTT de 1e306 ou négatif compte comme non mesuré, comme `numberOf`.
    - `peerRate` : le delta est ≥ 0 dès le premier relevé (RFC 3550, doublons). Perte et débits sont finis et ≥ 0.
  - **`call-analytics.ts`** : `averageRtt`, `averagePacketLoss` et `maxPacketLoss` sont neutralisés s'ils sont non finis ou négatifs. Le codec est coupé à 50 caractères.
  - Pour des stats valides, les valeurs sont identiques. Le schéma serveur ne change pas.
- **Tests** :
  - `call-analytics-hostile-stats.test.ts` : 9 cas ajoutés, dont les témoins pour une perte négative au premier relevé et au suivant, un RTT de 1e306 ou négatif, un codec de 80 caractères, des sommes à `Number.MAX_VALUE` et deux flux à `packetsLost: 1e308`. Le `qualityReport` est validé contre `socketQualityReportSchema`.
  - **Rouge avant** : la QA a remis le code de `dev` sous le nouveau témoin, avec 6 tests en échec. Le cas de débordement était rouge seul, avant son correctif.
  - **Vert après** : `bun test src/lib/calls/` donne **2449 pass / 0 fail**. Les composants qualité et l'admin analytics passent aussi, 274 pass. `tsc --noEmit` donne 0.
  - Relancé par moi : le témoin, 13 pass / 0 fail.
- **QA** : favorable avec réserves. La seule réserve, NaN quand une somme déborde, est corrigée dans le même lot (`bedad6ffa`).
- **Miroirs** :
  - iOS : ouvert **#19933**. Il porte le RTT non borné, les moyennes non gardées, un `Int(Double)` qui peut planter et le codec non coupé.
  - Android : complément posté sur **#19899**, pour le RTT et la gigue non bornés (`CallStats.kt:168,207`).
- **Limites** : un lien qui ne rapporterait que des RTT aberrants paraîtrait sain sur cette mesure. C'est un choix assumé : une valeur absurde compte comme non mesurée.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée, la reprendre : fusionner `dev`, puis `workflow_dispatch` de `ci.yml`, puis la fusionner.
1. **#19933** (iOS, le seul risque de plantage), puis #19899 et #19896 (Android).
2. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.

## Cycle 56 — 2026-11-20

- **Base** : `origin/dev` @ `c0784d9c3`.
- **Branche** : `claude/determined-volta-88j55a`. **PR** : #19952, fusionnée dans `dev` par le commit `4eca9175b`.
- **Reprise du cycle 55** : #19934 (#19911, web) attendait des runners.
  - Le run `ci.yml` 44619713699 sur `3aa20bafe` est vert (Verdict CI success).
  - `dev` @ `b66be57f7` a ensuite été fusionné dans sa branche, puis tout a été rejoué par moi sur l'arbre fusionné :
    - `bun test src/lib/calls/` : 0 fail ;
    - `tsc` : 0 ;
    - build ;
    - `measure-weight` : sortie 0, `call_engine` à 16 Ko pour un plafond de 16 Ko.
  - #19934 est fusionnée dans le même mouvement que ce journal.
- **Objectif** : #19896 et #19899 (Android). Le rapport `call:analytics` porte la perte en pourcentage, ne contient jamais de valeur absurde, et lit le RTT sur la paire élue.
- **Livré** :
  - **`CallAnalytics.fields()`** :
    - `averagePacketLoss` et `maxPacketLoss` sont en pourcentage, et restent en fraction en interne.
    - Le MOS lit la perte une seule fois en pourcentage, et sa valeur ne change pas.
    - Les valeurs sont neutralisées à l'entrée de `plusSample` : une valeur non finie ou négative vaut 0, et une perte au-delà de 1 vaut 1. Elles sont ensuite bornées à la sortie (`measured`).
  - **`CallStats.reduce`** : le RTT et `availableOutgoingBitrate` sont lus sur `selectedCandidatePair` (transport, puis paire nominée). À défaut, l'ancien repli s'applique.
  - **Rétrocompatibilité** : le serveur ne change pas. Les anciens builds Android émettent une fraction jusqu'à leur mise à jour, et le payload ne porte pas de version, donc il n'y a pas de renormalisation. La décision est dans #19896.
- **Tests** :
  - Les témoins `CallAnalyticsTest`, `CallAnalyticsHostileSampleTest` (6) et `CallStatsTest` (4) étaient rouges sur `dev`.
  - **Preuve** : `workflow_dispatch` d'`android.yml`, run 44640749272 sur `20e5c0484`, **success**.
  - Relancé par moi sur l'arbre fusionné avec `dev` `5c5983e75` (`dev` n'a touché aucun fichier Android) : `jvm-check -PjvmCheckModelOnly` `call.*`, 2242 tests, 0 échec.
  - **Nouveau outil** : `./apps/android/meeshy.sh jvm-check -PjvmCheckModelOnly` compile `:core:model` dans le conteneur, sans `libsignal`. C'est la première fois qu'un test Kotlin tourne ici.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - Les mutants suivants sont tués : neutralisation d'entrée, `measured`, plafond, unité, dernière paire pour le RTT et le débit, double ×100.
  - R1 (KDoc par version plutôt que par date, décision écrite dans l'issue) et R2 (témoin à deux échantillons, qui tue m9 et m10) sont corrigées.
  - R4 (faible) part dans #19953.
- **Limites** :
  - Je n'ai pas vérifié sur appareil la présence de l'entrée `transport` dans le libwebrtc embarqué.
  - L'agrégat admin `avgPacketLoss` est biaisé vers le bas pendant la transition des versions Android.
  - Les champs `Status` du projet ne sont pas posés : GraphQL est refusé depuis ces sessions.

### Cycle suivant : par où reprendre

0. Vérifier que #19934 est bien dans `dev` et que #19911 est fermée.
1. #19933, miroir iOS de #19911 : RTT non fini, `Int(Double)` qui peut planter, codec plus long que 50 caractères. Ce lot touche `Features/Call/Services`, à coordonner avec la routine iOS. La preuve se fait par `workflow_dispatch` d'`ios.yml`.
2. #19953 (Android, petit).
3. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.

## Cycle 57 — 2026-11-20

- **Base** : `origin/dev` @ `349742d45`. #19934 (#19911, web) est bien dans `dev` (`72b4b5ede`) et #19911 est fermée.
- **Branche** : `claude/determined-volta-pm7x97`. **PR** : #19968 vers `dev`.
- **Objectif** : #19933, miroir iOS de #19911. Une stat WebRTC aberrante ne fait plus planter l'app et ne fait plus refuser tout le `call:analytics` par la passerelle.
- **Livré** :
  - **`CallStatValue`** (`WebRTC/CallStats.swift`) :
    - `measured` : une valeur non finie ou ≤ 0 vaut 0.
    - `count` : une valeur non finie, négative ou au-delà de 2^53−1 vaut 0. C'est la sémantique du web, et zod 4 refuse tout entier au-delà de `MAX_SAFE_INTEGER`.
    - `sum` : l'addition sature à 2^53−1.
  - **`CallStats.reduce`** et **`CallMediaQuality.reduce`** n'ont plus aucun `Int(Double)` brut, alors qu'un NaN, l'infini ou une valeur hors de `Int` faisait planter.
  - **`CallAnalyticsRecorder`** borne chaque relevé et chaque moyenne, et coupe le codec à 50 unités UTF-16.
  - **`WebRTCService.intervalLossRatio`** n'est plus `private`, pour qu'un test l'atteigne, et il ne déborde plus.
  - Pour des stats valides, rien ne change. Le serveur ne change pas.
- **Tests** :
  - 13 témoins dans `CallManagerAnalyticsRecorderTests`.
  - **Rouge avant** : par raisonnement seulement, car le conteneur n'a ni Xcode ni `swift`. La QA a contre-vérifié chaque témoin.
  - **Vert après** : `workflow_dispatch` d'`ios.yml` (suites d'appel ciblées), run 44663094577 sur `4db3545a1`.
  - Gardes `house_rules`, `cohesion` et `test_registration` : 0.
- **QA** : favorable avec réserves.
  - R1 : plafonner à `Int.max` déplaçait le plantage vers `intervalLossRatio`, et la passerelle refusait le rapport. Corrigée dans `4db3545a1`.
  - R2 : une horloge qui recule rend `qualitySeconds` négatif. Défaut antérieur au lot, versé dans **#19967**.
- **Limites** : rien n'a tourné sur un appareil. `framesPerSecond` et `audioLevel` ne sont pas bornés, mais ils ne partent pas dans `call:analytics`.

### Cycle suivant : par où reprendre

0. Si #19968 n'est pas fusionnée, la reprendre :
   - lire le run `ios.yml` (relancer un `workflow_dispatch` si besoin) ;
   - fusionner `dev` dans la branche ;
   - fusionner la PR.
1. #19967 (iOS, petit ; vérifier aussi le web et Android), puis #19953 (Android).
2. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.

## Cycle 58 — 2026-11-20

- **Base** : `origin/dev` @ `378653837`. #19968 (#19933, iOS) est fusionnée.
- **Branche** : `claude/determined-volta-ar0goh`.
- **Objectif** : #19967. Une horloge murale qui recule pendant un appel iOS ne fait plus sortir `qualityDistribution` de [0 ; 1], donc la passerelle ne rejette plus le `call:analytics`.
- **Livré** :
  - `CallAnalyticsRecorder.recordSample` : l'intervalle entre deux relevés passe par `CallStatValue.measured`. Un intervalle négatif ou non fini compte pour 0.
  - `CallReliabilityPolicy.qualityDistribution` : chaque cumul est neutralisé avant la somme, en défense en profondeur. Un NaN ne fait plus retomber sur « 100 % excellent ».
  - Pour des relevés normaux, les valeurs sont identiques et la forme du payload aussi. Le serveur ne change pas.
- **Miroirs** : le web et Android calculent la distribution par nombre d'échantillons, sans horloge. Ils ne sont donc pas concernés par ce défaut.
- **Tests** :
  - 3 témoins dans `CallManagerAnalyticsRecorderTests` :
    - recul seul ;
    - recul après un intervalle positif (excellent = 2,5 sur `dev`) ;
    - cumuls négatifs, NaN ou ±∞.
  - Rouge avant : par calcul seulement, car le conteneur n'a pas Swift. La QA a recalculé chaque valeur de son côté.
  - Vert après : `workflow_dispatch` d'`ios.yml`, run 44682140412 sur `552a32c50`.
  - Gardes `house_rules`, `cohesion` et `test_registration` : 0.
- **QA** : favorable avec réserves. Les réserves sont toutes antérieures au lot :
  - (a) `CallLiveClock` peut produire une `durationSeconds` négative, ce qui fait rejeter TOUT le rapport (zod `nonnegative`) ;
  - (b) `setupTimeMs` peut être négatif et se confondre avec la sentinelle -1.
  - Les deux sont versées dans **#19984**.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée :
   - lire le run `ios.yml` 44682140412 ;
   - fusionner `dev` dans la branche ;
   - fusionner la PR.
1. **#19984** (iOS, perte de tout le rapport). Poser une horloge monotone et vérifier `setupTimeMs` sur Android. Puis #19953 (Android).
2. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.

## Cycle 59 — 2026-11-20

- **Base** : `origin/dev` @ `352b47b00`. #19967 (cycle 58) est fusionnée et fermée.
- **Branche** : `claude/determined-volta-xpw93s`.
- **Objectif** : #19984. Une horloge murale qui recule ne rend plus de `durationSeconds` ni de `setupTimeMs` négatifs. La passerelle cesse donc de rejeter tout le `call:analytics`.
- **Livré** :
  - iOS :
    - `CallReliabilityPolicy.callSetupMetrics` passe par `CallStatValue.count`. -1 signifie seulement qu'une ancre manque ; sinon la valeur est ≥ 0, et un NaN ne fait plus planter.
    - `CallReliabilityPolicy.elapsedSeconds(since:now:)` (plancher 0) sert au chrono de `CallLiveClock`.
    - `CallAnalyticsRecorder.payload` borne aussi `durationSeconds`.
  - Android : `CallAnalytics.wireFields` plancher `setupTimeMs` (-1 si jamais connecté) et `durationSeconds` à 0.
  - Le web bornait déjà ces deux champs. Les valeurs normales et la forme du payload ne changent pas, ni le serveur.
- **Tests** :
  - iOS : 5 témoins dans `CallManagerAnalyticsRecorderTests`, dont 3 rouges avant (-3000/-5000, -3600, et une fonction absente sur dev).
  - Android : 2 témoins dans `CallAnalyticsTest`, rouges avant (-3000, -3).
  - Le rouge est établi par calcul, recalculé par la QA de son côté.
  - Gardes iOS `house_rules`, `cohesion`, `test_registration` et accent : 0.
  - CI : `ios.yml` run 44704338560 (`only_testing=CallManagerAnalyticsRecorderTests`) et `android.yml` run 44704342952. Leur résultat est consigné dans la PR et dans l'issue.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - R1 : le câblage de `CallLiveClock` n'a pas de témoin.
  - R2 : la cause racine est l'horloge murale. Le rapport redevient valide, pas juste.
  - R1 et R2 sont versées dans **#20010** (horloge monotone sur iOS et Android).
  - R3 : deux témoins font doublon avec `CallSetupMetricsTests`. C'est mineur.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée :
   - lire les runs 44704338560 et 44704342952 ;
   - fusionner `dev` dans la branche ;
   - fusionner la PR.
1. **#20010** (horloge monotone, iOS et Android ; à coordonner avec la routine iOS), puis #19953 (Android).
2. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.

## Cycle 60 — 2026-11-20

- **Base** : `origin/dev` @ `fe201f6d2`. #20011 (#19984, cycle 59) est fusionnée et #19984 est fermée.
- **Branche** : `claude/determined-volta-x3d318`.
- **Objectif** : #20010. La durée d'un appel et ses délais de mise en place restent justes quand l'horloge murale saute, sur iOS et sur Android.
- **Livré** :
  - Android :
    - `CallClock.elapsedMs()` a pour défaut `nowMs()`, ce qui garde les 17 faux de test intacts. En production, c'est `SystemClock.elapsedRealtime()`.
    - `CallAnalyticsController` ancre le début et la première connexion sur cette horloge, donc `setupTimeMs` est monotone.
    - `nowMs()` ne change pas : la notification en cours a besoin d'une date murale pour `setWhen`.
    - La durée (`elapsedSeconds`, comptée par le ticker) ne dépendait pas de l'horloge murale.
  - iOS :
    - `CallLiveClock` reçoit une horloge monotone injectée, `ContinuousClock` en production. Contrairement à `systemUptime`, elle compte pendant la veille.
    - Le chrono et `durationSeconds` lisent `elapsedDuration`, qui est ancrée à la première connexion à côté de `callStartDate = Date()`.
    - `callInitiatedUptime`, `negotiationStartUptime` et `connectedUptime` remplacent les `Date` d'analytique.
    - `callSetupMetrics` et `elapsedSeconds` prennent des instants monotones.
    - `callStartDate` reste l'ancre d'affichage (sous-titres, Live Activity, historique).
  - La forme du payload et le serveur ne changent pas.
- **Tests** :
  - Android : `CallAnalyticsSetupTimeTest`. L'horloge murale recule d'une heure et la monotone avance de 1500 ms ; le test attend `setupTimeMs` = 1500, alors que `dev` donne 0, ramené par le plancher.
  - iOS : `CallLiveClockTests`, 4 tests de comportement et une garde de câblage. Les tests `callSetupMetrics` et du recorder sont passés aux instants monotones.
  - Rouge avant : par calcul et par compilation (API absente), car le conteneur n'a ni Swift ni Gradle complet.
  - Gardes iOS (`house_rules`, `cohesion`, `test_registration`, accent) : 0, rejouées par la QA.
  - CI : `ios.yml` run 44756504006 (`only_testing` : suites d'appel) et `android.yml` run 44756511442. Leur résultat est dans la PR.
- **QA** (`auditeur-adversarial`) : favorable avec réserves, versées dans **#20069** :
  - (moyenne) `qualityDistribution` iOS reste sur `lastQualityDate: Date` ;
  - (faible) le câblage de la connexion n'est tenu que par une garde de texte.
- **Limites** : rien n'a été vérifié sur appareil, ni la veille profonde ni un réglage manuel de l'heure en plein appel. `CallToastBus`, `CallReliabilityMonitor` et `CallCaptureViewModel` (Android) mesurent encore des délais sur l'horloge murale ; leur impact est faible (anti-doublon, watchdog).

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée :
   - lire les runs 44756504006 et 44756511442, et relancer un `workflow_dispatch` s'ils ont été annulés ;
   - fusionner `dev` dans la branche ;
   - fusionner la PR.
1. #20069 (iOS : répartition de qualité monotone, et témoin de comportement de l'ancrage), puis #19953 (Android).
2. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.

## Cycle 61 — 2026-11-20

- **Base** : `origin/dev` @ `34ceac63e`, puis `903bba6bc` fusionnée dans la branche. #20070 (#20010, cycle 60) est fusionnée.
- **Branche** : `claude/determined-volta-pdn1ri`. **PR** : #20090.
- **Objectif** : #20069. La répartition de qualité iOS (`qualityDistribution`) se mesure sur l'horloge monotone, et l'ancrage à la connexion a un test de comportement.
- **Livré** (iOS seulement) :
  - `CallAnalyticsRecorder.recordSample(at: TimeInterval)` : `lastQualityUptime` remplace `lastQualityDate`. Le site d'appel (`CallManager+WebRTCDelegate`) passe `liveClock.monotonicNow`.
  - `payload(uptime:)` replie la fenêtre ouverte sur la même horloge (`CallManager+Teardown`). `CallReliabilityPolicy.qualityDistribution` prend des instants monotones.
  - `CallAnalyticsRecorder.anchorConnection(on:)` extrait l'ancrage. Elle est appelée par `resetCallClockIfNeeded`.
  - Le payload, le serveur, le web et Android ne changent pas. Les valeurs ne changent pas non plus quand l'horloge ne saute pas.
- **Tests** :
  - 2 témoins dans `CallManagerAnalyticsRecorderTests`. Le premier attend 2 s, alors que dev donnait 3602 s. Le second attend 0,5/0,5, alors que dev donnait 0,00055/0,99945.
  - 2 témoins d'ancrage dans `CallLiveClockTests`, avec une horloge monotone injectée.
  - Rouge : par calcul et par compilation, l'API étant absente sur dev. Le conteneur n'a pas Swift.
  - Vert : `workflow_dispatch` d'`ios.yml`, ciblé sur les suites d'appel. Le résultat est dans la PR.
  - Gardes `house_rules`, `cohesion`, `test_registration` et accent : 0.
- **QA** (`auditeur-adversarial`) : favorable avec réserves, toutes faibles.
  - R1 : l'assertion sur l'horloge murale des témoins ne pouvait pas tomber. Elle est retirée : ces témoins éprouvent la soustraction, et c'est le type `TimeInterval`, ajouté à la garde de texte, qui interdit `Date()`.
  - R2 : le câblage du site `resetCallClockIfNeeded` reste tenu par la garde de texte, parce que `CallManager` a un init privé.
  - R3 : `dev` est fusionnée dans la branche.
- **Limites** : rien n'a été vérifié sur appareil. `at: Date().timeIntervalSince1970` compilerait encore ; seule la garde de texte le refuse.

### Cycle suivant : par où reprendre

0. Si #20090 n'est pas fusionnée :
   - lire son run `ios.yml` ;
   - fusionner `dev` dans la branche ;
   - fusionner la PR.
1. #19953 (Android).
2. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.
3. Dette d'horloge murale de faible impact, côté Android : `CallToastBus`, `CallReliabilityMonitor`, `CallCaptureViewModel` (cf. cycle 60). Ouvrir une issue si elle n'existe pas.

## Cycle 62 — 2026-11-20

- **Base** : `origin/dev` @ `9230cda94`. #20090 (#20069, cycle 61) est fusionnée.
- **Branche** : `claude/determined-volta-ra7rtt`. **PR** : #20097.
- **Objectif** : #19953. Sur Android, `CallStats.selectedCandidatePair` ne rend qu'une `candidate-pair`. Quand l'id du transport désigne autre chose, elle retombe sur la paire nominée, et `reduce`, `relayedRoute` et `CallMediaQuality` élisent la même paire.
- **Livré** (Android, `core/model`) :
  - `selectedCandidatePair` ne cherche l'id que parmi les `candidate-pair`.
  - Le `takeIf` de `reduce` est retiré.
  - La forme des données et le payload ne changent pas.
- **Tests** : 4 témoins dans `CallLiveStatsLawsTest`. Avec un id qui désigne un candidat :
  - sur dev, `reduce` donnait un RTT de 20 ms (la dernière paire) et `relayedRoute` rendait `null` ;
  - désormais, le RTT vaut 300 ms (la paire nominée) et la route est relayée.

  Le rouge est établi par raisonnement, faute de Gradle dans le conteneur. Le vert vient d'`android.yml`, run 44812921771 (`workflow_dispatch`).
  - **Mise à jour** : le run 44812921771 a été annulé et remplacé par le run **44813228587** (`workflow_dispatch`, tête `19a4ce682`). Il est **vert** : graphe des modules, jetons, chaînes et routes générés, puis `assembleDebug` et `testDebugUnitTest`.
  - Le contrôle local (`meeshy.sh jvm-check`) n'a pas pu tourner : le proxy refuse `build-artifacts.signal.org` (`libsignal-client`).
- **QA** (`general-purpose`, sur le diff) : favorable avec réserves.
  - R1 (traitée) : il manquait un témoin pour `CallMediaQuality`. L'assertion `media.candidateType == "relay"` a été ajoutée ; sur dev, elle rendait null.
  - R2 : les témoins « id absent » et « vraie paire non nominée » protègent contre une régression. Ils passaient déjà sur dev. Seuls les deux témoins `L9` prouvent le correctif.
  - R3 : le miroir iOS (`CallStats.swift:220-231`, `reduce` l.261) a le même défaut, et il lui manque en plus l'élection de #19899. Ouverte en **#20098**.
- **Limites** : rien n'a été vérifié sur appareil. Le cas corrigé ne se produit pas avec libwebrtc tel qu'il est aujourd'hui.

### Cycle suivant : par où reprendre

0. Si #20097 n'est pas fusionnée : fusionner `dev` dans la branche, puis fusionner la PR (le run 44813228587 est vert).
1. **#20098** : élection de la paire ICE sur iOS, à faire en parité avec Android. Coordonner avec la routine iOS ; le lot ne touche pas `Views/`.
2. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.
3. Dette d'horloge murale côté Android, d'impact faible : `CallToastBus`, `CallReliabilityMonitor`, `CallCaptureViewModel`. Ouvrir une issue si elle n'existe pas.

## Cycle 63 — 2026-11-20

- **Base** : `origin/dev` @ `dd00ea14d`. #20097 (#19953, cycle 62) est fusionnée.
- **Branche** : `claude/determined-volta-3ip0d1`.
- **Objectif** : #20098. Sur iOS, le RTT, le débit sortant disponible et la route d'un appel se lisent sur la même paire ICE élue, comme sur Android (#19899, #19953).
- **Livré** (iOS seulement, `Features/Call/Services/WebRTC/CallStats.swift`) :
  - `CallStats.selectedCandidatePair(in:)` ne rend qu'une `candidate-pair` : celle que désigne l'id du transport, sinon la paire nominée réussie, sinon `nil`.
  - `relayedRoute` passe par elle. `byId` garde la dernière entrée en cas d'id dupliqué, comme Android.
  - `reduce` lit le RTT et le débit sur la paire élue. Sans paire élue, ou si elle n'a pas le champ, la dernière `candidate-pair` qui le porte gagne, comme Android. `CallStatValue` assainit toujours les valeurs aberrantes.
  - Rien ne change quand l'id du transport désigne une paire, ni quand il n'y a qu'une paire, ce qui est le cas de toutes les fixtures existantes.
  - Ni `Views/`, ni le payload, ni Android, ni le web, ni le serveur ne changent.
- **Tests** : 6 témoins dans `CallStatsRelayedRouteTests` (`CallQualityNetworkContextTests.swift`).
  - 4 tombent sur dev :
    - un id qui désigne un candidat donnait une route `nil` et un RTT de 400 ms, celui de la sonde ; on attend une route relayée et 50 ms ;
    - un id absent donnait un RTT de 400 ms, on attend 50 ms ;
    - une vraie paire non nominée donnait un RTT de 300 ms, on attend 80 ms ;
    - une sonde listée en dernier donnait 400 ms et 100 kb/s, on attend 50 ms et 900 kb/s.
  - Les 2 autres sont des non-régressions.
  - Rouge : par raisonnement et par compilation (API absente sur dev). Le conteneur n'a pas Swift.
  - Gardes `house_rules`, `cohesion`, `test_registration` et accent : 0, rejouées par la QA.
  - CI : `ios.yml` run 44838398412 (`workflow_dispatch`, suites d'appel). Le résultat est dans la PR.
- **QA** (`auditeur-adversarial`) : favorable avec réserves, toutes faibles.
  - R1 : le rouge du commit de test est d'abord un échec de compilation.
  - R2 : l'élection dépend de l'ordre des entrées, qui suit le hachage d'un `Dictionary` sur iOS. Versée dans **#20121** (iOS et Android).
  - R3 : le passage de `byId` à la dernière entrée n'a pas de témoin. Il est sans effet réel, puisqu'un dictionnaire source n'a jamais deux fois le même id.
  - R4 : Android n'assainit pas un RTT NaN ou négatif. Le défaut est antérieur au lot ; versé dans **#20122**.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée :
   - lire le run 44838398412, et relancer un `workflow_dispatch` s'il a été annulé ;
   - fusionner `dev` dans la branche ;
   - fusionner la PR.
1. **#20122** : assainir les valeurs aberrantes sur Android. Le lot est petit, Android seulement, prouvé par `android.yml`.
2. **#20121** : rendre l'élection indépendante de l'ordre des entrées, sur iOS et Android.
3. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.
4. Dette d'horloge murale côté Android, d'impact faible : `CallToastBus`, `CallReliabilityMonitor`, `CallCaptureViewModel`. Ouvrir une issue si elle n'existe pas.

## Cycle 64 — 2026-11-21

- **Base** : `origin/dev` @ `feab8d070`. #20123 (#20098, cycle 63) est fusionnée.
- **Branche** : `claude/determined-volta-3gsw8y`.
- **Objectif** : #20122. Sur Android, un RTT, une gigue, un débit ou un compteur aberrants (NaN, ±infini, négatif) se lisent 0 dans `CallStats`, comme sur iOS (#19933), et les cumuls ne débordent plus.
- **Livré** (Android, `core/model`) :
  - `CallStatValue` (nouveau) : `measured` (fini et > 0, sinon 0), `count` et `sum` (cumul en Long, plafonné à `Int.MAX_VALUE`).
  - **Écart voulu avec iOS** : `count` SATURE à `Int.MAX_VALUE` une valeur finie au-delà de la borne, au lieu de rendre 0. Sur Android, la borne est une limite de représentation (`Int` 32 bits), pas une borne de vraisemblance. Un flux vidéo franchit 2^31 octets en moins de 2 h, et rendre 0 aurait fait reculer les cumuls (réserve QA 1).
  - `CallStats.reduce` : le RTT et la gigue passent par `measured`, le débit et les compteurs rtp par `count`, et chaque cumul par `sum`. Une gigue non finie ou négative est exclue de la moyenne, comme sur iOS.
  - `intervalQualitySample` : le dénominateur du ratio de perte se calcule en Double, il ne déborde plus.
  - Les valeurs normales, la forme de `CallStats` et le payload ne changent pas. `CallMediaQuality` garde son `measured` à `null` (#19895, autre loi).
- **Tests** : `CallStatValueTest`, 13 témoins.
  - Sur le `reduce` de dev, 8 tombent : un RTT NaN, -5 ou infini restait tel quel ; une gigue de -10 passait ; la moyenne de gigue valait NaN ; `packetsLost` négatif faisait baisser la somme ; une somme de 2e9 + 2e9 débordait à -294967296 ; le ratio de perte valait 0.0 au lieu de 0.5.
  - 3 tombent sur la première correction : le témoin de monotonie de la QA (`bandwidth` passait de 2,14e9 à 4e7) et les deux `count(3e9)`.
  - Vert local : `meeshy.sh jvm-check -PjvmCheckModelOnly --rerun-tasks` donne 19 257 tests, 0 échec. Rejoué par la QA.
  - CI : `android.yml` en `workflow_dispatch` sur la tête `58864f209`. Le résultat est dans la PR.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - R1 (moyenne, traitée) : un compteur d'octets au-delà de 2^31 retombait à 0. Il sature désormais.
  - R2 (faible) : `CallMediaQuality` garde un `measured` à part, voulu par #19895.
- **Découvert** : **#20132**. Les compteurs d'octets Android sont des `Int` et plafonnent à environ 2,1 Go cumulés ; ils doivent passer en `Long`, borne 2^53 − 1.
- **Outillage** : `./meeshy.sh jvm-check -PjvmCheckModelOnly --rerun-tasks` fait tourner `:core:model` dans le conteneur malgré le proxy (le mode normal bute sur libsignal). Sans `--rerun-tasks`, la tâche reste UP-TO-DATE.
- **Limites** : rien n'a été vérifié sur appareil ni sur un vrai `getStats` libwebrtc.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée :
   - lire son run `android.yml`, et relancer un `workflow_dispatch` s'il a été annulé ;
   - fusionner `dev` dans la branche ;
   - fusionner la PR.
1. **#20132** : les compteurs d'octets en Long sur Android. Le lot est petit et se prouve en local avec `jvm-check -PjvmCheckModelOnly`, puis par `android.yml`.
2. **#20121** : rendre l'élection ICE indépendante de l'ordre des entrées, sur iOS et Android.
3. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.
4. #20043 : la dette d'horloge murale côté Android.

## Cycle 65 — 2026-11-21

- **Base** : `origin/dev` @ `ed391159a`. #20133 (#20122, cycle 64) est fusionnée.
- **Branche** : `claude/determined-volta-0fahcl`.
- **Objectif** : #20132. Sur Android, les quatre compteurs d'octets d'un appel se comptent en `Long`, au-delà de 2 Go, avec la borne 2^53 − 1 d'iOS.
- **Livré** (Android : `core/model` et `feature/calls`) :
  - `CallStats` : `bandwidth`, `bytesReceived`, `inboundAudioBytes` et `inboundVideoBytes` sont des `Long`. Les compteurs de paquets et `availableOutgoingBitrateBps` restent des `Int` qui saturent (#20122).
  - `CallStatValue` reçoit `MAX_SAFE_BYTES = 2^53 − 1`, `bytes(Double)`, `bytes(Long)`, `sumBytes` et `storedBytes`.
    - Comme sur iOS, une lecture au-delà de la borne vaut 0 : c'est une borne de vraisemblance, environ neuf siècles à 2,5 Mb/s.
    - La somme de plusieurs flux sature à la borne.
  - `toPersistedStats` ne ramène plus les octets à un `Int`, et `WebRtcCallQualitySampler` n'a plus de conversions.
  - **Rétrocompatibilité sur l'appareil** : `CallQualitySummaryStore` écrit sous de nouvelles clés `Long`, `bytes_sent_long` et `bytes_received_long`.
    - Un résumé écrit avant la mise à jour se relit par les anciennes clés `Int`, `bandwidth` et `bytes_received` (`storedBytes`).
    - Garder le même nom de clé en `Long` aurait levé une `ClassCastException`.
    - En cas de retour arrière, le dernier résumé affiche 0 octet, sans crash.
  - Le payload vers la passerelle ne change pas : `CallQuality.kt` portait déjà des `Long`.
- **Tests** : `CallStatValueTest` passe à 21 témoins ; on en ajoute dans `CallPersistedQualitySummaryTest`, et dans `CallQualitySummaryStoreTest`, que seule la CI exécute (aller-retour à 3e9 et 5e9, relecture des anciennes clés).
  - Rouge : 22 erreurs de compilation, l'API étant absente sur dev. Les champs `Int` comparés à des `Long` échouent aussi.
  - Vert local : `jvm-check -PjvmCheckModelOnly --rerun-tasks` donne 19 267 tests, 0 échec. La QA l'a rejoué.
  - CI : `android.yml` run 44872368258 (`workflow_dispatch`, sha `32b4c6b64`).
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - R1 : la CI doit être verte avant la fusion.
  - R2 (moyenne, hors diff) : `CallSession.bytesSent` et `bytesReceived` sont des `Int?` dans Prisma, et `persistCallStats` avale l'erreur. Au-delà de 2^31, l'écriture risque d'échouer sans bruit, et la `networkQuality` du même `updateMany` avec elle. Versée dans **#20152**.
  - R3 (faible) : après un retour arrière, le dernier résumé affiche 0 octet.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire le run 44872368258, fusionner `dev` dans la branche, puis fusionner la PR.
1. **#20152** : la passerelle enregistre les octets au-delà de 2^31. Écrire d'abord le témoin contre une vraie base MongoDB ; changer le stockage seulement s'il rougit, de façon rétrocompatible.
2. **#20121** : rendre l'élection ICE indépendante de l'ordre des entrées, sur iOS et Android.
3. Recette staging de #11932 (`quality.reportingCalls` > 0), puis #12236, puis #16933.
4. #20043 : la dette d'horloge murale côté Android.

## Cycle 66 — 2026-11-21

- **Base** : `origin/dev` @ `5b369794a`, puis `3dba240ce` (fusionné dans la branche). #20153 (#20132, cycle 65) est fusionnée.
- **Branche** : `claude/determined-volta-r0c5cr`.
- **Objectif** : #20152. La passerelle enregistre les octets d'un appel au-delà de 2^31, et `networkQuality` ne se perd plus avec eux.
- **Livré** (passerelle et schéma partagé) :
  - Schéma Prisma : on ajoute `CallSession.bytesSentTotal` et `bytesReceivedTotal` (`Float?`, exacts jusqu'à 2^53 − 1).
    - Les `Int?` hérités gardent leur type et reçoivent la valeur saturée à 2^31 − 1.
    - Pas de migration.
  - `services/calls/callByteCounters.ts` (logique pure) :
    - `boundByteCounter` borne une mesure à [0, 2^53 − 1] ; une mesure aberrante vaut `null`, jamais tronquée.
    - `effectiveCallBytes` lit `max(Total, Int)` champ par champ, ce qui couvre une ancienne passerelle qui écrit après la nouvelle.
    - `planCallByteWrite` fait un CAS sur les quatre champs bruts, un champ nul se comparant « nul OU absent » (`isSet: false`).
  - `services/calls/callStatsPersistence.ts` : la qualité réseau a sa propre écriture, par `id`. Elle survit à une écriture d'octets rejetée, à une course perdue et à une lecture en échec.
  - `CallService.persistCallStats` ne fait plus que déléguer (2869 → 2814 lignes). Sa copie de `clampNonNegativeInt` est retirée.
  - Le résumé d'appel, `callHistory` et `callHistoryList` lisent les octets effectifs. La forme REST et socket ne change pas, et fast-json-stringify sert 3e9 intact sous `integer` (testé).
- **Tests** : `callByteCounters.test.ts` (22 témoins), plus des ajouts au résumé, à l'historique et à la sérialisation.
  - Rouge, sur l'historique et le résumé : 2 échecs sur 51, la valeur lue étant 2147483647 au lieu de 3e9.
  - Rouge, sur R3 : 2 échecs sur 22 ; un total périmé masquait l'Int, et une mesure de 1,2 Go aurait écrasé 1,5 Go.
  - Mutations : 9 échecs sans `isSet` et sans saturation ; 3 échecs sans l'écriture séparée de la qualité.
  - Vert : les suites d'appel passent, 176 suites et 2083 tests. `tsc` est à 0 sur gateway et shared.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - R1 (moyenne) : rien n'a tourné contre une vraie MongoDB ; il n'y en a pas dans le conteneur. La sonde montre que le validateur Prisma 6.19 accepte un `Int` à 3e9 : l'échec redouté par l'issue n'est pas établi. En revanche, l'ancien `where { bytesSent: null }` ne trouvait sans doute jamais un champ ABSENT, et le premier rapport (octets ET qualité) ne s'écrivait pas. À vérifier : **#20185**.
  - R2 (moyenne) : le résumé d'appel Android plafonne `bytesTotal` en `Int`, voir **#20184**.
  - R3 (faible) : traitée.
- **Limites** : rien n'a été vérifié sur MongoDB réelle ni sur appareil. #20152 reste ouverte jusqu'à la recette #20185.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : fusionner `dev` dans la branche, relancer les suites d'appel, puis fusionner la PR.
1. **#20185** : recette sur le staging. Elle ferme #20152 si elle passe. Si l'accès au staging manque, la laisser ouverte et passer au point 2.
2. **#20184** : `bytesTotal` en Long sur Android. Le lot est petit, et se prouve avec `jvm-check -PjvmCheckModelOnly`, puis `android.yml`.
3. **#20121** : rendre l'élection ICE indépendante de l'ordre des entrées.
4. #11932, #12236, #16933, #20043.

## Cycle 67 — 2026-11-21

- **Base** : `origin/dev` @ `9f7a74ca9`. #20187 (#20152, cycle 66) est fusionnée.
- **Branche** : `claude/determined-volta-h96meu`.
- **Objectif** : #20184. Sur Android, le résumé d'appel affiche les données consommées au-delà de 2 Go (« 4 GB », plus « 2.1 GB »).
- **#20185** (recette staging de #20152) : non jouée, ce conteneur n'a pas d'accès authentifié au staging. Elle reste ouverte.
- **Livré** (Android, `core/model`, commit `e503cb822`) :
  - `CallSummaryMetadata.bytesTotal` passe en `Long?` et `formatDataSize` prend un `Long`.
  - Le décodage est borné : une valeur négative ou non finie vaut `null` ; au-delà de 2^53 − 1, la valeur sature à cette borne.
  - Le rendu est identique à `formatCallDataSize` (web) et à iOS pour toute valeur réelle. Le payload ne change pas, et `CallSummaryMetadata` n'est persisté nulle part : il se reconstruit depuis `metadata`.
- **Tests** : `CallSummaryDataSizeTest`, 6 témoins (4 Go mesuré et estimé, borne des 2 Go, 2^53 − 1, saturation à 1e19, négatif).
  - Rouge : échec de compilation, `formatDataSize` attendait un `Int`.
  - Vert local : `jvm-check -PjvmCheckModelOnly --rerun-tasks` donne 19 291 tests, 0 échec. La QA l'a rejoué (même chiffre).
  - CI : `android.yml` en `workflow_dispatch` sur `e503cb822`. Le résultat est dans la PR.
- **QA** (indépendante) : favorable. Nits, aucun introduit par le lot :
  - Android accepte un nombre servi en chaîne (`doubleOrNull`), iOS et le web non.
  - Une valeur fractionnaire ou `1e19` fait échouer tout le décodage du résumé sur iOS, alors qu'Android la tolère.
  - Aucun témoin ne fige les cas chaîne, fractionnaire et 0.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire son run `android.yml`, fusionner `dev` dans la branche, puis fusionner la PR.
1. **#20185** : recette sur le staging, si un accès existe.
2. **#20121** : rendre l'élection ICE indépendante de l'ordre des entrées, sur iOS et Android.
3. #11932, #12236, #16933, #20043.

## Cycle 68 — 2026-11-21

- **Base** : `origin/dev` @ `c9240b50c`. #20203 (#20184, cycle 67) est fusionnée.
- **Branche** : `claude/determined-volta-2nmf8r`.
- **#20185** (recette staging de #20152) : non jouée. Ce conteneur n'a toujours pas d'accès authentifié au staging.
- **Objectif** : #20121. L'élection de la paire ICE, et le RTT, le débit sortant et la route relayée qu'on y lit, ne dépendent plus de l'ordre des entrées de `getStats`. Sur iOS, `report.statistics` est un `Dictionary`.
- **Livré** (iOS `CallStats.swift`, Android `CallStats.kt` et `CallStatsCollector.kt`) : la même règle dans les deux miroirs.
  1. Transport : celui de plus petit id dont `selectedCandidatePairId` nomme une `candidate-pair` existante.
  2. Sinon : la paire `succeeded` et nominée de plus forte `priority`, puis de plus petit id. Une priorité NaN, négative ou absente vaut 0.
  3. Une mesure absente de la paire élue se lit sur la première paire de ce même ordre qui la porte, et non plus sur la dernière rencontrée.
  - `priority` est désormais projeté (iOS `RawEntry.numericKeys`, Android `NUMERIC_KEYS`).
  - Avec un transport et une paire nominée, le résultat est identique à avant. Le payload ne change pas.
- **Tests** : `CallStatsElectionOrderTest` (Android, 5 cas) et `CallStatsElectionOrderTests` (iOS, 5 cas plus la projection de `priority`). Chaque cas évalue le relevé dans ses rotations et dans les rotations de son inverse.
  - Deux témoins figeaient le défaut (« la dernière paire gagne ») ; ils sont réécrits.
  - Rouge Android : 5 échecs sur 5 sur le code de dev.
  - Vert : `jvm-check -PjvmCheckModelOnly --rerun-tasks` donne 19 309 tests, 0 échec. La QA l'a rejoué.
  - Mutations faites par la QA : sans le tri d'élection, 5 échecs ; sans le tri des transports, 1 échec.
  - Gardes iOS (house rules, cohésion, inscription des tests, accent) : 0.
  - CI : `ios.yml` run 44915977124 (suites ciblées) et `android.yml` run 44915980549, en `workflow_dispatch` sur `f46e8e080`.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - R1 (faible) : sur des ids de paire dupliqués, iOS garde la première entrée et Android la dernière. libwebrtc ne produit pas ce cas. Versée dans #20221.
  - R2 (moyenne, procédurale) : le Swift n'a pas été compilé ici. `ios.yml` doit être vert avant la fusion.
  - R3 (faible, théorique) : l'ordre des chaînes diffère entre Swift et Kotlin hors ASCII.
- **Découvert** : **#20221**. Le codec affiché (`primaryCodecId`, premier `inbound-rtp`) et `qualityLimitationReason` (premier `outbound-rtp` vidéo) dépendent encore de l'ordre.
- **Limites** : rien n'a été vérifié sur appareil. La présence réelle de `priority` dans libwebrtc 146 n'a pas été observée.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire les runs `ios.yml` et `android.yml`, fusionner `dev` dans la branche, puis fusionner la PR.
1. **#20221** : rendre indépendants de l'ordre le codec affiché et la limitation de qualité, et dédoublonner les ids de la même façon (R1).
2. **#20185** : recette sur le staging, si un accès existe.
3. #11932, #12236, #16933, #20043.

## Cycle 69 — 2026-11-21

- **Base** : `origin/dev` @ `0111884c9`. La PR #20225 (#20121, cycle 68) est fusionnée.
- **Branche** : `claude/determined-volta-qmoitn`.
- **#20185** (recette staging de #20152) : pas jouée, le conteneur n'a pas d'accès authentifié au staging.
- **Objectif** : #20221. Le codec affiché et la cause de limitation ne dépendent plus de l'ordre de `getStats`.
- **Livré** : iOS `CallStats.swift` et Android `CallStats.kt` / `CallMediaQuality.kt` appliquent la même règle.
  - **Codec** : parmi les `inbound-rtp` qui portent un `codecId` non vide, on ordonne l'audio d'abord (`kind != "video"`), puis le plus petit id. On retient le premier dont le codec se résout ; aucun ⇒ nil. Avant, c'était le premier rencontré, même s'il ne se résolvait pas.
  - **Limitation** : parmi les `outbound-rtp` vidéo dont la cause n'est pas vide, on garde la plus contraignante (bandwidth 3 > cpu 2 > other 1 > le reste 0). À égalité, le plus petit id l'emporte. iOS ignore désormais la chaîne vide, comme Android.
  - Payload inchangé. Avec une seule entrée, le résultat est le même qu'avant (sauf une cause `""` sur iOS, qui vaut maintenant nil).
- **Tests** : `CallStatsStreamOrderTest` (Android, 10 cas) et `CallStatsStreamOrderTests` (iOS, les mêmes 10 cas). Chaque cas est joué dans toutes les rotations du relevé et de son inverse. `CallStatsTest` figeait l'ancienne règle « le premier inbound gagne » : il est réécrit.
  - Rouge Android : 7 échecs sur 10 sur le code de dev.
  - Vert : `jvm-check -PjvmCheckModelOnly --rerun-tasks --tests 'me.meeshy.sdk.model.call.*'`, 2286 tests, 0 échec. La QA l'a rejoué.
  - Mutations de la QA : sans les tris, 6 échecs ; sans le départage par id, 2 échecs.
  - Gardes iOS (house rules, cohésion, inscription des tests, accent) : 0 violation.
  - CI : `android.yml` run 44931579052, en `workflow_dispatch` sur `2dc59c470` : **vert** (assemble, tests unitaires, gardes). `ios.yml` run 44931575416 (suites ciblées `CallStatsStreamOrderTests,CallStatsElectionOrderTests,WebRTCTypesTests,CallManagerAnalyticsRecorderTests`) : ses gardes iOS sont vertes, mais à la clôture du cycle sa compilation attendait encore un runner macOS (en file depuis 18:39 UTC).
- **PR** : #20258, ouverte. Elle n'est pas fusionnée tant qu'`ios.yml` n'est pas vert (réserve R1).
- **QA** (indépendante) : favorable avec réserves.
  - R1 (moyenne, procédurale) : le Swift n'a pas été compilé ici. `ios.yml` doit être vert avant la fusion.
  - R2 (mineure) : le nom de `WebRTCTypesTests.test_reduce_codec_usesFirstInboundRTPCodecId` décrit encore l'ancienne règle. Versée dans #20257.
  - R3 (mineure, antérieure au lot) : les analytics iOS comptent toute cause, y compris inconnue, alors qu'Android ne compte que les quatre causes connues. Versée dans #20257.
  - R4 (information) : avec des ids dupliqués, le tri de Swift n'est pas garanti stable. Le W3C garantit l'unicité des ids.
- **Découvert** : **#20256**. Le web suit sa propre règle, qui dépend de l'ordre. Pour le codec, il prend celui du premier flux SORTANT, vidéo d'abord. Il faut trancher entre codec émis et codec reçu.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. **PR #20258** : lire le run `ios.yml` 44931575416. S'il est vert, fusionner `dev` dans la branche, puis fusionner la PR. S'il a été annulé ou a expiré, le relancer en `workflow_dispatch` avec les mêmes suites. S'il est rouge, corriger le Swift.
1. **#20257** : petit lot iOS, sur les analytics et le nom du test.
2. **#20256** : aligner le web. Proposition : le codec reçu, comme sur le mobile.
3. **#20185** : la recette sur le staging, si un accès existe.
4. #11932, #12236, #16933, #20043.

## Cycle 70 — 2026-11-21

- **Base** : `origin/dev` @ `11a5aa46b`, puis `25454555e`, fusionné dans la branche.
- **Branche** : `claude/determined-volta-6tq2ks`.
- **Lot du cycle 69 (#20258, #20221)** : la PR n'est pas fusionnée.
  - Le run `ios.yml` 44931575416 attend un runner macOS depuis 18:39. Ses gardes iOS sont vertes, mais le Swift n'est pas compilé.
  - `dev` a été fusionné dans sa branche (`fec5348a3`). Depuis la PR, aucun Swift n'a changé sur dev, donc le run sur `2dc59c47` reste la preuve valable.
- **Objectif** : #20256. Le web lit `getStats` selon les règles d'iOS et d'Android, quel que soit l'ordre du relevé.
- **Livré** (web, `apps/web/src/lib/calls/`) :
  - `call-stats-election.ts` : un nouveau module pur, consommé par `readStats` et `readMediaQuality`. Il porte trois règles.
    - **Codec affiché = codec REÇU.** On considère les `inbound-rtp` qui ont un `codecId`, l'audio d'abord (un `kind` absent compte comme audio), puis le plus petit id, et on garde le premier dont le codec se résout. Avant, le web prenait le codec ÉMIS, vidéo d'abord. Le champ `codec` de `call:analytics` a désormais le même sens sur les trois plateformes. Sa forme ne change pas (sous-type MIME, coupé à 50 caractères).
      - **Repli** : quand rien de reçu ne se résout, on prend le codec ÉMIS, dans le même ordre. C'est le cas d'un pair muet ou d'un flux à sens unique. Le gate navigateur `check-calls-quality.mjs`, dont le pair de test ne fait que recevoir, a rougi sans ce repli : `call:analytics` partait avec `unknown`. Le mobile rend encore `nil` dans ce cas, voir **#20280**.
    - **Limitation** : la cause la plus contraignante (bandwidth > cpu > other > le reste). À égalité, le plus petit id. Les rangs sont dans une `Map`, si bien qu'une clé du prototype vaut 0 (QA R1).
    - **Paire ICE** : la règle de #20121 (le transport, sinon la paire nominée de plus forte priorité). Le RTT manquant se lit sur la paire suivante. Le web était le dernier miroir de cette règle.
      - **Exception, le débit sortant estimé** : il ne se lit QUE sur la paire élue. Avec le repli de #20121, le gate `check-calls-effects-perf.mjs` rougissait par intermittence (« aucune tâche longue pendant les glissés du zoom »).
        - Branche : 2 échecs sur 7 en local, 1 sur 2 en CI. `dev` : 0 sur 8. Sans le repli : 0 sur 6.
        - Cause : l'estimation d'une paire sans trafic changeait le palier vidéo, et `setParameters` reconfigurait l'encodeur au milieu du geste.
        - Le mobile garde ce repli : voir **#20284**.
- **Tests** : `call-stats-order.test.ts`, 21 cas, chacun joué dans toutes les rotations du relevé et de son inverse.
  - Rouge : 15 échecs sur 17 sur le code de dev ; 1 échec sur 1 pour R1.
  - Réécrits : 3 tests figeaient le codec émis (`call-quality`, `call-quality-loop`, `call-analytics-hostile-stats`).
  - Vert, sur l'arbre fusionné : `bun test src/lib/calls`, 2470 tests, 0 échec. `tsc` donne 0, le build donne 0. `check-calls-quality.mjs` passe en local (code de sortie 0, codec `opus`), `check-calls-effects-perf.mjs` aussi.
  - Suite web complète : 34 979 réussis et 1 échec. Ce dernier, `act-leak-guard.test.ts`, échoue à l'identique sur `origin/dev` : c'est un problème d'environnement local (bun 1.4.4), pas un effet du lot.
  - Mutations faites par la QA : M1 à M7 échouent toutes, de 1 à 5 échecs chacune.
- **QA** (indépendante) : favorable avec réserves.
  - R1 (clés du prototype) : corrigée.
  - R2 (`dev` absent de la branche) : corrigée.
  - Pour information :
    - `subtype()` ne découpe pas le mime comme le mobile ;
    - le web ne lit pas `mediaType` en repli de `kind` ;
    - un appel vidéo web rapporte désormais `opus`, le codec audio passant d'abord, comme sur mobile.
- **Découvert** : **#20273** (le web dit « direct » quand c'est le candidat DISTANT qui est relay), **#20280** (le mobile n'a pas de repli sur le codec émis), **#20284** (sur mobile, le débit estimé se lit sur une paire sans trafic).
- **Limites** : la règle n'a pas été vérifiée dans un vrai navigateur pendant un appel. La parité du codec et de la limitation dépend de la fusion de #20258.

### Cycle suivant : par où reprendre

0. **#20258** : si le run `ios.yml` 44931575416 est vert, fusionner `dev` dans la branche puis fusionner la PR. S'il est encore en file, le relancer, ou le laisser courir.
1. Si la PR de ce cycle (#20256) n'est pas fusionnée : fusionner `dev`, rejouer `bun test src/lib/calls`, puis fusionner.
2. **#20257** : les analytics iOS ne comptent que les quatre causes connues. Le lot est petit, en Swift, et se prouve par `ios.yml`.
3. **#20284** : le débit estimé sur mobile (fluidité), puis **#20280** et **#20273**.
4. #20185 (recette staging), #11932, #12236, #16933, #20043.

## Cycle 71 — 2026-11-21

- **Base** : `origin/dev` @ `5f406e5ff6`, qui inclut #20275 (#20256, cycle 70). Cette fusion a été faite par la session du cycle 70, encore active ; elle pilote aussi #20258. Ce cycle lui cède les deux PR, qui écrivent les fichiers de statistiques.
- **Branche** : `claude/determined-volta-2eq9xv`.
- **Objectif** : #20043. Sur Android, la surveillance d'un appel mesure ses délais sur l'horloge monotone : un saut de l'heure murale (NTP, réglage manuel) ne relance plus l'ICE et ne coupe plus l'appel.
- **Livré** (`apps/android/feature/calls`, commit `ae077ac597`) :
  - `CallReliabilityMonitor` lit `CallClock.elapsedMs()`, soit `SystemClock.elapsedRealtime()` en production, pour le chien de garde de mise en relation et pour la détection « à moitié ouvert ».
    - Leurs ancres (`connectingSinceMs`, `epochStartMs`) ne sont posées que par ces mêmes lectures, et `start()` recrée le chien de garde : les deux horloges ne se mélangent pas.
  - `CallToastBus.admit` lit aussi l'horloge monotone. Un recul de l'heure murale taisait un même texte pendant une heure.
  - `WebRtcCallQualitySampler` lit aussi l'horloge monotone pour `atMs`. Cette valeur ne sert qu'à l'écart qui donne le débit, et elle ne quitte pas l'appareil.
  - Restent en heure murale : `CallOngoingController` (`setWhen`) et `CallCaptureController`, dont l'ancre est comparée à `System.currentTimeMillis()` par le chrono du montage (#20288).
  - Aucun payload ni aucune valeur persistée ne change.
- **Tests** :
  - `CallReliabilityMonitorTest` : 4 témoins (sauts de +1 h et −1 h, en `Connecting` et en lien à moitié ouvert), avec un faux `JumpingWallClock`.
  - `CallToastBusTest` : 2 témoins, et les deux tests existants avancent désormais les deux horloges ensemble.
  - `WebRtcCallQualitySamplerTest` : 1 témoin, où le débit est de 8,0 kb/s malgré une heure murale qui saute à chaque lecture.
  - Rouge, raisonné et contre-vérifié par la QA : 7 témoins sur 7 échouent sur le code de dev. Ils n'ont pas été exécutés localement, car le conteneur ne compile pas `feature/calls`.
  - CI : `android.yml`, run 44963467115 (`workflow_dispatch`, sha `ae077ac597`).
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - R1 (moyenne, hors périmètre) : `CallChromeController` mesure encore `hiddenFor` sur l'heure murale. Après un recul de l'horloge, les commandes masquées captent les touchers pendant environ une heure. Versée dans **#20290**.
  - R2 (faible) : le chrono du montage relève de #20288. L'écart affiché des sous-titres est versé dans #20290.
  - R3 (faible) : rien n'oblige une future implémentation de production à surcharger `elapsedMs`.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire le run `android.yml` 44963467115, fusionner `dev` dans la branche, puis fusionner la PR.
1. **#20258** : si la session du cycle 70 l'a laissée ouverte, la reprendre (run `ios.yml` sur la tête de branche).
2. **#20290** : les commandes masquées et l'horloge murale, un petit lot Android de fiabilité.
3. #20257, #20284, #20280, #20273, puis #20288.
4. #20185 (recette staging), #11932, #12236, #16933.

## Cycle 72 — 2026-11-22

- **Base** : `origin/dev` @ `753ec87e7`, qui contient #20258 (#20221) et #20291 (#20043) : les lots des cycles 69 à 71 sont tous fusionnés.
- **Branche** : `claude/determined-volta-fmhcj4`.
- **Objectif** : #20290. Sur Android, les commandes d'un appel masquées par un toucher mesurent leur fondu sur l'horloge monotone. Un recul de l'heure murale ne les laisse plus capter les touchers pendant une heure, et une avance ne coupe plus le fondu.
- **Livré** (`apps/android/feature/calls`, commits `f3dda9bc3` puis `0c9b8083e`) :
  - `CallChromeController` prend un `CallClock` (défaut `RealCallClock()`) au lieu de `() -> Long = System::currentTimeMillis`. `hiddenAtMillis` n'est posé et relu que par `elapsedMs()`, et aucun autre site ne le lit. Le seul site de production, `CallScreen.kt`, garde le défaut.
  - **Sous-titres laissés en heure murale, à dessein.** L'échéance d'attente d'une traduction, `awaitingUntilMs = capturedAtMs + délai`, part de `capturedAtMs`. Ce champ est un instant mural posé par l'appareil de l'orateur et relayé par le socket (`CallTranslatedSegmentRef.capturedAtMs`). Le comparer au monotone local mélangerait deux horloges.
  - La loi partagée `CallChromeVisibility.acceptsTouches` n'a pas changé : elle traite encore un `hiddenFor` négatif comme « dans le fondu », comme son miroir iOS.
- **Tests** : `CallChromeControllerTest`, 2 témoins avec un faux `JumpingWallClock` (recul d'une heure suivi de 250 ms, avance d'une heure suivie de 249 ms).
  - Rouge, raisonné : sur le commit `f3dda9bc3`, `hiddenFor` vaut −3 599 750 (accepté à tort) puis 3 600 249 (refusé à tort).
  - CI : `android.yml`, run 44976960280 (`workflow_dispatch`, sha `0c9b8083e`).
- **QA** (`auditeur-adversarial`, indépendante) : favorable avec réserves. Les témoins tombent puis passent pour la bonne raison, et la compilation relue à la main ne montre pas de problème.
  - **R1 (moyenne, maintenabilité)** : `CallChromeController.acceptsTouches()` n'a **aucun appelant en production**. Le vrai gardien est `CallChromeFade` (`delay(fade)`, déjà monotone). Le défaut visé par #20290 n'était donc pas observable sur Android. Ce lot corrige la règle, mais pas un symptôme. La règle unique est l'objet de **#20299**.
  - **R2 (faible à moyenne)** : les points d'attente des sous-titres comparent l'heure murale locale au `capturedAtMs` de l'orateur. Un décalage d'horloge entre les appareils suffit à les figer environ une heure ou à les supprimer, et le web a le même défaut. Versé dans **#20298**.
  - **R3 (faible)** : le miroir iOS (`CallControlGlass.swift:161-168`) mesure le fondu sur `Date()`. Versé dans **#20300**.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire le run `android.yml` 44976960280, fusionner `dev` dans la branche, puis fusionner la PR.
1. **#20298** : l'attente des sous-titres ancrée sur la réception locale, sur Android et le web. C'est le seul défaut visible trouvé ce cycle.
2. **#20299** (règle unique du chrome Android), puis **#20300** (iOS, à coordonner avec la routine iOS).
3. #20257, #20284, #20280, #20273, #20288.
4. #20185 (recette staging), #11932, #12236, #16933.

## Cycle 73 — 2026-11-22

- **Base** : `origin/dev` @ `31109499a`, puis la tête de dev fusionnée dans la branche (`72d8f060b`). Le lot du cycle 72 (#20301, #20290) est fusionné.
- **Branche** : `claude/determined-volta-gy9sh5`.
- **Objectif** : #20298. Les points d'attente d'un sous-titre d'appel tombent 8 s après sa réception locale, mesurée sur l'horloge monotone, quelle que soit l'horloge de l'orateur.
- **Livré** :
  - **Android** (`core/model`, `feature/calls`) :
    - `CallJournalSegment.receivedAtElapsedMs` est un champ local, jamais sérialisé. Il est posé à un seul endroit, `CallCaptionsController.receive()` (relais socket et data channel), par `SystemClock.elapsedRealtime()`.
    - `awaitingUntilMs` vaut cette réception plus `TIMEOUT_MS`, et `rememberSettlingClock` lit la même horloge.
    - **Fusion** : une ligne déjà finale garde sa réception, donc un re-final ne prolonge pas l'attente. Une ligne partielle prend celle de l'entrant : l'attente part du FINAL, celui qui demande la traduction, comme sur le web (réserve R1 de la QA, corrigée dans le lot).
    - **Sans réception**, aucune attente n'est affichée. L'étiquette « EN » reste.
    - Le constructeur interne du contrôleur exige `elapsed` (réserve R3).
  - **Web** :
    - Constat : le web ancrait déjà l'échéance sur la réception, mais sur l'horloge murale.
    - `CaptionsContext.elapsed` est câblé sur `performance.now()`, et `captionOrigin({ received })` part de cette horloge.
    - `isAwaitingTranslation`, `captionFooterLine` et `useWaitingClock` la lisent aussi. `ctx.now()` ne sert plus qu'à `at`.
  - `capturedAtMs` et `at` servent encore au tri et à l'heure affichée. Aucun payload ne change. Une ancienne passerelle sans `capturedAtMs` reste servie.
- **Tests** :
  - **Android `core/model`** : `CallCaptionTranslationWaitAnchorTest`, 7 cas : orateur en avance d'une heure, orateur en retard d'une heure, partiel puis final, re-final, réception manquante.
    - Rouge : 6 échecs, puis 1 pour R1.
    - Vert : `jvm-check -PjvmCheckModelOnly --tests 'me.meeshy.sdk.model.call.*'`, 2 293 tests.
    - `feature/calls` n'a pas été compilé en local ; la preuve est le run `android.yml` 44991551537 (`workflow_dispatch`, sha `72d8f060b`).
  - **Web** :
    - Témoins : orateur ±1 h par le data channel et par la passerelle, horloge murale locale ±1 h pendant l'attente, répétition, message sans `at`, panneau avec `Date.now` décalé.
    - Rouge : 13 échecs sur 68.
    - Vert, rejoué par l'orchestrateur sur l'arbre fusionné : `bun test src/lib/calls src/components/call-captions-panel.test.tsx`, 2 516 tests, 0 échec. `tsc` donne 0. Le build donne 0 (agent web).
  - **Mutations de la QA** : l'ancien ancrage sur Android donne 6 échecs, et la fusion inversée 1. Sur le web, le contrôleur sur `now()` donne 8 échecs, le panneau sur `Date.now()` 5, et `mergedOrigin` inversé 2.
- **QA** (`auditeur-adversarial`, indépendante) : favorable avec réserves.
  - R1 (moyenne) : corrigée.
  - R3 (faible) : corrigée.
  - R2 (faible) : le panneau web lit `performance.now()` en dur. Versée dans **#20320**.
  - R4 : iOS a le même défaut. Versé dans **#20319**.
- **Découvert** : **#20319**. Sur iOS, `CallTranscriptionSegmentFactory.swift:26,65` prend l'heure de l'orateur, et `CallCaptionLine.swift:148` en tire l'échéance. Le commentaire de `CallTranscriptionSegment.swift:26-29` est périmé.
- **CI** :
  - `android.yml` 44991551537 (sur `72d8f060b`) : **vert**.
  - `ci.yml` 44991645673 : « Qualité TS » rouge, car `measure-weight` donnait `call_engine` à 16,02 Ko pour un plafond de 16. Corrigé dans `421f061a3` : l'horloge `elapsed` passe de `CaptionsContext` (fourni par le moteur) à `CaptionsDeps` (fourni par `call-captions-runtime`, chargé à la demande), et `call_engine` revient à 16 Ko.
  - `ci.yml` 44993112988 (sur `421f061a3`) : **vert**.
  - Puis `dev` @ `483222222` a été fusionné dans la branche (aucun fichier commun), et les tests d'appel web et `tsc` ont été rejoués : 2 516 tests, 0 échec.
  - `call_engine` est exactement à son plafond, sans marge : le prochain octet du moteur devra sortir dans un chunk à la demande, ou le plafond devra être remesuré.
- **Limites** : rien n'a été vérifié sur appareil ni dans un navigateur pendant un appel. Selon le navigateur, `performance.now()` peut ne pas avancer pendant une mise en veille.

### Cycle suivant : par où reprendre

0. Si la PR #20322 n'est pas fusionnée, fusionner `dev` dans la branche, puis la PR.
1. **#20319** : le miroir iOS. Les modèles et la fabrique sont dans le périmètre. `CallCaptionsViews.swift` est à coordonner avec la routine iOS. La preuve est `ios.yml`.
2. **#20299** (règle unique du chrome Android), **#20320** (web, petit lot), puis **#20300** (iOS).
3. #20257, #20284, #20280, #20273, #20288.
4. #20185 (recette staging), #11932, #12236, #16933.

## Cycle 74 — 2026-11-22

- **Base** : `origin/dev` @ `8dff9d6d0`, qui contient #20322 (#20298, cycle 73). Puis la tête de `dev` @ `5338a58eb5` a été fusionnée dans la branche (`f2b47cf10d`), sans conflit.
- **Branche** : `claude/determined-volta-brw6qb`.
- **Objectif** : #20319. Sur iOS, les points d'attente d'un sous-titre d'appel tombent 8 s après sa réception locale, mesurée sur l'horloge monotone, quelle que soit l'horloge de l'orateur. C'est le miroir de #20298 (Android et web).
- **Livré** (`apps/ios/Meeshy/Features/Call/`, commits `c37c10ff6`, `d73f4b399`, `600b830a4`) :
  - `CallTranscriptionSegment.receivedAtMonotonic` est un champ local, jamais sérialisé ni persisté (`resetForCallEnd` recopie champ par champ).
    - Il est posé à un seul endroit, `CallTranscriptionService.upsertRemoteSegment`, qui sert les deux transports (data channel et relais passerelle).
    - L'horloge est `CallMonotonicClock.seconds()` (`ContinuousClock`, celle du chronomètre d'appel). Elle compte pendant le sommeil de l'appareil, contrairement à `systemUptime`. Elle est injectable (`monotonicNow:`).
  - `CallCaptionLine.awaitingUntil` passe de `Date?` à `TimeInterval?` sur la même horloge. Sans réception, aucune attente n'est affichée, et l'étiquette « EN » reste.
  - `CallTranscriptMergeRules` suit la parité avec Android et le web : une ligne partielle prend la réception de l'entrant, une ligne finale garde la sienne. Un re-final ou un partiel tardif ne prolonge donc pas l'attente.
  - `CallCaptionsBand` (`Views/CallCaptionsViews.swift`) : seule la source d'horloge change, sur 4 lignes, sans aucune disposition. Le fichier appartient à la routine iOS, et aucune de ses branches n'était vivante.
  - `capturedAt` sert encore au tri et à l'heure affichée. Aucun payload ni Codable ne change.
- **Tests** :
  - `CallCaptionLineTests` : orateur +1 h et −1 h, réception absente, garde de source de la bande.
  - `CallTranscriptionServiceTests` : avec une horloge factice, réception estampillée sur les deux transports malgré une heure murale à ±1 h, partiel à 10 puis final à 25 (on retient 25), final à 40 puis re-final et partiel tardif (on garde 40), règles de fusion pures.
  - `CallPillTextTests` et `CallScreenLayerTests` sont adaptés au nouveau type.
  - Rouge, raisonné et contre-vérifié par mutations par la QA : la fusion inversée fait tomber les témoins de fusion, l'ancrage sur `capturedAt` fait tomber les témoins ±1 h. Rien n'est compilé en local (pas de Xcode).
  - Gardes locales sur l'arbre fusionné : `house_rules` 42/42, `cohesion_budget` exit 0, `test_registration` 2 063 inscrits, couleur d'accent 168/408 conforme.
  - CI : `ios.yml` run 45006189312 (`workflow_dispatch`, sha `f2b47cf10d`, suites `CallCaptionLineTests`, `CallTranscriptionServiceTests`, `CallPillTextTests`, `CallScreenLayerTests`, `CallTranscriptJournalTests`, `CallTranscriptionSegmentFactoryTests`, `CaptionsModeTests`). Les gardes de texte y sont vertes. Le premier run, 45004227851, a été annulé en file pour être rejoué sur l'arbre fusionné.
- **QA** (`auditeur-adversarial`, indépendante) : favorable avec réserves.
  - R1 (moyenne) : `dev` n'était pas fusionnée. C'est fait (`f2b47cf10d`).
  - R2 (faible) : le délai de la bande n'a qu'une garde de texte. Versée dans **#20335**.
  - R3 (faible) : les témoins ±1 h de `CallCaptionLineTests` sont en partie tautologiques. La vraie preuve est le témoin du service.
- **Limites** : rien n'a été vérifié au simulateur ni sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire le run `ios.yml` 45006189312. S'il est vert, fusionner `dev` dans la branche, puis la PR.
1. **#20299** (règle unique du chrome Android), **#20320** (web, petit lot), **#20300** (iOS, fondu des commandes sur `Date()`), puis **#20335**.
2. #20257, #20284, #20280, #20273, #20288.
3. #20185 (recette staging), #11932, #12236, #16933.

## Cycle 75 — 2026-11-22

- **Base** : `origin/dev` @ `229e8aaae`, qui contient #20347 (#20319, cycle 74).
- **Branche** : `claude/determined-volta-4zd5ck`.
- **Objectif** : #20284. Sur iOS et Android, `availableOutgoingBitrateBps` ne se lit que sur la paire ICE élue, comme le fait déjà le web (`readStats`, PR #20275).
  - Pourquoi : une paire qui ne porte pas le trafic peut avoir une estimation faible ou périmée. Le palier vidéo s'y règle, et l'encodeur se reconfigure en plein geste.
- **Livré** :
  - Android, `CallStats.kt` (`a0ef53b5a`) : `availableOutgoingBitrateBps = elected?.values?.get("availableOutgoingBitrate")?.let(CallStatValue::count) ?: 0`.
  - iOS, `CallStats.swift` (`52efefa37`) : même règle.
  - Le RTT garde son repli `pairMeasure` sur les trois plateformes.
  - 0 veut dire « pas d'estimation ». Partout, les consommateurs retombent alors sur l'heuristique RTT/pertes :
    - adaptation iOS : `WebRTCService.swift:470`, garde `> 0` ;
    - rapport `call:quality-report` : le champ est omis si la valeur est ≤ 0, et la passerelle le déclare `optional()` ;
    - Android : `AdaptiveBitrateLaw` (valeur ≤ 0), plus la persistance locale.
  - Aucun payload ne change.
- **Tests** :
  - Android (`:core:model`) : nouveaux témoins dans `CallStatsTest` et `CallStatsElectionOrderTest`. `CallStatValueTest` est adapté : sa fixture élit sa paire.
  - iOS : nouveaux témoins dans `CallQualityNetworkContextTests` et `CallStatsElectionOrderTests`.
    - Quatre tests qui reposaient sans le dire sur le repli élisent maintenant leur paire : `WebRTCTypesTests`, `CallManagerTests` et `CallManagerAnalyticsRecorderTests`.
    - Deux tests qui affirmaient le repli attendent maintenant 0.
  - Rouge : raisonné, et contre-vérifié par mutation par la QA. Avec l'ancien code, les témoins rendent 120 000, 900 000 ou 1 200 000 au lieu de 0. Rien n'a été compilé en local.
  - Gardes iOS : `house_rules` 42/42, `cohesion_budget` exit 0, `test_registration` 2 063 fichiers inscrits.
  - CI : `ios.yml` 45018330459 (suites ciblées) et `android.yml` 45018332941, tous deux en `workflow_dispatch` sur `52efefa37`.
- **QA** (`auditeur-adversarial`, indépendante) : favorable avec réserves.
  - R1 : sur Android, `AdaptiveBitrateLaw.effectiveLevel` n'a aucun appelant en production. L'encodeur ne lit que RTT et pertes, donc le correctif y sert le rapport et la persistance, pas la fluidité. Consigné dans **#13775**.
  - R2 : deux témoins iOS sont de non-régression, pas rouges.
  - R3 et R4 : deux écarts de miroir antérieurs au lot, l'estimation au-delà du plafond et le repli du RTT sur `remote-inbound-rtp`, ouverts dans **#20348**.
- **Limites** : rien n'a été vérifié sur appareil. Juste après la connexion ICE, si libwebrtc n'a encore élu aucune paire, iOS adapte sur RTT et pertes au lieu de l'estimation.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire les runs 45018330459 (iOS) et 45018332941 (Android). S'ils sont verts, fusionner `dev` dans la branche, puis la PR.
1. **#20299** (règle unique du chrome Android), **#20320** (web, petit lot), **#20300** (iOS), **#20335**.
2. #13775 (Android : l'échelle vidéo lit l'estimation, comme iOS), #20348, #20257, #20280, #20273, #20288.
3. #20185 (recette staging), #11932, #12236, #16933.

## Cycle 76 — 2026-11-22

- **Base** : `origin/dev` @ `0bd554436`, puis `13359bdd5e` fusionnée dans la branche (`e0bff96349`). Le lot du cycle 75 (#20350, #20284) est fusionné.
- **Branche** : `claude/determined-volta-y2eylj`.
- **Objectif** : deux petits écarts du web.
  - **#20273** : la route d'un appel est relayée dès qu'un des deux candidats de la paire élue l'est, comme sur iOS et Android.
  - **#20320** : le panneau des sous-titres lit l'horloge monotone du contrôleur, et non `performance.now()` en dur.
- **Livré** (`apps/web/` seulement) :
  - `call-quality.ts` :
    - `routeOf` lit les candidats local ET distant de la paire élue, et ne garde que les `candidateType` présents (c'est le `compactMap` d'iOS et d'Android).
    - La route vaut `relay` si l'un des deux est relay, `direct` si au moins un type est lu et aucun n'est relay, et `null` si aucun type n'est lu.
    - `candidateType` et `relayProtocol` de `call:analytics` gardent leur sens : le candidat local. Aucun payload ne change, et `StatsRead.path` ne voyage dans aucun.
  - `monotonicClock` (`call-captions.ts`) est maintenant la seule définition de l'horloge :
    - `browserCaptionsDeps()` (`call-captions-runtime.ts`) la remet au contrôleur ;
    - le panneau la lit par défaut, par sa prop `clock` ;
    - le harnais expose sa fausse horloge (`elapsed`).
- **Tests** :
  - #20273 : 6 témoins dans `call-quality.test.ts`.
    - Rouge : 2 échecs, puis 1 pour la réserve R2.
    - Mutation de la QA (lecture du local seul) : 2 rouges.
  - #20320 : dans `call-captions-panel.test.tsx`, le panneau est rendu depuis le harnais avec une fausse horloge, et les points tombent à l'échéance + 1 ms (rouge : 1 échec). Un second témoin vérifie `browserCaptionsDeps().elapsed === monotonicClock` (rouge : l'export manquait).
    - Mutations : `performance.now()` remis dans le panneau donne 1 rouge ; `() => Date.now()` dans le runtime donne 1 rouge.
  - Vert, rejoué par l'orchestrateur sur l'arbre fusionné : `bun test src/lib/calls src/components/call-captions-panel.test.tsx` donne 2 524 pass et 0 fail ; `tsc --noEmit` donne 0.
  - `bun run build` donne 0, et `measure-weight` donne 0 (agents).
  - Suite web complète : 35 139 pass et 1 fail, `act-leak-guard`. Ce rouge vient du poste : il échoue à l'identique sur `origin/dev` sous bun 1.4.4, alors que la CI tourne en 1.3.14.
- **QA** (`auditeur-adversarial`, indépendante) : favorable avec réserves.
  - R1 (moyenne) : la « même source » de l'horloge n'était verrouillée par aucun test. Corrigée dans le lot.
  - R2 (faible) : un candidat sans type comptait comme direct. Corrigée dans le lot.
  - R3 (faible) : `call_engine` est à 16 383 o pour un plafond de 16 384 o en gzip -9. Le lot n'y ajoute que 2 o, venus de la table d'import. Consignée sur **#19894**.
  - R4 (faible) : le réveil du panneau tourne sur le vrai `setTimeout`, que le test ne pilote pas. Il prouve la lecture de l'horloge, pas le réveil.
- **Limites** : rien n'a été vérifié dans un navigateur, avec un vrai `getStats` et un pair derrière TURN.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire son `ci.yml`. S'il est vert, fusionner `dev` dans la branche, puis la PR.
1. **#19894** avant tout lot qui touche le moteur web, à qui il reste 1 o de marge. Puis **#20299** (Android, règle unique du chrome), **#20300** (iOS) et **#20335**.
2. #13775, #20348, #20257, #20280, #20288.
3. #20185 (recette staging), #11932, #12236, #16933.

## Cycle 77 — 2026-11-22

- **Base** : `origin/dev` @ `b35a94491`. Le lot du cycle 76 (#20412, #20273 + #20320) est fusionné.
- **Branche** : `claude/determined-volta-h4pzaa`.
- **Objectif** : **#19894**. Le chunk web `call_engine` retrouve au moins 1 Ko de marge sous son plafond de 16 Ko, sans que ce plafond soit relevé. Avant le lot, il ne lui restait plus de marge.
- **Livré** (`apps/web/` seulement) :
  - La composition des rapports quitte le moteur pour `call-analytics-report.ts`, un chunk à part chargé à la demande :
    - le payload de `call:analytics` (qualité média, MOS, `combineMediaQuality`) ;
    - `call:quality-report` ;
    - `deviceLabel`.
  - Ce chunk n'importe que des types du moteur.
  - L'accumulateur (`createTelemetry`, `mark*`, `with*`) reste synchrone dans le moteur, donc aucun relevé ne se perd.
  - `call-analytics-lazy.ts` précharge le chunk au chargement de `engine-defaults.ts`.
    - Un rapport demandé avant l'arrivée du chunk part à son arrivée, avec la télémétrie et l'horodatage du moment de la demande.
    - Un échec de chargement ne lève rien et ne laisse aucun rejet non géré : l'appel continue sans ce rapport, et la demande suivante retente le chargement.
  - Dans `CallEngineDeps`, la dépendance `reports` remplace `deviceModel`. Aucun payload ni événement socket ne change.
- **Mesures** (`measure-weight`, gzip -9) :

  | Chunk | Avant | Après |
  |---|---|---|
  | `call_engine` | 16 385 o | **15 347 o** |
  | `call_analytics_report` (nouveau) | — | 1 630 o |

  - La marge de `call_engine` passe à 1 037 o.
  - Le plafond de `call_analytics_report` est fixé à 3 Ko.
  - La première peinture ne change pas : 24 requêtes avant et après, et `index` est identique une fois les empreintes de noms normalisées.
- **Tests** :
  - Nouveaux témoins : 5 dans `call-analytics-lazy.test.ts`, 3 dans `engine.test.ts` (chunk absent ou en retard : le raccroché aboutit, la qualité s'affiche).
  - Rouge : module introuvable, puis une mutation sans `.catch` donne 3 rouges.
  - `bun test src/lib/calls src/components/call-` : 3 448 pass, 0 fail. Rejoué par l'orchestrateur : `call-analytics-lazy` + `engine` donnent 101 pass, 0 fail, et `measure-weight` sort en 0.
  - `tsc --noEmit` : 0. `check-calls-quality.mjs`, `check-calls-captions.mjs` et `check-calls.mjs` : ok.
- **QA** (`auditeur-adversarial`, indépendante) : favorable avec réserves.
  - Identité ancien/nouveau vérifiée par un test de propriété : 20 000 télémétries aléatoires (NaN, ±∞, ex aequo), 60 004 assertions.
  - 6 mutations, toutes attrapées.
  - Réserves faibles :
    - une fenêtre d'ordre en microtâche, et un nouvel essai d'`import()` à chaque relevé après un échec : versées dans **#20426** ;
    - la marge est juste au-dessus du 1 Ko visé.
- **Limites** :
  - Rien n'a été testé sous Safari ni Firefox, ni sur la coque Android.
  - Si le chunk n'est pas encore arrivé au raccroché, un relevé de qualité différé part après `call:end`. La règle d'admission de `call:quality-report` dans ce cas n'a pas été lue : au pire, ce relevé est perdu.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire son `ci.yml`. S'il est vert, fusionner `dev` dans la branche, puis la PR.
1. **#20299** (Android, règle unique du chrome), **#20300** et **#20335** (iOS, à coordonner avec la routine iOS), **#20426**.
2. Si la marge web doit grandir : `rear-camera.ts` peut se charger au retournement de la caméra (environ 0,9 Ko minifié).
3. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging), #11932, #12236, #16933.

## Cycle 78 — 2026-11-22

- **Base** : `origin/dev` @ `482c33e62`. Le lot du cycle 77 (#20427, #19894) est fusionné.
- **Branche** : `claude/determined-volta-fzzfli`.
- **Objectif** : **#20299**. Sur Android, une seule règle décide si le chrome masqué d'un appel capte encore un toucher.
- **Livré** (`apps/android/` seulement) :
  - `CallChromeFade` (`CallConnectedLayout.kt`) est le seul gardien, et il n'a pas changé : `delay(CallChromeStow.fadeMillis(reduceMotion))` retire le contenu de la composition, et `callReviveOnTouch` rallume le chrome pendant le fondu. C'est le choix d'iOS, où la grâce vit dans la vue (`CallControlGlass`).
  - Retirés, faute d'appelant en production :
    - `CallChromeController.acceptsTouches()` ;
    - `CallChromeState.hiddenAtMillis` ;
    - le paramètre `clock` du contrôleur ;
    - `CallChromeVisibility.acceptsTouches` (core/model).
  - Pourquoi : leur règle fixait 250 ms, alors que la vue suit `fadeMillis(reduceMotion)`. Les deux divergeaient sous « Réduire les animations ».
  - `apps/android/docs/parite-ios/calls.md` est mis à jour.
- **Tests** :
  - `CallChromeFadeTouchTest` (Robolectric) monte le vrai `CallChromeFade` au-dessus d'une scène cliquable, avec 5 témoins :
    - visible, le tap atteint le bouton ;
    - pendant le fondu, le tap rallume le chrome et le bouton répond ;
    - après le fondu, le bouton n'existe plus et le tap atteint la scène ;
    - sans « Réduire les animations », le bouton est encore là à 210 ms ;
    - avec « Réduire les animations », il a disparu à 210 ms.
  - Ce sont des témoins de caractérisation : ils sont verts dès l'écriture, et leur rouge se raisonne par mutation (relu par la QA). Trois tests du contrôleur, qui visaient du code mort, sont retirés.
  - Gardes locales : `check-file-budget.sh`, `check-feature-edges.sh` et `check-verbosity-native.mjs` sont OK. `jvm-check` n'a pas tourné, car le proxy refuse `build-artifacts.signal.org`.
  - CI, en `workflow_dispatch` :
    - `android.yml` 45068009140 sur `2fe9392c8a` : `assembleDebug` vert, mais 3 rouges dans le nouveau test. `stow()` écrivait sous `autoAdvance = false` sans `waitForIdle()`, donc le masquage n'était jamais pris par la composition.
    - Le test est corrigé en `88236abf29` : écriture directe, puis `waitForIdle()`, et `revives` en `isAtLeast(1)`. Le code de production n'a pas changé.
    - Le run 45071126006 a perdu son runner et a été annulé.
    - **`android.yml` 45075498121 sur `88236abf29` est vert** (`assembleDebug` + `testDebugUnitTest`).
- **QA** (`auditeur-adversarial`, indépendante) : favorable avec réserves.
  - Deux risques de faux rouge dans le test :
    - `revives == 1` si un `move` sans déplacement n'était pas filtré ;
    - `stow()` sans `waitForIdle()`.
  - Le doute ne peut produire qu'un rouge, jamais un faux vert. À corriger si la CI rougit.
  - La grâce n'a plus de fonction pure nommée sur Android.
  - Écart préexistant : iOS rallume au relâché, Android à l'appui.
  - iOS mesure la grâce sur l'horloge murale : ouvert dans **#20436**.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR #20437 n'est pas fusionnée : fusionner `dev` dans la branche, puis la PR. Son `android.yml` est vert.
1. **#20426** (web, rapports différés), **#20300** et **#20335** (iOS, à coordonner avec la routine iOS), **#20436**.
2. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging), #11932, #12236, #16933.

## Cycle 79 — 2026-11-23

- **Base** : `origin/dev` @ `9c8ca291b`, puis `c200b4eac` fusionnée dans la branche avant la PR. Le lot du cycle 78 (#20437, #20299) est fusionné.
- **Branche** : `claude/determined-volta-kpkefw`.
- **Objectif** : **#20426**. Les rapports d'appel différés du web partent dans l'ordre, et le chunk qui les compose n'est plus retenté à chaque relevé.
- **Livré** (`apps/web/` seulement) :
  - `lazyCallReports` (`call-analytics-lazy.ts`) tient une file FIFO explicite :
    - à l'arrivée du module, la file se vide de façon synchrone, et ce qui s'y ajoute pendant la vidange part à la suite ;
    - `ready` n'est posé qu'après la vidange, donc aucun rapport direct ne double la file ;
    - un envoi qui lève n'arrête pas les suivants ;
    - la file est libérée après le succès.
  - Après un échec de chargement, aucun nouvel essai pendant 60 s, sur l'horloge monotone (`performance.now`, injectable). La première idée, 3 essais au total, a été écartée par la QA : l'instance est unique pour toute la page (`engine-defaults.ts`), donc trois échecs auraient privé de rapports tous les appels suivants de l'onglet.
  - `rear-camera.ts` devient un chunk chargé au premier retournement vers l'arrière (`call_rear_camera`, plafond 2 Ko dans `budgets.json`). C'est ce qui rend la marge du moteur : la file seule coûtait 24 o et la faisait tomber à 1 015 o. Un chunk qui ne charge pas compte comme un échec de caméra : avis `camera-failed`, l'appel reste connecté.
  - Aucun payload, événement socket ni API publique ne change.
- **Mesures** (gzip -9) :

  | Chunk | Avant | Après |
  |---|---|---|
  | `call_engine` | 15 347 o | **15 149 o** (marge 1 235 o) |
  | `call_rear_camera` (nouveau) | — | 537 o |
  | `call_analytics_report` | 1 630 o | 1 630 o |

  - Première peinture inchangée : 24 requêtes.
- **Tests** :
  - `call-analytics-lazy.test.ts` : témoins d'ordre (microtâche et ré-entrance), délai d'une minute, nouvel essai puis succès tardif, file libérée (`WeakRef` + `Bun.gc`, stable sur 500 répétitions sous bun 1.3.14 et 1.4.4), envoi qui lève (ajouté par la QA).
  - `engine-camera.test.ts` : chunk de caméra arrière introuvable, l'appel reste connecté. Vert dès l'écriture : il fixe un comportement existant.
  - Rouge prouvé : 3 échecs sur le premier code, puis 3 sur le compteur de 3.
  - Vert, rejoué par l'orchestrateur sur l'arbre fusionné : `bun test src/lib/calls src/components/call-` donne 3 454 pass et 0 fail ; `tsc` donne 0 ; `measure-weight` sort en 0.
- **QA** (deux passes indépendantes) :
  - Première passe : défavorable. Marge de 1 015 o, borne qui valait par page et non par appel, file retenue, mutation « sans `try` » qui survivait. Tout est corrigé.
  - Seconde passe : favorable avec réserves, 9 mutations attrapées sur 9 (l'import statique de `rear-camera` remis n'est attrapé que par `measure-weight`, qui tourne en CI).
  - R1 (horloge murale qui recule) : corrigée dans le lot.
  - R2 : un chunk de caméra arrière absent relâche puis rouvre la caméra avant, d'où une brève coupure vidéo. C'était déjà le cas pour une caméra arrière absente.
  - R3 : un navigateur peut garder en cache l'échec d'un `import()` jusqu'au rechargement, ce qui rend le nouvel essai vain sans danger.
- **Investigation** : un `call:quality-report` reçu après `call:end` est ignoré sans bruit (`CallEventsHandler.ts:3560-3561`, `call-participants.ts:131`, `leftAt` posé par `CallService.ts:2244-2247`). Un relevé de qualité envoyé depuis la file après le raccroché est donc perdu côté serveur, comme avant ce lot. Ouvert dans **#20459**.
- **Limites** :
  - Les 9 `check-calls*.mjs` n'ont pas tourné : pas de Chromium headless dans le conteneur. Ils tournent en CI.
  - Rien n'a été testé dans un vrai navigateur.

### Cycle suivant : par où reprendre

0. Si la PR de ce cycle n'est pas fusionnée : lire son `ci.yml`. S'il est vert, fusionner `dev` dans la branche, puis la PR.
1. **#20300** et **#20335** (iOS, à coordonner avec la routine iOS), **#20436**, **#20459**.
2. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging), #11932, #12236, #16933.

## Cycle 80 — 2026-11-27

- **Base** : `origin/dev` @ `424ee1aef`. Aucune PR d'appel n'était ouverte : le lot du cycle 79 est fusionné.
- **Branche** : `claude/determined-volta-4f5f06`.
- **Objectif** : **#20459**. Un `call:quality-report` reçu juste après le raccroché est persisté au lieu d'être ignoré sans bruit.
- **Livré** (`services/gateway/` seulement, commit `3069e9e8c`) :
  - `call-participants.ts` : `resolveQualityReporter(deps, userId, callId, { now })` et `QUALITY_REPORT_GRACE_MS = 30_000`.
    - Une ligne active prime.
    - Sinon, la sortie la plus récente est retenue si elle date de 30 s au plus. On obtient alors `departed: true`.
    - Une sortie datée du futur ou illisible, un non-participant, ou une erreur de `getCallSession` rendent `null` (fail-closed).
  - `CallEventsHandler.ts`, handler QUALITY_REPORT seulement, avec un solde de -1 ligne :
    - un relevé `departed` persiste ses stats ;
    - il efface la série dégradée ;
    - il n'émet jamais `QUALITY_ALERT`.
  - Le heartbeat, les bascules et les autres usages de `resolveActiveCallParticipant` ne changent pas.
  - Aucun payload, événement, schéma ni champ ne change.
- **Tests** :
  - 11 tests de la fonction pure, horloge injectée : bornes à 30 s exactement et à 30 s + 1 ms, futur, illisible, deux lignes, invité anonyme, échec.
  - 6 tests du handler.
  - 2 tests existants adaptés au changement voulu : `leftAt` passé à -31 s, et nouveau libellé du log.
  - Rouge constaté : 15 échecs sur 18.
  - Relancés par l'orchestrateur : 18 pass sur 18.
  - QA : suites d'appel 180/180 (2 130 tests), `tsc` 0, et 7 mutations détectées sur 7.
- **QA** (`auditeur-adversarial`) : favorable avec réserves.
  - `userId` vient de l'authentification du socket.
  - `leftAt` n'est écrit que sur des lignes actives, donc aucune fenêtre ne se rouvre.
  - Les octets ne font que grandir (CAS `planCallByteWrite`), donc aucun rejeu ne les fait régresser.
  - R1 : la bulle de résumé, figée à `call:end`, ne reçoit pas le relevé tardif. Seul l'historique d'appels le reçoit. Ouvert dans **#20709**.
  - R2 : `networkQuality` est à dernier-écrivain-gagnant. Rattaché à #20709.
  - R3 : un décalage d'horloge entre instances de la passerelle peut rejeter un relevé (fail-closed).
  - R4 : une course préexistante peut émettre une alerte quelques millisecondes après la fin. Le lot ne l'aggrave pas.
- **Limites** :
  - Personne n'a mesuré si les clients envoient leur dernier relevé dans les 30 s : à confirmer en recette staging.
  - Rien n'a été testé contre un MongoDB réel.

### Cycle suivant : par où reprendre

0. **PR #20710 non fusionnée.** Le run `ci.yml` 46036890384 sur `9d8bac4dc` est vert sur tous les jobs du lot, y compris les trois tranches passerelle. Il garde deux rouges qui viennent de `dev` :
   - `Tests · shared`, dans `swift-socket-payload-shape-gate.test.ts:90` : `user:preferences-updated` a été réparé par #16858 (`4347bbcb9`) mais reste listé dans l'inventaire ;
   - `Tests · web`, sur `CommunityInviteSheet`, qui passe en local.

   Quand `dev` repasse au vert : fusionner `dev` dans la branche, relancer `ci.yml` en `workflow_dispatch`, puis fusionner la PR.
1. **#20709** (la bulle de résumé reçoit le relevé tardif), **#20300** et **#20335** (iOS, à coordonner avec la routine iOS), **#20436**.
2. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging), #11932, #12236, #16933.

## Cycle 81 — 2026-11-27

- **Base** : `origin/dev` @ `eeef2d536`. La PR #20710 du cycle 80 (#20459) était ouverte, sa CI en file d'attente.
- **Branche** : `claude/determined-volta-ia9zts`, **PR #20716, fusionnée** (`467263ce2`).
- **Objectif** : **#20300** (doublon #20436). Sur iOS, la grâce du fondu des commandes d'appel se mesure sur l'horloge monotone.
- **Coordination** :
  - `apps/ios/tasks/routine-appels.md` n'a aucun point sur `CallControlGlass.swift` ;
  - la routine iOS n'a fait aucun commit sous `Features/Call/Views/` depuis le 2026-11-24 ;
  - aucune branche vivante n'écrit ce fichier.
- **Livré** (`apps/ios/` seulement, 3 fichiers) :
  - `CallChromeFadeGrace` (`Features/Call/Models/CallChromeInteraction.swift`) : l'instant de masquage, en secondes de `CallMonotonicClock`, et `acceptsTouches(isVisible:now:)`.
  - `CallChromeVisibility.acceptsTouches` : un intervalle négatif ou NaN vaut un fondu achevé. Le pire cas est sans gravité : le toucher atteint la scène et rallume le chrome.
  - `CallChromeVisibilityModifier` (`CallControlGlass.swift`) ne lit plus `Date()`. Durée du fondu, `.revive`, `hidden()` et animation sont inchangés.
- **Tests** :
  - 8 nouveaux tests dans `CallChromeInteractionTests` : recul d'horloge, bornes du fondu, absence de masquage, et une garde de texte (pas de `Date()`, `Date.now` ni `timeIntervalSince`).
  - Le rouge n'a pas pu être constaté : pas de Swift dans le conteneur. Il se raisonne par mutation, et 4 mutations sont attrapées (QA).
  - **`ios.yml` run 46044079660 sur `a565f6c92`** (qui contient `dev`) : build vert, **27/27** `CallChromeInteractionTests`.
  - Gardes iOS (house rules, cohésion, inscription, couleurs) : ok sur l'arbre fusionné.
- **QA** (indépendante) : favorable avec réserves.
  - Pas de risque Swift 6 : isolation MainActor par défaut, et des précédents compilent déjà (`PlayerBannerHost.swift:396`, `CallCaptionsViews.swift:253`).
  - Réserve : la garde de texte est une liste d'interdits.
- **Suivi ouvert** : **#20715**. Le jumeau du kit SDK `MeeshyGlassPillStow` mesure encore son retrait sur `Date()`.
- **PR #20710 (cycle 80)** :
  - `dev` fusionnée dans la branche.
  - Suites d'appel de la passerelle sur l'arbre fusionné : 56 suites et 783 tests verts, dont `tsc-never-loaded-tests-ratchet`.
  - CI `ci.yml` 46036890384, sur `9d8bac4dc` : passerelle tranches 1, 2 et 3 vertes.
  - Deux rouges, tous deux hors du lot :
    - `Tests · shared` : `swift-socket-payload-shape-gate`, `user:preferences-updated` réparé par #16858 mais resté dans l'inventaire. Ce rouge est **aussi sur `dev`** (run 46027378749), et quatre PR ouvertes le corrigent (#20691, #20695, #20706, #20714).
    - `Tests · web` : `CommunityInviteSheet`. Il n'est pas reproduit en local (3/3, trois fois, sur l'arbre fusionné), et le diff ne touche pas le web. Une relance des jobs rouges est demandée.
- **Limites** : rien n'a été vérifié sur appareil. Les files de runners ont imposé plus d'une heure d'attente par run.

### Cycle suivant : par où reprendre

0. Si la PR #20710 n'est pas fusionnée : lire la relance de `Tests · web` sur le run 46036890384. Si elle est verte, ou si `dev` est revenue au vert entre-temps, fusionner `dev` dans la branche, puis la PR.
1. **#20709** (la bulle de résumé reçoit le relevé tardif, après #20710), **#20715** (SDK), **#20335** (iOS, à coordonner avec la routine iOS).
2. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging), #11932, #12236, #16933.

## Cycle 82 — 2026-11-27

- **Base** : `origin/dev` @ `467263ce2`. La PR #20710 du cycle 80 (#20459) était ouverte, bloquée par un rouge de `dev` (`Tests · shared`, `swift-socket-payload-shape-gate`).
- **Branche** : `claude/determined-volta-gjaeas`, **PR #20727, fusionnée** (`a6d6fc9da1`).
- **Objectif** : **#20715**. La pilule de verre du kit iOS mesure la grâce de son retrait sur l'horloge monotone. C'est le jumeau SDK du lot #20300.
- **Coordination** : aucune branche vivante n'écrivait `MeeshyGlassPill*`.
- **Livré** (`packages/MeeshySDK/` seulement, 3 fichiers, +69/−10) :
  - `MeeshyGlassPillStow.swift` : `stowedAt` et `clock` deviennent des `ContinuousClock.Instant`. Plus aucun `Date()`. Durée, animations, `hidden()`, `onRevive`, hit-testing et accessibilité sont inchangés.
  - `MeeshyGlassPillPresenceRule` : rangée, la pilule n'accepte un toucher que si `0 ≤ stowedFor < durée`. Un intervalle négatif ou NaN vaut donc un retrait achevé. Nouvelle fonction pure `stowedFor(since:now:)`, qui rend ∞ quand la pilule n'est pas rangée.
  - Aucun appelant existant ne change de résultat. Le chrome d'appel de l'application avait déjà son garde `>= 0` (#20300). Les vecteurs K10 (`docs/product/kit/K10-MeeshyGlassPill.vectors.json`) ne sont lus que par iOS, et restent vrais.
- **Tests** (Swift Testing, `MeeshyGlassPillTests`) :
  - `presence_acceptsTouches_unreliableInterval` : négatif, ±∞, NaN et bornes, avec ou sans « réduire les animations ».
  - `presence_stowedFor_monotonic` : `nil`, 0, +100 ms, +250 ms et −50 ms.
  - `source_stowReadsTheMonotonicClock` : garde de texte.
  - Garde existante renforcée.
  - Le rouge se raisonne par mutation (7 mutations recensées). Le conteneur n'a pas de Swift.
  - **`sdk-tests.yml` run 46065301468 sur `7e4cb886ac` : vert** (build, 6 tranches, 7 717 tests passés, 0 échec). Les témoins ne sont pas nommés dans la console, qui tourne en `-quiet`, et le proxy refuse l'artefact xcresult. Leur passage se déduit de la sélection de la tranche 6 et de son zéro échec.
  - Gardes iOS sur les arbres fusionnés : house rules (42), cohésion, inscription (2 076) et couleurs, toutes ok.
- **QA** (`auditeur-adversarial`) : favorable avec réserves. Les réserves sont la compilation, prouvée depuis par la CI, et une source double, ouverte dans **#20726**. Elle a vérifié la disponibilité sur iOS 16, l'isolation Swift 6 et l'inventaire des appelants.
- **PR #20710 (cycle 80)** :
  - `dev` (`7e0ba3f7c0`, qui contient le correctif #20691 de la garde shared) a été fusionnée dans la branche, ce qui donne `4e42d0f96f`.
  - En local : les 3 suites du lot passent (36 tests sur 36), et `tsc` sort en 0.
  - `ci.yml` run 46067733063 : encore en cours à l'échéance, sans aucun rouge. Les tranches passerelle 1 à 3, `shared`, web et Trivy sont vertes.
- **Limites** : rien n'a été vérifié sur appareil. Les files de runners imposent toujours plus d'une heure par run.

### Cycle suivant : par où reprendre

0. **PR #20710** : lire le Verdict du run 46067733063. S'il est vert, fusionner `origin/dev` dans la branche (règle #18654 ; les commits récents ne touchent pas les fichiers d'appel), puis fusionner la PR. S'il est rouge, comparer avec la tête de `dev`.
1. **#20709** (la bulle de résumé reçoit le relevé tardif, après #20710), **#20726** (une seule source de la grâce), **#20335** (iOS, à coordonner avec la routine iOS).
2. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging), #11932, #12236, #16933.

## Cycle 83 — 2026-11-27 / 28

- **Base** : `origin/dev` @ `a6d6fc9da`, puis `9611f7271` (fusion de #20710).
- **PR #20710 (cycle 80, #20459) : fusionnée** dans `dev` (`9611f7271`). Tous les jobs du `ci.yml` 46067733063 étaient verts (seul « Verdict CI » attendait un runner). `dev` @`a6d6fc9da` a été fusionnée dans la branche sans conflit, puis 55 suites et 745 tests d'appel, `tsc-never-loaded-tests-ratchet` compris, et `tsc` à 0 ont été rejoués sur l'arbre fusionné. #20459 est fermée. La branche distante `claude/determined-volta-4f5f06` n'a pas pu être supprimée (le proxy refuse `DELETE refs`). Elle est contenue dans `dev`.
- **Branche** : `claude/determined-volta-20709`.
- **Objectif** : **#20709**. La bulle de résumé d'appel reçoit le relevé tardif, et la qualité d'un appel terminé suit une règle explicite.
- **Livré** (`services/gateway/` seulement) :
  - `services/calls/callSummaryLateRefresh.ts` (nouveau) : un relevé tardif (`departed`) qui change les mesures persistées réédite en place la bulle terminale (`{...metadata, bytesTotal, bytesEstimated, networkQuality}`, même jeu de clés) et part par le même `message:edited` que la bascule « en cours » → terminal.
    - Rien si rien n'a changé.
    - Écriture conditionnée par `updatedAt`, P2025 ⇒ renonce.
    - Bulle effacée ou encore « call-live » non touchée.
    - Regroupement par appel : au plus une édition en cours et un rattrapage.
  - `services/calls/callSummaryFacts.ts` (nouveau) : projection lue par la pose et par le rafraîchissement, extraite de `CallService`.
  - `callStatsPersistence.ts` : `persistCallStats` rend « a changé ». Deux règles nommées : `liveReportOverwritesQuality` (appel en cours : le dernier relevé fait foi, comme avant) et `endedCallReportOnlyDegradesQuality` (appel `ended`/`missed`/`rejected`/`failed` : un relevé ne peut que dégrader).
  - `CallService.ts` −34 lignes, `CallEventsHandler.ts` −1 : câblage seul. Aucun payload ni événement nouveau.
- **Tests** :
  - Rouge prouvé (`dc88bfa16`, tests seuls) : 7 échecs sur 11.
  - 4 suites neuves, dont celle de la QA (`callSummaryLateRefresh-qa.test.ts`).
  - Sur l'arbre fusionné avec `9611f7271` : `[Cc]all|orphaned-sender-repair-surface-guard|gateway-file-size-budget|tsc-never-loaded-tests-ratchet` donne **188 suites et 2 201 tests verts**, et `tsc` sort en 0. L'orchestrateur a rejoué les 3 suites du lot : 19 sur 19.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**. Mutations : 9 attrapées par le lot, 4 survivantes tuées par les témoins QA (`db20ecccc`), 1 quasi équivalente.
  - R6 corrigée : un `every` sur un tableau vide dans `CallService.summary.test.ts`.
  - R1 à R4 ouvertes dans **#20747** :
    - R1 : course pendant la pose du résumé ;
    - R2 : lecture de la `CallSession` avant le `Message`, entre deux instances ;
    - R3 : `withActivity` rejoué, bulle miroir non mise à jour ;
    - R4 : scellé d'obsolescence non consulté.
  - R5 (gonflement des octets, préexistant) reste borné par le limiteur.
- **Limites** :
  - Requêtes Prisma non exercées sur un vrai MongoDB (`update` avec `updatedAt` dans un `where` unique, `isSet: false`, `notIn`).
  - Aucune recette staging. Rendu de la bulle éditée non vérifié sur les clients.

### Cycle suivant : par où reprendre

0. Si la PR de #20709 n'est pas fusionnée : lire son `ci.yml` en `workflow_dispatch`. S'il est vert, fusionner `dev` dans la branche, puis la PR.
1. **#20747** (R1 et R2 d'abord : ce sont elles qui rouvrent le critère de #20709), **#20726**, **#20335** (iOS, à coordonner avec la routine iOS).
2. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging, à étendre au relevé tardif), #11932, #12236, #16933.

## Cycle 84 — 2026-11-28

- **Base** : `origin/dev` @ `829707d07`. La PR #20749 du cycle 83 (#20709) était ouverte.
- **PR #20749 (cycle 83, #20709) : fusionnée** (`1d56c70f6`).
  - `ci.yml` 46086638764 sur `3f287416c` : succès, sur tous les jobs.
  - `dev` @`829707d07` a été fusionnée dans la branche sans conflit (`62d12e989`). Les nouveaux commits de `dev` ne touchent que les posts et les relations.
  - Rejoué sur l'arbre fusionné : `tsc` sort en 0, et on obtient 189 suites et 2 209 tests verts.
  - #20709 est fermée.
- **Branche** : `claude/determined-volta-20747`.
- **Objectif** : **#20747**, les réserves R1 à R4 de la bulle de résumé tardive.
- **Livré** (`services/gateway/` seulement) :
  - **R1** : après une pose réussie et non scellée, `postCallSummary` relance le rafraîchisseur. Un relevé persisté pendant la pose n'est donc plus perdu.
  - **R2** : `refreshEndedCallSummaryMeasures` lit les données dans cet ordre :
    1. l'ancre de la `CallSession` (`conversationId`, `originConversationId`) ;
    2. les bulles et leur `updatedAt` ;
    3. les faits.

    Si les faits relus portent une autre conversation que l'ancre, rien n'est fait. La garde est conservée parce que `callConversationRebranch` peut déplacer une session vivante.
  - **CAS perdu** (réserve 1 de la QA) : une passe qui reçoit `P2025` se relance, au plus deux fois (`MAX_CONFLICT_RERUNS`). Avec un P2025 permanent, il y a 3 écritures tentées, puis on renonce sans diffuser.
  - **R3** :
    - un troisième diffuseur (`setMessageMeasuresBroadcaster`) émet le même `message:edited`, sans `announceConversationActivity`. Une édition de mesures ne remonte donc plus la conversation dans la liste.
    - La bulle miroir de la conversation d'origine (#19650) reçoit les mêmes mesures, avec le même CAS, quand elle est terminale.
    - La bascule « en cours » → terminal garde son annonce d'activité.
  - **R4** : le scellé d'obsolescence (#14643) est consulté avant chaque rediffusion.
  - `CallEventsHandler.ts` : solde de −2 lignes. Aucun payload, événement ni schéma ne change.
- **Tests** :
  - Rouge constaté : 10 échecs sur 37 (`1d4e63d4b`), puis 2 sur 26 pour la relance bornée (`e60000dcd`).
  - Sur l'arbre fusionné avec `dev` @`c5d6abae4`, avec le motif `[Cc]all|MeeshySocketIOManager|message-new|orphaned-sender-repair-surface-guard|gateway-file-size-budget|gateway-test-file-size-budget|tsc-never-loaded-tests-ratchet` : **200 suites et 2 693 tests verts**, et `tsc` sort en 0. Résultat rejoué par l'orchestrateur.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 8 mutations : 6 attrapées par le lot, M2 (ordre des lectures) attrapée par le témoin QA (`67246cc5c`), et M7 (garde d'ancre) attrapée par le témoin ajouté ensuite.
  - Réserves 1 (CAS perdu) et 3 (garde sans témoin) : corrigées dans le lot (`9345ae88f`).
  - Réserve 4 (pas de relance sur une pose nulle, un diffuseur absent ou un réessai) : choix assumé, documenté dans `callSummaryLateRefresh.ts`. Le rattrapage repose alors sur le prochain relevé tardif.
- **Limites** :
  - Le CAS `update({ where: { id, updatedAt } })` n'a pas été exercé sur un vrai MongoDB. Deux écritures dans la même milliseconde le rendraient inopérant.
  - Aucun essai sur plusieurs instances, ni en staging.

### Cycle suivant : par où reprendre

0. Si la PR de #20747 n'est pas fusionnée : lire son `ci.yml` en `workflow_dispatch`. S'il est vert, fusionner `dev` dans la branche, puis la PR.
1. **#20726** (une seule source de la grâce, iOS et SDK), **#20335** (iOS, à coordonner avec la routine iOS).
2. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging, à étendre à la bulle tardive et à son miroir), #11932, #12236, #16933.

## Cycle 85 — 2026-11-28

- **Base** : `origin/dev` @ `92950be45`. La PR #20774 du cycle 84 (#20747) était déjà fusionnée (`24baa401f`). L'issue restait ouverte : elle a été fermée, avec sa preuve en commentaire.
- **Branche** : `claude/determined-volta-20726`, qui contient `dev` @`75125484c`.
- **Objectif** : **#20726**. La grâce de retrait n'a plus qu'une source, et la conversion `Duration` → secondes non plus.
- **Livré** (iOS + SDK + doc du kit, aucun fichier de `Features/Call/Views/`) :
  - `MeeshyCore/Utils/Duration+TimeInterval.swift` (nouveau) : `Duration.timeInterval`, la seule lecture `secondes + attosecondes / 1e18`. Elle est appelée par `CallMonotonicClock.seconds`, `MeeshyGlassPillPresenceRule.stowedFor` et `ScrollMotionFromOffset` (le `seconds(_:)` privé de ce dernier est retiré).
  - `CallChromeVisibility.acceptsTouches` délègue à la règle du kit, sans garde propre. L'ancien `hiddenFor >= 0` répétait `stowedFor >= 0`.
  - Les vecteurs K10 ont deux lignes de plus, `stowed`, `-0.05` → `false` (avec et sans « réduire les animations »). La loi est écrite dans `K10-MeeshyGlassPill.md`.
- **Tests** :
  - `DurationTimeIntervalTests` (SDK) : la conversion (0, 1,5 s, négatif, 1 attoseconde, 1 ns), une garde « aucune lecture de `attoseconds` hors de la source » (≥ 100 fichiers balayés) et la garde des trois sites.
  - `CallChromeInteractionTests` : −0,05 caché ⇒ refus, visible ⇒ accepté, et une garde de texte « pas de garde propre ».
  - Le rouge est raisonné par mutation (pas de Swift dans le conteneur). Les gardes de texte tombaient sur l'arbre d'avant.
  - Gardes iOS rejouées sur l'arbre fusionné : house rules (42), cohésion, inscription (2 076) et couleurs, toutes ok.
  - CI en `workflow_dispatch` sur `0ddd69494f` : `sdk-tests.yml` 46113339007 et `ios.yml` 46113341558.
- **QA** (indépendante) : **favorable avec réserves**.
  - Équivalence vérifiée cas par cas.
  - Le seul écart numérique est le délai de défilement, passé de `* 1e-18` à `/ 1e18`. Il bouge d'un ulp pour certaines durées (environ 1e-17 s), et le nouveau résultat est le bon arrondi.
  - Réserves 1 et 3 ouvertes en **#20788** (une 4e conversion, `StoryTrayProjection`, et la garde à élargir) et **#20789** (la loi de grâce K10 sur Android et le web). La réserve 4 (`nonisolated` redondant dans MeeshyCore) est inoffensive.
- **Limites** : la compilation n'est prouvée que par la CI. Rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de #20726 n'est pas fusionnée : lire les runs 46113339007 (SDK) et 46113341558 (iOS). S'ils sont verts, fusionner `dev` dans la branche, puis la PR.
1. **#20335** (iOS, à coordonner avec la routine iOS), **#20788**.
2. #13775, #20348, #20257, #20280, #20288, puis #20185 (recette staging), #11932, #12236, #16933, #20789 (kit, hors appels).

## Cycle 86 — 2026-11-28

- **Base** : `origin/dev` @ `be1f816c9`. La PR #20790 du cycle 85 (#20726) est fusionnée et l'issue fermée.
- **Branche** : `claude/determined-volta-lk211d`.
- **Objectif** : **#20348**. iOS, Android et le web lisent pareil une estimation de débit hors bornes et un RTT absent de la paire élue.
- **PR** : #20798, vers `dev`. `dev` @`be1f816c9` et ses suivants sont fusionnés dans la branche.
- **Livré** :
  - **Débit.** `bitrateEstimate` (web), `CallStatValue.bitrateEstimate` (iOS, Android) et la borne nommée de 2 147 483 647 b/s. Une estimation non finie, ≤ 0 ou au-delà de la borne vaut « pas d'estimation ».
    - Avant, Android saturait la valeur, donc le palier EXCELLENT. iOS gardait tout jusqu'à 2^53.
    - `count` ne change pas pour les paquets et les octets.
  - **RTT.** On lit la paire élue, puis l'`electionOrder`, puis le `roundTripTime` du premier `remote-inbound-rtp` de `streamOrder` dont la valeur est finie et ≥ 0.
    - iOS et Android rendaient 0 au lieu de faire ce repli.
    - Le web prenait l'ordre du relevé.
  - **Collecte.** `roundTripTime` est ajouté aux clés numériques collectées : `RawEntry.numericKeys` sur iOS, `CallStatsCollector.NUMERIC_KEYS` sur Android. Il y manquait des deux côtés.
- **Tests** :
  - Rouge : `7f95b9665`. Web : 3 échecs sur 34. Android `:core:model` : référence non résolue.
  - Vert :
    - web `src/lib/calls/` : 2 511 tests passés, 0 échec ;
    - `tsc` web : sortie 0 ;
    - Android `jvm-check -PjvmCheckModelOnly` : `CallStatValueTest` à 30 sur 30 ;
    - gardes iOS : house rules (42), cohésion, inscription (2 077) et couleurs, toutes ok.
  - L'orchestrateur a rejoué `call-quality.test.ts` : 35 sur 35.
  - Swift et `:sdk-core` ne sont prouvés que par la CI : `ci.yml`, `ios.yml` et `android.yml` sont lancés en `workflow_dispatch`.
- **QA** (indépendante) : **favorable avec réserves**.
  - 11 mutations par plateforme. Deux survivaient : un RTT infini, et `>= 0` changé en `> 0`. Le témoin `951134810` les tue.
  - Aucun consommateur ne supposait la saturation.
  - Aucun seuil RTT ne déclenche de raccrochage ni de redémarrage ICE.
  - Réserve 3 ouverte en **#20797** : une `currentRoundTripTime` aberrante sur la paire élue ne cède pas au repli. C'est cohérent sur les trois plateformes, et ça l'était déjà avant le lot.
- **Limites** :
  - Rien n'a été vérifié sur appareil.
  - Effet visible : sans `currentRoundTripTime` sur les paires, iOS et Android lisent maintenant le RTT réel au lieu de 0. Le palier, l'encodage et la survie en audio seul le suivent.

### Cycle suivant : par où reprendre

0. Si la PR #20798 n'est pas fusionnée : lire les runs `ci.yml`, `ios.yml` et `android.yml` lancés en `workflow_dispatch` sur sa tête. S'ils sont verts, fusionner `dev` dans la branche, puis la PR, et fermer #20348.
1. **#20797** (même zone, petit), **#20257** (causes de limitation iOS), **#20788**, **#20335** (iOS, à coordonner avec la routine iOS).
2. #13775, #20280, #20288, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 87 — 2026-11-28

- **Base** : `origin/dev` @ `4636b84ed3`. La PR #20798 du cycle 86 (#20348) est fusionnée et l'issue fermée.
- **Branche** : `claude/determined-volta-wdoo4c`.
- **Objectif** : **#20797**. Une mesure de paire non finie ou négative compte comme absente, sur les trois miroirs.
- **Livré** (web, iOS, Android ; aucun fichier de `Features/Call/Views/`) :
  - `pairMeasure` parcourt `[élue] + electionOrder` et rend la première `currentRoundTripTime` finie et ≥ 0. À défaut, c'est le RTT du pair, puis 0.
  - Le prédicat est partagé avec `remoteRoundTripTime` : `validMeasure` sur le web, `isValidMeasure` sur iOS et Android.
  - Un 0 (et -0) reste une mesure : il arrête le repli.
  - Avant, une paire élue NaN, infinie ou négative était ramenée à 0, ce qui donnait le palier « excellent ».
  - Aucun payload, événement ni champ persisté ne change.
- **Tests** :
  - Rouge : `38255ad297`. Web : 4 échecs sur 2 517. Android `CallStatValueTest` : 4 échecs sur 35.
  - Vert :
    - web `src/lib/calls/` : 2 519 sur 2 519 ;
    - `tsc` web : sortie 0 ;
    - Android `jvm-check -PjvmCheckModelOnly` : 19 586 tests, 0 échec ;
    - gardes iOS : house rules (42), cohésion, inscription (2 077) et couleurs, toutes ok.
  - L'orchestrateur a rejoué `call-quality.test.ts` (41 sur 41) et `src/lib/calls/` (2 519 sur 2 519).
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - Les trois miroirs ont été comparés ligne à ligne.
  - Mutations : 6 par miroir. Une survivait sur le web et sur Android (« seule la première paire suivante est validée »). Elle est tuée par `4c9ec58712`, qui ajoute 2 témoins par miroir, dont -0.
  - Le mutant `typeof` du web est équivalent.
  - Réserves : Swift n'est prouvé que par `ios.yml`, et Android que par `android.yml`.
- **Limites** :
  - Rien n'a été vérifié sur appareil.
  - La paire de repli peut être une paire de sondage portant une valeur ancienne. C'était déjà le cas quand le champ était absent.

### Cycle suivant : par où reprendre

0. Si la PR de #20797 n'est pas fusionnée : lire les runs `ci.yml`, `ios.yml` et `android.yml` lancés en `workflow_dispatch` sur sa tête. S'ils sont verts, fusionner `dev` dans la branche, puis la PR, et fermer #20797.
1. **#20257** (causes de limitation iOS), **#20280** (codec émis quand rien n'est reçu), **#20788**, **#20335** (iOS, à coordonner avec la routine iOS).
2. #13775, #20288, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 88 — 2026-11-28

- **Base** : `origin/dev` @ `36e875bac`.
  - La PR #20810 du cycle 87 (#20797) était encore ouverte. Elle avait trois CI vertes en `workflow_dispatch` sur `34d8ace5c` (`ci.yml` 46142788907, `ios.yml` 46142783206, `android.yml` 46142786226), et sa tête `4128a58b4` contenait `dev` @`89dd86fc4`.
  - `dev` n'avait touché aucun fichier d'appel depuis. Rejoué sur l'arbre fusionné : `bun test src/lib/calls/` passe 2 519 sur 2 519, et `tsc` sort en 0.
  - La PR est fusionnée (`36e875bac`) et #20797 est fermée.
- **Branche** : `claude/determined-volta-mvmlel`.
- **Objectif** : **#20280** et **#20257**, dans une seule PR (même réducteur, même test de codec).
- **Livré** :
  - **Codec (#20280).** Quand aucun `inbound-rtp` ne résout son codec, iOS (`CallStats.reduce`) et Android (`CallStats.reduce`) prennent le premier `outbound-rtp` de `streamOrder` qui se résout, comme `receivedCodecMime` sur le web. Sinon, `nil`. Le site unique est `streamCodecMime` sur chaque plateforme.
  - Le `codecId` des `outbound-rtp` était déjà collecté, sur iOS (`RawEntry(id:type:raw:)`) comme sur Android (`CallStatsCollector.rawEntries`).
  - **Causes de limitation (#20257).** iOS ne compte plus que `bandwidth`, `cpu`, `none` et `other` (`CallAnalyticsRecorder.limitationReasons`), comme `LIMITATION_REASONS` sur Android. Une cause inconnue ne peut plus devenir la cause dominante.
  - Le test `test_reduce_codec_usesFirstInboundRTPCodecId` devient `…usesTheFirstInboundRTPOfTheStreamOrder` (règle #20221).
- **Tests** :
  - Rouge `e6e123503`. Android : 2 échecs sur 14 (`opus` attendu, `null` obtenu ; `VP8` attendu, `null` obtenu). iOS : rouge raisonné, faute de compilateur Swift.
  - Vert Android : `jvm-check -PjvmCheckModelOnly --tests 'me.meeshy.sdk.model.call.*'` passe 2 316 tests, 0 échec.
  - Gardes iOS : inscription (2 078), house rules (42), cohésion et couleurs, toutes ok.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - Mutations Android : 7 au total, dont 6 tuées par le lot.
  - La 7e, « le repli lit tout type sauf `inbound-rtp` », survivait. Elle compte en pratique, parce que les `remote-*-rtp` portent un `codecId`. Elle est tuée par `15f06150f`, qui ajoute un témoin Android et son miroir iOS.
  - Sur iOS, par raisonnement : retirer `none` ou `other` survivait. C'est tué par `test_payload_noneOrOtherAlone_isTheDominantCause`.
  - La passerelle accepte n'importe quel codec (`z.string().max(50)`) et n'importe quelle cause (`max(20)`, une cause inconnue est repliée sur `other`). Rien ne change dans la charge.
  - Réserves :
    1. `codec` peut maintenant être le codec ÉMIS, comme sur le web. Un lecteur de l'analytique ne doit pas le lire comme « reçu ».
    2. Le découpage d'un mime mal formé diffère entre le web et le natif, depuis avant ce lot : ouvert en **#20829**.
    3. Le témoin Android de `other` manque : ouvert en **#20830**.
- **Limites** :
  - Swift n'est prouvé que par `ios.yml`.
  - Rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de #20280 et #20257 n'est pas fusionnée : lire les runs `ios.yml` et `android.yml` lancés en `workflow_dispatch` sur sa tête. S'ils sont verts, fusionner `dev` dans la branche, puis la PR.
1. **#20830** (petit, Android), **#20829** (trois miroirs), **#20788**, **#20335** (iOS, à coordonner avec la routine iOS).
2. #13775, #20288, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 89 — 2026-11-28

- **Base** : `origin/dev` @ `8d4c79d8a`. La PR #20831 du cycle 88 (#20280, #20257) a été fusionnée pendant ce cycle (`178cb2eb9`), après que `ios.yml` 46159923401 est passé au vert et que `dev` a été fusionnée dans sa branche (`4140a20d4`, gardes iOS rejouées sur l'arbre fusionné).
- **Branche** : `claude/determined-volta-l6lpqr`.
- **Objectif** : **#20288**. Sur Android, le chrono d'un film de montage pendant l'appel ne saute plus quand l'heure murale change.
- **Livré** (Android seulement) :
  - L'ancre `recordingStartedAtMillis` et le chrono lisent la même horloge monotone, `CallClock.elapsedMs`, par `callCaptureClock(clock)`.
  - La durée est une loi pure, `CallCaptureMachine.recordingElapsedMillis`, bornée à ≥ 0, et `null` hors film. Le composable `CallCaptureRecordingStop` la reçoit en paramètre et ne lit plus `System.currentTimeMillis()`.
  - Les noms de fichiers en galerie (`stamp`) restent à l'heure murale. Rien de persisté ni d'envoyé ne change de sens.
- **Tests** :
  - Rouge : `0fa63212f`, une erreur de compilation (`recordingElapsedMillis` non résolu).
  - Vert : `62b713553`. `CallCaptureMachineTest` passe 12 tests sur 12 avec `jvm-check -PjvmCheckModelOnly`.
  - Le témoin `CallCaptureControllerTest` (heure murale −1 h, monotone +3 s, durée attendue 3 000 ms) n'est prouvé que par `android.yml`.
- **QA** (indépendante) : **favorable avec réserves**.
  - Mutations :
    - M1, retirer `coerceAtLeast` : tuée, mesurée.
    - M2, rendre 0 hors film : tuée, mesurée.
    - M3 et M4, revenir à l'heure murale dans le contrôleur : tuées par raisonnement.
    - M5, revenir à l'heure murale dans le composable : **survit**.
  - Réserves ouvertes : **#20844** (témoin du câblage et `rememberUpdatedState`) et **#20843** (iOS garde le même défaut, dans `CallModeCarousel.swift`, à coordonner avec la routine iOS).
- **Limites** : rien n'a été vérifié sur appareil. `:feature:calls` ne compile pas localement, il n'est prouvé que par `android.yml`.

### Cycle suivant : par où reprendre

0. Si la PR #20845 (#20288) n'est pas fusionnée : lire son run `android.yml` en `workflow_dispatch`. La tentative 1 de 46172114109 n'est tombée que sur `:feature:chat` `ContactCardAccountsUiTest` (`ComposeTimeoutException`), hors du lot et vert sur `dev`. Ensuite, fusionner `dev` dans la branche, puis la PR.
1. **#20829** (mime mal formé, trois miroirs), **#20830** (témoin `other` sur Android), **#20844**, **#20788**.
2. #20843 et #20335 (iOS, à coordonner avec la routine iOS), #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 90 — 2026-11-28

- **Base** : `origin/dev` @ `f841d88d1`. La PR #20845 du cycle 89 (#20288) avait été fusionnée (`f841d88d1`), et #20288 était fermée.
- **Branche** : `claude/determined-volta-i6gkph`.
- **Objectif** : **#20829** et **#20830**. Le nom de codec se tire d'un `mimeType` par une seule règle sur les trois miroirs, et Android a un témoin pour chacune des causes de limitation `none` et `other`.
- **Livré** :
  - **La règle (#20829)** : le nom de codec est le segment qui suit le premier `/`, jusqu'au suivant. S'il est vide ou s'il n'y a pas de `/`, il n'y a pas de codec.
  - Le site unique est `subtype` sur le web (`call-quality.ts`), `CallStats.codecName` sur Android et `CallStats.codecName(fromMime:)` sur iOS.
  - Avant : iOS et Android rendaient le mime entier quand il n'avait pas de `/`, rendaient `"audio"` pour `"audio/"` et prenaient le dernier segment, et le web rendait `""` pour `"audio/"`.
  - Sur le fil, un codec absent part en `"unknown"` sur les trois clients. Le schéma de la passerelle (`codec: z.string().max(50)`) ne change pas.
  - **Le témoin (#20830)** : `CallAnalyticsMediaTest`, « none seul et other seul deviennent chacun la cause dominante ».
- **Tests** :
  - Rouge `0709cc55a`. Web : 2 519 réussis et 1 échec (`Received: ""` pour `audio/`). Android : `CallStatsTest`, 42 tests et 1 échec.
  - Vert `a0b346aa9`. Web : `bun test src/lib/calls/` passe 2 520 sur 2 520 (rejoué par l'orchestrateur sur `call-quality.test.ts` : 44 sur 44). Android : `jvm-check -PjvmCheckModelOnly` sur `call.*` passe 2 325 tests, sans échec.
  - Gardes iOS : house rules (42), cohésion, inscription (2 078) et couleurs, toutes ok.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 13 mutations mesurées sur le web et sur Android. Toutes sont tuées sauf W3 (retirer la garde `includes('/')` sur le web), qui est équivalente.
  - La mutation « retirer `other` de `LIMITATION_REASONS` » est tuée par le nouveau témoin.
  - Les trois miroirs sont identiques sur `""`, `"/"`, `"audio//x"`, `"/opus"`, `"video/VP8/extra"` et sur les espaces.
  - Réserves ouvertes : **#20861** (iOS découpe en graphèmes, pas en scalaires ; sans effet sur les mimes ASCII) et **#20862** (le codec retenu pour le bilan d'appel diverge entre les miroirs ; Android envoie toujours `"unknown"`).
- **Limites** : Swift n'est prouvé que par `ios.yml`, et rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de #20829 et #20830 n'est pas fusionnée : lire les runs `ios.yml` 46187779013 et `android.yml` 46187782163 sur `a0b346aa9`. S'ils sont verts, fusionner `dev` dans la branche, puis la PR.
1. **#20862** (Android n'envoie jamais le codec réel), **#20844**, **#20861**, **#20788**.
2. #20843 et #20335 (iOS, à coordonner avec la routine iOS), #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 91 — 2026-11-28

- **Base** : `origin/dev` @ `4b08245a4`. La PR #20863 du cycle 90 (#20829, #20830) était fusionnée, et les deux issues étaient fermées.
- **Branche** : `claude/determined-volta-l9oqzg`.
- **Objectif** : **#20862**. Le codec du bilan d'appel (`call:analytics`) suit la même règle sur les trois miroirs : le dernier codec NON NUL relevé pendant l'appel, sinon `"unknown"`, coupé à 50 unités.
- **Livré** (le web, référence, ne change pas) :
  - **Android** : `CallQualitySample.codec` est porté par `WebRtcCallQualitySampler` ; `CallAnalytics.plusSample` garde le codec précédent si l'échantillon n'en a pas ; `wireFields` envoie `(codec ?: "unknown").take(50)` au lieu de la constante `"unknown"`.
  - **iOS** : `CallAnalyticsRecorder.recordCodec(_:)` ignore `nil`, appelé à côté de `recordMedia` dans `didCollectStats`. Le payload lit le codec du recorder ; `CallAnalyticsContext` n'a plus de champ `codec`, et `lastKnownStats?.codec` n'est plus lu pour l'analytique. `resetAccumulators` l'oublie entre deux appels.
  - Aucun schéma, événement ni champ du fil ne change (`codec: z.string().max(50)`, `call-schemas.ts:463`). La passerelle reçoit désormais de vrais codecs depuis Android.
- **Tests** :
  - Rouge `734b5f7dd` : Android échoue à la compilation (`No parameter with name 'codec'`), iOS aussi (`recordCodec` absent, raisonné).
  - Vert `d2dab868e` : `jvm-check -PjvmCheckModelOnly --tests 'me.meeshy.sdk.model.call.*'` passe 2 330 tests, 0 échec (`CallAnalyticsTest` : 20, dont 5 nouveaux). Gardes iOS : house rules (42), cohésion, inscription (2 078), couleurs : toutes ok.
  - `:feature:calls` (témoin du sampler) et XCTest ne sont prouvés que par `android.yml` 46203347306 et `ios.yml` 46203345694 (`workflow_dispatch` sur `d2dab868e`).
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**. 12 mutations : 7 Android mesurées et tuées, 1 Android et 3 iOS raisonnées et tuées ; **I4 survit** (retirer l'appel `recordCodec` du délégué iOS).
  - Réserves ouvertes : **#20882** (témoin de comportement du relevé iOS), **#20883** (iOS ne relève pas pendant une reconnexion ; coupe par graphème), **#20884** (le résumé persisté Android perd le codec, antérieur au lot).
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de #20862 n'est pas fusionnée : lire les runs `ios.yml` 46203345694 et `android.yml` 46203347306. S'ils sont verts, fusionner `dev` dans la branche, puis la PR, et fermer #20862.
1. **#20884** (petit, Android), **#20882** (iOS), **#20844**, **#20861**, **#20788**.
2. #20883, #20843 et #20335 (iOS, à coordonner avec la routine iOS), #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 92 — 2026-11-29

- **Base** : `origin/dev` @ `24a17f99b`. La PR #20885 du cycle 91 (#20862) était fusionnée, et #20862 était fermée.
- **Branche** : `claude/determined-volta-fzy9fu`, **PR #20904**.
- **Objectif** : **#20884**. Sur Android, le résumé de qualité persisté à la fin d'un appel (`CallQualitySummaryStore`) porte le codec, avec la même règle que l'analytique (#20862).
- **Livré** (Android seulement) :
  - `CallQualitySample.toPersistedStats(lastKnownCodec)` prend le codec du dernier relevé, sinon le dernier codec non nul de l'appel, sinon `null`. `"unknown"` n'est jamais persisté.
  - `CallAnalyticsController.persistSummary` passe `analytics?.codec`, qui est encore posé puisque `persistSummary` précède `analytics = null` dans `report`.
  - Ni la clé, ni le type stocké, ni le fil ne changent.
- **Tests** :
  - Rouge `ce1993467` : `No parameter with name 'lastKnownCodec'`.
  - Vert `ac63191e4` : `jvm-check -PjvmCheckModelOnly --tests 'me.meeshy.sdk.model.call.*'` passe 2 333 tests, 0 échec.
  - Témoins `:feature:calls` (`CallAnalyticsSnapshotsTest`) : celui du câblage, plus deux ajoutés par la QA (`aa59911a6`) : aucun codec ni aucune statistique d'un appel précédent n'arrive dans le résumé du suivant. Ils ne sont prouvés que par `android.yml`.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 10 mutations : 5 mesurées et tuées ; 5 raisonnées, dont 2 survivaient (pas de remise à zéro de `analytics` ou de `lastSample` dans `begin()`) avant les deux témoins ajoutés.
  - Réserve faible : le codec persisté n'est pas coupé à 50 caractères comme sur le fil, sans impact (valeur négociée localement par WebRTC).
- **Limites** : `read()` du résumé n'a aucun lecteur en production. Le gain est latent, jusqu'à ce qu'un écran le relise. Rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR #20904 n'est pas fusionnée : lire son run `android.yml` en `workflow_dispatch` sur la tête de la branche. S'il est vert, fusionner `dev` dans la branche, puis la PR, et fermer #20884.
1. **#20882** (iOS), **#20844**, **#20861**, **#20788**.
2. #20883, #20843 et #20335 (iOS, à coordonner avec la routine iOS), #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 93 — 2026-11-29

- **Base** : `origin/dev` @ `7d230caa7`. La PR #20904 du cycle 92 (#20884) était fusionnée (`6411f6dc0`), et #20884 était fermée.
- **Branche** : `claude/determined-volta-gcr9zp`.
- **Objectif** : **#20882** (témoin de comportement du relevé du codec iOS) et **#20844** (témoin du chrono du film de montage Android, `rememberUpdatedState`).
- **Livré** (tests surtout, un correctif Android sans effet visible) :
  - **iOS (#20882)** : `CallManagerCodecRecordingTests` passe par le délégué réel `webRTCService(_:didCollectStats:…)`.
    - En `.connected`, un relevé `opus` puis un relevé sans codec : le bilan dit `opus`.
    - En `.reconnecting`, le bilan dit `unknown`.
    - Le test restaure l'état du singleton et vide la file principale pour que la reprise des vocaux (`resumeAfterSystemCall`) tourne avant le test suivant.
    - Aucun code de production touché. Le fichier est inscrit à la main au `project.pbxproj`.
  - **Android (#20844)** : `rememberRecordingElapsed` porte la boucle du chrono et relit la dernière source par `rememberUpdatedState`. `CallCaptureRecordingChronoTest` (Robolectric) a 4 témoins :
    1. la valeur affichée ;
    2. le changement de source sans redémarrage ;
    3. le câblage au vrai `CallCaptureController` ;
    4. une garde de source qui refuse `currentTimeMillis`.
- **Tests** : rien n'a pu être compilé ici (ni Xcode, ni AGP hors ligne). La preuve n'est que par `ios.yml` et `android.yml` en `workflow_dispatch`. Les gardes iOS sont vertes : house rules (42), cohésion, inscription (2 080), pbxproj, couleurs.
- **QA** (`auditeur-adversarial`) : **favorable avec réserves**, 10 mutations raisonnées.
  - iOS-1 à 3 et Android A-1 à A-4 sont tuées. A-5 n'est tuée que par la garde de texte. A-6 et A-7 survivent.
  - La QA a corrigé un témoin Android probablement rouge sur le code juste (`waitForIdle` avant l'avance de l'horloge).
  - La réserve 1 (effets de bord du singleton iOS) est soldée dans le lot. Les réserves 2 et 3 sont ouvertes en **#20928**.
- **`dev` rouge sur Android, réparé dans le lot (#20936)** : depuis #20878, deux cliquets de `:sdk-ui` tombaient. `SheetExitRatchetTest` comptait 19 occurrences pour un plafond de 18, et `ReduceMotionRatchetTest` 104 pour 102. Le fichier en cause était `GamePhotoInvitationSlot.kt`. Il passe à `MeeshyAnimatedVisibility(value = banner)`, avec `meeshyEnter` / `meeshyExit` sous `LocalReduceMotion`. Aucun plafond n'est relevé.
- **Preuves CI** (`workflow_dispatch`) :
  - `android.yml` 46232617336, vert, sur `552348784`. Le run 46230895056, sur `9c34265df`, n'était tombé que sur ces deux cliquets : les 4 témoins du chrono y passaient déjà.
  - `ios.yml` 46230897476, sur `9c34265df` : build vert et quatre tranches de tests vertes. La fusion de `dev` n'apporte aucun changement iOS.
- **Limites** : rien n'a été vérifié sur appareil. Le test iOS pilote `CallManager.shared` dans un état actif (effets du `didSet`), ce qui est sans précédent dans la suite. S'il se montre instable, il faudra une couture qui évite le `didSet`.

### Cycle suivant : par où reprendre

0. Si la PR #20929 (#20882, #20844, #20936) n'est pas fusionnée : lire ses runs `ios.yml` et `android.yml` en `workflow_dispatch`. S'ils sont verts, fusionner `dev` dans la branche, puis la PR, et fermer les deux issues.
1. **#20905** (petit, Android), **#20928**, **#20861**, **#20788**.
2. #20883, #20843 et #20335 (iOS, à coordonner avec la routine iOS), #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 94 — 2026-11-29

- **Base** : `origin/dev` @ `1763a8204`. La PR #20929 du cycle 93 était fusionnée, et #20882 et #20844 étaient fermées.
- **Branche** : `claude/determined-volta-j1a43h`.
- **Objectif** : **#20928** et **#20905**.
  - #20928 : le chrono du film de montage Android est lu par TalkBack, et son alignement à la seconde est tenu par un témoin.
  - #20905 : le codec persisté est borné comme sur le fil.
- **Livré** (Android seulement) :
  - **#20928** : la rangée du chrono porte `contentDescription` « Enregistrement, m:ss » (nouvelle clé `call_mode_recording_elapsed`, `android-only`, dans les 7 langues). Avant, elle était muette (`clearAndSetSemantics { }`).
  - Trois témoins Robolectric s'ajoutent à `CallCaptureRecordingChronoTest` :
    1. « 0:01 » est lu depuis le vrai contrôleur ;
    2. 5 400 ms plus 600 ms donnent « 0:06 », ce qui tue `delay(1_000L)` ;
    3. une nouvelle source n'est lue qu'au tick suivant, ce qui tue l'ajout de clé à `produceState`.
  - **#20905** : `CallAnalytics.boundedCodec` est la seule borne (50 unités), sur le fil comme dans `toPersistedStats`. Ni le fil ni la clé DataStore ne changent.
- **Tests** :
  - Rouge `601aeaf73` : 2 335 tests, 2 échecs. Vert `1b1e89e4a` : 2 335 tests, 0 échec (`jvm-check -PjvmCheckModelOnly --tests 'me.meeshy.sdk.model.call.*'`).
  - Les témoins de `:feature:calls` ne sont prouvés que par `android.yml` (run 46244101093, `workflow_dispatch` sur `1b1e89e4a`).
  - Gardes vertes : i18n `--check`, 219 tests i18n, budget de fichiers, arêtes de features.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 10 mutations, toutes tuées : 5 mesurées sur `core/model`, 5 raisonnées sur `:feature:calls`.
  - Réserves ouvertes :
    - **#20956** : iOS cache encore ce chrono à VoiceOver, à coordonner avec la routine iOS.
    - **#20958** : recette TalkBack sur appareil, pour vérifier qu'il n'annonce pas la durée à chaque seconde.
    - **#20959** : borne au magasin, pas seulement au producteur.
- **Fusion** : la PR **#20960** est fusionnée après le run `android.yml` 46246599651, vert sur `2b4fd289a` (le run 46244101093 avait été interrompu par l'arrêt du runner). La PR **#20977** (branche `claude/determined-volta-mfkupp`), ouverte plus tard par une autre exécution de la routine sur les mêmes issues, fait doublon : elle est à fermer sans fusion.
- **Limites** : rien n'a été vérifié sur appareil. Le verbosity-native `android:feature/calls` est à 549 libellés pour un budget de 519 : le dépassement existait avant le lot, qui en ajoute un.

### Cycle suivant : par où reprendre

0. Si la PR de #20928 et #20905 n'est pas fusionnée : lire le run `android.yml` 46244101093 (ou un run plus récent sur la branche). S'il est vert, fusionner `dev` dans la branche, puis la PR, et fermer les deux issues.
1. **#20959** (petit, Android), **#20861**, **#20788**, #20958 (appareil).
2. #20956, #20883, #20843 et #20335 (iOS, à coordonner avec la routine iOS), #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 95 — 2026-11-29

- **Base** : `origin/dev` @ `0865f0401`. La PR #20929 du cycle 93 était fusionnée. La PR #20977 du cycle 94 (#20905, #20928) était encore ouverte : son run `android.yml` 46258463171 n'était tombé que sur `:feature:kit` `KitCatalogSnapshotTest` (22 cas, `Failed to fetch maven artifact org.robolectric:android-all-instrumented`), une panne d'infrastructure hors du lot. `dev` a été fusionnée dans sa branche (`c8c32a4e0`, sans conflit) et `android.yml` relancé en `workflow_dispatch`.
- **Branche** : `claude/determined-volta-9gj65b`.
- **Objectif** : **#20861** (iOS cherche le `/` d'un mimeType parmi ses scalaires Unicode, comme le web et Android) et **#20788** (une `Duration` ne se lit en secondes que par `Duration.timeInterval`).
- **Livré** :
  - `CallStats.codecName(fromMime:)` parcourt `unicodeScalars` au lieu des graphèmes. Sur `"audio/\u{301}opus"`, `"\u{600}/opus"`, `"audio/\u{200D}opus"` et `"audio/opus/\u{301}"`, l'ancienne version divergeait du web et d'Android.
  - `StoryTrayProjection.freshnessWindow` lit `expirySweepInterval.timeInterval`. La valeur reste 60 s.
  - La garde `source_noAttosecondsOutsideTheSource` refuse aussi `.components.seconds` et `.components.attoseconds` hors de la source unique.
  - Aucun fil, schéma ni fichier de `Features/Call/Views` n'est touché.
- **Tests** :
  - Rouge `dc82c46d5`. iOS, raisonné : le graphème `"/\u{301}"` n'est pas égal à `"/"`, donc la fonction rendait `nil`. La garde, simulée au `grep`, trouvait `StoryTrayProjection.swift:58`.
  - Vert `90f896910`. Témoins de la QA : `bc56215d9`.
  - Web : `bun test src/lib/calls/call-quality.test.ts`, 44 sur 44 et 112 `expect` (rejoué par l'orchestrateur).
  - Gardes iOS : house rules (42), cohésion, inscription (2 080), couleurs (168 et 408) : toutes ok.
  - Android ne tourne pas hors ligne (`libsignal-client`, 403 du proxy). Swift et Kotlin ne sont prouvés que par `ios.yml`, `sdk-tests.yml` et `android.yml`.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 21 entrées comparées sur les trois miroirs, 0 divergence.
  - 12 mutations : W1 à W4 mesurées et tuées ; W5 et S2 (premier `/` par scalaire, nom par graphème) survivaient et sont tuées par `bc56215d9`.
  - G2 et G3 (lecture des components en deux temps, ou sur deux lignes) survivent : ouvert en **#20996**.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. La PR #20977 a été fermée sans fusion : elle faisait doublon avec la PR #20960 (même lot, #20905 et #20928), déjà fusionnée dans `dev` en `79f06f29f`. La branche `claude/determined-volta-mfkupp` est conservée, sans rien à reprendre.
1. La PR #20997 (#20861, #20788) est fusionnée dans `dev` en `305ba083d`. Elle a été prouvée par `ios.yml` 46274574320, `sdk-tests.yml` 46274108544 et `android.yml` 46274577688. Les deux issues sont fermées.
   - Avant de lancer un lot, relever les PR ouvertes de la routine sur les mêmes issues : deux exécutions ont livré #20905 et #20928 en double.
   - #21011 (course de `AttachmentDownloadCenter.awaitEnd`, hors appels) peut rougir `android.yml` sans que le lot y soit pour quelque chose.
2. **#20996**, #20975 et #20976 (iOS ; #20975 touche `Features/Call/Views`, à coordonner avec la routine iOS), #20883, #20843, #20335, #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 96 — 2026-11-29

- **Base** : `origin/dev` @ `3907da5ae`. Aucune PR de la routine n'était ouverte ; la PR #20997 du cycle 95 était fusionnée.
- **Branche** : `claude/determined-volta-77fjzy`.
- **Objectif** : **#20996**. La garde `source_noAttosecondsOutsideTheSource` refuse toute lecture de la propriété `.components` hors de `Duration+TimeInterval.swift`, y compris en deux temps (`let p = d.components`), par déstructuration ou sur deux lignes.
- **Livré** (tests iOS seulement, un fichier : `DurationTimeIntervalTests.swift`) :
  - `lecturesDeComponents(dans:admis:)` cherche `.components` non suivi de `(` et non prolongé par un identifiant, sur le code sans commentaires `//`.
  - Les receveurs non-`Duration` sont admis fichier par fichier : `property` (`VCardParser.swift`), `color` (`CallFrameRenderer+OrnamentPieces.swift`). Un test exige que chaque entrée lise encore `.components`, pour que la liste ne se périme pas.
  - Six témoins sur des chaînes littérales, dont la mutation « variable intermédiaire ».
- **Tests** : rouge `e8e717be6`, vert `493c0ae1b`. Pas de Swift ici : l'expression a été rejouée en Python sur les 7 racines de la garde (5 040 fichiers, 0 lecture refusée, 4 lectures admises) et sur les six témoins. La preuve Swift est `sdk-tests.yml` en `workflow_dispatch` (run 46290621385).
- **QA** (`auditeur-adversarial`) : **favorable avec réserves**. 11 mutations : 8 tuées, 3 survivent sans trou réel (` *` pour `\s*`, filtrage par ligne, liste admise globale). Réserve (a), une `extension Duration` ailleurs qui lit `components` sans point : ouverte en **#21022**.
- **Limites** : aucune compilation locale.

### Cycle suivant : par où reprendre

0. Si la PR de #20996 n'est pas fusionnée : lire le run `sdk-tests.yml` 46290621385 (ou un plus récent sur la branche). S'il est vert, fusionner `dev` dans la branche, puis la PR, et fermer #20996.
1. **#21022** (petit), #20975 et #20976 (iOS ; #20975 touche `Features/Call/Views`, à coordonner avec la routine iOS), #20883, #20843, #20335, #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 97 — 2026-11-29

- **Base** : `origin/dev` @ `566cf1fa8`. La PR #21023 du cycle 96 (#20996) était fusionnée (`8243a7cae`). Aucune PR de la routine n'était ouverte.
- **Branche** : `claude/determined-volta-raoqh0`.
- **Objectif** : **#21022**. La garde `Duration` refuse aussi une `extension Duration` / `extension DurationProtocol` écrite hors de `Duration+TimeInterval.swift`, où `components` se lit sans point.
- **Livré** (tests iOS SDK seulement, un fichier : `DurationTimeIntervalTests.swift`) :
  - `extensionsDeDuration(dans:)` et la garde `source_noDurationExtensionOutsideTheSource`, sur les 7 racines. Liste `extensionsAdmises` vide, avec sa garde de péremption. Contrôle positif : le balayage réel voit la source unique, qui reste exactement `public extension Duration {`.
  - Le motif refuse aussi un préfixe qualifié (`ContinuousClock.Duration`, `Swift.DurationProtocol`) et une clause `where … Self == Duration` sur la même ligne. Il tolère `DurationFormatter` et `Duration.UnitsFormatStyle`.
  - Réserves mineures de l'issue : `` d.`components` `` est refusé ; `receveurLu` remplace `contains("r.components")`, donc `property.components(` ne compte plus comme lecture.
- **Tests** : rouge `eb34f2b69`, vert `f1da8d553`, correctif QA `1df848f58`. Pas de Swift ici : rejeu Python des motifs sur 5 040 fichiers (0 extension refusée, 0 lecture refusée, receveurs admis lus 3 et 1 fois) et sur tous les témoins (verts, rejoué par l'orchestrateur). Preuve Swift : `sdk-tests.yml` en `workflow_dispatch`, run 46324610142 sur `1df848f58`.
- **QA** (`auditeur-adversarial`) : **favorable avec réserves**. 15 mutations, 13 tuées. Elle a trouvé et fermé un trou réel (alias d'horloge, `Self == Duration`). Réserves (alias local `typealias D = Duration`, `where` sur plusieurs lignes, survivant M15) : ouvertes en **#21075**.
- **Limites** : aucune compilation locale ; le comportement ICU des motifs n'est prouvé que par la CI.

### Cycle suivant : par où reprendre

0. Si la PR de #21022 n'est pas fusionnée : lire le run `sdk-tests.yml` 46324610142 (ou un plus récent sur la branche). S'il est vert, fusionner `dev` dans la branche, puis la PR, et fermer #21022.
1. La série des gardes `Duration` est au rendement décroissant : ne prendre #21075 que s'il ne reste rien de plus utile. Préférer #20975 et #20976 (iOS ; #20975 touche `Features/Call/Views`, à coordonner avec la routine iOS), #20883, #20843, #20335, #13775, puis #20185 (recette staging), #11932, #12236, #16933, #20789.

## Cycle 98 — 2026-11-30

- **Base** : `origin/dev` @ `0b0e5f0fa`. La PR #21076 du cycle 97 (#21022) était fusionnée (`f330499b5`), et aucune PR de la routine n'était ouverte.
- **Branche** : `claude/determined-volta-jb6dwv`.
- **Objectif** :
  - **#20959** : le magasin du bilan d'appel Android borne le codec à l'écriture et à la lecture.
  - **#20976** : un témoin « pas encore » tient le chrono du film Android.
- **Livré** (Android seulement) :
  - **#20959** : `DataStoreCallQualitySummaryStore` applique `CallAnalytics.boundedCodec` dans `writeStats` comme dans `readStats`.
    - `boundedCodec` passe d'`internal` à public, parce que le magasin vit dans `:feature:calls`. Il reste la seule borne.
    - Ni la clé `codec` ni le format ne changent. Une valeur courte déjà stockée se relit à l'identique, et un témoin le vérifie.
  - **#20976** : le témoin `the chrono does not tick before the next whole second` part de 5 400 ms et pose l'horloge à 6 100 ms. Après 450 ms, le chrono dit encore « 0:05 ». Après 200 ms de plus, il dit « 0:06 ».
    - L'horloge est posée à 6 100 ms et non à 6 000 : à 6 000, la mutation `delay(value % 1_000L)` tomberait sur des `delay(0)` et gèlerait le test au lieu de le faire échouer.
    - Aucun code de production ne change.
- **Tests** :
  - Commits : rouge `8b0c822c2`, vert `71f4803ce`, chrono `e9cf074ed`, témoin ajouté par la QA `ad1a3703d`.
  - Gradle ne tourne pas ici (`libsignal-client` est refusé par le proxy). Seul le budget de fichiers a pu tourner en local, et il est vert.
  - Preuve CI : `android.yml` 46342573905 (`workflow_dispatch` sur `ad1a3703d`) est **vert**, assemble et tests unitaires comme release R8.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 11 mutations raisonnées.
  - `take` → `takeLast` survivait parce que tous les témoins de borne du dépôt utilisent des chaînes uniformes. La QA l'a tuée avec `ad1a3703d` (50 « a » suivis de 30 « z »).
  - `delay(1_000L - value)`, avec un délai négatif, n'est tuée que par gel.
  - Réserves ouvertes :
    - **#21091** : `take(50)` peut couper une paire de substitution UTF-16, sur les trois miroirs.
    - **#21092** : la marge du témoin du chrono n'est que d'environ 6 images.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR du cycle 98 (#20959, #20976) n'est pas fusionnée : fusionner `dev` dans la branche et relancer `android.yml`. S'il est vert, fusionner la PR, puis fermer les deux issues.
1. **#21092** (petit, Android) et **#21091** (trois miroirs, à faire avec #20883).
2. #20975 (touche `Features/Call/Views`, à coordonner avec la routine iOS), #20883, #20843, #20335, #13775, #20958 (appareil), puis #20185 (recette staging), #11932, #12236, #16933, #20789. #21075 reste en dernier : son rendement est décroissant.

## Cycle 99 — 2026-11-30

- **Base** : `origin/dev` @ `c5b450ec6`, puis `d89ee30bb` fusionnée dans la branche. La PR #21095 du cycle 98 (#20959, #20976) était fusionnée (`e12cfaf7c`), et aucune PR de la routine n'était ouverte.
- **Branche** : `claude/determined-volta-tfojua`.
- **Objectif** : **#21091**. La borne du codec d'appel rend au plus 50 unités UTF-16, la limite de `codec: z.string().max(50)`. Elle ne coupe jamais une paire de substitution, sur les trois miroirs.
- **Livré** :
  - Android : `CallAnalytics.boundedCodec` coupe à 49 quand la 50e unité est une moitié haute. Il reste la seule borne : il sert le fil, le résumé persisté et le magasin.
  - Web : le `.slice(0, 50)` de `analyticsPayload` fait place à `boundedCodec`, qui applique la même règle.
  - iOS : `clipped(_:utf16Limit:)` coupait déjà par graphème en comptant les unités UTF-16. Aucun code de production ne change ; seuls des témoins sont ajoutés.
  - Une chaîne de 50 unités ou moins ressort identique, et l'ASCII long est toujours coupé à 50. Ni le fil ni le schéma ne changent.
- **Tests** :
  - Commits : rouge `e771fee45`, vert `f9db4b91f`, témoins ajoutés par la QA `1e2396859`.
  - Web : `bun test src/lib/calls/` rendait 1 échec sur 2 521 au rouge. Au vert, 2 521 tests passent, puis 2 522 après les témoins de la QA. L'orchestrateur a rejoué `call-analytics.test.ts` sur l'arbre fusionné : 20 sur 20.
  - Gardes iOS : inscription (2 080) et house rules (42) sont vertes.
  - Ni Gradle ni Xcode ne tournent ici. La preuve d'Android et d'iOS est attendue des runs `android.yml` et `ios.yml` en `workflow_dispatch` sur la branche fusionnée.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 11 mutations mesurées sur le web. M6 (`isSurrogate` à la place de `isHighSurrogate`) et les bornes 0xD801 et 0xDBFE survivaient : le témoin « paire finissant sur la 50e unité » ne passait que par le court-circuit des chaînes de 50 unités ou moins. La QA les a tuées avec `1e2396859`, sur les trois miroirs.
  - M4 et M5 survivent, mais elles sont équivalentes.
  - Réserve : iOS coupe par grappe, alors qu'Android et le web coupent par point de code. Sur un drapeau ou une séquence ZWJ à cheval sur la limite, les trois miroirs ne rendent donc pas la même chaîne. Aucun codec réel n'est concerné. L'écart est consigné sur #20883, qui le nommait déjà.
- **Limites** : rien n'a été vérifié sur appareil.

### Cycle suivant : par où reprendre

0. Si la PR de #21091 n'est pas fusionnée : lire les runs `android.yml` et `ios.yml` les plus récents sur `claude/determined-volta-tfojua`. S'ils sont verts, fusionner `dev` dans la branche, puis la PR, et fermer #21091.
1. **#21092** (petit, Android), puis #20883 (fenêtre de relevé du codec sur iOS, et écart grappe ou point de code).
2. #20975 (touche `Features/Call/Views`, à coordonner avec la routine iOS), #20843, #20335, #13775, #20958 (appareil), puis #20185 (recette staging), #11932, #12236, #16933, #20789. #21075 reste en dernier.

## Cycle 100 — 2026-11-30

- **Base** : `origin/dev` @ `66f5dd7ad`. La PR #21106 du cycle 99 (#21091) était fusionnée, et aucune PR de la routine n'était ouverte.
- **Branche** : `claude/determined-volta-ww8w37`. **PR** : #21143, fusionnée dans `dev` (`8d428b4d5`).
- **Choix** : #21092 et #20883 sont des suites de faible rendement. Le cycle a pris **#18728** (sécurité) : les routeurs HTTP vocal, audio et modèles TTS du traducteur n'avaient aucune authentification réelle. `get_user_id` fabriquait `"user_" + Authorization[-8:]`, et `/v1/tts` acceptait n'importe quel `voice_id`.
- **Mesure** : aucun client du dépôt n'appelle ces routeurs. La passerelle n'appelle que `/translate`, `/translate/batch` et `/detect-language`.
- **Livré** (traducteur seulement) :
  - `src/api/service_auth.py::require_service_token`, posée au niveau des trois `APIRouter` (`dependencies=[…]`). Une route ajoutée ne peut donc pas l'oublier.
  - Le jeton se présente dans `X-Service-Token`, comparé par `hmac.compare_digest` à `TRANSLATOR_SERVICE_TOKEN`, lu à chaque requête. Il ne passe jamais par `Authorization`, d'où `get_user_id` dériverait des identifiants.
  - Fail-closed : variable absente ou vide, en-tête absent, vide ou faux ⇒ `401 {"detail":"Unauthorized"}`, identique dans tous les cas, sans journaliser la valeur. Aucune variable n'est posée en staging ni en production : ces routes y répondent toutes 401, ce qui est voulu à zéro usage.
  - Inchangés : `/translate`, `/translate/batch`, `/detect-language`, `/health`, `/ready`, `/live`, `/metrics` et le ZMQ.
- **Tests** :
  - Commits : rouge `643a7ac66` (31 échecs, 4 succès), vert `7b6f81896` (35 succès), témoins de la QA `5c787a0c2` (62 succès).
  - Sept suites existantes adaptées : seul le client de test change (`service_client`), aucune assertion.
  - Suites voisines : 1 échec, 373 succès. L'échec (`test_12…::test_cache_behavior`, librosa absent) tombe à l'identique sur `origin/dev` nu.
  - L'orchestrateur a rejoué `test_http_service_token.py` et `test_voice_job_http_owner.py` : 47 sur 47 avant la QA.
  - CI : `ci.yml` en `workflow_dispatch`, run 46388520022. Les quatre jobs traducteur et tous les autres jobs ont réussi ; seul « Cadres de gloire · empiètement », qui ne lit pas le traducteur, tournait encore à la fusion.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**. 20 mutations, 18 tuées, 2 survivants équivalents (`not expected` retiré, `==` au lieu de `compare_digest`). Réserves ouvertes :
  - **#21138** : `/debug/cache` et `/debug/clear-cache` sont ouverts. `/docs` et `/openapi.json` publient la carte des routes. `nginx/dev.conf` proxifie `/translate/` vers la racine du traducteur.
  - **#21140** : l'identité `Authorization` des routes vocales n'est pas vérifiée. Tout détenteur du jeton parle au nom de n'importe qui. À retirer à zéro usage mesuré en production.
  - **#21141** : aucune longueur minimale du jeton serveur, aucune normalisation des espaces.
  - **#21142** : `/v1/audio/{filename}` masque `/v1/audio/stats`.
- **Limites** : la branche distante n'a pas pu être supprimée (le proxy refuse l'écriture). Le déploiement réel et le comportement derrière uvicorn n'ont pas été vérifiés.

### Cycle suivant : par où reprendre

1. **#21138** (petit, sécurité, traducteur), puis #21141 et #21142.
2. #21140 demande une mesure d'usage en production (journaux d'accès du port 8000) : la préparer pour le porteur, ne rien retirer avant.
3. Puis la liste du cycle 99 : #21092, #20883, #20975 (à coordonner avec la routine iOS), #20843, #20335, #13775, #20958, #20185, #11932, #12236, #16933, #20789. #21075 reste en dernier.

## Cycle 101 — 2026-12-04

- **Base** : `origin/dev` @ `76ba07bb3`. La PR #21143 du cycle 100 était fusionnée, et aucune PR de la routine n'était ouverte.
- **Branche** : `claude/determined-volta-w8ub58`.
- **Objectif** : trois suites de sécurité du cycle 100, sur le traducteur seulement :
  - **#21138** : `/debug/cache` et `/debug/clear-cache` exigent le jeton de service. Aucun appelant dans le dépôt.
  - **#21141** : un jeton serveur de moins de 32 caractères, ou entouré d'espaces, est refusé.
  - **#21142** : `/v1/audio/stats` n'est plus masquée par `/v1/audio/{filename}`.
- **Livré** :
  - Les routes debug passent par un `APIRouter(prefix="/debug")` gardé au niveau du routeur. Une route debug ajoutée ne peut donc pas oublier la garde.
  - `service_token_problem` rend la raison du refus : absent, entouré d'espaces, trop court. `_token_matches` refuse dès qu'une raison existe. `TranslationAPI` écrit au démarrage un WARNING avec la raison, jamais la valeur. Le 401 ne change pas.
  - `/audio/stats` est déclarée avant `/audio/{filename}`, sans autre changement.
  - Documentation : `services/translator/CLAUDE.md`, `.env.example` (`openssl rand -hex 32`) et `README.md`.
- **Tests** :
  - Commits : rouge `09edb9f27` (20 échecs, 193 succès), vert `de5213d0f` (213 succès), témoins de la QA `5126286e3`.
  - Suites voisines : 1 échec, 400 succès sur la branche, contre 1 échec et 375 succès sur `origin/dev` nu. L'échec est le même des deux côtés (`test_12…::test_cache_behavior`, librosa absent).
  - L'orchestrateur a rejoué `test_service_token_hardening.py` et `test_http_service_token.py` : 87 sur 87.
  - La suite complète n'a pas pu tourner ici : le noyau a tué le processus faute de mémoire. Preuve attendue : `ci.yml` en `workflow_dispatch` sur la branche.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - Contournements essayés sur l'app montée : HEAD, OPTIONS, pré-vol CORS, slash final, double slash, casse. Aucun n'atteint le gestionnaire, et `clear_all` n'est jamais appelé.
  - Les routes qui doivent rester ouvertes ne régressent pas.
  - 13 mutations. Deux survivaient : `compare_digest` remplacé par `==`, et `strip(" \n\t")`, qui laisse passer `\r`. La QA les a tuées avec `5126286e3`.
  - Réserves ouvertes : **#21459** (jeton non ASCII admis en silence, entropie, témoin à double raison), **#21460** (`/docs` et `/openapi.json` publient la carte des routes gardées), **#21461** (`..` dans `/v1/audio/{filename}`). La réserve sur le README est corrigée dans le lot.
- **Découvert** : **#21458**. La CI teste fastapi 0.128.0 (`uv.lock`), alors que l'image Docker embarque 0.162.5 (`requirements.txt`). Sous 0.162.5, 44 témoins de `test_23` tombent déjà sur `dev` nu.
- **Limites** : le comportement derrière un vrai uvicorn n'a pas été vérifié, ni en staging ni en production. Aucun compose ne pose `TRANSLATOR_SERVICE_TOKEN` : ces routes y répondent toutes 401, ce qui est voulu.

### Cycle suivant : par où reprendre

0. Si la PR du cycle 101 n'est pas fusionnée : lire le run `ci.yml` le plus récent sur `claude/determined-volta-w8ub58`. S'il est vert, fusionner `dev` dans la branche, puis la PR, et fermer #21138, #21141 et #21142.
1. **#21461** (petit, sécurité), puis #21458 (écart de versions entre l'image et la CI), #21460 et #21459.
2. #21140 demande une mesure d'usage en production : la préparer pour le porteur, ne rien retirer avant.
3. Puis la liste du cycle 99 : #21092, #20883, #20975 (à coordonner avec la routine iOS), #20843, #20335, #13775, #20958, #20185, #11932, #12236, #16933, #20789. #21075 reste en dernier.

## Cycle 102 — 2026-12-04

- **Base** : `origin/dev` @ `1c28e91a5`. La PR #21462 du cycle 101 (#21138, #21141, #21142) était ouverte, non fusionnée.
- **Reprise de #21462** :
  - `dev` a été fusionnée dans sa branche (`34954c5b7`). La fusion ne change aucun fichier du traducteur.
  - Le run `ci.yml` 47360087883 sur `629801e52` a les cinq jobs traducteur verts (« tests Python » : 3 147 passés). « Tests · web » est rouge, sur le témoin intermittent `top-band-hold.test.tsx` et sa cascade, sans rapport avec le lot : ouvert en **#21465**.
  - La fusion directe a été refusée faute de CI entièrement verte. `ci.yml` a été relancé sur `34954c5b7` (run 47389246718).
  - Constat : l'image installe `requirements.txt` (FastAPI 0.162.5), alors que la CI teste avec `uv.lock` (FastAPI 0.128.0). Sous 0.162.5, le témoin d'introspection `test_every_debug_route_declares_the_service_token_dependency` tombe ; les refus 401 tiennent. Ouvert en **#21466**.
- **Branche du cycle** : `claude/determined-volta-fgx6fp`, empilée sur celle de #21462 (les deux touchent `audio_api.py`).
- **Objectif** : **#21461**. `GET /v1/audio/{filename}` ne sert qu'un fichier ordinaire au nom de forme admise (`[A-Za-z0-9][A-Za-z0-9._-]{0,254}`), enfant direct de `OUTPUT_DIR/translated` ou de `OUTPUT_DIR`, liens symboliques résolus. Tout refus rend le 404 du fichier absent.
- **Livré** (traducteur seulement) :
  - `src/utils/audio_file_guard.py` (`find_served_audio_file`) et `src/utils/path_guard.py` (`resolves_as_direct_child`).
  - `voice_cache_guard.py` partage ce contrôle de confinement.
  - Au rouge, un lien symbolique posé dans la racine et pointant **hors** d'elle était réellement servi (200). Un nom de 256 caractères rendait 500 (`ENAMETOOLONG`), et `..` ou un dossier levaient `RuntimeError`.
  - Producteurs de noms relus : `synthesizer.py:357` et `multi_speaker_processor.py:926`. Les deux passent la forme admise. Aucun appel à `/v1/audio/` côté passerelle.
- **Tests** :
  - Commits : rouge `f227e8a5e` (7 échecs sur 19), vert `9d9ff9cf9`, refactor `c1955fe71`, témoins de la QA `244138e35` (35 témoins dans le fichier du lot).
  - Venv local aux versions de `requirements.txt`, avec `opentelemetry-api<1.46` : l'orchestrateur a rejoué les suites du lot et des gardes voisines, 210 passés et 1 échec, l'échec connu de #21466.
  - La preuve sous FastAPI 0.128.0 et Python de la CI est attendue de `ci.yml` sur la PR.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 20 mutations. Avec les témoins d'origine, 7 survivaient : les noms hors forme n'existaient pas sur le disque. Avec les témoins ajoutés, il en reste 2, sur la branche `except` de la garde, que Python 3.13 n'atteint pas.
  - Réserves ouvertes :
    - **#21468** : course entre la vérification et l'ouverture (prouvée : `200 b'SECRET-OUTSIDE-ROOT'`), et lien dur. Les deux demandent un accès en écriture à `OUTPUT_DIR`.
    - **#21469** : la boucle de liens est refusée selon la version de Python.
  - La réserve mineure sur `%2F` (404 du routeur, dont le corps diffère) n'a pas d'issue : elle ne révèle rien.
- **Autre constat** : **#21467**. L'audio multi-locuteurs s'écrit dans un chemin relatif au répertoire courant, et non sous `OUTPUT_DIR`.
- **Limites** : la CI n'a pas encore rejoué le lot, et rien n'a été vérifié en déploiement.

### Cycle suivant : par où reprendre

0. **#21462** : lire le run 47389246718. S'il est vert (ou si seul « Tests · web » est rouge sur #21465, mais cela demande l'accord explicite du porteur), fusionner `dev` dans la branche, puis fusionner la PR et fermer #21138, #21141 et #21142.
1. **PR de #21461** (empilée) : une fois #21462 fusionnée, fusionner `dev` dans la branche, lire son run `ci.yml`, puis fusionner la PR et fermer #21461.
2. **#21468** (petit, sécurité), #21469, #21466 (versions de la CI, ce qui débloque des preuves honnêtes), #21467.
3. Puis #21459 et #21460 (réserves du cycle 101), #21140 (mesure d'usage pour le porteur), et la liste du cycle 100.

## Cycle 103 — 2026-12-04

- **Base** : `origin/dev` @ `b408c8d91`. Les PR #21462 et #21470 du cycle 102 étaient déjà fusionnées, et #21138, #21141, #21142 et #21461 fermées.
- **Branche et PR** : `claude/determined-volta-bbvkxc`, PR **#21537** vers `dev`.
- **Objectif** : **#21468**. `GET /v1/audio/{filename}` sert le fichier qu'il a vérifié, jamais un lien posé entre-temps.
- **Livré** (traducteur seulement) :
  - `audio_file_guard.find_served_audio_file` rend un `ServedAudioFile(fd, size)`. Le nom est ouvert une seule fois, relativement à un descripteur `O_DIRECTORY` de la racine, avec `O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC`.
  - L'admission passe par `fstat` : fichier ordinaire (`S_ISREG`), `st_nlink == 1`. Une plateforme sans `O_NOFOLLOW`, `O_DIRECTORY` ou `dir_fd` ne sert rien.
  - `served_audio_response.ServedAudioResponse` lit ce descripteur et le ferme dans le `finally` de `__call__`, y compris quand le client coupe.
  - Perdus par rapport à `FileResponse` : `Range`, `ETag`, `Last-Modified`. Aucun appelant de `/v1/audio/` dans le dépôt.
- **Tests** :
  - Commits : rouge `61e8b7453` (4 échecs sur 9), vert `85bc4a313`, témoins de la QA `d34576e28`.
  - Localement, sous FastAPI 0.128.0 et 0.162.5 : `135 passed, 1 xfailed`. L'orchestrateur a rejoué les suites du lot sous 0.128.0 : `105 passed`.
  - CI : `ci.yml` en `workflow_dispatch` sur la branche.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 10 mutations, toutes tuées. M9 (`st_nlink <= 2`) n'est tuée que par le témoin de lien dur unique ajouté par la QA.
  - M10 (sans `O_NONBLOCK`) fait bloquer le run au lieu d'échouer.
  - Réserves ouvertes :
    - **#21534** : racine `translated` remplacée par un lien, défaut qui existait déjà sur `dev`, consigné en `xfail` strict ;
    - **#21535** : corps plus long que `Content-Length` si le fichier grandit, et filet de fermeture du descripteur ;
    - **#21536** : `pytest-timeout`.
- **CI : BLOQUÉE par `dev`**.
  - Le run 47422775880 était rouge sur « voie de parité » (`email-link-secret`, `/kernel/destroy`), déjà corrigé sur `dev`, qui a été fusionnée dans la branche.
  - Le run 47424397468, sur `d6f6f5595`, est rouge sur « Qualité TS » : `interface_catalogs` 232.91 Ko pour un plafond de 232 Ko. C'est le même rouge que sur `dev` (run 47424208173), suivi en #21532 et corrigé par la PR #21538, d'une autre session.
  - **Les jobs du traducteur dépendent de `quality`, donc ils ont été sautés : aucune preuve CI du lot n'existe encore.**
- **Limites** : rien n'a été vérifié sous uvicorn réel ni en déploiement.

### Cycle suivant : par où reprendre

0. **#21537** : si elle n'est pas fusionnée, attendre que #21538 (#21532) soit sur `dev`. Fusionner ensuite `dev` dans la branche, relancer `ci.yml` en `workflow_dispatch` et vérifier que les cinq jobs « Traducteur · » sont **verts, et non sautés**. Fusionner alors la PR et fermer #21468.
1. **#21534** (petit, sécurité, le xfail strict passe au vert), #21535, #21536, puis #21469, #21466 et #21467.
2. Puis #21459, #21460 et #21140 (mesure d'usage pour le porteur), et la liste du cycle 100.

## Cycle 104 — 2026-12-04

- **Base** : `origin/dev` @ `766ca0db7`. La PR #21462 a été fusionnée entre-temps. La PR #21537 (#21468) restait ouverte, faute de preuve CI : le rouge « Qualité TS » de `dev` (#21532) faisait sauter les jobs du traducteur.
- **Reprise de #21537** :
  - Le plafond `interface_catalogs` est passé à 233 Ko sur `dev` (`adebb84ce`). `dev` a été fusionnée dans la branche (`1d14a6a31`) et `ci.yml` relancé en `workflow_dispatch` (run 47447880353).
  - À la clôture du cycle, ce run était encore **en file d'attente** : aucune preuve CI du lot n'existe encore.
- **Branche du cycle** : `claude/determined-volta-eqrsqy`, empilée sur celle de #21537 (même `audio_file_guard.py`).
- **Objectif** : **#21534**. La racine `translated` de `GET /v1/audio/{filename}` n'est plus suivie quand c'est un lien.
- **Livré** (traducteur seulement) :
  - `find_served_audio_file(base, subdirs, raw)` ouvre `OUTPUT_DIR` une fois, par chemin.
  - Il ouvre ensuite `translated` relativement à ce descripteur (`O_DIRECTORY|O_NOFOLLOW`), puis le fichier comme avant.
  - Un sous-dossier absent, lien ou de nom non simple est sauté, et le repli sur `OUTPUT_DIR` se fait dans le même ordre qu'avant. Chaque refus rend le même 404.
- **Tests** :
  - Commits : rouge `e685ae70d` (3 échecs sur 51), vert `e0bc4cc82`, témoin du nom de sous-dossier `38a620de1`, témoins de la QA `0186c6f43`.
  - Rejoué par l'orchestrateur : `59 passed` sur les quatre fichiers du lot (FastAPI 0.128.0, venv réduit).
  - Témoins voisins : 10 échecs dans `test_audio_url_guard*` et 15 dans les suites du jeton de service. La liste est identique avec et sans le lot ; c'est vraisemblablement le venv réduit, à confirmer par la CI.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 16 mutations. Trois survivaient : sans `O_DIRECTORY` sur le sous-dossier (un tube nommé bloquait la requête), `fstat` en échec sans fermeture, et la garde `supports_dir_fd`. Les témoins ajoutés par la QA les tuent toutes les trois.
  - Réserve ouverte : **#21628** (le repli sur la racine `OUTPUT_DIR` sert tout fichier ordinaire au nom admis).
- **Limites** : aucune preuve CI encore ; rien n'a été vérifié sous uvicorn réel, sur macOS, ni en déploiement.

- **Fusion** : le porteur a fusionné la PR #21629 dans `dev` (`51e18b225`), et avec elle les commits de #21537. #21468 et #21534 sont fermées. La fumée rejouée sur `dev` @ `6d221c4aa` donne `59 passed`. Le run 47447880353 de la branche empilée, devenu inutile, a été annulé.

### Cycle suivant : par où reprendre

0. Lire le run `ci.yml` 47450132784 sur `dev` (`6d221c4aa`). Les cinq jobs « Traducteur · » doivent être **verts et non sautés** : c'est la seule preuve CI de #21468 et de #21534. Un rouge du traducteur se corrige en priorité.
1. #21535, #21536, #21469, #21466 (versions de la CI : elle écarte les 25 échecs du venv réduit), #21467, puis #21628.
2. Puis #21459, #21460 et #21140 (mesure d'usage pour le porteur), et la liste du cycle 100.

## Cycle 105 — 2026-12-05

- **Base** : `origin/dev` @ `35e3f77e6`. #21468 et #21534 étaient fusionnées par la PR #21629.
- **`dev` est rouge** sur deux points, sans rapport avec la routine. Les cinq jobs « Traducteur · » sont donc **sautés** sur `dev`, et la preuve CI de #21468 et de #21534 manque toujours.
  - « Qualité TS » : `first_paint` mesure 103.13 Ko pour un plafond de 103. La branche vivante `claude/exciting-planck-5sjb79` d'une autre session y travaille, et la routine lui cède.
  - « Gardes du dépôt » : le cliquet `BASELINE_DEAD_ENTRIES` est passé de 269 à 268, et la référence n'a pas été abaissée.
  - Le run 47450132784 a été annulé. Le run 47461163410 est rouge sur ces deux points.
- **Branche** : `claude/determined-volta-qbfn1q`.
- **Objectif** : **#21535**. `GET /v1/audio/{filename}` n'envoie jamais plus que le `Content-Length` annoncé, et le descripteur est fermé une seule fois.
- **Livré** (traducteur seulement, `served_audio_response.py`) :
  - `_chunks(fd, size)` lit par `os.pread` sur `range(0, size, CHUNK_SIZE)` et s'arrête à la première lecture courte.
  - La fermeture passe par `weakref.finalize(self, os.close, fd)`. Le `finally` de `__call__` appelle ce finalize, qui ne s'exécute qu'une fois : une réponse jamais appelée est fermée au ramassage, et un numéro réattribué n'est jamais refermé.
- **Tests** :
  - Commits : rouge `3821fa7a9` (4 échecs sur 7), vert `fae6d8cda`, témoins de la QA `3bd01f9ba`.
  - Rejoué par l'orchestrateur sous FastAPI 0.128.0 : `23 passed` sur les fichiers de la réponse servie.
  - QA : 66 passés sur les cinq fichiers voisins, sous FastAPI 0.128.0 (starlette 0.50) comme sous 0.162.5 (starlette 1.7). Le fichier de la QA rend `9 passed, 1 xfailed`.
  - Ces mesures viennent de venvs réduits en Python 3.10.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 15 mutations, 12 tuées. Les 3 survivantes sont équivalentes ou quasi équivalentes.
  - Réserves ouvertes :
    - **#21676** : une annulation asyncio native ferme le descripteur pendant qu'un `pread` est en vol. Le défaut existait déjà sur `dev`. Il est consigné en `xfail` strict.
    - **#21677** : corps discontinu si le fichier rétrécit puis regrandit (la mutation M3 survit), et corps tronqué si le fichier rétrécit.
- **Écart de méthode** : l'orchestrateur a ouvert la PR lui-même, sans spécialiste Intégration. La CI de `dev` étant rouge, la PR ne peut pas fusionner ce cycle.
- **Limites** : rien n'a été vérifié sous uvicorn réel, en Python 3.11 (version de l'image), ni par la CI.

### Cycle suivant : par où reprendre

0. **PR de #21535** : quand `dev` est verte (`first_paint` et `BASELINE_DEAD_ENTRIES`), fusionner `dev` dans la branche et relancer `ci.yml` en `workflow_dispatch`. Les cinq jobs « Traducteur · » doivent être **verts et non sautés**, ce qui prouve aussi #21468 et #21534. Fusionner alors la PR et fermer #21535.
1. Si `dev` reste rouge sur le cliquet `BASELINE_DEAD_ENTRIES` sans qu'aucune branche n'y travaille, l'abaisser à 268 dans un lot dédié : c'est une ligne.
2. Ensuite #21676, #21677, #21536, #21469, #21466, #21467, #21628, puis #21459, #21460, #21140 et la liste du cycle 100.

## Cycle 106 — 2026-12-05

- **Base** : `origin/dev` @ `6c4491422`. La PR #21678 (#21535) était déjà fusionnée par le porteur. Sa preuve CI existe : run 47473152855, les cinq jobs « Traducteur · » sont verts et non sautés. Ils prouvent aussi #21468 et #21534.
- **`dev`** : rouge sur « Tests · web » seulement (#21667, étranger à la routine). Sur le dernier run complet (47469678628), les jobs du traducteur sont verts.
- **Branche et PR** : `claude/determined-volta-rqdzyo`, PR **#21716** vers `dev`. Le porteur l'a fusionnée le 2026-12-05 à 07:02 UTC (`eb5f15deb`).
- **Objectif** : **#21676**. Une requête audio annulée ne ferme plus le descripteur pendant qu'un `os.pread` est en vol.
- **Livré** (traducteur seulement, `served_audio_response.py`) :
  - `_Descriptor` est protégé par un `threading.Lock`, avec trois états : `reading`, `closing` et `closed`. Aucune lecture ne commence après la demande de fermeture. Le numéro est fermé une seule fois, par le dernier qui le relâche, et c'est le fil de lecture si une lecture était en vol.
  - Le `finally` de `__call__` attend, sous `CancelScope(shield=True)`, que la lecture en vol rende, au plus `READ_DRAIN_TIMEOUT` (5 s). Ensuite, il appelle le `weakref.finalize`.
  - Le contrat HTTP ne change pas.
- **Tests** :
  - Commits : correctif et retrait du `xfail` dans `0d1467e89`, témoin « lecture plus longue que l'attente » dans `cfc07b4e8`, témoins de la QA dans `15fb565a5`.
  - Rouge avant : 2 échecs sur 4. Vert après : `72 passed` sur les fichiers `test_served_audio*` et `test_audio_file*`, rejoué par l'orchestrateur sur la branche puis sur `dev` @ `eb5f15deb`. 10 répétitions stables.
  - Venv réduit en Python 3.13, FastAPI 0.128.0.
- **QA** (`auditeur-adversarial`, indépendante) : **favorable avec réserves**.
  - 10 mutations : 9 tuées, 1 équivalente (la garde `_closed`). M2 (`shield=False`) et M3 (garde `_closing` retirée) survivaient aux témoins livrés. Les deux témoins ajoutés par la QA les tuent.
  - Latence nominale : +20 à 40 µs par réponse.
  - Réserves ouvertes : **#21714** (la docstring promet une attente que la double annulation native contourne ; la sûreté tient au protocole) et **#21715** (une erreur d'E/S sort en `ClientDisconnect`, ce qui existait déjà sur `dev`).
- **CI : preuve MANQUANTE.**
  - Le run `workflow_dispatch` 47485573686 (sur `15fb565a5`) a mis « Qualité TS », « Gardes du dépôt » et la voie de parité au vert.
  - Les jobs « Traducteur · » étaient encore **en file d'attente** quand le porteur a fusionné (runners saturés).
  - L'auto-merge est refusé par le dépôt (`Auto merge is not allowed for this repository`, 422).
- **Limites** : rien n'a été vérifié sous uvicorn réel, en Python 3.11, sous trio, ni en déploiement.

### Cycle suivant : par où reprendre

0. Lire le run 47485573686, ou le premier run `ci.yml` complet de `dev` après `eb5f15deb`. Les jobs « Traducteur · » doivent être **verts et non sautés**. Un rouge du traducteur se corrige en priorité.
1. #21714 (une docstring et un témoin), #21677, #21536, #21715, #21469, #21466, #21467, #21628.
2. Puis #21459, #21460, #21140, et la liste du cycle 100.
3. **À dire au porteur** : la file de travail du traducteur (garde de la route audio) est presque soldée. Le cœur de la routine, les appels traduits (sous-titres, audio traduit en direct), attend des lots plus gros. Le cycle 107 devrait en rouvrir un depuis le milestone « Appels de groupe et appels traduits ».

## Cycle 107 — 2026-12-05

- **Base** : `origin/dev` @ `30eb35bb3`, puis `6c315b3a1` fusionnée dans la branche avant la PR.
- **Preuve CI de #21676** : le run 47485573686 a rendu les cinq jobs « Traducteur · » **verts et non sautés**. #21676 est prouvée.
- **`dev`** : rouge sur « Web · gardes navigateur (Playwright) · tranche 4 » seulement (run 47484406051), étranger à la routine.
- **Branche** : `claude/determined-volta-p33mtr`.
- **Objectif** : **#16933**. Le débordement de la voie rapide des sous-titres d'appel se lit sur `GET /metrics` du traducteur.
- **Relevé** : `translator_pool_rejections_total{pool}` et `translator_queue_depth{pool}` étaient déjà exportés (#3649). Le dépôt ne contient aucun collecteur Prometheus ni règle d'alerte : l'alerte est renvoyée à **#21768** (`sre-infra`).
- **Livré** (traducteur seulement) :
  - `translator_caption_fast_lane_overflow_total`, compteur sans étiquette, pré-créé à 0 dans le registre de `/metrics` (`utils/translator_metrics.py`, `count_caption_overflow()`).
  - `_enqueue_live_caption` l'incrémente au même site que `stats['caption_fast_lane_overflow']`, avant d'enfiler. Aucune clé de `get_stats()` ni aucune série ne change.
- **Tests** :
  - Commits : rouge `f45189694` (5 échecs sur 13), vert `a999fda8e`, témoin de la QA `cdd6b73d9`.
  - Rejoué par l'orchestrateur après fusion de `dev` : `59 passed` sur `test_translator_metrics.py`, `test_call_caption_fast_lane*.py` et `test_fast_lane_quota*.py` (venv réduit, Python 3.13, FastAPI 0.128.0).
- **QA** (`qa-regression`, indépendante) : **favorable avec réserves**.
  - 8 mutations. M2 (compter après l'enfilage) survivait quand la file régulière lève : `/health` et `/metrics` divergeaient. Le témoin `cdd6b73d9` la tue.
  - Suite élargie (64 fichiers) : la liste des rouges est identique sur la branche et sur `origin/dev`. Ce sont des rouges du venv réduit. Les deux rouges de `test_shutdown_report_bounded_after_cancel.py` sont dans cette liste, et le job « Traducteur · tests Python » de `dev` est vert.
- **Limites** : la série n'est lue par aucun collecteur tant que #21768 n'est pas livrée.

### Cycle suivant : par où reprendre

0. Si la PR de #16933 n'est pas fusionnée, lire son run `ci.yml` en `workflow_dispatch`. Les jobs « Traducteur · » doivent être verts et non sautés. Fusionner alors la PR.
1. Le cœur de la routine : **#16615** (voix traduite pendant l'appel). Son critère de fin est une spec validée par le porteur. Un cycle peut en livrer le brouillon : l'état actuel du pipeline sous-titres, les options TTS en flux sous licence gratuite (#9227), les mesures de latence à poser, et la découpe en issues.
2. Ensuite #21714, #21677, #21536, #21715, #21469, #21466, #21467 et #21628, puis #16681 (mesure d'usage de l'ancien préfixe `call-`).

## Cycle 108 — 2026-12-05

- **Base** : `origin/dev` @ `1649c6b0a`. La PR #21774 (#16933) était fusionnée par le porteur ; #16933 est fermée.
- **Branche** : `claude/determined-volta-pq9903`.
- **Objectif** : **#16615** (voix traduite pendant l'appel). Ce cycle livre le **brouillon de spec**, sans code : `docs/superpowers/specs/2026-12-05-voix-traduite-pendant-l-appel-design.md`. Le critère de fin de l'issue reste la validation du porteur, puis l'ouverture des issues de livraison.
- **Recommandation du brouillon** :
  - Option B d'abord : synthèse vocale du système, sur l'appareil de l'auditeur, à partir du sous-titre traduit déjà reçu. Aucun coût serveur, aucune contrainte de licence (#9227), seule option compatible E2EE.
  - Option C (voix clonée Chatterbox en flux, côté serveur) plus tard, si l'usage de B le justifie. Option A (synthèse générique côté serveur) écartée.
  - Le risque principal est l'écho (le locuteur réentend sa phrase, la reconnaissance de l'auditeur transcrit la synthèse), à mesurer avant tout.
  - Le réglage devient une 4e valeur `translated-voice` de `CaptionsMode`, sur les trois plateformes.
- **Constats du code** :
  - Aucune requête ZMQ « texte → voix » dans le traducteur.
  - Un verrou global sérialise les synthèses Chatterbox (`chatterbox_backend.py:89`).
  - Aucune synthèse vocale sur appareil dans le dépôt.
  - En E2EE, il n'y a aucun sous-titre aujourd'hui, car le locuteur ferme sa capture (`CallCaptionsGate.swift:28`). D'où un incrément préalable : « sous-titres E2EE par data channel seulement ».
- **Relecture** (`architecte-systeme`, indépendante) : **favorable avec réserves**, 9 réserves. Les 9 sont intégrées dans le second commit. La plus grave était une collision de vocabulaire avec le `CaptionsMode` existant (`original` y signifie « sous-titres en langue d'origine »).
- **Vérifié par l'orchestrateur** : la porte E2EE de `call-captions-admission.ts:68-76`, `CALL_MAX_PARTICIPANTS = 5`, le verrou Chatterbox, et l'absence de synthèse sur appareil.
- **Limites** : toutes les latences du brouillon sont des hypothèses. La présence d'un GPU en production n'est pas confirmée. La licence de Chatterbox est écrite Apache 2.0 dans le code et MIT dans #9227, à aligner.

### Cycle suivant : par où reprendre

0. Si la PR du brouillon n'est pas fusionnée, la faire fusionner (lot documentaire, CI verte).
1. #16615 attend la validation du porteur (6 questions au § 6 du brouillon). **Ne pas ouvrir les issues de livraison avant.**
2. Sans réponse : #21714, #21677, #21536, #21715, #21469, #21466, #21467, #21628, puis #16681.

## Cycle 109 — 2026-12-05

- **Base** : `origin/dev` @ `1e4827395`. #16615 attend toujours la validation du porteur (aucun retour sur la PR #21830, fusionnée).
- **Objectif** : **#20419**. Le panneau des sous-titres web fait tomber ses points d'attente SEUL à l'échéance, et un test le prouve sans rerendu manuel.
- **Branche** : `claude/determined-volta-c109`.
- **Livré** (web seulement) :
  - `CallCaptionsPanel` reçoit `timer?: CaptionsTimer` (`{ now(), schedule(ms, fn) => cancel }`) à la place de `clock?: () => number`. `useWaitingClock` lit l'échéance ET programme son réveil sur le même objet : un délai compté sur une horloge part sur le minuteur qui avance avec elle.
  - Défaut `monotonicTimer` = `monotonicClock` + vrai `setTimeout`/`clearTimeout` : la production ne change pas. Le seul hôte (`call-screen.tsx` via `CallCaptionsSlot`) ne passait pas `clock`.
  - Le harnais `call-engine-harness.ts` rend `timer`, qui passe par `deps.schedule`/`deps.cancel` et avance avec `h.advance`.
- **Tests** :
  - Rouge `d505fa545` (1 échec sur 42 : `data-leaving` reste `false`), vert `71952b061`, témoins de la QA `90f594a1b`.
  - Rejoué par l'orchestrateur sur l'arbre fusionné (`dev` @ `66e36a275`) : `44 pass, 0 fail` sur `call-captions-panel.test.tsx`.
  - QA : `bun test src/components/call- src/lib/calls` 3533 pass / 0 fail (234 fichiers) ; `tsc --noEmit` vert. Bun local 1.4.4.
  - Poids : `call_captions_panel` 2,07 → 2,10 Ko (plafond 3), `call_engine` 14,85 Ko (plafond 16). `profile` et `user_profile` dépassent déjà sur `dev` (#21868), sans lien.
- **QA** (`qa-regression`, indépendante) : **favorable avec réserves**. 7 mutations. M2 (effet sans dépendances), M6 (annulation retirée) et M7 (sans `next`) survivaient au témoin livré. Les deux témoins de `90f594a1b` (deux échéances échelonnées, réveils armés comptés, 0 après démontage) les tuent.
- **`dev`** : rouge sur Qualité TS, voie de parité et Playwright tranches 2 et 4 (run 47525810282), étranger à la routine. La PR attend donc une CI verte.
- **Limites** : non rejoué sous bun 1.3.14 ; aucun test navigateur réel.

### Cycle suivant : par où reprendre

0. Si la PR de #20419 n'est pas fusionnée : fusionner `dev` dans la branche, lire sa CI (« Tests · web » et la voie de parité), fusionner au vert, fermer #20419.
1. #16615 attend toujours le porteur. Sans réponse : #20335 (le jumeau iOS de ce lot, à coordonner avec la routine iOS), #21714, #21677, #21536, #21715, #21469, #21466, #21467, #21628, puis #16681.

## Cycle 110 — 2026-12-05

- **Base** : `origin/dev` @ `ca36a5491`, puis `7d2044709` fusionnée dans la branche avant la PR. La PR #21937 du cycle 109 (#20419) a été fusionnée le 2026-12-05 à 17:44 UTC (`d7bb8f55e`) par la boucle de fusion, qui y avait ajouté un correctif étranger au lot (#22002, rangée d'actions du fil à 320 px).
- **Branche** : `claude/determined-volta-c110`.
- **Objectif** : **#21715** et **#21714**, même fichier `services/translator/src/utils/served_audio_response.py`.
- **Livré** (traducteur seulement) :
  - #21715 : `_chunks` journalise en `ERROR` une `OSError` de `pread`, avec le nom servi (déjà admis par la garde, jamais le chemin), l'errno symbolique et l'offset, puis la relance. Sous une spec ASGI ≥ 2.4, Starlette change toute `OSError` de l'envoi en `ClientDisconnect` (`starlette/responses.py:273-276`, Starlette 1.10.0 installée par `requirements.txt`, et non 0.50 comme le dit l'issue). Une vraie coupure client n'est pas journalisée comme erreur d'E/S.
  - #21714 : la docstring attribue la sûreté au protocole `_Descriptor` ; l'attente abritée n'est qu'une commodité, qu'un second `Task.cancel()` natif traverse.
  - Contrat HTTP, fermeture unique du descripteur et sûreté de #21676 inchangés.
- **Tests** :
  - Rouge `cc13b52f2` (2 échecs sur 76), vert `64405ba1a` ; témoins #21714 `576dca8e3` (double annulation : verte sur l'ancien code, test de caractérisation ; docstring : rouge puis verte), docstring `dc69c0368` ; témoin de la QA `a178bb352`.
  - Rejoué par l'orchestrateur sur l'arbre fusionné avec `dev` @ `7d2044709` : `79 passed` sur `test_served_audio*` + `test_audio_file*` (venv réduit, Python 3.13, FastAPI 0.162.5, Starlette 1.10.0).
- **QA** (`qa-regression`, indépendante) : **favorable avec réserves** (procédure : fusion de `dev`, poussée du témoin — toutes deux faites).
  - 11 mutations, toutes tuées. M10 (`except BaseException` journalisant l'annulation) survivait aux témoins du lot ; `a178bb352` la tue.
  - Suite large, un processus par fichier : 0 rouge introduit (2984 passed sur l'arbre fusionné contre 2977 sur `dev`, +7 = les témoins du lot). Les 19 fichiers non verts sont les mêmes des deux côtés (venv réduit, réseau, ZMQ).
- **Limites** : rien vérifié sous uvicorn réel ni en déploiement ; uvicorn peut journaliser autre chose en plus du nôtre.

### Cycle suivant : par où reprendre

0. Si la PR du cycle 110 n'est pas fusionnée, lire son run `ci.yml` : les jobs « Traducteur · » doivent être verts et non sautés.
1. #16615 attend toujours la validation du porteur (brouillon de spec, PR #21830 fusionnée). Ne pas ouvrir les issues de livraison avant.
2. Sinon : #21677, #21536, #21469, #21466, #21467, #21628, puis #16681.

## Cycle 111 — 2026-12-05

- **Base** : `origin/dev` @ `68487b8e4`. `dev` @ `2d73b695e` est fusionnée dans la branche (`382bb0aa1`) avant la PR. La PR #22040 du cycle 110 (#21715, #21714) a été fusionnée le 2026-12-05 à 19:49 UTC.
- **Branche** : `claude/determined-volta-c111`.
- **Objectif** : **#21469**. La garde de chemin du traducteur refuse une boucle de liens quelle que soit la version de Python.
- **Livré** (traducteur seulement, `services/translator/src/utils/path_guard.py`) :
  - La racine et le candidat sont résolus avec `strict=True`.
  - Un candidat qui existe doit se résoudre entièrement. Un lien pendant ou une boucle lève, donc refus.
  - Un candidat absent (`os.lstat` lève `FileNotFoundError`), c'est-à-dire le dossier de cache à créer, se juge sur son parent résolu strictement.
  - Toute autre `OSError`, `RuntimeError` ou `ValueError` (octet nul) refuse.
- **Tests** :
  - Rouge `b008e1440` : 3 échecs sous 3.13, 0 sous 3.11, ce qui prouve la dépendance à la version.
  - Vert `7f3b9bf2e`.
  - Témoins de l'audit `c6941f601`.
  - Octet nul : rouge `b7bec55d1` (1 échec sous 3.10, 3.11 et 3.13), vert `c7e6d64d8`.
  - Rejoué par l'orchestrateur sur l'arbre fusionné : `145 passed` sous 3.10 et 3.13, sur `test_path_guard_link_loops`, `test_voice_cache_guard*` et `test_audio_file_path_guard`. Le spécialiste a aussi mesuré `145 passed` sous 3.11.
- **Audit** (`auditeur-adversarial`, indépendant) : **favorable avec réserves**.
  - Rien d'exploitable depuis un canal non fiable : la forme `[A-Za-z0-9_-]{1,64}` exclut `/`, `.` et l'octet nul.
  - Les TOCTOU et le lien `user_a` → `user_b` restent possibles, mais exigent un accès en écriture au cache. Ils précèdent le lot.
  - Avant l'ajout de ses témoins, 4 mutants sur 7 survivaient, dont le retour au code de `dev` sous 3.10 et 3.11. Ses témoins les tuent tous.
  - Réserve « octet nul accepté » : corrigée dans ce cycle.
- **Limites** :
  - Une racine de cache absente est maintenant refusée (fail-closed), alors que `dev` l'acceptait. Les deux services la créent à l'initialisation.
  - La CI tourne en 3.10 et l'image en 3.11 : écart antérieur au lot, ouvert en **#22078**.

### Cycle suivant : par où reprendre

0. Si la PR du cycle 111 n'est pas fusionnée, lire son run `ci.yml`. Le job « Traducteur · tests Python » doit être vert et non sauté.
1. #16615 attend toujours la validation du porteur. Ne pas ouvrir les issues de livraison avant.
2. Sinon : #21677, #21536, #22078 (avec #21466, même nature), #21467, #21628, puis #16681.

## Cycle 112 — 2026-12-05

- **Base** : `origin/dev` @ `990c1a56c`, puis `7be484100` fusionnée dans la branche avant la PR. La PR #22079 du cycle 111 (#21469) a été fusionnée le 2026-12-05 à 21:35 UTC.
- **Branche** : `claude/determined-volta-c112`.
- **Objectif** : **#21677** et **#21536**. Le lot ne touche que les témoins et la documentation du traducteur. Le seul changement de `src/` est une docstring.
- **Livré pour #21677** :
  - R3 : `tests/test_served_audio_response_short_read.py`. Le fichier est tronqué puis regrandi entre deux blocs ; le corps servi doit rester un préfixe contigu du contenu admis.
  - R2 : deux témoins de caractérisation (fichier rétréci, fichier vidé). Le corps est un préfixe, rien ne le bourre, et la génération se termine.
  - Décision : `services/translator/decisions/2026-12-05-un-fichier-servi-qui-retrecit-rend-un-corps-tronque-21677.md`. Un corps complet n'est garanti que par des producteurs qui écrivent dans un temporaire puis font `os.replace`.
  - Les producteurs TTS écrivent aujourd'hui en place (`synthesizer.py:470, 546, 616`). Le correctif est ouvert en **#22128**.
- **Livré pour #21536** :
  - `tests/fifo_bound.py` : l'appel tourne dans un fil daemon, attendu par `join(2 s)`. Si le fil est encore en vie, la borne ouvre un écrivain non bloquant pour libérer le tube.
  - Les deux témoins FIFO du traducteur utilisent cette borne.
  - Aucune nouvelle dépendance : `pytest-timeout` n'est pas ajouté.
- **Tests** :
  - Commits du spécialiste : `4751c92e4`, `90ac49e39`, `912c2d611`. Témoins de la borne ajoutés par la QA : `a4029dd08`, `0c37161ff`.
  - Il n'y a pas de commit rouge, parce que le code était déjà correct. La preuve vient des mutations appliquées à la main.
  - Mutation R3 : le témoin `short_read` rend 1 rouge.
  - Mutation M10 (`O_NONBLOCK` retiré) : le témoin d'avant le lot bloquait jusqu'à être tué à 60 s (exit 124). Il rend maintenant un rouge en 2 à 6 s.
  - Rejoué par l'orchestrateur sur l'arbre fusionné : `85 passed` sur `test_served_audio_response_*`, `test_audio_file_*` et `test_fifo_bound.py` (venv réduit, Python 3.13, FastAPI 0.162.5, Starlette 1.10.0).
- **QA** (`qa-regression`, indépendante) : **favorable avec réserves**.
  - 16 mutations. Deux survivantes sont des mutants équivalents (C2 : bloc vide envoyé ; C6 : `break` au lieu de `return`).
  - F4 et F6 (la borne avale l'erreur, la libération ne fait rien) survivaient. `test_fifo_bound.py` les tue.
  - 10 passes sur 10 sous charge CPU, sans aucune instabilité.
  - Réserve a : « le serveur coupe » n'est pas mesuré contre uvicorn. La docstring et la décision le donnent désormais comme une hypothèse.
  - Réserve b : les témoins R2 et R3 sont sautés hors Linux (`/proc`).
  - Réserve c : la décision cite maintenant #22128.
- **Rouge de `dev` traité dans le même lot (#22144)** : le run 47589056158 de `dev` (sha `78d9d4ce`) a rendu « Traducteur · tests Python » rouge sur `test_no_descriptor_leaks_when_translated_is_absent_or_a_link` (`53 == 54`). Le témoin comptait tous les descripteurs du processus.
  - `c50534233` : `_open_fds_under(tmp_path)` ne liste plus que les cibles sous la racine du test, et deux témoins gardent ce helper.
  - Mutations qui retirent un `os.close` (`served_audio_response.py:89`, `audio_file_guard.py:85`, `audio_file_guard.py:100`) : 18, 5 et 1 rouges.
  - L'ancien compte global, remis dans le nouveau témoin, reproduit la signature de la CI (`12 == 13`).
  - 87 passed, 5 passes de suite, rejoué par l'orchestrateur sur l'arbre fusionné.
- **Limites** :
  - La combinaison F2 + M10 fige encore la suite. Seul le `timeout-minutes` du job CI la borne.
  - Rien n'a été vérifié sous un serveur HTTP réel.

### Cycle suivant : par où reprendre

0. Si la PR du cycle 112 n'est pas fusionnée, lire son run `ci.yml`. Le job « Traducteur · tests Python » doit être vert et non sauté.
1. #16615 attend toujours la validation du porteur. Ne pas ouvrir les issues de livraison avant.
2. Sinon : #22128 (écriture atomique des producteurs TTS, suite directe de ce cycle), #22078 avec #21466, #21467, #21628, puis #16681.

## Cycle 113 — 2026-12-06

- **Base** : `origin/dev` @ `b556a82b7`.
- **PR du cycle 112** : la PR #22129 (#21677, #21536, #22144) avait des rouges web sur son run `workflow_dispatch` 47594906749 (`StoryComposeScreen`, Playwright tranches 2 et 4). Ils sont étrangers au lot, et `dev` était rouge sur les mêmes jobs (run 47589056158). `dev` a été fusionnée dans sa branche (`77e60e302`) et `ci.yml` relancé (run 47598978736).
- **Branche** : `claude/determined-volta-c113`.
- **Objectif** : **#21467**, l'audio multi-locuteurs s'écrit sous la racine que sert `GET /v1/audio`.
- **Livré** (traducteur seulement) :
  - `src/utils/served_audio_root.py` est la seule source de la racine servie : `served_audio_root()` lit `OUTPUT_DIR` à chaque appel et garde le même défaut `<translator>/outputs/audio` ; `SERVED_AUDIO_SUBDIRS = ("translated",)`.
  - La route (`audio_api.py`) et le producteur multi-locuteurs (`multi_speaker_processor.py`) consomment ce module. Le producteur écrit sous `<racine>/translated/` et crée le dossier, au lieu de `<CWD>/generated/audios/translated`.
  - Le nom `{message_id}_{attachment_id}_{lang}_multi.mp3` et `audio_url=/audio/<nom>` ne changent pas.
  - Le seul relais de l'`audio_url` est la passerelle (`AudioTranslateService.ts:855`), qui recopie la chaîne. `postAudioResult.ts` ne s'en sert que comme drapeau.
- **Correction de la fiche** : le synthétiseur n'écrit pas sous `OUTPUT_DIR`, il écrit sous `TTS_OUTPUT_DIR`, et il annonce `/outputs/audio/translated/<nom>`, une adresse qu'aucune route ne sert. Ouvert en **#22156**.
- **Tests** :
  - Commits : rouge `8f99c8a5e` (2 échecs sur 3 : le fichier part sous le CWD, la route rend 404), vert `6dcdc48c7`, témoins de la QA `2a75e0557`.
  - Rejoué par l'orchestrateur : `6 passed` sur `test_multi_speaker_served_audio.py` (venv réduit, Python 3.13, FastAPI 0.162.5).
  - Image : `chown -R translator /workspace` précède `USER translator`, donc le dossier par défaut est créable.
- **QA** (`qa-regression`, indépendante) : **favorable avec réserves**.
  - 11 mutations. M5 (défaut relatif au CWD) et M6 (la route garde un défaut divergent) survivaient aux témoins de l'auteur ; `2a75e0557` les tue.
  - 18 fichiers voisins : les rouges sont identiques sur `dev` et sur la branche, à l'identifiant près (`langdetect` absent, FastAPI 0.162.5 contre APIRouter, tous deux dus au venv réduit).
  - Réserve préexistante : les identifiants ZMQ ne sont pas validés avant de composer le chemin écrit. Ouvert en **#22157**.
- **Limites** : rien vérifié en image Docker réelle. Le témoin de bout en bout sans `OUTPUT_DIR` écrit dans le dossier par défaut du dépôt et nettoie après lui, ce qui exclut une exécution parallèle.

- **CI à la clôture** :
  - **#22129** (run 47598978736) : les 5 jobs « Traducteur · » sont verts. Rouges : « Tests · web » (avatar de l'en-tête du fil, #10300) et Playwright tranche 2. Ces deux jobs sont rouges sur `dev` aussi (run 47590694987).
  - **#22158** (run 47600773992) : mêmes rouges web. En plus, « Traducteur · tests Python » a 1 échec sur 3 254 : `TestNoDescriptorLeaks::test_after_serving_and_after_every_refusal` (`57 == 58`). C'est le témoin instable #22144, corrigé par #22129 qui n'est pas encore fusionnée.
  - Aucune des deux PR n'est fusionnée, puisque la routine ne fusionne qu'au vert. Les deux PR portent un commentaire qui le dit.

### Cycle suivant : par où reprendre

0. Fusionner les PR #22129 (cycle 112) et celle du cycle 113 si leurs jobs « Traducteur · » sont verts et non sautés. Un rouge web hérité de `dev` ne bloque pas un lot traducteur, mais il se constate sur le run de `dev`.
1. #16615 attend toujours la validation du porteur. Ne pas ouvrir les issues de livraison avant.
2. Sinon : #22157 (sécurité, P1), #22156, #21628 (à rouvrir une fois les producteurs alignés), #22128, #22078 avec #21466, puis #16681.

## Cycle 114 — 2026-12-06

- **Base** : `origin/dev` @ `3e96d7116`, puis `e7c106bfda` fusionnée dans la branche avant la PR. Les PR des cycles 112 (#22129) et 113 (#22158) sont ouvertes. #22129 n'est rouge que sur « Web · gardes navigateur (Playwright) · tranche 2 », le cliquet de mots `settings-notifications-volet` (47 pour un budget de 45). Ce rouge est aussi celui de `dev` (run 47602006749), il est suivi par #22168 et il est étranger au traducteur. #22158 avait sa CI en file au démarrage.
- **Branche** : `claude/determined-volta-c114`.
- **Objectif** : **#22128**. Une resynthèse ne tronque jamais un audio traduit qu'un lecteur est en train d'envoyer.
- **Livré** (traducteur seulement) :
  - `src/utils/served_file_publication.py` contient trois fonctions :
    - `private_twin` : un jumeau `.{stem}.{uuid}.{ext}` dans le même dossier, dont le point initial fait refuser le nom par la garde du fichier servi ;
    - `publish` : un seul `os.replace` ;
    - `discard` : supprime le fichier sans relever d'erreur.
  - `Synthesizer.synthesize_with_voice` : backend, concaténation, `_adjust_speed` et `_convert_format` travaillent sur le jumeau. La publication sous le nom servi se fait à la fin, et un `finally` nettoie les fichiers de travail, y compris sur annulation.
  - Le chemin, l'extension servie et le repli WAV ne changent pas.
  - **Changement assumé (fail-closed)** : un backend qui « réussit » sans écrire de fichier fait maintenant échouer la synthèse. Avant, il rendait un chemin absent ou périmé.
- **Tests** :
  - Commits : rouge `4b5c86e28` (6 échecs sur 8), vert `f1ea7a2ea`, témoins de la QA `30ae1ba36` (M9 jumeau hors dossier et M10 jumeau sans uuid survivaient), doubles de `test_14`/`test_24` corrigés et témoin fail-closed `296618e69` (rouge sur `dev` : `DID NOT RAISE`, ×2).
  - Rejoué par l'orchestrateur sur l'arbre fusionné : `114 passed, 1 skipped` (`test_synthesizer_atomic_publication`, `test_14`, `test_24`, `test_31`, `test_20`). Venv réduit, Python 3.13.
  - Comparaison de 54 suites (synthèse, TTS, pipeline audio), branche contre `dev` : listes de rouges identiques (60 rouges des deux côtés, tous dus au venv réduit). La branche a 13 verts de plus : ce sont les témoins du lot.
- **QA** (`qa-regression`, indépendante) : d'abord **défavorable**. Les doubles de `test_14` et `test_24` n'écrivaient pas de fichier : deux rouges en CI. Le spécialiste les a corrigés, et l'orchestrateur a vérifié ces deux suites ci-dessus. 13 mutations, dont 12 tuées. M13 (`unlink` puis `replace`, 404 transitoire) survit : elle n'est pas observable sans injecter une course.
- **Réserves ouvertes en issues** : #22175 (repli VITS qui rend `temp_vits_path`), #22176 (fichiers de travail orphelins après un arrêt brutal, `segments/…_full.wav` partagé), #22177 (`multi_speaker_processor` publie en place, après #22158), #22178 (en repli WAV, `audio_url` et `format` ne désignent pas le fichier publié).
- **Limites** : suite traducteur complète non rejouée en local, par manque de mémoire dans le conteneur. La décision `2026-12-05-…-21677.md` (sur #22129) dira, une fois les deux PR fusionnées, que `synthesizer.py` publie atomiquement.

### Cycle suivant : par où reprendre

0. Faire fusionner les PR ouvertes de la routine : #22129 (au vert une fois #22168 réglée), #22158, puis celle de ce cycle. Le job « Traducteur · tests Python » doit être vert, non sauté, et montrer `test_synthesizer_atomic_publication` en passed.
1. Après #22129 : ajouter dans la décision 21677 que `synthesizer.py` publie atomiquement. Après #22158 : #22177.
2. #16615 attend toujours la validation du porteur.
3. Sinon : #22175, #22176, #22178, #22078 (avec #21466), #21628, puis #16681.

## Cycle 115 — 2026-12-06

- **Base** : `origin/dev` @ `4d8b735a2`.
- **Branche** : `claude/determined-volta-c115`.
- **PR des cycles 112, 113 et 114** (#22129, #22158, #22189) : toutes trois rouges sur un seul job, « Web · gardes navigateur (Playwright) · tranche 2 » (cliquet des mots, `settings-notifications-volet` à 47 pour un budget de 45). `dev` est rouge sur le même job (run 47611870041). Le rouge est suivi par #22168 et attend une décision du porteur (#22180). Il est étranger au traducteur. Ces PR restent ouvertes.
- **Objectif** : **#3575**. Un raccroché avant l'accusé de `call:initiate` émet un seul `call:end`.
- **Constat** :
  - Le défaut existait côté web (`apps/web/src/lib/calls/engine.ts`, `start`). `leaveServer` ne fait rien sans `callId`, et l'accusé tardif était abandonné en silence. L'appelé sonnait donc jusqu'au délai du serveur.
  - La passerelle était déjà correcte : `call:end` sur une session en sonnerie la termine (statut `missed`), et un second `call:end` lève `CallAlreadyEndedError`.
  - iOS est déjà correct (`CallOutgoingDial.swift:274-280`). Android a le même défaut : **#22195**.
- **Livré** (web seulement, aucun événement ni aucune charge ne change) :
  - Un accusé qui nomme une session abandonnée la ferme par un seul `call:end { callId }`, sans relancer la sonnerie de retour, le battement ni le minuteur.
  - `acquire` n'adopte plus le flux d'un appel abandonné pendant l'attente, et son échec tardif ne termine plus l'appel suivant.
  - `start`, `joinExisting` et `accept` rendent ce flux tardif par `releaseStale` : micro coupé, pistes vidéo rendues au port d'effets.
  - Un décroché déjà raccroché n'émet plus de second `call:end {reason:'rejected'}`.
- **Tests** :
  - Commits : rouge `5aec77ba6` (3 échecs sur 5), vert `74be17016`, caractérisation passerelle `5a71cf41d` (vraies sockets Socket.IO, un seul `call:ended` chez l'appelé). Témoins de la QA `339a69d75`, rouges des réserves `366f43b7b` et `3d70f7782` (5 échecs sur 9), vert `3fe1f1e42`.
  - Rejoué par l'orchestrateur : `bun test src/lib/calls src/components/call-` donne `3605 pass, 0 fail` (243 fichiers), sous bun 1.4.4.
  - La QA a joué les suites d'appel web sous bun 1.3.14, avant le correctif des réserves : `3600 pass, 0 fail`. Côté passerelle : `22 suites, 443 tests` verts.
  - `tsc --noEmit` vert. `engine.ts` fait 1168 lignes, et le chunk `call_engine` pèse 14,93 Ko.
- **QA** (`qa-regression`, indépendante) : **favorable avec réserves**.
  - 12 mutations : 4 survivaient au lot (M3, M6, M8, M10), et les témoins `339a69d75` les tuent. M7 est présumée équivalente. M11 n'est pas observable seule.
  - Réserve 1 : course où le micro tardif de A écrasait celui de B, si bien que B ne se connectait jamais. Le lot l'aggravait. Corrigée.
  - Réserve 2 : un échec tardif de A terminait B. Antérieure au lot, corrigée aussi.
- **Limites** :
  - Raccroché avant l'accusé de `call:join`, et accusé de `call:initiate` jamais reçu : **#22196**, en partie seulement (la partie micro est réglée ici).
  - Le statut terminal d'un appel jamais décroché est `missed`, pas `ended` comme le dit le critère de l'issue (choix existant de `CallService.endCall`).
  - Pas de test en navigateur réel.

### Cycle suivant : par où reprendre

0. Une fois #22168 réglée (décision #22180), faire fusionner, dans l'ordre : #22129, #22158, #22189, puis la PR de ce cycle. Chacune doit d'abord refusionner `dev`, car toutes touchent `STATE.md`.
1. **#22195** (Android, même défaut, appel fantôme et médias lancés après raccroché) : à prouver par `android.yml` en `workflow_dispatch`.
2. **#22196** (web, raccroché avant l'accusé de `call:join`).
3. #16615 attend toujours le porteur. Sinon : #22175, #22176, #22178, #22078 (avec #21466), #21628, puis #16681.

## Cycle 116 — 2026-12-06

- **Base** : `origin/dev` @ `cfdca61ec`. `dev` est rouge sur « Web · gardes navigateur (Playwright) · tranche 2 » (`ECHEC settings-notifications-volet : 47 mots au premier écran pour un budget de 45`, #22168, décision porteur #22180 en attente), donc toute PR du dépôt l'est aussi sur ce job.
- **Branche** : `claude/determined-volta-fsjgca` (journal seulement).
- **Objectif** : aucun nouveau lot. Les quatre PR des cycles 112 à 115 (#22129, #22158, #22189, #22202), chacune avec une QA indépendante favorable, se bloquaient entre elles : toutes ajoutaient leur section à ce fichier, donc la fusion de l'une mettait les trois autres en conflit et relançait 85 min de CI.
- **Livré** :
  - Chaque branche a reçu un commit qui retire ses ajouts à `STATE.md`, puis `dev` @ `cfdca61ec` fusionnée (aucun conflit). Leurs fichiers de code sont disjoints : les quatre PR peuvent maintenant fusionner dans n'importe quel ordre sans refusionner `dev`.
  - Les quatre sections de cycle sont reportées ci-dessus, telles qu'écrites, dans l'ordre.
- **Tests sur l'arbre fusionné** (agent Intégration, venv réduit Python, `--no-cov`) :
  - c112 `18ca73b8a` : `27 passed` ; c113 `20d2e24a7` : `6 passed` (rejoué par l'orchestrateur : `6 passed in 0.39s`) ; c114 `fe01a544d` : `105 passed, 1 skipped` (paquet TTS absent) ; c115 `b3eef5448` : web `bun test src/lib/calls` 2583 pass / 0 fail sous bun 1.4.4 et 1.3.14, passerelle `call-end-before-ack-e2e` 1 passed.
- **Non fait** : aucune fusion. Le cycle 115 a fixé d'attendre #22168 ; ce cycle s'y tient.

### Cycle suivant : par où reprendre

0. Lire la CI des quatre PR. Dès que #22168 est réglée et qu'une PR est verte, la fusionner (plus besoin d'ordre). Une PR qui reçoit une nouvelle fusion de `dev` n'a plus de conflit `STATE.md`.
1. **Ce journal ne s'écrit plus dans les branches de lot** : une section de cycle s'ajoute à la branche du journal (celle de ce cycle tant que sa PR n'est pas fusionnée), jamais dans la PR d'un lot.
2. Puis : **#22195** (Android, via `android.yml` en `workflow_dispatch`), **#22196** (web), #16615 (attend le porteur), #22175, #22176, #22178, #22078 (avec #21466), #21628, #16681.

## Cycle 117 — 2026-12-06

- **Base** : `origin/dev` @ `c298227ef`. `node scripts/ci/dev-verte.mjs` rend VERT (run 47649683505) : le rouge Playwright tranche 2 (#22168) qui bloquait les PR des cycles 112 à 115 n'est plus sur `dev`.
- **Branche** : `claude/determined-volta-1t2u6g` (journal seulement).
- **Objectif** : aucun nouveau lot (priorité 1 : finir les lots ouverts). Faire fusionner #22129, #22158, #22189 et #22202.
- **Fait** (agent Intégration) :
  - `dev` @ `c298227ef` fusionnée dans les quatre branches, sans conflit, sans rebase ni force-push. Têtes : c112 `788dfc3c37`, c113 `6bd0e5c8bc`, c114 `17c39174e3`, c115 `96c6eb4bb7`.
  - Témoins rejoués sur l'arbre fusionné : c112 `27 passed` ; c113 `6 passed` ; c114 `92 passed, 14 skipped` ; c115 web `3605 pass, 0 fail` (bun 1.4.4) et passerelle `call-end-before-ack-e2e` `1 passed`.
  - `ci.yml` dispatché à 14:34 UTC : runs 47661805216 (c112), 47661807406 (c113), 47661809666 (c114), 47661811810 (c115).
- **État à 16:41 UTC** (runners GitHub très en file) : aucune PR fusionnée.
  - c112 et c113 : runs en cours, aucun job en échec.
  - c114 : attempt 1 rouge par coupure d'infrastructure (`The runner has received a shutdown signal` sur « Tests · gateway · tranche 2/3 », aucun test tombé), attempt 2 en cours.
  - c115 : attempt 1 rouge sur deux jobs hors périmètre, verts sur le dernier `push` de `dev` (47655223380), donc instables : « Web · gardes navigateur (Playwright) · tranche 4 » (`check-discover`, une seule combinaison clair 390×844 sur huit) et « Tests · web » (`39270 pass, 0 fail, 1 error` : `ReferenceError: window is not defined` à `use-live-announcer.ts:90`, minuteur qui survit à `stories-mine-screen.test.tsx`). Attempt 2 en cours.
- **Fusions** (orchestrateur, 17:25 UTC, les quatre runs verts, jobs « Traducteur · » et « Tests · web » exécutés, `Verdict CI` vert, SHA de tête épinglé à la fusion) :
  - #22129 → `a592d2e903` ; #22158 → `4c54c791c8` ; #22189 → `62fb2728bf`. Les trois sont dans `dev`.
  - #21677 et #21536 fermées à la main : le format `**Closes**: #n` de la PR ne ferme pas l'issue. #22128, #21467 et #22144 étaient déjà fermées.
  - Suppression des branches distantes c112 à c114 : refusée par le proxy (403). À faire par le porteur ou une session qui en a le droit.
- **#22202 non fusionnée** : sa branche a reçu une nouvelle fusion de `dev` (`1a5007807b`, 16:53 UTC) après le run vert sur `96c6eb4bb7`. Les deux dispatchs sur la nouvelle tête (47675803861, 47679066807) ont été **annulés** sans qu'aucun job ne rende de verdict (le second à 18:51 UTC). La cause de l'annulation n'est pas lisible dans l'API. Le diff du lot n'a pas changé (seul `dev` est entré), mais la règle est de ne fusionner qu'au vert sur la tête.
- **Instabilités vues sur l'attempt 1 de c115**, vertes à l'attempt 2 : `check-discover` (clair 390×844) et le minuteur de `use-live-announcer.ts:90` qui survit à `stories-mine-screen.test.tsx`. Aucune issue ouverte, puisqu'elles ne sont pas retombées.

### Cycle suivant : par où reprendre

0. **#22202** : redispatcher `ci.yml` sur `claude/determined-volta-c115` (refusionner `dev` d'abord si elle a avancé) et fusionner au vert en épinglant le SHA de tête. Fermer #3575 à la main si le mot-clé ne la ferme pas.
1. Ménage : `git worktree remove /home/user/v2_meeshy-integ` s'il existe ; branches distantes c112 à c114 à supprimer.
2. Après #22129 : ajouter à la décision 21677 que `synthesizer.py` publie atomiquement (#22189 fusionnée). Après #22158 : **#22177**.
3. Puis : **#22195** (Android), **#22196** (web), #16615 (attend le porteur), #22157, #22156, #22175, #22176, #22178, #22078 (avec #21466), #21628, #16681.

## Cycle 117 — 2026-12-06

- **Base** : `origin/dev` @ `4c54c791c`. Le porteur a fusionné les PR des cycles 112 à 115 (#22129, #22158, #22189, #22202).
- **Branche** : `claude/determined-volta-c117`. Le journal est sur `claude/determined-volta-jgw2i9`.
- **Objectif** : **#22195**. Sur Android, un raccroché avant l'accusé de `call:initiate` ferme la session et n'ouvre aucun média.
- **Livré** (`CallViewModel.kt` seulement, aucune charge socket ne change) :
  - `startGeneration` augmente à chaque `start` admis, entrants compris.
  - Un résultat d'initiate dont la génération est périmée, ou dont l'appel n'est plus actif, passe par `settleLateInitiate`. Un `Success` y donne un seul `endReconciler.end(ack.callId)`, sans `callId` posé, sans média, ICE ni TURN. Les échecs tardifs ne font rien, et n'échouent plus le rappel suivant (défaut trouvé en route).
  - Fusionné par le porteur (#22362, `e06671ef64`) **avant la QA et avant le vert des tests**.
- **Tests** :
  - Rouge prouvé par le run `android.yml` 47680395649 : « 1618 tests completed, 3 failed », tous dans `CallViewModelLateInitiateAckTest`, faute de `call:end`.
  - `assembleDebug` est vert sur le correctif (run 47688016390).
  - **Le vert de `:feature:calls:testDebugUnitTest` n'est pas prouvé.** `dev` est rouge d'abord sur `:sdk-ui` (#22331, soldée par #22379), puis sur `:core:network` (#22390, routes « Tu as la charge ? » non classées). Gradle tourne sans `--continue` et s'arrête au premier rouge. Run 47692958058 : les témoins compilent (0 erreur).
- **QA** (`qa-regression`, statique, après la fusion) : **favorable avec réserves**.
  - Pas de course : la reprise se fait sur le dispatcher Main.
  - Même comportement qu'iOS.
  - 9 mutations : M8 (génération augmentée avant l'admission) et M9 (génération augmentée seulement dans `startOutgoing`) survivaient. Elles sont tuées par deux témoins, dans la PR brouillon **#22394**.
  - Réserve ouverte en **#22400** (ViewModel détruit pendant la numérotation).
- **Écarté** : le correctif #22331 de la routine (`1ca2591414`) faisait doublon avec #22379. Il est abandonné, et #22331 est fermée.

### Cycle suivant : par où reprendre

0. Si #22390 est soldée sur `dev`, fusionner `dev` dans `claude/determined-volta-c117`, lancer `android.yml` en `workflow_dispatch`, et lire `:feature:calls:testDebugUnitTest`. `CallViewModelLateInitiateAckTest` doit montrer 7 tests passés. Puis sortir #22394 du brouillon et la fusionner au vert. Si un rouge apparaît sur les 5 témoins déjà sur `dev`, il est P0.
1. **#22196** (web, raccroché avant l'accusé de `call:join`), maintenant que #22202 est sur `dev`.
2. #22400, #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 118 — 2026-12-06

- **Base** : `origin/dev` @ `fe3165949`. Deux sessions de la routine ont écrit chacune un « cycle 117 » : la fusion des PR 112 à 115 (`1t2u6g`), puis #22195 Android (`c117`, journal `jgw2i9`, #22404). Les deux sections sont sur `dev`.
- **Branche** : `claude/determined-volta-c118` (lot), `claude/determined-volta-ft1n98` (journal).
- **Objectifs** : finir #22394 (témoins Android de #22195), puis **#22196** (web, raccroché avant l'accusé de `call:join`).
- **#22394** : fusionnée par le porteur à 20:45 (`d9a36a857`), sur une branche qui contenait `dev` @ `fe3165949`.
  - Run `android.yml` 47700160796 sur `d9a36a857` : `:feature:calls:testDebugUnitTest` a tourné, sans échec. Le compte exact « 7 passés » n'est pas lisible ici, car le téléchargement de l'artefact de rapports est refusé par le proxy (403).
  - Le seul rouge était `:core:network` : `RouteManifestRatchetTest`, deux routes « Tu as la charge ? » classées deux fois par #22407 et #22376. Il était identique sur le `push` de `dev` et il est déjà corrigé sur `dev` (`caa978ad5`).
- **#22196 livré** (PR #22439, tête `326349d59`, fusionnée par le porteur à 21:26, `1b0a95973`). Ne touche que `apps/web/src/lib/calls/engine.ts` (1196 lignes) et le banc. Aucun événement ni aucune charge ne change.
  - `joinExisting`, `joinLive` et `accept` passent par `requestJoin`, et la jointure est notée « en vol » pendant l'attente.
  - Un raccroché pendant l'attente n'émet plus rien tout de suite. Le `call:end {callId}` dû part une seule fois après l'accusé, si la jointure a pu être admise (accusé positif ou `NO_ACK`). Il ne part jamais sur un refus, ni si le même appel a été rejoint entre-temps.
  - Défaut réel sur `dev` : `joinExisting` et `accept` émettaient `call:end` avant l'accusé, en course avec `call:join` (le serveur pouvait ne rien trouver à quitter, puis créer la participation). `joinLive` n'émettait rien.
  - En prime : une fin servie par la passerelle pendant l'attente ne relance plus de battement sur un appel déjà fini.
- **Tests** :
  - Rouge `5a1121d61` (7 échecs sur 12), vert `882750036`, témoins QA `e13230481` (5, tous rouges sur l'`engine.ts` de `dev`).
  - Rejoué par l'orchestrateur sur `882750036` : `bun test src/lib/calls src/components/call-` donne `3617 pass, 0 fail` (244 fichiers), et `tsc --noEmit` rend 0. La QA, sur l'arbre fusionné avec `dev` et sous bun 1.3.14, a obtenu `3622 pass, 0 fail`.
- **QA** (`qa-regression`) : **favorable avec réserves**. Elle a joué 14 mutations : 7 tuées par le lot, 5 survivantes tuées par ses témoins, 2 équivalentes (M6, M13).
  - Réserve 1 : deux jointures abandonnées du même appel émettent deux `call:end`. Suivie en **#22438**.
  - Hors lot : le `NO_ACK` de `call:join` sans raccroché ne ferme rien côté serveur. Suivi en **#22437**.
- **CI** : le run de PR a sauté tous ses jobs. Le dispatch 47701598919 n'a eu aucun job rouge, mais « Tests · web » et deux tranches de la passerelle ont été annulés par le porteur juste après sa fusion. **La suite web complète n'a donc pas de verdict sur la tête du lot** : à lire sur le prochain run de `dev`.
- **Limites** : pas de test en navigateur réel. iOS et Android ne sont pas vérifiés sur ce point. `engine.ts` est à 4 lignes du plafond : la prochaine évolution doit commencer par une extraction.

### Cycle suivant : par où reprendre

0. `node scripts/ci/dev-verte.mjs` : vérifier que « Tests · web » est vert sur un `dev` qui contient `1b0a95973`. S'il est rouge dans `apps/web/src/lib/calls`, c'est P0.
1. Faire la parité iOS et Android de #22196 (raccroché avant l'accusé de `call:join`), après lecture de `CallOutgoingDial.swift` et de `CallViewModel.kt`. Ouvrir une issue par plateforme où le défaut est vrai.
2. **#22438** et **#22437**, en commençant par extraire de `engine.ts` le cycle de vie de la jointure.
3. #22400 (Android, ViewModel détruit pendant la numérotation), #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 119 — 2026-12-11

- **Base** : `origin/dev` @ `445eab2d0`, puis `2f0d69565` fusionnée dans la branche avant la seconde QA. `dev` était rouge sur des jobs sans lien avec les appels (`Tests · shared`, gardes de parité socket ; `Tests · gateway`, `rate-limit-key-route-config-sweep`). « Tests · web » était vert, donc le point 0 du cycle 118 est soldé.
- **Branche** : `claude/determined-volta-erml8d`. Elle porte le lot et ce journal (aucune autre PR de la routine n'est ouverte).
- **Objectif** : **#22438**. Sur le web, plusieurs jointures abandonnées du même appel émettent exactement un `call:end`, après tous les accusés de cet appel.
- **Livré** (seulement `apps/web/src/lib/calls/` ; aucun événement ni aucune charge ne change) :
  - `ac37a07e1` : extraction du registre des jointures en vol dans `join-flights.ts`. `engine.ts` passe de 1196 à 1187 lignes. Comportement inchangé : la QA a remis `engine.ts` à `445eab2d0` et seuls les nouveaux témoins tombent.
  - Le registre tient toutes les jointures en attente d'accusé, avec une seule dette de départ par appel. Le départ part au règlement du DERNIER accusé de l'appel, si une jointure abandonnée a été admise (`ok` ou `NO_ACK`), et jamais si une rejointe a abouti ou si l'appel est vivant. Une rejointe refusée après un abandon admis quitte la participation admise.
  - Un premier correctif (`d25a22c77`, « la nouvelle jointure reprend la dette ») a été rejeté par la QA pour deux régressions : (a) l'ancienne jointure admise et la récente refusée ne donnaient plus aucun départ ; (b) avec des accusés inversés, le départ partait avant le dernier accusé. Les deux sont corrigées et ont leurs témoins (`48b2f7b1d` rouge, `9dcc03c83` vert).
- **Tests** :
  - Rouge du témoin initial (`18bddab3e`) : 2 échecs sur 4. Rouge des régressions (`48b2f7b1d`) : 3 échecs sur 10.
  - Rejoué par l'orchestrateur sur `abb08f52d` : `bun test src/lib/calls src/components/call-` donne `3656 pass, 0 fail` (247 fichiers). `tsc --noEmit` rend 0. Sous bun 1.4.4 seulement ; le verdict sous 1.3.14 se lit sur la CI.
- **QA** (deux passes `qa-regression`) :
  - Passe 1 : favorable avec réserves (a) et (b), renvoyées en correction.
  - Passe 2 : **favorable avec réserves**. 31 mutations ; 5 survivantes non équivalentes (M3, M4, M6, M8, M13) tuées par les témoins `abb08f52d`.
  - Réserves : la jointure courante en `NO_ACK` sans dette n'est pas quittée, et ce cas rejoint **#22437** (commenté). L'appel redevenu vivant puis la rejointe refusée sont suivis en **#23393**.
- **Parité de #22196** (enquête en lecture seule) :
  - **Android, #23376, P1** : `accept()` → `hangUp()` pendant l'accusé de `call:join`. `call:end` part avant l'accusé, et un accusé `Success` tardif appelle `coordinator.startIncoming` sans garde : le micro et la peer connection repartent sur un appel quitté, et rien ne les libère. Lu et confirmé par l'orchestrateur (`CallViewModel.kt:566-593`).
  - **iOS, #23377** : `endCall` émet `call:end` pendant que l'`emitWithAck(call:join)` de `joinCallRoomReliably` est en vol. Cela crée une course, sans relance du média.
- **Écart à la routine** : le cinquième sous-agent a servi à la seconde passe de QA. L'intégration (fusion de `dev`, PR, auto-fusion) a donc été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Lire la CI de la PR du cycle 119. La fusionner au vert sur sa tête si l'auto-fusion ne l'a pas fait, puis vérifier que #22438 est fermée.
1. **#23376** (Android, P1, vie privée) : un témoin `CallViewModelLateJoinAckTest.kt`, jumeau de `CallViewModelLateInitiateAckTest.kt`. Le correctif réutilise la génération de #22195. La preuve passe par `android.yml`.
2. #23377 (iOS, coordination avec `apps/ios/tasks/routine-appels.md`), #22437, #23393, #22400.

## Cycle 120 — 2026-12-11

- **Base** : `origin/dev` @ `e8ba92211`, puis `36077dd551` fusionnée dans la branche. `dev` est ROUGE sur des jobs sans lien avec les appels (`Tests · shared`, gardes `socket-event-platform-parity-gate` et `swift-socket-payload-shape-gate` ; `Tests · gateway`, tranches 1 et 2). Ce rouge est suivi en #23383 et #23396.
- **PR #23394 du cycle 119** (#22438, web) : rouge seulement sur les jobs hérités de `dev` pendant ce cycle (`Tests · web` vert sur sa tête `a38ebbe65`). Fusionnée par le porteur à 21:50 UTC.
- **Branche** : `claude/determined-volta-opnt41`. Elle porte le lot et ce journal.
- **Objectif** : **#23376**. Sur Android, raccrocher ou refuser pendant l'attente de l'accusé de `call:join` ne relance plus le micro ni la connexion d'un appel quitté, et n'émet plus `call:end` en course avec `call:join`.
- **Livré** (seulement `apps/android/feature/calls/` ; aucun événement ni aucune charge ne change) :
  - `CallJoinFlight.kt` (nouveau) : un vol par décroché, qui porte `callId`, la génération et la fin due. Seule la première raison compte.
  - `CallViewModel.kt` (998 lignes) :
    - `hangUp` et `decline` passent par `endOnWire`. Tant que le `call:join` de l'appel attend son accusé, la fin devient une dette au lieu d'être émise.
    - À l'accusé, si une dette existe, si la génération a changé ou si l'appel n'est plus actif, `settleLateJoin` ne lance ni `startIncoming`, ni l'annonce caméra, ni le mute, ni TURN. La fin due part alors une seule fois, sauf refus codé de la passerelle.
    - `onCleared` émet les dettes en attente, pour qu'elles ne soient pas perdues.
- **Tests** (preuve par `android.yml` seulement, sans Gradle dans le conteneur) :
  - **Premier rouge** : run 48844155623 sur `937279b87` (branche jetable `-red`), « 1627 tests completed, 4 failed », tous dans `CallViewModelLateJoinAckTest`. Le run 48838241249 sur `0bd90279e` ne compte pas : c'était une erreur de compilation.
  - **Premier vert** : run 48844049078 sur `de97cbe12`.
  - **Témoins QA** : `6b101b224` (4 tests). Vert sur le lot (48852356446). Sur `dev` nu sans correctif, « 1631 tests completed, 8 failed » (48852538290).
  - **Réserves** : rouge `48b0ee025`, run 48861647299, « 1634 tests completed, 3 failed », les trois nouveaux témoins. Vert `327f346f1`, run 48861722926 : success à l'attempt 2. L'attempt 1 avait rendu 949 échecs `MavenArtifactFetcher` (Robolectric n'avait pas pu télécharger son jar, panne réseau de la CI), aucun dans les témoins d'appel.
  - La fusion de `dev` @ `36077dd551` ne change que `CHANGELOG.md`.
- **QA** (`qa-regression`, indépendante) : **favorable avec réserves**.
  - 13 mutations jouées à la main : 6 survivaient, et 5 d'entre elles sont tuées par ses témoins. M8 (`sameFlight` toujours vrai) n'a plus d'objet : la liste de vols l'a remplacée.
  - Trois réserves, corrigées dans le lot :
    1. la fin due était perdue si le ViewModel était détruit pendant l'attente (régression du lot) ;
    2. la dette était écrasée par un décroché suivant ;
    3. une seconde fin locale écrasait la raison `rejected`.
- **Écart de parité volontaire** : Android émet la fin due sur tout échec sans code (`NO_ACK`, socket absente, accusé illisible), alors que le web ne l'émet que sur `ok` ou `NO_ACK`. Côté passerelle, un `call:end` répété est sans effet (`NOT_A_PARTICIPANT`).
- **Hors lot** : **#23413**.
  - Les chiens de garde (`CallWatchdogsController`, `CallReliabilityMonitor`, `CallErrorController`) émettent `call:end` sans passer par la dette.
  - `decline()` après `accept()` laisse l'automate en Connecting, et `accept()` n'a pas de garde d'état. Avec accept → decline → accept, l'accusé du second décroché peut ouvrir le média d'un appel refusé.
- **Ménage** : les branches distantes `claude/determined-volta-opnt41-red`, `claude/determined-volta-opnt41-red2`, `qa/23376-temoin-sans-correctif` et `qa/23376-arbre-fusionne` sont à supprimer. Le proxy refuse la suppression (403).
- **Coût** : 3 sous-agents (APPEL, QA, relance APPEL). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. #23394 est fusionnée. Vérifier que #22438 est fermée. Fusionner la PR de ce cycle (#23418) au vert sur sa tête, en refusionnant `dev` d'abord si elle a avancé. Vérifier que #23376 est fermée.
1. **#23413** (Android, chiens de garde et double décroché), qui prolonge ce lot.
2. #23377 (iOS, coordination avec `apps/ios/tasks/routine-appels.md`), #22437, #23393 et #22400.
3. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 121 — 2026-12-11

- **Base** : `origin/dev` @ `fbddcd16e`, puis `c77fd4aca` fusionnée dans la branche avant la QA. La PR du cycle 119 (#23394) était fusionnée, et #22438 fermée.
- **Branche** : `claude/determined-volta-zhnpyo`, PR **#23444**. Elle porte le lot et ce journal.
- **Collision** : deux PR d'autres sessions traitent la même issue Android **#23376**, #23418 (`opnt41`, ouverte à 20:39, CI verte) et #23433 (`c120`, ouverte à 22:53). D'après `lot-libre.mjs`, #23418 a la priorité. La routine n'y a pas touché, et le porteur doit en fermer une.
- **Objectif** : **#22437**. Sur le web, un accusé de `call:join` perdu sans raccroché quitte la participation, une fois.
- **Livré** : `join-flights.ts` (+5/−1), où une jointure courante en `NO_ACK` devient une dette admise. `engine.ts` reste à 1187 lignes. Décision **D-247** dans `apps/web/decisions.md` : `call:initiate` perdu n'a pas d'identifiant à nommer, et ses filets sont `call:force-leave` et le ramasse-miettes de sonnerie.
- **Tests** :
  - Rouge `a544ed191` : 6 échecs sur 42. Vert `1f876bc92`. Témoins QA `d428f36d4`.
  - L'orchestrateur a rejoué les 3 fichiers du lot : 56 pass, 0 fail.
  - La QA, sous bun 1.3.14 et sur l'arbre fusionné : `bun test src/lib/calls src/components/call-` donne `3681 pass, 0 fail` (249 fichiers), et `tsc --noEmit` rend 0.
- **QA** (`qa-regression`) : **favorable avec réserves**. Sur 14 mutations, 3 survivaient (M1, M3, M7) ; elles sont tuées par les témoins `d428f36d4`. La réserve R1 (`call:initiate`) est soldée par D-247. La réserve R2 (jointure oubliée par `clear()`) est suivie en **#23443**.
- **Agents** : 2 (APPEL, QA). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Lire la CI de #23444 et la fusionner au vert si l'auto-fusion ne l'a pas fait. Vérifier ensuite que #22437 est fermée.
1. **#23443** (web) : une jointure oubliée par une fin servie, puis admise, quitte la participation. Le registre est dans `join-flights.ts`, et `clear()` doit transformer le vol courant en dette.
2. #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`, sans toucher `Views/`), #23393, #22400. Pour #23376, ne rien faire tant qu'une des PR #23418 ou #23433 n'est pas fusionnée.
3. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 120 — 2026-12-11 (session `qj42ht`, en parallèle du cycle 121)

- **Base** : `origin/dev` @ `36077dd55`. `dev-verte` rendait ROUGE au démarrage (run 48821228902, gardes `rate-limit-key-route-config-sweep`, `tsc-never-loaded-tests-ratchet`, `socket-event-platform-parity-gate` et `swift-socket-payload-shape-gate`). Ces rouges sont hors périmètre des appels et étaient déjà réparés sur la tête : je les ai rejoués en local et ils sont verts.
- **#23394** (#22438, web) : `dev` @ `36077dd55` a été fusionnée dans la branche (tête `b6506126b`).
  - Rejoué en local : 3656 pass, 0 fail, et `tsc` rend 0.
  - Run `ci.yml` 48871280216 : 26 jobs sur 26 verts.
  - Fusionnée par le porteur (`3783e91d9`). L'auto-merge est refusé par le dépôt (HTTP 422).
- **#23376 (Android) : collision.** La PR #23433 (`claude/determined-volta-c120`) a été écrite en même temps que #23418 (`opnt41`, déclarée à 20:39). `lot-libre.mjs` rendait LIBRE au relevé de ce cycle, mais la déclaration de #23418 tombait dans la même minute.
  - #23433 **cède** et passe en brouillon. Ses deux branches ajoutent le même fichier de témoins.
  - Ce que #23433 a établi, et que #23418 ne couvre pas, est suivi en **#23462** :
    - refus codé quelconque : seuls `CALL_ENDED`, `CALL_NOT_FOUND` et `CALL_NOT_ACTIVE` dispensent de la fin due ;
    - un accusé tardif ne ferme jamais un appel rejoint depuis.
  - Le correctif et les témoins sont prêts sur `c120` : `1e8151814` et `73f553b33`. Runs `android.yml` : rouge 48886337315 (2 échecs), vert 48886390748.
  - La QA indépendante a joué 16 mutations ; les survivantes sont tuées par `CallViewModelLateJoinRejoinTest`.
- **Suivis ouverts** : **#23429** (web, même règle de codes trop large), **#23462** (Android, après #23418).
- **CI** : « Playwright · tranche 3 » est tombé deux fois sur `403 Forbidden` de `packages.microsoft.com` à l'installation des navigateurs, avant tout test (run 48893127705). C'est à surveiller : si la panne revient sur `dev`, c'est une issue d'infrastructure CI.
- **Ménage à faire à la main** : la suppression est refusée par le proxy (403). Branches distantes concernées : `claude/determined-volta-c120-temoin-rouge`, `claude/determined-volta-c120-rouge-r1r2`, `qa/23376-mut-{m2,m7,m8,m5,m11}`.
- **Leçon de protocole** : deux sessions de cette routine ont tourné en même temps (cycles 120 et 121). Rejouer `lot-libre.mjs` **juste avant le premier commit** du lot, pas seulement au relevé.

### Cycle suivant : par où reprendre

0. Après la fusion de #23418 : **#23462** (porter `CALL_GONE_CODES`, la condition `rejoined` et les témoins de `c120`). Puis fermer #23433 sans la fusionner.
1. **#23429** (web), en coordination avec #23443 (même registre `join-flights.ts`).
2. Le reste suit la liste du cycle 121.

## Cycle 122 — 2026-12-12

- **Base** : `origin/dev` @ `6e4c08260`, puis `0674c3ade` fusionnée dans la branche avant la PR. Aucun des commits de `dev` entre les deux ne touche `apps/android`. `dev-verte` rendait ROUGE au démarrage (run 48906417174 : « Tests · web » sur `LensRow`, et la passerelle tranche 3), sans lien avec les appels.
- **Branche** : `claude/determined-volta-nvygva`. Elle contient **#23418** (#23376, branche `opnt41`), fusionnée avec `dev` sans conflit, plus le lot de ce cycle. La fusion de cette PR fait aussi passer #23418 à l'état fusionné.
- **#23443** avait déjà été livrée par une autre session (`7bd6dbfbc`, `1c83da377`), et le journal #23463 est sur `dev`.
- **Objectif** : **#23462** (Android). Les deux règles de `c120` sont portées sur le code de #23418.
- **Livré** (seulement `apps/android/feature/calls/` ; aucun événement ni aucune charge ne change) :
  - `CallJoinFlight.CALL_GONE_CODES` = `CALL_ENDED`, `CALL_NOT_FOUND`, `CALL_NOT_ACTIVE`. Tout autre code d'échec de `call:join` laisse la fin due : `RATE_LIMIT_EXCEEDED`, `VALIDATION_ERROR`, `NOT_A_PARTICIPANT`, `INTERNAL`, et « Participant not found after joining », levé après `joinCall`. C'est la même règle que sur le web (`REFUS_QUI_PROUVE_LA_FIN`).
  - `CallViewModel.rejoined(flight)` : un accusé tardif, ou `onCleared`, ne ferme jamais un appel rejoint depuis. Le cas couvre un vol plus récent du même appel encore en attente, et l'appel courant ouvert par une génération plus récente. `CallViewModel.kt` passe à 1002 lignes.
- **Tests** (preuve par `android.yml` seulement) :
  - Rouge `c5f4f64cf`, run 48920268013 : `1641 tests completed, 4 failed`, les 4 témoins attendus, compilation verte. Lu par l'orchestrateur.
  - Vert `97c6dc95a`, run 48922854470 : « Android (assemble + unit tests) » success.
  - Témoin QA `75d480430`, run 48924847923 : success. Mutante M9 (`generation >` remplacé par `!=` dans `rejoinedBy`) sur la branche jetable `qa/23462-rejoint-plus-recent`, run 48924849804 : `1642 tests completed, 1 failed`.
- **QA** (`qa-regression`) : **favorable avec réserves**. 9 mutations : 8 tuées par les témoins du lot, M9 tuée par le témoin ajouté. Deux réserves antérieures au lot, que le lot n'aggrave pas, rejoignent **#23413** :
  - refuser après avoir décroché laisse l'écran sur « Connexion… » (`reduceConnecting` ignore `Reject`), jusqu'au chien de garde ;
  - `accept()` n'est pas idempotent : un double appui ouvre deux vols.
- **Ménage** : supprimer à la main la branche `qa/23462-rejoint-plus-recent`, qui porte une mutante (le proxy refuse la suppression). La PR #23433 reste à fermer sans fusion.
- **Agents** : 2 (APPEL, QA). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Lire la CI de la PR du cycle 122, la fusionner au vert, puis vérifier que #23376 et #23462 sont fermées et que #23418 est marquée fusionnée.
1. **#23413** (Android) : chiens de garde par la dette, refus après décroché, `accept()` idempotent.
2. #23429 (web, si elle est encore ouverte), #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`), #23393, #22400.
3. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 123 — 2026-12-12

- **Base** : `origin/dev` @ `e037746d2`, puis `6e76a9754` fusionnée dans la branche (`a81e2b9ae`) avant la QA. La PR du cycle 122 (#23484) est fusionnée ; #23376, #23462 et #23429 sont fermées. La PR #23433 (`c120`) a été fermée sans fusion.
- **Branche** : `claude/determined-volta-mkxzxd`. **Objectif** : **#23413** (Android).
- **Livré** (seulement `apps/android/feature/calls/` ; aucun événement ni aucune charge ne change) :
  - `CallSessionHost.endOnWire(reason)`, sans implémentation par défaut : le chien de garde de connexion, le plafond de reconnexion d'un duo, `CallReliabilityMonitor` (`ConnectingStep.Fail`) et `CallErrorController` (erreur fatale) passent par la dette de `call:join` et par `CallEndReconciler`, plus par un `call:end` brut. Effet en plus : socket coupée, leur fin est rejouée à la reconnexion.
  - `accept()` ne fait rien hors de `Ringing(isOutgoing = false)` (garde d'`answerCall` sur iOS) : un double décroché n'ouvre qu'un vol.
  - `decline()` après décroché termine l'écran (`LocalHangUp` si l'appel reste actif après `Reject`). L'automate reste la copie de la table iOS.
  - `CallViewModel.kt` : 1005 lignes.
- **Tests** (preuve par `android.yml` seulement) :
  - Rouge `2a7ac0b05`, run 48937513106 (tentative 2) : `1649 tests completed, 7 failed`, les 7 témoins de `CallViewModelLateJoinWatchdogTest`. Lu par l'orchestrateur.
  - Vert `0c8b10f62`, run 48937491745 : success.
  - Témoins QA `5902a613b`, sur l'arbre fusionné avec `dev`, run 48940690383 : success.
- **QA** (`qa-regression`) : **favorable avec réserves**. 6 mutations : 4 tuées par les témoins du lot, 2 survivantes (garde d'`accept()` trop étroite ou trop large) tuées par les témoins `5902a613b` (vus verts, leur rouge est démontré par lecture seulement). Réserves suivies en **#23502** (la garde de sonnerie sortante émet encore `call:end` hors réconciliateur) et **#23503** (`decline()` après décroché envoie `rejected`, comportement antérieur).
- **Ménage à faire à la main** : branche `claude/determined-volta-mkxzxd-rouge` (le proxy refuse la suppression).
- **Agents** : 2 (APPEL, QA). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Lire la CI de la PR du cycle 123, la fusionner au vert, puis vérifier que #23413 est fermée.
1. **#23503** puis **#23502** (Android, petits, même fichier de témoins `CallViewModelLateJoinWatchdogTest`).
2. #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`), #23393 (web), #22400 (Android).
3. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 124 — 2026-12-12

- **Base** : `origin/dev` @ `d8218f707`. La PR du cycle 123 est fusionnée et #23413 est fermée.
- **Branche** : `claude/determined-volta-d3ifxk`, puis `dev` @ `09cb95692` fusionnée avant la PR. Aucun commit de `dev` ne touche `apps/android/feature/calls`. **Objectifs** : **#23503** et **#23502** (Android).
- **Livré** (seulement `apps/android/feature/calls/` ; aucun événement ni aucune charge ne change) :
  - **#23502** : à l'expiration de la sonnerie sortante, `CallRingGuardController` appelle `host.endOnWire()` au lieu de `signals.emitEnd` en direct. La fin passe par `CallEndReconciler` : elle est rejouée à la reconnexion si la socket était coupée, et elle est dédoublonnée avec un raccroché qui suit. Le contrôleur ne dépend plus de `CallSignalManager`.
  - **#23503** : `decline()` envoie `rejected` en `Ringing` entrant **et en `Connecting`**. En `Connected`, `Reconnecting` et sonnerie sortante, il envoie une fin sans raison. `CallViewModel.kt` reste à 1005 lignes.
- **Correction en cours de cycle.** Le premier jet suivait l'issue à la lettre : plus de `rejected` après le décroché. La QA a montré, et l'orchestrateur a vérifié dans `CallService.endCall` (vers les lignes 2189 à 2226), que la prémisse de l'issue était inversée.
  - Avant `answeredAt` (réponse SDP), une fin **sans raison** est classée `missed` et déclenche « appel manqué », y compris vers celui qui vient de refuser. Une fin `rejected` donne `rejected`.
  - Or `decline()` après décroché n'est atteint presque qu'en `Connecting`. Le premier jet aurait donc fait régresser ce cas.
  - La règle livrée garde `rejected` jusqu'à la connexion et ne retire l'étiquette qu'après. Après la connexion, `rejected` posait `endReason=rejected` sur un appel répondu, ce qui est la seule partie juste de l'issue.
  - En `Connecting` sortant, l'appelant envoie `rejected`, que la passerelle convertit en `completed` pour l'initiateur (ligne 2210, lue).
- **Tests** (preuve par `android.yml`, lancé à la main : le workflow ne se déclenche pas sur une poussée de branche de travail) :
  - Premier jet : rouge `0b2c5ef53`, run 48954094365, `1653 tests completed, 7 failed` ; vert `d4b55a11a`, run 48955259472.
  - Témoins QA `54f38e6ee`, run 48957146410 : vert.
  - Resserrement : rouge `f4a71fe09`, run 48960083404, `1657 tests completed, 5 failed`, les 5 témoins « before the call connects a refusal stays a refusal », lus par l'orchestrateur dans le journal du job. Vert `0a078c46c`, run 48963803742 : les 7 jobs `success` ou `skipped`.
- **QA** (`qa-regression`, sur le premier jet) : **favorable avec réserves**. 8 mutations : M3 survivait (`rejecting = callState is Ringing`) et a été tuée par un témoin QA. Réserves :
  - **R1** : la régression `missed`, corrigée par le resserrement. Le défaut passerelle reste pour iOS, dont `endCall()` en `.connecting` envoie une fin sans raison : **#23539**.
  - **R2** : `decline()` connecté n'envoie pas l'adieu en bande comme `hangUp()` : **#23540**.
  - Le resserrement n'a pas eu de seconde QA. Il ramène le comportement de `dev` en `Ringing` et en `Connecting`, et ne change que `Connected`, `Reconnecting` et la sonnerie sortante, que deux témoins figent.
- **Ménage à faire à la main** (le proxy refuse la suppression) : les branches `qa/cycle124-m1-toujours-rejected`, `-m2-rejecting-apres-dispatch`, `-m3-ringing-sans-sens`, `-m3t-ringing-sans-sens-temoins`, `-m4-garde-rejected`, `-m5-garde-sans-sens`, `-m6-garde-muette` et `-m7-hote-hors-reconciliateur`. Elles portent des mutantes.
- **Leçon** : le critère de fin d'une issue est une affirmation. Avant d'implémenter un changement de raison de `call:end`, lire ce que la passerelle fait de chaque raison dans l'état visé.
- **Agents** : 3 (APPEL, QA, relance APPEL). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Lire la CI de la PR du cycle 124 et la fusionner au vert. Vérifier ensuite que #23502 et #23503 sont fermées.
1. **#23539** (passerelle : une fin d'un appelé déjà joint, avant la réponse SDP, n'est plus « manquée »). Elle comporte une `décision-produit` entre `rejected` et `ended`. Ensuite **#23540** (Android, adieu en bande).
2. #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`), #23393 (web), #22400 (Android).
3. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 125 — 2026-12-12 (collision : le lot a cédé)

- **Base** : `origin/dev` @ `5b2384cfa`. La PR du cycle 124 (#23551) est fusionnée ; #23502 et #23503 sont fermées.
- **Objectif** : **#23539**, passerelle. Une fin envoyée par un appelé qui a déjà rejoint, avant la réponse SDP et sans raison, ne doit plus être classée `missed`.
- **Collision** :
  - `lot-libre.mjs` rendait LIBRE à 11:20 UTC. Le squelette a été poussé et le lot réservé par commentaire sur l'issue.
  - Une autre session (`claude/exciting-planck-3sw51f`) a livré la même issue en parallèle : commit `bd8e23504` (12:01), PR #23560 fusionnée à 12:23 (`61f0e6e1c`).
  - Elle range ce cas en **`ended`** par la loi `services/calls/preAnswerPickup.ts`. La branche de ce cycle le rangeait en `rejected`.
  - `dev` fait foi : la PR #23557 est **fermée sans fusion**, et la branche est ramenée à `dev`, journal excepté.
- **Ce que la branche fermée avait établi** (commits `939815980`, `b447c49ab`, `6746cb47f`, `a68c31f27`, consultables dans #23557) :
  - QA (`qa-regression`) : table d'équivalence sur 84 cas, 12 mutations toutes tuées.
  - Le témoin de bout en bout « `handleMissedCall` appelé 0 fois », qui monte le vrai `CallEventsHandler` sur le vrai `CallService`.
  - La borne « appel direct seulement » (réserve QA R1), que #23560 porte aussi par `isDirectCall`.
- **Suivi ouvert, toujours valable contre la loi de `dev`** : **#23556**. `leaveCall` et `forceEndCall` n'appliquent pas `preAnswerPickup` (« lue par `endCall` et par rien d'autre »).
- **Leçon de protocole** : un commentaire de réservation sur l'issue n'arrête pas une session qui ne relit pas l'issue. `lot-libre.mjs` ne voit qu'une PR ouverte ou un titre, et la PR de ce cycle n'a été ouverte qu'à 11:55. Il faut ouvrir la PR en **brouillon dès le squelette**, pour que `Closes #n` la rende visible à `lot-libre.mjs`.
- **CI** : la CI des PR est gelée (`PR_CI_GEL`). Le dispatch `ci.yml` 48971264505 a été annulé à la fermeture de la PR.
- **Agents** : 3 (APPEL, QA, relance APPEL). Le travail est perdu par collision.

### Cycle suivant : par où reprendre

0. Relire `lot-libre.mjs` **et** ouvrir la PR en brouillon dès le premier commit.
1. **#23556** (passerelle : `leaveCall` et `forceEndCall` passent par `preAnswerPickup`), puis **#23540** (Android : adieu en bande).
2. #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`), #23393 (web), #22400 (Android).
3. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 126 — 2026-12-12 (deuxième collision : le lot s'est réduit à ce que `dev` ne portait pas)

- **Base** : `origin/dev` @ `84815e32a`, puis `dev` @ `3fd280019` et suivants, fusionnée dans la branche. **Branche** : `claude/determined-volta-yw3479`, PR #23567, ouverte en brouillon dès le squelette, comme le cycle 125 le demandait.
- **Objectif** : **#23556** : `leaveCall` applique la loi du décroché comme `endCall`, et `forceEndCall` est instruit.
- **Collision** :
  - Le relevé était libre à 14:30 UTC, le squelette a été poussé et la PR brouillon ouverte.
  - Une autre session a fusionné **#23559** à 15:13 (`3fd280019`). `preAnswerEndOutcome` y décide la fin pré-réponse pour les deux verbes, avec une loi plus large : la preuve de décroché vaut aussi pour une fin qui porte une raison, et « un manque est une PAIRE ».
  - Elle ne référençait pas #23556, donc `lot-libre.mjs` ne pouvait pas la voir.
  - `dev` fait foi : son implémentation est gardée telle quelle, et le correctif de cette branche (`bdb50f08b`, `callEndVerdict`) est abandonné à la fusion.
- **Livré par la PR, sur la loi de `dev`** :
  - Doc-comment « QUI LIT CETTE LOI » de `preAnswerPickup.ts` : la branche idempotente de `leaveCall`, `forceEndOrphanedCallSession` et le ramasseur de `CallCleanupService` gardent `missed`, faute de ligne vivante ou de rapporteur. C'est le second critère de #23556.
  - Témoins (`CallService.leavePreAnswerPickup-23556.test.ts`) : parité `call:leave` / `call:end`, initiateur, groupe, branche idempotente, force-end orphelin.
  - Témoin de bout en bout sur le vrai `CallEventsHandler` (`CallEventsHandler-leave-preAnswerPickup-23556.test.ts`, QA) : `call:leave` d'un appelé qui a décroché, puis `handleMissedCall` appelé 0 fois ; avec un contrôle positif pour l'initiateur.
  - Deux témoins de la branche contredisaient la loi de `dev` : `connectionLost` après décroché, et la paire `failed`. Ils ont été retirés : c'est `dev` qui tranche, et #23559 a ses propres témoins.
- **Tests** :
  - Rouge du correctif abandonné, lu par l'orchestrateur : 3 rouges sur 8.
  - Arbre fusionné : `--testPathPatterns='[Cc]all'` donne **208 suites / 2 340 témoins verts** ; `tsc --noEmit` donne 0.
- **QA** (`qa-regression`, sur le correctif abandonné) : favorable avec réserves, 12 mutations, 11 tuées et 1 tuée par un témoin ajouté. Réserves :
  - **R1** (l'exclusion d'un appelé suit le rôle de la ligne qui PART) et **R2** (`reporterHoldsLiveRow` en dur) : commentées sur **#23558** (symétrie), qui reçoit le milestone et le label `appels`.
  - **#23568** est ouverte : une fin REST classée `missed` n'appelle pas `handleMissedCall`.
- **Leçon de protocole** : une PR brouillon avec `Closes #n` n'arrête qu'une session qui cherche CE numéro. Une issue voisine (#23559) peut livrer la même ligne de code. Avant d'écrire, il faut relire aussi `git log origin/dev` sur les fichiers visés, et le refaire juste avant la QA.
- **Agents** : 2 (APPEL, QA). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Lire la CI de #23567 et la fusionner au vert. Vérifier ensuite que #23556 est fermée.
1. **#23558** (symétrie, avec R1/R2), **#23568** (REST et appel manqué), **#23540** (Android : adieu en bande). Vérifier d'abord #23569 et #23570, ouverts par #23559 sur le même terrain.
2. #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`), #23393 (web), #22400 (Android).
3. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 127 — 2026-12-12 (troisième collision ; lot basculé sur #23540)

- **Base** : `origin/dev` @ `a7530cdc1`, puis `dev` @ `f63fa7616` (`59a3357c0`) et `f60d9c6ab` (`97ded3857`) fusionnées dans la branche. Aucun commit de `dev` ne touche `apps/android`. **Branche** : `claude/determined-volta-s0fqae`, PR **#23581** (brouillon dès le squelette).
- **Collision sur #23568** :
  - Le lot visé était #23568, une fin REST `missed` qui doit notifier. `lot-libre.mjs` rendait LIBRE à 17:35.
  - Une autre session l'a livré et fusionné à 17:39 (`98bab23c6`, PR #23582), avec un pont `CallService.setMissedCallNotifier`.
  - Notre version, qui unifiait les cinq sites socket dans `services/calls/missedCallAfterEnd.ts` (6 témoins, rouge `802bf4fdf` à 3/6), est cédée et n'a pas été poussée. Elle reste dans un `git stash` local qui disparaît avec le conteneur.
  - L'écart restant (deux producteurs, condition recopiée sur cinq sites socket, +67 lignes dans `CallService.ts` hors budget) est suivi par **#23583**.
- **Objectif livré** : **#23540** (Android).
  - `decline()` en Connected et en Reconnecting envoie l'adieu en bande, comme iOS `endCall()`.
  - `hangUp()` et `decline()` n'envoient plus l'adieu en groupe mesh (avant, `hangUp()` l'envoyait), ni sur un appel terminé ou en sonnerie entrante.
  - Le site unique est `CallViewModel.sayByeInBand()`. Les raisons de `call:end` de #23503 sont inchangées. `CallViewModel.kt` passe à 1 011 lignes.
- **Tests** (`android.yml` en dispatch) :
  - Rouge `c74cf2ded`, run 49005869617 : `1662 tests completed, 3 failed`, les 3 témoins #23540. L'orchestrateur l'a lu dans le journal du job.
  - Vert `9aef22a1f`, run 49009867495 : success.
  - Témoins QA `5160b7bfc`, run 49014452120 : success, vérifié.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - Deux mutations survivaient : `isActive` retiré, et l'adieu déplacé après le démontage. Elles ont été exécutées (runs 49014454597 et 49014457361) et tuées par les deux témoins ajoutés.
  - Rétrocompatibilité : en groupe, la passerelle diffuse `call:participant-left`, donc les pairs iOS, web et Android aboutissent au même état sans le `bye`.
  - Réserves : R1, `dev` non fusionnée, levée par `97ded3857`. R2, « groupe » se lit par la conversation sur iOS et par la preuve d'un tiers sur Android : **#23611**.
- **Ménage à faire à la main** (le proxy refuse la suppression) : les branches `qa/cycle127-isactive-retire` et `qa/cycle127-adieu-apres-demontage`, qui portent des mutantes.
- **Leçon** : trois collisions en trois cycles sur la passerelle d'appel, toutes avec la même session parallèle (`exciting-planck-*`), qui livre en moins de 30 minutes. Sur la passerelle, il faut relire `git log origin/dev` sur les fichiers visés **juste avant de déléguer**, puis préférer les lots Android, web ou iOS, que cette session ne prend pas.
- **Agents** : 3 (APPEL passerelle, cédé ; APPEL Android ; QA). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Lire la CI de #23581 et vérifier la fusion, puis la fermeture de #23540.
1. **#23611** (Android : groupe par la conversation), puis #23393 (web), #22400 (Android) et #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`).
2. Passerelle, seulement après relecture de `git log origin/dev` : #23583, #23558 et #23569.
3. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 128 — 2026-12-12 (#23611 livré : Android se tait en conversation de groupe, comme iOS)

- **Base** : `origin/dev` @ `02593b7dd`, puis `dev` fusionnée dans la branche (`c4a097c32`, et de nouveau avant fusion). **Branche** : `claude/determined-volta-8mlova`, PR **#23614**, ouverte en brouillon dès le squelette. `lot-libre.mjs` donnait LIBRE à 20:35 UTC, et aucune collision n'a eu lieu.
- **Objectif** : **#23611**. Dans une conversation de groupe où l'appel ne réunit encore que deux personnes, Android n'envoie plus l'adieu en bande (`bye`), comme iOS (`CallManager+Hangup.swift:122`).
- **Livré** :
  - `GroupCallMesh` retient la réponse de la sonde existante `readNamesOfKnownGroup()` dans `inGroupConversation`, sous trois gardes : appel courant, conversation courante, et sonde précédente annulée. Le démontage la remet à zéro, et `moveToConversation` relance la sonde sur la conversation d'arrivée.
  - Une propriété est exposée : `isKnownGroupConversation = isGroup || inGroupConversation`.
  - `sayByeInBand()` la lit. Une seule ligne change dans `CallViewModel.kt`, qui reste à 1 011 lignes.
  - La sémantique de `isGroup` (preuve par un tiers : routage, chiens de garde, échantillonnage) est **inchangée**. Aligner ces chemins sur iOS est une bascule à part.
- **Tests** (`android.yml` en dispatch) :
  - Rouge `64b5460cc`, run 49023239993 : `1674 tests completed, 6 failed`. Les 6 rouges sont tous des témoins #23611, ce que l'orchestrateur a lu dans le journal.
  - Vert `74343037d`, run 49027052760 : success.
  - Arbre fusionné avec `dev` plus le témoin QA (`1d1b464fb`), run 49029081117 : success, vérifié.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - 7 mutations : 5 tuées, 1 quasi équivalente (`boundCall`, couverte par la garde de conversation), 1 qui survivait (relecture forcée des noms dans la sonde). Cette dernière a été tuée par `GroupCallMeshKnownGroupMoveTest` : run 49029098885, `1676 tests completed, 1 failed`, sur la branche jetable `qa/cycle128-mutation-probe-reread`, **à supprimer à la main** car le proxy le refuse.
  - Rétrocompatibilité : la passerelle diffuse `call:participant-left` pour un `call:end` en groupe (`willContinueAsGroupLeave`), donc le fil ne change pas.
  - Réserves :
    - **#23632** (R1) : fenêtre avant la réponse de la sonde. Le type de conversation doit être connu dès la sonnerie.
    - **#23633** (R2) : un appel déplacé d'un groupe vers une conversation directe reste « groupe ».
- **Agents** : 2 (APPEL Android, QA). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23614 et la fermeture de #23611. Supprimer à la main les branches `qa/cycle128-mutation-probe-reread`, `qa/cycle127-isactive-retire` et `qa/cycle127-adieu-apres-demontage`.
1. **#23632** (Android : groupe connu dès la sonnerie), **#22400** (Android : session fermée après un départ pendant la numérotation), puis #23633.
2. #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`).
3. Passerelle, seulement après relecture de `git log origin/dev` : #23583, #23558, #23569.
4. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 129 — 2026-12-12/13 (#22400 livré : Android ferme la session serveur d'un appel quitté pendant la numérotation)

- **Base** : `origin/dev` @ `516bfb38d`, puis `dev` fusionnée dans la branche (`3ed3c6779`, puis `2a67a5835` avant la fusion ; aucun de ces commits ne touche `apps/android`). **Branche** : `claude/determined-volta-yhxh08`, PR **#23666**. `lot-libre.mjs` donnait LIBRE à 23:40 UTC, et aucune collision n'a eu lieu.
- **Chemin établi** : `CallViewModel` est porté par l'activité (`ChatDestination.kt:133`, `CallNavGraph.kt`). Quand l'activité finit pendant la numérotation, `onCleared` est appelé. `ViewModel.clear()` annule `viewModelScope` avant cet appel, donc la coroutine de `startOutgoing` meurt : l'accusé de `call:initiate` n'est plus lu et aucun `call:end` ne part.
- **Livré** :
  - `CallInitiateFlights` (nouveau fichier, environ 45 lignes) lance `emitInitiate` dans `CallEndReconciler.survivor`, une portée singleton sur `Main.immediate`. Un vol ne quitte la liste qu'une fois son accusé lu par l'écran.
  - `onCleared` appelle `handOff()`, qui ferme par `CallEndReconciler.end` (idempotent) chaque appel qu'un accusé Success tardif ouvre. C'est le jumeau de `settleOwedJoinEnds` côté `call:join`.
  - Aucun changement de protocole. `CallViewModel.kt` passe à 1 016 lignes.
- **Tests** (`android.yml` en dispatch) :
  - Rouge `66ab0a4cc`, run 49041084245 : `1681 tests completed, 3 failed`, les 3 nouveaux témoins de `CallViewModelLateInitiateAckTest`.
  - Vert `6cf6767c1`, run 49043519872 : success, vérifié par l'orchestrateur.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - 5 mutations, toutes tuées : `handOff` retiré, retrait du vol avant l'`await`, vol gardé après l'accusé, vol dans `viewModelScope`, fin émise sur un non-Success. Runs 49048048917 à 49048059348.
  - Passerelle relue : un `call:end` de l'initiateur en `initiated` ou `ringing` est accepté, classé `missed` et idempotent (284 témoins locaux verts).
  - R1 (le vol retenait l'écran par `signalManager`) et R2 (contrat de thread non écrit) sont soldées par l'orchestrateur, dans le commit `refactor` du lot.
- **Ménage à faire à la main** (le proxy refuse la suppression) : les six branches `qa/cycle129-*` (`revert`, `no-handoff`, `unregister-before-await`, `keep-after-ack`, `flight-in-vm-scope`, `end-on-non-success`). Restent aussi celles des cycles 127 et 128.
- **Agents** : 2 (APPEL Android, QA). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23666 et la fermeture de #22400.
1. **#23632** (Android : groupe connu dès la sonnerie), puis #23633.
2. Vérifier si iOS et le web ferment l'appel quand l'écran est détruit avant l'accusé de `call:initiate`. Ouvrir une issue s'il manque quelque chose. Puis #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`).
3. Passerelle, seulement après relecture de `git log origin/dev` : #23583, #23558, #23569.
4. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 130 — 2026-12-13 (#23632 livré : Android sait dès la sonnerie que sa conversation est de groupe)

- **Base** : `origin/dev` @ `fe8f56b1c` (fusion de #23666), puis `dev` fusionnée dans la branche (`48f9a6c89`, et de nouveau avant fusion). **Branche** : `claude/determined-volta-acfqr9`, PR **#23707**. `lot-libre.mjs` donnait LIBRE à 02:40 UTC. Le cycle a débordé ses 3 h, à cause de six runs `android.yml` de 30 à 60 min.
- **Vérifié en ouverture** : #23666 est fusionnée (`fe8f56b1c`) et #22400 est fermée.
- **Investigation (point 2 du cycle 129)** : iOS et le web ferment bien la session serveur quand l'accusé de `call:initiate` arrive après la destruction de l'écran. Il n'y a pas d'issue à ouvrir.
  - **iOS** : `CallOutgoingDial.swift:274-280`, puis `emitCallEndReliably`.
  - **Web** : `engine.ts:732-736`, témoin `engine-hangup-before-ack.test.ts`.
  - **Cas limite commun aux trois plateformes** : le process tué (fermeture forcée, onglet fermé). Le serveur ne compte alors que sur la déconnexion du socket.
- **Livré** :
  - **D'où vient l'information** :
    - par le socket : `call:initiated`, puis `WaitingCall` ;
    - par le push : un extra `EXTRA_IS_GROUP_CONVERSATION`, signé par `LaunchIntentProof` et retiré par `InboundIntentGate` ;
    - depuis le fil : `ChatCallRequest.of(HeaderCallEntry)`, puis `CallRoute.forChat`.
  - **Le trajet** : `CallConfig.isGroupConversation` passe par la route (argument `group`, ajouté seulement s'il vaut vrai) jusqu'à `GroupCallMesh.bind`. Le maillage déclare alors le groupe sans attendre la sonde. La sonde reste le repli quand le champ manque, et un « non » de sa part ne défait pas la déclaration.
  - **La loi unique** : `GroupCallEvidence.declaredGroupConversation(type, isGroup)`. Le type fait foi quand il est servi (`direct` et `dm` sont des 1:1) ; sinon c'est `isGroup` qui décide.
  - **La lecture de la route** : `CallRoute.config(Bundle)` est extraite et testée.
  - **Ce qui ne change pas** : `isGroup` (la preuve par un tiers), le protocole et la passerelle. `CallViewModel.kt` : 1 019 lignes.
- **Tests** (`android.yml` en dispatch) :
  - **Rouges du lot initial** :
    - `d1018b4f3`, run 49057527303 : `1451 tests completed, 10 failed` (`:app`) ;
    - `32bae2b1d`, run 49066840224 : `1691 tests completed, 6 failed` (`:feature:calls`).
  - **Vert du lot initial** : `a5617f1b1`, run 49069785393.
  - **Rouges des réserves QA** :
    - `12eeb3052`, run 49073050131 : `1456 tests completed, 4 failed` ;
    - `2f317b724`, run 49075589773 : `2802 tests completed, 2 failed`.
  - **Vert final** : `232398727`, run 49078355211. L'orchestrateur a vérifié les conclusions et les lignes de log.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - 5 mutations sur 7 étaient tuées. Les 2 qui survivaient (câblage du fil, lecture de `GROUP_ARG` par le NavGraph) sont désormais tuées par des témoins ajoutés.
  - **Défaut trouvé** : un 1:1 de type hérité `dm` était déclaré groupe et perdait son `bye`. Il est corrigé avant la fusion.
- **Limites connues** :
  - Les rouges de `:core:model` n'ont pas été vus en CI, parce que Gradle s'arrête au premier module rouge (**#23710**).
  - L'invité d'un duo (#8433 : `conversationType=direct`, `isGroup=true`) n'est pas déclaré groupe à la sonnerie. Il retombe sur la preuve par un tiers, comme avant le lot.
- **Issues ouvertes** :
  - **#23708** : les appels sortants hors fil (journal, contacts, profil, lien, rejoindre) ne portent pas le type.
  - **#23709** : la sonnerie n'affiche pas encore `conversationTitle`.
  - **#23710** : `android.yml` en `--continue`.
- **Agents** : 4 (APPEL Android, relancé une fois pour les réserves QA ; Explore pour l'investigation iOS et web ; QA). L'intégration a été faite par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23707 et la fermeture de #23632.
1. **#23633** (Android : un appel déplacé vers une conversation directe), puis #23708 et #23709.
2. #23710 (preuve du rouge multi-module en un seul run), utile à tous les lots Android.
3. #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`).
4. Passerelle, seulement après relecture de `git log origin/dev` : #23583, #23558, #23569.
5. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 130 — 2026-12-13 (quatrième collision : #23632 livré en parallèle, lot cédé)

- **Base** : `origin/dev` @ `31f0ff8e6`. **Branche** : `claude/determined-volta-x7ebhi` (aucune PR).
- **Objectif** : **#23632**, Android connaît le type « groupe » de la conversation dès la sonnerie.
- **Collision** :
  - `lot-libre.mjs 23632` rendait LIBRE à 05:35 UTC.
  - Une autre session (`claude/determined-volta-acfqr9`, PR **#23707**) a commencé à 05:04, ouvert sa PR à 05:39 et fusionné à 08:22. #23632 est fermée.
  - Notre branche a été poussée sans PR brouillon. Le conflit n'a été vu qu'à la fusion de `dev`. Lot cédé : `merge --abort`, aucune PR, run 49091413594 annulé.
  - Le livré sur `dev` couvre plus large que notre version : argument de route `group`, appel sortant depuis le fil (`ChatCallRequest`), chemin push à froid (`EXTRA_IS_GROUP_CONVERSATION`, `LaunchIntentProof`), et `dm` traité comme non-groupe.
- **Rouges prouvés sur la branche cédée** (non fusionnée) :
  - run 49072666902 (`:app`) : 3/1441 ;
  - run 49075022865 (`:core:model`) : 3/20844 ;
  - run 49088844372 (`:feature:calls`) : 6/1690.
  - Tous rougissent par assertion. Les témoins « move » et « teardown » de `GroupCallMeshKnownGroupHintTest` (commit `ddc785fff`, branche écrasée par le journal) n'existent pas sur `dev`, à confronter avec `GroupCallMeshDeclaredGroupTest` dans un lot séparé si le besoin est avéré.
- **Leçons** :
  1. Un relevé LIBRE ne vaut qu'à son instant. Il faut ouvrir la PR brouillon dans les quinze minutes : la session parallèle avait commencé 31 minutes avant le relevé, mais n'avait encore rien qui la réclame.
  2. Une sonde de test `NonCancellable` jamais complétée fige `runTest` dès qu'une assertion lève. Deux runs Android ont été perdus ainsi (49077386772, 49080838776).
- **Agents** : 1 (APPEL Android). Pas de QA ni d'intégration, puisque rien n'a été livré.

### Cycle suivant : par où reprendre

0. Supprimer à la main les branches mortes `qa/cycle127-*`, `qa/cycle128-*` et `qa/cycle129-*` (le proxy refuse la suppression).
1. **#23633** (Android : appel déplacé vers une conversation directe), mais d'abord `lot-libre.mjs`, **puis PR brouillon immédiate**, et relecture de `git log origin/dev -- apps/android/feature/calls` juste avant de déléguer.
2. Vérifier si iOS et le web ferment l'appel quand l'écran est détruit avant l'accusé de `call:initiate`, puis #23377 (iOS, coordination avec `apps/ios/tasks/routine-appels.md`).
3. Passerelle, seulement après relecture de `git log origin/dev` : #23558, #23569.
4. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 131 — 2026-12-13 (#23633 et #23728 : un appel déplacé par la passerelle est un groupe connu dès le mouvement, comme iOS)

- **Base** : `origin/dev` @ `ab743ca1b`. `dev` a été fusionnée dans la branche (`88c499a9b`). **Branche** : `claude/determined-volta-wcznbw`. `lot-libre.mjs 23633` donnait LIBRE à 08:40 UTC.
- **Vérifié en ouverture** : #23707 est fusionnée (`c7741d288`) et #23632 est fermée.
- **Sémantique tranchée par la QA, puis vérifiée par l'orchestrateur** :
  - **Ce que disait l'issue** : « iOS relit la conversation courante ». C'est vrai pour la LECTURE, mais `GroupCallMeshCoordinator.adoptCallConversation` appelle `markGroupConversation` AVANT de changer de conversation : sur iOS, l'appel ne cesse jamais d'être de groupe.
  - **Ce que dit le contrat** : `call:conversation-changed` porte `conversationType: 'group'` en littéral, et la passerelle ne déplace un appel que depuis un tête-à-tête.
  - **Le premier jet abandonné** : il remettait à faux au mouvement (vert en CI, run 49095053749). Il éloignait Android d'iOS (groupe → groupe, groupe → directe), et la QA a rendu un verdict DÉFAVORABLE. Il n'est pas livré.
- **Livré** :
  - `GroupCallMesh.moveToConversation` déclare le groupe (`declareGroupConversation()`). Les noms de la conversation d'arrivée se lisent une seule fois, dès le mouvement, comme le `syncWithHost` d'iOS. La sonde continue de courir ; un « non » de sa part ne dédit rien.
  - C'est ce qui ferme la fenêtre de #23728 : un raccroché avant la réponse de la sonde n'envoie plus de `bye` in-band.
  - **Ce qui ne change pas** : la preuve par un tiers (`isGroup`), le protocole et la passerelle.
  - `conversationType` n'est pas encore lu côté Android : `CallConversationSwitch.switched` le perd. La déclaration est donc inconditionnelle, comme sur iOS.
- **Tests** (`android.yml` en dispatch) :
  - **Rouge** `aeb1bc51c`, run 49097922105 : `1697 tests completed, 5 failed`, les 5 témoins de la règle.
  - **Fix** `ef0d03f8f`, run 49099764375 : `1697 tests completed, 1 failed`. Un témoin de #19650 attendait « aucune lecture au mouvement » ; il a été inversé, avec la même assertion d'unicité après la preuve.
  - **Vert** `9257a8557`, run 49100707097 : success, vérifié par l'orchestrateur.
- **Agents** : 4 (APPEL Android et sa relance, QA, QA finale). L'intégration a été faite par l'orchestrateur.
- **Leçon** : une prémisse « iso iOS » écrite dans une issue se vérifie dans le code iOS avant de coder. Ici elle décrivait la lecture et omettait l'écriture qui la précède.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 131 et la fermeture de #23633 et #23728.
1. #23708 (rappels hors fil), puis #23709 (le titre du groupe à la sonnerie).
2. #23710 (`android.yml` en `--continue`).
3. #23377 (iOS : coordination avec `apps/ios/tasks/routine-appels.md`).
4. Passerelle, seulement après relecture de `git log origin/dev` : #23583, #23558, #23569.
5. #16615 (attend le porteur), puis #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 132 — 2026-12-13 (#23708 : le rappel depuis le journal Android porte le type de groupe — livré, mais dormant)

- **Base** : `origin/dev` @ `a43274fde`. **Branche** : `claude/determined-volta-tauvk1`. **PR** : #23732, fusionnée dans `77daa96034` à 12:24 UTC.
- `lot-libre.mjs 23708` rendait LIBRE à 11:35 UTC. La PR brouillon a été ouverte aussitôt, conformément à la leçon du cycle 130, et aucune collision n'a eu lieu.
- **Livré** : `CallRoute.redial` passe `isGroupConversation = GroupCallEvidence.fromConversationType(record.conversationType)`. Un rappel 1:1 (`direct`, `dm`, type vide) garde exactement la route d'avant.
- **Tests** (`android.yml` en dispatch) :
  - **rouge** sur `007ac0217`, run 49104664815 : `1459 tests completed, 2 failed, 1 skipped`, deux témoins #23708 en échec par assertion ;
  - un commit intermédiaire, `8cdc439de`, ne compilait pas : la fonction est dans `GroupCallEvidence`, pas dans `GroupSignalRouting` ;
  - **vert** sur `47267dea1`, run 49107171775 : success.
  - L'orchestrateur a vérifié les deux runs dans les logs.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - **Réserve majeure** : la branche groupe est INATTEIGNABLE. Le journal n'offre « Rappeler » que si la ligne porte un `peer`, et la passerelle ne pose `peer` que pour `direct` (`callHistoryList.ts:314`). iOS fait de même. Vérifié par l'orchestrateur.
  - Suites : **#23745** (rejoindre depuis le fil un appel de groupe en cours, le vrai manque atteignable : `ChatDestination.kt:88` appelle `CallRoute.incoming` sans le type) et **#23746** (`décision-produit` : faut-il offrir le rappel de groupe depuis le journal ?).
- **Écart de procédure** :
  - La PR a été marquée prête puis fusionnée par l'automatisation de `dev` AVANT le verdict QA. Elle a été remise en brouillon une fois, puis repassée prête par l'agent APPEL pour obtenir la CI de PR, qui est sautée tant que la PR est en brouillon.
  - La branche ne contenait pas la tête de `dev` au moment de la fusion (#18654). Aucun effet sur les chemins touchés (0 ligne de diff). Le run `android.yml` sur `77daa96034` (49109163967) était encore en file à la clôture.
- **Leçons** :
  1. Une prémisse d'issue (« le rappel du journal ») se vérifie aussi par ATTEIGNABILITÉ : chercher la garde d'interface et ce que le serveur sert avant de coder.
  2. Avec l'auto-fusion de `dev`, la QA doit passer AVANT que la PR quitte l'état brouillon. La CI se prouve par le dispatch d'`android.yml`, qui tourne aussi en brouillon.
- **Agents** : 2 (APPEL Android, QA). L'intégration a été faite par l'automatisation de `dev`.

### Cycle suivant : par où reprendre

0. Lire le verdict du run 49109163967 (`android.yml` sur `77daa96034`).
1. **#23745** (rejoindre un appel de groupe depuis le fil). Lancer `lot-libre.mjs`, ouvrir la PR brouillon, et ne la passer prête qu'après la QA.
2. #23709 (le titre du groupe à la sonnerie), puis #23710 (`android.yml` en `--continue`).
3. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).
4. Passerelle, après relecture de `git log origin/dev` : #23583, #23558, #23569.
5. #23746 et #16615 attendent le porteur. Ensuite : #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 133 — 2026-12-13 (#23745 : rejoindre depuis le fil Android un appel de groupe le déclare groupe)

- **Base** : `origin/dev` @ `3643e4b79`. **Branche** : `claude/determined-volta-n1oh62`. `lot-libre.mjs 23745` rendait LIBRE à 14:40 UTC.
- Vérifié en ouverture : le run `android.yml` 49109163967 sur `77daa96034` (PR #23732) est vert.
- **PR** : #23761 (brouillon ouvert à la réservation, passée prête après la QA). `dev` contenue : `856393f47`.
- **Livré** :
  - `ChatRejoinRequest.of(callEntry, session, peerName)` délègue à `ChatCallRequest.of`, la règle unique du fil (#23632, `callee == Conversation`), la même qu'iOS (`ConversationHeaderCallButton.swift:42`, puis `markGroupConversation` à la ligne 142).
  - `CallRoute.rejoinFromChat` appelle `incoming(autoAnswer = true, isGroupConversation)`. Un rejoint 1:1 rend exactement la route d'avant (témoin en `isEqualTo`).
  - La signature de `ChatScreen.onRejoinCall` devient `(ChatRejoinRequest) -> Unit`. Elle n'a qu'un site, `ChatDestination`. `ChatNavigationActions` est inchangé.
- **Tests** (`android.yml` en dispatch) :
  - **rouge** `43ac1424d`, run 49122499157 : `1461 tests completed, 1 failed, 1 skipped` (`:app`), par assertion (`expected to contain: &group=true`). Le rouge de `ChatRejoinRequestTest` (`:feature:chat`) est déduit du squelette et n'a pas été observé : Gradle s'arrête au premier module rouge (#23710).
  - **vert** `d8500a764`, run 49124853310 : success, vérifié par l'orchestrateur.
- **QA** (`qa-regression`) : **favorable avec réserves**. Atteignabilité vérifiée : la pastille « Rejoindre » s'affiche dans un groupe ou un public. Les témoins tuent l'oubli du drapeau dans la route et dans la requête. Le critère de l'issue citait `GroupCallEvidence` ; le lot lit `HeaderCallEntry.callee`, qui donne le même verdict sur les seuls types porteurs d'une entrée (`dm` et les types inconnus n'ont pas de pastille).
- **Issues ouvertes** : **#23769** (aucun témoin ne tient le câblage de `callEntry` dans `ChatScreen`, ni pour le rejoint ni pour le lancement), **#23770** (la liste Android n'offre jamais « Rejoindre », code mort).
- **Écart iOS restant** : iOS tient aussi pour groupe un duo élargi par invitation (`othersStillIn > 1`, #19238) ; Android retombe sur la sonde dans ce cas.
- **Agents** : 2 (APPEL Android, QA). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23761 et la fermeture de #23745.
1. #23709 (le titre du groupe à la sonnerie), puis #23769 et #23770.
2. #23710 (`android.yml` en `--continue`) : deux cycles de suite ont perdu l'observation d'un rouge multi-module.
3. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).
4. Passerelle, après relecture de `git log origin/dev` : #23583, #23558, #23569.
5. #23746 et #16615 attendent le porteur. Ensuite : #22175, #22176, #22178, #22078 (avec #21466), #21628 et #16681.

## Cycle 134 — 2026-12-13 (#23709 : la sonnerie Android d'un groupe dit le nom du groupe)

- **Base** : `origin/dev` @ `684f462e2`, avec `24f2a8297d` fusionnée avant la PR (aucun de ses 17 commits ne touche `apps/android`). **Branche** : `claude/determined-volta-wkqgxq`. `lot-libre.mjs 23709` rendait LIBRE à 17:40 UTC.
- Vérifié en ouverture : #23761 est fusionnée (15:51 UTC) et #23745 est fermée.
- **Livré** :
  - `CallInitiatedPayload.conversationTitle` (optionnel) est lu. `WaitingCall.groupTitle` ne le garde que pour un groupe déclaré (`GroupCallEvidence.declaredGroupConversation`), sans espaces autour et non vide.
  - `CallRoute.incoming(groupTitle=)` ajoute `&groupTitle=` pour un groupe titré seulement. L'argument de navigation est nullable, et `reopen()` ainsi que le remplacement par l'appel en attente le gardent.
  - `CallPresenter.groupNameOf` l'expose en `CallUiState.groupName`. L'écran entrant (audio et vidéo) affiche qui appelle, puis le groupe sur une seconde ligne, et TalkBack annonce « type, Alice, Design Team ». Le lot n'ajoute aucune chaîne.
  - Comme iOS (`IncomingCallView.swift:44-46`), le titre de la sonnerie reste le nom de qui appelle. iOS consigne le titre du groupe par `markGroupConversation(title:)` (`GroupCallMeshCoordinator.swift:198-205`).
- **Tests** (`android.yml` en dispatch) :
  - **rouge** `b3420911e2`, run 49142084150 : `:app:testDebugUnitTest` 1466 tests, 3 échecs, tous dans `CallRouteGroupTitleTest` (`expected: Design & Co / Team, but was: null`). Les rouges de `WaitingCallGroupTitleTest` (`:core:model`) et de `IncomingCallGroupNameTest` (`:feature:calls`) sont déduits et n'ont pas été observés, parce que Gradle s'arrête au premier module rouge (#23710, troisième cycle). Le run avait aussi un rouge instable sans rapport, `sdk-ui MeeshyVideoViewerComposeTest`.
  - **vert** `95f0bc87c8`, run 49145222193 : success, vérifié par l'orchestrateur.
- **QA** (`qa-regression`) : **favorable avec réserves**. Aucun titre n'apparaît sur un appel en tête-à-tête (trois filtres indépendants, chacun tenu par un témoin). Une passerelle ancienne donne une route identique à l'octet près. Le chemin `invitedBy` ne montre le titre qu'à une personne déjà admise dans le groupe.
- **Issues ouvertes** : **#23798** (le push d'appel ne porte pas `conversationTitle`, donc la sonnerie réveillée par FCM ne dit pas le groupe ; il faut la passerelle puis Android), **#23799** (double `Uri.decode` dans `CallRoute.config(Bundle)` : défaut hérité, que ce lot étend au titre), **#23800** (aucun témoin Compose ne garde la ligne du groupe ni l'annonce).
- **Écarts restants** : la bannière d'appel en attente et le nom Telecom gardent le seul nom de qui appelle, comme iOS à la sonnerie. Le titre de la sonnerie n'alimente pas encore le « titre connu du groupe » de l'en-tête quand le principal part (iOS le fait par `markGroupConversation`).
- **Agents** : 2 (APPEL Android, QA). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 134 et la fermeture de #23709.
1. #23798 : passerelle (champ additif dans `call-incoming-push.ts`) puis Android.
2. #23710 (`android.yml` en `--continue`) : trois cycles de suite ont perdu l'observation d'un rouge multi-module. C'est désormais le levier le plus rentable.
3. #23799, #23800, #23769, #23770.
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`). Passerelle : #23583, #23558, #23569.
5. #23746 et #16615 attendent le porteur.

## Cycle 135 — 2026-12-13 (#23798 : la sonnerie Android réveillée par le push dit le nom du groupe)

- **Base** : `origin/dev` @ `c242ee4d1`. **Branche** : `claude/determined-volta-mgxpe3`. `lot-libre.mjs 23798` rendait LIBRE à 20:35 UTC.
- Vérifié en ouverture : #23801 (cycle 134) fusionnée à 19:36 UTC, #23709 fermée.
- **PR** : #23829 (brouillon à la réservation, passée prête après la QA). `dev` contenue : `22505552b`.
- **Livré** :
  - Passerelle : `buildIncomingCallPushes` ajoute la clé ADDITIVE `conversationTitle` au `data` des pushes Apple et FCM, pour un groupe déclaré (`conversationType` ≠ `direct`) seulement. Le titre est trimé, coupé à 80 points de code suivis de « … », et la clé est omise s'il est vide. `ringConversationFields(event)` le lit sur l'événement `call:initiated` lui-même, sur les deux portes (`call:initiate` et `call:invite-participant`). `CallEventsHandler.ts` perd une ligne (4074 → 4073).
  - Android : `IncomingCallPush.groupTitle` passe par la loi unique `GroupCallEvidence.declaredGroupTitle`, extraite de `WaitingCall`. Le titre suit l'extra `groupTitle` sur l'intent plein écran et sur l'intent « Répondre », il est signé par `LaunchIntentProof` (domaine `group-title`, seulement s'il est présent, donc les preuves sans titre restent valides) et retiré par `InboundIntentGate` d'un intent non prouvé. `launchExtras` le transmet à `LaunchRouter`, puis à `CallRoute.incoming(groupTitle=)`.
- **Tests** :
  - Passerelle : rouge observé `3 failed, 15 passed`, puis `2 failed, 10 passed` pour la borne ; vert `11 suites, 333 tests`. Sur l'arbre fusionné, la QA mesure `19 suites, 401 tests`, `tsc` 0, les cliquets de taille et `tsc-never-loaded` verts, et 13 mutations, toutes tuées.
  - Android : rouge run 49160852442 (`:core:model` rouge à la compilation, `:app` `1480 tests completed, 8 failed`), les deux modules observés. Vert run 49163825285 sur `1a051e1c0`, vérifié par l'orchestrateur.
  - Taille mesurée par la QA, dans le pire cas FCM : 2 520 octets pour une limite de 4 096.
- **QA** (`qa-regression`) : **favorable avec réserves**. Les réserves sont devenues les issues **#23842** (la notification CallStyle ne nomme pas encore le groupe) et **#23843** (le push coupe le titre à 80 caractères, la socket le sert entier). La troisième, le double décodage, est rattachée à #23799 par un commentaire.
- **Écart restant** : iOS (PushKit) et le service worker web ne lisent pas encore la clé `conversationTitle` du push d'appel.
- **Agents** : 3 (APPEL passerelle, relancé une fois pour la borne ; APPEL Android ; QA). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23829 et la fermeture de #23798.
1. #23842 (la notification nomme le groupe), puis #23799 (double décodage, qui touche maintenant aussi le titre venu du push).
2. #23710 (`android.yml` en `--continue`).
3. #23843, #23800, #23769, #23770.
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`), avec la lecture de `conversationTitle` dans le push VoIP. Passerelle : #23583, #23558, #23569.
5. #23746 et #16615 attendent le porteur.

## Cycle 136 — 2026-12-14 (#23842 : la notification d'appel Android nomme le groupe qui sonne)

- **Base** : `origin/dev` @ `708adc5ae`. **Branche** : `claude/determined-volta-vdblrs`. `lot-libre.mjs 23842` rendait LIBRE.
- Vérifié en ouverture : #23829 (cycle 135) fusionnée à 22:00 UTC, #23798 fermée.
- `dev` fusionnée dans la branche : `e1af238b5` (aucun fichier des `paths` d'`android.yml`, donc le vert de `5743ecd99` vaut aussi pour l'arbre fusionné).
- **Livré** :
  - `IncomingCallNotificationPresenter` ajoute `setSubText(groupTitle)` pour un groupe déclaré et titré.
  - Le titre reste le nom de qui appelle, comme iOS à la sonnerie.
  - Un tête-à-tête ou un groupe sans titre donne la même notification qu'avant.
  - Le lot n'ajoute aucune chaîne.
- **Tests** : `IncomingCallGroupTitleNotificationTest`, sous Robolectric aux API 28 et 34, avec trois cas.
  - **Rouge**, run 49179621456 (`dc27408e6`) : `1486 tests completed, 2 failed`, et seul le cas du groupe titré tombe.
  - **Vert**, run 49184377779 (`5743ecd99`) : success.
  - Les deux runs ont échoué une première fois avant de passer : la panne Maven de Robolectric a rendu 619 échecs, puis la relance des jobs a réussi. Le suivi est **#23866**.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - R1 : un groupe qui porte le même nom que l'appelant affiche ce nom deux fois. L'écran d'appel, lui, le masque. Suivi : **#23865**.
  - R2 : le rendu de CallStyle n'a pas été vu sur un appareil réel en API 31 et plus.
- **Agents** : 2 (APPEL Android, QA). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 136 et la fermeture de #23842.
1. #23799 (double `Uri.decode`), puis #23865.
2. #23710 (`android.yml` en `--continue`) et #23866 (cache Robolectric) : ce sont les deux leviers sur la fiabilité de la CI Android.
3. #23843, #23800, #23769, #23770.
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`), avec la lecture de `conversationTitle` dans le push VoIP. Passerelle : #23583, #23558, #23569.
5. #23746 et #16615 attendent le porteur.

## Cycle 137 — 2026-12-14 (#23799 : sur Android, un nom d'appelant ou de groupe contenant % s'affiche intact sur l'écran d'appel)

- **Base** : `origin/dev` @ `e06a2ca07`. **Branche** : `claude/determined-volta-nkzm0w`. `lot-libre.mjs 23799` rendait LIBRE.
- Vérifié en ouverture : #23867 (cycle 136) fusionnée, #23842 fermée.
- **PR** : #23888 (brouillon à la réservation, passée prête après la QA). `dev` contenue : `f25bf6370`.
- **Livré** :
  - `CallRoute.config(Bundle)` ne rappelle plus `Uri::decode` sur les cinq arguments texte (conversationId, peerName, callId, peerId, groupTitle). Navigation les a déjà décodés.
  - La construction des routes ne change pas : `Uri.encode` est appelé une seule fois, et une valeur simple donne la même route à l'octet près (témoin littéral).
  - Les témoins qui figeaient le double décodage ont été corrigés : `CallRouteGroupTitleTest` et `CallRouteGroupConversationTest`.
- **Tests** : `CallRouteNavigationDecodingTest` passe par un vrai `NavHostController` (avec `ComposeNavigator` et `createGraph` sur `CallRoute.PATTERN`) et une valeur hostile, `Promo %41 & co + a=b / c 🎉 مرحبا שלום %2F%`.
  - **Rouge** : `b02d3e9a9`, run 49199603673. La première tentative est tombée sur la panne Maven de Robolectric (#23866). La relance donne `1490 tests completed, 3 failed` par assertion.
  - **Vert** : `5970506f7` (run 49205272148), puis `34bb3003b` sur l'arbre fusionné (run 49208446356). Tous les jobs sont verts, y compris R8, ce que l'orchestrateur a vérifié.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - Les onze producteurs de routes d'appel ont été relus. Aucun ne comptait sur le double décodage.
  - Un back stack restauré se lit mieux qu'avant, pas moins bien.
  - La QA a ajouté un témoin : un nom ou un identifiant hostile (`&answer=true…`) n'injecte aucun argument de route.
  - R1 (la liste `navArgument` est recopiée dans le témoin) est suivie par **#23907**. R2 (une simulation de Navigation écrite à la main subsiste dans `CallRouteGroupConversationTest`) est mineure.
- **Issue ouverte** : **#23906**. `ChatViewModel` applique `URLDecoder` au brouillon que Navigation a déjà décodé. C'est le même défaut, et `+` y devient en plus une espace.
- **Agents** : 2 (APPEL Android, QA). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23888 et la fermeture de #23799.
1. #23865 (un groupe qui porte le même nom que l'appelant), puis #23906 et #23907.
2. #23710 (`android.yml` en `--continue`) et #23866 (cache Robolectric), qui ont encore coûté une relance ce cycle.
3. #23843, #23800, #23769, #23770.
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`), avec `conversationTitle` dans le push VoIP. Passerelle : #23583, #23558, #23569.
5. #23746 et #16615 attendent le porteur.

## Cycle 138 — 2026-12-14 (#23865 : la notification d'appel Android ne répète pas l'appelant sous un groupe qui porte son nom)

- **Base** : `origin/dev` @ `8676cb0c2`, avec `dev` refusionnée en `922a09295`. **Branche** : `claude/determined-volta-8e1soq`. `lot-libre.mjs 23865` rendait LIBRE.
- Vérifié en ouverture : #23888 (cycle 137) fusionnée à 04:19 UTC, #23799 fermée.
- **PR** : #23910.
- **Livré** :
  - Une seule loi, `GroupCallEvidence.shownGroupTitle(groupTitle, isGroupConversation, callerName)` (`core:model`), décide si le nom du groupe s'affiche sous celui de l'appelant.
  - L'écran d'appel (`CallPresenter.groupNameOf`) et la notification (`IncomingCallNotificationPresenter`) la suivent tous les deux.
  - La notification compare le groupe avec le nom de l'appelant (`push.displayName`), jamais avec `push.title` : la passerelle y met une phrase localisée (« Alice vous appelle »), qui ne serait jamais égale au nom du groupe.
- **Tests** :
  - Rouge : `7dfa27b62` (tests seuls), poussé avant le correctif. La CI ne l'a pas exécuté, car la PR n'était pas encore ouverte.
  - Vert : `f322fa337`.
  - `GroupSignalRoutingTest` couvre six cas de la loi.
  - `IncomingCallGroupTitleNotificationTest` (Robolectric, API 28 et 34) ajoute trois cas pour #23865, dont un avec un titre localisé par le serveur.
- **Leçon de CI** : une PR ouverte en brouillon voit tous ses jobs `skipped`. La preuve `android.yml` n'arrive qu'une fois la PR passée prête.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - R1 : la preuve de compilation n'existe qu'une fois la CI de la PR prête.
  - R2 : la comparaison des noms est sensible à la casse, comme sur iOS (`CallManager+GroupMesh.swift:30`).
- **Agents** : 2 (APPEL Android, QA). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier que `android.yml` est vert sur #23910, sa fusion, et la fermeture de #23865.
1. #23906 (le brouillon décodé deux fois dans `ChatViewModel`), puis #23907.
2. #23710 (`android.yml` en `--continue`) et #23866 (cache Robolectric).
3. #23843, #23800, #23769, #23770.
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`), avec `conversationTitle` dans le push VoIP. Passerelle : #23583, #23558, #23569.
5. #23746 et #16615 attendent le porteur.

## Cycle 139 — 2026-12-14 (#23710 : `android.yml` rapporte en un seul run les rouges de tous les modules)

- **Base** : `origin/dev` @ `d195d8ebe`. **Branche** : `claude/determined-volta-z1yl34`. `lot-libre.mjs 23710` rendait LIBRE.
- Vérifié en ouverture : #23910 (cycle 138) fusionnée à 08:23 UTC. #23865 était restée ouverte, car `Closes` ne joue pas sur `dev` ; fermée avec sa preuve.
- **PR** : #23933. `dev` contenue : `f4b9b33a8`, la fusion de `dev` faite par le porteur, qui embarque #23937.
- **Livré** :
  - `--continue` sur la passe générale `testDebugUnitTest` et sur l'étape « Kit du catalogue » (`:sdk-ui` + `:feature:kit`). `assembleDebug` et `bundleRelease` restent sans : la compilation s'arrête net.
  - « Unit tests » porte `if: ${{ !cancelled() && steps.assemble.outcome == 'success' }}`. Un kit rouge ne saute donc plus la passe générale. C'était la réserve R1 de la QA, la moitié du critère.
  - `meeshy.sh test` suit la CI. `check` est inchangé.
- **Tests** : témoin `packages/shared/__tests__/ci/android-unit-tests-continue.test.ts`, 7 cas.
  - Rouge : `2 failed | 2 passed (4)` avant le correctif, puis `1 failed | 6 passed (7)` pour R1.
  - Vert : `7 passed`. Le dossier `__tests__/ci` passe entier : `30 files, 254 tests`.
  - Quatre mutations (R2, R3) sont attrapées : `|| true`, `continue-on-error`, `--continue` en commentaire, `--continue-x`.
- **Preuve de sémantique** : la QA a monté une maquette multi-projets, sous Gradle 8.14.3 local. Avec `--continue`, trois modules rouges donnent quatre XML et un code de sortie 1, le filtre `--tests` est gardé, et le script « Summarise » nomme les quatre rouges.
- **CI réelle** : la CI des PR est gelée (`PR_CI_GEL`), donc tous les jobs `pull_request` sont `skipped`, ce qui n'est pas un vert. Les runs lancés à la main sur `f4b9b33a8` sont verts :
  - Android 49253105393 : « Unit tests » a bien tourné, de 09:53:03 à 09:55:41 ;
  - CI 49253100615 : 23 succès, 3 sautés.
  - Les dispatches plus anciens ont été annulés par les suivants, ce que dit un commentaire de la PR.
- **Limite** : le cas « deux modules rouges dans un vrai run » n'est prouvé que sur la maquette. Le premier lot Android rouge le montrera en CI.
- **Agents** : 2 (`sre-infra`, relancé une fois pour les réserves ; `qa-regression` FAVORABLE AVEC RÉSERVES, réserves R1 à R3 soldées dans le lot, R4 soldée par les dispatches). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23933 et la fermeture de #23710.
1. #23866 (cache Robolectric), le dernier levier de fiabilité de la CI Android. Ensuite #23906 et #23907.
2. #23843, #23800, #23769, #23770.
3. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`), avec `conversationTitle` dans le push VoIP. Passerelle : #23583, #23558, #23569.
4. #23746 et #16615 attendent le porteur.
5. Rappel : la CI des PR est gelée. La preuve passe par `workflow_dispatch` sur la branche, et un dispatch annule le précédent sur la même ref.

## Cycle 140 — 2026-12-14 (#23866 : les images Robolectric d'`android.yml` sont mises en cache entre deux runs)

- **Base** : `origin/dev` @ `fbde6911e`, avec `dev` refusionnée sur `22f2ef29d`. **Branche** : `claude/determined-volta-uefbjb`. `lot-libre.mjs 23866` rendait LIBRE.
- Vérifié en ouverture : #23933 (cycle 139) est fusionnée (11:13 UTC) et #23710 est fermée.
- **PR** : #23942.
- **Livré** :
  - Les jobs `android` et `kit-snapshots-record` restaurent `~/.m2/repository/org/robolectric` avant Setup Gradle :
    - clé `robolectric-<os>-<version>` ;
    - restore-keys sur le préfixe `…-<version>-`.
  - Une étape calcule l'empreinte des jars après le dernier test. La sauvegarde se fait sous `!cancelled()`, donc aussi quand les tests rougissent, et seulement si l'ensemble des jars a changé.
  - Robolectric 4.13 écrit de façon atomique (fichier temporaire, contrôle SHA-512, puis déplacement). Les sources de `MavenArtifactFetcher` ont été lues par deux agents.
- **Tests** : témoin `packages/shared/__tests__/ci/android-robolectric-cache.test.ts`.
  - Rouge : `10 failed | 3 passed (13)`. Vert : 14/14.
  - `__tests__/ci` sur l'arbre fusionné : `31 files, 268 tests` verts.
  - Six mutations attrapées, dont un chemin d'empreinte divergent (R1 de la QA).
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - R1 soldée dans le lot.
  - R2 (un jar tronqué se fige dans le cache) devient #23943.
  - R3 (poids du cache et quota) devient #23944.
  - R4 : la sauvegarde passe avant « Summarise failing tests ». Mineur.
- **CI** : la CI des PR est gelée, donc `android.yml` (run 49278898465) et `ci.yml` ont été lancés à la main sur la branche.
- **Limite** : le critère « dix runs consécutifs sans `Failed to fetch maven artifact` » ne se constate qu'après fusion. #23866 reste ouverte jusque-là.
- **Agents** : 2 (`sre-infra`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23942. Lire dans le log de l'étape « Empreinte » le chemin réel et la taille du cache (#23944). Compter les runs `android.yml` de `dev` sans `Failed to fetch maven artifact`, et fermer #23866 à dix.
1. #23906 (le brouillon décodé deux fois dans `ChatViewModel`), puis #23907 et #23943.
2. #23843, #23800, #23769, #23770.
3. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`), avec `conversationTitle` dans le push VoIP. Passerelle : #23583, #23558, #23569.
4. #23746 et #16615 attendent le porteur.

## Cycle 141 — 2026-12-14 (#23906 : sur Android, un brouillon partagé vers le fil arrive intact)

- **Base** : `origin/dev` @ `b076714db`, puis `dev` refusionnée sur `ff3ad4b81` (aucun fichier Android touché par cette fusion). **Branche** : `claude/determined-volta-7u18ox`. `lot-libre.mjs 23906` rendait LIBRE.
- Vérifié en ouverture : #23942 (cycle 140) fusionnée à 11:58 UTC, #23866 fermée.
- **Livré** :
  - `ChatViewModel.initialDraft` prend l'argument `draft` tel que Navigation l'a décodé. Le second `URLDecoder` est retiré ; le fichier passe de 1200 à 1197 lignes.
  - Le widget de réponse rapide (`WidgetDeepLink.reply`) comptait sur ce second décodage : il encodait par `URLEncoder` (espace en `+`). Il encode maintenant par `DeepLinkQueryEncoder` (espace en `%20`, `+` en `%2B`).
  - Producteurs inventoriés : `DeepLinkDispatcher.draftUri` (inchangé, déjà juste), `WidgetDeepLink.reply` (corrigé), `AssistantDeepLink.send` (sans appelant en production).
- **Tests** : `ChatDraftNavigationDecodingTest` (Robolectric, vrai `NavHostController`, vraie destination chat, dix brouillons dont `50%41`, `a+b`, `&x=1`, emoji, arabe, hébreu). Seul le témoin de la puce de réponse rapide rougit sans le correctif ; les deux autres caractérisent un chemin inchangé. `ChatViewModelTest` : le témoin « verbatim » remplace les deux qui encodaient le double décodage. Rouge : `73c065dde`. Vert : `d483221a3`.
- **CI** : la CI des PR est gelée. `android.yml` lancé à la main sur `d483221a3` (run 49311371598) : success, `:app:testDebugUnitTest` et `:feature:chat:testDebugUnitTest` exécutées.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - R1 : un widget dessiné avant la mise à jour garde son ancien lien (`Call+me`) jusqu'à son prochain rendu ; le brouillon affiche alors `Call+me`, modifiable, sans envoi. Pas de repli : relire `+` comme une espace casserait le cas que l'issue protège.
  - R3 : `ChatViewModel.kt` est à 1197/1200. Le prochain lot sur ce fichier extrait d'abord.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 141 et la fermeture de #23906.
1. #23907 (arguments de la route d'appel déclarés une seule fois), puis #23943.
2. #23843, #23800, #23769, #23770.
3. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`), avec `conversationTitle` dans le push VoIP. Passerelle : #23583, #23558, #23569.
4. #23746 et #16615 attendent le porteur.
5. Rappel : la CI des PR est gelée ; la preuve passe par `workflow_dispatch` sur la branche.

## Cycle 142 — 2026-12-14 (#23907 : sur Android, la route d'appel déclare ses arguments une seule fois)

- **Base** : `origin/dev` @ `2fde519f3`, aucune avance de `dev` avant la fusion. **Branche** : `claude/determined-volta-9o0crs`. `lot-libre.mjs 23907` rendait LIBRE.
- Vérifié en ouverture : #23967 (cycle 141) est fusionnée (15:28 UTC) et #23906 est fermée.
- **PR** : #23973.
- **Livré** :
  - `CallRoute.navArguments` déclare une fois les neuf `navArgument` de `PATTERN`.
  - `CallNavGraph` et `CallRouteNavigationDecodingTest` lisent cette liste ; la copie du témoin est retirée.
  - La chaîne de route, les types, les nullabilités et les défauts sont inchangés, donc le lot est rétrocompatible.
- **Tests** : nouveau témoin `CallRouteNavArgumentsTest` (Robolectric).
  - Il vérifie les noms et leur ordre face aux paramètres de `PATTERN`, puis le type, la nullabilité et le défaut de chaque argument.
  - Rouge : `6d8e99eaa`. Le témoin ne compile pas sans la propriété ; ce rouge n'a pas été joué en CI, faute de dispatch sur ce SHA.
  - Vert : `2cfddf4e0`.
- **CI** : la CI des PR est gelée, donc `android.yml` a été lancé à la main sur `2cfddf4e0` (run 49349730768) : success. `:app:testDebugUnitTest` a été exécutée, et la release R8 est verte.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - R1 : la preuve CI attendait encore le run, qui est venu vert depuis.
  - R2 : aucun test ne prouve que `CallNavGraph` lit bien `navArguments` ; c'est établi par lecture du code.
  - R3 : le témoin tourne sous Robolectric alors qu'il pourrait s'en passer.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #23973 et la fermeture de #23907 (`Closes` ne joue pas sur `dev` : fermer à la main avec la preuve).
1. #23943 (un jar Robolectric tronqué ne se fige pas dans le cache).
2. #23843, #23800, #23769, #23770.
3. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`), avec `conversationTitle` dans le push VoIP. Passerelle : #23583, #23558, #23569.
4. #23746 et #16615 attendent le porteur.
5. Rappel : la CI des PR est gelée ; la preuve passe par `workflow_dispatch` sur la branche.

## Cycle 143 — 2026-12-14 (#23843 : la sonnerie par push et la sonnerie par socket disent le même nom de groupe)

- **Base** : `origin/dev` @ `c354d2473`, aucune avance de `dev` avant la PR. **Branche** : `claude/determined-volta-stj4vz`. `lot-libre.mjs 23843` rendait LIBRE.
- Vérifié en ouverture : #23973 (cycle 142) fusionnée (18:07 UTC) et #23907 fermée. #23943 reportée : elle couvre un cas hypothétique de la CI, et #23843 touche ce que voit l'utilisateur.
- **Livré** :
  - `servedCallTitle` (`services/gateway/src/services/calls/served-call-title.ts`) trime le titre et le coupe à 80 points de code, puis ajoute « … » ; un titre blanc donne `null`.
  - Cette fonction est la seule borne. Le push l'applique (sa règle « pas de titre pour `direct` » est inchangée), ainsi que les trois émetteurs de `call:initiated` : `call-ring.ts`, le rattrapage de `CallEventsHandler.ts` et la bascule de groupe de `call-invite-events.ts`.
  - Le type `string | null` est inchangé, donc le lot est rétrocompatible. Un titre blanc arrive désormais `null` : le web retombe alors sur le nom de l'appelant.
  - `CallEventsHandler.ts` garde ses 4073 lignes.
- **Tests** : `call-title-push-socket-parity.test.ts` (initiation et rattrapage par un vrai `CallEventsHandler`, titre de 79 « a », puis 😀, puis 40 « b »), plus un cas d'invitation.
  - Rouge : `c7acefbd2`, 5 témoins sur 31 rouges, confirmé une seconde fois par QA en contre-épreuve.
  - Vert : `8e792f739`, 31/31.
  - Les 97 suites qui touchent ces fichiers : 97/97 et 1898/1898. `tsc --noEmit` : 0. `gates-transverses gateway` : verdict partiel (3), les seuls rouges venant des suites à binaires absents.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - R1 : `call:conversation-changed` sert encore le titre entier. Ouverte en #23980.
  - R2 : l'historique des appels et la recherche servent le titre entier, ce qui reste voulu (ces écrans ne sonnent pas).
  - R3 : le commentaire d'en-tête du nouveau module. Mineur.
- **Découvert** : le rattrapage de `CallEventsHandler.ts` reconstruit `call:initiated` à la main au lieu d'appeler `buildCallInitiatedEvent`. Ouverte en #23979.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 143 et la fermeture de #23843 (à fermer à la main avec la preuve si `Closes` ne joue pas).
1. #23980 (une ligne et un témoin), puis #23979.
2. #23943, #23800, #23769, #23770.
3. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`). Passerelle : #23583, #23558, #23569.
4. #23746 et #16615 attendent le porteur.
5. Rappel : la CI des PR est gelée ; la preuve passe par `workflow_dispatch` sur la branche.

## Cycle 144 — 2026-12-14 (#23980 : les membres déjà en appel voient le même nom de groupe borné que l'invité)

- **Base** : `origin/dev` @ `925cb08b9`. **Branche** : `claude/determined-volta-qxs0p9`. `lot-libre.mjs 23980` rendait LIBRE.
- Vérifié en ouverture : #23981 (cycle 143) fusionnée (21:12 UTC) et #23843 fermée.
- **Livré** : `callConversationRebranch.ts` émet `conversationTitle: servedCallTitle(target.title)` sur `call:conversation-changed`. Le type `string | null` est inchangé ; un titre blanc part désormais `null`, comme sur `call:initiated`. Le `title` rendu par `rebranchCall` reste brut : son seul consommateur (`call-invite-events.ts`) le borne déjà.
- **Tests** : deux témoins dans `callConversationRebranch.test.ts` (titre de 79 « a » + 😀 + 40 « b » comparé à `buildCallInitiatedEvent(...).conversationTitle` ; titre blanc ⇒ `null`).
  - Rouge : `f0f0e5275`, 2/12 rouges.
  - Vert : `c27af4e15`, 12/12 ; suites d'appel ciblées 62/62 et 755/755 ; `tsc --noEmit` : 0.
- **QA** (`qa-regression`) : **favorable avec réserves**. Contre-épreuve rejouée (fichier de prod de `dev` ⇒ 2/12 rouges), 62/62 et 755/755, `tsc` 0, cliquet `tsc-never-loaded-tests-ratchet` vert. Clients web, iOS et Android relus : un `null` est déjà accepté partout.
  - R1 : `RebranchOutcome.title` reste brut, borné en aval par son seul consommateur. Ouverte en #23986.
  - R2 : `call-recording-ready.ts` et `callHistory.ts` servent le titre entier ; ils ne sonnent pas, donc c'est hors règle (même lecture que R2 du cycle 143).
  - R3 : suite entière et `gates-transverses` non joués (le fichier de prod gagne une ligne nette).
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 144 et la fermeture de #23980 (à fermer à la main avec la preuve si `Closes` ne joue pas).
1. #23979 (rattrapage de sonnerie par `buildCallInitiatedEvent`), puis #23986.
2. #23943, #23800, #23769, #23770.
3. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`). Passerelle : #23583, #23558, #23569.
4. #23746 et #16615 attendent le porteur.
5. Rappel : la CI des PR est gelée ; la preuve passe par `workflow_dispatch` sur la branche.

## Cycle 145 — 2026-12-18 (#23979 : le rattrapage de sonnerie construit `call:initiated` par `buildCallInitiatedEvent`)

- **Base** : `origin/dev` @ `a8643c5e8`, puis `dev` refusionnée sur `bd7cf932c` (aucun fichier d'appel de la passerelle touché par cette fusion). **Branche** : `claude/determined-volta-yes5ez`. `lot-libre.mjs 23979` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 144 est fusionnée et #23980 est fermée. Entre le 14 et le 18 décembre, d'autres sessions ont livré des lots d'appel Android (repli STUN, coupure débouncée, SDP acquittées) et web (moteur sous budget) ; aucun ne touche ce lot.
- **Livré** : dans `CallEventsHandler.ts`, le handler `call:check-active` émet `{ ...buildCallInitiatedEvent(full, full.conversationId), iceServers }`. La copie champ par champ (29 lignes) et les imports devenus inutiles (`servedCallTitle`, type `CallInitiatedEvent`) sont retirés. Le fichier passe de 4074 à 4043 lignes. Forme sur le fil inchangée : les trois clients ne voient aucune différence.
- **Tests** : nouveau témoin `CallEventsHandler-check-active-replay-builder.test.ts` (vrai `CallEventsHandler`, appel vidéo `sfu`, titre de 125 points de code avec emoji et espaces, invité sans compte, avatar porté par le compte). Il compare l'objet entier émis au constructeur (`toEqual`).
  - C'est un refactor sans effet, donc le témoin est vert sur l'ancien code (`8bd067605`), ce qui prouve l'équivalence. Sa valeur se prouve par mutation : avant le refactor, un champ ajouté au constructeur le fait rougir (la copie divergeait en silence) ; après, une mutation du site de rattrapage (titre nul, autre `conversationId`) le fait rougir.
  - Refactor : `c6fa459b2`. Suites ciblées 9/9 et 277/277 ; `tsc --noEmit` 0 ; `gateway-file-size-budget` 5/5 et `tsc-never-loaded-tests-ratchet` 2/2, lancés seuls.
- **QA** (`qa-regression`) : **favorable**. Équivalence relue champ par champ ; témoin rejoué contre l'ancien handler (vert) ; deux contre-mutations rouges ; 58/58 suites et 758/758 témoins d'appel ; `gates-transverses gateway` : exit 3, les seuls rouges venant de la famille des binaires absents (`ExifStrip`, `avif-variants`). Plus aucune copie de `call:initiated` construite à la main dans `services/gateway/src`.
  - Observation non vérifiée : pour un appel basculé vers un groupe, l'invitation sert `home.conversationId` avec un type `group` forcé, alors que le rattrapage sert le `conversationId` et le type de la session. Ce comportement existait déjà avant le lot. À instruire avec #23986 avant d'ouvrir quoi que ce soit.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 145 et la fermeture de #23979 (à fermer à la main avec la preuve si `Closes` ne joue pas).
1. #23986 (titre de bascule borné en un seul endroit), en instruisant l'observation QA ci-dessus.
2. #23558 (un appelé qui a décroché ne lit pas « manqué »), #23569 (raison du verbe QUITTER).
3. #23943, #23800, #23769, #23770 (Android : d'autres sessions y sont actives, relever les branches avant).
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).
5. #23746 et #16615 attendent le porteur.

## Cycle 146 — 2026-12-18 (#23986 : la bascule d'un appel vers un groupe borne son titre en un seul endroit)

- **Base** : `origin/dev` @ `0cc9a0ab4`, puis `dev` refusionnée sur `6deb998a8` (aucun fichier du lot touché entre les deux, fusion sans conflit). **Branche** : `claude/determined-volta-h9a7ik`. `lot-libre.mjs 23986` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 145 (#24544) est fusionnée et #23979 est fermée.
- **Livré** : `rebranchCall` calcule `servedCallTitle(target.title)` une seule fois. Cette valeur part sur `call:conversation-changed` et revient dans `RebranchOutcome.title`. `call-invite-events.ts` la reprend telle quelle et n'importe plus `servedCallTitle`. Rien ne change sur le fil : `servedCallTitle` est idempotente, donc les clients reçoivent la même valeur qu'avant.
- **Tests** : deux témoins dans `callConversationRebranch.test.ts` (titre de 120 points de code avec un emoji à la coupe : `outcome.title` vaut le `conversationTitle` émis ; titre blanc ⇒ `null`). Le témoin « #23843 » de `call-invite-events.test.ts` est remplacé : la sonnerie reprend le titre servi tel quel, et une sentinelle `' Les trois '` prouve qu'il n'est pas borné une seconde fois. La garantie de bornage est déplacée vers la bascule, elle n'est pas perdue.
  - Rouge : `8556bed20`, 3/40 rouges. Vert : `befcfaf32`, 40/40.
  - Suites d'appel (`--testPathPatterns '(call|Call)'`) : 219/220 suites, 2 447/2 449 témoins. Le seul rouge est préexistant, voir plus bas. `tsc --noEmit` : 0. `tsc-never-loaded-tests-ratchet` (lancé seul) et cliquets de taille : verts. Rejoué par l'orchestrateur sur l'arbre fusionné : 40/40.
- **QA** (`qa-regression`) : **favorable avec réserves**. Contre-épreuve faite : les fichiers de prod de `dev` rendent 3/40 rouges. `RebranchOutcome.title` n'a qu'un consommateur, et aucun chemin ne fournit de titre brut à la sonnerie.
  - R1 : aucun témoin de bout en bout ne vérifie que l'invitation porte le même titre que `call:conversation-changed`. La propriété tient par composition des deux témoins, reliés par le type.
  - R2 : deux rouges préexistants sur `dev`, reproduits sur `dev` nu, hors appels : `caller-keyed-door-sweep` (inventaire décalé sur `StatusHandler` et `typingIdentityCache`) et `route-auth-coverage` (`GET /posts/:postId/og.audio`, à rapprocher de #24501). `dev-verte` : ROUGE sur `6504a223`.
- **Observation du cycle 145 instruite, rien à ouvrir** : après une bascule, la session est repointée en base par compare-and-swap (`callSession.updateMany`), et `call:check-active` la relit sans cache. Le rattrapage sert donc le même groupe que l'invitation.

- **Intégration** : PR #24608, fusionnée dans `dev` (`8bba3bd7c`). La CI des PR étant gelée, la preuve est passée par `workflow_dispatch`, et deux rouges hérités de `dev` ont été corrigés dans la PR :
  - `check-test-singleton-restoration` : `call-screen.test.tsx` ne rendait pas trois stores d'appel. Correction reprise telle quelle de #24590 (`939a823c0`), cliquet sorti 1 avant, 0 après.
  - Budget `call_overlay` : 21,13 Ko pour un plafond de 21, après #24577 / #24129 (icônes d'état), et non #24470. `ingenieur-performance` a sorti la rangée d'icônes d'état et l'annonce aria-live dans le chunk `call_state_icons` (0,69 Ko, cliquet à 2), et la ligne d'invitation dans `call_ring_and_end`. Résultat : **20,92 à 20,93 Ko** (`99c2e2e27`). #18528 reste ouverte, sa marge de 0,5 Ko n'étant pas atteinte.
  - QA web (`qa-regression`) : **favorable avec réserves**. Suite web entière : 41 731 verts, 0 rouge (bun 1.4.4). JSX déplacé identique. Les témoins rougissent sous mutation.
    - Trou trouvé : « X appelle le groupe » n'avait aucun témoin. Le témoin est ajouté au lot de suite.
    - Garde ajoutée : `call-state-icon-row.tsx` entre dans `COLD_VIEWS` (mutation : 1 rouge).
    - Réserves A et B (rangée vide un aller-retour de chunk, aucune frontière d'erreur) : #24632.
    - Rouge hérité de `dev`, hors appels : `interface_catalogs` à 237,12 Ko pour 237 : #24631.
  - Rouge hérité aussi : `caller-keyed-door-sweep` (#24610).
- **Agents** : 5 (`ingenieur-application`, `qa-regression` ×2, `ingenieur-performance`). Plafond du cycle atteint.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de suite du cycle 146 (témoin « appelle le groupe », garde `COLD_VIEWS`, journal). Lancer `node scripts/ci/dev-verte.mjs` : #24631 et #24610 rougissaient `dev` hors appels.
1. #23569 (le verbe QUITTER sans raison).
2. #23558 attend une décision produit (trois options écrites dans l'issue).
3. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches des autres sessions).
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).
5. #23746 et #16615 attendent le porteur.

## Cycle 147 — 2026-12-18 (#19473 : un job vocal en échec sert une raison fixe, plus le texte de son exception)

- **Base** : `origin/dev` @ `bce986f0d`, puis `dev` refusionnée sur `bce986f0d0`. **Branche** : `claude/determined-volta-bb96yr`. `lot-libre.mjs 19473` rendait LIBRE.
- Vérifié en ouverture : la PR de suite du cycle 146 (#24633) est fusionnée. `dev-verte` : ROUGE, sur `call-screen.test.tsx` (constantes déclarées deux fois, TS2451), un doublon créé par la fusion du même correctif venu de #24590 et de #24608. Deux branches vivantes (`claude/ecstatic-clarke-vewjr6`, `claude/web-barre-une-ligne`) portent déjà la suppression du doublon. Ce cycle leur cède ce correctif. L'autre rouge, Playwright (`textarea` à 320 px), est hors appels.
- #23569 non pris : la décision produit (NON ou OUI) n'est pas tranchée.
- **Livré** (`services/translator/src/services/translation_pipeline_service.py`) :
  - `job.error` vaut `VOICE_JOB_FAILED` au lieu de `str(e)`. L'entrée d'erreur de chaque langue vaut `VOICE_LANGUAGE_FAILED`. C'était une seconde fuite, servie par `/voice/translate`.
  - `error_code` reste le nom du type, et le détail reste au journal.
  - Ce qui sort est servi par `to_dict()`, ZMQ `voice_translation_failed`, `GET /voice/job/{id}` et `translate_sync`.
- **Tests** : `tests/test_voice_job_error_reason.py`, 6 témoins avec la sentinelle `/secret/path SENTINELLE-19473`. Le témoin 26.55 de `test_26` est adapté : il affirmait la fuite.
  - Rouge : `e8a80ca50`, 6/6. Vert : `1434521f0`, 6/6.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - Contre-épreuve : le fichier de `dev` rend 6 rouges.
  - Mutations : `str(e)` ⇒ 5 rouges, par langue ⇒ 1 rouge, `error_code=None` ⇒ 2 rouges.
  - Suites voisines : 315 verts et 1 rouge sur la branche, contre 309 verts et le même rouge sur `dev` nu. Ce rouge, `test_process_job_voice_clone_fails`, attend chatterbox, absent du conteneur.
  - Aucun consommateur (passerelle, web, iOS, SDK, Android) ne lit le texte.
  - Réserves :
    - R1 : la ligne `logger.error` ne nomme pas le type (seul `traceback` le fait).
    - R2 : le témoin par langue lit `_pipeline_result`, pas la vue servie (même dict).
    - R3 : il reste d'autres `str(e)` servis. `operation_handlers.py` est couvert par #18668, `voice_profile_handler.py` par #18692, et le reste par la nouvelle issue **#24668**.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

- **Intégration** : PR #24669, fusionnée dans `dev` (`96260f0cc`). #19473 est fermée avec sa preuve.
  - La CI a d'abord sauté les jobs du traducteur : ils dépendent de `quality`, qui était rouge à cause du doublon de `call-screen.test.tsx` hérité de `dev`. Le doublon est retiré dans la PR (`b99fae0bd` : `tsc` web à 0, `call-screen.test.tsx` 95/95), et `dev` en est guéri.
  - Run 50388605659 : traducteur (tests Python, API vocale, TTS et STT, pipeline audio) **vert**. Le seul rouge, Playwright tranche 1 (`textarea` à 320 px), est aussi sur `dev` et hors appels.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 147 et la fermeture de #19473. Vérifier aussi que `dev` a perdu le doublon de `call-screen.test.tsx` : sinon, le corriger (9 lignes à retirer, `tsc` web vert, vérifié dans ce cycle).
1. #24668 et #18668 (mêmes fuites `str(e)`, API vocale du traducteur).
2. #23569 et #23558 attendent une décision produit.
3. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 148 — 2026-12-18 (#24668 sites 1-2 et #18668 : l'API vocale du traducteur ne sert plus le texte d'une exception)

- **Base** : `origin/dev` @ `82b0484f2`, refusionnée avant la PR. **Branche** : `claude/determined-volta-wdey6y`. `lot-libre.mjs` rendait LIBRE pour #24668 et #18668.
- Vérifié en ouverture : la PR du cycle 147 (#24669) est fusionnée et #19473 est fermée. `dev-verte` : ROUGE, mais seulement sur Playwright tranche 1 (`textarea` à 320 px), hors appels. Le doublon de `call-screen.test.tsx` a disparu.
- **Livré** :
  - `voice_api.py` : `POST /voice/translate/async` sert `VOICE_JOB_SUBMIT_FAILED_DETAIL`, et la lecture du profil vocal sert `VOICE_PROFILE_READ_FAILED_DETAIL`. Les deux journalisent seulement `type(e).__name__`.
  - `voice_api_handler.py` : le `except Exception` de `handle_request` publie `VOICE_API_INTERNAL_ERROR` avec `errorCode: 'INTERNAL_ERROR'`, et ne journalise que le type. `traceback.print_exc()` est retiré.
  - Statuts, clés et champs restent les mêmes : seul le texte change.
- **Tests** : `tests/test_voice_api_error_detail.py`, 4 témoins avec la sentinelle `SENTINELLE-24668`. `test_28::test_translate_voice_async_error` affirmait la fuite : il exige maintenant le libellé fixe.
  - Rouge : `cef3feb12`, 3/3. Vert : `23d5ee280`.
  - Témoin du journal du site 1 ajouté par la QA : `738b4c3a6`.
  - Rejoué par l'orchestrateur après la fusion de `dev` : 71 passed.
- **QA** (`qa-regression`) : **favorable avec réserves**. La seule réserve (journal du site 1 non gardé) est levée par `738b4c3a6`.
  - Contre-épreuve : 4 rouges.
  - Mutations : 11 sur 11 tuées.
  - Suites voisines : 19 rouges, tous identiques sur `dev` nu. 17 viennent de la pollution d'ordre ; `test_12::test_cache_behavior` et `test_http_service_token` (langdetect absent) restent rouges seuls.
  - La passerelle ne compare jamais ce texte : elle relaie `message` et branche sur `code`.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR du cycle 148 et la fermeture de #18668.
1. Reste de #24668 : `translation_processor.py:493`, `translation_api.py:250/267`, `health.py` (5 sites). Confirmer d'abord, site par site, si le texte est servi ou seulement journalisé. Ensuite #18692 (`voice_profile_handler.py`).
2. #23569 et #23558 attendent une décision produit.
3. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 149 — 2026-12-19 (#18692 : le handler de profil vocal du traducteur ne sert ni ne journalise le texte d'une exception)

- **Base** : `origin/dev` @ `b1ac005af` (pas d'avance de `dev` à la fusion). **Branche** : `claude/determined-volta-267mn7`. `lot-libre.mjs` rendait LIBRE pour #18692.
- Vérifié en ouverture : la PR du cycle 148 (#24714) est fusionnée et #18668 est fermée. `dev-verte` : ROUGE sur `b1ac005a`. Parmi les rouges, le budget des chunks d'appel web (`call_engine` 16,19 Ko > 16, `call_overlay` 21,03 Ko > 21, job « Qualité TS (bun) »), plus Playwright. La PR #24767 (`claude/web-appel-lien-muet-soigne`, active) modifie `budgets.json` et annonce « dev redevient vert » : ce cycle lui cède ce correctif.
- **Livré** (`services/translator/src/services/voice_profile_handler.py`) : quatre libellés fixes (`INVALID_BASE64_AUDIO_ERROR`, `VOICE_PROFILE_ANALYZE_FAILED`, `VOICE_PROFILE_VERIFY_FAILED`, `FINGERPRINT_COMPARE_FAILED`) remplacent `str(e)` et `f'…: {e}'` dans les charges ; les 9 journaux d'exception ne portent plus que `type(e).__name__`, et `traceback.format_exc()` est retiré. Forme des charges inchangée.
- **Tests** : `tests/test_voice_profile_handler_error_detail.py`, 12 témoins (sentinelle `SENTINELLE-18692 /secret/path`, journal, stdout/stderr et charge). `test_15::test_analyze_exception_handling` affirmait la fuite : il exige maintenant le libellé exact.
  - Rouge : `d32d12e47`, 12/12. Vert : `2af8f66c5`, 12/12. Rejoué par l'orchestrateur : rouge sur l'ancien fichier (12 failed), vert sur la branche (32 passed avec `test_15`).
  - Sélection `-k "voice_profile or handlers_exception or voice_api or voice_job"` : 373 passed, 1 failed, 2 errors, contre 361 passed et les mêmes rouges sur la base (`test_cache_behavior` sans librosa ; fixture `TRANSCRIPTION_SERVICE_AVAILABLE` absente de `zmq_server`).
- **QA** (`qa-regression`) : **favorable avec réserves**. Contre-épreuve 13 rouges ; 13 mutations sur 13 tuées. La passerelle relaie le texte (`response.error || 'Analysis failed'`) sans le comparer.
  - R1 : la même fuite côté passerelle (9 routes renvoient `error.message` dans un 500) : **#24770** ouverte.
  - R2 : `f'Unknown message type: {message_type}'` recopie une entrée de requête (pas une exception), hors critère.
  - R3 : la forme des charges d'analyze et de verify n'est attestée qu'indirectement (dataclasses non touchées).
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.
- **Intégration** : PR #24771, **non fusionnée** en fin de cycle. Run 50433175183 (`workflow_dispatch`) : seul `Qualité TS (bun)` est rouge, sur les budgets `call_engine`/`call_overlay` hérités de `dev`. Les jobs du traducteur en dépendent et ont été sautés. Aucun workflow ne lance le traducteur seul. Le correctif (découpage `engine-quality`) appartient à #24767 : ce cycle ne le duplique pas. Le rouge est signalé sur la PR.

### Cycle suivant : par où reprendre

0. Si #24767 est fusionnée, fusionner `dev` dans `claude/determined-volta-267mn7`, relancer `ci.yml` par `workflow_dispatch`, et fusionner #24771 si les jobs du traducteur sont verts. Vérifier ensuite la fermeture de #18692 et la fermeture de #18692. Relancer `dev-verte` : si les budgets `call_engine`/`call_overlay` rougissent encore et que #24767 n'est plus active, c'est le lot P1 du cycle.
1. Reste de #24668 : `translation_processor.py:166/493`, `translation_api.py:250/267`, `health.py` (5 sites). Puis #24770 (passerelle).
2. #23569 et #23558 attendent une décision produit.
3. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

- **Suite (cycle 150)** : `dev` fusionnée dans la branche (`c89cbe85c`), run 50449619496 vert (jobs Traducteur verts), #24771 fusionnée dans `dev` (`a7631a91f`), #18692 fermée.

## Cycle 150 — 2026-12-19 (#24668 sites HTTP : `translation_api.py` et `health.py` ne servent plus le texte d'une exception)

- **Base** : `origin/dev` @ `321d52449`, refusionnée avant la PR. **Branche** : `claude/determined-volta-hhbo79`. `lot-libre.mjs 24668` rendait LIBRE.
- Vérifié en ouverture : `dev-verte` est VERT (`b4cc74fa`). #24767 est fusionnée, donc le budget des chunks d'appel est guéri. La PR du cycle 149 (#24771) a reçu `dev` en fusion (`c89cbe85c`), ses 32 témoins sont verts sur l'arbre fusionné, et `ci.yml` a été relancé par `workflow_dispatch` (run 50449619496).
- **Livré** :
  - `translation_api.py` : `/translate` (500) et `/translate/batch` (`results[].error`) servent `TRANSLATION_FAILED_DETAIL`. `traceback.print_exc()` est retiré.
  - `health.py` : `error` des contrôles base, ZMQ et modèles, l'enveloppe `/health` et le `detail` 503 de `/ready` servent des libellés fixes.
  - Les journaux ne gardent que `type(e).__name__`. Statuts et clés sont inchangés.
- **Tests** : `tests/test_translation_api_and_health_error_detail.py`, 11 témoins avec la sentinelle `SENTINELLE-24668-HTTP`. Cinq témoins de `test_22` affirmaient la fuite : ils exigent maintenant le libellé fixe.
  - Rouge : `ff29641b7`, 9/9. Vert : `f636e7b3f`. La QA a ajouté 2 témoins de journal (`304437904`).
  - Rejoué par l'orchestrateur : 9 rouges sur l'ancien code, 68 verts sur la branche.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - Contre-épreuve : 14 rouges. Mutations : 22/22 tuées.
  - Suites voisines : aucun rouge introduit, et un rouge de `dev` réparé (`test_models_full_exception`, que `print_exc` faisait tomber sous Python 3.13).
  - Aucun consommateur ne lit ce texte : la passerelle ne lit que `translated_text`, et les sondes lisent le code HTTP.
  - Réserves, chacune en issue :
    - **#24796** : un texte vide sur `/translate` rend 500 au lieu de 400, et la raison n'est plus visible.
    - **#24795** : la fixture de `test_23` monte un routeur deux fois, si bien que 44 témoins ne s'exécutent pas.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de #24771 (cycle 149, #18692) et celle de la PR de ce cycle. Si l'une est encore ouverte, relancer `ci.yml` par `workflow_dispatch` sur sa branche et la fusionner dès que les jobs du traducteur sont verts.
1. Reste de #24668 : les sites ZMQ `translation_processor.py:166/493` et `zmq_server_core.py:554`. Vérifier d'abord si la passerelle sert ce texte à un client.
2. #24796 (petit correctif), #24795, puis #24770 (même fuite côté passerelle).
3. #23569 et #23558 attendent une décision produit.
4. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
5. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 151 — 2026-12-19 (#24668, sites ZMQ : le pool de traduction et le `health_check` du serveur ZMQ ne portent plus le texte d'une exception)

- **Base** : `origin/dev` @ `0702c5b2d`, refusionnée avant la PR (`190cda98f`, merge `6de024975`). **Branche** : `claude/determined-volta-357m86`. `lot-libre.mjs 24668` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 150 (#24797) est fusionnée. `dev-verte` est VERT (`13d79396`).
- **Livré** :
  - `translation_processor.py` : les trois sites d'échec (tâche directe, lot, `_translate_single_language`) portent `TRANSLATION_FAILED_ERROR`. Avant, ils portaient `str(e)`, ou `shown(str(e))` dans la charge du lot (un réducteur de journal utilisé à tort comme contenu).
  - `zmq_server_core.py` : `health_check` rend `ZMQ_SERVER_HEALTH_CHECK_FAILED` et ne journalise que le type d'exception.
  - Les journaux du pool gardent `shown()` (régime #16682 : un message ordinaire garde son diagnostic, un sous-titre ne laisse que sa longueur). Clés et forme des charges inchangées.
- **Portée réelle : défense en profondeur.** Mesuré par l'agent et par la QA : `TranslationHandler._publish_translation_result` écarte tout résultat qui porte `error` (`_is_valid_translation`) et ne recopie pas la clé. `ZMQTranslationServer.health_check` n'a aucun appelant en production. Ce texte n'atteignait donc ni la passerelle, ni un client, ni la base. La source est fermée pour qu'un futur relais ne l'expose pas.
- **Tests** :
  - `tests/test_zmq_translation_error_detail.py` : 9 témoins avec la sentinelle `SENTINELLE-24668-ZMQ`, qui cite une phrase de sous-titre. Chacun est joué avec un id ordinaire et avec un id `call-caption:`.
  - `tests/test_zmq_translation_error_detail_wire_qa.py` (QA) : 6 témoins sur les octets émis par le vrai publieur.
  - `test_20` et `test_34` affirmaient la fuite : ils exigent maintenant le libellé.
  - Rouge `b026cf01d`, vert `c8849a5a5`, QA `41aad55ef`.
  - Rejoué par l'orchestrateur : 9 rouges sur les sources de `dev`, 213 passed sur l'arbre fusionné.
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - Mutations : 23 tuées sur 24, la 24e est équivalente.
  - Suites voisines : rouges identiques à la base (`python-multipart` absent du venv, `TRANSCRIPTION_SERVICE_AVAILABLE` dans `test_zmq_integration_gateway_translator`).
  - Les journaux bruts `{e}` de `zmq_pool_manager.py:269/303/365` deviennent **#24815**.
  - La réserve « l'issue a d'autres sites » est écartée : ces sites ont été livrés aux cycles 148 et 150. **#24668 se ferme par ce lot.**
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

- **P1 trouvé en cours de cycle : `dev` rouge sur un chunk d'appel.**
  - Depuis le run 50466141557 (`190cda98f`), le job « Qualité TS (bun) » échoue sur `call_overlay` : 21.01 Ko pour un plafond de 21 Ko. Ce rouge bloquait #24816.
  - Cause : l'`import()` de la feuille de refus avec message, écrit dans `call-screen.tsx`, laissait dans `call_overlay` la liste de préchargement de tout le chemin d'envoi. #24766 a ajouté deux chunks à ce chemin, sans changer une ligne d'appel.
  - Correctif : un relais, `call-decline-relay.ts`. `call_overlay` mesure 20.37 Ko, le plafond n'est pas relevé. Le témoin `call-screen-cold-views` est rouge sans le correctif (5/1) et vert avec (6/0).
  - Issue #24824, PR #24825, fusionnée en `8052c90a1` (run 50469088974 vert).
  - QA favorable avec réserves : la marge n'est que de 0,63 Ko et les autres `import()` du chunk la menacent. Reporté dans **#24828**.
  - La branche distante `claude/web-call-overlay-budget` n'a pas pu être supprimée : le proxy refuse `DELETE git/refs`.
- **Agents (total)** : 4 (`ingenieur-application` ×2, `qa-regression` ×2).

### Cycle suivant : par où reprendre (cycle 151)

0. Vérifier la fusion de #24816 et la fermeture de #24668.
1. bis. #24828 (marge du chunk `call_overlay`) : P2 de performance, à prendre tôt, car le prochain découpage du composeur fera rerougir `dev`.
1. #24815 (journaux du pool ZMQ), #24796 (texte vide sur `/translate` : 400 au lieu de 500), #24795 (fixture de `test_23`), puis #24770 (même fuite côté passerelle).
2. #23569 et #23558 attendent une décision produit.
3. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
4. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 152 — 2026-12-19 (#24828 : la liste de préchargement de `call_overlay` passe de 103 à 63 entrées)

- **Base** : `origin/dev` @ `93c3872b5` (pas d'avance de `dev` à la fusion). **Branche** : `claude/determined-volta-bc3f0w`. `lot-libre.mjs 24828` rendait LIBRE ; `--chemins` signalait `claude/web-appel-apercu-consenti` (9 h, sans PR) sur `call-screen.tsx`. Les modifications sont restées dans le bloc des `import()`, et `git merge-tree` avec cette branche ne rend aucun conflit.
- Vérifié en ouverture : #24816 et #24825 fusionnées, #24668 fermée. `dev-verte` ROUGE (`4ddff4d8`) sur `Qualité TS` (cliquets de versions glory-frames/stickers) et la voie de parité : hors appels.
- **Livré** :
  - `call-screen-relay.ts` : relais groupé (Effets, Montage, atelier des cadres, feuille des personnes, cadre en direct), chaque cible gardant son chunk. Les trois `import('./call-ring-and-end')` n'en font plus qu'un, sans relais (la sonnerie suspend l'écran : un aller-retour de plus pour 70 octets).
  - `build-preload-deps.ts` : un chunk qui n'est pas un point d'entrée hérite de l'intersection des fermetures statiques de ses importeurs. Effet sur toute l'application : 22 458 → 19 650 entrées `__vite__mapDeps`.
  - `measure-weight.mjs` : champ `preload_entries` ; `budgets.json` borne `call_overlay` à 66 entrées (cible non arbitrée). Plafond Ko inchangé (21).
  - `call-screen-cold-views` voit les `import()` quelle que soit la citation.
- **Mesures** (gzip -9) : `call_overlay` 20 860 o → 20 101 o (20,37 → 19,63 Ko), 103 → 63 entrées ; relais 1 111 o ; relais du refus 1 749 → 1 002 o ; première peinture 106,70 → 106,66 Ko.
- **Tests** : rouges `b0bd9b0d06` (gate 103 > 66, 2 témoins de règle, 1 de détection) ; verts `d06cef313c`. QA `494eb49ec4` (5 cas + propriété sur 400 paquets aléatoires). Rejoué par l'orchestrateur : 20 pass, 0 fail.
- **QA** (`qa-regression`) : **favorable avec réserves**. Vérificateur indépendant sur le `dist` : 0 violation (80 sur un build muté). Gates navigateur `check-calls`, `-screen`, `-effects`, `-during`, `-controls`, `-join` verts. Suite web complète 42 246 verts. Mutations 7/7 tuées. Réserves : **#24898** (arbitrer le plafond d'entrées, comptage multi-listes), **#24899** (aller-retour du relais sous réseau lent, non mesuré).
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de ce cycle et la fermeture de #24828.
1. #24899 (mesure sous réseau lent), #24898.
2. #24815 (journaux du pool ZMQ), #24796, #24795.
3. #23569 et #23558 attendent une décision produit.
4. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
5. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 153 — 2026-12-19 (#24815 : le pool ZMQ du traducteur ne journalise plus le texte d'une exception)

- **Base** : `origin/dev` @ `7c6c8c670` (pas d'avance de `dev` avant la PR). **Branche** : `claude/determined-volta-1c7fhz`. `lot-libre.mjs 24815` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 152 (#24900) est fusionnée et #24828 est fermée. `dev-verte` est VERT (`9e6f6d57`).
- **Livré** (`services/translator/src/services/zmq_pool/zmq_pool_manager.py`) :
  - Les deux boucles de worker journalisent `type(e).__name__`. Elles tournent hors de toute tâche, et `shown()` y tairait tout.
  - `_process_task` journalise `shown(str(e))`, évalué sous `_task_regime(task)`. C'est un `batch_scope` sur les membres du lot (ou sur la tâche seule), parce que la tâche externe d'un lot ne recopie pas `at_rest`.
  - Compteurs, flux de contrôle et charges publiées sont inchangés.
- **Tests** :
  - `tests/test_zmq_pool_log_error_detail.py` : 7 témoins avec la sentinelle `SENTINELLE-24815-POOL`.
  - `tests/test_zmq_pool_log_error_detail_qa.py` (QA) : 6 témoins (lots au repos, lot vide, contextvar qui ne survit pas à sa tâche).
  - Rouge `a05b34e78` (5 failed / 2 passed), vert `778e4114b`, QA `e98063330`.
  - Rejoué par l'orchestrateur : 5 rouges sur la source de `dev`, puis 22 passed sur la branche (lot + QA + `test_zmq_translation_error_detail`).
- **QA** (`qa-regression`) : **favorable avec réserves mineures**, sans issue ouverte.
  - Mutations : 14 sur 14 tuées avec les témoins QA. Sans eux, « `at_rest` lu sur la tâche externe » survivait.
  - Un `at_rest` non booléen est jugé ordinaire : c'est la même règle que dans `translation_processor`, et on ne peut pas l'atteindre aujourd'hui.
  - Si `str(e)` lève, `tasks_failed` n'est pas compté : c'était déjà le cas avant le lot.
  - Les 2 rouges de `test_shutdown_report_bounded_after_cancel.py` viennent du Python 3.13 du conteneur. Ils sont verts en CI (Python 3.10, run 50490311368).
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de ce cycle et la fermeture de #24815.
1. #24796 (texte vide sur `/translate` : 400 au lieu de 500), #24795 (fixture de `test_23`), puis #24770 (même fuite côté passerelle).
2. #24899 (mesure sous réseau lent), #24898.
3. #23569 et #23558 attendent une décision produit.
4. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
5. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 154 — 2026-12-19 (#24795 et #24796 : les 50 témoins de l'API du traducteur s'exécutent, et un texte vide rend 400)

- **Base** : `origin/dev` @ `4e9b345d1`. **Branche** : `claude/determined-volta-s5qoza`. `lot-libre.mjs 24796` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 153 (#24929) est fusionnée et #24815 est fermée. `dev-verte` est ROUGE (`c5edf22c`) sur les gardes du dépôt (catalogue d'entrées mortes `e2Ee.*LiveLocation*`) et `route-registration-table` : c'est le lot E2EE de partage de position #24660 (PR #24956 ouverte), hors appels.
- **Livré** :
  - `translation_api.py` : `except HTTPException: raise` avant `except Exception` dans `POST /translate`. Un texte de seuls espaces rend `400 {"detail": "Text cannot be empty"}` au lieu de `500 {"detail": "Translation failed"}`.
  - `test_23_translation_api.py` : les fixtures montent le vrai `health_router` (les huit `MagicMock` faisaient refuser le montage par FastAPI) et un vrai `APIRouter()` pour l'audio. Le témoin 23.12b, qui acceptait `[400, 500]`, exige 400 et son detail.
  - `test_translate_blank_text_is_a_client_error.py` : 5 témoins (400 exact, pas de journal de panne, la 500 garde son detail fixe, forme par élément de `/translate/batch`, vrai routeur de santé servi).
- **Tests** : sur `dev`, `test_23` rend `7 failed, 6 passed, 37 errors`. Sur la branche, `50 passed`, et `66 passed` avec le nouveau fichier et la garde #24668. Les témoins de la branche joués sur la source de `dev` rendent `3 failed, 52 passed`. Rouge `155271c27`, vert `7257114d6`. Rejoué par l'orchestrateur.
- **QA** (`qa-regression`) : **favorable avec réserves**. 8 mutations sur 8 tuées (M4, journal de la 500, par la suite #24668). Ordre inversé et mélangé : 66 verts. Suites voisines : mêmes 2 rouges que sur la base (#24958 et numpy absent du venv). Le seul appelant HTTP, la diffusion admin de la passerelle, traite 400 et 500 par le même `catch` axios.
- **Issues ouvertes** :
  - **#24957** : la passerelle lit la réponse de `/translate/batch` comme un tableau, alors que le traducteur rend `{results}`. Chaque diffusion admin part non traduite, sans erreur.
  - **#24958** : le témoin des routes `/debug` ne voit pas les `_IncludedRouter` de fastapi 0.162.
  - **#24959** : réserve QA. Toute `HTTPException` du service traverserait désormais `/translate`. Il faut valider avant le `try`.
- **Environnement** : venv Python 3.10 avec `uv pip install --no-config` (sans `--no-config`, uv suit l'index pytorch, que le proxy refuse). Il faut aussi `prometheus-client` et `langdetect`.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de ce cycle et la fermeture de #24795 et #24796.
1. #24959 (petit, même fichier), #24958, puis #24957 (passerelle, diffusions admin).
2. #24899 (mesure sous réseau lent), #24898.
3. #23569 et #23558 attendent une décision produit.
4. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
5. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 155 — 2026-12-19 (#24959 : `POST /translate` valide avant le `try`, et toute exception du service rend la 500 fixe)

- **Base** : `origin/dev` @ `eb75b73f4`, refusionnée avant la PR (`fea66d48c`). **Branche** : `claude/determined-volta-f1eyft`. `lot-libre.mjs 24959` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 154 (#24960) est fusionnée, et #24795 et #24796 sont fermées. `dev-verte` est VERT (`8e2868f3`).
- **Livré** (`services/translator/src/api/translation_api.py`, +3/−6) :
  - Le refus du texte blanc (400 « Text cannot be empty ») est sorti du `try`.
  - `except HTTPException: raise` est supprimé. Une `HTTPException` levée par le service rend désormais la 500 au detail fixe, et non plus son propre code et son detail.
  - `/translate/batch` n'avait pas ce motif : il est inchangé.
- **Tests** :
  - Nouveau témoin : `test_an_http_exception_raised_by_the_service_serves_the_fixed_500`. Le service lève `HTTPException(418, sentinelle)`, et la sentinelle n'apparaît ni dans la réponse ni dans `caplog`.
  - Rouge `4a88a14e1` (`assert 418 == 500`), vert `1ee2bc486`.
  - Rejoué par l'orchestrateur sur l'arbre fusionné : 65 passed (test_23 + lot + #24668).
- **QA** (`qa-regression`) : **favorable avec réserves**.
  - Les 13 suites qui touchent la route : 344 verts et 2 rouges, déjà présents sur la base (`librosa` absent ; #24958).
  - Mutations : 4 sur 4 tuées.
  - La passerelle (diffusion admin) traite 400 et 500 dans le même `catch`.
  - La suite entière du traducteur sature la mémoire du conteneur, c'est la CI qui la mesure.
- **Issue ouverte** : **#24996**. Les routes audio et TTS (`audio_api.py:219/311/355/454`, `tts_models_api.py:388`) servent `detail=str(e)` et journalisent `{e}`. C'est la même fuite qu'avant #24668.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de ce cycle et la fermeture de #24959.
1. #24996 (fuite du texte d'exception dans les routes audio et TTS : P1 de sécurité, à prendre en premier).
2. #24958, puis #24957 (passerelle, diffusions admin non traduites).
3. #24899 (mesure sous réseau lent), #24898.
4. #23569 et #23558 attendent une décision produit.
5. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
6. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 156 — 2026-12-19 (#24996 : les 500 des routes audio et TTS du traducteur servent un detail fixe, le journal le seul type)

- **Base** : `origin/dev` @ `8c7f40e0a` (contenue, rien à refusionner avant la PR). **Branche** : `claude/determined-volta-1t9wvf`. `lot-libre.mjs 24996 --chemins audio_api.py tts_models_api.py` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 155 (#25006) est fusionnée et #24959 est fermée.
- **Livré** :
  - `audio_api.py` : transcription, `/tts`, `/register-voice` et `/voice-message` servent un detail fixe (constantes `*_FAILED_DETAIL`) et ne journalisent que `type(e).__name__` ; l'avertissement du modèle de voix aussi ; `traceback.print_exc()` retiré ; `except HTTPException: raise` ajouté à `/voice-message`.
  - `tts_models_api.py` : téléchargement (synchrone et tâche d'arrière-plan) et bascule de modèle, même règle ; `except HTTPException: raise` ajouté.
  - Changement visible : trois 500 internes (« Translation failed for language: X », « Failed to download model X », « Failed to switch to model: X ») perdent leur préfixe « 500: ». Aucun appelant dans le dépôt (la passerelle passe par ZMQ pour l'audio).
  - `test_17::test_switch_model_exception` exigeait la fuite (`"GPU out of memory" in detail`) : il exige désormais le detail fixe.
- **Tests** : `test_audio_tts_routes_serve_fixed_500.py`, 15 témoins (sentinelle absente de la réponse, de `caplog` et de stderr ; 400/404 de validation gardées). Rouge `c03abfedb` (9 failed, 4 passed), vert `4d9de34fd`, témoins QA `34f922fe8`. Rejoué par l'orchestrateur : 74 passed (lot + test_17 + test_10 + voice_message).
- **QA** (`qa-regression`) : **favorable avec réserves**. 17 mutations, 16 tuées après ajout de deux témoins (tâche d'arrière-plan, refus du backend) ; le survivant garde une branche morte. 12 suites voisines : 327 verts, 1 rouge préexistant (#24958). Ordre inversé : 58 verts.
- **Issues ouvertes** : **#25045** (exceptions hors `try` : uvicorn journalise la trace, aucun gestionnaire global), **#25046** (base64 invalide ⇒ 500 au lieu de 400, validation `audio_format` morte, tâche de téléchargement sans référence).
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de ce cycle et la fermeture de #24996.
1. #25045 (gestionnaire d'exception global du traducteur), puis #25046.
2. #24958, puis #24957 (passerelle, diffusions admin non traduites).
3. #24899 (mesure sous réseau lent), #24898.
4. #23569 et #23558 attendent une décision produit.
5. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
6. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 157 — 2026-12-20 (#25045 : toute exception non gérée d'une route HTTP du traducteur sert une 500 au detail fixe, le journal le seul type)

- **Base** : `origin/dev` @ `7b415041c`, refusionnée avant la PR (`59081eb4a`, aucun commit de `dev` ne touche `services/translator`). **Branche** : `claude/determined-volta-dkaaib`. `lot-libre.mjs 25045` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 156 (#25047) est fusionnée et #24996 est fermée. `dev-verte` est VERT (`c6cdb1b1`).
- **Livré** :
  - `services/translator/src/api/fixed_500.py` (nouveau, 50 lignes) : middleware ASGI pur `FixedServerErrorMiddleware`. Il attrape toute `Exception` d'une requête `http`, journalise `type(e).__name__` sans `exc_info`, sert `500 {"detail": "Internal server error"}` si la réponse n'a pas commencé, et ne relève jamais. Websockets et lifespan passent tels quels.
  - `translation_api.py` (+4) : le middleware est posé juste avant CORS, donc à l'intérieur de lui (la 500 garde ses en-têtes CORS, ce qui n'était pas le cas avant) et à l'extérieur d'`ExceptionMiddleware` (les HTTPException gardent code et detail).
  - Pourquoi pas `add_exception_handler(Exception)` : mesuré, `ServerErrorMiddleware` sert la réponse puis RE-LÈVE, et uvicorn journalise la trace avec le message (mutation M8 : 5 rouges).
  - Il couvre les routeurs montés après la construction par `main.py` (voice, tts_models) : c'est l'unique app HTTP du service.
- **Tests** : `test_unhandled_exception_serves_fixed_500.py`, 8 témoins (3 routes réelles hors `try` : `/v1/audio/stats`, `/v1/tts/models/{name}/download`, `/v1/tts/stats` ; CORS ; HTTPException 404/400/418 ; 422 ; route réussie ; échec en plein flux). Rouge `84408f538` (5 failed, 3 passed), vert `9a6de808d`, témoin CORS rendu indépendant de la version de Starlette `f450e70b1` (QA). Rejoué par l'orchestrateur sur l'arbre fusionné : 116 passed (lot + test_audio_tts_routes + test_23 + test_17).
- **QA** (`qa-regression`) : **favorable avec réserves**. Joué sous fastapi 0.162.5 (`requirements.txt`, image) ET 0.128.0 (`uv.lock`, CI) : 16 suites voisines vertes sous 0.128 (436), un rouge préexistant sous 0.162 (#24958). 11 mutations, toutes tuées. Sous uvicorn réel, la sentinelle est absente de toute la sortie. La passerelle ne lit jamais le corps d'une 500 du traducteur.
- **Réserve** : la CI et l'image ne testent pas la même FastAPI. C'est ce qui masquait un témoin rouge en CI. Déjà suivi par #21466 et #21458, aucune issue nouvelle.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de ce cycle et la fermeture de #25045.
1. #25046 (base64 invalide ⇒ 400, validation morte, tâche de téléchargement sans référence).
2. #24958, puis #24957 (passerelle, diffusions admin non traduites). #21466/#21458 (même FastAPI en CI et dans l'image) rendraient #24958 visible en CI.
3. #24899 (mesure sous réseau lent), #24898.
4. #23569 et #23558 attendent une décision produit.
5. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
6. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 158 — 2026-12-20 (#25046 : la transcription du traducteur refuse en 400 fixe un base64 illisible et un format hors liste, la tâche de téléchargement TTS est retenue)

- **Base** : `origin/dev` @ `6dbd09f66`, refusionnée avant la PR (`84565fdd2`, aucun commit de `dev` ne touche `services/translator`). **Branche** : `claude/determined-volta-19p5jz`. `lot-libre.mjs 25046 --chemins audio_api.py tts_models_api.py` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 157 est fusionnée et #25045 est fermée. `dev-verte` est VERT (`78af9fe7`).
- **Livré** :
  - `audio_api.py`, route `POST /audio/transcriptions` : `audio_format` est validé AVANT le `try` contre `ACCEPTED_AUDIO_FORMATS` (`voice_profile_handler.py`, une seule liste pour le traducteur), en minuscules ; hors liste ⇒ 400 « Unsupported audio_format ». Il était interpolé dans le chemin du fichier temporaire (`../outputs/evil` sortait d'`UPLOAD_DIR`). `audio_base64` est décodé strict (`validate=True`, espaces tolérés) avant le `try` ; illisible ⇒ 400 « Invalid audio_base64 », `from None`, rien du contenu dans la réponse ni le journal. Branche morte `if not audio_format` et `except HTTPException: raise` retirés.
  - `tts_models_api.py` : la tâche de téléchargement d'arrière-plan est gardée dans `BACKGROUND_DOWNLOAD_TASKS` et retirée par `add_done_callback`.
  - Compatibilité : aucun appelant de la route dans le dépôt (grep TS/Swift/Kotlin/Python ; la passerelle passe par ZMQ pour l'audio). La liste est celle du profil vocal, donc flac/opus/aac/mp4/caf/3gp restent admis (réserve R3 de la QA, soldée dans le lot).
- **Tests** : `test_transcription_input_validation.py` (30), `test_tts_background_download_task_is_retained.py` (2), `test_transcription_base64_is_strict.py` (5, QA). Rouge `ca4743609` (14 failed, 12 passed), vert `fef56fa56` ; formats du profil rouge `7 failed`, vert. Rejoué par l'orchestrateur : 103 passed (fastapi 0.162.5) et 121 passed (fastapi 0.128.0, versions `uv.lock`, avec `test_service_token_hardening`).
- **QA** (`qa-regression`) : **favorable avec réserves**. 10 mutations, toutes tuées après le témoin QA. 15 suites voisines : 362 verts sous 0.128 ; sous 0.162 un rouge préexistant (#24958). R1 (fusion de `dev`) faite. R4 : un base64 fait d'espaces écrit un fichier vide et rend 500, comme avant.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de ce cycle et la fermeture de #25046.
1. Vérifier si `audio_format` reçu par ZMQ est interpolé dans un chemin côté traducteur (piste de l'agent, non vérifiée) ; ouvrir l'issue si oui.
2. #24958, puis #24957 (passerelle, diffusions admin non traduites). #21466/#21458 (même FastAPI en CI et dans l'image).
3. #24899 (mesure sous réseau lent), #24898.
4. #23569 et #23558 attendent une décision produit.
5. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
6. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).

## Cycle 159 — 2026-12-20 (#25100 : la transcription ZMQ du traducteur n'écrit son fichier temporaire que dans son dossier, sous un nom aléatoire)

- **Base** : `origin/dev` @ `74cd01cd7`, refusionnée avant la PR (aucun commit nouveau). **Branche** : `claude/determined-volta-e4a3jt`. `lot-libre.mjs 25100 --chemins zmq_transcription_handler.py` rendait LIBRE.
- Vérifié en ouverture : la PR du cycle 158 (#25080) est fusionnée et #25046 est fermée. `dev-verte` est VERT (`615c4156`).
- **Piste du cycle 158 vérifiée : oui.** `_handle_transcription_only_request` nommait le fichier temporaire `transcription_temp/trans_{taskId}.{audioFormat}`, deux champs du message ZMQ non authentifié, puis l'`unlink()` en fin de traitement. La QA a précisé la gravité : sans dossier `trans_<préfixe>` pré-existant, une traversée échoue en `FileNotFoundError` ; le défaut exploitable mesuré est un lien symbolique pré-posé au nom prévisible (victime écrasée), plus la collision de deux requêtes au même `taskId`.
- **Livré** :
  - `voice_profile_handler.py` : `lenient_audio_extension()` retire les paramètres MIME (`;…`), normalise contre `ACCEPTED_AUDIO_FORMATS` (une seule liste) et se replie sur `wav` (le défaut d'avant pour un format absent ; la transcription sonde le contenu).
  - `zmq_transcription_handler.py` : `_transcription_temp_path()` partagé par les modes binaire et base64, nom `trans_{uuid4().hex}.{ext}`, garde « enfant direct du dossier » (raison fixe). Ni le chemin ni l'`audioFormat` brut ne sont plus journalisés. Le `taskId` ne sert plus qu'à publier.
  - `test_transcription_audio_path_mode.py` : le témoin #18599 affirmait le nom `trans_{taskId}.wav` (la faille) ; il vérifie désormais confinement, présence pendant l'appel, nettoyage et `taskId` publié.
- **Compatibilité** : la passerelle (`ZmqRequestSender.sendTranscriptionOnlyRequest`) n'émet que {wav, mpeg, mp4, ogg, webm, aac, flac}, tous dans la liste, extension identique. Aucune transcription légitime refusée.
- **Tests** : `test_transcription_temp_path_confinement.py` (38) + `_qa.py` (44, QA). Rouge `dd1ff131a` (36 failed), vert `2335fe647`, QA `93b28b04a`. Production de `dev` contre les témoins : 38 failed / 3 passed. Rejoué par l'orchestrateur : 82 passed (les deux fichiers), 192 passed (lot + voisins).
- **QA** (`qa-regression`) : **favorable avec réserves**. 88 valeurs hostiles (binaire et base64), 10 mutations toutes tuées. 33 suites voisines : 602 verts identiques sur `dev` et la branche. Suite entière : aucun rouge introduit (rouges préexistants : dépendances ML absentes du venv).
- **Réserves** : R1 gravité (ci-dessus) ; R2 → **#25101** (dossier remplacé par un lien, création sans `O_EXCL|O_NOFOLLOW`) ; R3 la garde n'est atteignable qu'en forçant l'uuid (défense en profondeur).
- **Hors lot, relevé par la QA** : `multi_speaker_processor.py:927` et `tts/synthesizer.py:357-493` nomment des fichiers à partir de `messageId` (traversée sans condition) — déjà suivi par #22157 ; le texte de #18729 sous-estime ces deux sites.
- **Agents** : 2 (`ingenieur-application`, `qa-regression`). Intégration par l'orchestrateur.

### Cycle suivant : par où reprendre

0. Vérifier la fusion de la PR de ce cycle et la fermeture de #25100.
1. #22157 (`messageId` dans les noms de fichiers du TTS et du multi-locuteur : traversée sans condition, P1 sécurité), puis #25101.
2. #24958, puis #24957 (passerelle, diffusions admin non traduites). #21466/#21458.
3. #24899 (mesure sous réseau lent), #24898.
4. #23569 et #23558 attendent une décision produit.
5. #23943, #23800, #23769, #23770 (Android : relever d'abord les branches).
6. #23377 (iOS, en coordination avec `apps/ios/tasks/routine-appels.md`).
