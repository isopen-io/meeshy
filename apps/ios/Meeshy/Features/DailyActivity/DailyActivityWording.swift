import Foundation
import MeeshySDK

/// Les mots de MES PAS DU JOUR (#18750) : la ligne d'un Sang (en-tête, fiche, profil), l'accord dans Moi et la rangée
/// par personne. Une seule source pour les langues de l'app — le catalogue. Formulations non genrées ; les nombres se
/// lisent au format de la locale du LECTEUR. Aucune notification : cette feature n'en a pas.
enum DailyActivityWording {

    static let iconName = "figure.walk"

    // MARK: - Le Sang qui lit

    /// « 6 400 pas · 4,2 km aujourd'hui », ou « 6 400 pas aujourd'hui » sans distance.
    static func headline(_ state: DailyActivityState, locale: Locale = .current) -> String {
        let steps = DailyActivityDisplay.steps(state.steps, locale: locale)
        guard let meters = state.distanceMeters else {
            return String(format: String(localized: "dailyActivity.headline.steps", defaultValue: "%@ pas aujourd'hui", bundle: .main),
                          locale: locale, steps)
        }
        return String(format: String(localized: "dailyActivity.headline.stepsAndDistance", defaultValue: "%1$@ pas · %2$@ aujourd'hui", bundle: .main),
                      locale: locale, steps, DailyActivityDisplay.distance(meters, locale: locale, spelledOut: false))
    }

    /// Ce que VoiceOver dit : « Awa a fait 6 400 pas aujourd'hui, 4,2 kilomètres » — sans nom connu, la ligne seule.
    static func accessibility(_ state: DailyActivityState, name: String?, locale: Locale = .current) -> String {
        let steps = DailyActivityDisplay.steps(state.steps, locale: locale)
        let distance = state.distanceMeters.map { DailyActivityDisplay.distance($0, locale: locale, spelledOut: true) }
        guard let name, !name.isEmpty else {
            guard let distance else { return headline(state, locale: locale) }
            return String(format: String(localized: "dailyActivity.a11y.unnamed", defaultValue: "%1$@ pas aujourd'hui, %2$@", bundle: .main),
                          locale: locale, steps, distance)
        }
        guard let distance else {
            return String(format: String(localized: "dailyActivity.a11y.named.steps", defaultValue: "%1$@ a fait %2$@ pas aujourd'hui", bundle: .main),
                          locale: locale, name, steps)
        }
        return String(format: String(localized: "dailyActivity.a11y.named.stepsAndDistance", defaultValue: "%1$@ a fait %2$@ pas aujourd'hui, %3$@", bundle: .main),
                      locale: locale, name, steps, distance)
    }

    // MARK: - L'accord, dans Moi

