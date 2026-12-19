import Foundation
import MeeshySDK

/// Les mots de « Je ne me sens pas bien » (#18749) : l'état servi d'un Sang (en-tête, fiche, profil), l'annonce de la
/// SyncPill, le geste et l'accord dans Moi, et la rangée par personne. Une seule source pour les langues de l'app — le
/// catalogue. Formulations non genrées ; l'heure se lit au format et dans le fuseau du LECTEUR. Aucune notification ne
/// dit « ne se sent pas bien » : le seul mot que l'écran verrouillé porte est le placeholder neutre.
enum UnwellWording {

    static let iconName = "heart.circle"
    static let gestureIconName = "hand.raised"

    // MARK: - Le Sang qui lit

    /// « Ne se sent pas bien depuis 14:10 » — l'état servi, à l'heure locale du lecteur.
    static func headline(_ state: UnwellState, now: Date, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        String(format: String(localized: "unwell.state.since", defaultValue: "Ne se sent pas bien depuis %@", bundle: .main),
               locale: locale, UnwellDisplay.clock(state.since, now: now, locale: locale, timeZone: timeZone))
    }

    /// L'annonce éphémère de la SyncPill. Sans nom connu, la phrase parle d'« un proche ».
    static func pillLabel(name: String?) -> String {
        guard let name, !name.isEmpty else {
            return String(localized: "unwell.pill.someone", defaultValue: "Un proche ne se sent pas bien", bundle: .main)
        }
        return String(format: String(localized: "unwell.pill.declared", defaultValue: "%@ ne se sent pas bien", bundle: .main), name)
    }

    // MARK: - La notification

    /// Ce que l'écran verrouillé montre quand les aperçus sont masqués : rien de santé.
    static func hiddenPreviewPlaceholder(bundle: Bundle) -> String {
        String(localized: "unwell.notification.hiddenPreview", defaultValue: "Un proche a besoin de toi", bundle: bundle)
    }

    // MARK: - Le geste, dans Moi

    static var sectionTitle: String {
        String(localized: "unwell.settings.section", defaultValue: "Prévenir mes Sangs si je ne me sens pas bien", bundle: .main)
    }
    static var globalTitle: String {
        String(localized: "unwell.settings.global", defaultValue: "Prévenir mes Sangs", bundle: .main)
    }
    static var globalSubtitle: String {
        String(localized: "unwell.settings.globalSubtitle", defaultValue: "Désactivé tant que tu ne l'as pas accepté.", bundle: .main)
    }
    static var declare: String {
        String(localized: "unwell.gesture.declare", defaultValue: "Je ne me sens pas bien", bundle: .main)
    }
    static var declareHint: String {
        String(localized: "unwell.gesture.declareHint", defaultValue: "Prévient tes Sangs d'un seul geste, sans message.", bundle: .main)
    }
    static var feelBetter: String {
        String(localized: "unwell.gesture.better", defaultValue: "Ça va mieux", bundle: .main)
    }
    static var feelBetterHint: String {
        String(localized: "unwell.gesture.betterHint", defaultValue: "Retire le signal chez tes Sangs.", bundle: .main)
    }

    /// « Tes Sangs sont prévenus depuis 14:10 » — mon propre état, jamais rangé comme celui d'un autre.
    static func ownSince(_ since: Date, now: Date, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        String(format: String(localized: "unwell.own.since", defaultValue: "Tes Sangs sont prévenus depuis %@", bundle: .main),
               locale: locale, UnwellDisplay.clock(since, now: now, locale: locale, timeZone: timeZone))
    }

    static var declareFailed: String {
        String(localized: "unwell.gesture.declareFailed", defaultValue: "Tes Sangs n'ont pas été prévenus. Réessaie.", bundle: .main)
    }
    static var clearFailed: String {
        String(localized: "unwell.gesture.clearFailed", defaultValue: "« Ça va mieux » n'est pas parti. Réessaie.", bundle: .main)
    }

    // MARK: - L'accord

