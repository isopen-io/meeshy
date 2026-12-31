import XCTest
@testable import Meeshy
import MeeshySDK

/// La fiche détails + édition d'un lien (#7797) : cache-first, statistiques
/// dégradées sans plantage, enregistrement optimiste avec retour arrière.
@MainActor
final class ShareLinkDetailViewModelTests: XCTestCase {

    private enum ProbeError: Error { case offline }

    private final class ChangeRecorder {
        var changes: [MyShareLink] = []
        var deletedIds: [String] = []
    }

    private func makeLink(
        name: String? = "Nova — Discord",
        isActive: Bool = true,
        maxUses: Int? = 100,
        currentUses: Int = 12
    ) -> MyShareLink {
        MyShareLink(
            id: "row-1", linkId: "mshy_Kq7Rb2Xn", identifier: "nova", name: name,
            isActive: isActive, currentUses: currentUses, maxUses: maxUses,
            expiresAt: nil, createdAt: Date(timeIntervalSince1970: 1_756_800_000),
            conversationTitle: "Nova Club",
            description: "Viens !", maxConcurrentUsers: 50,
            allowAnonymousMessages: true, allowAnonymousFiles: false,
            allowAnonymousImages: true, allowViewHistory: true,
            requireAccount: false, requireNickname: true, requireEmail: false, requireBirthday: false,
            allowedLanguages: []
        )
    }

    private func makeSUT(link: MyShareLink? = nil) -> (ShareLinkDetailViewModel, MockShareLinkManager, ChangeRecorder) {
        let service = MockShareLinkManager()
        let recorder = ChangeRecorder()
        let sut = ShareLinkDetailViewModel(
            link: link ?? makeLink(),
            service: service,
            removeParticipant: { _, _ in },
            onLinkChanged: { recorder.changes.append($0) },
            onLinkDeleted: { recorder.deletedIds.append($0) }
        )
        return (sut, service, recorder)
    }

    // MARK: - Ce que le lien nomme (#26777)

    private func link(to conversation: ShareLinkConversationSummary?) -> MyShareLink {
        MyShareLink(id: "row-2", linkId: "mshy_studio", identifier: nil, name: "Invités", isActive: true, currentUses: 0,
                    maxUses: nil, expiresAt: nil, createdAt: Date(timeIntervalSince1970: 1_756_800_000),
                    conversationTitle: "Nova Club", conversation: conversation)
    }

    /// Un lien vers un chat rangé dans le Kernel reste gérable, sans en dire ni le nom ni le visage.
    func test_aLink_neverNamesAKernelChat() {
        let sut = link(to: ShareLinkConversationSummary(id: "g1", title: "Studio", avatar: "https://meeshy.me/a.png"))

        XCTAssertEqual(sut.namedConversation(keptInKernel: [])?.title, "Studio")
        XCTAssertEqual(sut.namedConversation(keptInKernel: ["g2"])?.avatar, "https://meeshy.me/a.png")
        XCTAssertNil(sut.namedConversation(keptInKernel: ["g1"]))
    }

    /// Gardé d'une version antérieure, il ne dit pas de quelle conversation il s'agit : dans le doute, il se tait.
    func test_aLinkWithoutItsConversation_isNamedOnlyWhileTheKernelHoldsNoChat() {
        XCTAssertEqual(link(to: nil).namedConversation(keptInKernel: [])?.title, "Nova Club")
        XCTAssertNil(link(to: nil).namedConversation(keptInKernel: ["g1"]))
    }

    // MARK: - Cache-first

    func test_init_showsTheCachedLinkImmediately_withADraftOfItsSettings() {
        let (sut, service, _) = makeSUT()

        XCTAssertEqual(sut.link.linkId, "mshy_Kq7Rb2Xn")
        XCTAssertEqual(sut.draft, sut.link.settings)
        XCTAssertFalse(sut.hasChanges)
        XCTAssertEqual(sut.stats, .loading)
        XCTAssertEqual(service.fetchLinkStatsCallCount, 0, "nothing blocks the first frame")
    }

    // MARK: - Stats

    func test_loadStats_success_exposesTheArrivals() async {
        let (sut, service, _) = makeSUT()
        let stats = ShareLinkArrivalStats(visits: 1284, arrivals: 412, anonymousArrivals: 157)
        service.fetchLinkStatsResult = .success(stats)

        await sut.loadStats()

        XCTAssertEqual(sut.stats, .loaded(stats))
    }

    func test_loadStats_endpointNotShippedYet_degradesToUnavailable() async {
        let (sut, service, _) = makeSUT()
        service.fetchLinkStatsResult = .failure(MeeshyError.server(statusCode: 404, message: "Not Found"))

        await sut.loadStats()

        XCTAssertEqual(sut.stats, .unavailable)
    }

    // MARK: - Save (optimistic + rollback)

    func test_save_success_appliesTheDraftAndSendsTheWholeSettings() async {
        let (sut, service, recorder) = makeSUT()
        sut.draft.maxUses = nil
        sut.draft.guestRights.files = true
        sut.draft.allowedLanguages = ["fr", "ko"]

        let saved = await sut.save()

        XCTAssertTrue(saved)
        XCTAssertNil(sut.link.maxUses)
        XCTAssertEqual(sut.link.settings.guestRights.files, true)
        XCTAssertEqual(service.lastUpdatedSettings?.allowedLanguages, ["fr", "ko"])
        XCTAssertFalse(sut.hasChanges)
        XCTAssertEqual(recorder.changes.count, 1, "the list sees the new value once")
    }

