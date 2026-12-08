import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les pages Stickers et Emoji du tiroir du (+) (#22112)

/// **L'onglet Stickers** : ses sections filtrées (écran 11, `ComposerStickerShelf`),
/// et sous le filtre « Tous » la feuille unique du produit (#9189), posée dans
/// le tiroir sans ses crans de feuille. Le choix part vers la destination de
/// l'hôte ; le tiroir reste ouvert pour le suivant.
struct ComposerDrawerStickerPage: View {
    let destination: StickerSheetDestination
    let accentColor: String
    var state: ComposerStickerDrawerState?
    var accent: Color = MeeshyColors.brandPrimary
    var isDark = false
    let onPicked: () -> Void
    let onClose: () -> Void

    static let presentation: StickerSheetPresentation = .embedded

    var servedDestination: StickerSheetDestination {
        let host = destination.onChoice
        let picked = onPicked
        return StickerSheetDestination(diesCut: destination.diesCut, leadsToVitrine: destination.leadsToVitrine) { choice in
            picked()
            host(choice)
        }
    }

    var body: some View {
        if let state, state.filter != .all, !state.sections.isEmpty {
            ComposerStickerShelfPage(sections: state.sections, filter: state.filter, highlighted: state.highlighted,
                                     destination: servedDestination, accent: accent, isDark: isDark)
        } else {
            MeeshyStickerSheet(destination: servedDestination, accentColor: accentColor, presentation: Self.presentation)
                .environment(\.meeshySheetClose, onClose)
        }
    }
}

/// **L'onglet Emoji** (écran P5, #22112) : la grille du kit pour la puce que
/// le panneau sert EN HAUT (« Récents » ou une catégorie, `ComposerEmojiDrawerState`).
/// L'emoji choisi s'écrit dans le champ et rejoint la rangée rapide ; aucune feuille.
struct ComposerDrawerEmojiPage: View {
    let emojis: [String]
    let onPick: (String) -> Void
    var recents: UserDefaults = .standard

    func pick(_ emoji: String) {
        RecentEmojiStore.record([emoji], in: recents)
        onPick(emoji)
    }

    var body: some View {
        EmojiGridPage(emojis: emojis) { pick($0) }
    }
}

/// **Un onglet-porte du panneau d'ajout** (#22444) : son glyphe, son nom et le
/// verbe qui ouvre la feuille du système ou de l'hôte. La feuille monte
/// par-dessus et, à son retour, le panneau est là (#22110).
struct ComposerDrawerDoorPage: View {
    let tab: ComposerDrawerTab
    let verb: String
    let tint: Color
    let onOpen: () -> Void

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            MeeshyStateBlock(
                kind: .empty,
                title: tab.label,
                primary: MeeshyStateBlockAction(title: verb, systemImage: tab.systemImage) {
                    HapticFeedback.light()
                    onOpen()
                },
                art: .none,
                tint: tint,
                announces: false,
                systemImage: tab.systemImage
            )
            .padding(.vertical, MeeshySpacing.lg)
        }
    }
}
