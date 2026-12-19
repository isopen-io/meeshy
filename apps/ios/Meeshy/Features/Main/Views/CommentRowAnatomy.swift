import Foundation
import MeeshySDK

/// **How a comment row is laid out** (#24936) — one law for the post sheet, the
/// post detail and the story viewer. Three tiers: the author (avatar, name, « … »
/// at the trailing edge, then the time · flags · translate under the name), the
/// text right under the avatar, then the reactions on the leading edge and
/// Reply with its legend, then the wand, on the trailing edge. The rows render
/// these lists through `ForEach`, so the order lives here and only here.
nonisolated enum CommentRowAnatomy {
    enum Tier: Hashable { case identity, body, actions }

    enum Slot: Hashable {
        case name, spacer, more
        case time, dot, flags, translate
        case reactions, reply, seeReplies, imager
    }

    static let tiers: [Tier] = [.identity, .body, .actions]

    static let nameLine: [Slot] = [.name, .spacer, .more]

    /// The time always leads; the dot only separates it from something.
    static func metaLine(showsFlags: Bool, showsTranslate: Bool) -> [Slot] {
        let languages: [Slot] = (showsFlags ? [.flags] : []) + (showsTranslate ? [.translate] : [])
        return languages.isEmpty ? [.time] : [.time, .dot] + languages
    }

    static let leadingActions: [Slot] = [.reactions]

    /// « See replies » sits right after Reply, whose count it unfolds, and
    /// before the wand, which always closes the row.
    static func trailingActions(showsSeeReplies: Bool) -> [Slot] {
        [.reply] + (showsSeeReplies ? [.seeReplies] : []) + [.imager]
    }

    static let nameLimit = 18

    /// The author's name, cut after 18 characters (graphemes) with « … »; a
    /// space left at the cut is dropped so the ellipsis follows a letter.
    static func displayName(_ name: String) -> String {
        guard name.count > nameLimit else { return name }
        var head = name.prefix(nameLimit)
        while head.last?.isWhitespace == true { head = head.dropLast() }
        return head + "…"
    }
}

/// **Which translation a comment row shows** (#24936) — the Prism's served
/// rank by default, the language picked in the translation sheet once chosen,
/// the original when its flag is tapped.
nonisolated enum CommentTranslationChoice {
    static func text(of comment: FeedComment, chosen: String?, showOriginal: Bool) -> String {
        guard !showOriginal else { return comment.content }
        return chosen.flatMap { translation(of: comment, in: $0) } ?? comment.displayContent
    }

    /// The language the second flag names, or `nil` when nothing is
    /// translated: the row then shows the original's flag alone.
    static func translatedLanguage(of comment: FeedComment, chosen: String?, readerLanguages: [String]) -> String? {
        if let chosen, translation(of: comment, in: chosen) != nil { return chosen.lowercased() }
        guard comment.hasServedTranslation else { return nil }
        return comment.translatedChipLanguage(readerLanguages: readerLanguages)
    }

    /// The comment's translations in the shape the shared translation sheet
    /// reads. A comment cached before its map keeps the one it shows.
    static func translations(of comment: FeedComment, readerLanguages: [String]) -> [MessageTranslation] {
        let source = comment.originalLanguage ?? ""
        let served = (comment.translations ?? [:]).mapValues(\.text)
        let pairs = served.isEmpty
            ? comment.translatedContent.map { [comment.translatedChipLanguage(readerLanguages: readerLanguages): $0] } ?? [:]
            : served
        return pairs
            .map { language, text in
                MessageTranslation(id: "\(comment.id)-\(language)", messageId: comment.id, sourceLanguage: source,
                                   targetLanguage: language, translatedContent: text,
                                   translationModel: "nllb-200", confidenceScore: nil)
            }
            .sorted { $0.targetLanguage < $1.targetLanguage }
    }

    /// The sheet has something to offer: a known original to translate from,
    /// or a translation to switch to.
    static func offersSheet(_ comment: FeedComment) -> Bool {
        let knowsOrigin = comment.originalLanguage?.trimmingCharacters(in: .whitespaces).isEmpty == false
        return knowsOrigin || comment.translations?.isEmpty == false || comment.translatedContent != nil
    }

    private static func translation(of comment: FeedComment, in language: String) -> String? {
        let wanted = language.lowercased()
        return comment.translations?.first { $0.key.lowercased() == wanted }?.value.text
    }
}
