import SwiftUI
import MeeshySDK

// MARK: - Les Instants dans « Personnalisés » (#9069)

extension StickerPickerView {

    /// **Mee et Meo écrivent tes mots, ton lieu, l'heure et la météo écrite
    /// sous son titre (#9113)** ; les vignettes montrent ce qui partira.
    ///
    /// Chaque ligne est un enfant DIRECT de la pile paresseuse de la feuille —
    /// une pile imbriquée ne créait pas ses rangées au-delà de la première
    /// mesure (la section Météo restait vide, 2026-10-02). L'onglet espace ses
    /// enfants comme des sections ; une rangée se rapproche de la précédente
    /// par une marge haute négative, les titres gardent l'aération.
    @ViewBuilder
    var meeInstantSections: some View {
        if let meeInstantPick {
            let typed = meeInstantTypedSlots
            sectionHeader(symbole: StickerSheetTab.meeAndMeo.symbolName,
                          titre: String(localized: "sticker.sheet.instants.title",
                                        defaultValue: "Instants", bundle: .module)) {
                Text(String(localized: "sticker.sheet.instants.hint",
                            defaultValue: "Ce que vous écrivez s’affiche sur le sticker", bundle: .module))
                    .font(MeeshyFont.relative(12, design: .rounded))
                    .foregroundStyle(.secondary)
            }
            ForEach(MeeInstantCatalog.rows(columns: grid.columns)) { row in
                switch row {
                case .title(let kind):
                    Text(Self.instantKindTitle(kind))
                        .font(MeeshyFont.relative(13, weight: .semibold, design: .rounded))
                        .foregroundStyle(.secondary)
                        .padding(.top, Self.instantTitlePull)
                        .padding(.bottom, kind == .meteo ? 0 : Self.instantTitleGap)
                    if kind == .meteo {
                        MeeInstantWeatherField(text: $typedInstantWeather)
                            .padding(.top, Self.instantTitleGap - Self.rowSpacing(for: .custom))
                            .padding(.bottom, Self.instantTitleGap)
                    }
                case .instants(let instants):
                    instantRow(instants, typed: typed, pick: meeInstantPick)
                        .padding(.top, Self.instantRowPull)
                }
            }
        }
    }

    /// Ce qui sépare un titre, ou le champ météo, de la rangée qui le suit.
    private static let instantTitleGap: CGFloat = 8
    /// Ramène l'espacement de section de l'onglet à RIEN : deux rangées se touchent (#22882).
    private static var instantRowPull: CGFloat { -Self.rowSpacing(for: .custom) }
    private static var instantTitlePull: CGFloat { 16 - Self.rowSpacing(for: .custom) }

    /// Ce que l'onglet sait déjà, rangé par emplacement.
    var meeInstantTypedSlots: [MeeSlot: String] {
        MeeInstantTyping.slots(message: typedStickerTextTrimmed,
                               place: currentPlace?.name,
                               time: StickerSlotFiller.timeSlots(at: openedAt)[StickerSlotFiller.timeSlot],
                               weather: typedInstantWeather)
    }

    private func instantRow(_ instants: [MeeInstant], typed: [MeeSlot: String],
                            pick: @escaping (MeeInstant, [MeeSlot: String]) -> Void) -> some View {
        HStack(spacing: 0) {
            ForEach(instants) { instant in
                Button {
                    HapticFeedback.medium()
                    pick(instant, instant.sentSlots(typed))
                } label: {
                    MeeInstantView(instant: instant, slots: typed, side: grid.cellSide, pixelCap: grid.stillPixelCap)
                        .frame(width: grid.cellSide, height: grid.cellSide)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(instant.title)
                .accessibilityIdentifier(StickerAccessibilityID.instant(instant.id))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: grid.cellSide)
    }

    static func instantKindTitle(_ kind: MeeInstant.Kind) -> String {
        switch kind {
        case .message: String(localized: "sticker.sheet.instants.message", defaultValue: "Messages", bundle: .module)
        case .moment: String(localized: "sticker.sheet.instants.moment", defaultValue: "Moments", bundle: .module)
        case .lieu: String(localized: "sticker.sheet.instants.lieu", defaultValue: "Lieux", bundle: .module)
        case .meteo: String(localized: "sticker.sheet.instants.meteo", defaultValue: "Météo", bundle: .module)
        }
    }
}
