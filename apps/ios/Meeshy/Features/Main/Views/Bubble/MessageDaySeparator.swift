import SwiftUI
import MeeshyUI

/// Pill flottante qui sépare deux groupes de messages appartenant à des
/// jours calendaires différents. Verre du kit, texte et liseré à l'accent de
/// la conversation (#21691), passé en valeur primitive ; Equatable pour
/// préserver le pattern "zero re-render" des cellules de liste.
struct MessageDaySeparator: View, Equatable {
    let label: String
    let isDark: Bool
    let accentHex: String

    /// L'air au-dessus et au-dessous de la pastille (#24725) : `MeeshySpacing.xxs`
    /// et non plus `xsPlus`. Les rangées voisines portent déjà leurs propres
    /// marges ; la pastille n'a pas à doubler ce blanc pour se détacher.
    nonisolated static let outerVerticalPadding: CGFloat = 2

    static func == (lhs: MessageDaySeparator, rhs: MessageDaySeparator) -> Bool {
        lhs.label == rhs.label && lhs.isDark == rhs.isDark && lhs.accentHex == rhs.accentHex
    }

    var body: some View {
        HStack {
            Spacer(minLength: 0)
            Text(label)
                .font(.caption.weight(.semibold))
                .foregroundColor(Color(hex: accentHex))
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.xs)
                .overlay(
                    Capsule()
                        .strokeBorder(Color(hex: accentHex).opacity(isDark ? MeeshyOpacity.medium : MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline)
                )
                .meeshyGlass(in: Capsule(), tone: .theme)
                .accessibilityLabel(label)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
        }
        .padding(.vertical, Self.outerVerticalPadding)
    }
}
