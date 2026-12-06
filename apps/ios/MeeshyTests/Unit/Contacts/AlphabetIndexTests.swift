import XCTest
@testable import Meeshy
import MeeshySDK

/// L'index alphabétique d'une liste de personnes (vue Amis v2, C1–C5, #22468) : le rangement par lettre dans l'ordre
/// de la langue, accents repliés ; « # » pour le reste ; où mène une lettre vide ; la lettre sous le doigt ; le pas
/// de VoiceOver ; le seuil du rail ; quand la vue Amis range ses amis. Chaque règle se vérifie sans vue.
@MainActor
final class AlphabetIndexTests: XCTestCase {

    private let french = Locale(identifier: "fr_FR")

    private func letters(_ names: [String]) -> [String] {
        AlphabetIndex.groups(names, locale: french) { $0 }.map(\.letter)
    }

    private func names(_ names: [String]) -> [[String]] {
        AlphabetIndex.groups(names, locale: french) { $0 }.map(\.items)
    }

    // MARK: - Le rail

    func test_letters_areAToZ_thenHash_twentySevenInAll() {
        XCTAssertEqual(AlphabetIndex.letters.count, 27)
        XCTAssertEqual(AlphabetIndex.letters.first, "A")
        XCTAssertEqual(AlphabetIndex.letters.dropLast().last, "Z")
        XCTAssertEqual(AlphabetIndex.letters.last, "#")
    }

    // MARK: - La lettre d'un nom

    func test_letterOf_foldsAccentsAndCase() {
        XCTAssertEqual(AlphabetIndex.letter(of: "Émile"), "E")
        XCTAssertEqual(AlphabetIndex.letter(of: "élodie"), "E")
        XCTAssertEqual(AlphabetIndex.letter(of: "Ça va"), "C")
        XCTAssertEqual(AlphabetIndex.letter(of: "Ångström"), "A")
        XCTAssertEqual(AlphabetIndex.letter(of: "ñoño"), "N")
        XCTAssertEqual(AlphabetIndex.letter(of: "zoé"), "Z")
    }

    func test_letterOf_ignoresLeadingSpaces() {
        XCTAssertEqual(AlphabetIndex.letter(of: "  bruno"), "B")
    }

    func test_letterOf_nonLetters_goUnderHash() {
        XCTAssertEqual(AlphabetIndex.letter(of: "42 Paris"), "#")
        XCTAssertEqual(AlphabetIndex.letter(of: "_neo"), "#")
        XCTAssertEqual(AlphabetIndex.letter(of: "😀 Léa"), "#")
        XCTAssertEqual(AlphabetIndex.letter(of: "Мария"), "#")
        XCTAssertEqual(AlphabetIndex.letter(of: "محمد"), "#")
        XCTAssertEqual(AlphabetIndex.letter(of: ""), "#")
        XCTAssertEqual(AlphabetIndex.letter(of: "   "), "#")
    }

    // MARK: - Les groupes

    func test_groups_followTheRailOrder_hashLast_noEmptyGroup() {
        XCTAssertEqual(letters(["zoé", "42", "Bruno", "anna"]), ["A", "B", "Z", "#"])
    }

    func test_groups_accentedNamesSortWithTheirLetter() {
        XCTAssertEqual(names(["Eva", "Émile", "Elsa", "élodie"]), [["élodie", "Elsa", "Émile", "Eva"]])
    }

    func test_groups_ignoreCase_inTheOrder() {
        XCTAssertEqual(names(["bob", "Alice", "alain", "Bea"]), [["alain", "Alice"], ["Bea", "bob"]])
    }

    func test_groups_equalNames_keepTheServedOrder() {
        let served = [(id: "1", name: "Léa"), (id: "2", name: "Lea"), (id: "3", name: "léa")]
        let groups = AlphabetIndex.groups(served, locale: french) { $0.name }
        XCTAssertEqual(groups.map { $0.items.map { $0.id } }, [["1", "2", "3"]])
    }

    func test_groups_digitsAreReadAsNumbers_underHash() {
        XCTAssertEqual(names(["10 Ana", "9 Ana", "2 Ana"]), [["2 Ana", "9 Ana", "10 Ana"]])
    }

    func test_groups_emptyList_hasNoGroup() {
        XCTAssertEqual(letters([]), [])
        XCTAssertEqual(AlphabetIndex.filled(AlphabetIndex.groups([String](), locale: french) { $0 }), [])
    }

    func test_filled_isTheGroupLetters() {
        let groups = AlphabetIndex.groups(["Zoé", "Anna", "Marc"], locale: french) { $0 }
        XCTAssertEqual(AlphabetIndex.filled(groups), ["A", "M", "Z"])
    }

    // MARK: - Une lettre vide mène à la suivante

    func test_target_filledLetter_isItself() {
        XCTAssertEqual(AlphabetIndex.target(for: "M", among: ["A", "M", "Z"]), "M")
    }

    func test_target_emptyLetter_leadsToTheNextFilled() {
        XCTAssertEqual(AlphabetIndex.target(for: "B", among: ["A", "M", "Z"]), "M")
        XCTAssertEqual(AlphabetIndex.target(for: "N", among: ["A", "M", "Z", "#"]), "Z")
        XCTAssertEqual(AlphabetIndex.target(for: "Z", among: ["A", "#"]), "#")
    }

