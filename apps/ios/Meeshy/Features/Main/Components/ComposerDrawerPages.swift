import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les pages Stickers et Emoji du tiroir du (+) (#22112)

/// **L'onglet Stickers** : la vue unique à plat du produit (#9189, #23116),
/// posée dans le tiroir sans ses crans de feuille, sur la puce que le panneau
/// porte EN HAUT (écran 11, `ComposerStickerShelf`). Le choix part vers la
/// destination de l'hôte ; le tiroir reste ouvert pour le suivant.
struct ComposerDrawerStickerPage: View {
    let destination: StickerSheetDestination
    let accentColor: String
    /// Ce que l'hôte dit à la vue à plat : sa puce, ses suggérés ou les Instants de la feuille (#24574).
    var host: StickerFlatHost?
    let onPicked: () -> Void
    let onClose: () -> Void

    static let presentation: StickerSheetPresentation = .embedded

    var servedDestination: StickerSheetDestination {
        let host = destination.onChoice
        let picked = onPicked
        let byReference = destination.onReference.map { place in
            { (pick: StickerReferencePick) in
                picked()
                place(pick)
            }
        }
        return StickerSheetDestination(diesCut: destination.diesCut, leadsToVitrine: destination.leadsToVitrine,
                                       posesSceneLinks: destination.posesSceneLinks,
                                       mayKeepInServerLibrary: destination.mayKeepInServerLibrary,
                                       onChoice: { choice in
                                           picked()
                                           host(choice)
                                       },
                                       onReference: byReference)
    }

    var body: some View {
        MeeshyStickerSheet(destination: servedDestination, accentColor: accentColor, presentation: Self.presentation)
            .environment(\.meeshySheetClose, onClose)
            .stickerFlatHostProvided(host)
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
