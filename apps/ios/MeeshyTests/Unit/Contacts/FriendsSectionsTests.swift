import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Les sections de la vue Amis (#21317) : « À répondre », « Suggestions », « En attente », croisées avec
/// l'état VIVANT des relations que les événements `friend-request:*` tiennent à jour.
@MainActor
final class FriendsSectionsTests: XCTestCase {

    // MARK: - Factory

    private func request(_ id: String, from sender: String, to receiver: String) -> FriendRequest {
        FriendRequest(id: id, senderId: sender, receiverId: receiver, status: "pending", createdAt: Date(timeIntervalSince1970: 0))
    }

    private func suggestion(_ id: String) -> FriendSuggestion {
        FriendSuggestion(id: id, username: id, displayName: id, reasons: [.inYourContacts])
    }

    private func resolve(
        received: [FriendRequest] = [],
        sent: [FriendRequest] = [],
        suggestions: [FriendSuggestion] = [],
        isHydrated: Bool = true,
        statuses: [String: FriendshipStatus] = [:]
    ) -> FriendsSections {
        FriendsSections.resolve(
            received: received, sent: sent, suggestions: suggestions, isHydrated: isHydrated,
            status: { statuses[$0] ?? .none }
        )
    }

    // MARK: - Sections

    func test_resolve_nothingLoaded_isEmpty() {
        XCTAssertTrue(resolve().isEmpty)
    }

    func test_resolve_pendingRequestsAndSuggestions_fillTheThreeSectionsInOrder() {
        let sections = resolve(
            received: [request("r1", from: "alice", to: "me")],
            sent: [request("s1", from: "me", to: "bob")],
            suggestions: [suggestion("chloe")],
            statuses: ["alice": .pendingReceived(requestId: "r1"), "bob": .pendingSent(requestId: "s1")]
        )

        XCTAssertEqual(sections.toAnswer.map(\.id), ["r1"])
        XCTAssertEqual(sections.suggestions.map(\.id), ["chloe"])
        XCTAssertEqual(sections.pending.map(\.id), ["s1"])
        XCTAssertFalse(sections.isEmpty)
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
        XCTAssertEqual(threeSections().filled, [.toAnswer, .suggestions, .pending])
        XCTAssertEqual(resolve(suggestions: [suggestion("chloe")]).filled, [.suggestions])
        XCTAssertEqual(resolve().filled, [])
    }

    func test_count_isTheSectionHeaderCount_suggestionsHaveNone() {
        let sections = threeSections()
        XCTAssertEqual(sections.count(of: .toAnswer), 2)
        XCTAssertNil(sections.count(of: .suggestions))
        XCTAssertEqual(sections.count(of: .pending), 1)
    }

    func test_rail_threeSections_allFirstThenOneChipPerSection_tilesUnderAllOnly() {
        let rail = MeeshySectionRail(filled: threeSections().filled, requested: .all)

        XCTAssertEqual(rail.items, [.all, .section(.toAnswer), .section(.suggestions), .section(.pending)])
        XCTAssertTrue(rail.showsAllOnlyContent, "les tuiles « Mon réseau » paraissent sous « Tout »")

        let onlyPending = MeeshySectionRail(filled: threeSections().filled, requested: .section(.pending))
        XCTAssertEqual(onlyPending.visibleSections, [.pending])
        XCTAssertFalse(onlyPending.showsAllOnlyContent, "sous une puce, pas de tuiles")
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
        XCTAssertEqual(FriendsSection.allCases.map(\.rawValue), ["to-answer", "suggestions", "pending"])
    }

    // MARK: - Les tuiles « Mon réseau »

    func test_networkTiles_areFriendsCirclesPhonebook_inThatOrder() {
        XCTAssertEqual(FriendsNetworkDoor.allCases, [.friends, .circles, .phonebook])
        XCTAssertEqual(FriendsNetworkDoor.allCases.map(\.rawValue), ["friends", "circles", "phonebook"])
        XCTAssertTrue(FriendsNetworkDoor.allCases.allSatisfy { !$0.title.isEmpty })
    }
}