    static var sectionTitle: String {
        String(localized: "dailyActivity.settings.section", defaultValue: "Partager mes pas du jour", bundle: .main)
    }
    static var globalTitle: String {
        String(localized: "dailyActivity.settings.global", defaultValue: "Partager mes pas du jour avec mes Sangs", bundle: .main)
    }
    static var globalSubtitle: String {
        String(localized: "dailyActivity.settings.globalSubtitle", defaultValue: "Désactivé tant que tu ne l'as pas accepté.", bundle: .main)
    }
    static var consentTitle: String {
        String(localized: "dailyActivity.consent.title", defaultValue: "Partager tes pas du jour avec tes Sangs", bundle: .main)
    }
    static var consentWhat: String {
        String(localized: "dailyActivity.consent.what", defaultValue: "Ce qui part : le nombre de pas et la distance du jour comptés par ton téléphone, arrondis à la centaine de pas et à 100 m. Ni trajet, ni heure par heure, et ce n'est pas une mesure médicale.", bundle: .main)
    }
    static var consentWho: String {
        String(localized: "dailyActivity.consent.who", defaultValue: "À qui : à tous tes Sangs, présents et à venir. Tu peux exclure chacun depuis sa fiche.", bundle: .main)
    }
    static var consentHowLong: String {
        String(localized: "dailyActivity.consent.howLong", defaultValue: "Combien de temps : la journée seulement. Rien n'est gardé au-delà de minuit, aucun historique.", bundle: .main)
    }
    static var consentServer: String {
        String(localized: "dailyActivity.consent.server", defaultValue: "Le serveur de Meeshy voit ces valeurs pour les remettre à tes Sangs : elles ne sont pas chiffrées de bout en bout.", bundle: .main)
    }
    static var consentWithdraw: String {
        String(localized: "dailyActivity.consent.withdraw", defaultValue: "Pour l'arrêter : coupe ce réglage. Rien ne part plus, et tes pas s'effacent chez tes Sangs.", bundle: .main)
    }
    static var consentAccept: String {
        String(localized: "dailyActivity.consent.accept", defaultValue: "J'accepte", bundle: .main)
    }
    static var consentCancel: String {
        String(localized: "dailyActivity.consent.cancel", defaultValue: "Pas maintenant", bundle: .main)
    }
    static var consentMinor: String {
        String(localized: "dailyActivity.consent.minor", defaultValue: "Ce réglage est réservé aux personnes de 15 ans et plus.", bundle: .main)
    }
    static var consentStale: String {
        String(localized: "dailyActivity.consent.stale", defaultValue: "Le texte de l'accord a changé : relis-le pour continuer à partager tes pas du jour.", bundle: .main)
    }
    static var saveFailed: String {
        String(localized: "dailyActivity.settings.saveFailed", defaultValue: "Réglage non enregistré, réessaie", bundle: .main)
    }

    // MARK: - Par personne

    /// « Partager mes pas du jour avec Awa » — sans nom connu, la formule sans nom.
    static func shareTitle(name: String?) -> String {
        guard let name, !name.isEmpty else {
            return String(localized: "dailyActivity.share.person", defaultValue: "Partager mes pas du jour", bundle: .main)
        }
        return String(format: String(localized: "dailyActivity.share.personNamed", defaultValue: "Partager mes pas du jour avec %@", bundle: .main), name)
    }
    static var shareFootnote: String {
        String(localized: "dailyActivity.share.footnote", defaultValue: "Le nombre de pas et la distance du jour, arrondis", bundle: .main)
    }
    static var shareNeedsConsent: String {
        String(localized: "dailyActivity.share.needsConsent", defaultValue: "Active d'abord « Partager mes pas du jour » dans Moi", bundle: .main)
    }
}

/// Ce qui se montre des pas d'une personne, en fonctions pures : rien sans état, passé `expiresAt`, ni quand son jour
/// n'est plus « aujourd'hui » chez elle ; les nombres au format de la locale du lecteur.
nonisolated enum DailyActivityDisplay {

    static func visible(_ state: DailyActivityState?, at instant: Date) -> DailyActivityState? {
        guard let state, !state.isExpired(at: instant), state.isToday(at: instant) else { return nil }
        return state
    }

    /// « 6 400 » — le séparateur de milliers de la locale.
    static func steps(_ steps: Int, locale: Locale) -> String {
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 0
        return formatter.string(from: NSNumber(value: steps)) ?? String(steps)
    }

    /// « 4,2 km », ou « 4,2 kilomètres » pour la voix — toujours en kilomètres, une décimale.
    static func distance(_ meters: Int, locale: Locale, spelledOut: Bool) -> String {
        let formatter = MeasurementFormatter()
        formatter.locale = locale
        formatter.unitOptions = .providedUnit
        formatter.unitStyle = spelledOut ? .long : .medium
        formatter.numberFormatter.locale = locale
        formatter.numberFormatter.minimumFractionDigits = 1
        formatter.numberFormatter.maximumFractionDigits = 1
        return formatter.string(from: Measurement(value: Double(meters) / 1_000, unit: UnitLength.kilometers))
    }
}
