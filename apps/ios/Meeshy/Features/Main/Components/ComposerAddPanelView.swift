import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que l'hôte branche sur le panneau d'ajout** (#22700) : chaque page
/// n'existe que si l'hôte sait la servir. `wired` dit les portes câblées ; le
/// panneau les croise avec la graine (`ComposerAttachmentOffer.served(by:)`).
struct ComposerAddPanelWiring {
    var wired: ComposerAttachmentOffer
    var stickers: StickerSheetDestination?
    var stickerState: ComposerStickerDrawerState?
    var onStickerPicked: () -> Void = {}
    var emoji: ((String) -> Void)?
    var inline: ComposerDrawerInlinePages?
    /// La porte d'un onglet qui ouvre la feuille ou le sélecteur d'aujourd'hui.
    var door: (ComposerDrawerTab) -> Void = { _ in }
}

extension ComposerAddPanelWiring {
    /// **Ce qu'une scène branche** : la feuille des stickers, l'emoji posé
    /// comme un sticker, la photothèque et les fichiers par leurs portes.
    static func scene(pose: @escaping (StickerSheetChoice) -> Void,
                      open: @escaping (ComposerMediaIntake) -> Void) -> ComposerAddPanelWiring {
        ComposerAddPanelWiring(
            wired: ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: false, file: true, sources: false,
                                           contact: false, poll: false, location: false, emoji: true, sticker: true),
            stickers: StickerSheetDestination(diesCut: false) { pose($0) },
            emoji: { pose(.emoji($0)) },
            door: { tab in if let source = sceneSource(for: tab) { open(source) } }
        )
    }

    /// La source qu'ouvre la porte d'un onglet de la scène.
    static func sceneSource(for tab: ComposerDrawerTab) -> ComposerMediaIntake? {
        switch tab {
        case .gallery: return .photoLibrary
        case .files: return .files
        case .recents, .stickers, .poll, .location, .contact, .emoji, .meeshy: return nil
        }
    }
}

/// **Le panneau d'ajout de l'app : UN composant, deux montages** (#22700,
/// décision 6 de `panneau-d-ajout-vue-finale.md`). Sous la barre (`.embedded`,
/// la poignée en tête, redimensionnable) ou en feuille autonome (`.sheet`,
/// titre et verbe de l'hôte) : la même vue, la même graine, les mêmes pages.
struct ComposerAddPanelView<Header: View, Recents: View>: View {
    let seed: ComposerAddPanelSeed
    let wiring: ComposerAddPanelWiring
    var presentation: MeeshyAddPanelPresentation = .embedded
    var title: String?
    var verb: MeeshyAddPanelVerb?
    @Binding var selection: ComposerDrawerTab?
    var surface: MeeshyChipRowSurface = .theme
    var tint: Color = MeeshyColors.brandPrimary
    var accentHex: String = MeeshyColors.brandPrimaryHex
    var isDark = false
    let onClosePanel: () -> Void
    @ViewBuilder let header: () -> Header
    /// La grille des récents, que seul l'hôte de la barre sait alimenter.
    @ViewBuilder let recents: () -> Recents

    /// Les onglets servis : offerts par la graine ET câblés par l'hôte.
    static func tabs(seed: ComposerAddPanelSeed, wired: ComposerAttachmentOffer) -> [ComposerDrawerTab] {
        ComposerDrawerTabs.tabs(offer: seed.offer.served(by: wired))
    }

    var body: some View {
        let tabs = Self.tabs(seed: seed, wired: wiring.wired)
        let stickers = tabs.contains(.stickers) ? wiring.stickerState : nil
        MeeshyAddPanel(
            label: String(localized: "composer.a11y.attachCarousel", defaultValue: "Types de pièces jointes", bundle: .main),
            tabsLabel: String(localized: "composer.a11y.drawerTabs", defaultValue: "Onglets du tiroir", bundle: .main),
            tabs: tabs.map(\.panelTab),
            presentation: presentation,
            initialTab: seed.openingTab(among: tabs),
            selection: $selection,
            title: title,
            verb: verb,
            surface: surface,
            tint: tint,
            filters: stickers.map { [.stickers: $0.filters] } ?? [:],
            marks: stickers?.marks.map { [.stickers: $0] } ?? [:],
            header: header
        ) { tab in
            page(tab, stickers: stickers)
        }
    }

    /// Récents, Stickers et Emoji portent leur contenu ; les autres onglets
    /// montrent la vue que l'hôte sert en ligne (#22694), à défaut leur porte.
    @ViewBuilder
    private func page(_ tab: ComposerDrawerTab, stickers: ComposerStickerDrawerState?) -> some View {
        switch tab {
        case .recents:
            recents()
        case .stickers:
            if let destination = wiring.stickers {
                ComposerDrawerStickerPage(destination: destination, accentColor: accentHex, state: stickers,
                                          accent: tint, isDark: isDark, onPicked: wiring.onStickerPicked,
                                          onClose: onClosePanel)
            }
        case .emoji:
            if let emoji = wiring.emoji {
                ComposerDrawerEmojiPage(isDark: isDark, onPick: emoji)
            }
        case .gallery, .files, .poll, .location, .contact, .meeshy:
            ComposerDrawerRoutedPage(tab: tab, inline: wiring.inline?.page(tab), tint: tint,
                                     onClosePanel: onClosePanel, onDoor: { wiring.door(tab) })
        }
    }
}

extension ComposerAddPanelView where Header == EmptyView, Recents == EmptyView {
    init(seed: ComposerAddPanelSeed, wiring: ComposerAddPanelWiring, presentation: MeeshyAddPanelPresentation,
         title: String?, verb: MeeshyAddPanelVerb?, selection: Binding<ComposerDrawerTab?>,
         tint: Color, accentHex: String, isDark: Bool, onClosePanel: @escaping () -> Void) {
        self.init(seed: seed, wiring: wiring, presentation: presentation, title: title, verb: verb,
                  selection: selection, tint: tint, accentHex: accentHex, isDark: isDark,
                  onClosePanel: onClosePanel, header: { EmptyView() }, recents: { EmptyView() })
    }
}

/// **Le second montage : la feuille autonome** (écran C1) — pour tout hôte
/// sans barre (scène, story, publication, réel). Elle garde son onglet, porte
/// le titre de l'hôte et se pose aux détentes moyenne et grande.
struct ComposerAddPanelSheet: View {
    let seed: ComposerAddPanelSeed
    /// `nil` quand l'hôte présente la feuille sous son propre en-tête titré.
    let title: String?
    let wiring: ComposerAddPanelWiring
    var verb: MeeshyAddPanelVerb?
    var tint: Color = MeeshyColors.brandPrimary
    var accentHex: String = MeeshyColors.brandPrimaryHex
    let onClose: () -> Void

    @State private var selection: ComposerDrawerTab?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        ComposerAddPanelView(seed: seed, wiring: wiring, presentation: .sheet, title: title, verb: verb,
                             selection: $selection, tint: tint, accentHex: accentHex,
                             isDark: colorScheme == .dark, onClosePanel: onClose)
            .padding(.top, MeeshySpacing.md)
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
    }

    static var sceneTitle: String {
        String(localized: "composer.addPanel.sceneTitle", defaultValue: "Ajouter à la scène", bundle: .main)
    }
}
