import MeeshySDK
import MeeshyUI
import SwiftUI

/// **L'action de traduction d'un contenu** (#26314) : la marque du kit (K51), dite par son verbe. Un toucher montre la
/// langue proposée, ou rend l'original ; l'appui long ouvre la feuille, au seuil du fil (#26431).
struct TranslationActionMark: View {
    let action: TranslationAction
    var tint: Color? = nil
    /// La langue à montrer ; `nil` : l'original.
    let onToggle: (String?) -> Void
    var onExplore: (() -> Void)? = nil

    @Environment(\.locale) private var locale

    /// Le temps que le doigt tient la marque avant que la feuille s'ouvre : le seuil du fil, lu à sa source. C'est
    /// l'instant où la marque réclame la pression ; la feuille s'ouvre donc avec elle, avant le menu du message.
    static var exploreHoldDuration: TimeInterval { MessagePressClaim.pieceMinimumDuration }

    /// L'appui long de la rangée ouvre le menu du message : la marque réclame la pression avant lui (#10800).
    var body: some View {
        mark.modifier(MessageAvatarPressClaim(hasMenu: onExplore != nil, claimant: .translation))
    }

    @ViewBuilder
    private var mark: some View {
        switch action {
        case .none:
            EmptyView()
        case .showOriginal:
            MeeshyTranslationMark(sourceLanguageName: nil, onToggle: { onToggle(nil) }, density: .action, tint: tint,
                                  onExplore: onExplore, exploreHoldDuration: Self.exploreHoldDuration)
        case .translate(let language, let state, _, _):
            MeeshyTranslationMark(
                sourceLanguageName: nil, isShowingOriginal: true, onToggle: { onToggle(language) }, density: .action,
                isPending: state == .pending, tint: tint,
                onExplore: onExplore, exploreHoldDuration: Self.exploreHoldDuration,
                verb: state == .pending ? MeeshyTranslationMarkWords.pending(locale: locale) : MeeshyTranslationMarkWords.see(in: language, locale: locale)
            )
        }
    }
}
