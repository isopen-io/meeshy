import Foundation
import MeeshySDK

/// **How a comment row is laid out** (#24936) — one law for the post sheet, the
/// post detail and the story viewer. Three tiers: the author (avatar, name, « … »
/// at the trailing edge, then the time · « Voir en français » under the name), the
/// text right under the avatar, then the reactions on the leading edge and
/// Reply with its legend, then the wand, on the trailing edge. The rows render
/// these lists through `ForEach`, so the order lives here and only here.
nonisolated enum CommentRowAnatomy {
    enum Tier: Hashable { case identity, body, actions }

    enum Slot: Hashable {
        case name, spacer, more
        case time, dot, translate
        case reactions, reply, seeReplies, imager
    }

    static let tiers: [Tier] = [.identity, .body, .actions]

    static let nameLine: [Slot] = [.name, .spacer, .more]

    /// The time always leads; the dot only separates it from something.
    static func metaLine(showsTranslation: Bool) -> [Slot] {
        showsTranslation ? [.time, .dot, .translate] : [.time]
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
