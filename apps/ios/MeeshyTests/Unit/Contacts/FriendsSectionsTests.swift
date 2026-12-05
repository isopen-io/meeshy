import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Les sections de la vue Amis (#21317) : « À répondre », « Amis » (avec « En attente » dedans),
/// « Suggestions », croisées avec l'état VIVANT des relations que les événements `friend-request:*` tiennent
/// à jour ; et la puce que la vue pose à son ouverture.
@MainActor
final class FriendsSectionsTests: XCTestCase {

    // MARK: - Factory

    private func request(_ id: String, from sender: String, to receiver: String) -> FriendRequest {
        FriendRequest(id: id, senderId: sender, receiverId: receiver, status: "pending", createdAt: Date(timeIntervalSince1970: 0))
    }

    private func suggestion(_ id: String) -> FriendSuggestion {
        FriendSuggestion(id: id, username: id, displayName: id, reasons: [.inYourContacts])
    }

    private func friend(_ id: String) -> FriendRequestUser {
        FriendRequestUser(id: id, username: id, displayName: id)
    }

    private func resolve(
        received: [FriendRequest] = [],
        friends: [FriendRequestUser] = [],
        sent: [FriendRequest] = [],
        suggestions: [FriendSuggestion] = [],
        isHydrated: Bool = true,
        statuses: [String: FriendshipStatus] = [:]
    ) -> FriendsSections {
        FriendsSections.resolve(
            received: received, friends: friends, sent: sent, suggestions: suggestions, isHydrated: isHydrated,
            status: { statuses[$0] ?? .none }
        )
    }

    // MARK: - Sections

    func test_resolve_nothingLoaded_isEmpty() {
        XCTAssertTrue(resolve().isEmpty)
    }

    func test_resolve_requestsFriendsAndSuggestions_fillTheThreeSectionsInOrder() {
        let sections = resolve(
            received: [request("r1", from: "alice", to: "me")],
            friends: [friend("eve")],
            sent: [request("s1", from: "me", to: "bob")],
            suggestions: [suggestion("chloe")],
            statuses: ["alice": .pendingReceived(requestId: "r1"), "bob": .pendingSent(requestId: "s1"), "eve": .friend]
        )

        XCTAssertEqual(sections.toAnswer.map(\.id), ["r1"])
        XCTAssertEqual(sections.friends.map(\.id), ["eve"])
        XCTAssertEqual(sections.pending.map(\.id), ["s1"])
        XCTAssertEqual(sections.suggestions.map(\.id), ["chloe"])
        XCTAssertEqual(sections.filled, [.toAnswer, .friends, .suggestions])
        XCTAssertFalse(sections.isEmpty)
    }

    // MARK: - « En attente », dans la section Amis

    /// Les demandes envoyées ne sont plus une section : seules, elles suffisent à dessiner « Amis ».
    func test_pendingOnly_fillsTheFriendsSection_withoutAPendingSection() {
        let sections = resolve(sent: [request("s1", from: "me", to: "bob")], statuses: ["bob": .pendingSent(requestId: "s1")])

        XCTAssertEqual(sections.filled, [.friends])
        XCTAssertFalse(sections.isEmpty(of: .friends))
        XCTAssertEqual(sections.pending.map(\.id), ["s1"])
    }

    /// La puce Amis compte les amis seuls ; « En attente » porte son propre compte, sous son sous-titre.
    func test_friendsCount_countsFriendsOnly_pendingKeepsItsOwn() {
        let sections = resolve(
            friends: [friend("eve"), friend("dan")],
            sent: [request("s1", from: "me", to: "bob")],
            statuses: ["bob": .pendingSent(requestId: "s1")]
        )

        XCTAssertEqual(sections.count(of: .friends), 2)
        XCTAssertEqual(sections.pending.count, 1)
        XCTAssertFalse(FriendsSections.pendingTitle.isEmpty)
    }

    func test_friendsCount_noFriendsButPending_hasNoCount() {
        let sections = resolve(sent: [request("s1", from: "me", to: "bob")], statuses: ["bob": .pendingSent(requestId: "s1")])

        XCTAssertNil(sections.count(of: .friends))
    }

    func test_suggestedPersonAlreadyAFriend_isNotProposed() {
        let sections = resolve(friends: [friend("eve")], suggestions: [suggestion("eve"), suggestion("chloe")])

        XCTAssertEqual(sections.suggestions.map(\.id), ["chloe"])
    }

    // MARK: - Temps réel

    func test_resolve_receivedRequestCancelledByItsSender_leavesToAnswer() {
        let sections = resolve(received: [request("r1", from: "alice", to: "me")], statuses: [:])

        XCTAssertTrue(sections.toAnswer.isEmpty)
    }

    func test_resolve_sentRequestRejectedOrAccepted_leavesPending() {
        let rejected = resolve(sent: [request("s1", from: "me", to: "bob")], statuses: [:])
        let accepted = resolve(sent: [request("s1", from: "me", to: "bob")], statuses: ["bob": .friend])

        XCTAssertTrue(rejected.pending.isEmpty)
        XCTAssertTrue(accepted.pending.isEmpty)
    }

    func test_resolve_relationsNotHydratedYet_trustsTheLoadedLists() {
        let sections = resolve(
            received: [request("r1", from: "alice", to: "me")],
            sent: [request("s1", from: "me", to: "bob")],
            isHydrated: false
        )

        XCTAssertEqual(sections.toAnswer.map(\.id), ["r1"])
        XCTAssertEqual(sections.pending.map(\.id), ["s1"])
    }

    // MARK: - Suggestions

    func test_resolve_suggestedPersonAlreadyInARequestSection_isNotProposedTwice() {
        let sections = resolve(
            received: [request("r1", from: "alice", to: "me")],
            sent: [request("s1", from: "me", to: "bob")],
            suggestions: [suggestion("alice"), suggestion("bob"), suggestion("chloe")],
            statuses: ["alice": .pendingReceived(requestId: "r1"), "bob": .pendingSent(requestId: "s1")]
        )

        XCTAssertEqual(sections.suggestions.map(\.id), ["chloe"])
    }

    func test_resolve_suggestedPersonBecomeAFriend_leavesTheSuggestions() {
        let sections = resolve(suggestions: [suggestion("alice"), suggestion("bob")], statuses: ["alice": .friend])

        XCTAssertEqual(sections.suggestions.map(\.id), ["bob"])
    }

    /// « Ajouter » vient d'être touché : la personne reste dans les suggestions, où sa ligne dit « En attente »,
    /// tant que la demande n'est pas dans la liste envoyée.
    func test_resolve_suggestedPersonJustAdded_staysWithItsPendingChip() {
        let sections = resolve(suggestions: [suggestion("alice")], statuses: ["alice": .pendingSent(requestId: "cmid")])

        XCTAssertEqual(sections.suggestions.map(\.id), ["alice"])
    }

    // MARK: - Relecture

    func test_shouldReloadReceived_onlyWhenARequestArrived() {
        XCTAssertTrue(FriendsSections.shouldReloadReceived(livePendingCount: 3, shownCount: 2))
        XCTAssertFalse(FriendsSections.shouldReloadReceived(livePendingCount: 2, shownCount: 2))
        XCTAssertFalse(FriendsSections.shouldReloadReceived(livePendingCount: 1, shownCount: 2))
    }

    // MARK: - Les anciens liens

    func test_panel_onlyTheBlockedLinkOpensASheet() {
        XCTAssertEqual(FriendsPanel(initialTab: .blocked), .blocked)
        XCTAssertNil(FriendsPanel(initialTab: .requests))
        XCTAssertNil(FriendsPanel(initialTab: .discover))
    }

    // MARK: - Le rail de sections (planche des vues complexes)

    private func threeSections() -> FriendsSections {
        resolve(
            received: [request("r1", from: "alice", to: "me"), request("r2", from: "dan", to: "me")],
            friends: [friend("eve")],
            sent: [request("s1", from: "me", to: "bob")],
            suggestions: [suggestion("chloe")],
            statuses: [
                "alice": .pendingReceived(requestId: "r1"),
                "dan": .pendingReceived(requestId: "r2"),
                "bob": .pendingSent(requestId: "s1")
            ]
        )
    }

    func test_filled_followsTheListOrder_andSkipsEmptySections() {
        XCTAssertEqual(threeSections().filled, [.toAnswer, .friends, .suggestions])
        XCTAssertEqual(resolve(suggestions: [suggestion("chloe")]).filled, [.suggestions])
        XCTAssertEqual(resolve().filled, [])
    }

    func test_count_isTheSectionHeaderCount_suggestionsHaveNone() {
        let sections = threeSections()
        XCTAssertEqual(sections.count(of: .toAnswer), 2)
        XCTAssertEqual(sections.count(of: .friends), 1)
        XCTAssertNil(sections.count(of: .suggestions))
    }

    func test_rail_threeSections_allFirstThenOneChipPerSection_noPendingChip() {
        let rail = MeeshySectionRail(filled: threeSections().filled, requested: .all)

        XCTAssertEqual(rail.items, [.all, .section(.toAnswer), .section(.friends), .section(.suggestions)])

        let onlyFriends = MeeshySectionRail(filled: threeSections().filled, requested: .section(.friends))
        XCTAssertEqual(onlyFriends.visibleSections, [.friends], "« En attente » se dessine sous la puce Amis")
    }

    func test_rail_lessThanThreeSections_noRail() {
        let sections = resolve(suggestions: [suggestion("chloe")], statuses: [:])
        XCTAssertFalse(MeeshySectionRail(filled: sections.filled, requested: .all).showsRail)
    }

    /// Je réponds à la dernière demande sous « À répondre » : la section se vide, la sélection revient à « Tout ».
    func test_rail_answeringTheLastRequest_bringsTheSelectionBackToAll() {
        let afterAnswer = resolve(
            sent: [request("s1", from: "me", to: "bob"), request("s2", from: "me", to: "eve")],
            suggestions: [suggestion("chloe")],
            statuses: ["bob": .pendingSent(requestId: "s1"), "eve": .pendingSent(requestId: "s2")]
        )
        XCTAssertEqual(
            MeeshySectionRail<FriendsSection>.kept(requested: .section(.toAnswer), filled: afterAnswer.filled, isSearching: false),
            .all
        )
    }

    func test_sectionRawValues_nameTheAccessibilityIdentifiers() {
        XCTAssertEqual(FriendsSection.allCases.map(\.rawValue), ["to-answer", "friends", "suggestions"])
    }

    // MARK: - La puce d'ouverture : « Amis »

    func test_opening_friendsFilledAndRailPosed_isFriends() {
        XCTAssertEqual(
            FriendsSections.openingSelection(filled: threeSections().filled, isSearching: false, isLoaded: false),
            .section(.friends)
        )
    }

    /// Le cache n'a rendu que deux sections : pas encore de rail, la puce d'ouverture attend.
    func test_opening_whileLoadingWithoutRail_waits() {
        XCTAssertNil(FriendsSections.openingSelection(filled: [.friends, .suggestions], isSearching: false, isLoaded: false))
        XCTAssertNil(FriendsSections.openingSelection(filled: [], isSearching: false, isLoaded: false))
    }

    func test_opening_loadedWithoutFriends_isAll() {
        XCTAssertEqual(FriendsSections.openingSelection(filled: [.toAnswer, .suggestions], isSearching: false, isLoaded: true), .all)
        XCTAssertEqual(FriendsSections.openingSelection(filled: [], isSearching: false, isLoaded: true), .all)
    }

    func test_opening_duringASearch_waits() {
        XCTAssertNil(FriendsSections.openingSelection(filled: threeSections().filled, isSearching: true, isLoaded: true))
    }

    /// Le scénario de la vue : tant que la puce d'ouverture n'est pas posée, `kept` garde « Tout » ; dès que
    /// les trois sections sont là, « Amis » se pose et survit aux relectures qui gardent sa section.
    func test_opening_survivesTheLoading_onceApplied() {
        var selection: MeeshySectionRailItem<FriendsSection> = .all
        var settled = false
        func settle(_ filled: [FriendsSection], loaded: Bool) {
            if !settled, let opening = FriendsSections.openingSelection(filled: filled, isSearching: false, isLoaded: loaded) {
                selection = opening
                settled = true
                return
            }
            selection = MeeshySectionRail<FriendsSection>.kept(requested: selection, filled: filled, isSearching: false)
        }

        settle([.friends], loaded: false)
        XCTAssertEqual(selection, .all)
        settle([.toAnswer, .friends, .suggestions], loaded: false)
        XCTAssertEqual(selection, .section(.friends))
        settle([.toAnswer, .friends, .suggestions], loaded: true)
        XCTAssertEqual(selection, .section(.friends), "la fin du chargement ne défait pas la puce d'ouverture")
    }
}
