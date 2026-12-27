import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que l'écran demande : « Ce message semble être en anglais. »
nonisolated struct ComposeLanguagePrompt: Equatable, Sendable {
    /// Ce qui part : un message s'envoie, une publication se publie.
    enum Wording: Equatable, Sendable { case message, comment, publication }

    let detected: String
    let declared: String
    let wording: Wording
}

/// Ce que devient la langue confirmée une fois le texte parti.
nonisolated enum ComposeLanguageAfterSend: Equatable, Sendable {
    /// La réponse ne valait que pour ce texte : la barre revient à la langue déclarée avant (commentaires, réponses).
    case returnsToDeclared
    /// Une conversation retient la langue qu'on vient d'y écrire (#26727) : elle reste, et ne se redemande pas.
    case keepsSent
}

/// **Le verrou de l'envoi** (#26317) : une langue reconnue pose une question, une fois par brouillon ; elle ne change
/// rien tant que l'auteur n'a pas répondu.
nonisolated struct ComposeLanguageGate: Equatable, Sendable {
    var question: ComposeLanguagePrompt?
    private var declaredBefore: String?

    init() {}

    /// Vrai : la question est posée, l'envoi attend.
    mutating func holds(text: String, declared: String, isDeclaredByHand: Bool, wording: ComposeLanguagePrompt.Wording,
                        detect: (String) -> (language: String, confidence: Double)? = LanguageDetection.dominant(in:)) -> Bool {
        guard !isDeclaredByHand, declaredBefore == nil, ComposeLanguageQuestion.speaksEnough(text),
              let detected = ComposeLanguageQuestion.resolve(text: text, declared: declared, isDeclaredByHand: false,
                                                             wasAnswered: false, detected: detect(text)) else { return false }
        question = ComposeLanguagePrompt(detected: detected, declared: declared, wording: wording)
        return true
    }

    /// La réponse vaut pour ce brouillon : la question ne revient pas.
    mutating func answer(declared: String) {
        question = nil
        declaredBefore = declared
    }

    /// Le brouillon est parti : rend la langue déclarée avant la réponse, ou rien là où la langue envoyée reste.
    /// Dans les deux cas la question peut revenir au texte suivant.
    mutating func finish(_ afterSend: ComposeLanguageAfterSend = .returnsToDeclared) -> String? {
        defer { declaredBefore = nil }
        return afterSend == .keepsSent ? nil : declaredBefore
    }
}

/// Les mots de la question, dans la langue de l'interface.
nonisolated struct ComposeLanguageWords {
    let prompt: ComposeLanguagePrompt
    var bundle: Bundle = .main
    var locale: Locale = .current

    var title: String {
        prompt.wording == .message
            ? filled(String(localized: "composeLanguage.askMessage", defaultValue: "Ce message semble être en %@.", bundle: bundle, locale: locale), prompt.detected)
            : filled(String(localized: "composeLanguage.askText", defaultValue: "Ce texte semble être en %@.", bundle: bundle, locale: locale), prompt.detected)
    }

    var send: String {
        prompt.wording == .publication
            ? filled(String(localized: "composeLanguage.publish", defaultValue: "Publier en %@", bundle: bundle, locale: locale), prompt.detected)
            : filled(String(localized: "composeLanguage.send", defaultValue: "Envoyer en %@", bundle: bundle, locale: locale), prompt.detected)
    }

    /// « Garder le français », mais « Garder l’anglais ».
    var keep: String {
        Self.elides(name(prompt.declared))
            ? filled(String(localized: "composeLanguage.keepElided", defaultValue: "Garder l’%@", bundle: bundle, locale: locale), prompt.declared)
            : filled(String(localized: "composeLanguage.keep", defaultValue: "Garder le %@", bundle: bundle, locale: locale), prompt.declared)
    }

    var close: String {
        String(localized: "composeLanguage.dismiss", defaultValue: "Fermer sans envoyer", bundle: bundle, locale: locale)
    }

    static func elides(_ name: String) -> Bool {
        let folded = name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
        return folded.hasPrefix("hebreu") || folded.first.map { "aeiou".contains($0) } == true
    }

    private func name(_ code: String) -> String {
        locale.localizedString(forLanguageCode: code) ?? code.uppercased()
    }

    private func filled(_ format: String, _ code: String) -> String { String(format: format, name(code)) }
}

private struct ComposeLanguageChoices: View {
    let words: ComposeLanguageWords
    let onAnswer: (String) -> Void

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            MeeshyButton(words.send, width: .fill) { onAnswer(words.prompt.detected) }
            MeeshyButton(words.keep, kind: .tinted, width: .fill) { onAnswer(words.prompt.declared) }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.md)
    }
}

/// Deux réponses, et l'envoi suit aussitôt ; fermer rend la main au texte, rien ne part.
struct ComposeLanguageQuestionSheet: ViewModifier {
    @Binding var question: ComposeLanguagePrompt?
    let onAnswer: (String) -> Void

    private var words: ComposeLanguageWords? { question.map { ComposeLanguageWords(prompt: $0) } }
    private var isAsked: Binding<Bool> { Binding(get: { question != nil }, set: { if !$0 { question = nil } }) }

    func body(content: Content) -> some View {
        content.meeshyAnchoredSheetCover(isPresented: isAsked) { screen, isRaised in
            screen.meeshyAnchoredSheet(isPresented: isRaised, title: words?.title, closeLabel: words?.close, scrim: true) {
                if let words { ComposeLanguageChoices(words: words, onAnswer: onAnswer) }
            }
        } fallback: {
            if let words {
                VStack(spacing: MeeshySpacing.md) {
                    Text(verbatim: words.title).font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold))
                    ComposeLanguageChoices(words: words, onAnswer: onAnswer)
                }
            }
        }
    }
}
