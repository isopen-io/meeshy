import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que le meuble retient de la langue d'une publication (#26317).
struct ComposerPublicationLanguage {
    var gate = ComposeLanguageGate()
    /// Choisie par la capsule : la question ne se pose plus.
    var isChosenByHand = false
    /// La publication que la question retient.
    var resume: (() -> Void)?
}

/// **La question de langue à la publication** (#26317), pour une humeur, un post, un réel et une story : tout ce qui
/// est écrit dans la langue déclarée se relit d'un bloc, textes posés sur la scène compris.
struct ComposerHostLanguage {
    let host: MeeshyComposerHost

    /// Vrai : la publication attend une réponse ; `resume` la relance ensuite.
    func holds(_ resume: @escaping () -> Void) -> Bool {
        let written = [host.documentText] + StoryWrittenLanguage.texts(of: host.viewModel.slides, in: host.documentLanguage)
        guard host.publicationLanguage.gate.holds(text: written.joined(separator: "\n"), declared: host.documentLanguage,
                                                  isDeclaredByHand: host.publicationLanguage.isChosenByHand,
                                                  wording: .publication) else { return false }
        host.publicationLanguage.resume = resume
        return true
    }

    func answer(_ language: String) {
        let resume = host.publicationLanguage.resume
        host.publicationLanguage.gate.answer(declared: host.documentLanguage)
        host.publicationLanguage.resume = nil
        write(in: language)
        resume?()
    }

    func choose(_ language: String) {
        host.publicationLanguage.isChosenByHand = true
        write(in: language)
    }

    private func write(in language: String) {
        host.viewModel.respeak(from: host.documentLanguage, to: language)
        host.documentLanguage = language
    }
}

/// La capsule de langue d'une publication : le code, et le nom de la langue pour VoiceOver.
struct ComposerLanguageCapsule: View {
    let language: String
    let action: () -> Void

    private var spokenName: String {
        let name = Locale.current.localizedString(forLanguageCode: language) ?? language
        return name.prefix(1).uppercased() + name.dropFirst()
    }

    var body: some View {
        Button(action: action) {
            Text(ComposerLanguageFlag.writingLabel(for: language))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.indigo400)
                .padding(.horizontal, MeeshySpacing.smPlus)
                .padding(.vertical, MeeshySpacing.xsPlus)
                .background(
                    Capsule()
                        .fill(MeeshyColors.indigo400.opacity(0.15))
                        .overlay(
                            Capsule()
                                .stroke(MeeshyColors.indigo400.opacity(0.3), lineWidth: 1)
                        )
                )
        }
        .accessibilityLabel(Text(ComposerDocumentCopy.language))
        .accessibilityValue(spokenName)
    }
}
