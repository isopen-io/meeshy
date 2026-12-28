import Foundation
import MeeshySDK
import MeeshyUI

/// Une traduction qu'une personne a sous les yeux. `contentId` reste sur l'appareil : le même contenu ne compte qu'une
/// fois. Un contenu chiffré de bout en bout ou protégé n'en forme jamais une.
struct TranslationReading: Equatable {
    let contentId: String
    let kind: TranslationDisplay.ContentKind
    let originalLanguage: String?
    let language: String
}

/// **Ce qu'on fait d'une traduction, dit sans son contenu (#26319)** : incorrecte, affichée, ou quittée pour l'original.
/// Miroir de `apps/web/src/lib/translation/quality.ts`. Une perte de réseau perd un nombre, jamais un geste.
@MainActor
final class TranslationQualityReporter {
    nonisolated deinit {}

    private let service: any TranslationQualityProviding
    private let thank: @MainActor () -> Void
    private var told: Set<String> = []

    init(
        service: any TranslationQualityProviding = TranslationQualityService.shared,
        thank: @escaping @MainActor () -> Void = { FeedbackToastManager.shared.showSuccess(MeeshyTranslationSheetWords().reported) }
    ) {
        self.service = service
        self.thank = thank
    }

    func reportIncorrect(_ reading: TranslationReading) {
        tell(.incorrect, reading)
        thank()
    }

    /// Une version déjà là s'affiche, ou l'original revient ; une version demandée se compte chez le serveur.
    /// - Parameters:
    ///   - from: la langue lue avant le geste ; `nil` pour l'original.
    ///   - language: la langue choisie ; `nil` pour l'original.
    func note(contentId: String, kind: TranslationDisplay.ContentKind, originalLanguage: String?, from: String?, to language: String?, isThere: Bool) {
        let isSame = { (code: String?, other: String?) -> Bool in
            guard let code, let other else { return code == other }
            return MeeshyUser.isSameLanguage(code, other)
        }
        switch (from == nil || isSame(from, originalLanguage), language == nil || isSame(language, originalLanguage)) {
        case (false, true):
            guard let from else { return }
            tell(.returned, TranslationReading(contentId: contentId, kind: kind, originalLanguage: originalLanguage, language: from))
        case (_, false):
            guard isThere, let language, !isSame(language, from) else { return }
            tell(.shown, TranslationReading(contentId: contentId, kind: kind, originalLanguage: originalLanguage, language: language))
        case (true, true): return
        }
    }

    private func tell(_ signal: TranslationQualityReport.Signal, _ reading: TranslationReading) {
        guard told.insert("\(signal.rawValue):\(reading.contentId):\(reading.language)").inserted else { return }
        let report = TranslationQualityReport(
            signal: signal, sourceLanguage: reading.originalLanguage, targetLanguage: reading.language, kind: reading.kind)
        Task { [service] in try? await service.send(report) }
    }
}
