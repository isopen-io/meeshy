import Foundation
import MeeshySDK

/// Le lecteur d'une conversation, vu par `StoryDoor` : la conversation monte
/// son propre lecteur depuis `ConversationOverlayState`, et la porte n'a besoin
/// que de « présente cette requête » (#22630).
@MainActor
final class StoryViewerRelay: StoryViewerCoordinating {
    private let onPresent: @MainActor (StoryViewerRequest) -> Void

    init(_ onPresent: @escaping @MainActor (StoryViewerRequest) -> Void) {
        self.onPresent = onPresent
    }

    nonisolated deinit {}

    func present(_ request: StoryViewerRequest) {
        onPresent(request)
    }
}

extension ConversationOverlayState {
    /// **La citation d'une story ouvre CETTE story** (#22630), par la porte
    /// commune : une story que le tray ignore se charge au lieu de se dire
    /// indisponible, et celle qu'il tient se relit (compteur de j'aime, mon
    /// j'aime). Le lecteur se pose sur le groupe ET l'index de la story.
    mutating func openStory(_ request: StoryViewerRequest, in groups: [StoryGroup]) {
        guard let postId = request.postId,
              let groupIdx = groups.firstIndex(where: { $0.id == request.id }) else { return }
        storyViewerUserId = request.id
        storyViewerGroupIndex = groupIdx
        storyViewerSlideIndex = groups[groupIdx].stories.firstIndex { $0.id == postId } ?? 0
        storyViewerPostId = postId
        storyViewerStartAtFirstUnviewed = false
        showStoryViewer = true
    }
}
