import Foundation
import MeeshySDK

/// Les mots de l'heure locale d'un Ami (#18739) : l'annonce de la SyncPill, la ligne de l'en-tête, la ligne de la fiche
/// et du profil, et le réglage. Une seule source pour les langues de l'app — le catalogue. Jamais une position.
enum LocalTimeWording {

    /// L'annonce de la SyncPill : « Awa est désormais à l'heure de Tokyo ». Sans nom connu, la phrase parle d'« un
    /// proche ». La ville est le dernier segment de l'identifiant IANA.
    static func pillLabel(name: String?, timeZone: String) -> String {
        let city = LocalTimeZones.city(of: timeZone)
        guard let name else {
            return String(format: String(localized: "localTime.pill.changedSomeone",
                                         defaultValue: "Un proche est désormais à l'heure de %@", bundle: .main), city)
        }
        return String(format: String(localized: "localTime.pill.changed",
                                     defaultValue: "%1$@ est désormais à l'heure de %2$@", bundle: .main), name, city)
    }

    /// La ligne discrète de l'en-tête d'une conversation directe : « Il est 03:10 chez Awa ».
    static func headerLine(clock: String, name: String) -> String {
        String(format: String(localized: "localTime.header.line", defaultValue: "Il est %1$@ chez %2$@", bundle: .main),
               clock, name)
    }

    /// La valeur de la fiche et du profil : « 03:10 (UTC+9) ».
    static func detailValue(_ line: LocalTimeDisplay.Line) -> String {
        String(format: String(localized: "localTime.detail.value", defaultValue: "%1$@ (%2$@)", bundle: .main),
               line.clock, line.offset)
    }

    static var detailTitle: String {
        String(localized: "localTime.detail.title", defaultValue: "Heure locale", bundle: .main)
    }

    static let iconName = "clock"

    // MARK: - Le réglage

    static var sectionTitle: String {
        String(localized: "localTime.settings.section", defaultValue: "Heure locale", bundle: .main)
    }
    static var globalTitle: String {
        String(localized: "localTime.settings.global", defaultValue: "Partager mon heure locale avec mes Amis", bundle: .main)
    }
    static var globalSubtitle: String {
        String(localized: "localTime.settings.globalSubtitle",
               defaultValue: "Ils voient l'heure qu'il est chez toi, jamais où tu es.", bundle: .main)
    }
    static var saveFailed: String {
        String(localized: "localTime.settings.saveFailed", defaultValue: "Réglage non enregistré, réessaie", bundle: .main)
    }
}

/// Ce qui se montre de l'heure d'une personne — une règle pure : rien sans fuseau servi, rien quand son décalage est le
/// mien à cet instant (`LocalTimeZones.differ`, même règle que `timeZonesDiffer`), sinon l'heure à la minute dans la
/// langue du lecteur et le décalage sur UTC.
nonisolated enum LocalTimeDisplay {

    nonisolated struct Line: Equatable, Sendable {
        let clock: String
        let offset: String
    }

    static func line(theirs: String?, mine: String, at instant: Date, locale: Locale = .current) -> Line? {
        guard let theirs, LocalTimeZones.differ(mine: mine, theirs: theirs, at: instant),
              let zone = LocalTimeZones.timeZone(theirs) else { return nil }
        return Line(clock: clock(instant, in: zone, locale: locale),
                    offset: LocalTimeZones.offsetLabel(seconds: zone.secondsFromGMT(for: instant)))
    }

    /// L'heure à la minute, au format court de la langue du lecteur, dans le fuseau de l'autre.
    static func clock(_ instant: Date, in zone: TimeZone, locale: Locale) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        style.timeZone = zone
        style.locale = locale
        return instant.formatted(style)
    }
}
