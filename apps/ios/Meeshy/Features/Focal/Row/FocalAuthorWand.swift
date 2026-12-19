import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **La baguette en face de l'auteur** (#24725) — sur la ligne du nom d'une tête
/// de groupe, après un « · ». Elle ouvre un menu système qui offre Imager,
/// Répondre et Transférer, comme la baguette de la barre de saisie ouvre le sien.
///
/// Elle ne DÉCIDE de rien : ses entrées sont celles du menu système du double
/// toucher (`MessageEditMenuAction.primaires`), elles-mêmes lues dans la loi du
/// message (`MessageRowOffer`, `MessageExitOffer`), et leurs rappels sont ceux
/// du menu du message (`ConversationMessageActions`). Elle n'en garde que trois,
/// dans cet ordre. Une entrée que la loi refuse n'y est pas, et sans aucune
/// entrée la baguette n'existe pas : une fonction fermée est absente.
enum FocalAuthorWand {
    /// Les identifiants des entrées du menu système que la baguette reprend.
    /// « imagine » n'y est qu'à la troisième place du menu système, celle
    /// qu'Imager prend quand le message s'image ; un message qui ne s'image pas
    /// la donne à Composer ou Post it, que la baguette n'offre pas.
    static let offeredIds = ["imagine", "reply", "forward"]

    /// Côté de la zone de toucher (HIG).
    static let hitSide: CGFloat = 44

    static func entries(from primaires: [MessageEditMenuAction]) -> [MessageEditMenuAction] {
        offeredIds.compactMap { id in primaires.first { $0.id == id } }
    }

    /// Les entrées d'un message du fil : la loi de la rangée (`rowOffer`, lue
    /// comme le glissé et le double toucher la lisent), puis le menu système
    /// construit sur les rappels de la cellule — ceux du menu du message.
    static func entries(for message: MeeshyMessage, callbacks: MessageCellCallbacks) -> [MessageEditMenuAction] {
        let offer = callbacks.rowOffer?(message) ?? .closed
        return entries(from: MessageEditMenuAction.primaires(of: message, callbacks: callbacks, offer: offer))
    }
}

extension FocalRowActions {
    /// La baguette n'est montée qu'en tête de groupe, là où vit l'en-tête : la
    /// rangée de suite reçoit une liste vide.
    func withWand(_ entries: [MessageEditMenuAction]) -> FocalRowActions {
        var actions = self
        actions.wandActions = entries
        return actions
    }

    /// La baguette d'une rangée : offerte à la tête d'un groupe seulement.
    func withWand(of message: MeeshyMessage, callbacks: MessageCellCallbacks, offered: Bool) -> FocalRowActions {
        withWand(offered ? FocalAuthorWand.entries(for: message, callbacks: callbacks) : [])
    }
}

/// « · » et la baguette, qui paraissent PENDANT le défilement et s'effacent avec
/// l'heure, les coches et l'icône « traduire » : la même fenêtre,
/// `FocalRevealedDetail`, jamais une horloge à elle.
///
/// Son menu ouvert la RETIENT (`isHeld`) : la fenêtre peut se refermer pendant
/// qu'on choisit, la baguette ne disparaît pas sous le doigt. Le menu refermé,
/// elle suit de nouveau la fenêtre.
///
/// Sa cible fait 44 × 44 pt sans pousser l'en-tête au-delà de sa réserve de
/// 34 pt : le surplus déborde dans les marges de la rangée. L'appui long sur
/// la baguette la RÉCLAME, et le menu du message ne s'ouvre pas avec le sien.
struct FocalAuthorWandMenu: View {
    let actions: [MessageEditMenuAction]
    let accentColor: String
    let isDark: Bool
    let nameSize: CGFloat

    @State private var isMenuOpen = false

    private var overflow: CGFloat {
        max(0, (FocalAuthorWand.hitSide - FocalMetrics.Focus.avatarSize) / 2)
    }

