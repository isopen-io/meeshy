# La voix traduite pendant un appel — brouillon de spec

- **Issue** : #16615 « Pendant un appel, la voix traduite peut s'activer et arrive avec sa propre latence, sans retarder les sous-titres » (milestone « Appels de groupe et appels traduits », horizon moyen/long terme).
- **Décision source** : #16612, point 3 (porteur, 2026-11-07) : le sous-titre part tout de suite en original, sa traduction texte le rejoint à tout moment, et la voix traduite vient **plus tard, avec sa propre latence, si on l'active**. Elle ne bloque rien.
- **Statut** : BROUILLON, à valider par le porteur. Aucun code n'est écrit dans ce lot. Les issues de livraison du § 5 ne seront ouvertes qu'après validation.
- **Cadres qui s'imposent** : E2EE optionnel et irréversible (#9224, #9229, #12949), NLLB-200 et MMS-TTS gardés tant que Meeshy est gratuit (#9227), rétrocompatibilité de toute évolution (#9223, #9231).

---

## 1. État actuel mesuré dans le code (2026-12-05, `origin/dev`)

### 1.1 Capture : toujours sur l'appareil, toujours le micro LOCAL

Chaque client transcrit **son propre micro**, jamais l'audio distant décodé. Le design de juillet l'a choisi parce que le build public du SDK WebRTC iOS n'expose pas d'ADM pour l'audio distant (`docs/superpowers/specs/2026-07-10-live-call-transcription-design.md:19`, `:44`).

