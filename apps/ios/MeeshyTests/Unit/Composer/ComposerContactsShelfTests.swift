import XCTest
import SwiftUI
import Contacts
import MeeshySDK
@testable import Meeshy

/// **L'onglet Contact de l'écran P5** (#22494) : puces Récents · Amis · Contacts
/// en haut, poignée par lettre à droite, et un ami partagé part comme une carte
/// qui ne porte que son nom de profil et son adresse Meeshy.
@MainActor
final class ComposerContactsShelfTests: XCTestCase {

    // MARK: - Puces

    func test_available_withRecentsAndFriends_servesThePlancheOrder() {
        XCTAssertEqual(ComposerContactsFilter.available(hasRecents: true, friendsOffered: true),
                       [.recents, .friends, .contacts])
    }

    func test_available_withoutRecents_dropsTheRecentsChip() {
        XCTAssertEqual(ComposerContactsFilter.available(hasRecents: false, friendsOffered: true), [.friends, .contacts])
    }

    func test_available_forAGuest_offersNoFriendsChip() {
        XCTAssertEqual(ComposerContactsFilter.available(hasRecents: false, friendsOffered: false), [.contacts])
    }

    func test_shown_noChoice_opensOnTheFirstServedChip() {
        XCTAssertEqual(ComposerContactsFilter.shown(chosen: nil, among: [.friends, .contacts]), .friends)
    }

    func test_shown_choiceNoLongerServed_fallsBackToTheFirst() {
        XCTAssertEqual(ComposerContactsFilter.shown(chosen: .recents, among: [.friends, .contacts]), .friends)
    }

    func test_shown_servedChoice_isKept() {
        XCTAssertEqual(ComposerContactsFilter.shown(chosen: .contacts, among: [.recents, .friends, .contacts]), .contacts)
    }

    func test_wiring_filters_selectTheShownChip_andTapChoosesIt() {
        var chosen: ComposerContactsFilter?
        let wiring = ComposerContactsWiring(filter: nil, onFilter: { chosen = $0 },
                                            available: [.recents, .friends, .contacts], recentIds: ["a"])
        let filters = wiring.filters
        XCTAssertEqual(filters.chips.map(\.id), ["recents", "friends", "contacts"])
        XCTAssertEqual(filters.selection, [ComposerContactsFilter.recents.chipId])
        filters.onChange(filters.selection, ComposerContactsFilter.friends.chipId)
        XCTAssertEqual(chosen, .friends)
    }

    func test_bar_withoutTheContactDoor_servesNothing() {
        var selection = ComposerDrawerSelection()
        let binding = Binding(get: { selection }, set: { selection = $0 })
        XCTAssertNil(ComposerContactsWiring.bar(offer: offer(contact: false), selection: binding, isGuest: false))
    }

    func test_bar_readsTheRecentIdsTakenAtPanelOpening() {
        var selection = ComposerDrawerSelection()
        selection.recents = ComposerRecentsSnapshot(contactIds: ["c1"], contactsGranted: true)
        let binding = Binding(get: { selection }, set: { selection = $0 })
        let wiring = ComposerContactsWiring.bar(offer: offer(contact: true), selection: binding, isGuest: false)
        XCTAssertEqual(wiring?.available, [.recents, .friends, .contacts])
        XCTAssertEqual(wiring?.recentIds, ["c1"])
        wiring?.onFilter(.contacts)
        XCTAssertEqual(selection.contactsFilter, .contacts)
    }

    // MARK: - Cercles et recherche (#26246)

    func test_circles_onlyThoseWithSomeone_closestFirst_withoutFriend() {
        XCTAssertEqual(ComposerContactsFilter.circles(of: [.close, nil, .friend, .blood, .close]), [.blood, .close])
        XCTAssertEqual(ComposerContactsFilter.circles(of: [.friend, .friend, nil]), [])
    }

    func test_available_circlesComeAfterContacts_neverForAGuest() {
        XCTAssertEqual(ComposerContactsFilter.available(hasRecents: true, friendsOffered: true, circles: [.blood, .close]),
                       [.recents, .friends, .contacts, .circle(.blood), .circle(.close)])
        XCTAssertEqual(ComposerContactsFilter.available(hasRecents: false, friendsOffered: false, circles: [.close]), [.contacts])
    }

    func test_shown_circleThatEmptied_fallsBackToTheFirst() {
        XCTAssertEqual(ComposerContactsFilter.shown(chosen: .circle(.close), among: [.friends, .contacts]), .friends)
    }

