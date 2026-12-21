import SwiftUI
import MeeshyUI

/// UNE ACTION DE FICHE, DENSE (#24074) : le disque de verre du kit à 36 pt, son mot dessous, une pastille éventuelle
/// sur le disque. Toute la colonne est la cible (au moins 44 pt) ; le disque seul répond à l'appui. Des valeurs et une
/// closure.
struct UnifiedMapCompactAction: View {
    let title: String
    let systemImage: String
    var badge: String?
    var tint: Color?
    var label: String?
    var value: String?
    var hint: String?
    let action: () -> Void

    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.colorScheme) private var colorScheme

    static let disabledOpacity = 0.4

    var body: some View {
        Button(action: action) { EmptyView() }
            .buttonStyle(UnifiedMapCompactActionStyle(title: title, systemImage: systemImage, badge: badge, tint: tint,
                                                      isDark: colorScheme == .dark))
            .opacity(isEnabled ? 1 : Self.disabledOpacity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label ?? title)
            .accessibilityValue(value ?? "")
            .accessibilityHint(hint ?? "")
            .accessibilityAddTraits(.isButton)
    }
}

private struct UnifiedMapCompactActionStyle: ButtonStyle {
    let title: String
    let systemImage: String
    let badge: String?
    let tint: Color?
    let isDark: Bool

    func makeBody(configuration: Configuration) -> some View {
        VStack(spacing: UnifiedMapSizing.actionLabelGap) {
            disc(isPressed: configuration.isPressed)
            Text(verbatim: title)
                .font(MeeshyFont.relative(UnifiedMapSizing.actionLabelSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, minHeight: UnifiedMapSizing.actionMinHeight, alignment: .top)
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private func disc(isPressed: Bool) -> some View {
        let face = MeeshyGlassButtonFace(systemImage: systemImage, size: UnifiedMapSizing.actionDisc, tone: .theme, glyphTint: tint,
                                         isPressed: isPressed)
        if let badge, !badge.isEmpty {
            face.glassBadge { MeeshyBadge(.label(badge), kind: .accent, size: .s18) }
        } else {
            face
        }
    }
}
