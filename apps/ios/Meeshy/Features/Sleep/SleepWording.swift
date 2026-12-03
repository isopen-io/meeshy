import Foundation
import MeeshySDK

/// Les mots du sommeil déduit (#18740) : l'annonce de la SyncPill, l'état durable (en-tête, fiche, profil), l'accord
/// global, la correction à la main et le partage par personne. Une seule source pour les langues de l'app — le
/// catalogue. Tournures NON genrées : « réveil à 7 h 05 », jamais « réveillée ».
enum SleepWording {

    /// L'annonce de la SyncPill : « Awa : réveil à 7 h 05 ». Sans nom connu, la phrase parle d'« un proche ».
    static func pillLabel(name: String?, wokeAt instant: Date, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        let clock = SleepDisplay.clock(instant, locale: locale, timeZone: timeZone)
        guard let name else {
            return String(format: String(localized: "sleep.pill.wokeSomeone",
                                         defaultValue: "Un proche : réveil à %@", bundle: .main), clock)
        }
        return String(format: String(localized: "sleep.pill.woke", defaultValue: "%1$@ : réveil à %2$@", bundle: .main),
                      name, clock)
    }

    /// L'état durable : « Dort depuis 23 h 40 », « Réveillé·e depuis 7 h 05 ».
    static func headline(_ state: SleepState, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        let clock = SleepDisplay.clock(state.since, locale: locale, timeZone: timeZone)
        switch state.state {
        case .asleep:
            return String(format: String(localized: "sleep.state.asleepSince", defaultValue: "Dort depuis %@", bundle: .main), clock)
        case .awake:
            return String(format: String(localized: "sleep.state.awakeSince", defaultValue: "Réveillé·e depuis %@", bundle: .main), clock)
        }
    }

    static func iconName(for state: SleepStateValue) -> String {
        state == .asleep ? "moon.zzz.fill" : "sun.horizon.fill"
    }

    static let settingsIconName = "moon.zzz.fill"
    static let wokeIconName = "sun.horizon.fill"

    // MARK: - L'accord global

    static var sectionTitle: String {
        String(localized: "sleep.settings.section", defaultValue: "Sommeil", bundle: .main)
    }
    static var globalTitle: String {
        String(localized: "sleep.settings.global", defaultValue: "Partager mon sommeil", bundle: .main)
    }
    static var consentWhat: String {
        String(localized: "sleep.settings.what",
               defaultValue: "Ce qui est partagé : si tu dors ou si tu es réveillé·e, et depuis quand, déduit de la charge de ton téléphone la nuit.",
               bundle: .main)
    }
    static var consentWho: String {
        String(localized: "sleep.settings.who",
               defaultValue: "À qui : seulement les Proches et les Sangs à qui tu l'ouvres, un par un, depuis leur fiche.",
               bundle: .main)
    }
    static var consentWithdraw: String {
        String(localized: "sleep.settings.withdraw",
               defaultValue: "Pour le retirer : coupe cet interrupteur, le retrait est immédiat pour tout le monde.",
               bundle: .main)
    }
    static var consentMinor: String {
        String(localized: "sleep.settings.minor",
               defaultValue: "Le partage du sommeil est réservé aux 15 ans et plus.", bundle: .main)
    }
    static var consentStale: String {
        String(localized: "sleep.settings.stale",
               defaultValue: "Le texte a changé : relis-le avant d'accepter.", bundle: .main)
    }
    static var consentRequired: String {
        String(localized: "sleep.settings.consentRequired",
               defaultValue: "Active d'abord « Partager mon sommeil ».", bundle: .main)
    }

    // MARK: - La correction à la main

    static var manualTitle: String {
        String(localized: "sleep.manual.title", defaultValue: "Corriger maintenant", bundle: .main)
    }
    static var manualAsleep: String {
        String(localized: "sleep.manual.asleep", defaultValue: "Je dors", bundle: .main)
    }
    static var manualAwake: String {
        String(localized: "sleep.manual.awake", defaultValue: "Je suis réveillé·e", bundle: .main)
    }
    static func manualLabel(_ state: SleepStateValue) -> String {
        state == .asleep ? manualAsleep : manualAwake
    }
    static var sendFailed: String {
        String(localized: "sleep.manual.sendFailed", defaultValue: "Non envoyé, réessaie", bundle: .main)
    }

    // MARK: - Le partage par personne

    static var shareTitle: String {
        String(localized: "sleep.share.person", defaultValue: "Partager mon sommeil", bundle: .main)
    }
    static var shareFootnote: String {
        String(localized: "sleep.share.footnote", defaultValue: "Si tu dors ou si tu es réveillé·e, et depuis quand", bundle: .main)
    }
    static var shareNeedsConsent: String {
        String(localized: "sleep.share.needsConsent",
               defaultValue: "Active d'abord « Partager mon sommeil » dans Moi.", bundle: .main)
    }
    static var saveFailed: String {
        String(localized: "sleep.settings.saveFailed", defaultValue: "Réglage non enregistré, réessaie", bundle: .main)
    }
}

/// Ce qui se montre du sommeil d'une personne — une règle pure : rien sans état, rien passé `expiresAt`, sinon l'état
/// et son heure de début au format court de la langue du lecteur.
nonisolated enum SleepDisplay {

    static func visible(_ state: SleepState?, at instant: Date) -> SleepState? {
        guard let state, !state.isExpired(at: instant) else { return nil }
        return state
    }

    /// L'heure à la minute, au format court de la langue du lecteur, dans son fuseau.
    static func clock(_ instant: Date, locale: Locale, timeZone: TimeZone) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        style.timeZone = timeZone
        style.locale = locale
        return instant.formatted(style)
    }
}
