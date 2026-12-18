import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que la barre remet à la feuille de l'appui long sur son sticker** (#24574) : la destination des stickers
/// (celle du panneau d'ajout), l'accent, si l'hôte sait envoyer un cadre à mots, et les deux suites — un sticker
/// choisi, « Tous les stickers ».
struct ComposerLiveStickerRequest: Identifiable {
    let id = UUID()
    let destination: StickerSheetDestination
    let accent: Color
    let offersFrames: Bool
    let onPicked: () -> Void
    let onAllStickers: () -> Void

    /// Les mots que les cadres dessinent : ceux du champ, quand il y en a et que l'hôte sait les envoyer ;
    /// `nil` : la feuille ne montre pas de cadres.
    static func frameWords(text: String, offersFrames: Bool) -> String? {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return offersFrames && !words.isEmpty ? words : nil
    }
}

/// **La feuille de l'appui long sur le sticker de la barre** (#24574) : les cadres à mots en tête quand le champ a
/// des mots, puis les stickers vivants — les Instants, leurs onglets et la puce Vivant, rendus par la même vue du SDK
/// que le panneau d'ajout. « Tous les stickers » referme la feuille et ouvre le panneau sur Stickers.
///
/// Un sticker choisi part par le chemin du panneau (sa destination), puis la feuille se referme.
struct ComposerLiveStickerSheet: View {
    let request: ComposerLiveStickerRequest
    let text: String
    let accentColor: String
    let onSendTextSticker: (StickerTemplate) -> Void
    /// « Tous les stickers » : l'hôte ouvre le panneau une fois la feuille partie.
    let onAllStickers: () -> Void
    @ObservedObject var catalogue: ComposerStickerCatalogue

    @Environment(\.dismiss) private var dismiss
    @State private var vivant = false
    @State private var tab: StickerInstantTab?

    init(request: ComposerLiveStickerRequest, text: String, accentColor: String,
         catalogue: ComposerStickerCatalogue = .shared, onSendTextSticker: @escaping (StickerTemplate) -> Void,
         onAllStickers: @escaping () -> Void) {
        self.request = request
        self.text = text
        self.accentColor = accentColor
        self.catalogue = catalogue
        self.onSendTextSticker = onSendTextSticker
        self.onAllStickers = onAllStickers
    }

    var body: some View {
        let live = ComposerLiveStickers(catalogue: catalogue.source, vivant: vivant, tab: tab,
                                        onVivant: { vivant = $0 }, onTab: { tab = $0 })
        NavigationStack {
            VStack(spacing: 0) {
                if let words = ComposerLiveStickerRequest.frameWords(text: text, offersFrames: request.offersFrames) {
                    ComposerTextStickerFrames(text: words) { template in
                        onSendTextSticker(template)
                        dismiss()
                    }
                }
                filterRow(live.filters)
                ComposerDrawerStickerPage(destination: request.destination, accentColor: accentColor,
                                          host: live.host(draft: text, accent: request.accent),
                                          onPicked: {
                                              request.onPicked()
                                              dismiss()
                                          },
                                          onClose: { dismiss() })
                    .frame(maxHeight: .infinity, alignment: .top)
            }
            .navigationTitle(String(localized: "composer.liveStickers.title", defaultValue: "Stickers vivants", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
        }
        .tint(request.accent)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .task { await catalogue.refresh() }
    }

    private func filterRow(_ filters: MeeshyAddPanelFilters) -> some View {
        MeeshyChipRow(filters.chips, selection: filters.selection, label: filters.label, mode: filters.mode,
                      layout: .scroll, semantics: .choice, surface: .theme, size: .compact,
                      inset: MeeshySpacing.md, onChange: filters.onChange)
            .padding(.vertical, MeeshySpacing.xs)
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)) { dismiss() }
        }
        ToolbarItem(placement: .primaryAction) {
            Button(String(localized: "composer.liveStickers.all", defaultValue: "Tous les stickers", bundle: .main)) {
                onAllStickers()
                dismiss()
            }
        }
    }
}
