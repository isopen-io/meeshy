import Foundation
import MeeshySDK
import MeeshyUI

/// Ce que le lecteur DÉRIVE du contenu d'une story pour la langue de celui qui
/// lit : quelles langues explorer, si le contenu est traduisible ou traduit, la
/// transcription à afficher. Fonctions pures de leurs entrées — le lecteur leur
/// remet la story, la chaîne du Prisme et l'état d'affichage qu'il tient.
enum StoryReaderContentRules {

    /// Sentinelle « Original » de la feuille des langues.
    ///
    /// Une story est multilingue par nature : ses overlays peuvent être écrits
    /// dans des langues différentes. Revenir à l'original ne peut donc PAS se
    /// faire en choisissant la langue d'origine de la story — un overlay rédigé
    /// en français dans une story marquée `en` possède une traduction `en`, qui
    /// serait servie à la place de son texte réel. Aligner tous les bouts sur
    /// une seule langue en efface.
    ///
    /// `StoryTextObject.resolvedText` rend le texte source dès que la chaîne
    /// préférée est vide. « Original » est donc une chaîne VIDE : chaque overlay
    /// retombe sur son propre texte, dans sa propre langue. La valeur choisie ne
    /// peut pas entrer en collision avec un code BCP-47.
    nonisolated static let originalLanguageOverride = "__meeshy.original__"

    /// Helper pur (testable) : prépend l'override langue à la chaine préférée, dédupliqué.
    /// `nil`/vide → chaine de base inchangée. Sinon l'override passe en tête et est retiré
    /// de sa position d'origine (jamais de doublon).
    ///
    /// La sentinelle « Original » VIDE la chaine — voir `originalLanguageOverride`.
    static func viewerLanguageChain(base: [String], override: String?) -> [String] {
        guard let override, !override.isEmpty else { return base }
        if override == originalLanguageOverride { return [] }
        return [override] + base.filter { $0 != override }
    }

    /// Les langues dans lesquelles la transcription se LIT — une transcription
    /// vide n'en ouvre aucune. Alimente le sous-menu « Transcription » du menu
    /// « … » (#12646).
    static func transcriptLanguages(effects: StoryEffects?) -> [TranslationLanguage] {
        let codes = (effects?.voiceTranscriptions ?? [])
            .filter { !$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .map(\.language)
        return languages(matching: codes)
    }

    /// Le sous-menu « Transcription » d'une story : ses langues, celle que la
    /// chaîne du lecteur sert, et le choix que le rail partage.
    static func transcriptMenu(of story: StoryItem?, chain: [String], select: @escaping (String?) -> Void) -> StoryTranscriptMenu {
        let effects = story?.storyEffects
        return StoryTranscriptMenu(
            languages: transcriptLanguages(effects: effects),
            servedLanguage: StoryAudioTranscript.resolve(effects: effects, preferredLanguages: chain)?.language,
            select: select
        )
    }

    /// Le catalogue, dans son ordre, restreint aux codes donnés — comparés sur
    /// leur langue de base (`fr-FR` sert `fr`).
    private static func languages(matching codes: [String]) -> [TranslationLanguage] {
        let bases = Set(codes.compactMap(baseLanguage))
        guard !bases.isEmpty else { return [] }
        return TranslationLanguage.all.filter { bases.contains($0.id.lowercased()) }
    }

    private static func baseLanguage(_ code: String) -> String? {
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let base = trimmed.split(whereSeparator: { $0 == "-" || $0 == "_" }).first else { return nil }
        return String(base)
    }

    // MARK: - Voice Caption

    /// - Parameter isRequested: la transcription ne s'affiche QUE sur demande, via le menu « … ».
    static func voiceTranscription(effects: StoryEffects?, isRequested: Bool, languageChain: [String]) -> StoryVoiceTranscription? {
        // La transcription ne s'affiche QUE sur demande, via le menu « … »
        // (item 7a).
        guard isRequested else { return nil }
        // Ne PAS gater sur `voiceAttachmentId` : ce champ n'est écrit par aucun
        // producteur — la voix vit
        // dans `audioPlayerObjects`. S'y adosser rendait la bascule inerte pour
        // TOUTES les stories. La seule condition qui vaille est l'existence
        // d'une transcription, ce que tranche le moteur SDK.
        guard let effects else { return nil }
        // Résolution déléguée au moteur du SDK : la chaîne complète des langues
        // préférées d'abord (systemLanguage > regionalLanguage >
        // customDestination > deviceLocale, override d'exploration en tête),
        // puis la langue PARLÉE d'origine. Jamais une traduction arbitraire.
        return StoryAudioTranscript.resolve(effects: effects,
                                            preferredLanguages: languageChain)
    }

    /// La story porte-t-elle une transcription qu'on puisse afficher ?
    /// Pilote l'entrée « Transcription » du menu « … ».
    static func hasAudioTranscript(effects: StoryEffects?) -> Bool {
        guard let effects else { return false }
        return StoryAudioTranscript.hasTranscript(effects: effects)
    }
}
