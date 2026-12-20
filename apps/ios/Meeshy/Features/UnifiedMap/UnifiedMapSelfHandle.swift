import SwiftUI
import MeeshySDK
import MeeshyUI

/// MA CARTE REPLIÉE (#22199) : une poignée en bas de la carte — mon avatar, « Ma position » et ce que rien d'autre ne
/// dit déjà (« qui me voit » vit en tête de carte, #24074) — qui la rouvre d'un toucher, ou en la glissant vers le
/// haut. Elle ne couvre rien de plus que sa hauteur.
struct UnifiedMapSelfHandle: View {
    let userId: String
    let face: UnifiedMapPersonFace
    let status: UnifiedMapSelfStatus?
    let onOpen: () -> Void

    static let avatarSize: CGFloat = 28
    private var theme: ThemeManager { ThemeManager.shared }
    /// La poignée tirée vers le haut : elle suit le doigt, et revient si on relâche avant les trois quarts.
    @State private var pull: Double = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: MeeshySpacing.sm) {
                UnifiedMapPersonAvatar(userId: userId, face: face, size: Self.avatarSize)
                    .allowsHitTesting(false)
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: UnifiedMapSelfCopy.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(theme.textPrimary)
                    if let status {
                        HStack(spacing: MeeshySpacing.xxs) {
                            if let systemImage = status.systemImage {
                                Image(systemName: systemImage)
                            }
                            Text(verbatim: status.text)
                        }
                        .font(.caption)
                        .foregroundStyle(theme.textSecondary)
                    }
                }
                .lineLimit(1)
                Image(systemName: "chevron.up")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(theme.textSecondary)
            }
            .padding(.horizontal, MeeshySpacing.md)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
        }
        .buttonStyle(.plain)
        .offset(y: CGFloat(-pull))
        .simultaneousGesture(DragGesture(minimumDistance: MeeshySpacing.lg, coordinateSpace: .global)
            .onChanged { drag in
                pull = UnifiedMapPull.offset(translationX: Double(drag.translation.width),
                                             translationY: Double(-drag.translation.height))
            }
            .onEnded { _ in
                let commits = UnifiedMapPull.commits(offset: pull)
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { pull = 0 }
                guard commits else { return }
                onOpen()
            })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([UnifiedMapSelfCopy.title, status?.spoken].compactMap { $0 }.joined(separator: ", "))
        .accessibilityHint(UnifiedMapSelfCopy.open)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("unifiedMap.self.handle")
    }
}
