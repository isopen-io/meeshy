import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les pages Stickers et Emoji du tiroir du (+) (#22112)

/// **Quelles pages du tiroir se construisent.** Le pager balayable construit
/// d'avance la page voisine ; Stickers suit Récents, et la monter à chaque
/// appui sur (+) chargerait la feuille entière (injecteurs, packs, récents de
/// la bibliothèque) au moment même où le tiroir doit apparaître. Les pages
/// lourdes attendent donc leur première visite, puis restent montées.
nonisolated enum ComposerDrawerPageMount {
    static func isMounted(_ tab: ComposerDrawerTab, current: ComposerDrawerTab, visited: Set<ComposerDrawerTab>) -> Bool {
        tab == current || visited.contains(tab) || !waitsForFirstVisit(tab)
    }

    private static func waitsForFirstVisit(_ tab: ComposerDrawerTab) -> Bool {
        switch tab {
        case .stickers, .emoji: return true
        case .recents, .plus: return false
        }
    }
}

/// **L'onglet Stickers** : la feuille unique du produit (#9189), posée dans le
/// tiroir sans ses crans de feuille. Le choix part vers la destination de
/// l'hôte ; le tiroir reste ouvert pour le suivant.
struct ComposerDrawerStickerPage: View {
    let destination: StickerSheetDestination
    let accentColor: String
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
        MeeshyStickerSheet(destination: servedDestination, accentColor: accentColor, presentation: Self.presentation)
            .environment(\.meeshySheetClose, onClose)
    }
}

/// **L'onglet Emoji** : la grille du kit, sans son propre fond (le tiroir a
/// le sien). L'emoji choisi s'écrit dans le champ et rejoint la rangée rapide.
struct ComposerDrawerEmojiPage: View {
    let isDark: Bool
    let onPick: (String) -> Void
    var recents: UserDefaults = .standard

    func pick(_ emoji: String) {
        RecentEmojiStore.record([emoji], in: recents)
        onPick(emoji)
    }

    var body: some View {
        EmojiKeyboardPanel(style: isDark ? .dark : .light, showsBackground: false) { pick($0) }
    }
}
