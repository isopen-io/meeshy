import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce qui dit qu'un message vient d'un Bring (#26042) : la cloche et le mot, les mêmes au-dessus de la bulle, dans
/// l'aperçu de la liste et dans une citation. La phrase, elle, est le texte du message : le Prisme la sert.
nonisolated enum BringMarkPresentation {
    static let symbol = "bell.fill"

    static var word: String { String(localized: "bring.mark.word", bundle: .main) }

    static func spoken(_ text: String, mark: BringMark?) -> String {
        mark == nil ? text : [word, phrase(text, isBring: true)].filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// Le texte d'un message de Bring tel qu'il se dit : « Je suis OP » se lit « Je suis opérationnel ».
    static func phrase(_ text: String, isBring: Bool) -> String {
        isBring && text == BringPhrases.text(.operational) ? BringPhrases.spoken(.operational) : text
    }

    /// La cloche et le mot en tête d'une ligne de texte ; vide pour tout autre message.
    static func lead(for mark: BringMark?) -> Text {
        guard mark != nil else { return Text("") }
        return Text(Image(systemName: symbol)) + Text(" \(word) · ")
    }
}

/// L'indicateur d'un message de Bring, dans le vocabulaire de `BubbleForwardedIndicator`.
struct BubbleBringIndicator: View, Equatable {
    let isDark: Bool

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: BringMarkPresentation.symbol)
                .font(.caption2.weight(.medium))
            Text(BringMarkPresentation.word)
                .font(.caption2.weight(.medium))
                .lineLimit(1)
        }
        .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
        .padding(.horizontal, MeeshySpacing.xs)
        .padding(.bottom, MeeshySpacing.xxs)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(BringMarkPresentation.word)
    }
}
