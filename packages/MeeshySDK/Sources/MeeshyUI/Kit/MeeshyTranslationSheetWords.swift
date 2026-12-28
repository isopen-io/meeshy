import Foundation
import MeeshySDK

/// Les phrases de la feuille de traduction (K58), dans la langue de l'interface. Les noms de
/// langues viennent du système, jamais d'ici.
public nonisolated struct MeeshyTranslationSheetWords: Sendable {
    private let bundle: Bundle
    private let locale: Locale

    /// `@MainActor` malgré le type `nonisolated` : `Bundle.module` est isolé par l'isolation par
    /// défaut de MeeshyUI. Il se lit ici, une fois ; les phrases, elles, se lisent de partout.
    @MainActor
    public init(locale: Locale = .current) {
        self.init(locale: locale, bundle: .module)
    }

    public init(locale: Locale, bundle: Bundle) {
        self.locale = locale
        self.bundle = bundle
    }

    /// « Français » : le nom système, une capitale en tête de rangée.
    public func languageName(_ code: String) -> String {
        guard !code.isEmpty else { return original }
        let name = locale.localizedString(forLanguageCode: code) ?? code
        return name.prefix(1).uppercased(with: locale) + name.dropFirst()
    }

    public func percent(_ progress: Double) -> String {
        progress.formatted(.percent.precision(.fractionLength(0)).locale(locale))
    }

    public var title: String {
        String(localized: "kit.translation_sheet.title", defaultValue: "Traduire", bundle: bundle, locale: locale)
    }

    public var original: String {
        String(localized: "kit.translation_sheet.original", defaultValue: "Original", bundle: bundle, locale: locale)
    }

    public var available: String {
        String(localized: "kit.translation_sheet.available", defaultValue: "Disponibles", bundle: bundle, locale: locale)
    }

    public var running: String {
        String(localized: "kit.translation_sheet.running", defaultValue: "En cours", bundle: bundle, locale: locale)
    }

    public var others: String {
        String(localized: "kit.translation_sheet.others", defaultValue: "Traduire en", bundle: bundle, locale: locale)
    }

    public var allLanguages: String {
        String(localized: "kit.translation_sheet.all_languages", defaultValue: "Toutes les langues", bundle: bundle, locale: locale)
    }

    public var search: String {
        String(localized: "kit.translation_sheet.search", defaultValue: "Rechercher une langue", bundle: bundle, locale: locale)
    }

    public var noResult: String {
        String(localized: "kit.translation_sheet.no_result", defaultValue: "Aucune langue ne correspond.", bundle: bundle, locale: locale)
    }

    public var retry: String {
        String(localized: "kit.translation_sheet.retry", defaultValue: "Réessayer", bundle: bundle, locale: locale)
    }

    public var partial: String {
        String(localized: "kit.translation_sheet.partial", defaultValue: "Traduit en partie", bundle: bundle, locale: locale)
    }

    public var loading: String {
        String(localized: "kit.translation_sheet.loading", defaultValue: "Chargement des langues", bundle: bundle, locale: locale)
    }

    public var transcribe: String {
        String(localized: "kit.translation_sheet.transcribe", defaultValue: "Transcrire", bundle: bundle, locale: locale)
    }

    public var spokenLanguage: String {
        String(localized: "kit.translation_sheet.spoken_language", defaultValue: "Corriger la langue parlée", bundle: bundle, locale: locale)
    }

    public var report: String {
        String(localized: "kit.translation_sheet.report", defaultValue: "Traduction incorrecte", bundle: bundle, locale: locale)
    }

    /// Le seul remède à un refus de consentement vocal.
    public var configureVoice: String {
        String(localized: "kit.translation_sheet.configure_voice", defaultValue: "Configurer ma voix", bundle: bundle, locale: locale)
    }

    /// Ce que règle l'interrupteur en tête de la feuille : la conversation, ou le compte et sa langue.
    public func setting(_ setting: TranslationSheetLaw.Setting) -> String {
        switch setting {
        case .conversation:
            return String(localized: "kit.translation_sheet.setting_conversation", defaultValue: "Toujours traduire cette conversation", bundle: bundle, locale: locale)
        case .account(_, let language, _):
            let name = locale.localizedString(forLanguageCode: language) ?? language
            return String(format: String(localized: "kit.translation_sheet.setting_account", defaultValue: "Traduire automatiquement en %@", bundle: bundle, locale: locale), name)
        }
    }

    public func retry(in language: String) -> String {
        String(format: String(localized: "kit.translation_sheet.retry_in", defaultValue: "Réessayer en %@", bundle: bundle, locale: locale), language)
    }

    public func translate(into language: String) -> String {
        String(format: String(localized: "kit.translation_sheet.translate_into", defaultValue: "Traduire en %@", bundle: bundle, locale: locale), language)
    }

    public func stage(_ stage: TranslationRequest.Stage.Kind?) -> String {
        switch stage {
        case .transcription: String(localized: "kit.translation_sheet.stage_transcription", defaultValue: "Transcription", bundle: bundle, locale: locale)
        case .voice: String(localized: "kit.translation_sheet.stage_voice", defaultValue: "Traduction de la voix", bundle: bundle, locale: locale)
        case .text, nil: String(localized: "kit.translation_sheet.stage_text", defaultValue: "Traduction du texte", bundle: bundle, locale: locale)
        }
    }

    public func failure(_ failure: TranslationRequest.Failure?) -> String {
        switch failure {
        case .unsupportedPair: String(localized: "kit.translation_sheet.failure_unsupported_pair", defaultValue: "Cette langue n’est pas prise en charge pour ce contenu.", bundle: bundle, locale: locale)
        case .timeout: String(localized: "kit.translation_sheet.failure_timeout", defaultValue: "La traduction a pris trop de temps.", bundle: bundle, locale: locale)
        case .offline: String(localized: "kit.translation_sheet.failure_offline", defaultValue: "Pas de connexion pendant la demande.", bundle: bundle, locale: locale)
        case .consentRequired: String(localized: "kit.translation_sheet.failure_consent_required", defaultValue: "Le traitement de la voix n’est pas activé sur ce compte.", bundle: bundle, locale: locale)
        case .notAllowed: String(localized: "kit.translation_sheet.failure_not_allowed", defaultValue: "Vous n’avez plus accès à ce contenu.", bundle: bundle, locale: locale)
        case .contentGone: String(localized: "kit.translation_sheet.failure_content_gone", defaultValue: "Ce contenu n’existe plus.", bundle: bundle, locale: locale)
        case .unavailable, .rejected, nil: String(localized: "kit.translation_sheet.failure_generic", defaultValue: "La traduction n’a pas abouti.", bundle: bundle, locale: locale)
        }
    }

    public func refusal(_ refusal: TranslationEngineDecision.Refusal) -> String {
        switch refusal {
        case .deleted: String(localized: "kit.translation_sheet.refusal_deleted", defaultValue: "Ce contenu n’existe plus.", bundle: bundle, locale: locale)
        case .protected: String(localized: "kit.translation_sheet.refusal_protected", defaultValue: "Ce contenu est protégé : il ne se traduit pas.", bundle: bundle, locale: locale)
        case .encrypted: String(localized: "kit.translation_sheet.refusal_encrypted", defaultValue: "Conversation chiffrée : cet appareil ne traduit pas dans d’autres langues.", bundle: bundle, locale: locale)
        case .offline: String(localized: "kit.translation_sheet.refusal_offline", defaultValue: "Vous êtes hors ligne. Les versions déjà prêtes restent disponibles.", bundle: bundle, locale: locale)
        }
    }

    public func privacy(_ note: TranslationPrivacyNote) -> String {
        switch note {
        case .onDevice: String(localized: "kit.translation_sheet.privacy_on_device", defaultValue: "Traduit sur cet appareil. Rien n’est envoyé.", bundle: bundle, locale: locale)
        case .meeshyServer: String(localized: "kit.translation_sheet.privacy_meeshy_server", defaultValue: "Traduit par Meeshy, sans service tiers. Le texte est traité sur nos serveurs.", bundle: bundle, locale: locale)
        }
    }

    // MARK: - La pilule

    /// Ce que dit la pilule d'UNE demande conclue : la langue, jamais le contenu.
    public func pill(_ tone: TranslationAnnouncement.Tone, language: String) -> String {
        let name = locale.localizedString(forLanguageCode: language) ?? language
        switch tone {
        case .success:
            return String(localized: "kit.translation_pill.ready", defaultValue: "Traduction en \(name) prête", bundle: bundle, locale: locale)
        case .warning:
            return String(localized: "kit.translation_pill.partial", defaultValue: "Traduction en \(name) prête en partie", bundle: bundle, locale: locale)
        case .error:
            return String(localized: "kit.translation_pill.failed", defaultValue: "La traduction en \(name) n’a pas abouti", bundle: bundle, locale: locale)
        }
    }

    public func manyReady(_ count: Int) -> String {
        String(localized: "kit.translation_pill.many_ready", defaultValue: "\(count) traductions sont prêtes", bundle: bundle, locale: locale)
    }

    public func manyFailed(_ count: Int) -> String {
        String(localized: "kit.translation_pill.many_failed", defaultValue: "\(count) traductions n’ont pas abouti", bundle: bundle, locale: locale)
    }

    /// Après « Traduction incorrecte ».
    public var reported: String {
        String(localized: "kit.translation_pill.reported", defaultValue: "Merci, c’est signalé. Votre texte n’est pas envoyé.", bundle: bundle, locale: locale)
    }

    public var see: String {
        String(localized: "kit.translation_pill.see", defaultValue: "Voir", bundle: bundle, locale: locale)
    }
}
