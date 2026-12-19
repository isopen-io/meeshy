import XCTest
@testable import Meeshy

/// **Les 20 derniers émojis utilisés** (#10842) : l'historique qui nourrit la
/// bande unique quand le texte n'appelle aucun emoji (loi 9), la feuille des
/// emojis et celle des stickers. La rangée rapide à droite du champ qui les
/// montrait a quitté la barre (décision 6 du 2026-12-07, #22692).
final class RecentEmojiHistoryTests: XCTestCase {

    // MARK: - L'historique : les plus récents d'abord, sans doublon, borné à 20

    func test_history_putsTheMostRecentFirst() {
        let history = RecentEmojiHistory.recording(["🔥"], into: ["😂", "❤️"])
        XCTAssertEqual(history, ["🔥", "😂", "❤️"])
    }

    /// Un émoji réemployé remonte en tête : il n'apparaît qu'une fois.
    func test_history_movesAReusedEmojiToTheFront_withoutDuplicate() {
        let history = RecentEmojiHistory.recording(["❤️"], into: ["😂", "❤️", "👍"])
        XCTAssertEqual(history, ["❤️", "😂", "👍"])
    }

    /// Plusieurs émojis d'un même message : le DERNIER écrit est le plus récent.
    func test_history_ofAComposedMessage_takesTheLastWrittenAsTheMostRecent() {
        let history = RecentEmojiHistory.recording(["😂", "🔥", "😂"], into: ["👍"])
        XCTAssertEqual(history, ["😂", "🔥", "👍"])
    }

    func test_history_keepsTheTwentyMostRecent() {
        let old = (0..<20).map { String(UnicodeScalar(0x1F600 + $0)!) }
        let history = RecentEmojiHistory.recording(["🔥"], into: old)
        XCTAssertEqual(history.count, RecentEmojiHistory.capacity)
        XCTAssertEqual(RecentEmojiHistory.capacity, 20)
        XCTAssertEqual(history.first, "🔥")
        XCTAssertFalse(history.contains(old.last!), "le plus ancien sort")
    }

    // MARK: - Les sources : la rangée, la feuille, un message composé

    /// Un message composé contribue TOUS ses émojis, dans l'ordre d'écriture —
    /// séquences composées (drapeaux, familles, tons de peau) comprises.
    func test_emojisInText_extractsEveryEmojiInWritingOrder() {
        XCTAssertEqual(RecentEmojiHistory.emojis(in: "Salut 😂 on se voit 👍🏽 à 🇫🇷 !"), ["😂", "👍🏽", "🇫🇷"])
        XCTAssertEqual(RecentEmojiHistory.emojis(in: "Rien que du texte, 123 #"), [])
    }

    // MARK: - Ce que la rangée montre

    /// Sans historique : les défauts actuels ; avec un historique court, il passe
    /// devant les défauts, qui complètent sans doublon.
    func test_row_withoutHistory_servesTheDefaults_andAShortHistoryLeadsThem() {
        let defaults = ["😂", "❤️", "👍", "😮"]
        XCTAssertEqual(RecentEmojiHistory.row(history: [], defaults: defaults), defaults)
        XCTAssertEqual(RecentEmojiHistory.row(history: ["🔥", "❤️"], defaults: defaults), ["🔥", "❤️", "😂", "👍", "😮"])
    }

    func test_row_neverServesMoreThanTheCapacity() {
        let history = (0..<20).map { String(UnicodeScalar(0x1F600 + $0)!) }
        XCTAssertEqual(RecentEmojiHistory.row(history: history, defaults: ["😂", "❤️"]).count, 20)
    }
}
