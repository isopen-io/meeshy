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
        statuses: [String: FriendshipStatus] = [:],
        pendingReceived: [String: String] = [:]
    ) -> FriendsSections {
        FriendsSections.resolve(
            received: received, friends: friends, sent: sent, suggestions: suggestions, isHydrated: isHydrated,
            status: { statuses[$0] ?? .none },
            pendingReceived: { pendingReceived[$0] }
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

    // MARK: - Un ordre qui ne change pas d'une ouverture à l'autre (#22109)

    private func named(_ id: String, _ name: String, online: Bool? = nil, lastActiveAt: Date? = nil) -> FriendRequestUser {
        FriendRequestUser(id: id, username: id, displayName: name, isOnline: online, lastActiveAt: lastActiveAt)
    }

    private func accepted(_ id: String, with friend: FriendRequestUser) -> FriendRequest {
        FriendRequest(id: id, senderId: friend.id, receiverId: "me", status: "accepted", sender: friend, createdAt: Date(timeIntervalSince1970: 0))
    }

    private func dated(_ id: String, from sender: String, to receiver: String, at seconds: TimeInterval) -> FriendRequest {
        FriendRequest(id: id, senderId: sender, receiverId: receiver, status: "pending", createdAt: Date(timeIntervalSince1970: seconds))
    }

    /// Hors ligne et sans `lastActiveAt` (le cas de tout Ami, dont la présence est binaire), l'ordre
    /// suivait celui d'un dictionnaire, tiré au sort à chaque lancement de l'app.
    func test_aggregate_offlineFriendsWithoutActivity_keepTheSameOrder_whateverTheServedOrder() {
        let served = [
            accepted("q1", with: named("z", "Zoé")),
            accepted("q2", with: named("b", "bruno")),
            accepted("q3", with: named("l2", "Léa")),
            accepted("q4", with: named("l1", "Léa")),
            accepted("q5", with: named("a10", "alice 10")),
            accepted("q6", with: named("a9", "alice 9"))
        ]
        let permutations = [served, Array(served.reversed()), Array(served[3...] + served[..<3]), [served[2], served[5], served[0], served[4], served[1], served[3]]]

        for permutation in permutations {
            XCTAssertEqual(
                FriendListAggregator.aggregate(received: permutation, currentUserId: "me").map(\.id),
                ["a9", "a10", "b", "l1", "l2", "z"]
            )
        }
    }

    func test_aggregate_onlineThenRecentActivity_comeBeforeTheName() {
        let served = [
            accepted("q1", with: named("a", "alice")),
            accepted("q2", with: named("b", "bruno", lastActiveAt: Date(timeIntervalSince1970: 100))),
            accepted("q3", with: named("c", "chloé", lastActiveAt: Date(timeIntervalSince1970: 200))),
            accepted("q4", with: named("z", "Zoé", online: true))
        ]

        XCTAssertEqual(FriendListAggregator.aggregate(received: served, currentUserId: "me").map(\.id), ["z", "c", "b", "a"])
    }

    func test_resolve_ordersRequestsByNewestFirst_thenById_whateverThePageOrder() {
        let received = [dated("r1", from: "alice", to: "me", at: 100), dated("r3", from: "bob", to: "me", at: 200), dated("r2", from: "chloe", to: "me", at: 200)]
        let sent = [dated("s1", from: "me", to: "dan", at: 10), dated("s2", from: "me", to: "eve", at: 30), dated("s0", from: "me", to: "fay", at: 30)]

        for (pageOfReceived, pageOfSent) in [(received, sent), (Array(received.reversed()), Array(sent.reversed()))] {
            let sections = resolve(received: pageOfReceived, sent: pageOfSent, isHydrated: false)
            XCTAssertEqual(sections.toAnswer.map(\.id), ["r2", "r3", "r1"])
            XCTAssertEqual(sections.pending.map(\.id), ["s0", "s2", "s1"])
        }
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

    /// D1 (#22468) : la montée de cercle d'un ami attend ma réponse — le chiffre du bouton Amis la compte, « À
    /// répondre » la montre, alors que son état dit déjà `.friend`.
    func test_resolve_circleRaiseFromAFriend_staysToAnswer() {
        let raise = FriendRequest(id: "raise-1", senderId: "alice", receiverId: "me", status: "pending",
                                  createdAt: Date(timeIntervalSince1970: 0), targetLevel: "CLOSE")
        let sections = resolve(received: [raise], friends: [friend("alice")],
                               statuses: ["alice": .friend], pendingReceived: ["alice": "raise-1"])

        XCTAssertEqual(sections.toAnswer.map(\.id), ["raise-1"])
        XCTAssertEqual(sections.friends.map(\.id), ["alice"])
    }

    /// Une demande déjà acceptée (servie avant la relecture) ne revient pas sous « À répondre » : l'état vivant ne
    /// la tient plus en attente.
    func test_resolve_acceptedRequestFromAFriend_leavesToAnswer() {
        let sections = resolve(received: [request("r1", from: "alice", to: "me")], statuses: ["alice": .friend])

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

    // MARK: - La ligne d'une demande, unique dans la vue Amis et dans Mes cercles (#22108)

    private func person(_ id: String, name: String) -> FriendRequestUser {
        FriendRequestUser(id: id, username: id, displayName: name)
    }

    private func levelRequest(_ level: String?, sender: FriendRequestUser? = nil, receiver: FriendRequestUser? = nil) -> FriendRequest {
        FriendRequest(
            id: "q1", senderId: "alice", receiverId: "bob", status: "pending",
            sender: sender, receiver: receiver, createdAt: Date(timeIntervalSince1970: 0), targetLevel: level
        )
    }

    func test_requestRow_received_offersDeclineThenAccept_andNamesTheSender() {
        let content = FriendRequestRowContent.make(
            request: levelRequest(nil, sender: person("alice", name: "Alice"), receiver: person("bob", name: "Bob")),
            direction: .received
        )

        XCTAssertEqual(content.actions, [.decline, .accept])
        XCTAssertEqual(content.personId, "alice")
        XCTAssertEqual(content.name, "Alice")
        XCTAssertEqual(content.username, "@alice")
    }

    func test_requestRow_receivedBlood_offersDeclineThenTheRitual_neverAccept() {
        let content = FriendRequestRowContent.make(request: levelRequest("BLOOD"), direction: .received)

        XCTAssertEqual(content.actions, [.decline, .ritual])
    }

    func test_requestRow_sent_offersCancelOnly_andNamesTheReceiver() {
        let content = FriendRequestRowContent.make(
            request: levelRequest(nil, sender: person("alice", name: "Alice"), receiver: person("bob", name: "Bob")),
            direction: .sent
        )

        XCTAssertEqual(content.actions, [.cancel])
        XCTAssertEqual(content.personId, "bob")
        XCTAssertEqual(content.name, "Bob")
    }

    /// Le rituel reste offert à qui a demandé le Sang : c'est le seul chemin vers ce niveau.
    func test_requestRow_sentBlood_keepsTheRitualBeforeCancel() {
        XCTAssertEqual(FriendRequestRowContent.make(request: levelRequest("BLOOD"), direction: .sent).actions, [.ritual, .cancel])
    }

    /// Aucune pastille « En attente » : le sous-titre de la section le dit, la ligne ne le redit pas.
    func test_requestRow_neverSaysPending_theSectionSaysIt() {
        for direction in [FriendRequestRowContent.Direction.received, .sent] {
            for level in [nil, "CLOSE", "BLOOD"] {
                let lines = FriendRequestRowContent.make(request: levelRequest(level), direction: direction).lines
                XCTAssertFalse(lines.contains(FriendsSections.pendingTitle), "\(direction) \(level ?? "ami")")
            }
        }
    }

    /// Une demande d'Ami n'ajoute aucune ligne de niveau ; une montée dit le cran visé.
    func test_requestRow_levelCaption_onlyForARaise() {
        XCTAssertNil(FriendRequestRowContent.make(request: levelRequest(nil), direction: .received).levelCaption)
        XCTAssertNil(FriendRequestRowContent.make(request: levelRequest(nil), direction: .sent).levelCaption)
        XCTAssertNotNil(FriendRequestRowContent.make(request: levelRequest("CLOSE"), direction: .received).levelCaption)
        XCTAssertNotNil(FriendRequestRowContent.make(request: levelRequest("CLOSE"), direction: .sent).levelCaption)
    }

    /// Le nom que je donne à la personne (carnet, renommage) passe avant son nom de profil, comme sur la ligne d'un ami.
    func test_requestRow_knownName_winsOverTheServedName() {
        let content = FriendRequestRowContent.make(
            request: levelRequest(nil, sender: person("alice", name: "Alice")), direction: .received, knownName: "Maman"
        )
        XCTAssertEqual(content.name, "Maman")
    }

    // MARK: - Une seule ligne de demande, plate, dans les deux écrans (#22108)

    private func source(_ path: String) throws -> String {
        let repo = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
        return AppSourceGuard.stripComments(try String(contentsOf: repo.appendingPathComponent(path), encoding: .utf8))
    }

    func test_requestRows_areFlat_withoutTheGlassNorThePendingPill() throws {
        let tab = try source("Meeshy/Features/Contacts/RequestsTab.swift")
        XCTAssertFalse(tab.contains("FriendsGlass"), "une demande est une ligne plate, comme un ami")
        XCTAssertFalse(tab.contains("contacts.requests.pending"), "la pastille « En attente » redisait le sous-titre")
        XCTAssertTrue(tab.contains("struct FriendRequestRow: View, Equatable"))
        XCTAssertTrue(tab.contains("circleUserId:"))
    }

    func test_friendsViewAndMyCircles_mountTheSameRequestRow() throws {
        let friends = try source("Meeshy/Features/Contacts/FriendsSectionList.swift")
        let circles = try source("Meeshy/Features/Contacts/CirclesTab.swift")
        let rows = try source("Meeshy/Features/Contacts/CircleRows.swift")
        let tab = try source("Meeshy/Features/Contacts/RequestsTab.swift")
        XCTAssertTrue(friends.contains("RequestsTab("), "la vue Amis monte ses demandes par `RequestsTab`")
        XCTAssertTrue(tab.contains("FriendRequestRow("), "… qui monte la ligne unique")
        XCTAssertTrue(circles.contains("FriendRequestRow("), "Mes cercles monte la même ligne")
        XCTAssertFalse(circles.contains("CircleRequestRow("))
        XCTAssertFalse(rows.contains("struct CircleRequestRow"), "plus de jumelle")
        XCTAssertTrue(friends.contains("LazyVStack(alignment: .leading, spacing: 0)"))
        XCTAssertFalse(friends.contains("form: .overline"), "« En attente » est un titre de section du kit")
    }
}
