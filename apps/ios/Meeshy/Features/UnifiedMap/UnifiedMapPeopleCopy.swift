import Foundation
import MeeshySDK

/// Les mots de la couche Amis de la carte unifiée (#21325) : le rail, la rangée de fiches, la fiche. Ce qui se dit
/// déjà ailleurs (lieu, fraîcheur, distances, actions) se relit de `LocationMapCopy` et `UnifiedMapPublicationCopy`.
enum UnifiedMapPeopleCopy {

    // MARK: - Le rail

    static var railLabel: String {
        String(localized: "unifiedMap.rail.label", defaultValue: "Personnes sur la carte", bundle: .main)
    }

    static var railMe: String {
        String(localized: "unifiedMap.rail.me", defaultValue: "Ma position", bundle: .main)
    }

    static func railEnded(name: String) -> String {
        String(format: String(localized: "unifiedMap.rail.ended", defaultValue: "%@, partage terminé", bundle: .main), name)
    }

    /// La poignée du rail replié : « Afficher mes amis ».
    static var railHandle: String {
        String(localized: "unifiedMap.rail.handle", defaultValue: "Afficher mes amis", bundle: .main)
    }

    // MARK: - La fiche

    static var more: String {
        String(localized: "unifiedMap.card.more", defaultValue: "Plus d'actions", bundle: .main)
    }

    /// Sans ma position, la distance devient une invitation (vue E3).
    static var authorizeDistance: String {
        String(localized: "unifiedMap.card.authorize", defaultValue: "Voir la distance : autoriser ma position",
               bundle: .main)
    }

    /// Ce que VoiceOver dit d'une fiche qu'on fait défiler.
    static var cardHint: String {
        String(localized: "unifiedMap.card.hint", defaultValue: "Balayez vers le haut ou le bas pour changer de personne",
               bundle: .main)
    }

    /// « 34 % », dans le format de la langue.
    static func battery(_ state: BatteryReaderState, locale: Locale) -> String {
        (Double(state.level) / 100).formatted(.percent.locale(locale))
    }

    /// « Bastille » si le lieu est nommé, sinon la précision servie ; puis la fraîcheur.
    static func whereAndWhen(_ card: UnifiedMapPersonCardModel, now: Date) -> String {
        let place = card.place ?? LocationMapCopy.precisionWord(card.precision)
        let fresh = LocationMapCopy.freshness(SharedLocationFreshness(updatedAt: card.updatedAt, now: now))
        return "\(place) · \(fresh)"
    }

    /// La distance à moi : « 1,2 km de moi », « environ 3 km de moi » pour un partage flou ; `nil` sans ma position.
    static func distance(_ card: UnifiedMapPersonCardModel, locale: Locale) -> String? {
        UnifiedMapPublicationCopy.fromMe(card.distance, locale: locale)
    }

    /// Les raccourcis ↑ et ↓ du grand écran (#22642).
    static var previousPerson: String {
        String(localized: "unifiedMap.key.previousPerson", defaultValue: "Personne précédente", bundle: .main)
    }

    static var nextPerson: String {
        String(localized: "unifiedMap.key.nextPerson", defaultValue: "Personne suivante", bundle: .main)
    }

    /// Ce que chaque personne du rail dit au lecteur d'écran (#22642) : la phrase de sa fiche, jamais son seul nom.
    static func railSpoken(_ cards: [UnifiedMapPersonCardModel], now: Date, locale: Locale) -> [String: String] {
        Dictionary(cards.map { ($0.id, spoken($0, now: now, locale: locale)) }, uniquingKeysWith: { first, _ in first })
    }

    /// Ce qu'une personne dit d'elle au rail et à sa fiche : « Awa Diallo, Proche, 1,2 km de moi, 34 %, En ce moment :
    /// … ». Seulement ce que la fiche montre.
    static func spoken(_ card: UnifiedMapPersonCardModel, now: Date, locale: Locale) -> String {
        let parts: [String?] = [
            card.name,
            card.circle.map(CircleLevelNames.title(of:)),
            whereAndWhen(card, now: now),
            distance(card, locale: locale),
            card.shownMotion(now: now).map(LocationMotionGlyph.label(for:)),
            card.shownBattery(now: now).map { BloodLocationCopy.battery(level: $0.level) },
            card.listening?.spoken
        ]
        return parts.compactMap { $0 }.joined(separator: ", ")
    }
}