| plateforme | moteur de reconnaissance | où | sortie |
|---|---|---|---|
| iOS | `SFSpeechRecognizer`, `requiresOnDeviceRecognition = true` | appareil (`apps/ios/Meeshy/Features/Call/Services/CallTranscriptionService.swift:609`) | partiels par data channel `transcription` (`:588`), finaux par data channel ET socket (`:567`) |
| web | Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) | **dépend du navigateur** : Chrome l'exécute en général sur des serveurs tiers, à vérifier (`apps/web/src/lib/calls/call-speech.ts:4-15`, `:42`) | partiels et finaux par data channel (`apps/web/src/lib/calls/call-captions-controller.ts:158`), finaux aussi par le socket (`:159`) |
| Android | `SpeechRecognizer` sur l'appareil (`createOnDeviceSpeechRecognizer`, API 31+) | appareil (`apps/android/sdk-core/src/main/kotlin/me/meeshy/sdk/speech/OnDeviceSpeechRecognizer.kt:49`, `:81`) | data channel (`sendToPeer`, `apps/android/feature/calls/src/main/kotlin/me/meeshy/app/calls/CallOwnSpeechCapability.kt:92`) et relais socket (`:93`) |
| coque Android de `apps/web` | `SpeechRecognizer` du système, prêté à la WebView par `MeeshySpeechPlugin` (`apps/web/src/lib/calls/call-shell-speech.ts`, #9446) | reconnaissance système (locale ou non selon l'appareil, à vérifier) | même contrat que le web |

Le data channel P2P `transcription` (iOS `WebRTCService.swift:175`, charge `DataChannelTranscriptEntry.swift`) est opportuniste : le socket reste émis en parallèle et le récepteur fusionne les deux arrivées par `id`. Le commentaire de `DataChannelTranscriptEntry.language` annonçait déjà « la traduction live + resynthèse TTS de l'étape suivante » ; le type partagé dit la même chose (`packages/shared/types/video-call.ts:800-803`).

### 1.2 Relais passerelle : l'original d'abord, la traduction ensuite

`call:transcription-segment` (client → serveur) puis `call:translated-segment` (serveur → clients), déclarés `packages/shared/types/video-call.ts:1048-1050`, charges `:805` et `:832`.

1. **Trois lectures en parallèle** (`services/gateway/src/socketio/call-transcription-segment.ts:50`) : qui parle, si l'appel admet les sous-titres, qui écoute dans quelle langue. Seuls les segments FINAUX se traduisent (`:47`).
2. **Admission e2ee fail-closed** (`call-captions-admission.ts:68-76`, appliquée `call-transcription-segment.ts:69`) : en conversation `e2ee`, ou au régime illisible, le segment est refusé par l'acquittement, jamais par `call:error`, parce qu'iOS raccroche sur un code d'erreur inconnu et qu'Android lit tout `call:error` comme un échec de connexion (`call-captions-admission.ts:19-23`). Les clients ferment la capture en amont (`CallCaptionsGate.swift:28`).
3. **Persistance non bloquante** du segment final pour le journal d'après l'appel (`call-transcription-relay.ts:69`), et de chaque traduction (`:117`, `model: 'nllb'`).
4. **Original tout de suite à la salle** (`call-transcription-relay.ts:293-300`, #16613), puis **une traduction par langue d'auditeurs**, envoyée à ces seuls auditeurs (`emitTranslatedSegmentTo`, `:376`). Les auditeurs sont groupés par `resolveUserLanguage` (`:239-260`). La requête ZMQ porte l'identifiant `call-caption:<callId>:<startMs>` (`:313`), avec un délai de 10 s sans nouvelle tentative (`:45`, `:321-329`).
5. **Mesures** : `call_caption_translation_seconds{outcome}` sur l'horloge monotone de la passerelle, seaux de 50 ms à 15 s (`services/gateway/src/services/metrics/callCaptionMetrics.ts:29`, `:47`), et `call_caption_deliveries_total{path}` (`:54`). Aucune étiquette ne porte d'identifiant, de langue ou de texte.

Les clients fusionnent la traduction sous l'original : web `mergeCaption` (`apps/web/src/lib/calls/call-captions.ts:150`), iOS `CallTranscriptMergeRules` (`apps/ios/Meeshy/Features/Call/Models/CallTranscriptMergeRules.swift:3`), Android `CallLiveJournal.merged` (`apps/android/core/model/.../call/CallLiveJournal.kt:111`). Le réglage d'affichage existe déjà sur les TROIS plateformes, avec trois valeurs : `off` (sous-titres masqués), `translated` (sous-titres dans la langue du lecteur, défaut du Prisme), `original` (sous-titres dans la langue d'origine du locuteur) : web `CaptionsMode` (`apps/web/src/lib/calls/call-captions.ts:17`), iOS `CaptionsMode` (`apps/ios/Meeshy/Features/Call/Models/CaptionsMode.swift:13`), Android `CaptionsMode` (`apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/call/CallCaptions.kt:12`). La capture locale est gouvernée par `TranscriptionCapturePolicy` (iOS `CaptionsMode.swift:132`) : on capture quand le panneau local est ouvert OU qu'un pair écoute, et jamais micro coupé.

### 1.3 Traducteur : une voie rapide texte, aucune voie vocale d'appel

- Un identifiant `call-caption:` ou l'ancien `call-` est un sous-titre en direct (`services/translator/src/services/task_privacy.py:31-41`). Il ne passe jamais par le cache (`:55`) et son texte n'est jamais journalisé (`:60`).
- `_enqueue_live_caption` (`services/translator/src/services/zmq_pool/connection_manager.py:441`) le met dans la `fast_pool` quelle que soit sa longueur, jamais en lot. Si cette file est pleine, il passe dans la file régulière et le débordement est compté (`translator_caption_fast_lane_overflow_total`, `utils/translator_metrics.py:79`).
- Le routeur ZMQ ne connaît que `ping`, `translation`, `audio_process`, `transcription_only`, `story_text_object_translation`, `cache_forget`, `voice_api`, `voice_profile` (`services/zmq_server_core.py:351-417`). **Aucune requête texte → voix n'existe sur ZMQ** : le TTS ne tourne qu'au bout de pipelines qui partent d'un AUDIO, `audio_process` pour les messages vocaux et `voice_api`, qui transcrit, traduit puis synthétise (`services/translator/src/services/voice_api/operation_handlers.py:185-262`). Le résultat d'`audio_process` repart en multipart (JSON + WAV binaires, `zmq_audio_handler.py:710`). La route HTTP `/v1/tts` existe, gardée par jeton de service, mais n'a aucun appelant dans le dépôt (`services/translator/CLAUDE.md`, § routeurs gardés).

### 1.4 Ce qui existe en TTS côté serveur

| backend | licence déclarée dans le code | clonage de voix | sortie | remarque |
|---|---|---|---|---|
| Chatterbox (multilingue, 23 langues) | Apache 2.0 (`tts/models.py:15`, `:63-68`). #9227 l'écrit « MIT » : **à vérifier**, mais les deux licences autorisent l'usage commercial | oui, conditionnels pré-calculés par utilisateur (`chatterbox_backend.py:662-722`) | **fichier WAV complet**, pas de flux (`chatterbox_backend.py:401`, `:592`) | **un verrou global** sérialise toutes les synthèses (`:89`, `:510`) ; ~4 Go de VRAM annoncés (`models.py:73`) |
| Chatterbox Turbo | Apache 2.0 | oui | WAV complet | 2 Go de VRAM annoncés (`models.py:87`) |
| MMS-TTS (Meta, VITS) | **CC-BY-NC 4.0**, `commercial_use=False` (`models.py:148`) | non | WAV complet (`mms_backend.py:166`, `:203`) | repli de toute langue non couverte (`language_router.py:177`) ; gardé par #9227 tant que Meeshy est gratuit |
| VITS (lingala) + OpenVoice | Apache 2.0 / MIT selon modèle (`models.py:179`) | via OpenVoice | WAV complet | |
| XTTS v2 | Coqui Public Model License, non commercial (`models.py:124`) | oui | — | héritage, Coqui fermé |
| Higgs Audio V2 | Boson Community License, plafond de 100 000 utilisateurs (`models.py:94-101`) | oui | — | |

Le routage par langue : VITS pour `ln`, Chatterbox pour ses 23 langues, MMS pour les langues africaines couvertes, sinon MMS (`language_router.py:113-180`). Watchdog de synthèse à 180 s (`tts/synth_watchdog.py`).

**Matériel** : `docker-compose.prod.yml` ne réserve aucun GPU au conteneur `meeshy-translator` (aucune clé `gpus`/`nvidia` dans le fichier), et un commentaire y relève un timeout « sous charge CPU » (`infrastructure/docker/compose/docker-compose.prod.yml:234`). Si la production tourne bien sur CPU, Chatterbox ne tient pas le temps réel d'un appel. **À confirmer sur le serveur** (`nvidia-smi` dans le conteneur).

**Consentements vocaux déjà modélisés** : `voiceProfileConsentAt`, `voiceDataConsentAt`, `voiceCloningEnabledAt` (`packages/shared/prisma/schema.prisma:540`, `:543`, `:574`).

### 1.5 Traduction et synthèse sur l'appareil

- **Traduction texte sur l'appareil, déjà livrée pour les messages** : iOS 18+ `AppleTranslationEngine` (`apps/ios/Meeshy/Features/Main/Services/AppleTranslationEngine.swift`), Android `DeviceTranslationEngine` (`apps/android/sdk-core/.../translation/device/DeviceTranslationEngine.kt`), web Opus-MT dans un Worker (`apps/web/src/lib/device-translation/runtime.ts`). Le Worker web charge un moteur tiers depuis jsDelivr, et **la porte d'origine le refuse à tout navigateur qui tient un coffre chiffré** (`runtime.ts:31-33`, #18989). Ces moteurs ne sont branchés sur aucun appel aujourd'hui.
- **Synthèse vocale sur l'appareil : rien.** Aucun `AVSpeechSynthesizer` dans `apps/ios` ou `packages/MeeshySDK`, aucun `speechSynthesis` dans `apps/web/src`, aucun `android.speech.tts.TextToSpeech` dans `apps/android` (recherche du 2026-12-05).

### 1.6 Le cas E2EE aujourd'hui

Dans un appel `e2ee`, **il n'y a aujourd'hui ni sous-titre, ni traduction, ni voix traduite**. C'est le LOCUTEUR qui ferme sa capture (`CallCaptionsGate.swift:28`) : l'auditeur ne reçoit donc aucun texte, pas même par le data channel. La passerelle refuserait aussi le segment. Une voix traduite en E2EE suppose donc toute la chaîne sur l'appareil : capture, traduction et synthèse. Le texte peut transiter **de pair à pair** par le data channel, qui est chiffré DTLS entre les pairs. Mais un appel de groupe est un maillage P2P sans SFU (`docs/superpowers/specs/2026-09-27-appels-de-groupe-ios-design.md:11`, `CALL_MAX_PARTICIPANTS = 5`, `CALL_MESH_CEILING = 8`, `packages/shared/types/call-rules.ts:83`, `:86`) : le data channel suffit donc en topologie. Le web offreur crée bien le canal `transcription` (`apps/web/src/lib/calls/peer-link.ts:401`) : le commentaire de `DataChannelTranscriptEntry.swift:10`, qui dit le contraire, est périmé. Mais aujourd'hui chaque final part AUSSI par le socket (iOS `CallTranscriptionService.swift:565-583`, web `call-captions-controller.ts:159`, Android `CallOwnSpeechCapability.kt:93`). Ouvrir la capture en E2EE exige donc d'abord d'interdire ce relais socket et son repli (incrément 8, § 5).

### 1.7 Audio de l'appel côté client

iOS configure `RTCAudioSession` en `.playAndRecord` / `.voiceChat` (AEC matériel VoiceProcessingIO) dans `apps/ios/Meeshy/Features/Call/Services/CallCollaborators/CallAudioSessionController.swift:52`. Android passe en `MODE_IN_COMMUNICATION` (`apps/android/feature/calls/src/main/kotlin/me/meeshy/app/calls/CallAudioSession.kt:40`) et demande le focus en `USAGE_VOICE_COMMUNICATION` (`CallAudioFocusController.kt:25`). Le web demande `echoCancellation: true` (`apps/web/src/lib/calls/call-media.ts:19`). Aucun client n'a de mécanisme de ducking de la voix distante.

---

## 2. Options pour la voix traduite

Toutes les options partent d'un **texte traduit déjà reçu**, c'est-à-dire de l'événement `call:translated-segment` d'aujourd'hui, ou d'une traduction faite sur l'appareil en E2EE. La voix est un **consommateur de plus** du texte traduit, jamais une étape avant lui. C'est ce qui garantit le point 3 de #16612 par construction : le sous-titre de l'auditeur n'attend jamais la voix. Mais le chemin des sous-titres n'est pas intact pour autant, et il faut le dire. La garde anti-auto-transcription (bloc commun, point 2) FILTRE la capture locale de l'auditeur. Le barge-in (point 4) dépend de partiels locaux, qui ne tournent que si `TranscriptionCapturePolicy` fait capturer (panneau local ouvert ou pair qui écoute, micro ouvert). Ces deux dépendances sont déclarées dans le bloc commun.

Les durées ci-dessous sont des **hypothèses à mesurer** (§ 4), pas des mesures.

### Option A : synthèse serveur par segment final, renvoyée en morceaux par le socket

Après la traduction NLLB d'un segment, la passerelle demande au traducteur une synthèse par langue d'auditeurs, via une nouvelle requête ZMQ `call_caption_tts` qui passe par une voie rapide dédiée. Le traducteur renvoie de l'audio compressé (Opus) en multipart, et la passerelle le relaie aux seuls auditeurs de cette langue qui ont activé la voix traduite.

- **Latence** : fin d'énoncé + réseau client → passerelle (50 à 150 ms) + NLLB (lu sur `call_caption_translation_seconds`) + **synthèse** (Chatterbox sans flux : la phrase entière ; sur GPU, quelques centaines de ms ; **sur CPU, une à plusieurs secondes par phrase**, hypothèse) + encodage + passerelle → auditeur (50 à 150 ms). Le premier son à moins de 300 ms après le texte traduit n'est **atteignable qu'avec un GPU** et un découpage en morceaux de phrase.
- **Coût** : une synthèse par segment final et par langue d'auditeurs (et non par auditeur). Ordre de grandeur : 1 minute de parole ≈ 1 minute d'audio à synthétiser par langue cible. Sur CPU avec Chatterbox, la cadence n'est pas tenue (hypothèse). Le **verrou global de Chatterbox** (`chatterbox_backend.py:89`) mettrait les appels en file avec les messages vocaux : un appel bloquerait les vocaux, ou l'inverse. Il faudrait une instance dédiée.
- **Licence** : Chatterbox est commercial (Apache 2.0 ou MIT, à vérifier). Le repli MMS est CC-BY-NC, toléré par #9227 tant que Meeshy est gratuit ; à remplacer avant monétisation.
- **E2EE** : **incompatible**. Le serveur ne voit jamais le clair.
- **Voix préservée** : possible avec Chatterbox, mais seulement avec `voiceCloningEnabledAt` du LOCUTEUR et un profil vocal existant. Sans ces deux conditions, voix générique.
- **Écho et barge-in** : l'audio est joué par le client, donc ce sont les mêmes problèmes que dans l'option B (voir plus bas).
- **Transport** : des segments par le socket, pas une piste WebRTC. Il n'y a pas de SFU : une piste supplémentaire obligerait la passerelle à devenir un pair WebRTC de chaque auditeur. Côté iOS, injecter de l'audio distant dans la session WebRTC bute sur la même absence d'ADM qu'au § 1.1.

### Option B : synthèse sur l'appareil de l'auditeur, à partir du sous-titre traduit déjà reçu (recommandée en premier)

L'auditeur qui a choisi « voix traduite » fait lire localement chaque segment traduit final par la synthèse du système : iOS `AVSpeechSynthesizer`, Android `TextToSpeech`, web `speechSynthesis` limité aux voix `localService`. Il ne faut **rien côté serveur** pour le chemin nominal.

- **Latence** : le texte traduit est déjà chez l'auditeur. Le premier son d'une voix système locale est attendu sous 100 à 250 ms (hypothèse), soit **< 300 ms** selon la cible. La chaîne complète est fin d'énoncé → texte traduit (la latence du sous-titre traduit d'aujourd'hui) → + 100 à 250 ms.
- **Coût** : **zéro GPU ou CPU serveur**. Le coût est sur l'appareil et reste faible : la synthèse système est optimisée par l'OS.
- **Licence** : les voix du système, sans modèle embarqué par Meeshy. Aucune contrainte #9227.
- **E2EE** : **compatible en principe**, à condition que la traduction soit faite sur l'appareil (Apple Translation, Android, Opus-MT) à partir du texte reçu de pair à pair. Sur le web, la porte d'origine du Worker (#18989) refuse Opus-MT à un navigateur qui tient un coffre chiffré : **pas de voix traduite E2EE sur le web** tant que cette porte tient, et l'interface doit le dire. Une voix `speechSynthesis` non `localService` partirait chez un tiers : elle est exclue en E2EE et, par prudence, partout (§ 6, Q4).
- **Voix préservée** : **non**, c'est une voix système. Le genre et la langue sont choisis. Le timbre du locuteur n'est pas reproduit.
- **Écho, ducking, barge-in** : voir le bloc commun ci-dessous.
- **Transport** : aucun nouveau, le texte voyage déjà.

### Option C : voix clonée côté serveur, en flux, en complément facultatif

C'est l'option A avec Chatterbox, la voix du locuteur (conditionnels pré-calculés) et un découpage en morceaux de phrase pour approcher un flux. Elle est réservée aux conversations non chiffrées, aux locuteurs qui ont activé le clonage, et à un serveur muni d'un GPU dédié.

- **Latence** : celle de A, plus la charge des conditionnels (mis en cache par utilisateur).
- **Coût** : le plus élevé, une instance GPU dédiée aux appels. Il se paie par minute d'appel traduite et ne se mutualise pas avec les vocaux.
- **Licence** : Chatterbox, commercial. Les langues hors Chatterbox retombent sur MMS (non commercial, sans voix clonée) : la promesse « ta voix » ne tient pas pour ces langues, et l'interface doit le dire.
- **E2EE** : incompatible.
- **Consentement** : la voix d'une personne est une donnée biométrique ; à faire relire par l'agent `conformite-juridique`. Le consentement exigé est celui du LOCUTEUR, pas celui de l'auditeur.

### Bloc commun : écho, ducking et barge-in (A, B et C jouent tous l'audio chez l'auditeur)

1. **Écho vers le locuteur** : la voix traduite sort du haut-parleur de l'auditeur et rentre dans son micro. Si elle n'est pas dans la référence de l'annulation d'écho, **le locuteur entend sa propre phrase traduite** revenir. Sur iOS, un `AVSpeechSynthesizer` joué hors de l'unité VoiceProcessingIO n'est probablement pas dans la référence AEC. **À mesurer en premier** (incrément 2). Remèdes possibles, par ordre de préférence : (a) jouer la synthèse dans la même sortie que la voix distante (iOS : `AVSpeechSynthesizer.write` vers des tampons joués par l'`AVAudioEngine` de la session ; web : passer par le même `AudioContext` que la piste distante ; Android : jouer la synthèse sur le même flux que la piste distante, `AudioAttributes` en `USAGE_VOICE_COMMUNICATION` comme le focus d'appel (`CallAudioFocusController.kt:25`), session en `MODE_IN_COMMUNICATION` (`CallAudioSession.kt:40`), et jamais en `USAGE_MEDIA`, qui sortirait de la référence de l'AEC matériel) ; (b) à défaut, réserver la voix traduite aux écouteurs ou au casque et la désactiver sur haut-parleur ; (c) couper l'émission du micro pendant la synthèse, qui est un semi-duplex à proscrire sauf en dernier recours.
2. **Auto-transcription** : la capture locale (§ 1.1) entendrait la voix traduite et en ferait **un sous-titre de l'auditeur**. Il faut une garde : pendant qu'une synthèse joue, les résultats de la reconnaissance locale sont écartés, ou rapprochés du texte joué et retirés. **Cette garde modifie le chemin des sous-titres** : elle filtre ce que l'auditeur émet lui-même (son sous-titre et son relais), et un vrai propos dit pendant la synthèse peut être perdu. Elle se teste donc comme une évolution du sous-titre, sur les trois plateformes.
3. **Ducking** : pendant la synthèse, la voix originale distante descend (cible proposée : −12 dB, à régler) sans être coupée. Le réglage « voix traduite » laisse l'original audible en fond, ce qui préserve la prosodie et le ton. Les points d'application sont le volume de la piste distante : web `HTMLMediaElement.volume` ou un `GainNode`, iOS `RTCAudioTrack.source.volume`, Android le volume de la piste distante.
4. **Barge-in et fraîcheur** : une file par locuteur, au plus un segment en cours. Un segment qui a plus de N secondes de retard sur la parole (proposé : 4 s) est **abandonné**, jamais lu en rattrapage. Si l'auditeur parle, la synthèse s'interrompt. **Dépendance déclarée** : le signal « l'auditeur parle » vient des partiels de sa propre reconnaissance, qui ne tournent que si `TranscriptionCapturePolicy` fait capturer (panneau local ouvert ou pair qui écoute, et micro ouvert ; iOS `CaptionsMode.swift:132`, ses miroirs web et Android). Quand la capture est éteinte, le barge-in se fait par une **détection d'activité vocale sans transcription** (niveau du micro local, rien n'est envoyé), à prévoir dans le lecteur vocal. Micro coupé : pas de barge-in, rien ne part. Une réponse en retard ne doit jamais couvrir une conversation qui a avancé.
5. **Plusieurs locuteurs** : un seul segment synthétisé à la fois, dans l'ordre des `capturedAtMs`. Si deux personnes parlent en même temps, le plus ancien passe et l'autre attend ou expire.

### Comparaison

| critère | A, serveur générique | **B, appareil** | C, serveur voix clonée |
|---|---|---|---|
| premier son après le texte traduit | 300 ms à plusieurs s (GPU requis) | **~100 à 250 ms** | ≥ A |
| coût serveur par minute | élevé (GPU) | **nul** | le plus élevé |
| licence | Chatterbox ok, MMS NC | **voix système** | Chatterbox ok, MMS NC |
| E2EE | non | **oui (iOS et Android ; web non tant que #18989 tient)** | non |
| voix du locuteur | non | non | oui, avec consentement |
| nouveau transport | segments audio par le socket | **aucun** | segments audio par le socket |
| risque sur les vocaux existants | verrou Chatterbox partagé | **aucun** | instance dédiée nécessaire |

### Recommandation

**B d'abord, C plus tard et seulement si l'usage le justifie ; A n'est pas retenue.**

1. B tient la cible de latence sans GPU, ne coûte rien par minute, ne touche ni le traducteur ni la passerelle sur son chemin nominal, et c'est la **seule option compatible avec l'E2EE**. Une voix traduite qui n'existerait qu'en clair créerait une asymétrie de features que le bandeau E2EE accepte, mais qu'on n'a pas besoin de créer.
2. Le vrai risque de la feature n'est pas la synthèse, c'est **l'écho et l'auto-transcription** (bloc commun). B permet de le mesurer et de le résoudre avant de dépenser quoi que ce soit côté serveur.
3. C n'apporte qu'une chose de plus, la voix du locuteur. Cela se décide sur un usage mesuré de B (dimension 10, Utilité), après un banc GPU et une relecture `conformite-juridique`. A est dominée : elle a le coût de C sans la voix, et le rendu de B en plus lent.

---

## 3. Contrat

### 3.1 Réglage par participant

Le choix appartient à **l'auditeur**, appel par appel, avec mémoire du dernier choix. `CaptionsMode` existe déjà avec trois valeurs sur les trois plateformes : web `apps/web/src/lib/calls/call-captions.ts:17`, iOS `apps/ios/Meeshy/Features/Call/Models/CaptionsMode.swift:13`, Android `apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/call/CallCaptions.kt:12`. On les garde toutes et on en **ajoute une quatrième**, `translated-voice`. L'évolution **touche les TROIS** miroirs, dans le même lot ou dans trois lots liés :

| réglage | ce que l'auditeur entend | ce qu'il lit |
|---|---|---|
| `off` (existant) | la voix du locuteur | rien (sous-titres masqués) |
| `translated` (existant, défaut du Prisme) | la voix du locuteur | les sous-titres dans sa langue (original immédiat, puis traduction qui le rejoint) |
| `original` (existant) | la voix du locuteur | les sous-titres dans la langue d'origine du locuteur |
| `translated-voice` (nouveau) | la voix traduite, avec la voix du locuteur atténuée en fond | les sous-titres comme en `translated`, toujours visibles |

- `translated-voice` implique les sous-titres traduits : la voix ne remplace jamais le texte, elle s'y ajoute. Comme ce réglage ouvre le panneau local, il fait capturer le micro de l'auditeur (`TranscriptionCapturePolicy`), exactement comme `translated` aujourd'hui. Le cycle des valeurs (`nextCaptionsMode` sur le web) et les décodeurs des trois plateformes doivent accepter la quatrième valeur, et un client qui ne la connaît pas la lit comme `translated`.
- Si la langue du locuteur est déjà celle de l'auditeur, rien n'est synthétisé (comme `sameLanguageListeners`, `call-transcription-relay.ts:248`).
- Le choix est **local à l'auditeur** dans l'option B. Il ne quitte l'appareil que comme signal « quelqu'un écoute », qui existe déjà (`call:transcription-active`), pour que les locuteurs capturent leur micro.

### 3.2 Capacités et rétrocompatibilité

- **Option B : aucun nouvel événement n'est nécessaire au chemin nominal.** Un ancien client ne voit rien changer : il continue à recevoir et à émettre ses sous-titres. Un nouveau client face à un ancien serveur fonctionne aussi, puisque tout se passe chez lui.
- Le choix `translated-voice` n'est proposé que si l'appareil sait le faire : synthèse locale disponible pour la langue cible, et en E2EE traduction locale disponible. Sinon l'option est grisée, avec la raison. Aucun réglage n'est obligatoire et le défaut reste `translated`.
- **Une synthèse qui échoue ne fait jamais tomber l'appel** : silence, les sous-titres continuent, et un retour discret (« voix traduite indisponible pour cette langue ») s'affiche une seule fois. Jamais de `call:error` : iOS raccroche sur un code inconnu (`call-captions-admission.ts:19-23`).
- **Option C, plus tard** : capacité annoncée par le client à la jonction, champ optionnel ignoré par les anciens serveurs. Le serveur n'envoie de l'audio qu'aux sockets qui l'ont annoncée. Un ancien client ne reçoit donc jamais d'événement inconnu.

### 3.3 Événements socket proposés (non ajoutés au code)

Format `entity:action-word` avec tirets, à déclarer dans `packages/shared/types/video-call.ts` (`CALL_EVENTS`) au moment de leur livraison. Ne pas réutiliser `call:transcription-capability`, déclaré `@deprecated` (`video-call.ts:1051-1052`).

| événement | sens | option | charge (proposée) |
|---|---|---|---|
| `call:translated-voice-active` | client → serveur, fire-and-forget | B (facultatif) | `{ callId, active: boolean }` : sert uniquement à COMPTER l'usage (§ 4) et à l'indice « X t'écoute en voix traduite » si le porteur le veut (§ 6, Q3). Ne transporte aucun contenu. |
| `call:translated-voice-chunk` | serveur → client, aux seuls auditeurs qui ont annoncé la capacité et activé `translated-voice` | C | `{ callId, segmentId, targetLanguage, seq, final: boolean, codec: 'opus', sampleRate }` + trame binaire |
| `call:translated-voice-failed` | serveur → client | C | `{ callId, segmentId, reason: 'timeout' \| 'unsupported-language' \| 'busy' }` : l'auditeur retombe sur la synthèse locale (B) ou sur le texte seul |

Ces trois événements sont refusés en E2EE par la même admission que les sous-titres (`callCaptionsAdmissionOf`), fail-closed. Leur charge ne porte jamais le texte.

---

## 4. Mesures de latence, séparées du sous-titre

**Règle** : la voix a ses propres séries. Aucune série du sous-titre (`call_caption_*`) ne change de sens. Aucune étiquette ne contient d'identifiant, de langue ou de texte, comme pour les séries existantes.

### 4.1 Étapes et horloges

| étape | de → à | horloge | mesurée où |
|---|---|---|---|
| E1 sous-titre | fin d'énoncé → texte original affiché chez l'auditeur | **nouvelle** : jamais par différence entre deux horloges d'appareils. Elle se compose de E1a (locuteur, monotone : fin d'énoncé → émission du final), E1b (passerelle, monotone : réception → émission de l'original à la salle) et E1c (auditeur, monotone : réception → affichage). Le transit réseau n'est pas mesuré en absolu ; il se borne par le temps d'aller-retour de l'acquittement du socket côté locuteur | à créer : `callCaptionMetrics.ts` n'a aujourd'hui que `call_caption_translation_seconds` et `call_caption_deliveries_total` |
| E2 traduction | demande ZMQ → émission aux auditeurs | passerelle monotone | `call_caption_translation_seconds` (existant) |
| E3 réception | texte traduit reçu → mis en file vocale | client monotone | nouveau |
| E4 **premier son** | texte traduit reçu → premier échantillon joué | client monotone | nouveau, **cible < 300 ms** |
| E5 chaîne | fin d'énoncé du locuteur → premier son chez l'auditeur | composée de segments mesurés chacun sur UNE horloge monotone : E1a + RTT/2 (estimation) + E2 + RTT/2 + E4. C'est une estimation, et elle se publie comme telle | **cible expérimentale < 800 ms**, à n'affirmer que lorsque E1a, E1b et le RTT existent ; sinon on ne suit que E4 |
| E6 abandon | segment expiré, interrompu par barge-in, ou échec de synthèse | client | compteur par raison |
| (C) E7 synthèse serveur | requête `call_caption_tts` → premier morceau publié | traducteur monotone | nouveau |

On sépare le **réseau** (E1 et E3, et pour C la passerelle → client) du **calcul** (E2, E4, E7). Les cibles sont expérimentales : on les vérifie sur la mesure de B avant de décider C.

### 4.2 Où les poser

- **Client (B)** : E4 et E6 s'agrègent en fin d'appel dans la télémétrie existante `analytics` (`services/gateway/src/socketio/call-client-reports.ts`), sous forme d'histogramme agrégé (comptes par seau), jamais par segment. La passerelle les verse dans deux séries : `call_translated_voice_first_audio_seconds` (histogramme, seaux 0.05 → 3 s, pas de `platform` tant qu'on n'en a pas besoin) et `call_translated_voice_dropped_total{reason}`, avec `reason ∈ {stale, barge_in, synth_error, unsupported}`, à côté de `callCaptionMetrics.ts`.
- **Traducteur (C seulement)** : étendre `utils/translator_metrics.py` avec `translator_call_tts_first_chunk_seconds` (histogramme) et `translator_call_tts_rejections_total{reason}`. Ajouter `"call_tts"` aux files de `QUEUE_POOLS` (`translator_metrics.py:30`) si une voie dédiée est créée, pour que `translator_queue_depth{pool="call_tts"}` la montre. Ne pas réutiliser `audio_pipeline_seconds{stage="tts"}` (`utils/audio_pipeline_metrics.py:25`) : il mesure les vocaux, et le mélange rendrait ses deux lectures fausses.
- **Lecture** : p50, p95 et p99 par série, sur la fenêtre de recette staging, puis en production à l'activation. On ne cite jamais un pourcentage sans son nombre d'échantillons.

---

## 5. Découpe en issues de livraison (à ouvrir après validation, PAS maintenant)

Chaque incrément suit le principe « à côté → bascule → retrait » : il s'ajoute derrière un drapeau éteint par défaut, s'active après mesure, et l'ancien comportement reste tant que la nouvelle voie n'est pas mûre.

1. **Banc de mesure de la synthèse locale** (iOS, Android, web) : un témoin en build de développement lit un texte traduit fixe et mesure E4 sur appareil réel (S8, iPhone, Chrome). *Fin* : p50 et p95 de E4 par plateforme publiés dans l'issue ; décision « B tient < 300 ms » ou non.
2. **Mesure de l'écho et de l'auto-transcription** : appel à deux sur appareils réels, haut-parleur puis écouteurs. On mesure si le locuteur entend sa voix traduite et si la capture locale de l'auditeur transcrit la synthèse. *Fin* : choix du remède (a), (b) ou (c) du bloc commun consigné dans l'issue, par plateforme.
3. **Télémétrie E4 et E6, AVANT tout lecteur** : agrégat dans `analytics` de fin d'appel, les deux séries passerelle du § 4.2, et les nouvelles mesures E1a/E1b/E1c, avec des tests de bornes des étiquettes. *Fin* : séries visibles sur le port interne en staging, rétrocompatible (un ancien client n'envoie rien, rien ne casse). Les recettes des incréments 4 à 6 se lisent ainsi sur des séries, pas sur des impressions.
4. **Lecteur vocal iOS derrière drapeau** : file par locuteur, fraîcheur (abandon > 4 s), barge-in (partiels locaux quand la capture tourne, détection d'activité vocale sans transcription sinon), ducking de la piste distante, garde anti-auto-transcription, remède d'écho retenu, envoi de E4 et E6. **Ce lot touche le chemin des sous-titres** : la garde filtre la capture locale de l'auditeur. Ses témoins de sous-titre existants doivent rester verts, et un témoin nouveau prouve qu'un propos de l'auditeur hors synthèse part intact. *Fin* : tests de comportement verts (file, expiration, barge-in avec et sans capture, garde), `ios.yml` vert, recette à deux iPhones lue sur les séries de l'incrément 3.
5. **Lecteur vocal Android derrière drapeau**, même contrat (mêmes états, mêmes gestes), lecture en `USAGE_VOICE_COMMUNICATION`. *Fin* : `assembleDebug` + `testDebugUnitTest` verts sur `android.yml`, recette S8.
6. **Lecteur vocal web derrière drapeau** : voix `localService` seules, refus explicite si aucune voix locale pour la langue. *Fin* : suite `apps/web` verte, budgets de chunk tenus (chargement à la demande, comme `call_captions`), recette Chrome et Safari.
7. **Réglage `translated-voice`, quatrième valeur de `CaptionsMode`, sur les TROIS plateformes** (web `call-captions.ts:17`, iOS `CaptionsMode.swift:13`, Android `CallCaptions.kt:12`), option grisée avec sa raison quand l'appareil ne sait pas faire, et mémoire du dernier choix. Un client qui ne connaît pas la valeur la lit comme `translated`. *Fin* : vues iso iOS, Android et web ; lecteur d'écran ; libellés dans les 7 langues.
8. **Sous-titres E2EE par data channel seulement** (préalable à toute voix traduite E2EE) : en conversation `e2ee`, la capture du LOCUTEUR s'ouvre (aujourd'hui `CallCaptionsGate` la ferme, `CallCaptionsGate.swift:28`, et ses miroirs). Les entrées ne partent que par le data channel `transcription`. Le relais `call:transcription-segment` et son repli quand le canal est fermé sont **interdits** : aujourd'hui `emitFinalSegment` émet sur les deux (`CallTranscriptionService.swift:565-583`), comme le web (`call-captions-controller.ts:158-159`) et Android (`CallOwnSpeechCapability.kt:92-93`). Canal fermé ⇒ pas de sous-titre, jamais le socket. Rien n'est persisté pour le journal d'après l'appel. Passe par `crypto-e2ee` et `auditeur-adversarial`. *Fin* : témoin « aucun `call:transcription-segment` émis en `e2ee`, canal ouvert ou fermé » sur les trois plateformes ; la porte passerelle (`call-captions-admission.ts`) reste en place comme second verrou ; audit rendu.
9. **Voix traduite en appel E2EE (iOS et Android)** : traduction sur l'appareil du texte reçu de pair à pair (incrément 8), puis synthèse locale. Sur le web, refus explicite tant que #18989 tient. Passe par `auditeur-adversarial` et `crypto-e2ee` : on vérifie que rien ne quitte l'appareil. *Fin* : témoin « aucun octet de texte vers la passerelle en `e2ee` », audit rendu.
10. **(Conditionnel) Banc GPU pour l'option C** : instance dédiée, Chatterbox Turbo et multilingue, découpe en morceaux de phrase, E7 mesuré, coût par minute chiffré, relecture `conformite-juridique` du consentement du locuteur. *Fin* : une issue `décision-produit` qui chiffre C ; aucun déploiement avant le feu vert du porteur.
L'activation en production (bascule du drapeau) est un lot à part, après la recette staging des incréments 3 à 7. Les incréments 8 et 9 ont leur propre bascule, après audit. Le retrait éventuel du drapeau se fait à zéro régression mesurée.

---

## 6. Questions ouvertes pour le porteur

1. **Voix système ou voix du locuteur ?** Accepte-t-on une voix système (B) comme première version, la voix clonée (C) restant une étude à chiffrer ?
2. **Haut-parleur** : si l'écho ne se résout pas proprement (incrément 2), réserve-t-on la voix traduite aux écouteurs et au casque ?
3. **Transparence envers le locuteur** : faut-il lui montrer « Awa t'écoute en voix traduite » ? Cela demanderait `call:translated-voice-active`.
4. **Web** : exclut-on toute voix `speechSynthesis` non locale (servie par un tiers), y compris hors E2EE ? Recommandé : oui.
5. **E2EE sur le web** : accepte-t-on que la voix traduite E2EE n'existe que sur iOS et Android tant que la porte #18989 tient, l'interface le disant ?
6. **Défaut** : la voix traduite reste-t-elle toujours désactivée par défaut, activée seulement par l'auditeur ? Recommandé : oui.

---

## Ce qui reste incertain dans ce brouillon

- La licence exacte de Chatterbox (Apache 2.0 dans le code, MIT dans #9227) : les deux sont commerciales, aucune décision n'en dépend, mais il faut aligner le code et l'issue. La présence éventuelle d'un filigrane audio (Perth) dans les sorties Chatterbox est aussi **à vérifier**.
- La présence d'un GPU en production, à vérifier sur le serveur.
- Toutes les latences des options (§ 2) sont des hypothèses, qui ne valent qu'après les incréments 1, 2 et 10.
- Le traitement local ou distant de la Web Speech API par navigateur : déjà vrai pour les sous-titres d'aujourd'hui, hors du périmètre de cette issue, mais à ouvrir en issue si ce n'est pas déjà fait.
