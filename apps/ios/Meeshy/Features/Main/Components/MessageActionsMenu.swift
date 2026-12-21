import SwiftUI
import MeeshySDK
import MeeshyUI

/// Liste d'actions verticale de l'overlay appui-long (style iMessage).
/// Icône monochrome à l'accent de la conversation, sauf destructif rouge.
/// Une seule capsule glass ; remplace la quick action bar + la grille.
struct MessageActionsMenu: View {
    let actions: [PrimaryAction]
    let accentHex: String
    let onSelect: (PrimaryAction) -> Void
    /// La largeur posée par l'hôte : l'overlay d'un message lui donne celle de
    /// l'aperçu de conversation (`LongPressPeekWidth`, #17275).
    var width: CGFloat = MessageActionsMenu.menuWidth

    // Dynamic Type : la hauteur de row et la colonne d'icône scalent avec la
    // taille de texte préférée. `estimatedSize` (statique, utilisée par
    // l'overlay pour positionner le menu sans PreferenceKey) applique le même
    // facteur via `UIFontMetrics` → le calcul de layout reste cohérent avec le
    // rendu quelle que soit la taille Dynamic Type.
    @ScaledMetric(relativeTo: .body) private var rowMinHeight: CGFloat = MessageActionsMenu.rowHeight
    @ScaledMetric(relativeTo: .body) private var iconColumnWidth: CGFloat = 24

    private var accent: Color { Color(hex: accentHex) }

    /// **L'encre d'une action, au contraste AA sur le verre** (#25195). L'accent
    /// brut d'une conversation pâle tombait à 2:1 sur le verre clair ; la loi
    /// du menu des conversations (`ConversationMenuInk`, posée par
    /// `ConversationMenuInkModifier`) le fonce, ou l'éclaircit en sombre,
    /// jusqu'à 4,5:1 en gardant sa teinte. Le destructif part du rouge d'alerte.
    static func inkBaseHex(accentHex: String, isDestructive: Bool) -> String {
        isDestructive ? MeeshyColors.errorHex : accentHex
    }

    /// L'encre que la rangée reçoit, pour un schéma donné.
    static func inkHex(accentHex: String, isDestructive: Bool, isDark: Bool) -> String {
        ConversationMenuInk.hex(base: inkBaseHex(accentHex: accentHex, isDestructive: isDestructive), isDark: isDark, isEnabled: true)
    }

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(actions.enumerated()), id: \.element) { index, action in
                row(action)
                if index < actions.count - 1 {
                    Divider().overlay(accent.opacity(MeeshyOpacity.subtle)).padding(.leading, 52)
                }
            }
        }
        .padding(.vertical, MeeshySpacing.xsPlus)
        .frame(width: width)
        // Design système par version d'iOS : Liquid Glass natif iOS 26
        // (`.regular` pur, sans teinte ni ombre manuelle) / fallback material
        // avant — MÊME rendu que le menu des lignes de conversation
        // (`ConversationContextMenuView`, validé par les guards). L'ancienne
        // teinte à l'accent + double ombre faisaient un chrome maison qui
        // divergeait du menu système ; la séparation avec le fond vient
        // désormais du voile de l'overlay, comme pour le menu conversation.
        .adaptiveGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xlPlus, style: .continuous))
        .accessibilityElement(children: .contain)
    }

    private func row(_ action: PrimaryAction) -> some View {
        // Le destructif en rouge, isolé du reste de la liste (#9908) : la pièce
        // comme le message (`PrimaryAction.isDestructive`).
        return Button {
            onSelect(action)
        } label: {
            HStack(spacing: MeeshySpacing.mdPlus) {
                Image(meeshySymbol: action.verb.symbol)
                    .font(MeeshyFont.relative(17, weight: .medium))
                    .symbolRenderingMode(.hierarchical)
                    .frame(width: iconColumnWidth)
                Text(action.verb.label)
                    .font(MeeshyFont.relative(MeeshyFont.calloutSize))
                Spacer(minLength: 0)
                if action == .more {
                    Image(systemName: "chevron.forward")
                        .font(MeeshyFont.relative(13, weight: .semibold))
                        .opacity(0.4)
                }
            }
            .modifier(ConversationMenuInkModifier(baseHex: Self.inkBaseHex(accentHex: accentHex, isDestructive: action.isDestructive)))
            .padding(.horizontal, MeeshySpacing.lg)
            .frame(minHeight: rowMinHeight)
            .contentShape(Rectangle())
        }
        // Parité menus système : highlight de la ligne pressée (UIMenu /
        // Liquid Glass iOS 26). Style interne partagé avec le menu conversation.
        .buttonStyle(MenuRowHighlightButtonStyle())
        .accessibilityLabel(action.verb.label)
        .accessibilityAddTraits(.isButton)
    }

    static let rowHeight: CGFloat = 44
    static let menuWidth: CGFloat = 240

    /// Taille déterministe pour un nombre d'actions donné — utilisée par le
    /// conteneur de l'overlay pour positionner le menu sans PreferenceKey.
    /// La hauteur de row est scalée par `UIFontMetrics` pour rester cohérente
    /// avec le rendu Dynamic Type (`@ScaledMetric` côté vue). À la taille par
    /// défaut, `scaledValue(for: 44) == 44` → aucun changement de layout.
    static func estimatedSize(actionCount: Int, width: CGFloat = menuWidth) -> CGSize {
        let count = max(1, actionCount)
        let scaledRow = UIFontMetrics.default.scaledValue(for: rowHeight)
        // +20 : padding vertical (6+6) + marge des séparateurs/divider delete.
        return CGSize(width: width, height: CGFloat(count) * scaledRow + 20)
    }
}