    func test_save_failure_rollsTheLinkBack_butKeepsTheDraftForARetry() async {
        let original = makeLink(maxUses: 100)
        let (sut, service, recorder) = makeSUT(link: original)
        service.updateLinkResult = .failure(ProbeError.offline)
        sut.draft.maxUses = 5

        let saved = await sut.save()

        XCTAssertFalse(saved)
        XCTAssertEqual(recorder.changes.map(\.maxUses), [5, 100], "optimistic first, then the snapshot")
        XCTAssertEqual(sut.link, original)
        XCTAssertEqual(sut.draft.maxUses, 5)
        XCTAssertTrue(sut.hasChanges)
        XCTAssertFalse(sut.isSaving)
    }

    func test_save_withoutChanges_doesNotHitTheNetwork() async {
        let (sut, service, _) = makeSUT()

        let saved = await sut.save()

        XCTAssertFalse(saved)
        XCTAssertEqual(service.updateLinkCallCount, 0)
    }

    func test_save_invalidLimit_isRefusedLocally() async {
        let (sut, service, _) = makeSUT()
        sut.draft.maxConcurrentUsers = 0

        XCTAssertFalse(sut.canSave)
        let saved = await sut.save()

        XCTAssertFalse(saved)
        XCTAssertEqual(service.updateLinkCallCount, 0)
    }

    func test_discardChanges_restoresTheServedSettings() {
        let (sut, _, _) = makeSUT()
        sut.draft.name = "autre"

        sut.discardChanges()

        XCTAssertFalse(sut.hasChanges)
    }

    // MARK: - Activation

    func test_toggleActive_success_flipsImmediately() async {
        let (sut, service, _) = makeSUT(link: makeLink(isActive: true))

        let done = await sut.toggleActive()

        XCTAssertTrue(done)
        XCTAssertFalse(sut.link.isActive)
        XCTAssertEqual(service.lastToggledActive, false)
    }

    func test_toggleActive_failure_rollsBack() async {
        let (sut, service, recorder) = makeSUT(link: makeLink(isActive: true))
        service.toggleLinkResult = .failure(ProbeError.offline)

        let done = await sut.toggleActive()

        XCTAssertFalse(done)
        XCTAssertTrue(sut.link.isActive)
        XCTAssertEqual(recorder.changes.map(\.isActive), [false, true])
    }

    // MARK: - Remettre le compteur à zéro (#19505)

    func test_resetUses_dropsTheCounterAtOnce_andKeepsWhatTheServerServes() async {
        let (sut, service, recorder) = makeSUT(link: makeLink(currentUses: 12))
        service.resetLinkUsesResult = .success(0)
        XCTAssertTrue(sut.canResetUses)

        let done = await sut.resetUses()

        XCTAssertTrue(done)
        XCTAssertEqual(sut.link.currentUses, 0)
        XCTAssertEqual(recorder.changes.first?.currentUses, 0, "the counter drops before the server answers")
        XCTAssertEqual(service.resetLinkUsesCallCount, 1)
        XCTAssertFalse(sut.canResetUses)
    }

    func test_resetUses_refused_bringsTheCounterBack() async {
        let (sut, service, recorder) = makeSUT(link: makeLink(currentUses: 12))
        service.resetLinkUsesResult = .failure(ProbeError.offline)

        let done = await sut.resetUses()

        XCTAssertFalse(done)
        XCTAssertEqual(sut.link.currentUses, 12)
        XCTAssertEqual(recorder.changes.map(\.currentUses), [0, 12])
    }

    func test_resetUses_olderServerThatIgnoresTheReset_bringsTheCounterBack() async {
        let (sut, service, _) = makeSUT(link: makeLink(currentUses: 12))
        service.resetLinkUsesResult = .success(nil)

        let done = await sut.resetUses()

        XCTAssertFalse(done, "a server that does not serve the counter has not reset it")
        XCTAssertEqual(sut.link.currentUses, 12)
    }

    func test_resetUses_keepsTheEditedSettings_whileTheServerAnswers() async {
        let (sut, service, _) = makeSUT(link: makeLink(maxUses: 100, currentUses: 12))
        service.resetLinkUsesResult = .success(0)

        _ = await sut.resetUses()

        XCTAssertEqual(sut.link.maxUses, 100)
        XCTAssertEqual(sut.link.isActive, true)
    }

    func test_resetUses_atZero_isNotOffered_andSendsNothing() async {
        let (sut, service, _) = makeSUT(link: makeLink(currentUses: 0))

        XCTAssertFalse(sut.canResetUses)
        let done = await sut.resetUses()

        XCTAssertFalse(done)
        XCTAssertEqual(service.resetLinkUsesCallCount, 0)
    }

    // MARK: - Deletion

    func test_delete_success_marksDeletedAndTellsTheList() async {
        let (sut, _, recorder) = makeSUT()

        let done = await sut.delete()

        XCTAssertTrue(done)
        XCTAssertTrue(sut.isDeleted)
        XCTAssertEqual(recorder.deletedIds, ["row-1"])
    }

    func test_delete_failure_keepsTheLink() async {
        let (sut, service, recorder) = makeSUT()
        service.deleteLinkResult = .failure(ProbeError.offline)

        let done = await sut.delete()

        XCTAssertFalse(done)
        XCTAssertFalse(sut.isDeleted)
        XCTAssertEqual(recorder.deletedIds, [])
    }
}

/// La fiche d'un lien de partage faite du kit (planche `Lien-Partage`, #18871) : la jauge des entrées,
/// l'échéance, « Qui peut entrer », les arrivées par pays, et le retrait optimiste d'un arrivant.
@MainActor
final class ShareLinkEntrySummaryTests: XCTestCase {

    private enum ProbeError: Error { case refused }

    private actor RemovalRecorder {
        private(set) var calls: [String] = []
        func record(_ conversationId: String, _ key: String) { calls.append("\(conversationId)/\(key)") }
    }