    func test_query_ignoresAccentsAndCase_andNeedsEveryWord() {
        let query = ComposerContactQuery("eMi dup")
        XCTAssertTrue(query.matches(["Émilie Dupont", nil]))
        XCTAssertTrue(query.matches(["Émilie", "dupont@exemple.fr"]))
        XCTAssertFalse(query.matches(["Émilie Martin", nil]))
    }

    func test_query_blank_keepsEveryone() {
        XCTAssertTrue(ComposerContactQuery("  ").isEmpty)
        XCTAssertTrue(ComposerContactQuery("  ").matches([nil]))
    }

    // MARK: - Poignée par lettre

    func test_letter_foldsAccentsAndCase() {
        XCTAssertEqual(ComposerContactLetters.letter(of: "émile"), "E")
        XCTAssertEqual(ComposerContactLetters.letter(of: "  zoé"), "Z")
    }

    func test_letter_nonLatinStart_goesUnderHash() {
        XCTAssertEqual(ComposerContactLetters.letter(of: "123 Taxi"), "#")
        XCTAssertEqual(ComposerContactLetters.letter(of: "😀 Fan"), "#")
        XCTAssertEqual(ComposerContactLetters.letter(of: ""), "#")
    }

    func test_marks_oneByLetter_inListOrder_targetingTheFirstEntry() {
        let marks = ComposerContactLetters.marks(for: [("1", "Ana"), ("2", "Awa"), ("3", "Bintou"), ("4", "émile"), ("5", "Emma")])
        XCTAssertEqual(marks.map(\.letter), ["A", "B", "E"])
        XCTAssertEqual(marks.map(\.targetId), ["1", "3", "4"])
    }

    func test_index_computedOnce_givesEachRowItsLetterAndRank() {
        let index = ComposerContactIndex([("1", "Ana"), ("2", "Bintou"), ("3", "émile")])
        XCTAssertEqual(index.marks.map(\.letter), ["A", "B", "E"])
        XCTAssertEqual(index.letter(of: "3"), "E")
        XCTAssertEqual(index.rank(of: "2"), 1)
        XCTAssertNil(index.rank(of: "absent"))
    }

    /// Décision 12 : le curseur suit la PREMIÈRE rangée visible, jamais le dernier repère tiré.
    func test_visibleTop_followsTheFirstVisibleRow() {
        var top = ComposerContactVisibleTop()
        XCTAssertTrue(top.appear("s1", rank: 40))
        XCTAssertTrue(top.appear("r9", rank: 38))
        XCTAssertFalse(top.appear("s2", rank: 41))
        XCTAssertEqual(top.topId, "r9")
    }

    func test_visibleTop_topRowScrolledAway_handsOverToTheNextVisible() {
        var top = ComposerContactVisibleTop()
        top.appear("a", rank: 0)
        top.appear("b", rank: 1)
        XCTAssertTrue(top.disappear("a"))
        XCTAssertEqual(top.topId, "b")
        XCTAssertFalse(top.disappear("absent"))
    }

    /// Une pile paresseuse garde des rangées déjà passées au-dessus : la visibilité se lit par la géométrie.
    func test_reachesList_rowScrolledAboveTheTop_doesNotCount() {
        XCTAssertFalse(ComposerContactVisibleTop.reachesList(rowMaxY: -20))
        XCTAssertFalse(ComposerContactVisibleTop.reachesList(rowMaxY: 0.5))
        XCTAssertTrue(ComposerContactVisibleTop.reachesList(rowMaxY: 30))
    }

    func test_panelMarks_currentIsTheLetterOfTheFirstVisibleRow_readByVoiceOver() {
        let index = ComposerContactIndex([("1", "Ana"), ("2", "Bintou"), ("3", "Chloé")])
        var top = ComposerContactVisibleTop()
        top.appear("2", rank: 1)
        top.appear("3", rank: 2)
        let marks = ComposerContactLetters.panelMarks(index.marks, current: index.letter(of: top.topId),
                                                      label: "Défiler par lettre") { _ in }
        XCTAssertEqual(marks.current, "B")
    }

    /// Un balayage VoiceOver passe d'une lettre à la suivante depuis celle que la liste montre — jamais retour à A.
    func test_voiceOverStep_fromTheShownLetter_movesOneLetterAtATime() {
        var jumped: [String] = []
        let index = ComposerContactIndex([("1", "Ana"), ("2", "Bintou"), ("3", "Chloé")])
        let marks = ComposerContactLetters.panelMarks(index.marks, current: "B", label: "Défiler par lettre") { jumped.append($0) }
        XCTAssertEqual(marks.stepped(forward: true)?.id, "C")
        XCTAssertEqual(marks.stepped(forward: false)?.id, "A")
        if let next = marks.stepped(forward: true) { marks.onJump(next) }
        XCTAssertEqual(jumped, ["3"])
    }

