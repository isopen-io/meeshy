import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La baguette en face de l'auteur** (#24725) — sur la ligne du nom d'une tête
/// de groupe, après un « · ». La baguette lance « Picture it » d'un toucher, et
/// Répondre (icône seule) et Transférer (icône et légende) se posent à sa droite.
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

    /// Le bloc que coiffe la ligne de l'auteur (#24913) : `nil` hors tête de groupe.
    func withAuthorBlock(_ block: FocalAuthorBlockOffer?) -> FocalRowActions {
        var actions = self
        actions.authorBlock = block
        return actions
    }

    /// La baguette d'une rangée : offerte à la tête d'un groupe seulement.
    func withWand(of message: MeeshyMessage, callbacks: MessageCellCallbacks, offered: Bool) -> FocalRowActions {
        withWand(offered ? FocalAuthorWand.entries(for: message, callbacks: callbacks) : [])
    }
}

/// « · », « ↩ », « ↪ Transférer », « · », puis la baguette (#24827, #24913), qui
/// paraissent PENDANT le défilement et s'effacent avec l'heure, les coches et
/// l'icône « traduire » : la même fenêtre, `FocalRevealedDetail`, jamais une
/// horloge à elle.
///
/// La baguette, à droite de Transférer, lance « Picture it » d'un toucher (l'entrée `imagine`).
/// Répondre (icône seule) et Transférer (icône puis légende), séparés d'un
/// point central, visent le BLOC : l'en-tête au toucher, un de ses messages
/// (ou tout le bloc, pour Transférer) à l'appui long (`FocalBlockVerbButton`).
/// Une entrée que la loi refuse n'est pas rendue.
///
/// Chaque cible fait 44 pt de haut sans pousser l'en-tête au-delà de sa réserve
/// de 34 pt : le surplus déborde dans les marges de la rangée. L'appui long y est
/// RÉCLAMÉ, et le menu du message ne s'ouvre pas sous le doigt. Un menu ouvert
/// RETIENT la ligne (`isHeld`) : elle ne disparaît pas pendant qu'on choisit.
struct FocalAuthorWandMenu: View {
    let actions: [MessageEditMenuAction]
    let block: FocalAuthorBlockOffer?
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
                separator
                ForEach(Array(FocalAuthorWand.verbs(of: actions).enumerated()), id: \.element.action.id) { index, entry in
                    if index > 0 { separator.padding(.horizontal, MeeshySpacing.xxs) }
                    FocalBlockVerbButton(verb: entry.verb, action: entry.action, accentColor: accentColor, offer: block) {
                        isMenuOpen = $0
                    }
                    .padding(.vertical, -overflow)
                    .modifier(MessageAvatarPressClaim(hasMenu: true, claimant: .wand))
                }
                ForEach(FocalAuthorWand.glyphs(of: actions)) { action in
                    if !FocalAuthorWand.verbs(of: actions).isEmpty { separator }
                    FocalAuthorWandGlyph(action: action, accentColor: accentColor)
                        .padding(.vertical, -overflow)
                        .padding(.horizontal, -FocalAuthorWand.glyphTrim)
                }
            }
        }
    }

    private var separatorTint: Color {
        isDark ? .white.opacity(FocalMetrics.MetaText.darkOpacity) : .black.opacity(FocalMetrics.MetaText.lightOpacity)
    }

    var body: some View {
        FocalRevealedDetail(isHeld: isMenuOpen) {
            HStack(spacing: 0) {
                separator
                ForEach(FocalAuthorWand.glyphs(of: actions)) { action in
                    FocalAuthorWandGlyph(action: action, accentColor: accentColor)
                        .padding(.vertical, -overflow)
                        .padding(.horizontal, -FocalAuthorWand.glyphTrim)
                }
                ForEach(Array(FocalAuthorWand.verbs(of: actions).enumerated()), id: \.element.action.id) { index, entry in
                    if index > 0 { separator.padding(.horizontal, MeeshySpacing.xxs) }
                    FocalBlockVerbButton(verb: entry.verb, action: entry.action, accentColor: accentColor, offer: block) {
                        isMenuOpen = $0
                    }
                    .padding(.vertical, -overflow)
                    .modifier(MessageAvatarPressClaim(hasMenu: true, claimant: .wand))
                }
            }
        }
    }

    private var separator: some View {
        Text(verbatim: "·")
            .font(MeeshyFont.relative(nameSize, weight: FocalMetrics.Name.weight))
            .foregroundStyle(separatorTint)
            .accessibilityHidden(true)
    }
}

extension FocalAuthorWand {
    /// La cible de 44 pt de la baguette déborde sur ses voisins par sa marge
    /// transparente : le glyphe reste serré, son toucher garde sa surface.
    static let glyphTrim: CGFloat = 10

    /// Les glyphes seuls : la baguette (« Picture it »).
    static func glyphs(of actions: [MessageEditMenuAction]) -> [MessageEditMenuAction] {
        actions.filter { verb(of: $0) == nil }
    }

    /// Répondre puis Transférer, chacun avec sa légende, dans l'ordre du menu.
    static func verbs(of actions: [MessageEditMenuAction]) -> [(verb: FocalBlockVerb, action: MessageEditMenuAction)] {
        actions.compactMap { action in verb(of: action).map { (verb: $0, action: action) } }
    }

    static func verb(of action: MessageEditMenuAction) -> FocalBlockVerb? {
        switch action.id {
        case "reply": return .reply
        case "forward": return .forward
        default: return nil
        }
    }

    /// Le glyphe d'une entrée : la baguette pour « Picture it », le symbole de
    /// la table des verbes pour les autres.
    static func symbol(of action: MessageEditMenuAction) -> String {
        action.id == "imagine" ? ComposerWandMenu.wandSymbol : (action.systemImage ?? ComposerWandMenu.wandSymbol)
    }
}

/// Un glyphe de la ligne d'auteur : plus petit que le nom, teinté de l'accent.
struct FocalAuthorWandGlyph: View {
    let action: MessageEditMenuAction
    let accentColor: String

    var body: some View {
        Button(action: action.perform) {
            Image(systemName: FocalAuthorWand.symbol(of: action))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color(hex: accentColor))
                .frame(width: FocalAuthorWand.hitSide, height: FocalAuthorWand.hitSide)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(action.title)
        .accessibilityIdentifier("focal-author-\(action.id)")
        .modifier(MessageAvatarPressClaim(hasMenu: true, claimant: .wand))
    }
}

/// **L'icône « traduire » après les drapeaux d'une rangée ordinaire** (#24725).
///
/// Même glyphe et même libellé que l'icône de la bande du message magnifié, même
/// destination : la vue Langue. Elle ne porte pas d'horloge : l'hôte la pose dans
/// `FocalRevealedDetail`, la fenêtre qui montre déjà l'heure et les coches.
struct FocalTranslationDoor: View {
    static let symbol = "translate"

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
