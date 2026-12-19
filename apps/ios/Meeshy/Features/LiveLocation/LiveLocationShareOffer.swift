import SwiftUI
import MeeshySDK

// MARK: - L'offre

/// **Ce que le sélecteur de lieu offre pour un partage EN DIRECT** (#23886).
///
/// Seule la conversation la sert, par l'environnement : un post, un commentaire ou une story n'ont pas de partage en
/// direct, et le sélecteur n'y montre rien. La conversation ne la sert pas non plus quand elle est chiffrée de bout en
/// bout (la position passerait en clair par la passerelle, #23854), ni quand son identifiant n'est pas l'ObjectId que
/// la passerelle normalise : un arrêt de la passerelle ne retrouverait pas le partage (#23882).
struct LiveLocationShareOffer {
    let start: (Int) -> Void

    /// Les durées offertes, en minutes : un trajet, une soirée, une journée. La passerelle accepte jusqu'à 480.
    static let durations: [Int] = [15, 60, 480]

    static func isOffered(conversationId: String, isEndToEnd: Bool) -> Bool {
        !isEndToEnd && isObjectId(conversationId)
    }

    static func isObjectId(_ value: String) -> Bool {
        value.count == 24 && value.allSatisfy(\.isHexDigit)
    }

    /// L'offre d'une conversation : ni à un invité (la passerelle exige un compte), ni là où `isOffered` la refuse. Le
    /// chiffrement se relit au toucher, et l'émetteur le revérifie avant tout relevé.
    static func inConversation(
        _ conversationId: String, isGuest: Bool, isEndToEnd: @escaping () -> Bool,
        sharer: @escaping () -> ConversationLiveLocationSharing = { ConversationLiveLocationSharer.shared },
        toasts: @escaping () -> FeedbackToastSurfacing = { FeedbackToastManager.shared },
        postCard: @escaping (SharedPlace) -> Void = { _ in }
    ) -> LiveLocationShareOffer? {
        guard !isGuest, isOffered(conversationId: conversationId, isEndToEnd: isEndToEnd()) else { return nil }
        return LiveLocationShareOffer { minutes in
            Task {
                await LiveLocationShareStart.run(conversationId: conversationId, durationMinutes: minutes,
                                                 isEndToEnd: isEndToEnd(), sharer: sharer(), toasts: toasts(),
                                                 postCard: postCard)
            }
        }
    }
}

private struct LiveLocationShareOfferKey: EnvironmentKey {
    static let defaultValue: LiveLocationShareOffer? = nil
}

extension EnvironmentValues {
    var liveLocationShareOffer: LiveLocationShareOffer? {
        get { self[LiveLocationShareOfferKey.self] }
        set { self[LiveLocationShareOfferKey.self] = newValue }
    }
}

// MARK: - Le retour

/// Ce que l'auteur apprend une fois le démarrage conclu. Un démarrage retiré (`cancelled`) ne dit rien : c'est l'auteur
/// lui-même, ou un changement de compte, qui l'a retiré.
enum LiveLocationShareFeedback: Equatable {
    case started(String)
    case failed(String)
    /// La position est refusée : le toast mène aux Réglages.
    case needsSettings(String)

    static func of(_ outcome: ConversationLiveLocationStartOutcome, durationMinutes: Int,
                               locale: Locale = .current) -> LiveLocationShareFeedback? {
        switch outcome {
        case .started: return .started(LiveLocationShareCopy.started(durationMinutes: durationMinutes, locale: locale))
        case .locationDenied: return .needsSettings(LiveLocationShareCopy.locationDenied)
        case .locationUnavailable: return .failed(LiveLocationShareCopy.locationUnavailable)
        case .endToEndEncrypted: return .failed(LiveLocationShareCopy.endToEndEncrypted)
        case .refused: return .failed(LiveLocationShareCopy.refused)
        case .offline: return .failed(LiveLocationShareCopy.offline)
        case .unconfirmed: return .failed(LiveLocationShareCopy.unconfirmed)
        case .cancelled: return nil
        }
    }
}

// MARK: - Démarrer depuis la conversation

