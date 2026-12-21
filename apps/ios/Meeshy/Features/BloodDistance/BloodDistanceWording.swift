import Foundation
import MeeshySDK

/// Ce qui se montre de la distance d'un Sang (#18752, PRX-01) — une règle pure, la même sur les trois plateformes. Rien
/// sans état ni passé `expiresAt`. Le serveur a déjà ARRONDI : on ne recalcule rien, on écrit `meters` dans l'unité de son
/// palier, au format de nombres de la langue du lecteur (virgule décimale en français, point en anglais) — `near` sans
/// chiffre, `meters` en mètres entiers, `km` au dixième sous 10 km et en kilomètres entiers au-delà. L'unité reste celle
/// que le serveur a choisie (jamais convertie en miles) ; seul son nom se localise.
nonisolated enum BloodDistanceDisplay {

    static let tenKilometers = 10_000

    static func visible(_ state: BloodDistanceState?, at instant: Date) -> BloodDistanceState? {
        guard let state, !state.isExpired(at: instant) else { return nil }
        return state
    }

    /// La mesure à écrire et son nombre de décimales ; `nil` pour « tout près », qui ne porte aucun chiffre.
    static func measurement(of value: BloodDistanceValue) -> (measurement: Measurement<UnitLength>, fractionDigits: Int)? {
        switch value.bucket {
        case .near:
            return nil
        case .meters:
            return (Measurement(value: Double(value.meters), unit: .meters), 0)
        case .km:
            let digits = value.meters < tenKilometers ? 1 : 0
            return (Measurement(value: Double(value.meters) / 1_000, unit: .kilometers), digits)
        }
    }

    /// « 3,2 km » (`spelledOut == false`) ou « 3,2 kilomètres » (`true`, pour VoiceOver), dans la langue de `locale` ;
    /// `nil` pour « tout près ».
    static func figure(of value: BloodDistanceValue, spelledOut: Bool, locale: Locale) -> String? {
        guard let written = measurement(of: value) else { return nil }
        let number = FloatingPointFormatStyle<Double>.number
            .precision(.fractionLength(0...written.fractionDigits))
            .locale(locale)
        return written.measurement.formatted(
            .measurement(width: spelledOut ? .wide : .abbreviated, usage: .asProvided, numberFormatStyle: number)
            .locale(locale)
        )
    }
}

/// Les mots de la distance d'un Sang : « à 3,2 km », « à 400 m », « tout près », et pour VoiceOver « Awa est à 3,2
/// kilomètres ». Une seule source pour les langues de l'app — le catalogue. Aucun réglage n'a de mot ici : la distance se
/// coupe par les réglages de la position du Sang.
enum BloodDistanceWording {

    static let iconName = "location.fill"

    /// La phrase dite : « à 3,2 km », « à 400 m », « tout près ». À l'écran, le glyphe remplace « à » (`figure`).
    static func line(_ value: BloodDistanceValue, locale: Locale = .current) -> String {
        guard let figure = BloodDistanceDisplay.figure(of: value, spelledOut: false, locale: locale) else {
            return String(localized: "bloodDistance.near", defaultValue: "tout près", bundle: .main)
        }
        return String(format: String(localized: "bloodDistance.away", defaultValue: "à %@", bundle: .main), locale: locale, figure)
    }

    /// Ce qui s'ÉCRIT derrière le glyphe (#24049) : « 3,2 km », « 400 m », « tout près ». Le glyphe dit « à » ; la
    /// phrase entière reste à VoiceOver (`line`, `accessibilityLabel`).
    static func figure(_ value: BloodDistanceValue, locale: Locale = .current) -> String {
        BloodDistanceDisplay.figure(of: value, spelledOut: false, locale: locale)
            ?? String(localized: "bloodDistance.near", defaultValue: "tout près", bundle: .main)
    }

    /// Le libellé VoiceOver complet : « Awa est à 3,2 kilomètres », « Awa est tout près ».
    static func accessibilityLabel(_ value: BloodDistanceValue, name: String, locale: Locale = .current) -> String {
        guard let figure = BloodDistanceDisplay.figure(of: value, spelledOut: true, locale: locale) else {
            return String(format: String(localized: "bloodDistance.a11y.near", defaultValue: "%@ est tout près", bundle: .main),
                          locale: locale, name)
        }
        return String(format: String(localized: "bloodDistance.a11y.away", defaultValue: "%1$@ est à %2$@", bundle: .main),
                      locale: locale, name, figure)
    }
}
