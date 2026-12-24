import Foundation
import MeeshySDK

/// Les phrases de la feuille de traduction (K58), dans la langue de l'interface. Les noms de
/// langues viennent du système, jamais d'ici.
public nonisolated struct MeeshyTranslationSheetWords: Sendable {
    private let bundle: Bundle?
    private let locale: Locale

    public init(locale: Locale = .current, bundle: Bundle? = nil) {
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
        String(localized: "kit.translation_sheet.title", defaultValue: "Traduire", bundle: bundle ?? .module, locale: locale)
    }

    public var original: String {
        String(localized: "kit.translation_sheet.original", defaultValue: "Original", bundle: bundle ?? .module, locale: locale)
    }

    public var available: String {
        String(localized: "kit.translation_sheet.available", defaultValue: "Disponibles", bundle: bundle ?? .module, locale: locale)
    }

    public var running: String {
        String(localized: "kit.translation_sheet.running", defaultValue: "En cours", bundle: bundle ?? .module, locale: locale)
    }

    public var others: String {
        String(localized: "kit.translation_sheet.others", defaultValue: "Traduire en", bundle: bundle ?? .module, locale: locale)
    }

    public var allLanguages: String {
        String(localized: "kit.translation_sheet.all_languages", defaultValue: "Toutes les langues", bundle: bundle ?? .module, locale: locale)
    }

    public var search: String {
        String(localized: "kit.translation_sheet.search", defaultValue: "Rechercher une langue", bundle: bundle ?? .module, locale: locale)
    }

    public var noResult: String {
        String(localized: "kit.translation_sheet.no_result", defaultValue: "Aucune langue ne correspond.", bundle: bundle ?? .module, locale: locale)
    }

    public var retry: String {
        String(localized: "kit.translation_sheet.retry", defaultValue: "Réessayer", bundle: bundle ?? .module, locale: locale)
    }

    public var partial: String {
        String(localized: "kit.translation_sheet.partial", defaultValue: "Traduit en partie", bundle: bundle ?? .module, locale: locale)
    }

    public var loading: String {
        String(localized: "kit.translation_sheet.loading", defaultValue: "Chargement des langues", bundle: bundle ?? .module, locale: locale)
    }

    public var transcribe: String {
        String(localized: "kit.translation_sheet.transcribe", defaultValue: "Transcrire", bundle: bundle ?? .module, locale: locale)
    }

    public var spokenLanguage: String {
        String(localized: "kit.translation_sheet.spoken_language", defaultValue: "Corriger la langue parlée", bundle: bundle ?? .module, locale: locale)
    }

    public var report: String {
        String(localized: "kit.translation_sheet.report", defaultValue: "Traduction incorrecte", bundle: bundle ?? .module, locale: locale)
    }

    public func retry(in language: String) -> String {
        String(format: String(localized: "kit.translation_sheet.retry_in", defaultValue: "Réessayer en %@", bundle: bundle ?? .module, locale: locale), language)
    }

    public func translate(into language: String) -> String {
        String(format: String(localized: "kit.translation_sheet.translate_into", defaultValue: "Traduire en %@", bundle: bundle ?? .module, locale: locale), language)
    }

    public func stage(_ stage: TranslationRequest.Stage.Kind?) -> String {
        switch stage {
        case .transcription: String(localized: "kit.translation_sheet.stage_transcription", defaultValue: "Transcription", bundle: bundle ?? .module, locale: locale)
        case .voice: String(localized: "kit.translation_sheet.stage_voice", defaultValue: "Traduction de la voix", bundle: bundle ?? .module, locale: locale)
        case .text, nil: String(localized: "kit.translation_sheet.stage_text", defaultValue: "Traduction du texte", bundle: bundle ?? .module, locale: locale)
        }
    }

    public func failure(_ failure: TranslationRequest.Failure?) -> String {
        switch failure {
        case .unsupportedPair: String(localized: "kit.translation_sheet.failure_unsupported_pair", defaultValue: "Cette langue n’est pas prise en charge pour ce contenu.", bundle: bundle ?? .module, locale: locale)
        case .timeout: String(localized: "kit.translation_sheet.failure_timeout", defaultValue: "La traduction a pris trop de temps.", bundle: bundle ?? .module, locale: locale)
        case .offline: String(localized: "kit.translation_sheet.failure_offline", defaultValue: "Pas de connexion pendant la demande.", bundle: bundle ?? .module, locale: locale)
        case .consentRequired: String(localized: "kit.translation_sheet.failure_consent_required", defaultValue: "L’auteur n’a pas autorisé le traitement de sa voix.", bundle: bundle ?? .module, locale: locale)
        case .notAllowed: String(localized: "kit.translation_sheet.failure_not_allowed", defaultValue: "Vous n’avez plus accès à ce contenu.", bundle: bundle ?? .module, locale: locale)
        case .contentGone: String(localized: "kit.translation_sheet.failure_content_gone", defaultValue: "Ce contenu n’existe plus.", bundle: bundle ?? .module, locale: locale)
        case .unavailable, .rejected, nil: String(localized: "kit.translation_sheet.failure_generic", defaultValue: "La traduction n’a pas abouti.", bundle: bundle ?? .module, locale: locale)
        }
    }

    public func refusal(_ refusal: TranslationEngineDecision.Refusal) -> String {
        switch refusal {
        case .deleted: String(localized: "kit.translation_sheet.refusal_deleted", defaultValue: "Ce contenu n’existe plus.", bundle: bundle ?? .module, locale: locale)
        case .protected: String(localized: "kit.translation_sheet.refusal_protected", defaultValue: "Ce contenu est protégé : il ne se traduit pas.", bundle: bundle ?? .module, locale: locale)
        case .encrypted: String(localized: "kit.translation_sheet.refusal_encrypted", defaultValue: "Cette conversation est chiffrée de bout en bout et cet appareil ne sait pas traduire dans d’autres langues.", bundle: bundle ?? .module, locale: locale)
        case .offline: String(localized: "kit.translation_sheet.refusal_offline", defaultValue: "Vous êtes hors ligne. Les versions déjà prêtes restent disponibles.", bundle: bundle ?? .module, locale: locale)
        }
    }

    public func privacy(_ note: TranslationPrivacyNote) -> String {
        switch note {
        case .onDevice: String(localized: "kit.translation_sheet.privacy_on_device", defaultValue: "Traduit sur cet appareil. Rien n’est envoyé.", bundle: bundle ?? .module, locale: locale)
        case .meeshyServer: String(localized: "kit.translation_sheet.privacy_meeshy_server", defaultValue: "Traduit par Meeshy, sans service tiers. Le texte est traité sur nos serveurs.", bundle: bundle ?? .module, locale: locale)
        }
    }
}