/// Démarre le partage que le sélecteur a demandé, puis dit à l'auteur ce qui s'est passé.
@MainActor
enum LiveLocationShareStart {
    static func run(conversationId: String, durationMinutes: Int, isEndToEnd: Bool,
                    sharer: ConversationLiveLocationSharing, toasts: FeedbackToastSurfacing,
                    postCard: (SharedPlace) -> Void = { _ in },
                    openSettings: @escaping () -> Void = { MediaPermissionCoordinator.openSettings() }) async {
        let outcome = await sharer.start(conversationId: conversationId, durationMinutes: durationMinutes,
                                         isEndToEnd: isEndToEnd)
        switch LiveLocationShareFeedback.of(outcome, durationMinutes: durationMinutes) {
        case .started(let message):
            if let card = sharer.shares[conversationId].map { LiveLocationCard.place(for: $0) } { postCard(card) }
            toasts.showSuccess(message)
        case .failed(let message): toasts.showError(message)
        case .needsSettings(let message): toasts.showError(message, tapAction: openSettings)
        case nil: break
        }
    }
}

// MARK: - La carte du fil

/// **La carte qu'un partage démarré poste dans le fil** (#24831) : le premier point publié, au grain du partage, et sa
/// fenêtre. La passerelle écrit seule l'échéance servie ; celle-ci ne sert qu'à la bulle optimiste.
enum LiveLocationCard {
    static func place(for share: ConversationLiveLocationShare) -> SharedPlace {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return SharedPlace(latitude: share.origin.latitude, longitude: share.origin.longitude,
                           live: SharedPlaceLive(durationMinutes: share.durationMinutes,
                                                 startedAt: iso.string(from: share.startedAt),
                                                 expiresAt: iso.string(from: share.expiresAt)))
    }

    /// La carte part comme un lieu : la file hors ligne, la bulle optimiste et l'accusé sont ceux de tout message.
    static func poster(into viewModel: ConversationViewModel) -> (SharedPlace) -> Void {
        { [weak viewModel] card in
            guard let viewModel else { return }
            Task {
                _ = await viewModel.send(OutgoingMessage(conversationId: ConversationID(viewModel.conversationId),
                                                         content: "", relation: .none, attachments: .none,
                                                         location: card))
            }
        }
    }
}

// MARK: - Les mots

enum LiveLocationShareCopy {
    static var title: String {
        String(localized: "location.live.share", defaultValue: "Partager ma position en direct", bundle: .main)
    }

    static var hint: String {
        String(localized: "location.live.share.a11y",
               defaultValue: "Les membres de la conversation suivent votre position pendant la durée choisie.",
               bundle: .main)
    }

    static func duration(minutes: Int, locale: Locale = .current) -> String {
        MediaFormat.duration(minutes * 60, style: .approximateAbbreviated, locale: locale)
    }

    static func durationAccessibility(minutes: Int, locale: Locale = .current) -> String {
        MediaFormat.duration(minutes * 60, style: .approximate, locale: locale)
    }

    static func started(durationMinutes: Int, locale: Locale = .current) -> String {
        String(format: String(localized: "location.live.started", defaultValue: "Position partagée en direct · %@",
                              bundle: .main),
               duration(minutes: durationMinutes, locale: locale))
    }

    static var locationDenied: String { MediaPermissionCoordinator.locationDeniedMessage }

    static var locationUnavailable: String {
        String(localized: "location.live.unavailable", defaultValue: "Position introuvable pour le moment",
               bundle: .main)
    }

    static var endToEndEncrypted: String {
        String(localized: "location.live.e2ee",
               defaultValue: "La position en direct n'existe pas dans une conversation chiffrée",
               bundle: .main)
    }

    static var refused: String {
        String(localized: "location.live.refused", defaultValue: "La position en direct n'a pas pu démarrer",
               bundle: .main)
    }

    static var offline: String {
        String(localized: "location.live.offline", defaultValue: "Hors ligne : la position en direct n'a pas démarré",
               bundle: .main)
    }

    static var unconfirmed: String {
        String(localized: "location.live.unconfirmed",
               defaultValue: "Le serveur n'a pas confirmé : la position en direct est arrêtée",
               bundle: .main)
    }

    /// Le temps qui reste, arrondi à la minute SUPÉRIEURE : « encore 1 min » jusqu'à la dernière seconde.
    static func remainingMinutes(until expiresAt: Date, now: Date) -> Int {
        max(1, Int((expiresAt.timeIntervalSince(now) / 60).rounded(.up)))
    }

    static func banner(remainingMinutes: Int, locale: Locale = .current) -> String {
        String(format: String(localized: "location.live.banner",
                              defaultValue: "Vous partagez votre position · encore %@", bundle: .main),
               duration(minutes: remainingMinutes, locale: locale))
    }

    static var stop: String {
        String(localized: "location.live.stop", defaultValue: "Arrêter", bundle: .main)
    }

    static var stopHint: String {
        String(localized: "location.live.stop.a11y",
               defaultValue: "Les membres de la conversation ne verront plus votre position.", bundle: .main)
    }
}
