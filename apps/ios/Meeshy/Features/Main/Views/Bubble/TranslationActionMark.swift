import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Ce que la marque dit d'une action de la loi, et ce que fait un toucher** (#26426). Miroir de `translationMarkOf` et
/// `translationMarkTap` (`apps/web/src/lib/view/translation-mark-words.ts`). `nil` : rien à proposer.
struct TranslationMarkReading: Equatable {
    enum Tap: Equatable {
        /// La langue à montrer, ou à demander quand elle manque ; `nil` : l'original.
        case show(String?)
        case explore
        /// Une demande qui court ou qui attend le réseau ne repart pas d'un toucher.
        case nothing
    }

    let status: MeeshyTranslationMarkStatus
    let isShowingOriginal: Bool
    let tap: Tap
    /// `nil` : la marque dit elle-même « Voir l'original ».
    let verb: String?

    /// - Parameter listens: ce que le geste donne s'écoute : la marque dit « Écouter » au lieu de « Voir » (#26429).
    init?(_ action: TranslationAction, listens: Bool = false, locale: Locale) {
        switch action {
        case .none:
            return nil
        case .showOriginal:
            (status, isShowingOriginal, tap) = (.ready, false, .show(nil))
            verb = listens ? MeeshyTranslationMarkWords.listenOriginal(locale: locale) : nil
        case .translate(let language, let state, let stage, let progress):
            isShowingOriginal = true
            switch state {
            case .ready, .request:
                (status, tap) = (.ready, .show(language))
                verb = listens ? MeeshyTranslationMarkWords.listen(in: language, locale: locale) : MeeshyTranslationMarkWords.see(in: language, locale: locale)
            case .pending:
                (status, tap, verb) = (.pending(progress: progress), .nothing, Self.running(stage, locale: locale))
            case .waiting:
                (status, tap, verb) = (.waiting, .nothing, MeeshyTranslationMarkWords.waiting(locale: locale))
            case .failed:
                (status, tap, verb) = (.failed, .show(language), MeeshyTranslationMarkWords.retry(locale: locale))
            case .unavailable:
                (status, tap, verb) = (.unavailable, .explore, MeeshyTranslationMarkWords.unavailable(in: language, locale: locale))
            }
        }
    }

    /// Le verbe tel qu'il se dit : celui de l'état, sinon celui de la bascule du kit.
    @MainActor
    func spokenVerb(locale: Locale) -> String {
        verb ?? MeeshyTranslationMarkWords.toggle(mode: isShowingOriginal ? .original : .translated, locale: locale)
    }

    private static func running(_ stage: TranslationRequest.Stage.Kind?, locale: Locale) -> String {
        switch stage {
        case .transcription: MeeshyTranslationMarkWords.transcribing(locale: locale)
        case .voice: MeeshyTranslationMarkWords.voicing(locale: locale)
        case .text, nil: MeeshyTranslationMarkWords.pending(locale: locale)
        }
    }
}

/// **L'action de traduction d'un contenu** (#26314) : la marque du kit (K51), dite par son verbe ou, dans une
/// conversation, montrée par le drapeau de la langue que le toucher donne (#26779). Un toucher montre la
/// langue proposée, rend l'original, relance un échec ou ouvre la feuille d'une langue indisponible ; l'appui long ouvre
/// la feuille dans tous les états, au seuil du fil (#26431).
struct TranslationActionMark: View {
    /// Ce que la marque montre. Ce qu'elle dit ne change pas : la phrase entière, dans les deux cas.
    enum Face: Equatable {
        case verb
        /// `originalLanguage` : la langue du message, celle que le retour à l'original donne.
        case flag(originalLanguage: String?)
    }

    let action: TranslationAction
    /// Ce que le geste donne s'écoute (#26429).
    var listens: Bool = false
    var face: Face = .verb
    var tint: Color? = nil
    /// L'encre des états sur une couleur ou un média ; `nil` : celle du texte, et celle d'un échec (#26426).
    var statusInk: Color? = nil
    /// La langue à montrer ; `nil` : l'original.
    let onToggle: (String?) -> Void
    var onExplore: (() -> Void)? = nil

    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Aux tailles d'accessibilité, un verbe plus long que les deux lignes du kit se resserre au lieu de se couper (#26430).
    static func minimumScale(at typeSize: DynamicTypeSize) -> CGFloat { typeSize.isAccessibilitySize ? 0.5 : 1 }

    /// Le temps que le doigt tient la marque avant que la feuille s'ouvre : le seuil du fil, lu à sa source. C'est
    /// l'instant où la marque réclame la pression ; la feuille s'ouvre donc avec elle, avant le menu du message.
    static var exploreHoldDuration: TimeInterval { MessagePressClaim.pieceMinimumDuration }

    /// Le drapeau de la langue que le toucher donne, son code court si elle n'en a pas ; `nil` : elle est inconnue, la
    /// marque montre son verbe.
    static func flag(for action: TranslationAction, face: Face) -> String? {
        guard case .flag(let originalLanguage) = face, let given = language(givenBy: action, originalLanguage: originalLanguage) else { return nil }
        let code = given.trimmingCharacters(in: .whitespacesAndNewlines)
        return code.isEmpty ? nil : LanguageFlagChip.flag(for: MeeshyUser.normalizeLanguageForDedup(code))
    }

    private static func language(givenBy action: TranslationAction, originalLanguage: String?) -> String? {
        switch action {
        case .none: nil
        case .showOriginal: originalLanguage
        case .translate(let language, _, _, _): language
        }
    }

    /// L'appui long de la rangée ouvre le menu du message : la marque réclame la pression avant lui (#10800).
    var body: some View {
        mark.modifier(MessageAvatarPressClaim(hasMenu: onExplore != nil, claimant: .translation))
    }

    @ViewBuilder
    private var mark: some View {
        if let reading = TranslationMarkReading(action, listens: listens, locale: locale) {
            MeeshyTranslationMark(
                sourceLanguageName: nil, isShowingOriginal: reading.isShowingOriginal, onToggle: { act(on: reading.tap) },
                density: .action, status: reading.status, statusInk: statusInk, tint: tint,
                onExplore: onExplore, exploreHoldDuration: Self.exploreHoldDuration, verb: reading.verb,
                flag: Self.flag(for: action, face: face)
            )
            // Un toucher sans effet ne se présente pas comme un bouton (#26430) ; tenir reste une action nommée.
            .accessibilityRemoveTraits(reading.tap == .nothing ? .isButton : [])
            .minimumScaleFactor(Self.minimumScale(at: typeSize))
        }
    }

    func act(on tap: TranslationMarkReading.Tap) {
        switch tap {
        case .show(let language): onToggle(language)
        case .explore: onExplore?()
        case .nothing: break
        }
    }
}

extension BubbleContent.Translation {
    /// Dans le fil, la marque montre un drapeau (#26779).
    var markFace: TranslationActionMark.Face { .flag(originalLanguage: originalLangCode) }
}
