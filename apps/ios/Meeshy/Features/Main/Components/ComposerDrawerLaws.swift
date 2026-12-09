import SwiftUI
import MeeshyUI

/// **Le (+) porte le nombre de pièces jointes** (#22110). Le compte réunit les
/// pièces que la barre tient et celles que l'hôte garde chez lui (la
/// conversation rend les siennes dans sa propre zone). Zéro : aucune pastille,
/// et VoiceOver ne lit que l'action.
enum ComposerPlusBadge {
    static func count(allAttachments: [ComposerAttachment], hostPieces: Int = 0) -> Int {
        allAttachments.count + max(0, hostPieces)
    }

    static func accessibilityLabel(action: String, count: Int) -> String {
        guard count > 0 else { return action }
        let pieces = String.localizedStringWithFormat(
            String(localized: "composer.a11y.plusBadgeCount", bundle: .main), count
        )
        return "\(action), \(pieces)"
    }

    /// Le nom du (+) : ce qu'il fait (ouvrir le panneau, ou le fermer — il devient ×), puis le compte.
    static func buttonLabel(drawerOpen: Bool, count: Int) -> String {
        accessibilityLabel(
            action: drawerOpen
                ? String(localized: "composer.a11y.closeAttachPanel", defaultValue: "Fermer le panneau d’ajout", bundle: .main)
                : String(localized: "composer.a11y.openAttachMenu", defaultValue: "Ouvrir le menu des pièces jointes", bundle: .main),
            count: count
        )
    }
}

/// La pastille du (+) — la pastille du kit (K41). Le compte est lu par le nom
/// du bouton, jamais en double.
struct ComposerPlusBadgeView: View {
    let count: Int
    let tint: Color

    var body: some View {
        ZStack {
            if count > 0 {
                MeeshyBadge(.count(count), surface: .solid, kind: .accent, tint: tint, size: .s18)
                    .offset(x: 4, y: -4)
                    .transition(.scale.combined(with: .opacity))
            }
        }
        .accessibilityHidden(true)
        .meeshyMotion(.rise, value: count)
    }
}

/// **Le (+) de la barre** (écran P, loi 1) : fermé, le + en verre ; ouvert, le
/// × sur l'accent. Dans les deux cas il porte le compte des pièces.
struct ComposerPlusButton: View {
    let isOpen: Bool
    let count: Int
    let tint: Color
    let iconColor: Color
    let rotation: Double
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: isOpen ? "xmark" : "plus")
                .font((isOpen ? Font.body : Font.title3).weight(.semibold))
                .foregroundColor(isOpen ? .white : iconColor)
                .rotationEffect(.degrees(isOpen ? 0 : rotation))
                .frame(width: 44, height: 44)
                .background { if isOpen { Circle().fill(tint) } }
                .adaptiveLiquidGlass(in: Circle(), interactive: true)
                .overlay(alignment: .topTrailing) { ComposerPlusBadgeView(count: count, tint: tint) }
                .meeshyMotion(.rise, value: isOpen)
        }
        .accessibilityLabel(ComposerPlusBadge.buttonLabel(drawerOpen: isOpen, count: count))
    }
}
