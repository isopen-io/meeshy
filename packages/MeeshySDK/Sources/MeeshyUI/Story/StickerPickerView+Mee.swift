import SwiftUI
import MeeshySDK

// MARK: - L'onglet Mee & Meo (#9053, #9058, #9068)

extension StickerPickerView {

    /// **Une section par INTENTION** — ce que le sticker permet de dire —, dans
    /// l'ordre du web : son titre, puis la phrase qui dit quand l'employer.
    /// Mee, Meo et leurs duos y sont rangés ENSEMBLE.
    ///
    /// **Des RANGÉES, pas une grille par section.** Chaque ligne est un enfant
    /// direct de la pile paresseuse de la feuille, d'une hauteur connue : la
    /// pile ne crée que ce qui entre à l'écran. Une `LazyVGrid` par intention
    /// créait ses quarante cases d'un coup et faisait osciller la hauteur du
    /// contenu au bas de la planche — défilement figé, processeur à 100 %
    ///
    /// `cast` : la distribution d'un pack intégré (#9190) — `nil`, la planche
    /// entière.
    @ViewBuilder
    func meeSections(cast: MeeSticker.Character?) -> some View {
        let rows = cast.map { MeeStickerCatalog.rows(columns: grid.columns, cast: $0) }
            ?? MeeStickerCatalog.rows(columns: grid.columns)
        let firstIntent = rows.first.flatMap { row -> MeeSticker.Intent? in
            if case .title(let intent) = row { return intent }
            return nil
        }
        ForEach(rows) { row in
            switch row {
            case .title(let intent):
                sectionHeader(symbole: StickerSheetTab.meeAndMeo.symbolName, titre: intent.title) {
                    Text(intent.hint)
                        .font(MeeshyFont.relative(12, design: .rounded))
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.top, intent == firstIntent
                         ? 0 : MeeshySpacing.xxl - Self.rowSpacing(for: StickerSheetTab.meeAndMeo))
                .padding(.bottom, MeeshySpacing.sm)
            case .stickers(let stickers):
                meeRow(stickers)
            }
        }
    }

    /// La grille des Mee de Favoris et Récents — les mêmes rangées.
    @ViewBuilder
    func meeGrid(_ stickers: [MeeSticker]) -> some View {
        let columns = grid.columns
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(stride(from: 0, to: stickers.count, by: columns)), id: \.self) { debut in
                meeRow(Array(stickers[debut..<min(debut + columns, stickers.count)]))
            }
        }
    }

    /// Une rangée : des cases qui se touchent, chacune du côté de sa colonne
    /// (`StickerSheetGrid`, #22882). Rangée à gauche, une rangée incomplète
    /// garde ses cases dans leurs colonnes.
    private func meeRow(_ stickers: [MeeSticker]) -> some View {
        HStack(spacing: 0) {
            ForEach(stickers) { sticker in
                meeCell(sticker)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: grid.cellSide)
    }

    private func meeCell(_ sticker: MeeSticker) -> some View {
        Button {
            HapticFeedback.medium()
            usage.noteUse(.mee(sticker))
            meeStickerPick?(sticker)
        } label: {
            MeeStickerFilmView(sticker: sticker, side: grid.cellSide, pixelCap: grid.stillPixelCap)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .stickerFavoriteMenu(.mee(sticker), usage: usage)
        .accessibilityLabel(sticker.title)
        .accessibilityIdentifier(StickerAccessibilityID.mee(sticker.id))
    }
}
