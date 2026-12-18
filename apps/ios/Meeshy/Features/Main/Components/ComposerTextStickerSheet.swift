import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les dix cadres, rendus avec les mots tapés (#5326)

/// **Les cadres à mots, en tête de la feuille de l'appui long sur le sticker**
/// (#24574 ; directive porteur d'origine, #5326 : « affiche un menu qui liste
/// les possibles choix de sticker et leur rendu avec le texte ! Lorsqu'on
/// choisit ça envoi directement ! »).
///
/// Des DESSINS et non des libellés : ce qu'il y a à comparer, ce sont dix cadres
/// autour des mêmes mots. Ils ne paraissent que si le champ a des mots et que
/// l'hôte sait les envoyer (`ComposerLiveStickerRequest.frameWords`).
///
/// Choisir envoie, sans étape de confirmation : la vignette a déjà montré le
/// résultat, et le geste porte sa propre annulation (supprimer le message
/// envoyé).
struct ComposerTextStickerFrames: View {

    let text: String
    let onPick: (StickerTemplate) -> Void

    static let side: CGFloat = StickerSheetGrid.unmeasuredCellSide

    private var slots: [String: String] {
        [StickerSlotFiller.textSlot: text]
    }

    /// Le cadre que l'auteur emploie d'habitude en tête, le catalogue ensuite.
    private var templates: [StickerTemplate] {
        ComposerTextStickerChoice.rotation(
            recents: StickerUsageStore.shared.recents,
            favorites: StickerUsageStore.shared.favorites,
            catalog: StickerTemplateCatalog.templates(family: .text)
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(String(localized: "composer.liveStickers.frames", defaultValue: "Dans un cadre", bundle: .main))
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.horizontal, MeeshySpacing.md)
                .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 0) {
                    ForEach(templates) { gabarit in
                        Button {
                            onPick(gabarit)
                        } label: {
                            StickerTemplatePreview(template: gabarit, slots: slots, side: Self.side)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(StickerPickerView.accessibilityLabel(for: gabarit, slots: slots))
                    }
                }
                .padding(.horizontal, MeeshySpacing.sm)
            }
            .frame(height: Self.side)
        }
        .padding(.vertical, MeeshySpacing.xs)
        .accessibilityIdentifier(MeeshyA11yID.composerTextStickerSheet)
    }
}
