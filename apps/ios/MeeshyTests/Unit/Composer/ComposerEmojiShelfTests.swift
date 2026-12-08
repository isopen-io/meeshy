import XCTest
import MeeshyUI
@testable import Meeshy

/// **L'onglet Emoji du panneau d'ajout** (écran P5 de
/// `panneau-d-ajout-vue-finale`, bandeau du bas : « Récents · catégories »,
/// poignée par catégorie, #22112). Les puces vivent EN HAUT du panneau (K04),
/// la grille dessous écrit dans le champ ; « Récents » n'existe que s'il y a
/// un historique — absent, jamais grisé.
@MainActor
final class ComposerEmojiShelfTests: XCTestCase {

    private let categories = EmojiCategory.all

    func test_filters_withRecents_startWithRecentsThenEveryCategory() {
        let filters = ComposerEmojiShelf.filters(recents: ["🔥"], categories: categories)
        XCTAssertEqual(filters.first, .recents)
        XCTAssertEqual(Array(filters.dropFirst()), categories.indices.map { .category($0) })
    }

    func test_filters_withoutRecents_listOnlyTheCategories() {
        let filters = ComposerEmojiShelf.filters(recents: [], categories: categories)
        XCTAssertFalse(filters.contains(.recents))
        XCTAssertEqual(filters.count, categories.count)
    }

    func test_opening_withRecents_isRecents_otherwiseTheFirstCategory() {
        XCTAssertEqual(ComposerEmojiShelf.served(chosen: nil, recents: ["😂"], categories: categories), .recents)
        XCTAssertEqual(ComposerEmojiShelf.served(chosen: nil, recents: [], categories: categories), .category(0))
    }

    /// Une puce touchée reste servie ; « Récents » vidé ne laisse pas de page morte.
    func test_served_keepsTheChosenFilter_unlessItIsNoLongerOffered() {
        XCTAssertEqual(ComposerEmojiShelf.served(chosen: .category(2), recents: ["😂"], categories: categories), .category(2))
        XCTAssertEqual(ComposerEmojiShelf.served(chosen: .recents, recents: [], categories: categories), .category(0))
        XCTAssertEqual(ComposerEmojiShelf.served(chosen: .category(99), recents: [], categories: categories), .category(0))
    }

    func test_emojis_ofRecents_areTheHistory_ofACategory_itsEmojis() {
        XCTAssertEqual(ComposerEmojiShelf.emojis(.recents, recents: ["🥳", "❤️"], categories: categories), ["🥳", "❤️"])
        XCTAssertEqual(ComposerEmojiShelf.emojis(.category(1), recents: [], categories: categories), categories[1].emojis)
    }

    func test_filterKey_roundTrips() {
        for filter in ComposerEmojiShelf.filters(recents: ["🔥"], categories: categories) {
            XCTAssertEqual(ComposerEmojiShelf.Filter(key: filter.key), filter)
        }
        XCTAssertNil(ComposerEmojiShelf.Filter(key: "category.x"))
    }

    // MARK: - Ce que la barre remet au panneau

    func test_state_filters_namesRecentsThenTheCategories_andSelectsTheServedOne() {
        let state = ComposerEmojiDrawerState(recents: ["🔥"], chosen: nil) { _ in }
        XCTAssertEqual(state.filters.chips.map(\.id).first, "recents")
        XCTAssertEqual(state.filters.chips.dropFirst().map(\.title), categories.map(\.name))
        XCTAssertEqual(state.filters.selection, ["recents"])
    }

    func test_state_tappingAChip_choosesItsFilter() {
        var chosen: ComposerEmojiShelf.Filter?
        let state = ComposerEmojiDrawerState(recents: [], chosen: nil) { chosen = $0 }
        state.filters.onChange([], ComposerEmojiShelf.Filter.category(3).key)
        XCTAssertEqual(chosen, .category(3))
    }

    /// La poignée de défilement rapide annonce la catégorie (bandeau P5).
    func test_state_marks_nameEveryCategory_andFollowTheServedOne() throws {
        var chosen: ComposerEmojiShelf.Filter?
        let state = ComposerEmojiDrawerState(recents: [], chosen: .category(2)) { chosen = $0 }
        let marks = try XCTUnwrap(state.marks)
        XCTAssertEqual(marks.marks.map(\.label), categories.map(\.name))
        XCTAssertEqual(marks.current, ComposerEmojiShelf.Filter.category(2).key)
        marks.onJump(marks.marks[4])
        XCTAssertEqual(chosen, .category(4))
    }
}