    private func settings(requireAccount: Bool = false, nickname: Bool = false, email: Bool = false,
                          history: Bool = true, files: Bool = false, concurrent: Int? = nil,
                          languages: [String] = []) -> ShareLinkSettings {
        ShareLinkSettings(name: "Studio", description: "", expiresAt: nil, maxUses: 50, maxConcurrentUsers: concurrent,
                          requireAccount: requireAccount, requireNickname: nickname, requireEmail: email,
                          requireBirthday: false, allowedLanguages: languages,
                          guestRights: ShareLinkGuestRights(messages: true, images: true, files: files, history: history))
    }

    private func arrival(_ id: String, anonymous: Bool) -> ShareLinkArrivalStats.Arrival {
        ShareLinkArrivalStats.Arrival(participantId: id, displayName: id, isAnonymous: anonymous,
                                      joinedAt: Date(timeIntervalSince1970: 1_763_000_000))
    }

    private func linkWithConversation(_ conversationId: String?) -> MyShareLink {
        MyShareLink(id: "row-1", linkId: "mshy_studio", identifier: nil, name: "Studio — invités",
                    isActive: true, currentUses: 23, maxUses: 50, expiresAt: nil,
                    createdAt: Date(timeIntervalSince1970: 1_762_000_000), conversationTitle: "Studio",
                    conversation: conversationId.map { ShareLinkConversationSummary(id: $0, title: "Studio") })
    }

    // MARK: - La jauge

    func test_quota_23of50_reads46PercentAnd27PlacesLeft() {
        let quota = ShareLinkEntryQuota(used: 23, limit: 50)

        XCTAssertEqual(quota.percent, 46)
        XCTAssertEqual(quota.remaining, 27)
        XCTAssertFalse(quota.isFull)
    }

    func test_quota_overTheLimit_isFullAndNeverOverflows() {
        let quota = ShareLinkEntryQuota(used: 60, limit: 50)

        XCTAssertEqual(quota.fraction, 1)
        XCTAssertEqual(quota.remaining, 0)
        XCTAssertTrue(quota.isFull)
    }

    func test_quota_withoutLimit_hasNoShareNorRemainder() {
        let quota = ShareLinkEntryQuota(used: 12, limit: nil)

        XCTAssertNil(quota.fraction)
        XCTAssertNil(quota.remaining)
        XCTAssertFalse(quota.isFull)
    }

    // MARK: - L'échéance

    func test_expiry_sixDaysAhead_isSoon() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        let now = Date(timeIntervalSince1970: 1_763_380_800)
        let expiry = ShareLinkExpiry.resolve(expiresAt: now.addingTimeInterval(6 * 86_400), now: now, calendar: calendar)

        XCTAssertEqual(expiry, .inDays(6))
        XCTAssertTrue(expiry.isSoon)
    }

    func test_expiry_inThePast_isExpired_andWithoutDate_isNever() {
        let now = Date(timeIntervalSince1970: 1_763_380_800)

        XCTAssertEqual(ShareLinkExpiry.resolve(expiresAt: now.addingTimeInterval(-60), now: now, calendar: .current), .expired)
        XCTAssertEqual(ShareLinkExpiry.resolve(expiresAt: nil, now: now, calendar: .current), .never)
    }

    // MARK: - Qui peut entrer

    func test_rules_openLink_saysGuestsTheirRightsAndAllLanguages() {
        let rules = ShareLinkEntryRule.rules(for: settings(nickname: true))

        XCTAssertEqual(rules, [.guestsWithoutAccount, .askedFields, .historyVisible, .guestMessages, .guestImages,
                               .allLanguages])
    }

    func test_rules_accountRequired_neverListsGuestRights() {
        let rules = ShareLinkEntryRule.rules(for: settings(requireAccount: true, history: false, files: true,
                                                           concurrent: 20, languages: ["fr", "pt"]))

        XCTAssertEqual(rules, [.accountRequired, .concurrentLimit(20), .languages(["fr", "pt"])])
    }

    // MARK: - Arrivées par pays

    func test_countryShares_keepTheFourLargest_theFirstBarFull() {
        let counts = [("FR", 6), ("SN", 11), ("PT", 3), ("CI", 3), ("BE", 1), ("DE", 0)]
            .map { ShareLinkArrivalStats.CountryCount(country: $0.0, count: $0.1) }

        let shares = ShareLinkCountryShare.top(counts)

        XCTAssertEqual(shares.map(\.country), ["SN", "FR", "CI", "PT"])
        XCTAssertEqual(shares.first?.share, 1)
        XCTAssertEqual(ShareLinkCountryShare.countryCount(counts), 5)
    }

    // MARK: - Retirer un arrivant

    func test_removeArrival_leavesAtOnce_andCountsDrop() async {
        let recorder = RemovalRecorder()
        let service = MockShareLinkManager()
        let sut = ShareLinkDetailViewModel(link: linkWithConversation("conv-1"), service: service,
                                           removeParticipant: { conversationId, key in
                                               await recorder.record(conversationId, key)
                                           })
        service.fetchLinkStatsResult = .success(ShareLinkArrivalStats(
            visits: 40, arrivals: 2, anonymousArrivals: 1,
            recentArrivals: [arrival("kora", anonymous: true), arrival("mina", anonymous: false)]))
        await sut.loadStats()

        let removed = await sut.removeArrival(participantId: "kora")

        XCTAssertTrue(removed)
        guard case .loaded(let stats) = sut.stats else { return XCTFail("stats chargées") }
        XCTAssertEqual(stats.recentArrivals.map(\.participantId), ["mina"])
        XCTAssertEqual(stats.arrivals, 1)
        XCTAssertEqual(stats.anonymousArrivals, 0)
        let calls = await recorder.calls
        XCTAssertEqual(calls, ["conv-1/kora"])
    }

    func test_removeArrival_refused_bringsTheRowBack() async {
        let service = MockShareLinkManager()
        let sut = ShareLinkDetailViewModel(link: linkWithConversation("conv-1"), service: service,
                                           removeParticipant: { _, _ in throw ProbeError.refused })
        let served = ShareLinkArrivalStats(visits: 40, arrivals: 1, anonymousArrivals: 1,
                                           recentArrivals: [arrival("kora", anonymous: true)])
        service.fetchLinkStatsResult = .success(served)
        await sut.loadStats()

        let removed = await sut.removeArrival(participantId: "kora")

        XCTAssertFalse(removed)
        XCTAssertEqual(sut.stats, .loaded(served))
    }

    func test_removeArrival_withoutConversation_isNotOffered() async {
        let sut = ShareLinkDetailViewModel(link: linkWithConversation(nil), service: MockShareLinkManager(),
                                           removeParticipant: { _, _ in })

        XCTAssertFalse(sut.canRemoveArrivals)
        let removed = await sut.removeArrival(participantId: "kora")
        XCTAssertFalse(removed)
    }

    // MARK: - La pile de l'en-tête (#19496)

    func test_headFaces_waitForTheStats_thenShowTheThreeLatestArrivals() async {
        let service = MockShareLinkManager()
        let sut = ShareLinkDetailViewModel(link: linkWithConversation("conv-1"), service: service,
                                           removeParticipant: { _, _ in })
        XCTAssertEqual(sut.headFaces, [])
        service.fetchLinkStatsResult = .success(ShareLinkArrivalStats(
            visits: 9, arrivals: 4, anonymousArrivals: 1,
            recentArrivals: ["mina", "tomas", "ana", "kora"].map { arrival($0, anonymous: $0 == "kora") }))

        await sut.loadStats()

        XCTAssertEqual(sut.headFaces.map(\.id), ["mina", "tomas", "ana"])
        XCTAssertEqual(sut.headFaces.first?.name, "mina")
    }
}

