import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La pastille de ceux qui partagent leur position en direct**, au-dessus du compositeur (#23887). Un toucher ouvre la
/// carte, où chaque épingle suit sa personne.
struct LiveLocationPeersPill: View {
    let title: String
    let accentColor: String
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "location.fill")
                    .foregroundStyle(Color(hex: accentColor))
                    .accessibilityHidden(true)
                Text(title)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Color.primary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: MeeshySpacing.xs)
                Image(systemName: "map")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color(hex: accentColor))
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(.ultraThinMaterial)
        .accessibilityHint(LiveLocationPeersCopy.pillHint)
        .accessibilityIdentifier("location.live.peers")
    }
}

/// Pose la pastille au-dessus du compositeur tant qu'une autre personne partage sa position ici, et présente la carte.
struct LiveLocationPeersHost: ViewModifier {
    let sessions: [ActiveLiveLocation]
    let me: String?
    let isEndToEnd: Bool
    let accentColor: String

    @State private var showsMap = false

    func body(content: Content) -> some View {
        VStack(spacing: 0) {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                let shown = LiveLocationPeers.visible(sessions, me: me, isEndToEnd: isEndToEnd, now: context.date)
                if let title = LiveLocationPeersCopy.pill(names: shown.map(\.username)) {
                    LiveLocationPeersPill(title: title, accentColor: accentColor) { showsMap = true }
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            content
        }
        .sheet(isPresented: $showsMap) {
            LiveLocationPeersMapSheet(sessions: sessions, me: me, isEndToEnd: isEndToEnd)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }
}