    private var separatorTint: Color {
        isDark ? .white.opacity(FocalMetrics.MetaText.darkOpacity) : .black.opacity(FocalMetrics.MetaText.lightOpacity)
    }

    var body: some View {
        FocalRevealedDetail(isHeld: isMenuOpen) {
            HStack(spacing: 0) {
                Text(verbatim: "·")
                    .font(MeeshyFont.relative(nameSize, weight: FocalMetrics.Name.weight))
                    .foregroundStyle(separatorTint)
                    .accessibilityHidden(true)
                FocalWandMenuButton(actions: actions, accentColor: accentColor) { isMenuOpen = $0 }
                    .frame(width: FocalAuthorWand.hitSide, height: FocalAuthorWand.hitSide)
                    .padding(.vertical, -overflow)
                    .modifier(MessageAvatarPressClaim(hasMenu: true, claimant: .wand))
            }
        }
    }
}

/// Le bouton système qui porte le menu. UIKit, parce que lui seul DIT quand
/// son menu s'ouvre et se ferme — c'est ce qui retient la baguette à l'écran.
struct FocalWandMenuButton: UIViewRepresentable {
    let actions: [MessageEditMenuAction]
    let accentColor: String
    let onMenuPresentationChange: (Bool) -> Void

    func makeUIView(context: Context) -> FocalWandButton {
        let button = FocalWandButton(type: .system)
        button.showsMenuAsPrimaryAction = true
        button.accessibilityIdentifier = "focal-author-wand"
        apply(to: button)
        return button
    }

    func updateUIView(_ button: FocalWandButton, context: Context) {
        apply(to: button)
    }

    /// Réécrit à CHAQUE mise à jour : une cellule recyclée porte un autre
    /// message, et un menu périmé agirait sur le mauvais.
    private func apply(to button: FocalWandButton) {
        let glyph = UIImage.SymbolConfiguration(textStyle: .subheadline)
            .applying(UIImage.SymbolConfiguration(weight: .semibold))
        button.setImage(UIImage(systemName: ComposerWandMenu.wandSymbol, withConfiguration: glyph), for: .normal)
        button.tintColor = UIColor(Color(hex: accentColor))
        button.menu = UIMenu(children: actions.map(EditMenuHostView.element))
        button.onMenuPresentationChange = onMenuPresentationChange
        button.accessibilityLabel = String(localized: "focal.row.author_wand", defaultValue: "Actions du message", bundle: .main)
    }
}

/// `UIButton` qui relaie l'ouverture et la fermeture de son menu.
final class FocalWandButton: UIButton {
    // Deinit NON isolée : UIKit libère la vue au recyclage de cellule, hors
    // d'une tâche (garde `MainActorDeinitSourceGuardTests`).
    nonisolated deinit {}

    var onMenuPresentationChange: ((Bool) -> Void)?

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction,
                                         willDisplayMenuFor configuration: UIContextMenuConfiguration,
                                         animator: UIContextMenuInteractionAnimating?) {
        super.contextMenuInteraction(interaction, willDisplayMenuFor: configuration, animator: animator)
        onMenuPresentationChange?(true)
    }

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction,
                                         willEndFor configuration: UIContextMenuConfiguration,
                                         animator: UIContextMenuInteractionAnimating?) {
        super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
        onMenuPresentationChange?(false)
    }
}

/// **L'icône « traduire » après les drapeaux d'une rangée ordinaire** (#24725).
///
/// Même glyphe et même libellé que l'icône de la bande du message magnifié, même
/// destination : la vue Langue. Elle ne porte pas d'horloge : l'hôte la pose dans
/// `FocalRevealedDetail`, la fenêtre qui montre déjà l'heure et les coches.
struct FocalTranslationDoor: View {
    static let symbol = "character.bubble"

    let accentColor: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: Self.symbol)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color(hex: accentColor))
                .frame(minWidth: FocalAuthorWand.hitSide, minHeight: LanguageFlagChip.Metrics.compact.hitSide)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "focal.focus.translation_detail", defaultValue: "Détails de traduction", bundle: .main))
    }
}