/// L'en-tête du détail d'un lien de communauté (#19496, planche `Lien-Communaute`) : la pile des visages se peint
/// depuis la liste (cache d'abord), puis suit les entrées lues.
@MainActor
final class CommunityLinkHeadFacesTests: XCTestCase {

    private func link(previews: [LinksFaceMember]?) -> CommunityLink {
        CommunityLink(id: "c1", name: "Beatmakers Dakar", identifier: "beatmakers", baseUrl: "https://meeshy.me",
                      memberCount: 342, isActive: true, createdAt: Date(timeIntervalSince1970: 0),
                      memberPreviews: previews)
    }

    private func entry(_ id: String, minutesAgo: Double) -> CommunityLinkEntry {
        CommunityLinkEntry(id: "m-\(id)", userId: id, name: id.capitalized, username: id, avatar: nil,
                           joinedAt: Date(timeIntervalSince1970: 1_763_000_000 - minutesAgo * 60))
    }

    private func makeSUT(previews: [LinksFaceMember]?, entries: [CommunityLinkEntry]) -> CommunityLinkDetailViewModel {
        CommunityLinkDetailViewModel(
            link: link(previews: previews),
            viewerId: "me",
            loadDetails: { _ in
                CommunityLinkDetails(isPrivate: false, role: "admin", memberCount: 342, avatar: nil,
                                     settingsCommunity: nil)
            },
            loadEntries: { _ in entries },
            setPrivate: { _, _ in }
        )
    }

    func test_headFaces_beforeTheEntries_showTheFacesTheListServed() {
        let sut = makeSUT(previews: [LinksFaceMember(id: "an", name: "Ana")], entries: [])

        XCTAssertEqual(sut.headFaces.map(\.id), ["an"])
    }

    func test_headFaces_onceRead_showTheThreeLatestEntriesWithoutMe() async {
        let sut = makeSUT(previews: nil, entries: [entry("ns", minutesAgo: 30), entry("me", minutesAgo: 1),
                                                   entry("kb", minutesAgo: 10), entry("sk", minutesAgo: 300),
                                                   entry("an", minutesAgo: 60)])

        await sut.load()

        XCTAssertEqual(sut.headFaces.map(\.id), ["kb", "ns", "an"])
    }
}

/// #9195 — un lien créé depuis « Mes liens › Liens de partage › + » n'apparaissait
/// pas : la feuille rappelait `load()`, qui servait le cache `.fresh` (une liste
/// VIDE relevée moins de cinq minutes plus tôt) SANS interroger le réseau ; et un
/// échec réseau écrasait la liste et le cache par `[]`.
final class ShareLinksReloadLawTests: XCTestCase {

    private func makeLink(id: String) -> MyShareLink {
        MyShareLink(
            id: id, linkId: "mshy_\(id)", identifier: id, name: nil,
            isActive: true, currentUses: 0, maxUses: nil, expiresAt: nil,
            createdAt: Date(timeIntervalSince1970: 1_759_430_000),
            conversationTitle: "Soirée internationale"
        )
    }

    func test_mustFetch_afterALinkWasCreated_evenOnAFreshCache() {
        XCTAssertTrue(ShareLinksReloadLaw.mustFetch(.linkCreated, cacheIsFresh: true))
    }

    func test_mustFetch_onPullToRefresh_evenOnAFreshCache() {
        XCTAssertTrue(ShareLinksReloadLaw.mustFetch(.pullToRefresh, cacheIsFresh: true))
    }

