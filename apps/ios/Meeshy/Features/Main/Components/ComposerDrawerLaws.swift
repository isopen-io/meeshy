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

    /// Le nom du (+) : ce qu'il fait (ouvrir le panneau, ou rendre le clavier — il devient le clavier), puis le compte.
    static func buttonLabel(drawerOpen: Bool, count: Int) -> String {
        accessibilityLabel(
            action: drawerOpen
                ? String(localized: "composer.a11y.backToKeyboard", defaultValue: "Revenir au clavier", bundle: .main)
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

/// **Le (+) de la barre** (écran P, loi 1 ; écrans 10 et 11 de la barre) : fermé,
/// le + en verre ; ouvert, le clavier sur un voile de l'accent — son toucher rend
/// le clavier. Dans les deux cas il porte le compte des pièces.
struct ComposerPlusButton: View {
    let isOpen: Bool
    let count: Int
    let tint: Color
    let iconColor: Color
    let rotation: Double
    let action: () -> Void

    static func symbol(isOpen: Bool) -> String { isOpen ? "keyboard" : "plus" }

    var body: some View {
        Button(action: action) {
            Image(systemName: Self.symbol(isOpen: isOpen))
                .font((isOpen ? Font.callout : Font.body).weight(.semibold))
                .foregroundColor(isOpen ? tint : iconColor)
                .rotationEffect(.degrees(isOpen ? 0 : rotation))
                .frame(width: ComposerBarMetrics.controlSide, height: ComposerBarMetrics.controlSide)
                .background { if isOpen { Circle().fill(tint.opacity(0.16)) } }
                .adaptiveLiquidGlass(in: Circle(), interactive: true)
                .overlay(alignment: .topTrailing) { ComposerPlusBadgeView(count: count, tint: tint) }
                .meeshyMotion(.rise, value: isOpen)
        }
        .accessibilityLabel(ComposerPlusBadge.buttonLabel(drawerOpen: isOpen, count: count))
    }
}

/// **La rangée d'outils** (éphémère, vue unique, effets, caméra) ne se montre
/// qu'au repos : panneau d'ajout ouvert ou prise en cours, elle s'efface
/// (écrans 10, 11 et 12 de la barre). La langue n'y est plus : elle vit dans le
/// champ (loi 10).
///
/// **Ce qu'elle portait et qui ne peut pas disparaître lui survit** sur une
/// rangée de secours (décision 19) : le ⌄ de l'hôte, qui doit toujours pouvoir
/// replier, et le compteur de la loi 13, seule raison visible d'un envoi éteint.
/// Pendant une prise, le texte n'est pas ce qui part et seul un ⌄ qui le
/// demande survit (#9893). Panneau ouvert, seul un ⌄ qui y survit reste :
/// celui de la conversation n'y survit pas, ouvrir le panneau c'est composer
/// (écran 10, `ConversationComposerFold.foldSurvivesPanel`).
nonisolated enum ComposerToolbarRowLaw {
    enum Survivor: Hashable, Sendable {
        case counter
        case fold
    }

    static func shows(recording: Bool, panelOpen: Bool) -> Bool { !recording && !panelOpen }

    static func survivors(recording: Bool, panelOpen: Bool, hasCounter: Bool,
                          offersFold: Bool, foldSurvivesRecording: Bool, foldSurvivesPanel: Bool) -> [Survivor] {
        guard !shows(recording: recording, panelOpen: panelOpen) else { return [] }
        guard !recording else {
            return offersFold && ComposerFoldPlacement.rowDuringRecording(isRecording: true,
                                                                          survivesRecording: foldSurvivesRecording)
                ? [.fold] : []
        }
        return (hasCounter ? [.counter] : []) + (offersFold && foldSurvivesPanel ? [.fold] : [])
    }
}

/// **Replier une barre dont le panneau est ouvert le ferme d'abord** : repliée à
/// hauteur nulle, la barre ne laisse aucun panneau annoncé ouvert
/// (`ComposerAddPanelPresence`, `KeyboardFirstScrollGate`).
nonisolated enum ComposerFoldTap {
    enum Step: Equatable, Sendable {
        case closePanel
        case fold
    }

    static func steps(panelOpen: Bool) -> [Step] { (panelOpen ? [.closePanel] : []) + [.fold] }
}

/// **Le micro du champ ne vit qu'au REPOS** : clavier levé ou panneau ouvert à sa
/// place, le champ garde la disposition de la saisie — même retrait, même largeur
/// de texte — et ne saute pas quand l'un remplace l'autre (écran 10, décision 19).
nonisolated enum ComposerFieldMic {
    static func shows(voiceOffered: Bool, fieldFocused: Bool, panelOpen: Bool) -> Bool {
        voiceOffered && !fieldFocused && !panelOpen
    }
}
