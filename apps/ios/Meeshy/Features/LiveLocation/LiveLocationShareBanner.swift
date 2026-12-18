import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le bandeau de MON partage en cours**, au-dessus du compositeur (#23886) : ce qui part, combien de temps encore, et
/// l'arrêt à un toucher. Le temps restant se relit toutes les trente secondes ; l'échéance elle-même est tenue par
/// l'émetteur, qui retire le partage — et le bandeau avec lui.
struct LiveLocationShareBanner: View {
    let expiresAt: Date
    let accentColor: String
    let onStop: () -> Void

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            row(remaining: LiveLocationShareCopy.remainingMinutes(until: expiresAt, now: context.date))
        }
    }

    private func row(remaining: Int) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "location.fill")
                .foregroundStyle(Color(hex: accentColor))
                .accessibilityHidden(true)
            Text(LiveLocationShareCopy.banner(remainingMinutes: remaining))
                .font(.footnote)
                .foregroundStyle(Color.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: MeeshySpacing.xs)
            Button(action: onStop) {
                Text(LiveLocationShareCopy.stop)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(MeeshyColors.error)
            }
            .frame(minWidth: 44, minHeight: 44)
            .accessibilityHint(LiveLocationShareCopy.stopHint)
            .accessibilityIdentifier("location.live.stop")
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.xs)
        .frame(maxWidth: .infinity)
        .background(.ultraThinMaterial)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("location.live.banner")
    }
}

/// Pose le bandeau au-dessus du compositeur tant que JE partage ma position dans CETTE conversation.
struct LiveLocationShareBannerHost: ViewModifier {
    let conversationId: String
    let accentColor: String
    @ObservedObject var sharer: ConversationLiveLocationSharer

    private var share: ConversationLiveLocationShare? { sharer.shares[conversationId] }

    func body(content: Content) -> some View {
        VStack(spacing: 0) {
            if let share {
                LiveLocationShareBanner(expiresAt: share.expiresAt, accentColor: accentColor) {
                    HapticFeedback.light()
                    sharer.stop(conversationId: conversationId)
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            content
        }
        .meeshyAnimation(MeeshyAnimation.springFast, reduced: MeeshyMotion.reducedFade, value: share?.expiresAt)
    }
}