    func test_target_afterTheLastFilled_isTheLastFilled() {
        XCTAssertEqual(AlphabetIndex.target(for: "#", among: ["A", "M"]), "M")
        XCTAssertEqual(AlphabetIndex.target(for: "X", among: ["A", "M"]), "M")
    }

    func test_target_emptyList_orUnknownLetter_isNil() {
        XCTAssertNil(AlphabetIndex.target(for: "A", among: []))
        XCTAssertNil(AlphabetIndex.target(for: "Ω", among: ["A"]))
    }

    // MARK: - La lettre sous le doigt

    func test_letterAtY_splitsTheRailIntoTwentySevenBands() {
        let height = 270.0
        XCTAssertEqual(AlphabetIndex.letter(atY: 0, height: height), "A")
        XCTAssertEqual(AlphabetIndex.letter(atY: 9.9, height: height), "A")
        XCTAssertEqual(AlphabetIndex.letter(atY: 10, height: height), "B")
        XCTAssertEqual(AlphabetIndex.letter(atY: 255, height: height), "Z")
        XCTAssertEqual(AlphabetIndex.letter(atY: 265, height: height), "#")
    }

    func test_letterAtY_beyondTheEdges_isTheFirstOrTheLast() {
        XCTAssertEqual(AlphabetIndex.letter(atY: -40, height: 270), "A")
        XCTAssertEqual(AlphabetIndex.letter(atY: 900, height: 270), "#")
        XCTAssertEqual(AlphabetIndex.letter(atY: 12, height: 0), "A")
    }

    func test_center_isTheMiddleOfTheLetterBand() {
        XCTAssertEqual(AlphabetIndex.center(of: "A", height: 270), 5, accuracy: 0.001)
        XCTAssertEqual(AlphabetIndex.center(of: "#", height: 270), 265, accuracy: 0.001)
        for letter in AlphabetIndex.letters {
            XCTAssertEqual(AlphabetIndex.letter(atY: AlphabetIndex.center(of: letter, height: 540), height: 540), letter)
        }
    }

    // MARK: - VoiceOver : une lettre remplie à la fois

    func test_step_movesFromFilledLetterToFilledLetter() {
        let filled = ["A", "M", "Z"]
        XCTAssertEqual(AlphabetIndex.step(from: "A", by: 1, among: filled), "M")
        XCTAssertEqual(AlphabetIndex.step(from: "M", by: 1, among: filled), "Z")
        XCTAssertEqual(AlphabetIndex.step(from: "M", by: -1, among: filled), "A")
    }

    func test_step_staysAtTheEnds() {
        XCTAssertEqual(AlphabetIndex.step(from: "Z", by: 1, among: ["A", "Z"]), "Z")
        XCTAssertEqual(AlphabetIndex.step(from: "A", by: -1, among: ["A", "Z"]), "A")
    }

    func test_step_withoutCurrent_startsAtTheFirstOrTheLast() {
        XCTAssertEqual(AlphabetIndex.step(from: nil, by: 1, among: ["C", "#"]), "C")
        XCTAssertEqual(AlphabetIndex.step(from: nil, by: -1, among: ["C", "#"]), "#")
        XCTAssertEqual(AlphabetIndex.step(from: "B", by: 1, among: ["C", "#"]), "C")
    }

    func test_step_emptyList_isNil() {
        XCTAssertNil(AlphabetIndex.step(from: nil, by: 1, among: []))
    }

    // MARK: - Le rail se pose

    func test_showsRail_fromTheThreshold_neverDuringASearch() {
        XCTAssertFalse(AlphabetIndex.showsRail(entries: AlphabetIndex.minimumEntries - 1, isSearching: false))
        XCTAssertTrue(AlphabetIndex.showsRail(entries: AlphabetIndex.minimumEntries, isSearching: false))
        XCTAssertFalse(AlphabetIndex.showsRail(entries: 200, isSearching: true))
    }

    func test_threshold_isTwelveEntries() {
        XCTAssertEqual(AlphabetIndex.minimumEntries, 12)
    }

    func test_anchor_isScopedToItsList() {
        XCTAssertEqual(AlphabetIndex.anchor("B", in: "friends"), "friends.letter.B")
        XCTAssertNotEqual(AlphabetIndex.anchor("B", in: "phonebook.on"), AlphabetIndex.anchor("B", in: "phonebook.invite"))
    }

    // MARK: - La vue Amis range ses amis

    func test_friendsView_alphabetizes_onlyWhenTheFriendsSectionIsAlone_outsideASearch() {
        XCTAssertTrue(FriendsSections.alphabetizesFriends(visible: [.friends], isSearching: false))
        XCTAssertFalse(FriendsSections.alphabetizesFriends(visible: [.friends], isSearching: true))
        XCTAssertFalse(FriendsSections.alphabetizesFriends(visible: [.toAnswer, .friends, .suggestions], isSearching: false))
        XCTAssertFalse(FriendsSections.alphabetizesFriends(visible: [.suggestions], isSearching: false))
        XCTAssertFalse(FriendsSections.alphabetizesFriends(visible: [], isSearching: false))
    }

    // MARK: - Les mots

    func test_spoken_saysOtherForHash_theLetterOtherwise() {
        XCTAssertEqual(AlphabetIndexCopy.spoken("B"), "B")
        XCTAssertFalse(AlphabetIndexCopy.spoken(AlphabetIndex.other).isEmpty)
        XCTAssertNotEqual(AlphabetIndexCopy.spoken(AlphabetIndex.other), AlphabetIndex.other)
    }
}
