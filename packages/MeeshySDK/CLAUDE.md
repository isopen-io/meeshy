# packages/MeeshySDK - Swift SDK pour iOS

> ## ⛔ Aucune feature sans issue — règle de démarrage (directive 2026-08-26)
> **Avant d'écrire la première ligne d'une feature, d'une amélioration ou d'un correctif non trivial**, ouvrir (ou retrouver) son **issue** dans `isopen-io/meeshy`, la placer dans un **milestone précis** (nommé par le résultat attendu, avec échéance) et l'inscrire au projet « Meeshy — pilotage » (https://github.com/orgs/isopen-io/projects/1) avec `Status = In Progress`. Le commit qui livre la ferme (`Closes #n`) avec sa preuve (gate, mesure, PR). **Une tâche sans issue n'existe pas ; un travail sans milestone n'est pas planifié.** Ce qu'on découvre en chemin (dette, dimension non mûre, suivi) devient une issue à son tour — jamais une ligne dans un fichier ou une page. Détail : § « Pilotage du développement » du `CLAUDE.md` racine.

## Purpose
SDK Swift modulaire fournissant les services core (auth, networking, sockets, cache, notifications) et les composants UI rutilisables pour l'app iOS Meeshy. Spar en deux targets pour permettre l'utilisation du SDK sans la couche UI.

## REGLE CRITIQUE — SDK Purity (NON NEGOTIABLE)

**Le SDK fournit des building blocks. L'app compose ces blocks pour exprimer l'UX produit.**

Ne JAMAIS mettre dans le SDK du code qui :
- **Orchestre plusieurs services SDK pour exprimer une cascade UX produit** (ex : "cherche en cache → sinon résous via policy → sinon télécharge").
- **Encode une décision produit Meeshy-specific** ("auto-DL quand WiFi + prefs OK", "afficher banner Y quand X").
- **Lit/appelle des shared singletons nommés Meeshy** + applique une règle "quand faire X" (CacheCoordinator stores nommés, MediaDownloadPreferencesStore, NetworkConditionMonitor en combinaison avec une décision).
- **Résout des URLs via `MeeshyConfig.resolveMediaURL`** + cascade sur d'autres helpers.

Ce code va dans `apps/ios/Meeshy/Features/Main/Views/` (ou ViewModels selon le cas).

### Tableau de placement

| Type | Placement | Exemples |
|---|---|---|
| Atomes purs (UIViewRepresentable, CALayer subclass) | SDK | `MeeshyVideoSurface`, `MeeshyVideoThumbnail` |
| Composants View polymorphes paramétrés opaques | SDK | `MeeshyVideoPlayer(style:controls:frame:performance:)` |
| Models, types, schemas | SDK (`MeeshySDK/Models/`) | `MeeshyMessageAttachment`, `VideoAvailability` |
| Rule engines stateless (pures functions) | SDK | `MediaDownloadPolicyEngine.shouldAutoDownload` |
| Services low-level | SDK | `APIClient`, `CacheCoordinator`, `NetworkConditionMonitor` |
| Stores de préférences | SDK | `MediaDownloadPreferencesStore` |
| State machines internes | SDK (internal) | `SyncEngineState` |
| **View wrappers cascadant cache + policy + downloader** | **APP** | `VideoAvailabilityResolver` |
| **Downloaders qui parlent au CacheCoordinator nommé du produit** | **APP** | `AttachmentDownloader` |
| **ViewModels** | APP | `ConversationViewModel`, `FeedViewModel` |
| **Décisions UX produit** | APP | tout View qui encode "cette feature Meeshy fonctionne comme ça" |

### Test du grain (à appliquer AVANT de déposer un fichier sous `packages/MeeshySDK/`)

1. Le composant **prend des paramètres opaques** et reste agnostique du produit ? → SDK candidat.
2. Le composant **lit/appelle des shared singletons Meeshy** + encode des règles "quand faire X" ? → APP.
3. Le composant **résout des URLs via MeeshyConfig** + cascade ? → APP.
4. Le composant **applique une cascade de fallbacks UX** ? → APP.

### Précédent (à ne pas répéter)

