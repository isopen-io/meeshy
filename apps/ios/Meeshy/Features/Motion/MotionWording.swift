import Foundation
import MeeshySDK

/// Les mots du mode de déplacement (#18742, TEL-06) et de « peut-être au volant » (#18754, ACT-02) : l'état durable
/// (en-tête, fiche, profil), la coupure globale, le partage par personne et l'avertissement au geste d'appel. Une seule
/// source pour les langues de l'app — le catalogue. Tournures NON genrées, et jamais « conduit » : on ne sait pas si la
/// personne est passagère.
enum MotionWording {

    /// L'état durable : « À pied depuis 10 min », « En voiture depuis 1 h 20 min », « Immobile depuis 14:05 » (règle :
    /// `MotionDisplay.elapsed`).
    static func headline(_ state: MotionState, now: Date, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        switch MotionDisplay.elapsed(mode: state.mode, since: state.since, now: now) {
        case .minutes(let minutes):
            return String(format: minutesFormat(state.mode), locale: locale, minutes)
        case .hours(let hours, let minutes):
            return String(format: hoursFormat(state.mode), locale: locale, hours, minutes)
        case .clock(let start):
            return String(format: String(localized: "motion.state.stationary.clock", defaultValue: "Immobile depuis %@", bundle: .main),
                          locale: locale, MotionDisplay.clock(start, now: now, locale: locale, timeZone: timeZone))
        }
    }

    private static func minutesFormat(_ mode: MotionMode) -> String {
        switch mode {
        case .walking: return String(localized: "motion.state.walking.minutes", defaultValue: "À pied depuis %lld min", bundle: .main)
        case .cycling: return String(localized: "motion.state.cycling.minutes", defaultValue: "À vélo depuis %lld min", bundle: .main)
        case .automotive: return String(localized: "motion.state.automotive.minutes", defaultValue: "En voiture depuis %lld min", bundle: .main)
        case .transit: return String(localized: "motion.state.transit.minutes", defaultValue: "En transport depuis %lld min", bundle: .main)
        case .stationary: return String(localized: "motion.state.stationary.minutes", defaultValue: "Immobile depuis %lld min", bundle: .main)
        }
    }

    /// En mouvement depuis une heure ou plus. `stationary` n'y passe pas (`MotionDisplay` lui donne l'heure de début) :
    /// sa phrase n'existe que pour que le `switch` reste exhaustif sans mentir.
    private static func hoursFormat(_ mode: MotionMode) -> String {
        switch mode {
        case .walking: return String(localized: "motion.state.walking.hours", defaultValue: "À pied depuis %lld h %lld min", bundle: .main)
        case .cycling: return String(localized: "motion.state.cycling.hours", defaultValue: "À vélo depuis %lld h %lld min", bundle: .main)
        case .automotive: return String(localized: "motion.state.automotive.hours", defaultValue: "En voiture depuis %lld h %lld min", bundle: .main)
        case .stationary: return String(localized: "motion.state.stationary.hours", defaultValue: "Immobile depuis %lld h %lld min", bundle: .main)
        case .transit: return String(localized: "motion.state.transit.hours", defaultValue: "En transport depuis %lld h %lld min", bundle: .main)
        }
    }

    static func iconName(for mode: MotionMode) -> String {
        switch mode {
        case .walking: return "figure.walk"
        case .cycling: return "bicycle"
        case .automotive: return "car.fill"
        case .transit: return "tram.fill"
        case .stationary: return "figure.stand"
        }
    }

    static let settingsIconName = "figure.walk.motion"

    // MARK: - La coupure globale

    static var sectionTitle: String {
        String(localized: "motion.settings.section", defaultValue: "Déplacement", bundle: .main)
    }
    static var globalTitle: String {
        String(localized: "motion.settings.global", defaultValue: "Partager mon mode de déplacement", bundle: .main)
    }
    static var settingsWhat: String {
        String(localized: "motion.settings.what",
               defaultValue: "Ce qui est partagé : à pied, à vélo, en voiture, en transport ou immobile, et depuis quand, lu par ton téléphone. Jamais l'endroit où tu es.",
               bundle: .main)
    }
    static var settingsWho: String {
        String(localized: "motion.settings.who",
               defaultValue: "À qui : seulement les Sangs à qui tu l'ouvres, un par un, depuis leur fiche.",
               bundle: .main)
    }
    static var settingsStop: String {
        String(localized: "motion.settings.stop",
               defaultValue: "Pour l'arrêter : coupe cet interrupteur, l'arrêt est immédiat pour tout le monde.",
               bundle: .main)
    }
    static var saveFailed: String {
        String(localized: "motion.settings.saveFailed", defaultValue: "Réglage non enregistré, réessaie", bundle: .main)
    }

