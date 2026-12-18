import SwiftUI
import MeeshySDK

// MARK: - La bande des champs sous Instant (#23116)

/// **Les données que les Instants mettent en scène**, une capsule par champ :
/// l'heure, la date, la saison, la batterie, l'appareil, le lieu et le message
/// de la zone de saisie arrivent préremplis ; tout se modifie, et les vignettes
/// du dessous se redessinent à la frappe (loi 7). L'icône d'un champ va
/// chercher sa donnée exacte (#23188) : l'appareil, la carte ou la source
/// météo. La bande défile à l'horizontale.
struct StickerInstantFieldsBand: View {
    /// Ce que l'auteur a tapé, tel quel.
    let typed: StickerInstantValues
    /// Ce que l'appareil sait.
    let device: StickerInstantValues
    let accent: Color
    /// Les champs de l'onglet ouvert (#23220) ; tous, sans onglet.
    var fields: [StickerInstantData] = StickerInstantData.fields
    /// Les champs dont l'icône va chercher la donnée (`StickerInstantFetch`).
    let fetchable: Set<StickerInstantData>
    let onChange: (StickerInstantData, String) -> Void
    let onFetch: (StickerInstantData) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(fields, id: \.self) { datum in
                    field(datum)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "sticker.instant.fields.label", defaultValue: "Données des instants",
                                   bundle: .module))
    }

    private func field(_ datum: StickerInstantData) -> some View {
        HStack(spacing: MeeshySpacing.xs) {
            icon(datum)
            TextField(Self.label(datum), text: Binding(get: { typed.shown(datum, over: device) }, set: { onChange(datum, $0) }))
                .meeshyScaledFont(13)
                .fixedSize()
                .frame(minWidth: 64)
                .submitLabel(.done)
                .accessibilityLabel(Self.label(datum))
                .accessibilityIdentifier("sticker.instant.field.\(datum.rawValue)")
        }
        .padding(.horizontal, MeeshySpacing.md)
        .frame(minHeight: 44)
        .background(Color.primary.opacity(MeeshyOpacity.subtle), in: Capsule())
    }

    /// L'icône d'un champ que l'on sait remplir est un bouton de 44 points de
    /// haut ; les autres restent un repère que VoiceOver tait.
    @ViewBuilder
    private func icon(_ datum: StickerInstantData) -> some View {
        let glyph = Image(systemName: Self.symbol(datum))
            .meeshyScaledFont(12, weight: .semibold)
            .foregroundStyle(accent)
        if fetchable.contains(datum) {
            Button {
                HapticFeedback.light()
                onFetch(datum)
            } label: {
                glyph
                    .frame(minWidth: 28, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(format: String(localized: "sticker.instant.fetch.a11y",
                                                      defaultValue: "Remplir « %@ » avec la donnée exacte",
                                                      bundle: .module), Self.label(datum)))
            .accessibilityIdentifier("sticker.instant.fetch.\(datum.rawValue)")
        } else {
            glyph.accessibilityHidden(true)
        }
    }

    static func symbol(_ datum: StickerInstantData) -> String {
        switch datum {
        case .heure: "clock"
        case .moment: "sun.horizon"
        case .date: "calendar"
        case .duree: "timer"
        case .saison: "leaf"
        case .meteo: "cloud.sun"
        case .temperature: "thermometer.medium"
        case .lieu: "mappin.and.ellipse"
        case .distance: "point.topleft.down.to.point.bottomright.curvepath"
        case .pas: "figure.walk"
        case .batterie: "battery.75percent"
        case .appareil: "iphone"
        case .tension: "heart.text.square"
        case .texte: "text.bubble"
        case .reference: "link"
        default: "sparkles"
        }
    }

    static func label(_ datum: StickerInstantData) -> String {
        switch datum {
        case .heure: String(localized: "sticker.instant.field.heure", defaultValue: "Heure", bundle: .module)
        case .moment: String(localized: "sticker.instant.field.moment", defaultValue: "Moment", bundle: .module)
        case .date: String(localized: "sticker.instant.field.date", defaultValue: "Date", bundle: .module)
        case .duree: String(localized: "sticker.instant.field.duree", defaultValue: "Durée", bundle: .module)
        case .saison: String(localized: "sticker.instant.field.saison", defaultValue: "Saison", bundle: .module)
        case .meteo: String(localized: "sticker.instant.field.meteo", defaultValue: "Météo", bundle: .module)
        case .temperature: String(localized: "sticker.instant.field.temperature", defaultValue: "Température", bundle: .module)
        case .lieu: String(localized: "sticker.instant.field.lieu", defaultValue: "Lieu", bundle: .module)
        case .distance: String(localized: "sticker.instant.field.distance", defaultValue: "Distance de", bundle: .module)
        case .pas: String(localized: "sticker.instant.field.pas", defaultValue: "Pas", bundle: .module)
        case .batterie: String(localized: "sticker.instant.field.batterie", defaultValue: "Batterie", bundle: .module)
        case .appareil: String(localized: "sticker.instant.field.appareil", defaultValue: "Appareil", bundle: .module)
        case .tension: String(localized: "sticker.instant.field.tension", defaultValue: "Tension", bundle: .module)
        case .texte: String(localized: "sticker.instant.field.texte", defaultValue: "Message", bundle: .module)
        case .reference: String(localized: "sticker.instant.field.reference", defaultValue: "Référence", bundle: .module)
        default: datum.rawValue
        }
    }
}
