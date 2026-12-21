import Foundation
import MeeshySDK

// MARK: - Les mots des dessins d'Instants (#23432)

extension StickerVivant {

    /// Le nom du sticker, pour VoiceOver et le menu de la case.
    public var title: String {
        switch self {
        case .horloge: String(localized: "sticker.vivant.name.horloge", defaultValue: "Horloge", bundle: .module)
        case .flip: String(localized: "sticker.vivant.name.flip", defaultValue: "Horloge à palettes", bundle: .module)
        case .reveil: String(localized: "sticker.vivant.name.reveil", defaultValue: "Réveil", bundle: .module)
        case .neon: String(localized: "sticker.vivant.name.neon", defaultValue: "Néon", bundle: .module)
        case .ciel: String(localized: "sticker.vivant.name.ciel", defaultValue: "Ciel", bundle: .module)
        case .calendrier: String(localized: "sticker.vivant.name.calendrier", defaultValue: "Calendrier", bundle: .module)
        case .billet: String(localized: "sticker.vivant.name.billet", defaultValue: "Billet", bundle: .module)
        case .epingle: String(localized: "sticker.vivant.name.epingle", defaultValue: "Épingle", bundle: .module)
        case .polaroid: String(localized: "sticker.vivant.name.polaroid", defaultValue: "Polaroïd", bundle: .module)
        case .meteo: String(localized: "sticker.vivant.name.meteo", defaultValue: "Météo", bundle: .module)
        case .pile: String(localized: "sticker.vivant.name.pile", defaultValue: "Batterie", bundle: .module)
        case .route: String(localized: "sticker.vivant.name.route", defaultValue: "En route", bundle: .module)
        case .tension: String(localized: "sticker.vivant.name.tension", defaultValue: "Tension", bundle: .module)
        case .bulle: String(localized: "sticker.vivant.name.bulle", defaultValue: "Bulle", bundle: .module)
        }
    }

    /// Le mot que le sticker écrit tant que l'auteur n'en a pas tapé.
    var sampleText: String {
        switch self {
        case .horloge: String(localized: "sticker.vivant.text.horloge", defaultValue: "C'est l'heure", bundle: .module)
        case .flip: String(localized: "sticker.vivant.text.flip", defaultValue: "Je pense à toi", bundle: .module)
        case .reveil: String(localized: "sticker.vivant.text.reveil", defaultValue: "Debout !", bundle: .module)
        case .neon: String(localized: "sticker.vivant.text.neon", defaultValue: "Ce soir", bundle: .module)
        case .ciel: String(localized: "sticker.vivant.text.ciel", defaultValue: "Belle journée", bundle: .module)
        case .calendrier: String(localized: "sticker.vivant.text.calendrier", defaultValue: "À noter", bundle: .module)
        case .billet: String(localized: "sticker.vivant.text.billet", defaultValue: "Rendez-vous", bundle: .module)
        case .epingle: String(localized: "sticker.vivant.text.epingle", defaultValue: "J'y suis", bundle: .module)
        case .polaroid: String(localized: "sticker.vivant.text.polaroid", defaultValue: "Souvenir", bundle: .module)
        case .meteo: String(localized: "sticker.vivant.text.meteo", defaultValue: "Il fait beau", bundle: .module)
        case .pile: String(localized: "sticker.vivant.text.pile", defaultValue: "Plein d'énergie", bundle: .module)
        case .route: String(localized: "sticker.vivant.text.route", defaultValue: "J'arrive", bundle: .module)
        case .tension: String(localized: "sticker.vivant.text.tension", defaultValue: "Ce matin", bundle: .module)
        case .bulle: String(localized: "sticker.vivant.text.bulle", defaultValue: "Coucou !", bundle: .module)
        }
    }

    /// **Ce que la case montre, et donc ce qui part** : pour chaque donnée
    /// saisie, la saisie et ce que l'appareil sait d'abord, une valeur d'exemple
    /// pour ce qui manque — le lecteur reçoit exactement le dessin que l'auteur a
    /// touché. L'heure y est aussi : en direct, c'est le repli d'un lecteur qui
    /// ne sait pas encore la faire vivre.
    public func shown(over values: [StickerInstantData: String], at now: Date = Date(),
                      locale: Locale = .current) -> [StickerInstantData: String] {
        Dictionary(uniqueKeysWithValues: data.compactMap { datum in
            let typed = values[datum]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let value = typed.isEmpty ? sample(datum, at: now, locale: locale) : typed
            return value.map { (datum, $0) }
        })
    }

    private func sample(_ datum: StickerInstantData, at now: Date, locale: Locale) -> String? {
        switch datum {
        case .heure: now.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale))
        case .moment: StickerInstantPrefill.momentName(StickerMomentOfDay.of(hour: Calendar.current.component(.hour, from: now)))
        case .date: now.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: locale))
        case .texte: sampleText
        case .lieu: String(localized: "sticker.vivant.sample.lieu", defaultValue: "Ici", bundle: .module)
        case .meteo: String(localized: "sticker.vivant.sample.meteo", defaultValue: "Grand soleil", bundle: .module)
        case .temperature: "24°"
        case .batterie: 0.82.formatted(.percent.locale(locale))
        case .distance: Measurement(value: 2.4, unit: UnitLength.kilometers)
            .formatted(.measurement(width: .abbreviated, usage: .asProvided).locale(locale))
        default: nil
        }
    }
}