    // MARK: - Le partage par personne

    static var shareTitle: String {
        String(localized: "motion.share.person", defaultValue: "Partager mon mode de déplacement", bundle: .main)
    }
    static var shareFootnote: String {
        String(localized: "motion.share.footnote",
               defaultValue: "À pied, à vélo, en voiture ou immobile, et depuis quand", bundle: .main)
    }
    static var shareNeedsGlobal: String {
        String(localized: "motion.share.needsGlobal",
               defaultValue: "Active d'abord « Partager mon mode de déplacement » dans Moi.", bundle: .main)
    }

    // MARK: - « Peut-être au volant » (ACT-02)

    static func drivingWarningTitle(name: String) -> String {
        String(format: String(localized: "motion.drivingWarning.title", defaultValue: "%@ est peut-être au volant", bundle: .main), name)
    }
    static var drivingWarningMessage: String {
        String(localized: "motion.drivingWarning.message",
               defaultValue: "Son téléphone indique un trajet en voiture, sans savoir qui tient le volant.",
               bundle: .main)
    }
    static var drivingWarningCallAnyway: String {
        String(localized: "motion.drivingWarning.callAnyway", defaultValue: "Appeler quand même", bundle: .main)
    }
    static var drivingWarningCancel: String {
        String(localized: "motion.drivingWarning.cancel", defaultValue: "Annuler", bundle: .main)
    }
}

/// Ce qui se montre du mode d'une personne — une règle pure, la même sur les trois plateformes. Rien sans état ni passé
/// `expiresAt`. Moins d'une heure depuis le début : la durée en minutes entières, au moins une (« depuis 10 min »). Une
/// heure ou plus EN MOUVEMENT : heures et minutes (« depuis 1 h 20 min ») ; une heure ou plus IMMOBILE : l'heure locale
/// du début au format de la langue du lecteur, avec le jour ou la date si ce n'est pas aujourd'hui (« depuis 14:05 »),
/// comme « en appel ».
nonisolated enum MotionDisplay {

    enum Elapsed: Equatable {
        case minutes(Int)
        case hours(Int, minutes: Int)
        case clock(Date)
    }

    static func visible(_ state: MotionState?, at instant: Date) -> MotionState? {
        guard let state, !state.isExpired(at: instant) else { return nil }
        return state
    }

    static func elapsed(mode: MotionMode, since start: Date, now: Date) -> Elapsed {
        let minutes = max(1, Int(now.timeIntervalSince(start) / 60))
        guard minutes >= 60 else { return .minutes(minutes) }
        guard mode != .stationary else { return .clock(start) }
        return .hours(minutes / 60, minutes: minutes % 60)
    }

    /// L'heure de début, au format de la langue du lecteur et dans son fuseau ; le jour (cette semaine) ou la date
    /// (au-delà) quand ce n'est pas aujourd'hui — la règle de `PhoneReachabilityWording.sinceTime` (« en appel »),
    /// reprise ici hors de l'acteur principal : `MotionLiveState` filtre depuis n'importe quel fil.
    static func clock(_ instant: Date, now: Date, locale: Locale, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = locale
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.calendar = calendar
        formatter.timeZone = timeZone
        formatter.setLocalizedDateFormatFromTemplate(template(for: instant, now: now, calendar: calendar))
        return formatter.string(from: instant)
    }

    private static func template(for instant: Date, now: Date, calendar: Calendar) -> String {
        if calendar.isDate(instant, inSameDayAs: now) { return "jm" }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: instant), to: calendar.startOfDay(for: now)).day ?? 0
        return (0..<7).contains(days) ? "EEEEjm" : "dMMMjm"
    }
}