    // MARK: - États des listes

    func test_phase_nothingReadYet_isLoading() {
        XCTAssertEqual(ComposerListPhase.of(count: nil, settled: false, confirmed: false), .loading)
    }

    func test_phase_emptyCacheWhileTheNetworkAnswers_isLoading_notEmpty() {
        XCTAssertEqual(ComposerListPhase.of(count: 0, settled: false, confirmed: false), .loading)
    }

    func test_phase_emptyAndConfirmedByTheServer_isEmpty() {
        XCTAssertEqual(ComposerListPhase.of(count: 0, settled: true, confirmed: true), .empty)
    }

    func test_phase_emptyAfterAFailedRead_isUnreachable_notEmpty() {
        XCTAssertEqual(ComposerListPhase.of(count: 0, settled: true, confirmed: false), .unreachable)
    }

    func test_phase_cachedRows_areShownEvenIfTheNetworkFailed() {
        XCTAssertEqual(ComposerListPhase.of(count: 3, settled: true, confirmed: false), .list)
        XCTAssertEqual(ComposerListPhase.of(count: 3, settled: false, confirmed: false), .list)
    }

    func test_recents_unreadablePhonebook_isNotTheEmptyPhonebook() {
        XCTAssertEqual(ComposerRecentsLoad(read: nil), .unreadable)
    }

    func test_recents_sharedCardsNoLongerInThePhonebook_areGone() {
        XCTAssertEqual(ComposerRecentsLoad(read: []), .gone)
        let row = ComposerContactRow(id: "c", name: "Awa", detail: nil)
        XCTAssertEqual(ComposerRecentsLoad(read: [row]), .rows([row]))
    }

    // MARK: - Amis

    func test_friends_sortedByShownName_selfExcluded() {
        let rows = ComposerFriendRows.served([
            FriendRequestUser(id: "me", username: "moi", displayName: "Moi"),
            FriendRequestUser(id: "z", username: "zoe", displayName: "Zoé"),
            FriendRequestUser(id: "a", username: "awa", displayName: "Awa"),
            FriendRequestUser(id: "k", username: "kofi", displayName: "Kofi", contactName: "Bébé")
        ], me: "me")
        XCTAssertEqual(rows.map(\.id), ["a", "k", "z"])
    }

    func test_friendCard_carriesTheProfileNameAndLink_neverThePersonalName() throws {
        let friend = FriendRequestUser(id: "k", username: "kofi", displayName: "Kofi Mensah", contactName: "Bébé")
        let card = try XCTUnwrap(ComposerFriendCard.contact(for: friend))
        XCTAssertEqual(card.givenName, "Kofi Mensah")
        XCTAssertEqual(card.urlAddresses.map { $0.value as String }, ["https://meeshy.me/@kofi"])
        XCTAssertTrue(card.phoneNumbers.isEmpty)
        XCTAssertTrue(card.emailAddresses.isEmpty)
    }

    func test_friendCard_exportsAsAVCardNamedAfterTheFriend() throws {
        let card = try XCTUnwrap(ComposerFriendCard.contact(for: FriendRequestUser(id: "k", username: "kofi", displayName: "Kofi")))
        let export = try XCTUnwrap(ContactCardExporter.export(card))
        let text = try XCTUnwrap(String(data: export.data, encoding: .utf8))
        XCTAssertTrue(text.contains("Kofi"))
        XCTAssertTrue(text.contains("meeshy.me/@kofi"))
    }

    func test_friendCard_withoutUsername_isNotOffered() {
        XCTAssertNil(ComposerFriendCard.contact(for: FriendRequestUser(id: "x", username: "  ", displayName: "X")))
    }

    // MARK: - La rangée de puces de chaque onglet est la sienne

    /// Les cellules de puce sont `Equatable` sur leur apparence seule : une rangée partagée entre onglets
    /// gardait, pour une puce de même identifiant et de même titre (« Contacts » de Récents et de Contact),
    /// le relais de l'onglet précédent — toucher « Contacts » dans Contact filtrait Récents (recette #22494).
    func test_kitFilterRow_isIdentifiedByItsTab() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyAddPanel.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        let row = try XCTUnwrap(source.range(of: "private var filterRow"))
        let end = try XCTUnwrap(source.range(of: "private var", range: row.upperBound..<source.endIndex))
        XCTAssertTrue(source[row.upperBound..<end.lowerBound].contains(".id(tab)"))
    }

    private func offer(contact: Bool) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(photoLibrary: false, recentMediaStrip: false, file: false, sources: false, contact: contact,
                                poll: false, location: false, emoji: false, sticker: false)
    }
}
