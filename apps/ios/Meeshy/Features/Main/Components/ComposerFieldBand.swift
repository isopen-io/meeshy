import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Qui occupe la bande au-dessus du champ** (lois 9, 10 et 12 de
/// `docs/product/barre-de-saisie-vue-finale.md`) : les mentions ouvertes,
/// puis les emojis du texte, puis le détail temporaire d'une protection.
/// Une seule chose l'occupe à la fois.
nonisolated enum ComposerFieldBandOccupant: Equatable {
    case mentions
    case textEmojis([String])
    case protectionNotice

    static func resolve(mentionsOpen: Bool, textEmojis: [String]) -> ComposerFieldBandOccupant {
        if mentionsOpen { return .mentions }
        if !textEmojis.isEmpty { return .textEmojis(textEmojis) }
        return .protectionNotice
    }
}

/// **Insérer au curseur** : la sélection est remplacée, un curseur seul reçoit
/// l'insertion à sa place, et sans position connue (avant iOS 18) on écrit à
/// la fin. Les positions sont en `Character`.
enum ComposerCaretInsertion {
    nonisolated static func insert(_ inserted: String, into text: String,
                       replacing range: (start: Int, end: Int)?) -> (text: String, caret: Int) {
        let count = text.count
        let start = min(max(range?.start ?? count, 0), count)
        let end = min(max(range?.end ?? count, start), count)
        let lower = text.index(text.startIndex, offsetBy: start)
        let upper = text.index(text.startIndex, offsetBy: end)
        return (String(text[..<lower]) + inserted + String(text[upper...]), start + inserted.count)
    }

    /// Le curseur ou la sélection du champ (`TextSelection`, iOS 18+), si elle
    /// a été posée sur CE texte ; sinon `nil` (on écrira à la fin).
    @MainActor static func caret(in text: String, selection: Any?, selectedText: String) -> (start: Int, end: Int)? {
        guard #available(iOS 18.0, *), selectedText == text, let selection = selection as? TextSelection,
              case .selection(let range) = selection.indices,
              range.lowerBound >= text.startIndex, range.upperBound <= text.endIndex else { return nil }
        return (text.distance(from: text.startIndex, to: range.lowerBound), text.distance(from: text.startIndex, to: range.upperBound))
    }

    /// Le curseur posé juste après l'insertion (iOS 18+).
    @MainActor static func selection(at caret: Int, in text: String) -> Any? {
        guard #available(iOS 18.0, *) else { return nil }
        return TextSelection(insertionPoint: text.index(text.startIndex, offsetBy: min(caret, text.count)))
    }
}

/// La bande elle-même : elle choisit son occupant et garde le détail de
/// protection monté (sa minuterie continue même quand il cède la place).
struct ComposerFieldBand: View {
    let text: String
    let fallbackEmojis: [String]
    let armed: ComposerArmedProtections
    let reduceMotion: Bool
    let onInsertEmoji: (String) -> Void

    /// « Réduire les animations » ET l'économie d'énergie coupent l'entrée.
    private var still: Bool { reduceMotion || ProcessInfo.processInfo.isLowPowerModeEnabled }

    private var occupant: ComposerFieldBandOccupant {
        .resolve(mentionsOpen: false,
                 textEmojis: ComposerTextEmojis.suggestions(for: text, recents: fallbackEmojis, defaults: []))
    }

    var body: some View {
        let current = occupant
        VStack(spacing: 0) {
            if case .textEmojis(let emojis) = current {
                emojiRow(emojis)
                    .transition(still ? .identity : .opacity.combined(with: .move(edge: .bottom)))
            }
            ComposerProtectionNoticeBand(armed: armed, reduceMotion: still,
                                         yields: current != .protectionNotice)
        }
        .animation(still ? nil : MeeshyMotion.animation(.rise, reduce: false), value: current == .protectionNotice)
    }

    private func emojiRow(_ emojis: [String]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.xs) {
                ForEach(emojis, id: \.self) { emoji in
                    Button { onInsertEmoji(emoji) } label: {
                        Text(emoji)
                            .font(MeeshyFont.emoji(26))
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(String(format: String(localized: "composer.textEmojis.insert",
                                                              defaultValue: "Insérer %@", bundle: .main), emoji))
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
        }
        .frame(height: 44)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "composer.textEmojis.row", defaultValue: "Emojis suggérés", bundle: .main))
    }
}
