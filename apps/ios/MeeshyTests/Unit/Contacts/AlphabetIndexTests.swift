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

    func test_letterOf_foldsLatinLigaturesAndBarredLetters_toTheirBase() {
        XCTAssertEqual(AlphabetIndex.letter(of: "Œdipe"), "O")
        XCTAssertEqual(AlphabetIndex.letter(of: "œuvre"), "O")
        XCTAssertEqual(AlphabetIndex.letter(of: "Ærø"), "A")
        XCTAssertEqual(AlphabetIndex.letter(of: "Øystein"), "O")
        XCTAssertEqual(AlphabetIndex.letter(of: "Łukasz"), "L")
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

    /// La ligne d'une lettre est identifiée par son ancre : `scrollTo` la rejoint même hors de l'écran.
    func test_anchored_identifiesEachGroupByItsAnchor_inRailOrder() {
        let groups = AlphabetIndex.groups(["zoé", "42", "Bruno", "anna"], locale: french) { $0 }
        let anchored = AlphabetIndex.anchored(groups, in: "friends")
        XCTAssertEqual(anchored.map(\.id), ["A", "B", "Z", "#"].map { AlphabetIndex.anchor($0, in: "friends") })
        XCTAssertEqual(anchored.map(\.group), groups)
    }

    func test_lists_identifyTheirLetterRows_byTheirAnchor() throws {
        for file in ["FriendsSectionList.swift", "PhonebookListView.swift"] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/\(file)"))
            XCTAssertTrue(source.contains("ForEach(AlphabetIndex.anchored("), file)
            XCTAssertTrue(source.contains(".id(anchored.id)"), file)
        }
    }

    // MARK: - La vue Amis range ses amis

    func test_friendsView_alphabetizes_onlyWhenTheFriendsSectionIsAlone_outsideASearch() {
        XCTAssertTrue(FriendsSections.alphabetizesFriends(visible: [.friends], isSearching: false))
        XCTAssertFalse(FriendsSections.alphabetizesFriends(visible: [.friends], isSearching: true))
        XCTAssertFalse(FriendsSections.alphabetizesFriends(visible: [.toAnswer, .friends, .suggestions], isSearching: false))
        XCTAssertFalse(FriendsSections.alphabetizesFriends(visible: [.suggestions], isSearching: false))
        XCTAssertFalse(FriendsSections.alphabetizesFriends(visible: [], isSearching: false))
    }

    // MARK: - Le carnet rangé par lettre (E2)

    private func contact(_ name: String, onMeeshy: Bool) -> DirectoryContact {
        DirectoryContact(id: name, contactKey: "key-\(name)", displayName: name, phoneNumbers: ["+33600000000"],
                         isOnMeeshy: onMeeshy)
    }

    func test_phonebook_splitsOnMeeshyThenToInvite_eachByLetter() {
        let letters = PhonebookLetters([
            contact("Zoé", onMeeshy: false), contact("Bruno", onMeeshy: true), contact("Émile", onMeeshy: false),
            contact("anna", onMeeshy: true), contact("Ali", onMeeshy: false)
        ], locale: french)
        XCTAssertEqual(letters.onMeeshy.map(\.letter), ["A", "B"])
        XCTAssertEqual(letters.onMeeshy.flatMap(\.items).map(\.resolvedName), ["anna", "Bruno"])
        XCTAssertEqual(letters.toInvite.map(\.letter), ["A", "E", "Z"])
        XCTAssertEqual(letters.count, 5)
        XCTAssertTrue(letters.hasBoth)
    }

    func test_phonebook_railLetters_areTheUnionOfBothGroups_inRailOrder() {
        let letters = PhonebookLetters([
            contact("Zoé", onMeeshy: false), contact("Marc", onMeeshy: true), contact("42 Taxi", onMeeshy: false),
            contact("Ali", onMeeshy: false)
        ], locale: french)
        XCTAssertEqual(letters.filled, ["A", "M", "Z", "#"])
    }

    func test_phonebook_aLetter_leadsToTheFirstGroupThatHoldsIt() {
        let letters = PhonebookLetters([
            contact("Ali", onMeeshy: true), contact("Anouk", onMeeshy: false), contact("Zoé", onMeeshy: false)
        ], locale: french)
        XCTAssertEqual(letters.anchor(for: "A"), AlphabetIndex.anchor("A", in: PhonebookLetters.onMeeshyScope))
        XCTAssertEqual(letters.anchor(for: "Z"), AlphabetIndex.anchor("Z", in: PhonebookLetters.toInviteScope))
        XCTAssertNil(letters.anchor(for: "M"))
    }

    func test_phonebook_oneGroupOnly_hasNoSectionTitle() {
        let letters = PhonebookLetters([contact("Ali", onMeeshy: true), contact("Zoé", onMeeshy: true)], locale: french)
        XCTAssertFalse(letters.hasBoth)
        XCTAssertTrue(letters.toInvite.isEmpty)
    }

    func test_phonebook_searching_isAnyTypedQuery() {
        let viewModel = PhonebookViewModel(
            directoryService: MockContactDirectoryService(),
            contactSync: MockContactSyncService(),
            userService: MockUserService(),
            conversationCreator: MockConversationCreator(),
            currentUserId: "me",
            searchDebounce: .zero
        )
        XCTAssertFalse(viewModel.isSearching)
        viewModel.searchQuery = "   "
        XCTAssertFalse(viewModel.isSearching, "des blancs ne cherchent rien")
        XCTAssertNotNil(viewModel.letters)
        viewModel.searchQuery = "a"
        XCTAssertTrue(viewModel.isSearching)
        XCTAssertNil(viewModel.letters, "dès la première lettre, la liste perd ses lettres et son index")
        viewModel.searchQuery = ""
        XCTAssertNotNil(viewModel.letters, "effacer la recherche rend les lettres")
    }

    func test_phonebook_syncLivesInTheSheetHeader_asAGlassButton_andTheListHasItsIndex() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/PhonebookListView.swift"))
        XCTAssertTrue(source.contains("ToolbarItem(placement: .primaryAction) { syncButton }"), "E1 : dans l'en-tête de la feuille")
        XCTAssertTrue(source.contains("MeeshyGlassButton("), "… un bouton de verre du kit")
        XCTAssertTrue(source.contains("size: .s40"), "… de 40")
        XCTAssertTrue(source.contains("\"arrow.triangle.2.circlepath\""), "… aux flèches circulaires")
        XCTAssertEqual(source.components(separatedBy: "syncButton").count - 1, 2,
                       "déclaré une fois, posé une fois : il a quitté la rangée de la recherche")
        XCTAssertTrue(source.contains("offerPhoneThenSearch"), "il passe toujours par l'offre du numéro")
        XCTAssertTrue(source.contains("AlphabetIndexRail("), "E2 : l'index du carnet")
    }

    // MARK: - Les mots

    func test_spoken_saysOtherForHash_theLetterOtherwise() {
        XCTAssertEqual(AlphabetIndexCopy.spoken("B"), "B")
        XCTAssertFalse(AlphabetIndexCopy.spoken(AlphabetIndex.other).isEmpty)
        XCTAssertNotEqual(AlphabetIndexCopy.spoken(AlphabetIndex.other), AlphabetIndex.other)
    }
}
