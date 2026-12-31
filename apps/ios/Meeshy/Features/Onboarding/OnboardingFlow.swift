import Foundation
import UserNotifications
import MeeshySDK

// MARK: - Ce que le parcours montre

/// La carte à l'écran : une des cinq étapes du contrat, ou le récapitulatif
/// final (qui n'est pas une étape — le serveur ne le compte pas).
enum OnboardingCard: Hashable {
    case step(OnboardingStepId)
    case recap
}

/// L'état de l'envoi du salut dans Meeshy Global.
enum OnboardingSendState: Equatable {
    case idle
    case sending
    case sent
    case failed
}

/// Où en est la première story. `.publishing` ne crédite RIEN : seul le
/// succès confirmé de l'upload (`.published`) rapporte des points.
enum OnboardingStoryState: Equatable {
    case idle
    case publishing
    case failed
    /// Refus DÉFINITIF de la passerelle (#7907) : rien ne sert de réessayer.
    case rejected
    case published
}


/// Ce que l'hôte relaie d'un upload de story : son identité et s'il a échoué.
/// Le modèle n'a pas à connaître `StoryUploadState` ni ses médias.
struct OnboardingStoryUpload: Equatable {
    let id: String
    let failed: Bool
}

/// Un « +N » à faire s'envoler vers la pastille de points. L'identité change à
/// chaque gain : deux gains égaux de suite restent deux envolées.
struct OnboardingReward: Equatable, Identifiable {
    let id: Int
    let points: Int
}

/// Ce que le récapitulatif affiche. `streakDays` et `badges` sont `nil` quand
/// la progression serveur n'a pas pu être relue : on n'affiche alors QUE les
/// points gagnés pendant la session, jamais une série ou des badges inventés.
struct OnboardingRecap: Equatable {
    let points: Int
    let level: Int
    let streakDays: Int?
    let badges: Int?
}

// MARK: - Le barème, lu depuis le catalogue d'engagement

/// Les gains annoncés par les cartes. Ils ne sont pas recopiés : ils se
/// DÉRIVENT du barème par famille (`EngagementCatalog.familyWeights`, miroir
/// gardé du catalogue TypeScript). Un réglage du barème change donc aussi ce
/// que l'onboarding annonce, sans qu'il faille s'en souvenir ici.
enum OnboardingRewards {
    private static func weight(_ family: EngagementAxisFamily) -> Int {
        EngagementCatalog.familyWeights[family] ?? 0
    }

    /// Premier message (contenu) + premier message dans cette conversation.
    static var greeting: Int { weight(.content) + weight(.conversation) }
    /// Première story (contenu) + publication directe (outil).
    static var story: Int { weight(.content) + weight(.tool) }
    /// Une amitié acceptée — créditée aux DEUX, à l'acceptation seulement.
    static var friendship: Int { weight(.social) }
    /// Le seuil du premier niveau.
    static var firstLevel: Int { EngagementCatalog.levelThresholds.first ?? 10 }

    static func level(for score: Int) -> Int {
        EngagementCatalog.levelThresholds.filter { $0 <= score }.count
    }
}

// MARK: - L'ordre des cartes

/// La règle pure qui décide quelles cartes restent à montrer.
enum OnboardingFlow {
    /// Les étapes « geste », dans l'ordre. La carte notifications n'en fait pas
    /// partie : elle n'est proposée qu'APRÈS, et seulement si un geste a produit
    /// de quoi être notifié (leçon du carrousel #5218). L'âge (#9929) précède
    /// Global : un 13-17 ans y lit sans écrire, la carte du salut n'a donc pas
    /// lieu d'être après sa déclaration. « Montre-toi » (#17236) suit l'adresse
    /// et précède Global : un visage et une bannière posés AVANT le premier
    /// salut accompagnent déjà ce salut.
    static let gestureSteps: [OnboardingStepId] = [.languages, .age, .email, .profile, .global, .story, .friends]

    /// Les étapes qui PEUVENT appeler une réponse — celles qui justifient de
    /// proposer les notifications.
    static let productiveSteps: Set<OnboardingStepId> = [.global, .story, .friends]

    /// `contactsOfferable` : la proposition « retrouver tes amis » (#8105) peut
    /// aboutir — elle suffit alors à faire naître la carte 4, même sans profil
    /// suggéré. `profileComplete` : le compte porte déjà avatar ET bannière —
    /// la carte « Montre-toi » n'a rien à proposer.
    static func pendingGestureSteps(
        for state: APIOnboardingState,
        contactsOfferable: Bool = false,
        profileComplete: Bool = false
    ) -> [OnboardingStepId] {
        let settled = Set(state.seenSteps).union(state.prefilledSteps)
        return gestureSteps.filter { step in
            guard !settled.contains(step) else { return false }
            switch step {
            case .global: return state.globalConversationId != nil && state.viewerWriteRestriction?.closesComposer != true
            // Proposée par la SEULE passerelle qui sait l'âge (#9927) : une
            // plus ancienne n'a pas la route, la carte ne s'invente pas.
            case .age: return state.servesAgeStep
            case .friends: return !state.suggestions.isEmpty || contactsOfferable
            // Proposée au seul compte DÉCLARÉ non vérifié : une passerelle qui
            // ne le dit pas (`nil`) ne fait naître aucune carte.
            case .email: return state.emailVerified == false
            // Proposée tant qu'elle n'est ni vue ni pré-cochée : une passerelle
            // qui ne la connaît pas refusera l'écriture, sans rien bloquer.
            case .profile: return !profileComplete
            case .languages, .story, .notifications: return true
            }
        }
    }

