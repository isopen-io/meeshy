import SwiftUI
import MeeshySDK
import MeeshyUI

extension PostVisibility {
    /// **Les niveaux que la modération pose depuis la visibilité servie** (#26974),
    /// miroir de `adminAudiencesOffered` (`packages/shared/types/admin-publication-states.ts`) :
    /// seulement plus étroits. Une audience absente ou inconnue n'en offre aucun.
    static func moderationLevels(servedAs raw: String?) -> [PostVisibility] {
        switch raw.map(PostVisibility.init(served:)) {
        case .public: return [.acquaintances, .friends, .close, .blood, .community, .private]
        case .acquaintances, .friends: return [.close, .blood, .private]
        case .close: return [.blood, .private]
        case .blood, .community, .except, .only: return [.private]
        case .private, .none: return []
        }
    }
}

/// Le niveau choisi, le motif parti avec lui, et si l'auteur en est prévenu.
struct PublicationAudienceChange: Equatable, Sendable {
    let level: PostVisibility
    let reason: String?
    let tellsAuthor: Bool

    init(level: PostVisibility, reason: String?, rule: ModerationReasonRule) {
        self.level = level
        self.reason = reason
        tellsAuthor = rule.tellsAuthor(reason: reason)
    }

    var successText: String {
        guard tellsAuthor else {
            return String(localized: "story.mine.visibility.success", defaultValue: "Visibilité mise à jour", bundle: .main)
        }
        return String(localized: "moderation.audience.done", defaultValue: "Visibilité mise à jour — l'auteur est prévenu", bundle: .main)
    }

    static var failureText: String {
        String(localized: "moderation.audience.error", defaultValue: "Impossible de changer la visibilité", bundle: .main)
    }
}

// MARK: - Appel

nonisolated protocol PublicationAudienceServiceProviding: Sendable {
    /// Rend la visibilité SERVIE après le geste.
    func setAudience(postId: String, level: String, reason: String?) async throws -> String
}

nonisolated struct PublicationAudienceReceipt: Decodable, Sendable {
    let visibility: String
}

/// `POST /admin/posts/:postId/gestures`, geste `set-visibility` : la passerelle
/// tranche le droit, journalise, et prévient l'auteur quand il le faut.
nonisolated struct PublicationAudienceService: PublicationAudienceServiceProviding {
    private struct Body: Encodable, Sendable {
        let gesture = "set-visibility"
        let visibility: String
        let reason: String?
    }

    private let api: any APIClientProviding

    init(api: any APIClientProviding = APIClient.shared) {
        self.api = api
    }

    func setAudience(postId: String, level: String, reason: String?) async throws -> String {
        let response: APIResponse<PublicationAudienceReceipt> = try await api.post(
            AdminEndpoint.postsByPostIdGestures(postId: postId),
            body: Body(visibility: level, reason: reason)
        )
        return response.data.visibility
    }
}

// MARK: - Geste

/// Le changement est optimiste sur place ; la visibilité servie fait foi, un
/// refus remet celle d'avant et le dit.
enum PublicationAudienceModeration {
    @discardableResult
    static func run(
        postId: String,
        current: String?,
        change: PublicationAudienceChange,
        service: any PublicationAudienceServiceProviding,
        apply: (String?) -> Void
    ) async -> Bool {
        apply(change.level.rawValue)
        do {
            apply(try await service.setAudience(postId: postId, level: change.level.rawValue, reason: change.reason))
            FeedbackToastManager.shared.showSuccess(change.successText)
            return true
        } catch {
            apply(current)
            FeedbackToastManager.shared.showError(PublicationAudienceChange.failureText)
            return false
        }
    }
}

extension PublicationAudienceModeration {
    /// Le geste sur un post du FIL — le fil garde sa liste et son cache.
    static func change(_ postId: String, _ change: PublicationAudienceChange, in feed: FeedViewModel,
                       with service: any PublicationAudienceServiceProviding = PublicationAudienceService()) async {
        let current = feed.posts.first { $0.id == postId }?.visibility
        let applied = await run(postId: postId, current: current, change: change, service: service) { served in
            guard let index = feed.posts.firstIndex(where: { $0.id == postId }) else { return }
            feed.posts[index].visibility = served
            feed.debouncedCacheSave()
        }
        guard applied else { return }
        let level = change.level.rawValue
        await feed.feedCache.patchEverywhere(itemId: postId) { $0.visibility = level }
    }
}

extension PostDetailViewModel {
    func changeAudience(_ postId: String, _ change: PublicationAudienceChange,
                        with service: any PublicationAudienceServiceProviding = PublicationAudienceService()) async {
        await PublicationAudienceModeration.run(postId: postId, current: post?.visibility, change: change, service: service) {
            post?.visibility = $0
        }
    }
}

// MARK: - Entrée du menu « … »

/// « Visibilité… » et ses niveaux : le choix d'abord, la feuille du motif ensuite.
/// Sans niveau possible, l'entrée n'existe pas.
struct ModerationAudienceMenu: View {
    let levels: [PostVisibility]
    /// Le sous-menu ouvert : le lecteur de story boucle tant qu'on y choisit.
    var onOpen: () -> Void = {}
    let onSelect: (PostVisibility) -> Void

    var body: some View {
        if !levels.isEmpty {
            Menu {
                ForEach(levels) { level in
                    Button { onSelect(level) } label: { Label(level.label, systemImage: level.icon) }
                }
                .onAppear(perform: onOpen)
            } label: {
                Label(String(localized: "moderation.audience.action", defaultValue: "Visibilité…", bundle: .main), systemImage: "lock.rotation")
            }
            .accessibilityIdentifier("moderation.audience.action")
        }
    }
}
