import MeeshySDK
import MeeshyUI
import SwiftUI

/// « Voir en français » ou « Voir l'original » sous une publication, un commentaire ou une légende (#26315).
struct SocialTranslationMark: View {
    let content: TranslatableContent
    @ObservedObject var translation: SocialTranslation
    var tint: Color? = nil
    /// Posée sur un média, la marque dit ses états à cette encre.
    var statusInk: Color? = nil

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    var body: some View {
        TranslationActionMark(
            action: translation.action(for: content),
            tint: tint, statusInk: statusInk,
            onToggle: { language in
                let reduceMotion = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
                meeshyWithMotion(.morph, reduceMotion: reduceMotion) { translation.show(language, of: content) }
            },
            onExplore: { translation.isSheetOpen = true }
        )
    }
}

/// « Traduire » dans le menu d'un contenu : il ouvre la feuille de traduction.
struct SocialTranslationMenuItem: View {
    let content: TranslatableContent
    @ObservedObject var translation: SocialTranslation

    var body: some View {
        if translation.offersSheet(for: content) {
            Button { translation.isSheetOpen = true } label: {
                Label(String(localized: "action.translate", defaultValue: "Traduire", bundle: .main), systemImage: "translate")
            }
        }
    }
}

/// Suit la traduction de ce contenu tant que cette vue est à l'écran, et porte sa feuille. `content` à `nil` : rien à
/// traduire ici. Ne jamais la poser sur une vue qui peut être vide : elle ne paraîtrait jamais à l'écran.
struct SocialTranslated: ViewModifier {
    let content: TranslatableContent?
    @ObservedObject var translation: SocialTranslation
    var surface: MeeshyAnchoredSheetSurface = .theme

    func body(content view: Content) -> some View {
        view
            .meeshyTranslationSheetCover(
                isPresented: $translation.isSheetOpen,
                law: translation.isSheetOpen ? content.map { translation.sheetLaw(for: $0, isOnline: NetworkMonitor.shared.isOnline) } : nil,
                surface: surface,
                actions: MeeshyTranslationSheetActions(
                    display: { language in
                        guard let content else { return }
                        translation.show(language, of: content)
                        translation.isSheetOpen = false
                    },
                    request: { language in
                        guard let content else { return }
                        translation.show(language, of: content)
                    },
                    report: content.flatMap { translation.incorrectReport(for: $0) }.map { report in
                        {
                            report()
                            translation.isSheetOpen = false
                        }
                    },
                    changeSetting: { setting in
                        guard let content else { return }
                        translation.change(setting, of: content)
                    }
                )
            )
            .onAppear { translation.appear(content) }
            .onDisappear { translation.leave() }
            .adaptiveOnChange(of: content) { _, new in translation.appear(new) }
    }
}

// MARK: - Les voix

/// La marque de traduction sous le lecteur d'une voix : elle bascule la piste et la transcription ensemble.
struct SocialVoiceTranslated: ViewModifier {
    /// Sur le tas : la sélection porte le média entier, et la carte du fil la garderait dans son `Body` (#24909).
    @Indirect var voice: SocialVoiceSelection
    let place: TranslationRequestLedger.Place
    var tint: Color? = nil

    func body(content player: Content) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            player
            SocialVoiceTranslationLine(voice: voice, place: place, tint: tint)
        }
    }
}

private struct SocialVoiceTranslationLine: View {
    let voice: SocialVoiceSelection
    let place: TranslationRequestLedger.Place
    let tint: Color?
    @StateObject private var translation = SocialTranslation()

    private var content: TranslatableContent {
        TranslatableContent(voiceOf: voice.media, carrierLanguage: voice.carrierOriginalLanguage, in: place)
    }

    var body: some View {
        let content = content
        HStack(spacing: 0) {
            if !voice.media.translatedAudios.isEmpty {
                SocialTranslationMark(content: content, translation: translation, tint: tint)
            }
        }
        .modifier(SocialTranslated(content: content, translation: translation))
        .onAppear { translation.restore(voice.chosenLanguage(original: content.originalLanguage)) }
        .adaptiveOnChange(of: translation.displayedLanguage(of: content)) { _, language in
            voice.language.wrappedValue = language
        }
    }
}