    static func alreadyProduced(_ state: APIOnboardingState) -> Bool {
        !productiveSteps.isDisjoint(with: state.prefilledSteps)
    }
}

// MARK: - Tenir dans l'écran

/// Les règles qui font TENIR une carte dans la hauteur d'un iPhone, sans
/// défilement caché : l'illustration — décorative — cède la place au contenu,
/// jamais l'inverse ; la carte 4 ne montre que les trois profils que son texte
/// demande, le reste derrière « Voir plus ».
enum OnboardingCardFit {
    /// En deçà, une illustration réduite n'est plus lisible — la bulle du
    /// Prisme devient un timbre-poste : on la retire plutôt que la montrer.
    static let minimumIllustrationScale: CGFloat = 0.6
    static let suggestionsShown = 3

    /// L'échelle de l'illustration pour la place qui reste (`room`), dans
    /// ]0, 1] — ou 0 pour la retirer. Tant que la taille naturelle n'est pas
    /// mesurée (`natural` ≤ 0), rien ne change.
    static func illustrationScale(natural: CGFloat, room: CGFloat) -> CGFloat {
        guard natural > 0, room < natural else { return 1 }
        let scale = room / natural
        return scale >= minimumIllustrationScale ? scale : 0
    }

    static func visibleSuggestions(_ all: [APIOnboardingSuggestion], expanded: Bool) -> [APIOnboardingSuggestion] {
        expanded ? all : Array(all.prefix(suggestionsShown))
    }

    static func hiddenSuggestionCount(_ all: [APIOnboardingSuggestion], expanded: Bool) -> Int {
        all.count - visibleSuggestions(all, expanded: expanded).count
    }

    /// Carte « trouve ta bande » : tant qu'aucune demande n'est partie, la
    /// seule sortie réelle est « Plus tard », et c'est elle qui tient la place
    /// principale — jamais un « Continuer » inerte au premier plan.
    enum FriendsActions: Equatable {
        case laterOnly
        case continueOnly
    }

    static func friendsActions(hasRequests: Bool) -> FriendsActions {
        hasRequests ? .continueOnly : .laterOnly
    }
}

// MARK: - Un parcours réglé

/// Retient, par compte, qu'un parcours est RÉGLÉ (fini, passé, non éligible) :
/// le lancement suivant n'interroge plus le serveur.
protocol OnboardingSettledStoring: Sendable {
    func isSettled(userId: String) -> Bool
    func markSettled(userId: String)
}

struct UserDefaultsOnboardingSettledStore: OnboardingSettledStoring, @unchecked Sendable {
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    nonisolated static let keyPrefix = "onboarding.settled."
    private static func key(_ userId: String) -> String { keyPrefix + userId }

    func isSettled(userId: String) -> Bool {
        defaults.bool(forKey: Self.key(userId))
    }

    func markSettled(userId: String) {
        defaults.set(true, forKey: Self.key(userId))
    }
}

// MARK: - La permission de notification

enum OnboardingNotificationStatus: Equatable {
    case notDetermined
    case authorized
    case denied
}

/// La fenêtre système ne sert qu'UNE fois : on ne la gaspille pas. Ce protocole
/// sépare « savoir si elle a déjà servi » de « l'ouvrir », pour qu'un témoin
/// prouve qu'un « Pas maintenant » ne l'ouvre jamais.
protocol OnboardingNotificationPermitting: AnyObject {
    func currentStatus() async -> OnboardingNotificationStatus
    func request() async -> Bool
}

final class SystemOnboardingNotificationPermission: OnboardingNotificationPermitting {
    nonisolated deinit {}

    func currentStatus() async -> OnboardingNotificationStatus {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .notDetermined: return .notDetermined
        case .denied: return .denied
        default: return .authorized
        }
    }

    /// Le « Oui » de la carte. Le report posé à l'inscription
    /// (`PushPermissionDeferral`) est soldé ICI : sinon le premier message
    /// envoyé plus tard redemanderait une permission déjà tranchée.
    func request() async -> Bool {
        PushPermissionDeferral.shared.resolve()
        await PushPermissionPrompt.requestIfNeeded()
        return PushNotificationManager.shared.isAuthorized
    }
}
