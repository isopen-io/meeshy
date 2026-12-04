import Foundation
import MeeshySDK

/// Les mots de « Dispo pour un appel » (#18743) : le statut d'un Ami (en-tête, fiche, profil), l'annonce de la SyncPill,
/// le geste dans Moi et la rangée par personne. Une seule source pour les langues de l'app — le catalogue. Formulations
/// non genrées ; l'heure se lit au format et dans le fuseau du LECTEUR.
enum CallAvailabilityWording {

    static let iconName = "phone.badge.checkmark"

    // MARK: - Le lecteur

    /// « Dispo pour un appel jusqu'à 18:30 » — le statut d'un Ami.
    static func readerLine(until: Date, now: Date, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        String(format: String(localized: "callAvailability.reader.until", defaultValue: "Dispo pour un appel jusqu'à %@", bundle: .main),
               locale: locale, endText(until, locale: locale, timeZone: timeZone))
    }

    /// L'annonce éphémère de la SyncPill. Sans nom connu, la phrase ne nomme personne.
    static func pillLabel(name: String?) -> String {
        guard let name, !name.isEmpty else {
            return String(localized: "callAvailability.pill.someone", defaultValue: "Quelqu'un est dispo pour un appel", bundle: .main)
        }
        return String(format: String(localized: "callAvailability.pill.available", defaultValue: "%@ est dispo pour un appel", bundle: .main), name)
    }

    /// Ce que l'écran verrouillé montre quand les aperçus sont masqués.
    static func hiddenPreviewPlaceholder(bundle: Bundle) -> String {
        String(localized: "callAvailability.notification.hiddenPreview", defaultValue: "Dispo pour un appel", bundle: bundle)
    }

    // MARK: - Moi

    static var sectionTitle: String {
        String(localized: "callAvailability.settings.section", defaultValue: "Dispo pour un appel", bundle: .main)
    }
    static var explanation: String {
        String(localized: "callAvailability.settings.explanation",
               defaultValue: "Tes Amis le voient, chacun peut être exclu depuis sa fiche. Ça s'éteint tout seul.", bundle: .main)
    }
    static var hour: String {
        String(localized: "callAvailability.choice.hour", defaultValue: "1 heure", bundle: .main)
    }
    static var evening: String {
        String(localized: "callAvailability.choice.evening", defaultValue: "Ce soir", bundle: .main)
    }
    static var hourHint: String {
        String(localized: "callAvailability.choice.hourHint", defaultValue: "Tes Amis voient que tu es dispo pendant une heure.", bundle: .main)
    }
    static var eveningHint: String {
        String(localized: "callAvailability.choice.eveningHint", defaultValue: "Tes Amis voient que tu es dispo jusqu'à minuit.", bundle: .main)
    }
    static var end: String {
        String(localized: "callAvailability.end", defaultValue: "Plus dispo", bundle: .main)
    }
    static var endHint: String {
        String(localized: "callAvailability.endHint", defaultValue: "Retire le statut chez tes Amis.", bundle: .main)
    }

    /// « Dispo jusqu'à 18:30 » — mon propre statut, jamais rangé comme celui d'un autre.
    static func ownLine(until: Date, now: Date, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        String(format: String(localized: "callAvailability.own.until", defaultValue: "Dispo jusqu'à %@", bundle: .main),
               locale: locale, endText(until, locale: locale, timeZone: timeZone))
    }

    static var setFailed: String {
        String(localized: "callAvailability.setFailed", defaultValue: "Ton statut n'est pas parti. Réessaie.", bundle: .main)
    }
    static var endFailed: String {
        String(localized: "callAvailability.endFailed", defaultValue: "« Plus dispo » n'est pas parti. Réessaie.", bundle: .main)
    }
    static var saveFailed: String {
        String(localized: "callAvailability.saveFailed", defaultValue: "Réglage non enregistré, réessaie", bundle: .main)
    }

    // MARK: - Par personne

    static var shareTitle: String {
        String(localized: "callAvailability.share.person", defaultValue: "Lui montrer quand je suis dispo pour un appel", bundle: .main)
    }
    static var shareFootnote: String {
        String(localized: "callAvailability.share.footnote", defaultValue: "Quand tu te mets dispo depuis Moi", bundle: .main)
    }

    private static func endText(_ until: Date, locale: Locale, timeZone: TimeZone) -> String {
        guard CallAvailabilityDisplay.endsAtMidnight(until, timeZone: timeZone) else {
            return CallAvailabilityDisplay.clock(until, locale: locale, timeZone: timeZone)
        }
        return String(localized: "callAvailability.midnight", defaultValue: "minuit", bundle: .main)
    }
}

/// Ce qui se montre de « Dispo pour un appel », en fonctions pures : rien sans statut ni passé `until`, l'heure de fin au
/// format du lecteur, et la fenêtre provisoire qu'une pose montre avant son accusé (la règle de
/// `callAvailabilityEndsAt` : une heure, ou minuit local sans dépasser 12 h).
nonisolated enum CallAvailabilityDisplay {

    static func visible(_ state: CallAvailabilityState?, at instant: Date) -> CallAvailabilityState? {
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

    /// La fin tombe-t-elle à minuit pile chez le lecteur ? Alors on dit « minuit », pas « 00:00 ».
    static func endsAtMidnight(_ instant: Date, timeZone: TimeZone) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar.startOfDay(for: instant) == instant
    }

    /// La fenêtre montrée dès le toucher, remplacée par celle de l'accusé.
    static func provisionalWindow(_ duration: CallAvailabilityDuration, now: Date, timeZone: TimeZone) -> CallAvailabilityWindow {
        switch duration {
        case .hour:
            return CallAvailabilityWindow(since: now, until: now.addingTimeInterval(CallAvailabilityContract.hour))
        case .evening:
            return CallAvailabilityWindow(since: now, until: min(nextMidnight(after: now, timeZone: timeZone), now.addingTimeInterval(CallAvailabilityContract.eveningMax)))
        }
    }

    /// « Ce soir » n'est proposé que s'il finit vraiment à minuit local (miroir de `callAvailabilityEveningOffered`,
    /// #21597) : la nuit et le matin, il finirait avant et son libellé mentirait.
    static func offersEvening(now: Date, timeZone: TimeZone) -> Bool {
        nextMidnight(after: now, timeZone: timeZone).timeIntervalSince(now) <= CallAvailabilityContract.eveningMax
    }

    private static func nextMidnight(after now: Date, timeZone: TimeZone) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now)) ?? now
    }
}
