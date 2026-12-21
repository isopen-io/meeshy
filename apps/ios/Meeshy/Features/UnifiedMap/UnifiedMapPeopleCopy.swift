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

    /// Mon nom, en petit sous ma pastille du rail (#24115).
    static var railMeName: String {
        String(localized: "common.me", defaultValue: "Moi", bundle: .main)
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

    /// Sous le nom : l'âge de la position, « il y a 11 min » ; un lieu NOMMÉ le précède, « Bastille · il y a 11 min ».
    /// La précision générique ne s'écrit pas : l'épingle la dessine. `nil` quand rien ne se dit.
    static func whereAndWhen(_ card: UnifiedMapPersonCardModel, now: Date) -> String? {
        let parts = [namedPlace(card), age(card, now: now)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// Ce que le lecteur d'écran dit du lieu : le lieu nommé, sinon la précision servie ; puis l'âge.
    static func spokenWhereAndWhen(_ card: UnifiedMapPersonCardModel, now: Date) -> String {
        [namedPlace(card) ?? LocationMapCopy.precisionWord(card.precision), age(card, now: now)]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    private static func namedPlace(_ card: UnifiedMapPersonCardModel) -> String? {
        guard let place = card.place?.trimmingCharacters(in: .whitespacesAndNewlines), !place.isEmpty else { return nil }
        return place
    }

    /// Un Sang garde sa position au serveur : passé l'heure, son relevé se date en jour et heure (#25070). Pour les
    /// autres cercles, la position ne vit que dans le cache local, et l'âge relatif reste.
    private static func age(_ card: UnifiedMapPersonCardModel, now: Date) -> String? {
        let stamp = ProfileWhereStamp.of(card.updatedAt, now: now)
        if card.circle == .blood, case .at(let instant)? = stamp { return LocationDayTime.text(instant, now: now) }
        return stamp?.text(now: now)
    }

    /// La distance à moi, sans phrase : « 1,2 km » ; `nil` sans ma position.
    static func distance(_ card: UnifiedMapPersonCardModel, locale: Locale) -> String? {
        UnifiedMapPublicationCopy.fromMe(card.distance, locale: locale)
    }

    /// Ce que le bouton de distance dit au lecteur d'écran : « Itinéraire, 1,2 km ».
    static func directionsLabel(_ distance: String) -> String {
        "\(LocationMapCopy.directions), \(distance)"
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
            spokenWhereAndWhen(card, now: now),
            card.remaining(now: now).map(LocationMapCopy.remaining),
            card.shownArrival(now: now).map { LocationMapCopy.arrival($0, locale: locale) },
            distance(card, locale: locale),
            card.shownMotion(now: now).map(LocationMotionGlyph.label(for:)),
            card.shownBattery(now: now).map { BloodLocationCopy.battery(level: $0.level) },
            card.listening?.spoken
        ] + card.vitalSigns(now: now).map { Optional(vitalSpoken($0, name: card.name, now: now, locale: locale)) }
        return parts.compactMap { $0 }.joined(separator: ", ")
    }

    // MARK: - Les signaux de vie (#25267)

    /// La valeur courte posée après son glyphe : « depuis 14:10 », « jusqu'à 18:30 », « 6 400 pas », « il y a 12 min ».
    static func vitalShown(_ vital: UnifiedMapCardVital, now: Date, locale: Locale,
                           timeZone: TimeZone = .current) -> String {
        switch vital {
        case .unwell(let since):
            return String(format: String(localized: "unifiedMap.card.vital.unwellSince", defaultValue: "depuis %@",
                                         bundle: .main),
                          locale: locale, UnwellDisplay.clock(since, now: now, locale: locale, timeZone: timeZone))
        case .callAvailable(let until):
            return String(format: String(localized: "unifiedMap.card.vital.callUntil", defaultValue: "jusqu'à %@",
                                         bundle: .main),
                          locale: locale, CallAvailabilityDisplay.clock(until, locale: locale, timeZone: timeZone))
        case .steps(let count):
            return String(format: String(localized: "unifiedMap.card.vital.steps", defaultValue: "%@ pas", bundle: .main),
                          locale: locale, DailyActivityDisplay.steps(count, locale: locale))
        case .lastSeen(let date):
            return FriendRowDetail.lastSeenShown(date)
        }
    }

    /// La phrase entière, celle que l'écran ne montre pas mais que VoiceOver dit — la même qu'ailleurs dans l'app.
    static func vitalSpoken(_ vital: UnifiedMapCardVital, name: String, now: Date, locale: Locale,
                            timeZone: TimeZone = .current) -> String {
        switch vital {
        case .unwell(let since):
            return UnwellWording.headline(UnwellState(userId: "", since: since, expiresAt: .distantFuture), now: now,
                                          locale: locale, timeZone: timeZone)
        case .callAvailable(let until):
            return CallAvailabilityWording.readerLine(until: until, now: now, locale: locale, timeZone: timeZone)
        case .steps(let count):
            return String(format: String(localized: "dailyActivity.headline.steps", defaultValue: "%@ pas aujourd'hui",
                                         bundle: .main),
                          locale: locale, DailyActivityDisplay.steps(count, locale: locale))
        case .lastSeen(let date):
            return FriendRowDetail.lastSeenText(date)
        }
    }

    /// Le glyphe de chaque signal : celui que chaque feature porte déjà ailleurs dans l'app.
    static func vitalSymbol(_ vital: UnifiedMapCardVital) -> String {
        switch vital {
        case .unwell: return UnwellWording.iconName
        case .callAvailable: return CallAvailabilityWording.iconName
        case .steps: return DailyActivityWording.iconName
        case .lastSeen: return FriendRowDetailLine.lastSeenSymbol
        }
    }
}
