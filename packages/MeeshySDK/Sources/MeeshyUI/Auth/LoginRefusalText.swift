import Foundation
import MeeshySDK

/// Le texte d'un refus de connexion qui aide (#25978, #25979), tiré du
/// catalogue — jamais la phrase brute de la passerelle, qui n'existe qu'en
/// français.
///
/// Le verrou dit à partir de quand réessayer, au format de la langue de
/// l'interface : l'heure seule le jour même, la date et l'heure au-delà. Sans
/// date servie (passerelle antérieure), ou une date déjà passée, il garde le
/// texte d'aide « Contactez le support » — le même que le web (PR #25976).
public enum LoginRefusalText {

    public static func message(
        for refusal: LoginRefusal,
        now: Date = Date(),
        locale: Locale = interfaceLocale,
        timeZone: TimeZone = .current
    ) -> String {
        switch refusal {
        case .passwordNotSet:
            return String(
                localized: "auth.login.error.passwordNotSet",
                defaultValue: "Ce compte n’a pas encore de mot de passe. Saisissez votre e-mail pour recevoir un lien de connexion.",
                bundle: .module
            )
        case .locked(let until):
            guard let until, until > now else { return lockedWithoutDate }
            let template = String(
                localized: "auth.login.error.lockedUntil",
                defaultValue: "Ce compte est temporairement verrouillé. Réessayez à partir de %@.",
                bundle: .module
            )
            return String(format: template, locale: locale, retryInstant(until, now: now, locale: locale, timeZone: timeZone))
        }
    }

    /// L'instant de reprise : l'heure seule s'il tombe le jour même, la date
    /// abrégée et l'heure sinon.
    static func retryInstant(_ until: Date, now: Date, locale: Locale, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let sameDay = calendar.isDate(until, inSameDayAs: now)
        let style = Date.FormatStyle(
            date: sameDay ? .omitted : .abbreviated,
            time: .shortened,
            locale: locale,
            calendar: calendar,
            timeZone: timeZone
        )
        return until.formatted(style)
    }

    private static var lockedWithoutDate: String {
        String(
            localized: "auth.forgotPassword.error.locked",
            defaultValue: "Ce compte est temporairement verrouillé. Contactez le support.",
            bundle: .module
        )
    }

    /// La langue dans laquelle l'app parle : celle que le système a retenue
    /// parmi ses localisations.
    public static var interfaceLocale: Locale {
        Locale(identifier: Bundle.main.preferredLocalizations.first ?? "fr")
    }
}
