import Foundation
import MeeshySDK

// MARK: - Ce que l'appareil sait remplir dans la bande Instant (#23116)

/// **Les champs que l'appareil préremplit** : l'heure, le moment de la journée
/// (#23811), la date et la saison de l'ouverture, la batterie, le modèle
/// d'appareil, le lieu déjà trouvé. Une fonction PURE : l'hôte lui remet ce qu'il a lu, elle ne lit rien elle-même.
/// La météo et la température se lisent au toucher de leur icône, quand l'hôte
/// sert une source météo (`StickerInstantBand`) ; les pas restent saisis.
nonisolated public enum StickerInstantPrefill {

    public enum Season: Sendable {
        case winter, spring, summer, autumn

        nonisolated var opposite: Season {
            switch self {
            case .winter: .summer
            case .spring: .autumn
            case .summer: .winter
            case .autumn: .spring
            }
        }
    }

    /// `battery` : le niveau et la charge, `nil` tant qu'ils ne sont pas lus.
    /// La saison est celle de l'hémisphère du fuseau du calendrier (#23188).
    /// `@MainActor` : `seasonName` lit `Bundle.module`, isolé au `MainActor` (SE-0466).
    @MainActor
    public static func values(at date: Date, calendar: Calendar, locale: Locale,
                              battery: StickerBatteryReading?, device: String?, place: String?) -> StickerInstantValues {
        let month = calendar.component(.month, from: date)
        let known: [StickerInstantData: String?] = [
            .heure: formatted(date, calendar: calendar, locale: locale, date: .none, time: .short),
            .moment: momentName(StickerMomentOfDay.of(hour: calendar.component(.hour, from: date))),
            .date: formatted(date, calendar: calendar, locale: locale, date: .medium, time: .none),
            .saison: seasonName(season(month: month, timeZone: calendar.timeZone)),
            .batterie: battery?.text,
            .appareil: device,
            .lieu: place,
        ]
        return StickerInstantValues(known.compactMapValues { $0 })
    }

    /// La saison du mois, dans l'hémisphère nord.
    public static func season(month: Int) -> Season {
        switch month {
        case 3...5: .spring
        case 6...8: .summer
        case 9...11: .autumn
        default: .winter
        }
    }

    /// La saison du mois dans l'hémisphère du fuseau (#23125) : décembre est
    /// l'été à Sydney.
    public static func season(month: Int, timeZone: TimeZone) -> Season {
        let northern = season(month: month)
        return StickerHemisphere.of(timeZone: timeZone.identifier) == .sud ? northern.opposite : northern
    }

    @MainActor
    public static func seasonName(_ season: Season) -> String {
        switch season {
        case .winter: String(localized: "sticker.instant.season.winter", defaultValue: "Hiver", bundle: .module)
        case .spring: String(localized: "sticker.instant.season.spring", defaultValue: "Printemps", bundle: .module)
        case .summer: String(localized: "sticker.instant.season.summer", defaultValue: "Été", bundle: .module)
        case .autumn: String(localized: "sticker.instant.season.autumn", defaultValue: "Automne", bundle: .module)
        }
    }

    /// Le nom du moment de la journée, dans la langue du lecteur (#23811).
    @MainActor
    public static func momentName(_ moment: StickerMomentOfDay) -> String {
        switch moment {
        case .aube: String(localized: "sticker.instant.moment.aube", defaultValue: "Aube", bundle: .module)
        case .matin: String(localized: "sticker.instant.moment.matin", defaultValue: "Matin", bundle: .module)
        case .midi: String(localized: "sticker.instant.moment.midi", defaultValue: "Midi", bundle: .module)
        case .apresMidi: String(localized: "sticker.instant.moment.apres-midi", defaultValue: "Après-midi", bundle: .module)
        case .soir: String(localized: "sticker.instant.moment.soir", defaultValue: "Soir", bundle: .module)
        case .nuit: String(localized: "sticker.instant.moment.nuit", defaultValue: "Nuit", bundle: .module)
        }
    }

    private static func formatted(_ value: Date, calendar: Calendar, locale: Locale,
                                  date: DateFormatter.Style, time: DateFormatter.Style) -> String {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = locale
        formatter.dateStyle = date
        formatter.timeStyle = time
        return formatter.string(from: value)
    }
}

extension StickerInstantValues {
    /// Ce que l'auteur a saisi, posé sur ce que l'appareil a prérempli : une
    /// saisie l'emporte, une saisie vide rend la valeur de l'appareil.
    nonisolated public func over(_ base: StickerInstantValues) -> StickerInstantValues {
        StickerInstantValues(base.filled.merging(filled) { _, typed in typed })
    }

    /// La valeur retenue d'un champ, saisie ou préremplie.
    nonisolated public func value(_ datum: StickerInstantData) -> String {
        filled[datum] ?? ""
    }

    /// Ce que le champ MONTRE : la frappe telle que tapée, espaces et vide
    /// compris, sinon la valeur de l'appareil. Montrer la valeur retenue
    /// mangerait l'espace à la frappe et rendrait un champ impossible à effacer.
    nonisolated public func shown(_ datum: StickerInstantData, over base: StickerInstantValues) -> String {
        values[datum] ?? base.value(datum)
    }
}
