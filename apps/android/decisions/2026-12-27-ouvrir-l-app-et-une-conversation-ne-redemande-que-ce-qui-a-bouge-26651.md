# Ouvrir l'app et une conversation ne redemande que ce qui a bougé (2026-12-27, #26647, #26648, #26649, #26651, #26657, #26660)

**Décision.**
- **Les lois vivent dans `:core:model`, les classes ne font que brancher.** `SessionTransitionPlan` (qui se relit à un retour, une reconnexion, un changement de session), `ForegroundCatchUps`, `RetryDecision`, `DeliveryReceiptLaw`, `ActiveCallRowLaw`, `MessagePrefetchPlan`, `MessageWindowQuery` : un seul endroit dit quand une requête part.
- **Précharger un fil, c'est faire sa lecture d'ouverture d'avance** : même requête, même écriture, même instant de fraîcheur (`MessageCacheSource.preload`). L'ouvrir dans les deux minutes ne redemande rien, ensuite un 304 suffit.
- **« Ce fil est déjà lu » se déduit de `sync_meta`**, jamais d'une marque de plus : la ligne est propre au compte et purgée avec lui.
- **Une relance attend le plus grand de l'échelle et de `Retry-After`, plus 0 à 20 % de hasard.** Quitter l'écran l'annule, et un rattrapage de fond n'est jamais rejoué : son prochain déclencheur s'en charge.
- **Toute économie qui dépend d'une passerelle récente garde son repli** : clé absente, capacité non annoncée, ligne mince ou champ inconnu ramènent à la lecture d'avant.

**Amendé le 2026-12-28 (#26646, #26647, #26651, #26653, #26657, #26688).**
- **Un geste sur un message part par la socket déjà ouverte** (réagir, retirer, éditer, supprimer), avec accusé ; sans socket, sans accusé ou sur un refus sans code décisif, la route REST redit le même geste (idempotent) et son statut fait foi. Une édition qui CHANGE la langue reste en REST : une passerelle d'avant C22 la perdrait en silence, et rien n'annonce au client que la sienne la lit.
- **La lecture passe par `/receipts`** comme la remise, avec le même repli que les autres alias (`404 Not Found` → l'ancienne route).
- **Revenir dans l'app fait UNE lecture de réglages** : `GET /me/preferences?include=translation-display` porte les règles de traduction (relues à chaque retour, #26310). Un 304 ne les confirme que si la réponse gardée les portait (`ServedTranslationRules.coveredBy`) ; sinon leur route les relit.
- **Les auteurs d'une page de messages voyagent réduits** (`identity-ref-messages`, `AuthorCompletingMessageApi`) dès que le téléphone connaît quelqu'un, et se complètent avant Room ; une identité qui manque fait relire la page entière. La lecture d'un seul message (push, message cité) reste entière.
- **Une suite de messages se traduit en une demande par langue** (C19, 40 ms pour réunir le geste) ; un 400 est retenu pour la session.
- **L'échec d'une relecture est une VALEUR du flux** (`CacheResult.Failed`, la copie tenue et la panne) : le `when` de chaque écran doit dire ce qu'il en fait. `ChromeViewModel` ne lit aucune valeur : il tient seulement le cache des notifications en vie, le badge garde son dernier compte.
- **Une attente demandée de plus d'une minute est abandonnée** et rend l'échec ; un 503 signé de redéploiement se rejoue vite. Les lectures que personne n'attend passent par `withoutReplay` : une file à part, bornée, jamais rejouée.
- **Un rattrapage qui arrive avant le compte l'attend** (`AccountAwaitedRead`), au lieu d'être perdu ou de partir deux fois.
- **Au retour, la liste apporte aussi la fenêtre des fils changés** (C21, `JoinedThreadWindows`) : au plus dix fils par page de `/sync`, chacun écrit comme sa lecture d'ouverture, avec son validateur. Fenêtre absente ou passerelle plus ancienne : le fil se lit seul, comme avant.
- **Un accusé qui n'annonce que le dernier message d'un lot ne fige plus les coches d'avant** : tant qu'un message plus ancien est moins avancé que ce que le même lecteur a déjà confirmé, la relecture part sans validateur, une fois, et la page entière règle les coches.
- **Le nombre de requêtes d'un lancement a un plafond écrit** (#26689, `LaunchRequestBudgetTest`), et tout fichier qui écoute la connexion de la socket y déclare ce qu'il coûte.
- **Les réglages d'une personne se gardent 30 s et se lisent une fois pour plusieurs écrans** (`PersonSettingsReader`, `PeopleReads`) ; un lien baissé ailleurs (`relation:level-lowered`) les oublie aussitôt.
- **Validateur gardé en mémoire** pour les états de mes proches, les notifications et mon profil de session (`KeptReads`) : jamais sur le disque.

**Ce que cela coûte.**
- Une page ne porte que les traductions que le lecteur lit : hors ligne, « voir dans une autre langue » n'offre que celles déjà gardées.
- Un fil court déjà lu n'est plus relu au défilement de la liste : un changement de régime (chiffrement) s'y apprend à l'ouverture ou par la socket.

**Écarté.** Un magasin générique de validateurs (ETag) pour toutes les lectures : il n'épargne que des octets et peut figer une valeur ; une lecture `after=` au préchargement, qui manquerait les éditions, les suppressions et les réactions.

**Preuve (2026-12-28).** `CacheFirstFlowTest`, `MessageGestureSocketTest`, `MessageGestureDeliveryTest`, `ConversationSendersTest`, `PreferencesCatchUpTest`, `TranslationDisplaySyncTest`, `TranslationRequestsServiceTest`, `TranslationRequestCenterTest`, `KnownMessageAuthorsTest`, `PeopleReadsTest`, `JoinedThreadWindowsTest`, `MessageWindowLiveReceiptsTest`, `LaunchRequestBudgetTest` (`:sdk-core`) ; `SocketAbsenceTest`, `LiveReceiptsContinuityTest` (`:core:model`) ; `AuthorCompletingMessageApiTest`, `KeptReadInterceptorTest`, `ReplayingCallFactoryTest` (`:core:network`).

**Preuve.** `SessionTransitionPlanTest`, `ForegroundCatchUpsTest`, `RetryDecisionTest`, `DeliveryReceiptLawTest`, `ActiveCallRowLawTest`, `MessagePrefetchPlanTest`, `MessageWindowQueryTest` (`:core:model`) ; `ReplayingCallFactoryTest`, `MessageWindowInterceptorTest` (`:core:network`) ; `ThreadPreloadTest`, `ThreadRevalidationsTest`, `ConversationListMessagePrefetcherTest` (`:sdk-core`).
