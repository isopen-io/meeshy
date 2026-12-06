import SwiftUI
import MeeshySDK
import MeeshyUI

/// MA CARTE REPLIÉE (#22199) : une poignée en bas de la carte — mon avatar, « Ma position » et ce qu'elle dit — qui la
/// rouvre d'un toucher, ou en la glissant vers le haut. Elle ne couvre rien de plus que sa hauteur.
struct UnifiedMapSelfHandle: View {
    let userId: String
    let face: UnifiedMapPersonFace
    let status: String
    let onOpen: () -> Void

    static let avatarSize: CGFloat = 28
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: MeeshySpacing.sm) {
                UnifiedMapPersonAvatar(userId: userId, face: face, size: Self.avatarSize)
                    .allowsHitTesting(false)
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: UnifiedMapSelfCopy.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(theme.textPrimary)
                    Text(verbatim: status)
                        .font(.caption)
                        .foregroundStyle(theme.textSecondary)
                }
                .lineLimit(1)
                Image(systemName: "chevron.up")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(theme.textSecondary)
            }
            .padding(.horizontal, MeeshySpacing.md)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .meeshyGlass(in: Capsule(), tone: .theme)
        }
        .buttonStyle(.plain)
        .simultaneousGesture(DragGesture(minimumDistance: MeeshySpacing.lg).onEnded { drag in
            guard drag.translation.height < -UnifiedMapSelfCard.foldDistance else { return }
            onOpen()
        })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(UnifiedMapSelfCopy.title), \(status)")
        .accessibilityHint(UnifiedMapSelfCopy.open)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("unifiedMap.self.handle")
    }
}
