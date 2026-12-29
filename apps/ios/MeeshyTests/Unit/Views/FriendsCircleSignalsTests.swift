import XCTest
import MeeshySDK
@testable import Meeshy

@MainActor
final class FriendsCircleSignalsTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_800_000_000)
    private static let languages = ["ar", "de", "en", "es", "fr", "it", "pt-BR"]

    private func facts(
        requests: [RelationLevel] = [],
        raises: [RelationLevel] = [],
        promotions: Int = 0
    ) -> FriendsCircleSignalFacts {
        FriendsCircleSignalFacts(receivedRequestLevels: requests, eligibleRaiseLevels: raises,
                                 unreadAcquaintancePromotions: promotions)
    }

    private func request(_ id: String, from sender: String = "them", to receiver: String = "me",
                         status: String = "pending", level: String? = nil) -> FriendRequest {
        FriendRequest(id: id, senderId: sender, receiverId: receiver, status: status, createdAt: Self.now,
                      targetLevel: level)
    }

    // MARK: - La règle

    func test_levels_nothingToSignal_isEmpty() {
        XCTAssertEqual(FriendsCircleSignals.levels(facts()), [])
    }

    func test_levels_everySignal_goesFromBloodDownToAcquaintance() {
        let sut = FriendsCircleSignals.levels(facts(requests: [.friend, .blood], raises: [.close], promotions: 2))

        XCTAssertEqual(sut, [.blood, .close, .friend, .acquaintance])
    }

    func test_levels_sameLevelFromTwoReasons_isSaidOnce() {
        let sut = FriendsCircleSignals.levels(facts(requests: [.close, .close, .friend, .friend], raises: [.close, .blood]))

        XCTAssertEqual(sut, [.blood, .close, .friend])
    }

    func test_levels_bloodAndClose_comeFromARequestOrAnEligibleLink() {
        XCTAssertEqual(FriendsCircleSignals.levels(facts(requests: [.blood])), [.blood])
        XCTAssertEqual(FriendsCircleSignals.levels(facts(raises: [.blood])), [.blood])
        XCTAssertEqual(FriendsCircleSignals.levels(facts(requests: [.close])), [.close])
        XCTAssertEqual(FriendsCircleSignals.levels(facts(raises: [.close])), [.close])
    }

    func test_levels_friend_comesOnlyFromAReceivedRequest() {
        XCTAssertEqual(FriendsCircleSignals.levels(facts(requests: [.friend])), [.friend])
        XCTAssertEqual(FriendsCircleSignals.levels(facts(raises: [.friend])), [], "un lien éligible à Ami ne signale rien")
    }

    func test_levels_acquaintance_comesOnlyFromAnUnreadPromotion() {
        XCTAssertEqual(FriendsCircleSignals.levels(facts(promotions: 1)), [.acquaintance])
        XCTAssertEqual(FriendsCircleSignals.levels(facts(requests: [.acquaintance], raises: [.acquaintance])), [])
    }

    func test_levels_levelsOutsideTheFourCircles_areIgnored() {
        XCTAssertEqual(FriendsCircleSignals.levels(facts(requests: [.public, .community], raises: [.community])), [])
    }

    // MARK: - La rotation

    func test_shown_noLevel_showsNothing() {
        XCTAssertNil(FriendsCircleSignals.shown([], tick: 4))
    }

    func test_shown_oneLevel_neverChanges() {
        XCTAssertEqual(FriendsCircleSignals.shown([.close], tick: 0), .close)
        XCTAssertEqual(FriendsCircleSignals.shown([.close], tick: 7), .close)
    }

    func test_shown_severalLevels_turnInOrderAndComeBack() {
        let levels: [RelationLevel] = [.blood, .friend, .acquaintance]

        XCTAssertEqual((0...4).map { FriendsCircleSignals.shown(levels, tick: $0) },
                       [.blood, .friend, .acquaintance, .blood, .friend])
        XCTAssertEqual(FriendsCircleSignals.shown(levels, tick: -1), .blood)
    }

    func test_rotation_turnsEveryThreeSeconds() {
        XCTAssertEqual(FriendsCircleSignals.rotationSeconds, 3)
    }

    // MARK: - Les faits, depuis ce que la passerelle sert

    func test_facts_receivedRequests_giveTheirTargetLevel_friendWithoutOne() {
        let sut = FriendsCircleSignalFacts.make(
            received: [request("r1"), request("r2", level: "BLOOD"), request("r3", status: "accepted", level: "CLOSE")],
            sent: [], links: [], unreadPromotions: 0, now: Self.now
        )

        XCTAssertEqual(sut.receivedRequestLevels, [.friend, .blood])
    }

    func test_facts_eligibleLinks_giveTheLevelTheyOpen_exceptWhenIAlreadyAsked() {
        let open = RelationLink(userId: "open", effectiveLevel: .friend, grantedByMe: .friend, eligibleFor: .close)
        let asked = RelationLink(userId: "asked", effectiveLevel: .close, grantedByMe: .close, eligibleFor: .blood)
        let plain = RelationLink(userId: "plain", effectiveLevel: .friend, grantedByMe: .friend)
        XCTAssertEqual(open.raiseOffer(now: Self.now), .available(.close))
        XCTAssertEqual(asked.raiseOffer(now: Self.now), .available(.blood))

        let sut = FriendsCircleSignalFacts.make(
            received: [], sent: [request("s1", from: "me", to: "asked", level: "BLOOD")],
            links: [open, asked, plain], unreadPromotions: 3, now: Self.now
        )

        XCTAssertEqual(sut.eligibleRaiseLevels, [.close])
        XCTAssertEqual(sut.unreadAcquaintancePromotions, 3)
    }

    // MARK: - Le magasin

    func test_refresh_cachedThenFresh_endsOnTheFreshLevels() async {
        let sources = StubSources(cached: facts(requests: [.friend]), fresh: facts(requests: [.friend], raises: [.blood]))
        let sut = FriendsCircleSignalsStore(sources: sources)

        await sut.refresh()

        XCTAssertEqual(sut.levels, [.blood, .friend])
    }

    func test_refresh_networkFails_keepsWhatTheCacheSaid() async {
        let sources = StubSources(cached: facts(requests: [.close]), fresh: nil)
        let sut = FriendsCircleSignalsStore(sources: sources)

        await sut.refresh()

        XCTAssertEqual(sut.levels, [.close])
    }

    func test_refresh_networkFailsAfterAFreshRead_keepsTheLastFreshLevels() async {
        let sources = StubSources(cached: facts(), fresh: facts(promotions: 1))
        let sut = FriendsCircleSignalsStore(sources: sources)
        await sut.refresh()
        sources.fresh = nil

        await sut.refresh(.notifications)

        XCTAssertEqual(sut.levels, [.acquaintance])
    }

    // MARK: - Chaque raison ne relit que ce qu'elle a pu changer (#26653)

    func test_oneMoreNotification_readsThePromotions_andNeitherRequestsNorLinks() async {
        let sources = StubSources(cached: facts(), fresh: facts(requests: [.friend]))
        let sut = FriendsCircleSignalsStore(sources: sources, settle: .zero)
        await sut.refresh()
        sources.fresh = facts(requests: [.close], promotions: 1)

        await sut.refresh(.notifications)

        XCTAssertEqual(sources.freshReads, 1, "ni les demandes ni les liens ne se relisent")
        XCTAssertEqual(sources.promotionReads, 2)
        XCTAssertEqual(sut.levels, [.friend, .acquaintance], "ce qui n'est pas relu reste affiché")
    }

    func test_aRaisedLevel_readsTheCircles_andNoNotification() async {
        let sources = StubSources(cached: facts(), fresh: facts(promotions: 1))
        let sut = FriendsCircleSignalsStore(sources: sources, settle: .zero)
        await sut.refresh()
        sources.fresh = facts(raises: [.blood])

        await sut.refresh(.circles)

        XCTAssertEqual(sources.freshReads, 2)
        XCTAssertEqual(sources.promotionReads, 1)
        XCTAssertEqual(sut.levels, [.blood, .acquaintance])
    }

    /// Un lien devient éligible sans événement : la plus vieille lecture tenue garde un filet.
    func test_aNotificationLongAfterTheCirclesWereRead_readsThemToo() async {
        let now = LockBox(Self.now)
        let sources = StubSources(cached: facts(), fresh: facts())
        let sut = FriendsCircleSignalsStore(sources: sources, settle: .zero, clock: { now.value })
        await sut.refresh()
        now.mutate { $0 += FriendsCircleSignalsStore.circlesLifetime + 1 }
        sources.fresh = facts(raises: [.close])

        await sut.refresh(.notifications)

        XCTAssertEqual(sources.freshReads, 2)
        XCTAssertEqual(sut.levels, [.close])
    }

    func test_circlesThatCouldNotBeRead_areReadAgainByTheNextReason() async {
        let sources = StubSources(cached: facts(), fresh: nil)
        let sut = FriendsCircleSignalsStore(sources: sources, settle: .zero)
        await sut.refresh()
        sources.fresh = facts(requests: [.friend])

        await sut.refresh(.notifications)

        XCTAssertEqual(sut.levels, [.friend])
    }

    func test_refresh_aBurstOfReasons_readsOnce() async {
        let sources = StubSources(cached: facts(), fresh: facts(requests: [.friend]))
        let sut = FriendsCircleSignalsStore(sources: sources, settle: .milliseconds(100))

        async let first: Void = sut.refresh()
        async let second: Void = sut.refresh()
        async let third: Void = sut.refresh()
        _ = await (first, second, third)

        XCTAssertEqual(sources.freshReads, 1)
        XCTAssertEqual(sut.levels, [.friend])
    }

    // MARK: - Ce que le bouton lit (#26653)

    private func makeSources(viewerId: String?) -> (LiveFriendsCircleSignalSources, MockFriendService, MockNotificationListService) {
        let friends = MockFriendService()
        let relations = MockRelationsService()
        relations.linksResult = .success([])
        let notifications = MockNotificationListService()
        let empty: NotificationListResponse = JSONStub.decode("""
        {"success":true,"data":[],"pagination":null,"unreadCount":0}
        """)
        notifications.pages = [empty]
        let sut = LiveFriendsCircleSignalSources(friends: friends, relations: relations, notifications: notifications,
                                                 cachedReceived: ReceivedCircleRequests.none, viewerId: { viewerId })
        return (sut, friends, notifications)
    }

    private func served(_ requests: [FriendRequest]) -> Result<OffsetPaginatedAPIResponse<[FriendRequest]>, Error> {
        .success(OffsetPaginatedAPIResponse(success: true, data: requests, pagination: nil, error: nil))
    }

    func test_freshFacts_readsTheRequestsOnce_andKeepsMineOut() async {
        let (sut, friends, notifications) = makeSources(viewerId: "me")
        friends.allFriendRequestsResult = served([
            request("r1", level: "CLOSE"), request("s1", from: "me", to: "them", level: "BLOOD"),
        ])

        let facts = await sut.freshCircles()

        XCTAssertEqual(facts?.receivedRequestLevels, [.close], "ma propre demande ne me signale rien")
        XCTAssertEqual(friends.allFriendRequestsCallCount, 1)
        XCTAssertEqual(friends.receivedRequestsCallCount + friends.sentRequestsCallCount, 0)
        XCTAssertEqual(notifications.appels.count, 0, "les promotions ont leur propre lecture")
        let promotions = await sut.freshPromotions()
        XCTAssertEqual(promotions, 0)
        XCTAssertEqual(notifications.appels.count, 1)
    }

    func test_freshFacts_withoutKnowingWhoReads_asksForEachDirection() async {
        let (sut, friends, _) = makeSources(viewerId: nil)
        friends.receivedRequestsResult = served([request("r1", level: "CLOSE")])

        let facts = await sut.freshCircles()

        XCTAssertEqual(facts?.receivedRequestLevels, [.close])
        XCTAssertEqual(friends.allFriendRequestsCallCount, 0)
        XCTAssertEqual(friends.receivedRequestsCallCount + friends.sentRequestsCallCount, 2)
    }

    // MARK: - Ce que VoiceOver lit

    func test_accessibilityValue_saysEachCircleReasonAfterTheOtherSignals() {
        XCTAssertNil(FriendsHeaderButton.accessibilityValue(.none, circles: []))

        let requests = FriendsAttention(requests: 2, duoInvitation: false, play: false)
        let expected = [
            FriendsHeaderButton.pendingAccessibilityValue(2),
            FriendsHeaderButton.circleAccessibilityValue(.blood),
            FriendsHeaderButton.circleAccessibilityValue(.acquaintance),
        ].compactMap { $0 }.joined(separator: ", ")

        XCTAssertEqual(FriendsHeaderButton.accessibilityValue(requests, circles: [.blood, .acquaintance]), expected)
        XCTAssertNil(FriendsHeaderButton.circleAccessibilityValue(.community))
    }

    func test_circleSymbol_isTheCentralCircleIcon() {
        for level in FriendsCircleSignals.order {
            XCTAssertEqual(FriendsCircleSignalBadge.symbol(of: level), PersonLocationCard.circleSymbol(level))
        }
    }

    // MARK: - Les flammes ont quitté le bouton

    func test_headerButton_noLongerCarriesAnyFlame() throws {
        let button = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/FriendsHeaderButton.swift"))
        XCTAssertFalse(button.contains("showsPlay"))
        XCTAssertFalse(button.contains("flame"))
        XCTAssertFalse(button.contains("FriendFlameDirectory"))
        XCTAssertTrue(button.contains("FriendsCircleSignalBadge("))

        let rows = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/FriendRowContent.swift"))
        XCTAssertFalse(rows.contains("FriendsHeaderFlame"))
        XCTAssertFalse(rows.contains("FriendFlameToKeep"))
        XCTAssertTrue(rows.contains("enum FriendRowFlame"), "la flamme des lignes d'amis reste")
    }

    func test_badge_stopsTurningWhenItLeavesTheScreen_andRespectsReduceMotion() throws {
        let badge = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/FriendsCircleSignalBadge.swift"))
        XCTAssertTrue(badge.contains(".task(id: levels)"), "la tâche de la vue s'annule à la disparition")
        XCTAssertTrue(badge.contains("accessibilityReduceMotion"))
        XCTAssertTrue(badge.contains("MeeshyMotion.animation("))
        XCTAssertFalse(badge.contains("Timer"))
        XCTAssertFalse(badge.contains("@ObservedObject"))
        XCTAssertFalse(badge.contains("@StateObject"))
    }

    // MARK: - Catalogue

    func test_catalog_circleReasons_areTranslatedInEveryLanguage_andTheFlameKeyIsGone() throws {
        let strings = try catalogStrings()
        for key in ["blood", "close", "friend", "acquaintance"].map({ "friends.header.circle.\($0).a11y" }) {
            for language in Self.languages {
                XCTAssertFalse(value(strings, key, language).isEmpty, "\(key) \(language)")
            }
        }
        XCTAssertNil(strings["friends.header.flame.a11y"], "la flamme à tenir a quitté le bouton")
    }

    private func catalogStrings() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Localizable.xcstrings")
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return try XCTUnwrap(root["strings"] as? [String: Any])
    }

    private func value(_ strings: [String: Any], _ key: String, _ language: String) -> String {
        let entry = strings[key] as? [String: Any]
        let localizations = entry?["localizations"] as? [String: Any]
        let unit = (localizations?[language] as? [String: Any])?["stringUnit"] as? [String: Any]
        return unit?["value"] as? String ?? ""
    }
}

private final class StubSources: FriendsCircleSignalSourcesProviding, @unchecked Sendable {
    var cachedFacts: FriendsCircleSignalFacts
    var fresh: FriendsCircleSignalFacts?
    private(set) var freshReads = 0
    private(set) var promotionReads = 0

    init(cached: FriendsCircleSignalFacts, fresh: FriendsCircleSignalFacts?) {
        self.cachedFacts = cached
        self.fresh = fresh
    }

    func cached() async -> FriendsCircleSignalFacts { cachedFacts }
    func freshCircles() async -> FriendsCircleSignalFacts? {
        freshReads += 1
        return fresh
    }
    func freshPromotions() async -> Int? {
        promotionReads += 1
        return fresh?.unreadAcquaintancePromotions
    }
}