    static var consentTitle: String {
        String(localized: "unwell.consent.title", defaultValue: "Prévenir tes Sangs quand tu ne te sens pas bien", bundle: .main)
    }
    static var consentWhat: String {
        String(localized: "unwell.consent.what", defaultValue: "Ce qui part : un signal « a besoin de toi » et l'état « ne se sent pas bien depuis 14:10 ». Jamais un texte libre, jamais une mesure de santé.", bundle: .main)
    }
    static var consentWho: String {
        String(localized: "unwell.consent.who", defaultValue: "À qui : à tous tes Sangs, présents et à venir. Tu peux exclure chacun depuis sa fiche.", bundle: .main)
    }
    static var consentHowLong: String {
        String(localized: "unwell.consent.howLong", defaultValue: "Combien de temps : 12 heures au plus. « Ça va mieux » l'efface tout de suite.", bundle: .main)
    }
    static var consentNotEmergency: String {
        String(localized: "unwell.consent.notEmergency", defaultValue: "Ce n'est pas un service d'urgence : en cas de danger, appelle les secours.", bundle: .main)
    }
    static var consentWithdraw: String {
        String(localized: "unwell.consent.withdraw", defaultValue: "Pour l'arrêter : coupe ce réglage. Rien ne part plus, et un signal en cours s'efface chez tes Sangs.", bundle: .main)
    }
    static var consentAccept: String {
        String(localized: "unwell.consent.accept", defaultValue: "J'accepte", bundle: .main)
    }
    static var consentCancel: String {
        String(localized: "unwell.consent.cancel", defaultValue: "Pas maintenant", bundle: .main)
    }
    static var consentMinor: String {
        String(localized: "unwell.consent.minor", defaultValue: "Ce réglage est réservé aux personnes de 15 ans et plus.", bundle: .main)
    }
    static var consentStale: String {
        String(localized: "unwell.consent.stale", defaultValue: "Le texte de l'accord a changé : relis-le pour continuer à prévenir tes Sangs.", bundle: .main)
    }
    static var saveFailed: String {
        String(localized: "unwell.settings.saveFailed", defaultValue: "Réglage non enregistré, réessaie", bundle: .main)
    }

    // MARK: - Par personne

    static var shareTitle: String {
        String(localized: "unwell.share.person", defaultValue: "Prévenir si je ne me sens pas bien", bundle: .main)
    }
    static var shareFootnote: String {
        String(localized: "unwell.share.footnote", defaultValue: "Quand tu touches « Je ne me sens pas bien »", bundle: .main)
    }
    static var shareNeedsConsent: String {
        String(localized: "unwell.share.needsConsent", defaultValue: "Active d'abord « Prévenir mes Sangs » dans Moi", bundle: .main)
    }
}

/// Ce qui se montre de l'état d'une personne, en fonctions pures : rien sans état ni passé `expiresAt`, et l'heure de
/// début au format du lecteur — avec le jour ou la date quand ce n'est pas aujourd'hui, la règle de « en appel » et du
/// mode de déplacement (`MotionDisplay.clock`, une seule écriture de cette règle).
nonisolated enum UnwellDisplay {

    static func visible(_ state: UnwellState?, at instant: Date) -> UnwellState? {
        guard let state, !state.isExpired(at: instant) else { return nil }
        return state
    }

    static func clock(_ instant: Date, now: Date, locale: Locale, timeZone: TimeZone) -> String {
        MotionDisplay.clock(instant, now: now, locale: locale, timeZone: timeZone)
    }
}

/// MA déclaration, tenue EN MÉMOIRE seulement : un instant de malaise est une donnée de santé, il ne se range pas sur
/// le disque. Passé `expiresAt`, le geste redevient « Je ne me sens pas bien ».
nonisolated struct UnwellOwnDeclaration: Equatable, Sendable {
    let since: Date
    let expiresAt: Date

    func isOpen(at instant: Date) -> Bool {
        instant < expiresAt
    }
}
