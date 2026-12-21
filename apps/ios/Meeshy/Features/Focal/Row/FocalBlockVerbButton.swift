import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **Répondre ou Transférer, icône puis légende, sur la ligne de l'auteur**
/// (#24913).
///
/// UIKit, parce qu'un `UIButton` porte nativement les deux gestes demandés : le
/// toucher déclenche son action (l'en-tête du bloc), l'appui long ouvre son
/// menu (les messages du bloc), et lui seul DIT quand ce menu s'ouvre et se
/// ferme — ce qui retient la ligne à l'écran pendant qu'on choisit. Le menu est
/// différé : le début des messages n'est lu qu'à son ouverture.
struct FocalBlockVerbButton: UIViewRepresentable {
    let verb: FocalBlockVerb
    let action: MessageEditMenuAction
    let accentColor: String
    let offer: FocalAuthorBlockOffer?
    let onMenuPresentationChange: (Bool) -> Void

    func makeUIView(context: Context) -> FocalBlockButton {
        let button = FocalBlockButton(type: .system)
        button.showsMenuAsPrimaryAction = false
        button.addAction(UIAction { [weak button] _ in button?.onPrimary?() }, for: .primaryActionTriggered)
        button.setContentHuggingPriority(.required, for: .horizontal)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        apply(to: button)
        return button
    }

    /// Réécrit à CHAQUE mise à jour : une cellule recyclée porte un autre bloc,
    /// et un menu périmé agirait sur le mauvais.
    func updateUIView(_ button: FocalBlockButton, context: Context) {
        apply(to: button)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView button: FocalBlockButton, context: Context) -> CGSize? {
        let fitted = button.intrinsicContentSize
        return CGSize(width: fitted.width, height: max(fitted.height, FocalAuthorWand.hitSide))
    }

    private func apply(to button: FocalBlockButton) {
        button.style = configuration(for:)
        button.configuration = configuration(for: button.traitCollection)
        button.onPrimary = primary
        button.menu = offer.flatMap { $0.opensMenu ? Self.menu(verb, offer: $0) : nil }
        button.accessibilityChoices = offer.flatMap { offer in
            offer.opensMenu ? { FocalAuthorBlock.accessibilityChoices(verb, of: offer.members()) } : nil
        }
        button.performChoice = offer.map { offer in { offer.perform(verb, ids: $0) } }
        button.onMenuPresentationChange = onMenuPresentationChange
        button.accessibilityLabel = action.title
        button.accessibilityIdentifier = "focal-author-\(action.id)"
    }

    /// Le toucher vise l'en-tête du bloc ; sans offre de bloc, l'entrée du menu
    /// du message elle-même.
    private var primary: () -> Void {
        guard let offer else { return action.perform }
        return { offer.performPrimary(verb) }
    }

    /// La légende suit la taille du texte : la police se résout sur les traits
    /// courants, et se résout de nouveau quand ils changent.
    private func configuration(for traits: UITraitCollection) -> UIButton.Configuration {
        let base = UIFont.preferredFont(forTextStyle: .caption2, compatibleWith: traits)
        let font = UIFont(descriptor: base.fontDescriptor.addingAttributes(
            [.traits: [UIFontDescriptor.TraitKey.weight: UIFont.Weight.semibold]]
        ), size: base.pointSize)
        var configuration = UIButton.Configuration.plain()
        configuration.image = action.systemImage.flatMap {
            UIImage(meeshySymbol: $0, withConfiguration: UIImage.SymbolConfiguration(font: font))
        }
        configuration.imagePlacement = .leading
        configuration.imagePadding = MeeshySpacing.xs
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: MeeshySpacing.xxs, bottom: 0, trailing: MeeshySpacing.xxs)
        if verb.showsLegend { configuration.attributedTitle = AttributedString(action.title, attributes: AttributeContainer([.font: font])) }
        configuration.baseForegroundColor = UIColor(Color(hex: accentColor))
        return configuration
    }

    /// « Tout » d'abord, à part ; puis un message par ligne, dans l'ordre du fil.
    static func menu(_ verb: FocalBlockVerb, offer: FocalAuthorBlockOffer) -> UIMenu {
        let entries = UIDeferredMenuElement.uncached { completion in
            let choices = FocalAuthorBlock.choices(verb, of: offer.members())
            let actions = choices.map { choice in
                UIAction(title: choice.title) { _ in offer.perform(verb, ids: choice.ids) }
            }
            guard let all = choices.first, all.ids.count > 1 else { return completion(actions) }
            completion([
                UIMenu(options: .displayInline, children: [actions[0]]),
                UIMenu(options: .displayInline, children: Array(actions.dropFirst())),
            ])
        }
        return UIMenu(title: FocalAuthorBlock.menuTitle(verb), children: [entries])
    }
}

/// `UIButton` qui relaie l'ouverture et la fermeture de son menu, et offre à
/// VoiceOver une action par message du bloc.
final class FocalBlockButton: UIButton {
    // Deinit NON isolée : UIKit libère la vue au recyclage de cellule, hors
    // d'une tâche (garde `MainActorDeinitSourceGuardTests`).
    nonisolated deinit {}

    var onPrimary: (() -> Void)?
    var style: ((UITraitCollection) -> UIButton.Configuration)?
    var onMenuPresentationChange: ((Bool) -> Void)?
    var accessibilityChoices: (() -> [FocalBlockChoice])?
    var performChoice: (([String]) -> Void)?

    /// Lues à la demande de VoiceOver, jamais au montage.
    override var accessibilityCustomActions: [UIAccessibilityCustomAction]? {
        get {
            guard let accessibilityChoices, let performChoice else { return super.accessibilityCustomActions }
            return accessibilityChoices().map { choice in
                UIAccessibilityCustomAction(name: choice.title) { _ in
                    performChoice(choice.ids)
                    return true
                }
            }
        }
        set { super.accessibilityCustomActions = newValue }
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory,
              let style else { return }
        configuration = style(traitCollection)
    }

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
