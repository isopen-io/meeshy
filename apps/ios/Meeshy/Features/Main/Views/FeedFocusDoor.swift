import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le fil iPad se place sur un post demandé** (#21306) — la jumelle de
/// `ThemedFeedOverlay.focusFeed` : la demande levée par la carte d'un post
/// (`Router.pendingFeedFocusPostId`) est ramassée à l'apparition du fil ou
/// pendant qu'il est là ; le post entre en tête s'il n'y était pas, puis le
/// fil désigne la cible que son `ScrollViewReader` amène en haut.
struct FeedFocusDoor: ViewModifier {
    @ObservedObject var router: Router
    let viewModel: FeedViewModel
    @Binding var scrollTarget: String?

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: router.pendingFeedFocusPostId, initial: true) { _, _ in
                guard let postId = router.consumePendingFeedFocus() else { return }
                Task { await focus(on: postId) }
            }
    }

    private func focus(on postId: String) async {
        guard let post = await FeedFocusLoader.post(postId, among: viewModel.posts) else {
            FeedbackToastManager.shared.showError(ContentLinkCardCopy.unavailable)
            return
        }
        viewModel.posts = FeedFocus.placing(post, in: viewModel.posts)
        await Task.yield()
        scrollTarget = postId
    }
}

/// Le fil iPad amène en haut le post que `FeedFocusDoor` a désigné, puis oublie la cible.
struct FeedScrollTarget: ViewModifier {
    @Binding var target: String?
    let proxy: ScrollViewProxy
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    func body(content: Content) -> some View {
        content.adaptiveOnChange(of: target) { _, target in
            guard let target else { return }
            meeshyWithMotion(.travel, reduceMotion: reduceMotion) { proxy.scrollTo(target, anchor: .top) }
            self.target = nil
        }
    }
}

/// Le fil iPhone (`ThemedFeedOverlay`) ramasse la demande de la carte d'un post,
/// à son apparition ou pendant qu'il est là, et se place sur lui (#21306).
struct FeedFocusScroller: ViewModifier {
    @ObservedObject var router: Router
    let focus: @MainActor (String, ScrollViewProxy) async -> Void

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content.adaptiveOnChange(of: router.pendingFeedFocusPostId, initial: true) { _, _ in
                guard let postId = router.consumePendingFeedFocus() else { return }
                Task { await focus(postId, proxy) }
            }
        }
    }
}
