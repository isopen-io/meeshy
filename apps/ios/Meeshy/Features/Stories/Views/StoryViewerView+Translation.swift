import MeeshySDK
import MeeshyUI
import SwiftUI

// MARK: - La version lue d'une story (#26316)
//
// L'original d'abord. « Voir en français » se pose sur le composeur, sous la légende ; la même feuille de traduction que
// partout ailleurs s'ouvre par l'appui long ou par « Traduire » du menu « … ».

extension StoryViewerView {

    /// Ce que la story à l'écran dit ; `nil` : aucun mot à traduire.
    var storyTexts: TranslatableContent? { currentStory.flatMap(TranslatableContent.init(story:)) }

    /// Les langues dans lesquelles la story se lit, la version choisie devant les réglages.
    func readingLanguages(automatic: [String]) -> [String] {
        let version = storyTexts.flatMap { storyTranslation.chosenVersion(of: $0, original: Self.originalLanguageOverride) }
        return Self.viewerLanguageChain(base: Self.viewerLanguageChain(base: automatic, override: version), override: sessionLanguageOverride)
    }

    /// La transcription se lit dans `language`, et le texte de la story la suit quand il l'a : rien ne se demande ici.
    func selectTranscript(in language: String?) {
        guard let language, let storyTexts, !storyTexts.isMissing(language) else {
            sessionLanguageOverride = language
            return
        }
        sessionLanguageOverride = nil
        storyTranslation.show(language, of: storyTexts)
    }
}

/// Suit la traduction de la story à l'écran, et rend au lecteur une version que le temps réel a manquée.
struct StoryTranslated: ViewModifier {
    let content: TranslatableContent?
    @ObservedObject var translation: SocialTranslation
    let onVersionReread: (_ storyId: String) -> Void

    func body(content viewer: Content) -> some View {
        viewer
            .modifier(SocialTranslated(content: content, translation: translation, surface: .dark))
            .adaptiveOnChange(of: translation.arrived) { _, arrived in
                guard !arrived.isEmpty, let content else { return }
                onVersionReread(content.target.id)
            }
    }
}

extension StoryCardView {

    private var showsTranslationMark: Bool {
        guard chromeVisible, let storyTexts else { return false }
        return storyTranslation.action(for: storyTexts) != .none
    }

    /// La hauteur que la marque prend sous la légende.
    var translationMarkReserve: CGFloat { showsTranslationMark ? MeeshyControlSize.tapTarget : 0 }

    /// Ouvre la feuille depuis le menu « … » ; `nil` : rien à y dire.
    var translationSheetOpener: (() -> Void)? {
        guard let storyTexts, storyTranslation.offersSheet(for: storyTexts) else { return nil }
        return { storyTranslation.isSheetOpen = true }
    }

    /// « Voir en français », dans la colonne de la légende. Au-dessus de la couche de gestes, comme elle : dessous, son
    /// toucher changerait de story.
    @ViewBuilder
    func translationMarkLayer(geometry: GeometryProxy) -> some View {
        if showsTranslationMark, let storyTexts {
            VStack(alignment: .leading, spacing: 0) {
                Spacer(minLength: 0)
                SocialTranslationMark(content: storyTexts, translation: storyTranslation, tint: MeeshyColors.mediaChromeForeground,
                                      statusInk: MeeshyColors.mediaChromeForeground)
                    .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 3)
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .frame(width: StoryCanvasFraming.captionColumnWidth(
                viewport: geometry.size, ratio: readerCanvasRatio, scale: readerCanvasFraming.scale
            ), alignment: .leading)
            .padding(.bottom, captionBottomInset(geometry: geometry))
            .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: composerBlockHeight)
            .storyFocusFade(readerDecorationsShown)
            .transition(.opacity)
            .zIndex(61)
        }
    }
}