    func test_mustFetch_onAppear_onlyWhenTheCacheIsNotFresh() {
        XCTAssertFalse(ShareLinksReloadLaw.mustFetch(.appear, cacheIsFresh: true))
        XCTAssertTrue(ShareLinksReloadLaw.mustFetch(.appear, cacheIsFresh: false))
    }

    func test_linksAfterFetch_servesWhatTheServerReturned() {
        let created = makeLink(id: "invites-de-samedi")
        XCTAssertEqual(ShareLinksReloadLaw.linksAfterFetch(current: [], fetched: [created]), [created])
    }

    func test_linksAfterFetch_aFailedFetchKeepsTheListShown() {
        let shown = [makeLink(id: "a"), makeLink(id: "b")]
        XCTAssertEqual(ShareLinksReloadLaw.linksAfterFetch(current: shown, fetched: nil), shown)
    }
}

/// La fiche d'un lien de communauté (planche `Lien-Communaute`, #18871) : les entrées se lisent sur la date
/// d'arrivée des membres, la fiche s'ouvre sur le lien déjà connu, et « Fermer les entrées » est optimiste.
@MainActor
final class CommunityLinkDetailTests: XCTestCase {

    private enum ProbeError: Error { case offline }

    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar
    }()

    private static let now = Date(timeIntervalSince1970: 1_763_380_800)

    private func entry(_ id: String, daysAgo days: Double, userId: String? = nil) -> CommunityLinkEntry {
        CommunityLinkEntry(id: id, userId: userId ?? "user-\(id)", name: "Membre \(id)", username: id, avatar: nil,
                           joinedAt: Self.now.addingTimeInterval(-days * 86_400))
    }

    private func makeLink(memberCount: Int = 342) -> CommunityLink {
        CommunityLink(id: "c-1", name: "Beatmakers Dakar", identifier: "beatmakers", baseUrl: "https://meeshy.me",
                      memberCount: memberCount, isActive: true, createdAt: Date(timeIntervalSince1970: 1_750_000_000))
    }

    @MainActor
    private final class Calls {
        var closed: [Bool] = []
        var invited: [String] = []
    }

    private func details(isPrivate: Bool = false, role: String? = "admin",
                         linkEntryCount: Int? = nil) -> CommunityLinkDetails {
        CommunityLinkDetails(isPrivate: isPrivate, role: role, memberCount: 350, avatar: nil, settingsCommunity: nil,
                             linkEntryCount: linkEntryCount)
    }

    private func friend(_ id: String) -> CommunityInviteCandidate {
        CommunityInviteCandidate(id: id, name: "Ami \(id)", avatar: nil)
    }

    private func makeSUT(
        details: Result<CommunityLinkDetails, Error> = .success(CommunityLinkDetails(isPrivate: false, role: "admin",
                                                                                     memberCount: 350, avatar: nil,
                                                                                     settingsCommunity: nil)),
        entries: Result<[CommunityLinkEntry], Error> = .success([]),
        setPrivate: Result<Void, Error> = .success(()),
        friends: [CommunityInviteCandidate] = [],
        refusedInvitees: Set<String> = []
    ) -> (CommunityLinkDetailViewModel, Calls) {
        let calls = Calls()
        let sut = CommunityLinkDetailViewModel(
            link: makeLink(),
            viewerId: "me",
            loadDetails: { _ in try details.get() },
            loadEntries: { _ in try entries.get() },
            setPrivate: { _, closed in
                await MainActor.run { calls.closed.append(closed) }
                try setPrivate.get()
            },
            loadFriends: { friends },
            invite: { _, userId in
                await MainActor.run { calls.invited.append(userId) }
                if refusedInvitees.contains(userId) { throw ProbeError.offline }
            }
        )
        return (sut, calls)
    }

    // MARK: - Les entrées

    func test_entries_areRecentFirst_andLeaveTheViewerOut() {
        let entries = CommunityLinkEntries(entries: [entry("a", daysAgo: 3), entry("b", daysAgo: 1),
                                                     entry("me", daysAgo: 0, userId: "me")],
                                           excludingUserId: "me")
        XCTAssertEqual(entries.recent.map(\.id), ["b", "a"])
    }

    func test_recent_keepsOnlyTheFiveLatest() {
        let entries = CommunityLinkEntries(entries: (0..<8).map { entry("m\($0)", daysAgo: Double($0)) },
                                           excludingUserId: nil)
        XCTAssertEqual(entries.recent.map(\.id), ["m0", "m1", "m2", "m3", "m4"])
    }

    func test_weekCount_countsTheArrivalsOfTheLastSevenDays() {
        let entries = CommunityLinkEntries(entries: [entry("a", daysAgo: 0.2), entry("b", daysAgo: 6),
                                                     entry("c", daysAgo: 7.5), entry("d", daysAgo: 40)],
                                           excludingUserId: nil)
        XCTAssertEqual(entries.count(lastDays: 7, now: Self.now, calendar: Self.calendar), 2)
        XCTAssertEqual(entries.count(lastDays: 30, now: Self.now, calendar: Self.calendar), 3)
    }

    func test_days_drawThirtyDays_withTheArrivalsOfEachDay() {
        let entries = CommunityLinkEntries(entries: [entry("a", daysAgo: 0), entry("b", daysAgo: 0),
                                                     entry("c", daysAgo: 2)],
                                           excludingUserId: nil)
        let days = entries.days(now: Self.now, calendar: Self.calendar)
        XCTAssertEqual(days.count, 30)
        XCTAssertEqual(days.last?.count, 2)
        XCTAssertEqual(days[days.count - 3].count, 1)
    }

    func test_dailyAverage_isTheThirtyDayCountOverThirty() {
        let entries = CommunityLinkEntries(entries: (0..<60).map { entry("m\($0)", daysAgo: Double($0) / 2) },
                                           excludingUserId: nil)
        XCTAssertEqual(entries.dailyAverage(now: Self.now, calendar: Self.calendar), 2, accuracy: 0.01)
    }

    func test_latestPageOffset_readsTheLastPage_becauseTheServerSortsTheOldestFirst() {
        XCTAssertNil(CommunityLinkEntries.latestPageOffset(total: 40, pageSize: 100))
        XCTAssertNil(CommunityLinkEntries.latestPageOffset(total: nil, pageSize: 100))
        XCTAssertEqual(CommunityLinkEntries.latestPageOffset(total: 342, pageSize: 100), 242)
    }

    // MARK: - Les règles et le rôle

    func test_rules_sayWhetherTheEntryIsFreeOrByInvitation() {
        XCTAssertEqual(CommunityEntryRule.rules(isPrivate: false), [.open, .roleMember, .everyCountry, .noExpiry])
        XCTAssertEqual(CommunityEntryRule.rules(isPrivate: true).first, .invitationOnly)
    }

    func test_stewardship_followsTheViewerRole() {
        XCTAssertEqual(CommunityLinkStewardship(role: "admin"), .animates)
        XCTAssertEqual(CommunityLinkStewardship(role: "creator"), .animates)
        XCTAssertEqual(CommunityLinkStewardship(role: "moderator"), .moderates)
        XCTAssertEqual(CommunityLinkStewardship(role: nil), .member)
    }

    // MARK: - La fiche

    func test_init_showsTheKnownLinkAtOnce_andWaitsForTheEntries() {
        let (sut, _) = makeSUT()
        XCTAssertEqual(sut.link.name, "Beatmakers Dakar")
        XCTAssertEqual(sut.memberCount, 342)
        XCTAssertEqual(sut.entries, .loading)
        XCTAssertNil(sut.isClosed)
    }

    func test_load_servesTheDetails_andTheEntries() async {
        let (sut, _) = makeSUT(entries: .success([entry("a", daysAgo: 1)]))
        await sut.load()
        XCTAssertEqual(sut.memberCount, 350)
        XCTAssertEqual(sut.isClosed, false)
        XCTAssertEqual(sut.stewardship, .animates)
        XCTAssertEqual(sut.entries, .loaded(CommunityLinkEntries(entries: [entry("a", daysAgo: 1)], excludingUserId: "me")))
    }

    func test_load_aFailedEntriesFetch_saysSo_withoutLosingTheDetails() async {
        let (sut, _) = makeSUT(entries: .failure(ProbeError.offline))
        await sut.load()
        XCTAssertEqual(sut.entries, .failed)
        XCTAssertEqual(sut.isClosed, false)
    }

    func test_load_aFailedDetailsFetch_saysSo_soTheFicheCanOfferARetry() async {
        let (sut, _) = makeSUT(details: .failure(ProbeError.offline), entries: .success([entry("a", daysAgo: 1)]))
        await sut.load()
        XCTAssertEqual(sut.detailsPhase, .failed, "« Fermer les entrées » éteint doit dire pourquoi")
        XCTAssertNil(sut.isClosed)
    }

    func test_load_servedDetails_areLoaded() async {
        let (sut, _) = makeSUT()
        XCTAssertEqual(sut.detailsPhase, .loading)
        await sut.load()
        XCTAssertEqual(sut.detailsPhase, .loaded)
    }

    @MainActor
    private final class EntriesProbe {
        weak var sut: CommunityLinkDetailViewModel?
        var attempts = 0
        var seen: [CommunityLinkEntriesState] = []
    }

    func test_retry_afterFailedEntries_showsTheLoadingAgain_untilTheAnswer() async {
        let probe = EntriesProbe()
        let sut = CommunityLinkDetailViewModel(
            link: makeLink(), viewerId: "me",
            loadDetails: { _ in CommunityLinkDetails(isPrivate: false, role: "admin", memberCount: 350, avatar: nil,
                                                     settingsCommunity: nil) },
            loadEntries: { _ in
                try await MainActor.run {
                    probe.attempts += 1
                    if let state = probe.sut?.entries { probe.seen.append(state) }
                    if probe.attempts == 1 { throw ProbeError.offline }
                    return [CommunityLinkEntry]()
                }
            },
            setPrivate: { _, _ in }
        )
        probe.sut = sut

        await sut.load()
        XCTAssertEqual(sut.entries, .failed)
        await sut.load()

        XCTAssertEqual(probe.seen.last, .loading, "« Réessayer » se voit : la section repasse en chargement")
        XCTAssertEqual(sut.entries, .loaded(CommunityLinkEntries(entries: [], excludingUserId: "me")))
    }

    func test_closeEntries_isOptimistic_andTellsTheServer() async {
        let (sut, calls) = makeSUT()
        await sut.load()
        let succeeded = await sut.setEntriesClosed(true)
        XCTAssertTrue(succeeded)
        XCTAssertEqual(sut.isClosed, true)
        XCTAssertEqual(calls.closed, [true])
    }

    func test_closeEntries_comesBack_whenTheServerRefuses() async {
        let (sut, _) = makeSUT(setPrivate: .failure(ProbeError.offline))
        await sut.load()
        let succeeded = await sut.setEntriesClosed(true)
        XCTAssertFalse(succeeded)
        XCTAssertEqual(sut.isClosed, false)
    }

    func test_closeEntries_beforeTheDetailsAreKnown_doesNothing() async {
        let (sut, calls) = makeSUT()
        let succeeded = await sut.setEntriesClosed(true)
        XCTAssertFalse(succeeded)
        XCTAssertTrue(calls.closed.isEmpty)
    }

    // MARK: - En attente de validation (#19505)

    func test_pendingEntry_isListed_butNeverCountedAsAnEntry() {
        let pending = CommunityLinkEntry(id: "ns", userId: "user-ns", name: "Nadia", username: "nadia.snd",
                                         avatar: nil, joinedAt: Self.now, isPending: true)
        let entries = CommunityLinkEntries(entries: [pending, entry("a", daysAgo: 1)], excludingUserId: nil)

        XCTAssertEqual(entries.recent.map(\.id), ["ns", "a"])
        XCTAssertEqual(entries.count(lastDays: 7, now: Self.now, calendar: Self.calendar), 1)
        XCTAssertEqual(entries.days(now: Self.now, calendar: Self.calendar).last?.count, 0)
    }

    private func member(status: String?) throws -> APICommunityMember {
        let statusField = status.map { #","status":"\#($0)""# } ?? ""
        let json = #"{"id":"m","communityId":"c-1","userId":"u","role":"member","joinedAt":0,"user":null"#
            + statusField + "}"
        return try JSONDecoder().decode(APICommunityMember.self, from: Data(json.utf8))
    }

    func test_entryFromMember_readsTheServedPendingStatus_andAbsentMeansJoined() throws {
        let joined = CommunityLinkEntry(member: try member(status: nil))
        let pending = CommunityLinkEntry(member: try member(status: "pending"))

        XCTAssertEqual(joined?.isPending, false)
        XCTAssertEqual(pending?.isPending, true)
    }

    // MARK: - Entrées par ce lien (#19505)

    func test_linkEntryCount_isShownOnlyWhenServed() async {
        let (served, _) = makeSUT(details: .success(details(linkEntryCount: 58)))
        let (olderServer, _) = makeSUT()

        await served.load()
        await olderServer.load()

        XCTAssertEqual(served.linkEntryCount, 58)
        XCTAssertNil(olderServer.linkEntryCount)
    }

    // MARK: - Envoyer l'invitation (#19505)

    func test_canInvite_followsWhoTheServerLetsInvite() async {
        let (closedAdmin, _) = makeSUT(details: .success(details(isPrivate: true, role: "admin")))
        let (closedMember, _) = makeSUT(details: .success(details(isPrivate: true, role: "member")))
        let (openMember, _) = makeSUT(details: .success(details(isPrivate: false, role: "member")))
        let (notYetKnown, _) = makeSUT()

        await closedAdmin.load()
        await closedMember.load()
        await openMember.load()

        XCTAssertTrue(closedAdmin.canInvite)
        XCTAssertFalse(closedMember.canInvite)
        XCTAssertTrue(openMember.canInvite)
        XCTAssertFalse(notYetKnown.canInvite, "nothing is offered before the community is read")
    }

    func test_inviteCandidates_areMyFriends_withoutKnownMembersNorMe() async {
        let (sut, _) = makeSUT(entries: .success([entry("a", daysAgo: 1, userId: "kb")]),
                               friends: [friend("kb"), friend("leo"), friend("me"), friend("mina")])

        await sut.load()

        XCTAssertEqual(sut.inviteCandidates.map(\.id), ["leo", "mina"])
    }

    func test_toggleInvitee_choosesThenUnchooses_inTheOrderOfTheTaps() async {
        let (sut, _) = makeSUT(friends: [friend("leo"), friend("mina"), friend("kwame")])
        await sut.load()

        sut.toggleInvitee("kwame")
        sut.toggleInvitee("leo")
        sut.toggleInvitee("mina")
        sut.toggleInvitee("kwame")

        XCTAssertEqual(sut.chosenInviteeIds, ["leo", "mina"])
    }

    func test_inviteChosen_leavesTheRailAtOnce_andTellsTheServerForEachPerson() async {
        let (sut, calls) = makeSUT(friends: [friend("leo"), friend("mina"), friend("kwame")])
        await sut.load()
        sut.toggleInvitee("leo")
        sut.toggleInvitee("kwame")

        let outcome = await sut.inviteChosen()

        XCTAssertEqual(outcome, CommunityInviteOutcome(sent: 2, failed: 0))
        XCTAssertEqual(Set(calls.invited), ["leo", "kwame"])
        XCTAssertEqual(sut.inviteCandidates.map(\.id), ["mina"])
        XCTAssertTrue(sut.chosenInviteeIds.isEmpty)
    }

    func test_inviteChosen_aRefusedPerson_comesBackChosen() async {
        let (sut, _) = makeSUT(friends: [friend("leo"), friend("mina")], refusedInvitees: ["mina"])
        await sut.load()
        sut.toggleInvitee("leo")
        sut.toggleInvitee("mina")

        let outcome = await sut.inviteChosen()

        XCTAssertEqual(outcome, CommunityInviteOutcome(sent: 1, failed: 1))
        XCTAssertEqual(sut.inviteCandidates.map(\.id), ["mina"])
        XCTAssertEqual(sut.chosenInviteeIds, ["mina"])
    }

    func test_inviteChosen_whenTheViewerCannotInvite_sendsNothing() async {
        let (sut, calls) = makeSUT(details: .success(details(isPrivate: true, role: "member")),
                                   friends: [friend("leo")])
        await sut.load()
        sut.toggleInvitee("leo")

        let outcome = await sut.inviteChosen()

        XCTAssertEqual(outcome, CommunityInviteOutcome(sent: 0, failed: 0))
        XCTAssertTrue(calls.invited.isEmpty)
    }

    // MARK: - La pause du lien d'entrée (#20255)

    @MainActor
    private final class PauseProbe {
        weak var sut: CommunityLinkDetailViewModel?
        var sent: [Bool] = []
        var seenDuringCall: [Bool?] = []
        var busyDuringCall: [Bool] = []
    }

    private func makePauseSUT(
        listed: Bool?,
        served: Bool? = nil,
        answer: Result<Bool?, Error> = .success(nil),
        route: Bool = true
    ) -> (CommunityLinkDetailViewModel, PauseProbe) {
        let probe = PauseProbe()
        let link = CommunityLink(id: "c-1", name: "Beatmakers Dakar", identifier: "beatmakers",
                                 baseUrl: "https://meeshy.me", memberCount: 342, isActive: true,
                                 createdAt: Date(timeIntervalSince1970: 1_750_000_000), joinLinkPaused: listed)
        let write: @concurrent @Sendable (String, Bool) async throws -> Bool = { _, paused in
            try await MainActor.run { () throws -> Bool in
                probe.sent.append(paused)
                probe.seenDuringCall.append(probe.sut?.joinLinkPaused)
                probe.busyDuringCall.append(probe.sut?.isSettingJoinLink ?? false)
                let served: Bool? = try answer.get()
                return served ?? paused
            }
        }
        let setPaused: (@concurrent @Sendable (String, Bool) async throws -> Bool)? = route ? write : nil
        let sut = CommunityLinkDetailViewModel(
            link: link, viewerId: "me",
            loadDetails: { _ in CommunityLinkDetails(isPrivate: false, role: "admin", memberCount: 350, avatar: nil,
                                                     settingsCommunity: nil, joinLinkPaused: served) },
            loadEntries: { _ in [] },
            setPrivate: { _, _ in },
            setJoinLinkPaused: setPaused
        )
        probe.sut = sut
        return (sut, probe)
    }

    func test_joinLink_showsTheListedPauseAtOnce() {
        let (paused, _) = makePauseSUT(listed: true)
        XCTAssertEqual(paused.joinLinkPaused, true)
        XCTAssertFalse(paused.isLinkActive, "le billet dit « Inactif » d'un lien en pause")
        XCTAssertTrue(paused.canPauseJoinLink)
        let (active, _) = makePauseSUT(listed: false)
        XCTAssertTrue(active.isLinkActive)
    }

    func test_joinLink_anOlderGateway_offersNoToggle_andSendsNothing() async {
        let (sut, probe) = makePauseSUT(listed: nil)
        XCTAssertFalse(sut.canPauseJoinLink)
        let succeeded = await sut.setJoinLinkPaused(true)
        XCTAssertFalse(succeeded)
        XCTAssertTrue(probe.sent.isEmpty)
        XCTAssertNil(sut.joinLinkPaused)
    }

    func test_joinLink_withoutTheRoute_offersNoToggle() {
        let (sut, _) = makePauseSUT(listed: false, route: false)
        XCTAssertFalse(sut.canPauseJoinLink)
    }

    func test_pauseJoinLink_isOptimistic_andTellsTheServer() async {
        let (sut, probe) = makePauseSUT(listed: false)
        let succeeded = await sut.setJoinLinkPaused(true)
        XCTAssertTrue(succeeded)
        XCTAssertEqual(probe.sent, [true])
        XCTAssertEqual(probe.seenDuringCall, [true], "la rangée bascule avant la réponse")
        XCTAssertEqual(probe.busyDuringCall, [true])
        XCTAssertEqual(sut.joinLinkPaused, true)
        XCTAssertFalse(sut.isSettingJoinLink)
    }

    func test_pauseJoinLink_comesBack_whenTheServerRefuses() async {
        let (sut, _) = makePauseSUT(listed: false, answer: .failure(ProbeError.offline))
        let succeeded = await sut.setJoinLinkPaused(true)
        XCTAssertFalse(succeeded)
        XCTAssertEqual(sut.joinLinkPaused, false)
        XCTAssertTrue(sut.isLinkActive)
        XCTAssertFalse(sut.isSettingJoinLink)
    }

    func test_pauseJoinLink_theServedStateWins() async {
        let (sut, _) = makePauseSUT(listed: false, answer: .success(false))
        _ = await sut.setJoinLinkPaused(true)
        XCTAssertEqual(sut.joinLinkPaused, false, "la réponse de la passerelle fait foi")
    }

    func test_pauseJoinLink_toTheShownState_sendsNothing() async {
        let (sut, probe) = makePauseSUT(listed: true)
        let succeeded = await sut.setJoinLinkPaused(true)
        XCTAssertTrue(succeeded)
        XCTAssertTrue(probe.sent.isEmpty)
    }

    func test_load_theDetailsPause_replacesTheListedOne() async {
        let (sut, _) = makePauseSUT(listed: false, served: true)
        await sut.load()
        XCTAssertEqual(sut.joinLinkPaused, true, "la liste en cache peut dater : le détail fait foi")
    }

    func test_load_detailsWithoutThePause_keepTheListedOne() async {
        let (sut, _) = makePauseSUT(listed: true, served: nil)
        await sut.load()
        XCTAssertEqual(sut.joinLinkPaused, true)
    }

    func test_details_readTheServedPause_andAnOlderGatewayStaysNil() throws {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let paused = try decoder.decode(APICommunity.self, from: Data("""
        {"id":"c","identifier":"c","name":"C","isPrivate":false,"createdBy":"u",
         "createdAt":"2026-02-20T14:00:00Z","joinLinkPaused":true}
        """.utf8))
        let older = try decoder.decode(APICommunity.self, from: Data("""
        {"id":"c","identifier":"c","name":"C","isPrivate":false,"createdBy":"u","createdAt":"2026-02-20T14:00:00Z"}
        """.utf8))
        XCTAssertEqual(CommunityLinkDetails(community: paused).joinLinkPaused, true)
        XCTAssertNil(CommunityLinkDetails(community: older).joinLinkPaused)
    }
}
