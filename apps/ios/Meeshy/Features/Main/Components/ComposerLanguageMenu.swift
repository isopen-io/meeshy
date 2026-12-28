import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La pastille de la langue d'écriture** (#9254, #10366) : drapeau et code,
/// et le toucher ouvre directement le menu des langues. Vue autonome : la
/// barre ne lui passe que les langues, la courante, sa teinte et le choix.
struct ComposerLanguageMenu: View {
    let options: [LanguageOption]
    let current: LanguageOption
    let tint: Color
    let glassTint: Color?
    let onChoose: (LanguageOption) -> Void
    /// L'ouverture et la fermeture du menu, que la barre lit pour garder le focus du champ.
    var onPresentationChange: ((Bool) -> Void)? = nil

    /// Ses choix sont construits ici, le `ForEach` ne fait que les relire :
    /// la pastille vit dans les candidats d'un `ViewThatFits` (#9456, `AsyncRenderRow`).
    var body: some View {
        let choices = listed.map { AsyncRenderRow(id: $0.id, content: choice($0)) }
        return Menu {
            ForEach(choices, content: asyncRenderRowContent)
                .onAppear { onPresentationChange?(true) }
                .onDisappear { onPresentationChange?(false) }
        } label: {
            ComposerLanguagePillLabel(flag: current.flag, code: current.code, showsFlag: false)
                .adaptiveLiquidGlass(in: Capsule(), tint: glassTint)
                .frame(minHeight: ComposerBarMetrics.controlSide)
                .frame(minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
                .foregroundColor(tint)
        }
        .accessibilityLabel(String(localized: "a11y.composer.language", defaultValue: "Langue du message", bundle: .main))
        .accessibilityValue(current.name)
        .accessibilityHint(String(localized: "a11y.composer.language.hint", defaultValue: "Choisir la langue d'envoi du message", bundle: .main))
        // Sa cible de 44 pt déborde du champ sans le grandir, comme la porte des mentions :
        // la capsule garde la cote de la barre (#23181).
        .padding(.vertical, -(MeeshyControlSize.tapTarget - ComposerBarMetrics.controlSide) / 2)
    }

    /// La langue en cours figure toujours parmi les choix, même venue d'ailleurs que de la sélection rapide (#26727).
    private var listed: [LanguageOption] { LanguageOption.choices(options, current: current) }

    private func choice(_ lang: LanguageOption) -> some View {
        Button { onChoose(lang) } label: {
            HStack {
                Text("\(lang.flag) \(lang.name)")
                if lang.code == current.code {
                    Image(systemName: "checkmark")
                }
            }
        }
    }
}
