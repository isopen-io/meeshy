import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Republier une story d'un tap (#9953)

/// **Où part une republication directe.** Le rail republie en STORY ; la
/// feuille de partage Meeshy qu'ouvre « Envoyer » offre aussi le post et le
/// réel (#12644). La même mécanique pour les trois — `RepostIntent.simple`
/// remis à `RepostPublisher` (jeton d'idempotence, file hors ligne, verrou par
/// cible) — seule la cible change.
nonisolated enum StoryRepostDestination: Hashable, CaseIterable {
    case story
    case post
    case reel

    init(_ target: PublicationTarget) {
        switch target {
        case .story: self = .story
        case .post: self = .post
        case .reel: self = .reel
        }
    }

    var targetType: PostType {
        switch self {
        case .story: return .story
        case .post: return .post
        case .reel: return .reel
        }
    }
}

enum StoryDirectRepost {

    /// Le geste du rail : republier, puis le DIRE par un toast local.
    static func publish(_ story: StoryItem, as destination: StoryRepostDestination) {
        HapticFeedback.light()
        Task {
            do {
                try await republish(storyId: story.id, as: destination)
                await MainActor.run {
                    HapticFeedback.success()
                    FeedbackToastManager.shared.show(successMessage(for: destination))
                }
            } catch {
                let message = failureMessage(for: error)
                await MainActor.run { FeedbackToastManager.shared.showError(message) }
            }
        }
    }

    /// Republication SÈCHE (`isQuote: false`) : le serveur hérite de
    /// l'audience de l'original et fige le contenu d'une source éphémère. Le
    /// seul écrivain — le rail et la feuille Meeshy (#12644) l'appellent.
    static func republish(storyId: String, as destination: StoryRepostDestination) async throws {
        try await RepostPublisher.shared.publish(
            .simple(postId: storyId, targetType: destination.targetType, visibility: nil)
        )
        await MainActor.run {
            StoryViewerParticipationStore.shared.note(.reposted, storyId: storyId)
        }
    }

    /// Les refus NOMMÉS passent par `RepostFailure` : 404 = la source a
    /// disparu, 403 = l'audience élargirait celle de l'original.
    static func failureMessage(for error: Error) -> String {
        switch RepostFailure.classify(error) {
        case .sourceGone:
            return String(localized: "story.repost.error.unavailable", defaultValue: "La story n'est plus disponible", bundle: .main)
        case .audienceWidening:
            return String(localized: "story.repost.error.forbidden", defaultValue: "Cette story ne peut pas être repartagée", bundle: .main)
        case .other:
            return String(localized: "story.repost.error.generic", defaultValue: "Échec du repartage", bundle: .main)
        }
    }

    static func successMessage(for destination: StoryRepostDestination) -> String {
        switch destination {
        case .story:
            return String(localized: "story.mine.repost.success", defaultValue: "Story repartagée", bundle: .main)
        case .post:
            return String(localized: "story.repost.success", defaultValue: "Repartagé dans ton feed", bundle: .main)
        case .reel:
            return String(localized: "story.repost.success.reel", defaultValue: "Repartagé dans tes réels", bundle: .main)
        }
    }
}