2026-05-24 : `VideoAvailabilityResolver` puis `AttachmentDownloader` ont initialement été placés au SDK sous prétexte de "réutilisable". Rollback (commit `83e55297c`) après challenge user — ces deux orchestrent les SDK building blocks pour exprimer des décisions UX Meeshy, donc app-side. "Réutilisable" tout court n'est PAS un critère suffisant pour justifier un placement SDK ; l'**atomicité** l'est.

## Tech Stack
- Swift 6 (swift-tools-version 6.2), iOS 16.0+
- Swift Package Manager (SPM)
- Dépendances externes déclarées par `Package.swift` : Socket.IO Client 16.1.1, Starscream 4.0.8 (la version que Socket.IO résout déjà, pour vérifier le serveur du WebSocket, #26648), GRDB 6.29.3 (cache SQLite), WebRTC 146.0.0 (appels), Lottie 4.6.1 (MeeshyUI), `LibSignalClient` (paquet local, MeeshyE2EE) ; swift-snapshot-testing pour les tests seulement
- Cibles : `MeeshyCore`, `MeeshySDK`, `MeeshyUI`, `MeeshyE2EE` (+ le support de test)
- URLSession natif (HTTP)
- Combine (streams ractifs)

## Structure
```
Sources/
MeeshySDK/                      -> Target core (logique mtier)
  MeeshySDK.swift              -> Point d'entre, version, config
  Configuration/
    MeeshyConfig.swift         -> Configuration centralise (URLs, timeouts)
  Auth/
    AuthManager.swift          -> Singleton auth, token storage, session
    AuthService.swift          -> API calls auth (login, register, refresh)
    AuthModels.swift           -> LoginRequest/Response, RegisterRequest
    MeeshyUser.swift           -> MeeshyUser (modele utilisateur) + conformance CacheIdentifiable
    SavedAccount.swift         -> SavedAccount (multi-compte)
  Networking/
    APIClient.swift            -> Client HTTP gnrique async/await
    SocketConfig.swift         -> Configuration Socket.IO
  Sockets/
    MessageSocketManager.swift -> WebSocket messages temps rel
    SocialSocketManager.swift  -> WebSocket feed social (posts, stories)
  Models/
    MeeshyConversation.swift   -> MeeshyConversation (accentColor, resolvedLastMessagePreview)
    ConversationModels.swift   -> Conversation, ConversationMember
    MeeshyMessage.swift        -> MeeshyMessage ; APIMessage.swift, APITextTranslation.swift -> modeles API
    PostModels.swift           -> Post, PostComment
    FeedPost.swift             -> FeedPost, FeedComment.swift, FeedMedia.swift
    StoryItem.swift            -> StoryItem, StorySlide.swift, StoryGroup.swift, StoryEffects.swift
    UserModels.swift           -> UpdateProfileRequest/Response, changement e-mail/telephone
    APINotification.swift      -> APINotification ; NotificationContext.swift (MeeshyNotificationType vit dans MeeshyCore/Models/)
  Cache/
    CachePolicy.swift          -> TTL, staleTTL, maxItemCount, StorageLocation, predefined policies
    CacheIdentifiable.swift    -> Protocol for cached models (requires `id: String`)
    CacheResult.swift          -> .fresh(T,age) / .stale(T,age) / .expired / .empty
    CacheStoreProtocols.swift  -> ReadableCacheStore + MutableCacheStore protocols
    GRDBCacheStore.swift       -> Generic actor: L1 Dictionary + L2 GRDB, dirty tracking, LRU
    DiskCacheStore.swift       -> Actor: L1 NSCache + L2 FileManager, SHA256 naming, budget eviction
    CacheBox.swift             -> NSCache wrapper for Sendable values
    CacheCoordinator.swift     -> Actor singleton: typed stores, Socket.IO subscriptions, lifecycle
    AudioPlayerManager.swift   -> Lecture audio
    PhotoLibraryManager.swift  -> Accs photos
  Theme/
    ColorGeneration.swift      -> Gnration couleurs depuis hash
  Notifications/
    PushNotificationManager.swift -> APNs push (Firebase n'est pas une dépendance du SDK)

MeeshyUI/                       -> Target UI (composants SwiftUI)
  Theme/
    ColorExtensions.swift      -> Color(hex:) extension
  Auth/
    MeeshyForgotPasswordView.swift -> Mot de passe oublié
    MeeshyNewPasswordView.swift -> Nouveau mot de passe
    SignupForm.swift, PasswordChangeForm.swift, ForgotPasswordInput.swift
    Components/
      AuthTextField.swift      -> Champ de saisie auth
      MeeshyPasswordField.swift -> Champ mot de passe
      PasswordStrengthIndicator.swift -> Indicateur force mdp
      LanguageSelector.swift   -> Slecteur de langue
      CountryPicker.swift      -> Slecteur de pays
```

## Architecture

### Dual-Target Design
```
MeeshySDK (core)     -> Pas de dpendance SwiftUI
    ^
    |
MeeshyUI (views)     -> Dpend de MeeshySDK, importe SwiftUI
```
- **MeeshySDK**: Logique pure (auth, networking, sockets, cache, models)
- **MeeshyUI**: Composants SwiftUI (auth screens, form fields)

### Singletons
Tous les managers sont des singletons:
```swift
AuthManager.shared
APIClient.shared
MessageSocketManager.shared
SocialSocketManager.shared
CacheCoordinator.shared   // Actor singleton, typed stores
PushNotificationManager.shared
```

### Networking
- `APIClient`: Client HTTP gnrique avec `async/await`
- Token refresh automatique avec retry sur 401
- Dcodage date ISO8601 avec secondes fractionnaires
- Timeout configurable via `MeeshyConfig`

### Socket.IO
- Deux managers spars: messages et social (reconnexion indpendante)
- Events publis via Combine `PassthroughSubject`
- Convention: `entity:action-word` (hyphens, pas underscores)

### Unified Cache System
- **CacheCoordinator** (actor singleton): single entry point for all cached data
  - `.conversations`, `.messages`, `.participants`, `.profiles` → `GRDBCacheStore` (L1 Dictionary + L2 GRDB SQLite)
  - `.images`, `.audio`, `.video` → `DiskCacheStore` (L1 NSCache + L2 FileManager)
- **CachePolicy**: configurable TTL, staleTTL (stale-while-revalidate), maxItemCount per data type
- **CacheResult<T>**: `.fresh(T, age)` / `.stale(T, age)` / `.expired` / `.empty`
- **GRDBCacheStore**: dirty tracking with 2s debounce + 10s max cap, LRU eviction
- **DiskCacheStore**: SHA256 file naming, budget eviction, static UIImage cache
- **Socket.IO subscriptions**: CacheCoordinator subscribes to 17+ events for real-time cache updates
- **Lifecycle**: background flush, memory warning eviction via NotificationCenter

### Accent Color — Couleur dynamique par conversation

Chaque conversation a une couleur d'accent unique et deterministe, calculee a partir de ses metadonnees.

**Algorithme** (`Theme/ColorGeneration.swift` → `DynamicColorGenerator`) :
```
primaryHex = blend(
  languageColor × 0.30,   // french=#3498DB, english=#E74C3C, spanish=#F39C12...
  typeColor    × 0.30,   // direct=#FF6B6B, group=#4ECDC4, community=#9B59B6...
  themeColor   × 0.40    // work=#3498DB, social=#E91E63, gaming=#2ECC71...
)
secondaryHex = hueShift(primary, +30°)
accentHex    = hueShift(primary, −30°)
saturationBoost = min(1.0, memberCount / 100) × 0.2
```

**Acces** (`Sources/MeeshySDK/Models/MeeshyConversation.swift` → `MeeshyConversation`) :
- `conversation.accentColor` → `String` (hex primary, propriete calculee)
- `conversation.colorPalette` → `ConversationColorPalette { primary, secondary, accent, saturationBoost }`
- `MeeshyConversation.computeColorPalette(type:title:identifier:language:theme:memberCount:)` → construit le `ConversationContext { name, type, language, theme, memberCount }` et appelle `DynamicColorGenerator.colorFor(context:)` (aucun accesseur ne l'expose sur la conversation)

**Fallback** : `DynamicColorGenerator.colorForName(name)` → hash du nom dans une palette de 20 couleurs vibrantes

**Regles** :
1. TOUJOURS utiliser `conversation.accentColor` dans les vues conversation (jamais hardcoder une couleur)
2. Pour les sender names : `DynamicColorGenerator.colorForName(senderName)`
3. Les couleurs semantiques (error, success, warning) restent statiques (`MeeshyColors`)
4. Les composants enfants (sheets, overlays) DOIVENT recevoir `accentColor` en parametre

### Prisme Linguistique — Models & Socket

Le SDK fournit les types API et la communication temps reel pour le prisme linguistique :

**Models SDK** (`Sources/MeeshySDK/Models/APITextTranslation.swift`, `Sources/MeeshySDK/Models/APIMessage.swift`) :
- `APITextTranslation` : Traduction brute depuis l'API (id, messageId, sourceLanguage, targetLanguage, translatedContent, translationModel, confidenceScore)
- `APIMessage.translations: [APITextTranslation]?` : Traductions pre-chargees avec le message via REST

**Model App** (`apps/ios/Meeshy/Features/Main/ViewModels/ConversationViewModel.swift`) :
- `MessageTranslation` : Type domain cote app (pas dans le SDK) pour les traductions en cache dans le ViewModel

**Socket** (`Sockets/MessageSocketManager.swift`) :
- `requestTranslation(messageId:targetLanguage:)` : Demande de traduction on-demand
- `translationReceived` : `PassthroughSubject<TranslationEvent, Never>` pour les traductions reçues en temps réel
- Evenements : `translation:request` (client → server), `translation:completed` (server → client)

**Resolution** : La logique de resolution de langue preferee est dans le ViewModel de l'app (pas dans le SDK). Le SDK fournit les donnees brutes, l'app decide de l'affichage.

## Notifications In-App — Role du SDK

Le SDK fournit **`NotificationToastManager`** (`Sources/MeeshySDK/Notifications/NotificationToastManager.swift`) pour afficher les toasts in-app declenches par des **evenements reseau** : push APN recus en foreground, evenement socket `notification:new`, etc.

L'app (`apps/ios/`) fournit en complement `FeedbackToastManager` pour les feedbacks d'**actions utilisateur locales** (succes/erreur API apres tap). Les deux managers sont separes et ne doivent JAMAIS s'afficher en meme temps pour le meme evenement. Voir `apps/ios/CLAUDE.md` section "Notifications In-App" pour les 4 regles imperatives.

Vue UI associee : `Sources/MeeshyUI/Notifications/NotificationToastView.swift` (avatar + nom expediteur + titre conv + tap = deep link).

A ne pas confondre avec les composants qui gerent l'**entite** Notification (listing, prefs) :
- `NotificationCoordinator` (unread count, badge, widget)
- `PushNotificationManager` (plomberie APNs low-level)
- `NotificationService` (REST CRUD)
- `NotificationListView`, `NotificationRowView` (UI listing)
- `UserNotificationPreferences+Filter`

## Visual Identity — Indigo Brand

The Meeshy brand identity is built on an **Indigo gradient** derived from the logo SVGs.

### Logo
- **Light mode**: Gradient background (`#6366F1` -> `#4338CA`) + white stacked-dashes icon
- **Dark mode**: Black background (`#000000`) + gradient stacked-dashes icon (`#6366F1` -> `#4338CA`)
- Icon: Three horizontal lines of decreasing length, left-aligned, rounded caps

### Brand Color System (`MeeshyUI/Theme/MeeshyColors.swift`)
```
Indigo Scale (the full palette):
  indigo50  #EEF2FF   indigo100 #E0E7FF   indigo200 #C7D2FE
  indigo300 #A5B4FC   indigo400 #818CF8   indigo500 #6366F1  <- primary
  indigo600 #4F46E5   indigo700 #4338CA  <- primary deep
  indigo800 #3730A3   indigo900 #312E81   indigo950 #1E1B4B

Semantic: success=#34D399  error=#F87171  warning=#FBBF24  info=#60A5FA
```

### Gradients
- **`brandGradient`**: `#6366F1` -> `#4338CA` (top-leading -> bottom-trailing) — THE signature
- **`brandGradientLight`**: `#818CF8` -> `#6366F1` — secondary elements
- **`brandGradientSubtle`**: indigo300@30% -> indigo500@30% — tinted backgrounds
- **`avatarRingGradient`**: indigo500 -> indigo400 -> indigo500 — avatar borders

### Theme Colors (`MeeshyUI/Theme/ThemeManager.swift`)
| Token | Dark | Light |
|-------|------|-------|
| `backgroundPrimary` | `#09090B` | `#FFFFFF` |
| `backgroundSecondary` | `#13111C` | `#F8F7FF` |
| `backgroundTertiary` | `#1E1B4B` | `#EEF2FF` |
| `textPrimary` | `#EEF2FF` | `#1E1B4B` |
| `textSecondary` | `#A5B4FC` | `#4338CA@60%` |
| `textMuted` | `#818CF8@50%` | `#6366F1@40%` |
| `inputBackground` | `#16142A` | `#F5F3FF` |
| `inputBorder` | `#312E81@60%` | `#C7D2FE` |

### Rules
1. The Indigo gradient is sacred — always `#6366F1` -> `#4338CA`
2. New code MUST use `indigo50`-`indigo950` or semantic names (`success`, `error`, etc.)
3. Legacy aliases (`pink`, `coral`, `cyan`, `teal`, etc.) are `@available(*, deprecated)` — do not use
4. Glass effects use `.ultraThinMaterial` tinted with Indigo, not neutral
5. Ambient orbs use Indigo family colors (indigo500, indigo700, indigo400, indigo300)

## Conventions
> **Cohésion d'abord (directive porteur 2026-10-19, #10988) — PRIORITAIRE sur le budget de lignes.** Garde : `apps/ios/scripts/check_cohesion_budget.sh` (cliquet CI, référence `apps/ios/scripts/cohesion-budget.json`).
> 1. Un type a UNE responsabilité.
> 2. Une fonction tient sur un écran : <= 80 lignes (cliquet).
> 3. Une vue SwiftUI se compose de sous-vues qui reçoivent des valeurs, des `Binding` et des closures.
> 4. L'état privé reste `private` ; l'élargir pour une extension sœur est une exception justifiée.
> 5. `Type+X.swift` n'est PAS une décomposition : un type se mesure en UNITÉ (déclaration + extensions du module, cliquet <= 1 500 lignes). Extraire un vrai type cohésif, pas un fichier.
> 6. Le budget de lignes par fichier (1000–1200) n'est plus qu'un indicateur secondaire.


### Nommage
```swift
class ServiceName { }           // PascalCase classes
struct DataModel: Codable { }   // PascalCase structs
func fetchData() async { }     // camelCase fonctions
let maxRetryCount = 3           // camelCase constantes locales
static let shared = Service()   // Singletons
```

### Patterns
```swift
// Modle Decodable avec CodingKeys
struct APIResponse: Decodable {
    let id: String
    let title: String?

    enum CodingKeys: String, CodingKey {
        case id, title
    }
}

// Conversion API -> Domain
extension APIModel {
    func toDomain() -> DomainModel {
        DomainModel(id: id, name: title ?? "Default")
    }
}

// Combine subscriptions
private var cancellables = Set<AnyCancellable>()
socketManager.messagePublisher
    .receive(on: DispatchQueue.main)
    .sink { [weak self] message in
        self?.handleMessage(message)
    }
    .store(in: &cancellables)
```

### Error Handling
```swift
do {
    let result = try await apiClient.request(endpoint)
} catch let error as APIError {
    // Erreur rseau type
} catch {
    // Erreur inattendue
}
```

## Testing

### Running Tests
```bash
# Via xcodebuild (required — swift test doesn't link UIKit)
xcodebuild test -scheme MeeshySDK-Package \
  -destination 'platform=iOS Simulator,name=iPhone 16 Pro' -quiet

# Filter specific test suite
xcodebuild test -scheme MeeshySDK-Package \
  -destination 'platform=iOS Simulator,name=iPhone 16 Pro' \
  -only-testing:MeeshySDKTests/ConversationServiceTests
```

### Test Targets
- `MeeshySDKTests` → Tests for MeeshySDK core (models, services, networking, auth)
- `MeeshyUITests` → Tests for MeeshyUI components (plusieurs centaines de fichiers : vues, kit, gardes de source, snapshots)

### Test Organization
```
Tests/
├── MeeshySDKTests/
│   ├── Models/        → Codable roundtrip, toDomain() conversion tests
│   ├── Services/      → Service tests with MockAPIClient
│   ├── Networking/    → APIResponse, APIError, APIClient tests
│   ├── Auth/          → AuthService, AuthManager tests
│   └── Mocks/         → MockAPIClient (shared test infrastructure)
└── MeeshyUITests/     → UI component tests
```

### MockAPIClient
All service tests use `MockAPIClient` (in `Tests/MeeshySDKTests/Mocks/`):
```swift
let mock = MockAPIClient()
mock.stubResponse(endpoint: "/conversations", data: [...])
let service = ConversationService(api: mock)
let result = try await service.list(offset: 0, limit: 30)
```

### Convention
- Swift Testing (`@Test`, `#expect`) for pure model decoding tests
- XCTest for service tests requiring async/await patterns
- JSONStub pattern for creating test fixtures from JSON strings
- Le nombre de tests se mesure (`find Tests -name '*.swift' | wc -l`), il ne se recopie pas ici

## Relation avec apps/ios
- `apps/ios/Meeshy/` importe `MeeshySDK` et `MeeshyUI` via SPM local
- Les modèles dans `apps/ios/Meeshy/Features/Main/Models/` utilisent les types SDK comme base
- `APIConversation` (SDK, `Sources/MeeshySDK/Models/ConversationModels.swift`) se convertit en `MeeshyConversation` par `toConversation(currentUserId:)`
- Les services app (AuthManager, APIClient) sont ceux du SDK via `.shared`

## Scurit
- Tokens JWT et VoIP stocks dans Keychain (`AuthManager` via `KeychainStoring`/`KeychainManager`, `KeychainVoIPTokenStore` derrière `VoIPTokenStoring`, adossé à `KeychainManager` et `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) — la migration UserDefaults -> Keychain est termine (`KeychainManager.migrateFromUserDefaults`, cls legacy uniquement). `UserDefaults` ne sert plus qu'aux prfrences non sensibles.
- HTTPS enforc via App Transport Security ; TLS pinning (SPKI) partag entre `APIClient` et `MessageSocketManager` via `CertificatePinningDelegate`

## Build
```bash
# Build SDK seul
cd packages/MeeshySDK
swift build

# Build avec l'app (via SPM local dependency)
./apps/ios/meeshy.sh build
```

## Tests
```bash
swift test                           # Tous les tests
swift test --filter MeeshySDKTests   # Tests SDK uniquement
```

## Rgles cls
1. **Pas de dpendance SwiftUI dans MeeshySDK** (uniquement dans MeeshyUI)
2. **Dépendances externes au minimum** : celles de `Package.swift` (Socket.IO, Starscream, GRDB, WebRTC, Lottie, `LibSignalClient`) et aucune autre sans décision dans `decisions.md`
3. **Actor pour le cache** (pas class, pour thread safety)
4. **Combine pour les streams**, async/await pour le single-value
5. **Modles Decodable** avec CodingKeys explicites
6. **Conversion API -> Domain** via extensions `toDomain()`
7. **Consulter `decisions.md`** pour les choix architecturaux et leurs justifications

## Pilotage & maturité (règle transverse — détail dans le `CLAUDE.md` racine)
- **Le pilotage se fait EXCLUSIVEMENT sur GitHub** (projet « Meeshy — pilotage », milestones, issues) : toute tâche de ce répertoire est une issue au titre sémantique, passée `In Progress` au démarrage et fermée par le commit qui la livre (`Closes #n`). Pas de `todo.md`, pas de page « progress » ; les artifacts servent aux brouillons, au design et aux comptes rendus — jamais à l'état.
- **Chaque feature est portée à maturité sur les treize dimensions** (sécurité, performance, mémoire, fluidité, accessibilité, cohérence de positionnement, facilité d'usage, UX, compatibilité, utilité, maintenabilité, simplicité d'usage, complétude). Ici, les témoins qui comptent d'abord : atomes sans orchestration produit (maintenabilité — SDK Purity), zéro re-render inutile et `Equatable` sur les cellules (fluidité), caches bornés avec éviction (mémoire), `CacheResult` `.fresh/.stale/.expired/.empty` distingués (performance), API stable pour l'app (compatibilité).
- **La complexité se paie dans le code, jamais chez l'utilisateur.** Une lenteur, une saccade, une action sans feedback immédiat sont des bugs, pas de la dette : ils ont au moins la priorité de la feature qu'ils dégradent. Le commentaire de clôture d'une issue dit quelles dimensions sont mûres et ouvre une issue par dimension restante.

## Quality Gate
Codex will review your output once you are done. Self-evaluate and ensure consistent, coherent code before marking any task as complete.
